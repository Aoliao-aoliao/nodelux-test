package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"math"
	"net"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/coder/websocket"

	"nodelux/internal/panel/hub"
	"nodelux/internal/panel/metrics"
	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

var tzCN = time.FixedZone("UTC+8", 8*3600)

func protocolBadge(host, ipv6 string) string {
	v4 := host != "" && net.ParseIP(host) != nil && net.ParseIP(host).To4() != nil
	v6 := ipv6 != ""
	switch {
	case v4 && v6:
		return "dual"
	case v4:
		return "ipv4"
	case v6:
		return "ipv6"
	}
	return "none"
}

// nodeBadge 节点的协议徽标：编辑页手动选的优先；主机是域名且勾了「按 IPv6 单栈标记」的算 v6；其余按地址判断。
func nodeBadge(v *store.Server) string {
	var d struct {
		Badge struct {
			Mode  string `json:"mode"`
			Value string `json:"manualValue"`
		} `json:"protocolBadge"`
		SSH struct {
			DomainIPv6 bool `json:"domainIpv6"`
		} `json:"ssh"`
	}
	_ = json.Unmarshal(v.Data, &d)
	if d.Badge.Mode == "manual" {
		switch d.Badge.Value {
		case "none", "ipv4", "ipv6", "dual":
			return d.Badge.Value
		}
	}
	if d.SSH.DomainIPv6 && v.Host != "" && net.ParseIP(strings.Trim(v.Host, "[]")) == nil {
		return "ipv6"
	}
	return protocolBadge(v.Host, v.IPv6)
}

func offlineStat() map[string]any {
	return map[string]any{
		"cpu":         map[string]any{"multi": nil},
		"mem":         map[string]any{"virtual": map[string]any{"used": nil, "total": nil, "usedPercent": nil, "available": nil}},
		"net":         map[string]any{"delta": map[string]any{"in": nil, "out": nil}, "total": map[string]any{"in": nil, "out": nil}},
		"diskSummary": nil, "fullestDisk": nil, "offline": true,
	}
}

// nodeView 生成单台节点的前台数据，首页、详情页和实时推送都用它。
func nodeView(v *store.Server, live *hub.Live, groups map[string]string, tr metrics.Traffic, now time.Time) map[string]any {
	online := live.Online(now)
	var stat any = offlineStat()
	var sampleAt any
	interval := 2000
	if live != nil && live.IntervalMs > 0 {
		interval = live.IntervalMs
	}
	if online {
		stat = live.Stat
		sampleAt = live.UpdatedAt
	}
	gs := make([]map[string]any, 0, len(v.GroupIDs))
	for _, id := range v.GroupIDs {
		if n, okG := groups[id]; okG {
			gs = append(gs, map[string]any{"id": id, "name": safeText(n)})
		}
	}
	gid, gname := "default", safeText(groups["default"])
	if len(gs) > 0 {
		gid, gname = gs[0]["id"].(string), gs[0]["name"].(string)
	}
	win := trafficWindow(v, now)
	ps := win.Start
	ts := map[string]any{
		"limit": v.TrafficLimit, "unit_base": int(unitBase(v)), "direction": "both", "reset_day": v.TrafficReset, "reset_minute": win.Minute,
		"reset_timezone": "Etc/GMT-8", "period_type": win.Kind, "period_days": win.Days,
		"period_label": win.label(v.TrafficReset),
		"period_start": ps.Unix(), "period_end": win.endUnix(), "next_reset": win.endUnix(),
		"used": nil, "used_in": nil, "used_out": nil, "remaining": nil, "ratio": nil,
		"status": "unknown", "readState": "no_data", "unlimited": v.TrafficLimit <= 0,
	}
	{
		// 本周期流量：按日记账累加（北京时间切日），方向由 traffic_direction 决定，再叠加手动校准
		shown := sinceReset(v, tr, ps)
		in, out := shown.In, shown.Out
		used := shownUsed(v, tr, ps)
		ts["direction"] = v.TrafficDirection()
		fillUsage(ts, v.TrafficLimit, used, in, out)
		ts["today_used"] = dirUsed(v, metrics.Traffic{In: tr.TodayIn, Out: tr.TodayOut})
		p := ledgerPrecision(v, win)
		if at := resetAt(v); at > 0 && at >= ps.Unix() {
			p["reason"], p["message"] = "manual_reset", "本期流量从 "+time.Unix(at, 0).In(tzCN).Format("01-02 15:04")+" 手动重置后算起"
		}
		ts["precision"] = p
	}
	var days any
	expire := ""
	if v.ExpireTime > 0 {
		d := daysLeft(expireSec(v), now.Unix())
		days = d
		if d >= 0 {
			expire = fmt.Sprintf("%d 天", d)
		} else {
			expire = "已过期"
		}
	}
	lastOnline := v.LastOnline
	if online {
		lastOnline = now.Unix()
	}
	loc := map[string]any{}
	if v.LocationCode != "" {
		loc["code"] = v.LocationCode
	}
	return map[string]any{
		"name": safeText(v.Name), "stat": stat, "sampleUpdatedAt": sampleAt, "sampleIntervalMs": interval,
		"status": v.Status, "expire_time": v.ExpireTime, "group_id": gid, "group_ids": v.GroupIDs,
		"top": v.Top, "traffic_used": ts["used"], "traffic_limit": v.TrafficLimit, "traffic_reset_day": v.TrafficReset,
		"traffic_calibration_date": v.CreatedAt / 1000, "traffic_calibration_value": 0, "calibration_base_traffic": nil,
		"last_online": lastOnline, "data": map[string]any{"location": loc, "tags": safeTags(v.Tags)},
		"protocolBadge": nodeBadge(v), "group_name": gname, "groups": gs,
		"traffic_stats": ts, "days_until_expiry": days, "expire": expire,
	}
}

