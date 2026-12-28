package server

import (
	"context"
	"errors"
	"math"
	"net"
	"net/http"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

// 服务器列表的批量/快捷操作：排序、改分组、批量编辑、识别地区、网卡列表；以及购买入口点击计数。

func (s *Server) serverActionRoutes(m *http.ServeMux) {
	a := func(pattern string, h http.HandlerFunc) { m.Handle(pattern, s.requireAdmin(h)) }

	// 拖动排序：排在前面的 top 更大
	a("POST /admin/servers/ord", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Servers []string `json:"servers"`
		}
		if readJSON(r, &body) != nil {
			fail(w, 400, "BAD_REQUEST", "参数错误")
			return
		}
		ids := uniqIDs(body.Servers, 5000)
		n := int64(len(ids))
		for i, sid := range ids {
			v, err := s.store.Server(sid)
			if err == nil {
				v.Top = n - int64(i)
				err = s.store.SaveServer(v)
			}
			if err != nil && !errors.Is(err, store.ErrNotFound) {
				fail(w, 500, "INTERNAL", "排序没有全部保存，请刷新后重试", err)
				return
			}
		}
		legacyOK(w, "排序已更新")
	})
	a("POST /admin/servers/{sid}/update-group", func(w http.ResponseWriter, r *http.Request) {
		lack := unread()
		v, err := s.store.Server(r.PathValue("sid"))
		if rowMissing(w, err, "服务器不存在") {
			return
		}
		var body struct {
			GroupIDs []string `json:"group_ids"`
		}
		if readJSON(r, &body) != nil {
			fail(w, 400, "BAD_REQUEST", "参数错误")
			return
		}
		found := s.setGroups(v, body.GroupIDs)
		if lacking(w, lack) {
			return
		}
		if !found {
			fail(w, 400, "INVALID_GROUP", "分组不存在")
			return
		}
		if goneOrFailed(w, s.store.SaveServer(v), "服务器不存在") {
			return
		}
		legacyOK(w, "分组已更新")
	})
	a("POST /api/admin/v1/servers/actions/bulk-edit", s.apiBulkEdit)
	a("POST /api/admin/servers/location-lookup", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Host string `json:"host"`
		}
		_ = readJSON(r, &body)
		host := strings.TrimSpace(body.Host)
		if host == "" || len(host) > 255 {
			fail(w, 400, "BAD_REQUEST", "请填写 IP 或域名")
			return
		}
		ips := []string{strings.Trim(host, "[]")}
		if net.ParseIP(ips[0]) == nil { // 填的是域名：先解析（最多 3 秒）
			ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
			addrs, _ := net.DefaultResolver.LookupHost(ctx, ips[0])
			cancel()
			ips = addrs
		}
		code := s.locate(ips...)
		if code == "" {
			fail(w, 404, "NOT_FOUND", "未识别出国家或地区")
			return
		}
		name := countryZh[code]
		if name == "" {
			name = code
		}
		ok(w, map[string]any{"location": map[string]any{"code": code, "name_zh": name}})
	})
	a("GET /api/admin/v1/servers/{sid}/network-interfaces", func(w http.ResponseWriter, r *http.Request) {
		v, err := s.store.Server(r.PathValue("sid"))
		if rowMissing(w, err, "服务器不存在") {
			return
		}
		ok(w, s.netInterfaces(v))
	})
}

// setGroups 只保留存在的分组；全部无效时返回 false。
func (s *Server) setGroups(v *store.Server, ids []string) bool {
	known := s.groupNames()
	var keep []string
	for _, id := range uniqIDs(ids, 100) {
		if _, okG := known[id]; okG {
			keep = append(keep, id)
		}
	}
	if len(keep) == 0 {
		return false
	}
	v.GroupIDs = keep
	return true
}