// fillUsage 把用量写进 traffic_stats：上下行、已用、剩余、比例和状态。
func fillUsage(ts map[string]any, limit int64, used, in, out uint64) {
	ts["used"], ts["used_in"], ts["used_out"], ts["monthlyUsed"] = used, in, out, used
	ts["status"], ts["readState"] = "normal", "ok"
	if limit <= 0 {
		ts["remaining"], ts["ratio"] = -1, 0
		return
	}
	ts["remaining"] = max(limit-int64(used), 0)
	ts["ratio"] = math.Round(float64(used)/float64(limit)*10000) / 100
	if int64(used) >= limit {
		ts["status"] = "exceeded"
	} else if float64(used) >= float64(limit)*0.9 {
		ts["status"] = "warning"
	}
}

func ledgerPrecision(v *store.Server, w trafficWin) map[string]any {
	return map[string]any{"basis": "accepted_ledger", "state": "ready", "time_zone": "Etc/GMT-8", "mode": w.Kind, "requested_reset_minute": w.Minute,
		"requested_reset_day": v.TrafficReset, "boundary_quality": "bounded", "message": "按主控接收时刻对齐，边界采样存在误差"}
}

// monthStats 详情页「月度」：按季、年、自定义周期或累计统计的节点，单独算本月的用量；本来就按月的就是本周期。
func (s *Server) monthStats(v *store.Server, ts map[string]any, now time.Time) map[string]any {
	if ts["period_type"] == "monthly" {
		return ts
	}
	w := trafficWin{Kind: "monthly"}
	w.Start, w.End = trafficPeriod(now, v.TrafficReset, 0)
	tr := s.metrics.Usage(v.SID, w.Start)
	out := maps.Clone(ts)
	out["period_type"], out["period_days"], out["period_label"] = w.Kind, 0, w.label(v.TrafficReset)
	out["period_start"], out["period_end"], out["next_reset"] = w.Start.Unix(), w.endUnix(), w.endUnix()
	out["precision"] = ledgerPrecision(v, w)
	fillUsage(out, v.TrafficLimit, dirUsed(v, tr), tr.In, tr.Out)
	return out
}

func (s *Server) groupNames() map[string]string {
	m, _ := s.groupsRead()
	return m
}

func (s *Server) groupsRead() (map[string]string, error) {
	gs, err := s.store.Groups()
	m := map[string]string{}
	for _, g := range gs {
		m[g.ID] = g.Name
	}
	return m, err
}

// buildFrame 汇总全部可见节点。admin=true 时包含私有节点。
// 数据库暂时读不到时返回 nil：不能当成一台节点都没有、都没分组，不然开着的首页会一下子清空。
func (s *Server) buildFrame(admin, ws bool) map[string]any {
	servers, err := s.store.Servers()
	groups, err1 := s.groupsRead()
	mm, err2 := s.merchantsRead()
	if err = errors.Join(err, err1, err2); err != nil {
		s.log.Error("list servers", "err", err)
		return nil
	}
	snap := s.hub.Snapshot()
	now := time.Now()
	traffic := s.trafficAll(servers, now)
	if traffic == nil { // 面板启动后还没读出来过，没有上次的可用
		return nil
	}
	order := make([]string, 0, len(servers))
	data := make(map[string]any, len(servers))
	brief := !admin && !s.guestVisible("nodeDetail")
	for _, v := range servers {
		if v.Status == 0 || (v.Status == 2 && !admin) {
			continue
		}
		l, okL := snap[v.SID]
		var lp *hub.Live
		if okL {
			lp = &l
		}
		order = append(order, v.SID)
		n := decorate(redact(nodeView(v, lp, groups, traffic[v.SID], now), admin), v, mm, admin)
		if st, okS := n["stat"].(protocol.Stat); okS && brief {
			n["stat"] = cardStat(st)
		}
		data[v.SID] = n
	}
	f := map[string]any{"success": true, "timestamp": now.Unix(), "order": order, "data": data, "pushIntervalMs": s.pushMs.Load()}
	if ws {
		f["type"] = "stats"
	}
	return f
}

// liveNode 单台节点，格式和 buildFrame 里的一样；同样，没读全时返回 nil。
func (s *Server) liveNode(v *store.Server, admin bool) map[string]any {
	var lp *hub.Live
	if l, okL := s.hub.Get(v.SID); okL {
		lp = &l
	}
	now := time.Now()
	groups, err := s.groupsRead()
	mm, err1 := s.merchantsRead()
	traffic, known := s.trafficCached(v, now)
	if err != nil || err1 != nil || !known {
		return nil
	}
	return decorate(redact(nodeView(v, lp, groups, traffic, now), admin), v, mm, admin)
}

func (s *Server) apiAllNodeStatus(w http.ResponseWriter, r *http.Request) {
	sess, err := s.session(r)
	if err != nil { // 不知道登没登录：按访客给的话，站长的首页会少掉私有节点
		dbDown(w, r)
		return
	}
	f := s.buildFrame(sess != nil, false)
	if f == nil {
		fail(w, 503, "DB_READ_FAILED", dbDownText)
		return
	}
	writeJSON(w, 200, f)
}

func (s *Server) apiPublicBootstrap(w http.ResponseWriter, r *http.Request) {
	b := s.publicBootstrap(r)
	b["themeSettings"] = s.bootstrapThemeSettings(r)
	writeJSON(w, 200, b)
}

func (s *Server) apiGroups(w http.ResponseWriter, r *http.Request) {
	lack := unread()
	gs, err := s.store.Groups()
	admin := s.currentSession(r) != nil
	used := usedGroups(s.nqNodes(admin))
	if lacking(w, func() bool { return err != nil || lack() }) { // 不能说成没有分组
		return
	}
	out := make([]map[string]any, 0, len(gs))
	for _, g := range gs {
		if !admin && !used[g.ID] { // 只有私有节点在用的分组，名称不告诉访客
			continue
		}
		d := 0
		if g.IsDefault {
			d = 1
		}
		out = append(out, map[string]any{"id": g.ID, "name": g.Name, "top": g.Top, "is_default": d})
	}
	ok(w, out)
}