func (s *Server) apiBulkEdit(w http.ResponseWriter, r *http.Request) {
	var body struct {
		SIDs  []string       `json:"sids"`
		Patch map[string]any `json:"patch"`
	}
	if readJSON(r, &body) != nil || len(body.SIDs) == 0 || len(body.Patch) == 0 {
		fail(w, 400, "BAD_REQUEST", "参数错误")
		return
	}
	p := body.Patch
	results := []map[string]any{}
	okN := 0
	portKept := 0 // 存了 SSH 密码、端口没改的
	_, hasPort := num(p["sshPort"])
	_, urlSet := p["agentReportServer"].(string)
	urlN := map[string]int{} // 上报地址：各种结果的台数，见 switchNote
	for _, sid := range uniqIDs(body.SIDs, 1000) {
		res := map[string]any{"sid": sid, "success": false}
		lack := unread()
		v, err := s.store.Server(sid)
		if errors.Is(err, store.ErrNotFound) {
			res["message"], res["errorCode"] = "服务器不存在", "NOT_FOUND"
			results = append(results, res)
			continue
		}
		if err != nil {
			res["message"], res["errorCode"] = dbDownText, "DB_READ_FAILED"
			results = append(results, res)
			continue
		}
		keepPort := hasPort && s.credState(sid)["hasSavedPassword"] == true
		if keepPort && len(p) == 1 {
			res["message"], res["errorCode"] = "存了 SSH 密码，端口没改，请到编辑页修改并重新填写密码", "SSH_PASSWORD_SAVED"
			results = append(results, res)
			continue
		}
		msg := s.applyBulkPatch(v, p)
		if lack() { // 分组、存没存 SSH 密码没读到：不能说成分组不存在，也不能去改存了密码的端口
			res["message"], res["errorCode"] = dbDownText, "DB_READ_FAILED"
			results = append(results, res)
			continue
		}
		if msg != "" {
			res["message"], res["errorCode"] = msg, "INVALID"
			results = append(results, res)
			continue
		}
		prevOwn := ownReport(v)
		ac := map[string]any{}
		for from, to := range map[string]string{"agentReportServer": "reportServer", "agentReportInterval": "reportInterval", "agentAutoUpgradeEnabled": "autoUpgradeEnabled"} {
			if x, has := p[from]; has {
				ac[to] = x
			}
		}
		_, msg = s.applyAgentConf(v, ac)
		if msg != "" {
			res["message"], res["errorCode"] = msg, "INVALID"
			results = append(results, res)
			continue
		}
		if urlSet && s.needSwitch(v, s.wantPanel(v)) && s.agent(sid) != nil && !hasFeature(v, protocol.FeaturePanelSwitch) {
			res["message"], res["errorCode"] = agentTooOldMsg, "AGENT_TOO_OLD"
			urlN["old"]++
			results = append(results, res)
			continue
		}
		if err := s.store.SaveServer(v); err != nil {
			res["message"], res["errorCode"] = saveText("保存失败", err), "INTERNAL"
			if errors.Is(err, store.ErrNotFound) {
				res["message"], res["errorCode"] = "服务器不存在", "NOT_FOUND"
			}
			results = append(results, res)
			continue
		}
		if err := s.saveAutoUpgrade(sid, ac); err != nil {
			res["message"], res["errorCode"] = saveText("自动升级开关保存失败", err), "INTERNAL"
			results = append(results, res)
			continue
		}
		if urlSet {
			st := "already"
			switch need, sent := s.startRollout(v, prevOwn); {
			case sent:
				st = "switching"
			case need:
				st = "offline"
			case v.AgentVersion == "" && s.agent(sid) == nil:
				st = "new"
			}
			urlN[st]++
			res["reportSwitch"] = st
		}
		if len(ac) > 0 {
			s.pushAgentConfig(sid)
		}
		res["success"] = true
		okN++
		if keepPort {
			portKept++
		}
		results = append(results, res)
	}
	if okN > 0 {
		s.audit(r, "servers_bulk_updated", map[string]any{"count": okN})
	}
	failN := len(results) - okN
	out := map[string]any{"success": true, "status": 1, "data": map[string]any{
		"total": len(results), "successCount": okN, "failedCount": failN, "results": results, "reportSwitch": urlN}}
	var notes []string
	if portKept > 0 {
		notes = append(notes, "其中 "+strconv.Itoa(portKept)+" 个存了 SSH 密码，端口没改，请到编辑页修改")
	}
	if t := switchNote(urlN); t != "" {
		notes = append(notes, "上报地址："+t)
	}
	if len(notes) > 0 {
		head := "已更新 " + strconv.Itoa(okN) + " 个节点"
		if failN > 0 {
			head += "，" + strconv.Itoa(failN) + " 个失败"
		}
		out["message"] = head + "；" + strings.Join(notes, "；")
	}
	writeJSON(w, 200, out)
}

// switchNote 批量改上报地址后，各台节点切得怎么样。
func switchNote(n map[string]int) string {
	var out []string
	for _, x := range [][2]string{
		{"switching", "台切换中"},
		{"offline", "台离线，连上后自动切换（旧地址已经不能用的，要到节点上重新运行安装命令）"},
		{"old", "台 Agent 版本太旧没有改，请先升级"},
		{"already", "台已经在用"},
		{"new", "台还没装 Agent，安装时直接用新地址"},
	} {
		if c := n[x[0]]; c > 0 {
			out = append(out, strconv.Itoa(c)+" "+x[1])
		}
	}
	return strings.Join(out, "；")
}

func num(v any) (float64, bool) {
	f, okF := v.(float64)
	return f, okF && !math.IsNaN(f) && !math.IsInf(f, 0)
}

// applyBulkPatch 批量编辑支持的字段。
func (s *Server) applyBulkPatch(v *store.Server, p map[string]any) string {
	old := *v
	if f, okP := num(p["sshPort"]); okP && (f < 1 || f > 65535 || f != math.Trunc(f)) {
		return "SSH 端口需为 1–65535 的整数"
	}
	if raw, okG := p["groupIds"].([]any); okG {
		ids := []string{}
		for _, x := range raw {
			if id, okS := x.(string); okS {
				ids = append(ids, id)
			}
		}
		if !s.setGroups(v, ids) {
			return "分组不存在"
		}
	}
	if f, okP := num(p["sshPort"]); okP && s.credState(v.SID)["hasSavedPassword"] != true { // 存了密码的不改端口：密码不能自动发给新端口
		ssh, _ := v.Data2("ssh")
		ssh["port"] = int(f)
		v.SetData("ssh", ssh)
	}
	b := v.Billing()
	if b == nil {
		b = map[string]any{}
	}
	changed := false
	if d, okD := p["expireDate"].(string); okD {
		t, err := time.ParseInLocation("2006-01-02", d, time.FixedZone("UTC+8", 8*3600))
		if err != nil {
			return "到期日期格式不正确"
		}
		was := v.ExpireTime
		v.ExpireTime = t.Add(24*time.Hour - time.Second).Unix()
		if b["renewDay"] != nil && v.ExpireTime != was { // 以后按新日子续
			delete(b, "renewDay")
			changed = true
		}
	}
	for _, k := range []string{"price", "manualRateCNY", "periodDays", "graceDays"} {
		if f, okF := num(p[k]); okF && f >= 0 {
			b[k], changed = f, true
		}
	}
	if c, okC := p["currency"].(string); okC && len(c) >= 3 && len(c) <= 5 {
		if _, okR := num(p["manualRateCNY"]); !okR && fmtCur(c) != fmtCur(b["currency"]) { // 手动汇率是原来那个币种的，不能接着用
			delete(b, "manualRateCNY")
		}
		b["currency"], changed = strings.ToUpper(c), true
	}
	if c, okC := p["cycle"].(string); okC {
		switch c {
		case "monthly", "quarterly", "semiannual", "yearly", "two_yearly", "three_yearly", "one_time", "custom":
			b["cycle"], changed = c, true
		}
	}
	if noCustomDays(b) && (p["cycle"] != nil || p["periodDays"] != nil) {
		return customDaysMsg
	}
	for _, k := range []string{"autoRenew", "offlineAsNoRenew"} {
		if x, okB := p[k].(bool); okB {
			b[k], changed = x, true
		}
	}
	if f, okU := num(p["trafficUnitBase"]); okU && (f == 1000 || f == 1024) {
		if old := unitBase(v); old != f { // 填的数字不变，存的字节数跟着换算
			v.TrafficLimit = rebaseQuota(v.TrafficLimit, old, f)
			for _, x := range [][3]string{{"tiered", "tiers", "upToBytes"}, {"package", "packages", "sizeBytes"}} {
				list, _ := mm(b[x[0]])[x[1]].([]any)
				for _, it := range list {
					if n := fnum(mm(it)[x[2]], 0); n > 0 { // 档位、流量包都是按 GB 填的
						mm(it)[x[2]], changed = math.Round(n/math.Pow(old, 3)*math.Pow(f, 3)), true
					}
				}
			}
		}
		t, _ := v.Data2("traffic")
		t["unitBase"] = int(f)
		v.SetData("traffic", t)
	}
	if changed {
		recheckRenew(old.Billing(), b)
		v.SetData("billing", b)
	}
	if !s.moveBaseline(&old, v) {
		return dbDownText
	}
	return ""
}

// rebaseQuota 换流量单位进制时，让编辑页上填的配额数字不变：1 TB 还是 1 TB，500 GB 还是 500 GB。
func rebaseQuota(n int64, from, to float64) int64 {
	gb := float64(n) / math.Pow(from, 3)
	if tb := math.Round(gb/from*100) / 100; tb >= 1 && math.Abs(tb*from-gb) < 0.005 {
		return int64(math.Round(tb * math.Pow(to, 4)))
	}
	return int64(math.Round(gb * math.Pow(to, 3)))
}