func (s *Server) apiServersBilling(w http.ResponseWriter, r *http.Request) {
	lack := unread()
	servers, err := s.store.Servers()
	admin := s.currentSession(r) != nil
	amount, premium := s.moneyVisible(admin)
	if lacking(w, func() bool { return err != nil || lack() }) { // 不能说成没有账单、不让看金额
		return
	}
	out := []map[string]any{}
	for _, v := range servers {
		if v.Status == 0 || (v.Status == 2 && !admin) {
			continue
		}
		out = append(out, map[string]any{"id": v.SID, "sid": v.SID, "name": v.Name, "expire_time": v.ExpireTime,
			"data": map[string]any{"billing": billingView(v, amount, premium)}})
	}
	ok(w, out)
}

// moneyVisible 当前访问者能不能看价格、收机溢价。访客要「资产预览」开着、且后台允许访客看金额；溢价另有单独的开关。
func (s *Server) moneyVisible(admin bool) (amount, premium bool) {
	if admin {
		return true, true
	}
	ap, _ := s.personalization()["assetPreview"].(map[string]any)
	amount = ap["enabled"] == true && ap["guestVisible"] == true
	return amount, amount && ap["premiumGuestVisible"] == true
}

func billingView(v *store.Server, amount, premium bool) map[string]any {
	b := v.Billing()
	bill := map[string]any{"cycle": firstNonEmpty(fmtStr(b["cycle"]), "monthly"), "periodDays": b["periodDays"]}
	if amount {
		bill["price"], bill["currency"], bill["manualRateCNY"], bill["startTime"] = b["price"], fmtCur(b["currency"]), b["manualRateCNY"], b["startTime"]
	}
	if pp, okP := b["purchasePremium"].(map[string]any); okP && premium {
		bill["purchasePremium"] = pp
	}
	return bill
}

// withMoney 节点详情页用：补上账单（按可见范围）和流量周期。
func (s *Server) withMoney(n map[string]any, v *store.Server, admin bool) map[string]any {
	if d, okD := n["data"].(map[string]any); okD {
		amount, premium := s.moneyVisible(admin)
		d["billing"] = billingView(v, amount, premium)
		if t, okT := v.Data2("traffic"); okT {
			d["traffic"] = map[string]any{"cycle": t["cycle"], "cycleSource": t["cycleSource"], "anchorTime": t["anchorTime"], "unitBase": int(unitBase(v))}
		}
	}
	return n
}

func (s *Server) apiVersion(w http.ResponseWriter, r *http.Request) {
	base, _, _ := strings.Cut(AppVersion, "-")
	writeJSON(w, 200, map[string]any{"success": true, "version": AppVersion, "channel": releaseChannel(AppVersion), "baseVersion": base,
		"format": "semver", "gitSha": "", "buildTime": "", "buildDate": ""})
}

// ---------- 浏览器实时推送 ----------

// wsTicket 一次性的实时连接凭证，记着是哪个登录会话要的
type wsTicket struct {
	sess string
	exp  time.Time
}

// consumeTicket 返回凭证属于哪个会话；无效、过期返回空
func (s *Server) consumeTicket(t string) string {
	if t == "" {
		return ""
	}
	s.ticketMu.Lock()
	defer s.ticketMu.Unlock()
	k := s.tickets[t]
	delete(s.tickets, t)
	if time.Now().After(k.exp) {
		return ""
	}
	return k.sess
}

func (s *Server) issueTicket(sess string) string {
	s.ticketMu.Lock()
	defer s.ticketMu.Unlock()
	now := time.Now()
	for k, v := range s.tickets {
		if now.After(v.exp) {
			delete(s.tickets, k)
		}
	}
	t := randHex(24)
	s.tickets[t] = wsTicket{sess, now.Add(30 * time.Second)}
	return t
}

const wsCheckEvery = 5 * time.Second

// wsSession 实时连接是哪个登录会话开的；访客为空
func (s *Server) wsSession(r *http.Request) string {
	id := s.consumeTicket(r.URL.Query().Get("ds_ws_ticket"))
	if cur := s.currentSession(r); cur != nil {
		id = cur.ID
	}
	return id
}