// netInterfaces 后台"统计网卡"候选：来自探针最近一次上报。
func (s *Server) netInterfaces(v *store.Server) map[string]any {
	devices := []map[string]any{}
	recommended := []string{}
	var sel any
	if l, okL := s.hub.Snapshot()[v.SID]; okL {
		st := l.Stat
		names := make([]string, 0, len(st.Net.Devices))
		for n := range st.Net.Devices {
			names = append(names, n)
		}
		sort.Strings(names)
		counted := map[string]bool{}
		if st.Net.DeviceSelection != nil {
			for _, n := range strings.Split(st.Net.DeviceSelection.Selected, ",") {
				counted[strings.TrimSpace(n)] = true
			}
			sel = map[string]any{"source": st.Net.DeviceSelection.Source, "selected": st.Net.DeviceSelection.Selected}
			if want := parseDevices(v.DataString("device")); len(want) > 0 && len(names) > 0 { // 手动填的，以及节点上没有的
				miss := slices.DeleteFunc(slices.Clone(want), func(n string) bool { return slices.Contains(names, n) })
				sel = map[string]any{"source": st.Net.DeviceSelection.Source, "selected": st.Net.DeviceSelection.Selected,
					"configured": strings.Join(want, ","), "missing": strings.Join(miss, ","), "configuredUnresolved": len(miss) > 0}
			}
		}
		for _, n := range names {
			d := st.Net.Devices[n]
			virt := skipIfaceName(n)
			rec := !virt
			if rec {
				recommended = append(recommended, n)
			}
			devices = append(devices, map[string]any{"name": n, "inBytes": d.Total.In, "outBytes": d.Total.Out,
				"totalBytes": d.Total.In + d.Total.Out, "isVirtual": virt, "isRecommended": rec, "isDefaultDevice": counted[n] && rec})
		}
	}
	return map[string]any{"devices": devices, "recommended": recommended, "deviceSelection": sel}
}

// previewServer 按表单里还没保存的值算一份节点，用来预览本期用量。
func (s *Server) previewServer(old *store.Server, b map[string]any) *store.Server {
	v := *old
	if d, ok := bnum(b, "resetDay"); ok {
		v.TrafficReset = min(max(int(d), 1), 31)
	}
	if l, ok := bnum(b, "limit"); ok && l >= 0 {
		v.TrafficLimit = int64(l)
	}
	if e, ok := bnum(b, "expire_time"); ok {
		v.ExpireTime = int64(e)
	}
	if c, ok := b["billing_cycle"].(string); ok {
		v.SetData("billing", mergeMap(v.Billing(), map[string]any{"cycle": c, "periodDays": b["billing_period_days"]}))
	}
	day, _ := bnum(b, "renew_day")
	keepRenewDay(&v, old.ExpireTime, int(day))
	if c, ok := b["traffic_cycle"].(string); ok {
		v.SetData("traffic", map[string]any{"cycle": c, "cycleSource": b["traffic_cycle_source"], "resetMinute": b["resetMinute"],
			"periodDays": b["traffic_period_days"], "anchorTime": b["traffic_anchor_time"]})
	}
	s.moveBaseline(old, &v)
	var f serverForm // 方向、校准和保存时用同一套算法，看到的就是保存后的
	if d, ok := b["direction"].(string); ok {
		f.TrafficDirection = &d
	}
	if x, ok := bnum(b, "calibration_value"); ok && b["calibration_mode"] == "override" {
		n := int64(x)
		f.TrafficCalib = &n
	}
	s.applyTraffic(&v, &f)
	return &v
}

// skipIfaceName 与探针一致：虚拟网卡默认不计入流量。
func skipIfaceName(n string) bool {
	for _, p := range []string{"lo", "docker", "veth", "br-", "virbr", "vnet", "tun", "tap", "cni", "flannel", "cali", "kube", "ifb", "wg", "zt",
		"utun", "warp", "CloudflareWARP", "tailscale", "Tailscale", "sit", "gre", "ip6tnl", "he-ipv6"} {
		if strings.HasPrefix(n, p) {
			return true
		}
	}
	return false
}

// ---------- 购买入口点击 ----------

var affSeen = struct {
	sync.Mutex
	m map[string]time.Time
}{m: map[string]time.Time{}}