// wsStillOK 实时连接每隔几秒复查一次：退出、被踢、改密码、切到口令或私有模式、撤销分享以后，开着的页面不能再收到数据
func (s *Server) wsStillOK(r *http.Request, sess string) bool {
	if sess != "" {
		return s.store.SessionOK(sess)
	}
	return s.mayView(r, s.accessConf())
}

// GET /ws/stats?view=home&enc=deflate[&ds_ws_ticket=]
func (s *Server) wsStats(w http.ResponseWriter, r *http.Request) {
	// 每个 IP 最多 20 条、全站最多 2000 条长连接，防止被刷连接拖垮
	ip := clientIP(r)
	if !s.wsAcquire(ip) {
		fail(w, 429, "TOO_MANY_CONNECTIONS", "连接过多，请稍后再试")
		return
	}
	defer s.wsRelease(ip)
	sess := s.wsSession(r)
	admin := sess != ""
	c, err := websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: []string{r.Host}})
	if err != nil {
		return
	}
	defer c.CloseNow()
	c.SetReadLimit(64 << 10)
	compress := r.URL.Query().Get("enc") == "deflate"
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	// 读循环：只用来处理心跳和关闭
	go func() {
		defer cancel()
		for {
			if _, _, err := c.Read(ctx); err != nil {
				return
			}
		}
	}()

	send := func(f *hub.Frame) error {
		wctx, wc := context.WithTimeout(ctx, 10*time.Second)
		defer wc()
		if compress {
			return c.Write(wctx, websocket.MessageBinary, f.Deflated())
		}
		return c.Write(wctx, websocket.MessageText, f.Raw)
	}
	if f := s.buildFrame(admin, true); f != nil {
		first, _ := json.Marshal(f)
		if send(&hub.Frame{Raw: first}) != nil {
			return
		}
	}
	sub := s.hub.Subscribe(admin)
	defer s.hub.Unsubscribe(sub)
	chk := time.NewTicker(wsCheckEvery)
	defer chk.Stop()
	for {
		select {
		case <-ctx.Done():
			c.Close(websocket.StatusNormalClosure, "")
			return
		case <-chk.C:
			if !s.wsStillOK(r, sess) {
				c.Close(websocket.StatusNormalClosure, "")
				return
			}
		case f := <-sub.C:
			if send(f) != nil {
				return
			}
		case f := <-sub.Events:
			if send(&hub.Frame{Raw: f}) != nil {
				return
			}
		}
	}
}

// GET /ws/stats/{sid}?enc=deflate：节点详情页的实时通道，只推这一台（格式同首页通道，多一个 node_id）。
func (s *Server) wsStatsNode(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("sid")
	if _, err := s.visibleNode(r, sid); err != nil {
		nodeErr(w, err)
		return
	}
	ip := clientIP(r)
	if !s.wsAcquire(ip) {
		fail(w, 429, "TOO_MANY_CONNECTIONS", "连接过多，请稍后再试")
		return
	}
	defer s.wsRelease(ip)
	sess := s.wsSession(r)
	admin := sess != ""
	c, err := websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: []string{r.Host}})
	if err != nil {
		return
	}
	defer c.CloseNow()
	c.SetReadLimit(64 << 10)
	compress := r.URL.Query().Get("enc") == "deflate"
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	go func() {
		defer cancel()
		for {
			if _, _, err := c.Read(ctx); err != nil {
				return
			}
		}
	}()
	send := func(raw []byte) error {
		wctx, wc := context.WithTimeout(ctx, 10*time.Second)
		defer wc()
		if compress {
			return c.Write(wctx, websocket.MessageBinary, (&hub.Frame{Raw: raw}).Deflated())
		}
		return c.Write(wctx, websocket.MessageText, raw)
	}
	push := func() error {
		v, okV := s.statVisible(r, sid)
		if !okV {
			return nil // 节点刚被隐藏：先不推，连接保留
		}
		node := s.liveNode(v, admin)
		if node == nil {
			return nil // 有数据没读出来，下一次再推
		}
		raw, _ := json.Marshal(map[string]any{"type": "stats", "timestamp": time.Now().Unix(), "pushIntervalMs": s.pushMs.Load(),
			"data": map[string]any{sid: node}, "node_id": sid})
		return send(raw)
	}
	if push() != nil {
		return
	}
	sub := s.hub.Subscribe(admin)
	defer s.hub.Unsubscribe(sub)
	chk := time.NewTicker(wsCheckEvery)
	defer chk.Stop()
	for {
		select {
		case <-ctx.Done():
			c.Close(websocket.StatusNormalClosure, "")
			return
		case <-chk.C:
			if !s.wsStillOK(r, sess) {
				c.Close(websocket.StatusNormalClosure, "")
				return
			}
		case <-sub.C:
			if push() != nil {
				return
			}
		case f := <-sub.Events:
			if send(f) != nil {
				return
			}
		}
	}
}

// RunPusher 定时把最新汇总推给所有浏览器连接。
func (s *Server) RunPusher(ctx context.Context) {
	ms := s.pushMs.Load()
	t := time.NewTicker(time.Duration(ms) * time.Millisecond)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			if n := s.pushMs.Load(); n != ms { // 改了性能档位，马上按新的来
				ms = n
				t.Reset(time.Duration(ms) * time.Millisecond)
			}
			pub, adm := s.hub.HasSubscribers()
			frame := func(want, admin bool) (b []byte) {
				if want {
					if f := s.buildFrame(admin, true); f != nil {
						b, _ = json.Marshal(f)
					}
				}
				return
			}
			pf, af := frame(pub, false), frame(adm, true)
			if pf != nil || af != nil {
				s.hub.Broadcast(pf, af)
			}
		}
	}
}

func (s *Server) wsAcquire(ip string) bool {
	ip = limitKey(ip) // IPv6 按 /64 计
	s.wsMu.Lock()
	defer s.wsMu.Unlock()
	if s.wsPerIP == nil {
		s.wsPerIP = map[string]int{}
	}
	if s.wsTotal >= 2000 || s.wsPerIP[ip] >= 20 {
		return false
	}
	s.wsTotal++
	s.wsPerIP[ip]++
	return true
}

func (s *Server) wsRelease(ip string) {
	ip = limitKey(ip) // IPv6 按 /64 计
	s.wsMu.Lock()
	defer s.wsMu.Unlock()
	s.wsTotal--
	if s.wsPerIP[ip]--; s.wsPerIP[ip] <= 0 {
		delete(s.wsPerIP, ip)
	}
}

// trafficAll 全部节点本周期流量，缓存 5 秒（推送每 2 秒一次，不必每次查库）。
func (s *Server) trafficAll(servers []*store.Server, now time.Time) map[string]metrics.Traffic {
	s.trafMu.Lock()
	defer s.trafMu.Unlock()
	if s.trafCache != nil && now.Sub(s.trafAt) < 5*time.Second {
		return s.trafCache
	}
	starts := make(map[string]time.Time, len(servers))
	for _, v := range servers {
		starts[v.SID] = trafficStart(v, now)
	}
	if m := s.metrics.UsageAll(starts); m != nil { // 没读出来就先用上次的，不能显示成 0
		s.trafCache, s.trafAt = m, now
	}
	return s.trafCache
}

// trafficCached 首页刚算过就直接用（5 秒内），详情页开着时不用每次再查库。
// 没读出来就先用上次的，不能显示成 0；连上次的都没有时 known 是 false。
func (s *Server) trafficCached(v *store.Server, now time.Time) (t metrics.Traffic, known bool) {
	s.trafMu.Lock()
	t, known = s.trafCache[v.SID]
	fresh := now.Sub(s.trafAt) < 5*time.Second
	s.trafMu.Unlock()
	if known && fresh {
		return t, true
	}
	if m := s.metrics.UsageAll(map[string]time.Time{v.SID: trafficStart(v, now)}); m != nil {
		return m[v.SID], true
	}
	return t, known
}