// countAffClick 同一 IP 一小时内只计一次。
func (s *Server) countAffClick(sid, ip string) {
	k := sid + "|" + ip
	now := time.Now()
	affSeen.Lock()
	if t, okT := affSeen.m[k]; okT && now.Sub(t) < time.Hour {
		affSeen.Unlock()
		return
	}
	affSeen.m[k] = now
	if len(affSeen.m) > 20000 {
		for kk, t := range affSeen.m {
			if now.Sub(t) > time.Hour {
				delete(affSeen.m, kk)
			}
		}
	}
	affSeen.Unlock()
	if v, err := s.store.Server(sid); err == nil {
		v.SetData("aff_click_total", float64(v.AffClicks()+1))
		_ = s.store.SaveServer(v)
	}
}

// affFields 前台卡片的购买入口（aff）与商家后台链接（merchant，仅管理员）。
func affFields(v *store.Server, mm map[int64]store.Merchant, admin bool) (aff, merchant any) {
	m, okM := mm[v.MerchantID()]
	if !okM {
		return nil, nil
	}
	if admin && m.AdminURL != "" {
		merchant = map[string]any{"id": m.ID, "name": m.Name, "admin_url": m.AdminURL}
	}
	if m.AffURL != "" && v.AffPublic() {
		b := v.Billing()
		var price, currency, cycle, periodDays any
		if b != nil {
			price, currency, cycle, periodDays = b["price"], b["currency"], b["cycle"], b["periodDays"]
			if p, okS := price.(string); okS && strings.TrimSpace(p) == "" {
				price = nil
			}
		}
		aff = map[string]any{"merchantName": m.Name, "price": price, "currency": currency, "cycle": cycle,
			"periodDays": periodDays, "goPath": "/go/" + v.SID}
	}
	return aff, merchant
}

var calibKeys = []string{"traffic_calibration_value", "traffic_calibration_date", "traffic_calibration_base", "traffic_calibration_kind"}

// trafficRoutes 编辑页"本期用量与对账"：流量预览、清除校准、重置当期基线。
func (s *Server) trafficRoutes(m *http.ServeMux) {
	a := func(pattern string, h http.HandlerFunc) { m.Handle(pattern, s.requireAdmin(h)) }
	load := func(w http.ResponseWriter, r *http.Request) *store.Server {
		v, err := s.store.Server(r.PathValue("sid"))
		if rowMissing(w, err, "服务器不存在") {
			return nil
		}
		return v
	}
	stats := func(v *store.Server) any {
		now := time.Now()
		return nodeView(v, nil, s.groupNames(), s.trafficOne(v, now), now)["traffic_stats"]
	}
	a("POST /admin/servers/{sid}/traffic-preview", func(w http.ResponseWriter, r *http.Request) {
		if v := load(w, r); v != nil {
			var b map[string]any
			_ = readJSON(r, &b)
			lack := unread()
			now, then := stats(v), stats(s.previewServer(v, b))
			if !lacking(w, lack) { // 不能显示成用了 0
				legacyOK(w, map[string]any{"current": now, "preview": then})
			}
		}
	})
	a("POST /admin/servers/{sid}/clear-calibration", func(w http.ResponseWriter, r *http.Request) {
		v := load(w, r)
		if v == nil {
			return
		}
		for _, k := range calibKeys {
			v.SetData(k, nil)
		}
		if goneOrFailed(w, s.store.SaveServer(v), "服务器不存在") {
			return
		}
		legacyOK(w, "已清除本期流量校准")
	})
	a("POST /admin/servers/{sid}/reset-traffic-period", func(w http.ResponseWriter, r *http.Request) {
		v := load(w, r)
		if v == nil {
			return
		}
		now, lack := time.Now(), unread()
		tr := s.trafficOne(v, now) // 以当前累计为新起点：本期上行、下行、已用都从 0 开始
		if lacking(w, lack) {      // 起点存成 0 就等于没重置
			return
		}
		v.SetData("traffic_reset", map[string]any{"at": now.Unix(), "in": tr.In, "out": tr.Out})
		for _, k := range calibKeys {
			v.SetData(k, nil)
		}
		if goneOrFailed(w, s.store.SaveServer(v), "服务器不存在") {
			return
		}
		legacyOK(w, "已重置当期流量基线")
	})
	// Agent 检测：在线状态、版本与探针上报的能力
	a("POST /admin/servers/{sid}/capabilities", func(w http.ResponseWriter, r *http.Request) {
		v := load(w, r)
		if v == nil {
			return
		}
		out := s.detectCaps(r.Context(), v)
		legacyOK(w, out)
	})
}