func (s *Server) trafficOne(v *store.Server, now time.Time) metrics.Traffic {
	return s.metrics.Usage(v.SID, trafficStart(v, now))
}

func dirUsed(v *store.Server, tr metrics.Traffic) uint64 {
	switch v.TrafficDirection() {
	case "in":
		return tr.In
	case "out":
		return tr.Out
	case "max":
		return max(tr.In, tr.Out)
	}
	return tr.In + tr.Out
}

// resetAt 最近一次「重置当期基线」的时间，没重置过是 0。
func resetAt(v *store.Server) int64 {
	m, _ := v.Data2("traffic_reset")
	at, _ := bnum(m, "at")
	return int64(at)
}

// sinceReset 本周期内重置过基线：上行、下行都只算重置之后的。
func sinceReset(v *store.Server, tr metrics.Traffic, periodStart time.Time) metrics.Traffic {
	if at := resetAt(v); at <= 0 || at < periodStart.Unix() {
		return tr
	}
	m, _ := v.Data2("traffic_reset")
	in, _ := bnum(m, "in")
	out, _ := bnum(m, "out")
	tr.In -= min(tr.In, uint64(max(in, 0)))
	tr.Out -= min(tr.Out, uint64(max(out, 0)))
	return tr
}

// shownUsed 页面和提醒用的本周期已用量：扣掉重置前的，再叠加手动校准。
func shownUsed(v *store.Server, tr metrics.Traffic, periodStart time.Time) uint64 {
	return applyCalibration(v, dirUsed(v, sinceReset(v, tr, periodStart)), periodStart)
}

// applyCalibration 本周期内校准过：已用 = 校准值 + 校准之后新增的量。
func applyCalibration(v *store.Server, raw uint64, periodStart time.Time) uint64 {
	val, date, base := v.Calibration()
	if date <= 0 || date < periodStart.Unix() {
		return raw
	}
	add := int64(raw) - base
	if add < 0 {
		add = 0
	}
	return uint64(val + add)
}

// trafficRaw 未校准的本周期用量（按方向，重置过基线的从重置算起）。
func (s *Server) trafficRaw(v *store.Server, now time.Time) int64 {
	return int64(dirUsed(v, sinceReset(v, s.trafficOne(v, now), trafficStart(v, now))))
}

// trafficUsed 页面上显示的本周期已用量。
func (s *Server) trafficUsed(v *store.Server, now time.Time) int64 {
	return int64(shownUsed(v, s.trafficOne(v, now), trafficStart(v, now)))
}

// moveBaseline 改了重置日、账期，本周期就换了起点。校准、重置基线时记下的用量是从旧起点数的，换成从新起点数，
// 不然校准之后的用量会少算或多算。old 是改之前的节点；要在改流量方向之前调。用量没读出来时返回 false，这次不能保存。
func (s *Server) moveBaseline(old, v *store.Server) bool {
	read := true
	use := func(from time.Time) metrics.Traffic {
		m := s.metrics.UsageAll(map[string]time.Time{v.SID: from})
		read = read && m != nil
		return m[v.SID]
	}
	starts := func(at int64) (from, to time.Time, moved bool) { // at 那一刻所在的周期，原来和现在各从什么时候算起
		if at <= 0 {
			return
		}
		from, to = trafficStart(old, time.Unix(at, 0)), trafficStart(v, time.Unix(at, 0))
		return from, to, !from.Equal(to)
	}
	at := resetAt(v)
	if from, to, moved := starts(at); moved {
		was, now := use(from), use(to)
		m, _ := v.Data2("traffic_reset")
		in, _ := bnum(m, "in")
		out, _ := bnum(m, "out")
		v.SetData("traffic_reset", map[string]any{"at": at,
			"in": max(int64(in)+int64(now.In)-int64(was.In), 0), "out": max(int64(out)+int64(now.Out)-int64(was.Out), 0)})
	}
	_, date, base := v.Calibration()
	if from, to, moved := starts(date); moved {
		base += int64(dirUsed(v, sinceReset(v, use(to), to))) - int64(dirUsed(old, sinceReset(old, use(from), from)))
		v.SetData("traffic_calibration_base", base)
	}
	return read
}

// redact 访客看不到进程列表（进程名可能暴露服务器上跑了什么）。
func redact(n map[string]any, admin bool) map[string]any {
	if admin {
		return n
	}
	if hideGuestTags.Load() {
		if d, okD := n["data"].(map[string]any); okD {
			d["tags"] = []store.Tag{}
		}
	}
	if st, ok := n["stat"].(protocol.Stat); ok {
		if st.Diagnostics != nil {
			d := *st.Diagnostics
			d.TopProcesses = nil
			st.Diagnostics = &d
		}
		// 访客看不到主机名、内核版本、探针版本和开着的功能、网卡明细与磁盘设备名；统计用的网卡名只留开头两个字符，和页面上显示的一样
		st.Host.Hostname, st.Host.KernelVersion, st.Version, st.Capabilities = "", "", "", nil
		st.Net.Devices = nil
		if sel := st.Net.DeviceSelection; sel != nil {
			names := strings.FieldsFunc(sel.Selected, func(c rune) bool { return c == ',' || c == ' ' })
			for i, x := range names {
				if names[i] = "**"; len(x) > 2 {
					names[i] = x[:2] + "***"
				}
			}
			st.Net.DeviceSelection = &protocol.DeviceSelection{Source: sel.Source, Selected: strings.Join(names, ",")}
		}
		st.Disks = slices.Clone(st.Disks)
		for i := range st.Disks {
			st.Disks[i].Device = ""
		}
		st.DisksDisplay, st.DisksOther = hideDevice(st.DisksDisplay), hideDevice(st.DisksOther)
		if st.DiskIO != nil {
			io := *st.DiskIO
			io.Devices = nil
			st.DiskIO = &io
		}
		n["stat"] = st
	}
	return n
}

func hideDevice(in []protocol.DiskDisplay) []protocol.DiskDisplay {
	out := slices.Clone(in)
	for i := range out {
		out[i].Device, out[i].Raw = "", nil
	}
	return out
}

// cardStat 关了「访客查看节点详情」时，首页只给卡片上要显示的数据。
func cardStat(st protocol.Stat) protocol.Stat {
	out := protocol.Stat{CPU: st.CPU, Load: st.Load, Mem: st.Mem, Uptime: st.Uptime, DiskSummary: st.DiskSummary, FullestDisk: st.FullestDisk,
		ObservedAt: st.ObservedAt, Offline: st.Offline}
	out.Net.Delta, out.Net.Total = st.Net.Delta, st.Net.Total
	out.Host = protocol.Host{Uptime: st.Host.Uptime, Platform: st.Host.Platform, PlatformVersion: st.Host.PlatformVersion}
	if d := st.Diagnostics; d != nil {
		out.Diagnostics = &protocol.Diagnostics{LoadStatus: d.LoadStatus, TemperatureSensors: d.TemperatureSensors, FanSensors: d.FanSensors}
	}
	return out
}

// decorate 补上购买入口（aff）和商家后台链接（merchant，仅管理员）。
func decorate(n map[string]any, v *store.Server, mm map[int64]store.Merchant, admin bool) map[string]any {
	aff, merchant := affFields(v, mm, admin)
	if aff != nil {
		n["aff"] = aff
	} else if d, _ := n["data"].(map[string]any); d != nil { // 购买入口打不开：指向它的「购买同款」标签也不显示
		if ts, _ := d["tags"].([]store.Tag); len(ts) > 0 {
			d["tags"] = slices.DeleteFunc(ts, func(t store.Tag) bool { return t.Kind == "purchase" || t.Href == "/go/"+v.SID })
		}
	}
	if merchant != nil {
		n["merchant"] = merchant
	}
	return n
}

// safeTags 前台展示用的标签副本（名称转成安全字符）。
func safeTags(in []store.Tag) []store.Tag {
	out := make([]store.Tag, len(in))
	for i, t := range in {
		t.Name = safeText(t.Name)
		out[i] = t
	}
	return out
}
