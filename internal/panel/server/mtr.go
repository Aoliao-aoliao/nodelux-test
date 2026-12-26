package server

import (
	"bytes"
	"cmp"
	"context"
	"crypto/sha1"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"math"
	"net"
	"net/http"
	"regexp"
	"slices"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

// MTR 路由检测：手动检测、每台节点的定时计划、路由看板、快照。

// ---------- 跳点归属（ip-api.com 批量查询，带缓存） ----------

type hopGeo struct {
	Country string  `json:"countryCode"`
	City    string  `json:"city"`
	Lat     float64 `json:"lat"`
	Lon     float64 `json:"lon"`
	AS      string  `json:"as"`
	Org     string  `json:"org"`
	At      int64   `json:"-"`
}

var (
	geoMu    sync.Mutex
	geoCache = map[string]*hopGeo{}
	asRe     = regexp.MustCompile(`^(AS\d+)\s*(.*)$`)
)

func isPublicIP(s string) bool {
	ip := net.ParseIP(s)
	return ip != nil && !ip.IsPrivate() && !ip.IsLoopback() && !ip.IsLinkLocalUnicast() && !ip.IsUnspecified() &&
		!(ip.To4() != nil && ip.To4()[0] == 100 && ip.To4()[1]&0xc0 == 64) // 100.64/10 运营商内网
}

var (
	geoReqMu sync.Mutex // 一次只发一个查询，两次之间至少隔 5 秒：免费接口一分钟只让查十几次
	geoLast  time.Time
)

// geoCached 已经查过的归属，以及还缺哪些。
func geoCached(ips []string) (map[string]*hopGeo, []string) {
	out := map[string]*hopGeo{}
	var need []string
	geoMu.Lock()
	defer geoMu.Unlock()
	for _, ip := range ips {
		if g, ok := geoCache[ip]; ok && time.Now().Unix()-g.At < 7*86400 {
			out[ip] = g
		} else if isPublicIP(ip) && !slices.Contains(need, ip) {
			need = append(need, ip)
		}
	}
	return out, need
}

// lookupGeo 批量查询 IP 归属，最多 100 个；失败的不影响结果。
func lookupGeo(ctx context.Context, ips []string) map[string]*hopGeo {
	out, need := geoCached(ips)
	if len(need) == 0 {
		return out
	}
	geoReqMu.Lock()
	defer geoReqMu.Unlock()
	if out, need = geoCached(ips); len(need) == 0 { // 排队时别的检测可能已经查到了
		return out
	}
	if d := 5*time.Second - time.Since(geoLast); d > 0 {
		select {
		case <-time.After(d):
		case <-ctx.Done():
			return out
		}
	}
	defer func() { geoLast = time.Now() }()
	if len(need) > 100 {
		need = need[:100]
	}
	var body []map[string]string
	for _, ip := range need {
		body = append(body, map[string]string{"query": ip, "fields": "status,query,countryCode,city,lat,lon,as,org", "lang": "zh-CN"})
	}
	b, _ := json.Marshal(body)
	cctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(cctx, http.MethodPost, "http://ip-api.com/batch", bytes.NewReader(b))
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return out
	}
	defer resp.Body.Close()
	var res []struct {
		hopGeo
		Status string `json:"status"`
		Query  string `json:"query"`
	}
	if json.NewDecoder(resp.Body).Decode(&res) != nil {
		return out
	}
	geoMu.Lock()
	defer geoMu.Unlock()
	if len(geoCache) > 20000 {
		geoCache = map[string]*hopGeo{}
	}
	for _, r := range res {
		g := r.hopGeo
		if r.Status != "success" { // 保留地址之类本来就查不到的，也记下来，不反复查
			g = hopGeo{}
		}
		g.At = time.Now().Unix()
		geoCache[r.Query] = &g
		out[r.Query] = &g
	}
	return out
}

var (
	geoAsked = map[string]time.Time{} // 什么时候放到后台去查的，归 geoMu 管
	geoQueue []string                 // 后台等着查的
	geoBusy  bool                     // 后台正在查
)

const geoAgain = 5 * time.Minute // 没查到的隔这么久再查，不然每打开一次页面都要查一遍

// geoSoon 已经查过的归属；没查过的放到后台查，不让打开页面的人等着，下次再来就有了。wait 是刚去查、还没回来的。
func geoSoon(ips []string) (out map[string]*hopGeo, wait []string) {
	out, need := geoCached(ips)
	now := time.Now()
	geoMu.Lock()
	defer geoMu.Unlock()
	if len(geoAsked) > 20000 {
		geoAsked = map[string]time.Time{}
	}
	for _, ip := range need {
		if now.Sub(geoAsked[ip]) >= geoAgain {
			geoAsked[ip] = now
			geoQueue = append(geoQueue, ip)
		}
		if now.Sub(geoAsked[ip]) < 20*time.Second { // 排队加上查询，一般不会超过这么久
			wait = append(wait, ip)
		}
	}
	if len(geoQueue) > 0 && !geoBusy {
		geoBusy = true
		go geoWork()
	}
	return out, wait
}

// geoWork 把排队的查完，一次最多 100 个。
func geoWork() {
	for {
		geoMu.Lock()
		if len(geoQueue) == 0 {
			geoQueue, geoBusy = nil, false
			geoMu.Unlock()
			return
		}
		n := min(len(geoQueue), 100)
		ips := geoQueue[:n:n]
		geoQueue = geoQueue[n:]
		geoMu.Unlock()
		lookupGeo(context.Background(), ips)
	}
}

// enrichHops 把探针的原始跳点加上归属信息，字段名和前端一致。没查过归属的标上 geoPending，页面过两秒再来取。
func (s *Server) enrichHops(hops []protocol.MTRHop) []map[string]any {
	geo, wait := geoSoon(hopIPs(hops))
	out := decorateHops(hops, geo)
	for _, h := range out {
		if slices.Contains(wait, h["host"].(string)) {
			h["geoPending"] = true
		}
	}
	return out
}

func hopIPs(hops []protocol.MTRHop) []string {
	var ips []string
	for _, h := range hops {
		if h.Host != "*" {
			ips = append(ips, h.Host)
		}
	}
	return ips
}

func decorateHops(hops []protocol.MTRHop, geo map[string]*hopGeo) []map[string]any {
	out := []map[string]any{}
	for _, h := range hops {
		m := map[string]any{"hop": h.Hop, "host": h.Host, "hopIp": h.Host, "sent": h.Sent, "loss": h.Loss, "lossPct": h.Loss,
			"avgMs": h.Avg, "bestMs": h.Best, "worstMs": h.Worst, "lastMs": h.Last, "stdDev": h.StdDev,
			"avg": h.Avg, "best": h.Best, "worst": h.Worst, "last": h.Last}
		if h.Host != "*" && !isPublicIP(h.Host) {
			m["isPrivate"] = true
		}
		if g := geo[h.Host]; g != nil {
			asn, org := "", g.Org
			if mm := asRe.FindStringSubmatch(g.AS); mm != nil {
				asn = mm[1]
				if org == "" {
					org = mm[2]
				}
			}
			m["asn"], m["org"] = asn, safeText(org)
			m["country"], m["city"] = g.Country, safeText(g.City)
			if g.Lat != 0 || g.Lon != 0 {
				m["latitude"], m["longitude"], m["geoPrecision"] = g.Lat, g.Lon, "city"
			}
		}
		out = append(out, m)
	}
	return out
}

// ---------- 快照 ----------

type mtrSnap struct {
	ID, SID, TargetKey, TargetHost, Label, Family, Trigger, ScheduleID, Address, RouteHash string
	Reached                                                                                bool
	EndpointAvg                                                                            *float64
	EndpointLoss                                                                           float64
	Hops                                                                                   []map[string]any
	CreatedAt                                                                              int64
}

const snapCols = `id,sid,target_key,target_host,label,family,trigger_type,schedule_id,address,reached,endpoint_avg,endpoint_loss,route_hash,hops,created_at`

func scanSnap(sc interface{ Scan(...any) error }) (*mtrSnap, error) {
	var m mtrSnap
	var reached int
	var avg sql.NullFloat64
	var hops string
	if err := sc.Scan(&m.ID, &m.SID, &m.TargetKey, &m.TargetHost, &m.Label, &m.Family, &m.Trigger, &m.ScheduleID, &m.Address,
		&reached, &avg, &m.EndpointLoss, &m.RouteHash, &hops, &m.CreatedAt); err != nil {
		return nil, err
	}
	m.Reached = reached == 1
	if avg.Valid {
		v := avg.Float64
		m.EndpointAvg = &v
	}
	_ = json.Unmarshal([]byte(hops), &m.Hops)
	return &m, nil
}

func (s *Server) snaps(q string, args ...any) []*mtrSnap {
	rows, err := s.store.DB.Query(`SELECT `+snapCols+` FROM mtr_snapshots WHERE `+q, args...)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []*mtrSnap
	for rows.Next() {
		if m, err := scanSnap(rows); err == nil {
			out = append(out, m)
		}
	}
	return out
}

type mtrTaskParams struct {
	Host       string `json:"host"`
	Count      int    `json:"count"`
	Family     string `json:"family"`
	Label      string `json:"label"`
	ScheduleID string `json:"scheduleId"`
}

func manualKey(host, fam string) string { return "manual:" + fam + ":" + strings.ToLower(host) }

func (s *Server) ingestMTR(t *taskRow, raw json.RawMessage) {
	var res protocol.MTRResult
	var p mtrTaskParams
	if json.Unmarshal(raw, &res) != nil || json.Unmarshal(t.Params, &p) != nil {
		return
	}
	protocol.Clean(&res)
	ips := hopIPs(res.Hops)
	geo, need := geoCached(ips) // 先用查过的，不等联网：这里占着探针的连接
	hops := decorateHops(res.Hops, geo)
	var path []string
	for _, h := range res.Hops {
		path = append(path, h.Host)
	}
	sum := sha1.Sum([]byte(strings.Join(path, ">")))
	var avg *float64
	loss := 100.0
	if n := len(res.Hops); n > 0 {
		last := res.Hops[n-1]
		avg, loss = last.Avg, last.Loss
	}
	trig, key := "manual", manualKey(p.Host, p.Family)
	if p.ScheduleID != "" {
		trig, key = "schedule", "sch:"+p.ScheduleID
	}
	hb, _ := json.Marshal(hops)
	reached := 0
	if res.Reached {
		reached = 1
	}
	_, _ = s.store.DB.Exec(`INSERT INTO mtr_snapshots(`+snapCols+`) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		t.ID, t.SID, key, p.Host, p.Label, p.Family, trig, p.ScheduleID, res.Address, reached, avg, loss,
		hex.EncodeToString(sum[:8]), string(hb), time.Now().Unix())
	s.lines.mu.Lock()
	s.lines.data = nil
	s.lines.mu.Unlock()
	check := func(hops []map[string]any) {
		if trig == "schedule" {
			s.routeChecked(t.SID, key, p, hops, avg, loss)
		}
	}
	if len(need) == 0 {
		check(hops)
	} else {
		go s.enrichLater(t.ID, res.Hops, ips, check)
	}
	// 每个目标最多留 200 份；手动快照只留最近 20 份
	keep := 200
	if trig == "manual" {
		keep = 20
	}
	_, _ = s.store.DB.Exec(`DELETE FROM mtr_snapshots WHERE sid=? AND target_key=? AND id NOT IN (SELECT id FROM mtr_snapshots WHERE sid=? AND target_key=? ORDER BY created_at DESC LIMIT ?)`,
		t.SID, key, t.SID, key, keep)
}

// enrichLater 联网查跳点归属，查到后更新快照，再判断线路有没有变；没查全的过几分钟再试，最多 4 次。
func (s *Server) enrichLater(id string, raw []protocol.MTRHop, ips []string, check func([]map[string]any)) {
	for i := range 4 {
		time.Sleep(time.Duration(i) * time.Minute)
		geo := lookupGeo(context.Background(), ips)
		if _, need := geoCached(ips); len(need) > 0 && i < 3 {
			continue
		}
		hops := decorateHops(raw, geo)
		b, _ := json.Marshal(hops)
		if _, err := s.store.DB.Exec(`UPDATE mtr_snapshots SET hops=? WHERE id=?`, string(b), id); err != nil {
			return
		}
		s.lines.mu.Lock()
		s.lines.data = nil
		s.lines.mu.Unlock()
		check(hops)
		return
	}
}

// ---------- 定时计划 ----------

type mtrSchedule struct {
	ID            string `json:"id"`
	TargetHost    string `json:"targetHost"`
	Label         string `json:"label,omitempty"` // 方案里填的目标名称
	AddressFamily string `json:"addressFamily"`
	IntervalType  string `json:"intervalType"`
	MtrCount      int    `json:"mtrCount"`
	Enabled       bool   `json:"enabled"`
	ConfigVersion int    `json:"configVersion"`
	CreatedAt     int64  `json:"createdAt"`
	LastRunAt     int64  `json:"lastRunAt"`
	RetryAt       int64  `json:"retryAt,omitempty"`       // 上次没测成，这个时间再试
	Fails         int    `json:"fails,omitempty"`         // 连续没测成的次数
	LastError     string `json:"lastError,omitempty"`     // 上次没测成的原因，测成后清掉
	PolicyID      string `json:"policyId,omitempty"`      // 由路由监控方案生成的受管计划
	PolicyEnabled bool   `json:"policyEnabled,omitempty"` // 上次同步时方案的开关
}

// due 到点该测了。上次的时间记在将来，是系统时间跳过以后又改回来了，也算到点，不然要等到那一天才会再测。
func (sc *mtrSchedule) due(now int64) bool {
	return sc.Enabled && (now-sc.LastRunAt >= intervalSec[sc.IntervalType] || sc.LastRunAt > now+60 || sc.RetryAt > 0 && now >= sc.RetryAt)
}

var mtrMu sync.Mutex

const mtrMaxSchedules = 20

var intervalSec = map[string]int64{"hourly": 3600, "daily": 86400, "weekly": 7 * 86400}

func (s *Server) mtrSchedules(sid string) []*mtrSchedule {
	var all map[string][]*mtrSchedule
	_, _ = s.store.GetSetting("mtr.schedules", &all)
	return all[sid]
}

func (s *Server) saveMTRSchedules(sid string, list []*mtrSchedule) error {
	var all map[string][]*mtrSchedule
	_, _ = s.store.GetSetting("mtr.schedules", &all)
	if all == nil {
		all = map[string][]*mtrSchedule{}
	}
	if len(list) == 0 {
		delete(all, sid)
	} else {
		all[sid] = list
	}
	return s.store.SetSetting("mtr.schedules", all)
}

var hostRe = regexp.MustCompile(`^[A-Za-z0-9.-]{1,253}$`)

func validTarget(h string) bool {
	if net.ParseIP(h) != nil {
		return true
	}
	return hostRe.MatchString(h) && strings.Contains(h, ".") && !strings.HasPrefix(h, "-")
}

func (s *Server) scheduleView(sid string, sc *mtrSchedule) map[string]any {
	key := "sch:" + sc.ID
	v := map[string]any{"id": sc.ID, "targetHost": sc.TargetHost, "addressFamily": sc.AddressFamily, "intervalType": sc.IntervalType,
		"mtrCount": sc.MtrCount, "enabled": sc.Enabled, "configVersion": sc.ConfigVersion, "policyId": nil, "policyName": nil, "managed": sc.PolicyID != "",
		"linkedEnabledRuleCount": 0, "executionState": "idle", "lastAttemptAt": nil, "lastResultAt": nil, "nextRunAtIso": nil,
		"lastOutcome": map[string]any{"lastOutcome": "unknown", "reason": "no_result"}, "lastEndpoint": nil}
	if sc.Enabled {
		next := sc.LastRunAt + intervalSec[sc.IntervalType]
		if sc.LastRunAt == 0 || next < time.Now().Unix() {
			next = time.Now().Unix() + 60
		}
		v["nextRunAtIso"] = time.Unix(next, 0).UTC().Format(time.RFC3339)
	}
	if sc.LastRunAt > 0 {
		v["lastAttemptAt"] = sc.LastRunAt
	}
	if sv, err := s.store.Server(sid); err == nil {
		n := 0
		for _, r := range s.rulesCached() {
			if routeRuleFor(r, sv, sc.TargetHost, sc.ID) {
				n++
			}
		}
		v["linkedEnabledRuleCount"] = n
	}
	if sc.PolicyID != "" {
		v["policyId"] = sc.PolicyID
		for _, p := range s.mtrPolicies() {
			if p.ID == sc.PolicyID {
				v["policyName"] = p.Name
			}
		}
	}
	if ss := s.snaps(`sid=? AND target_key=? ORDER BY created_at DESC LIMIT 1`, sid, key); len(ss) > 0 {
		m := ss[0]
		oc := "complete"
		if !m.Reached {
			oc = "partial"
		}
		v["lastResultAt"] = m.CreatedAt
		v["lastOutcome"] = map[string]any{"lastOutcome": oc, "endpointConfirmed": m.Reached, "eligible": true}
		fam := "ipv4"
		if strings.Contains(m.Address, ":") {
			fam = "ipv6"
		}
		v["lastEndpoint"] = map[string]any{"resolvedAddress": m.Address, "family": fam}
	}
	if why := s.planWhy(sid, sc); why != "" {
		o := v["lastOutcome"].(map[string]any)
		o["reason"] = why
		if sc.LastError != "" {
			o["lastOutcome"] = "failed"
		}
	}
	if t := s.runningMTR(sid, sc.ID); t {
		v["executionState"] = "running"
	}
	return v
}

func (s *Server) runningMTR(sid, scheduleID string) bool {
	rows, err := s.store.DB.Query(`SELECT params FROM agent_tasks WHERE sid=? AND kind='mtr' AND status='running' AND expire_at > ?`, sid, time.Now().Unix())
	if err != nil {
		return false
	}
	defer rows.Close()
	for rows.Next() {
		var p string
		var mp mtrTaskParams
		if rows.Scan(&p) == nil && json.Unmarshal([]byte(p), &mp) == nil && mp.ScheduleID == scheduleID {
			return true
		}
	}
	return false
}

func (s *Server) runSchedule(v *store.Server, sc *mtrSchedule, source string) error {
	_, err := s.dispatchTask(v, "mtr", mtrTaskParams{Host: sc.TargetHost, Label: sc.Label, Count: sc.MtrCount, Family: sc.AddressFamily, ScheduleID: sc.ID},
		source, 30+sc.MtrCount*3)
	return err
}

// RunMTRScheduler 每分钟检查到点的计划。
func (s *Server) RunMTRScheduler(ctx context.Context) {
	tk := time.NewTicker(20 * time.Second)
	defer tk.Stop()
	var lastResync time.Time
	for {
		select {
		case <-ctx.Done():
			return
		case <-tk.C:
		}
		if time.Since(lastResync) >= 10*time.Minute { // 方案的动态范围（分组、标签变化）每 10 分钟同步一次
			lastResync = time.Now()
			s.resyncPolicies()
			// 快照保留 30 天
			_, _ = s.store.DB.Exec(`DELETE FROM mtr_snapshots WHERE created_at < ?`, time.Now().Unix()-30*86400)
			_, _ = s.store.DB.Exec(`DELETE FROM mtr_changes WHERE started_at < ?`, time.Now().Unix()-90*86400)
		}
		now := time.Now().Unix()
		mtrTick.Store(now)
		s.expireSchedules(now)
		busy := s.mtrRunning(now)
		type job struct {
			sid string
			sc  mtrSchedule
		}
		var due []job
		mtrMu.Lock()
		var all map[string][]*mtrSchedule
		_, _ = s.store.GetSetting("mtr.schedules", &all)
		for sid, list := range all {
			if s.agent(sid) == nil {
				continue
			}
			wait := []*mtrSchedule{}
			for _, sc := range list {
				if sc.due(now) {
					wait = append(wait, sc)
				}
			}
			// 一台节点同时只测 2 个，其余的下一轮接着测；最久没测的先来，不然排在后面的永远轮不到
			sort.SliceStable(wait, func(i, j int) bool { return wait[i].LastRunAt < wait[j].LastRunAt })
			for _, sc := range wait[:min(len(wait), max(0, mtrPerNode-busy[sid]))] {
				due = append(due, job{sid, *sc})
			}
		}
		mtrMu.Unlock()
		for i, j := range due {
			if v, err := s.store.Server(j.sid); err == nil && s.runSchedule(v, &j.sc, "schedule") == nil {
				s.markScheduleRun(j.sid, j.sc.ID, now) // 真的发出去了才算测过
			}
			if i%5 == 4 {
				time.Sleep(2 * time.Second) // 别一下子全发出去
			}
		}
	}
}

const mtrPerNode = 2

var mtrTick atomic.Int64 // 定时检测上次检查的时间

// mtrSchedulerHealth 「路由自动调度状态」：有多少到点了还没测、最久等了多长时间。
func (s *Server) mtrSchedulerHealth(now int64) map[string]any {
	mtrMu.Lock()
	var all map[string][]*mtrSchedule
	_, _ = s.store.GetSetting("mtr.schedules", &all)
	mtrMu.Unlock()
	due, lag := 0, int64(0)
	for sid, list := range all {
		if s.agent(sid) == nil {
			continue
		}
		for _, sc := range list {
			if at := max(sc.LastRunAt+intervalSec[sc.IntervalType], sc.CreatedAt); sc.Enabled && now >= at {
				due, lag = due+1, max(lag, now-at)
			}
		}
	}
	state, tick := "running", mtrTick.Load()
	var last any
	switch {
	case tick == 0:
		state = "unknown"
	case now-tick > 180:
		state = "stale"
	case lag >= 900:
		state = "degraded"
	}
	if tick > 0 {
		last = time.Unix(tick, 0).UTC().Format(time.RFC3339)
	}
	return map[string]any{"running": state == "running", "paused": false, "inFlight": false, "state": state, "queueRecoveryState": "not_required",
		"lastTickAt": last, "lastErrorAt": nil, "updatedAt": last, "dueCount": due, "backlogLagSec": lag}
}

// mtrRunning 每台节点正在跑几个路由检测。
func (s *Server) mtrRunning(now int64) map[string]int {
	out := map[string]int{}
	rows, err := s.store.DB.Query(`SELECT sid,COUNT(*) FROM agent_tasks WHERE kind='mtr' AND status='running' AND expire_at>? GROUP BY sid`, now)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var sid string
		var n int
		if rows.Scan(&sid, &n) == nil {
			out[sid] = n
		}
	}
	return out
}

// scheduleRules 只管这一个计划的「路由变化」规则。
func (s *Server) scheduleRules(id string) []map[string]any {
	var out []map[string]any
	for _, r := range s.loadRules() {
		if r["type"] == "mtr-route-change" && mm(r["signal_json"])["scheduleId"] == id {
			out = append(out, r)
		}
	}
	return out
}

// markScheduleRun 记下计划这次的检测时间。
func (s *Server) markScheduleRun(sid, id string, at int64) {
	mtrMu.Lock()
	defer mtrMu.Unlock()
	list := s.mtrSchedules(sid)
	for _, sc := range list {
		if sc.ID == id {
			sc.LastRunAt, sc.RetryAt = at, 0
			s.saveMTRSchedules(sid, list)
			return
		}
	}
}

// mtrWhy 没测成的原因，写成能照着处理的话。
func mtrWhy(e string) string {
	if strings.Contains(e, "以 root 运行") {
		return "探针不是 root 身份，测不了路由；用 root 重装探针即可（macOS 要装成系统级）"
	}
	return strings.NewReplacer("ipv4", "IPv4", "ipv6", "IPv6").Replace(e)
}

// snapWhy 测完了但一跳都没有回应的原因；有回应时返回空。
func snapWhy(m *mtrSnap) string {
	switch {
	case m.Reached || len(m.Hops) > 0:
		return ""
	case strings.Contains(m.Address, ":"):
		return "一跳都没有回应，节点可能没有 IPv6 网络"
	}
	return "一跳都没有回应"
}

// planWhy 启用的计划上次没测成、或一直没有结果的原因；没有问题时返回空。
func (s *Server) planWhy(sid string, sc *mtrSchedule) string {
	if !sc.Enabled {
		return ""
	}
	if sc.LastError != "" {
		return mtrWhy(sc.LastError)
	}
	if ss := s.snaps(`sid=? AND target_key=? ORDER BY created_at DESC LIMIT 1`, sid, "sch:"+sc.ID); len(ss) > 0 {
		return snapWhy(ss[0])
	}
	v, err := s.store.Server(sid)
	if err != nil {
		return ""
	}
	_, why := s.taskSupport(v) // 一次都没测过：离线、探针版本太旧
	return why
}

// retryRoutes 探针重新连上时（可能刚用 root 重装过），上次没测成的计划马上再测一次，不用等到下个周期。
func (s *Server) retryRoutes(sid string, now int64) {
	mtrMu.Lock()
	defer mtrMu.Unlock()
	list, hit := s.mtrSchedules(sid), false
	for _, sc := range list {
		if sc.LastError != "" && sc.RetryAt == 0 && now-sc.LastRunAt >= 300 {
			sc.RetryAt, hit = now, true
		}
	}
	if hit {
		s.saveMTRSchedules(sid, list)
	}
}

// scheduleDone 定时检测有结果了，why 是没测成的原因。没测成就过 5、10、15 分钟各补测一次，不用等下一个周期。
func (s *Server) scheduleDone(sid, id string, ok bool, why string) {
	mtrMu.Lock()
	defer mtrMu.Unlock()
	list := s.mtrSchedules(sid)
	for _, sc := range list {
		if sc.ID != id || ok && sc.Fails == 0 {
			continue
		}
		if ok {
			sc.Fails, sc.RetryAt, sc.LastError = 0, 0, ""
		} else {
			sc.LastError = cmp.Or(cutUTF8(why, 200), "检测失败")
			if sc.Fails++; sc.Fails <= 3 {
				sc.RetryAt = time.Now().Unix() + int64(sc.Fails)*300
			}
		}
		s.saveMTRSchedules(sid, list)
		return
	}
}

// expireSchedules 探针断线等原因没有回音的定时检测，按没测成处理。
func (s *Server) expireSchedules(now int64) {
	rows, err := s.store.DB.Query(`SELECT `+taskCols+` FROM agent_tasks WHERE kind='mtr' AND source='schedule' AND status='running' AND expire_at<? LIMIT 200`, now)
	if err != nil {
		return
	}
	var lost []*taskRow
	for rows.Next() {
		if t, err := scanTask(rows); err == nil {
			lost = append(lost, t)
		}
	}
	rows.Close()
	for _, t := range lost {
		const why = "探针未在规定时间内返回结果"
		s.finishTask(t.ID, "expired", nil, why)
		var p mtrTaskParams
		if json.Unmarshal(t.Params, &p) == nil && p.ScheduleID != "" {
			s.scheduleDone(t.SID, p.ScheduleID, false, why)
		}
	}
}

// ---------- 看板 ----------

func carrierOf(label, host string) string {
	l := strings.ToLower(label + " " + host)
	switch {
	case strings.Contains(l, "电信") || strings.Contains(l, "-ct-") || strings.Contains(l, "telecom"):
		return "telecom"
	case strings.Contains(l, "联通") || strings.Contains(l, "-cu-") || strings.Contains(l, "unicom"):
		return "unicom"
	case strings.Contains(l, "移动") || strings.Contains(l, "-cm-") || strings.Contains(l, "mobile"):
		return "mobile"
	}
	return "intl"
}

func mtrLabel(host string) string {
	var presets []struct {
		Targets []struct{ Host, Label string } `json:"targets"`
	}
	_ = json.Unmarshal(mtrPresets, &presets)
	for _, p := range presets {
		for _, t := range p.Targets {
			if strings.EqualFold(t.Host, host) {
				return t.Label
			}
		}
	}
	return host
}

// snapName 快照对应目标的显示名称：方案里填的优先，其次是预设里的名称。
func snapName(m *mtrSnap) string {
	if m.Label != "" {
		return m.Label
	}
	return mtrLabel(m.TargetHost)
}

// boardTarget 一个目标在看板上的样子（取最近一次快照，结合历史算变更与稳定时长）。
// masked 时跳点已经打码；目标地址还是原样，要等比完默认目标，再由 mtrBoard 隐藏。
func (s *Server) boardTarget(sid, key string, masked bool) map[string]any {
	hist := s.snaps(`sid=? AND target_key=? ORDER BY created_at DESC LIMIT 24`, sid, key)
	if len(hist) == 0 {
		return nil
	}
	m := hist[0]
	label := snapName(m)
	carrier := carrierOf(label, m.TargetHost)
	events := s.mtrChanges(sid, key, masked)
	changes, stable, run := 0, int64(0), 0
	for _, e := range events {
		if e["startedAt"].(int64) >= time.Now().Unix()-30*86400 {
			changes++
		}
	}
	if len(events) > 0 { // 从最近一次变更算起
		stable, run = events[0]["startedAt"].(int64), int(events[0]["sampleCount"].(int64))
	} else {
		_ = s.store.DB.QueryRow(`SELECT MIN(created_at),COUNT(*) FROM mtr_snapshots WHERE sid=? AND target_key=?`, sid, key).Scan(&stable, &run)
	}
	var ghost any // 变更前走的路径，地图上用虚线对比
	if len(events) > 0 {
		at := events[0]["startedAt"].(int64)
		evHops, _ := events[0]["hops"].([]map[string]any)
		cur, changed := strings.Join(asPath(m.Hops), ">"), strings.Join(asPath(evHops), ">")
		for _, o := range s.snaps(`sid=? AND target_key=? AND created_at<? ORDER BY created_at DESC LIMIT 10`, sid, key, at) {
			if p := strings.Join(asPath(o.Hops), ">"); p == "" || p == cur || p == changed { // 连着两次才算变更，前一次已经是新路由了
				continue
			}
			h := o.Hops
			if masked {
				h = maskHops(h)
			}
			ghost = map[string]any{"id": "old:" + o.ID, "startedAt": o.CreatedAt, "endedAt": at, "durationSec": max(0, at-o.CreatedAt), "sampleCount": 1,
				"carrierTag": lineTag(carrier, o.Hops), "endpointAvgMs": o.EndpointAvg, "endpointLossPct": o.EndpointLoss, "hops": h}
			break
		}
	}
	var stops []map[string]any
	var bottleneck any
	worst := 0.0
	for _, h := range m.Hops {
		if lat, ok := h["latitude"].(float64); ok {
			lon, _ := h["longitude"].(float64)
			stops = append(stops, map[string]any{"lat": lat, "lon": lon, "city": h["city"], "cc": h["country"]})
		}
		if l, _ := h["loss"].(float64); l > worst && l < 100 {
			worst = l
			bottleneck = map[string]any{"hop": h["hop"], "city": h["city"]}
		}
	}
	trends := hopTrends(hist, run)
	var anomaly any // 从什么时候开始一直有丢包
	if m.EndpointLoss >= 1 {
		var at sql.NullInt64
		_ = s.store.DB.QueryRow(`SELECT MIN(created_at) FROM mtr_snapshots WHERE sid=? AND target_key=? AND created_at>COALESCE((SELECT MAX(created_at) FROM mtr_snapshots WHERE sid=? AND target_key=? AND endpoint_loss<1),0)`,
			sid, key, sid, key).Scan(&at)
		anomaly = at.Int64
	}
	hops := m.Hops
	if masked { // 访客看到的跳点 IP 打码
		hops = maskHops(hops)
	}
	if hops == nil {
		hops = []map[string]any{}
	}
	if stops == nil {
		stops = []map[string]any{}
	}
	return map[string]any{"targetKey": key, "targetHost": m.TargetHost, "displayName": label, "carrierTag": lineTag(carrier, m.Hops), "isp": carrier,
		"addressFamily": m.Family, "createdAt": m.CreatedAt, "snapshotId": m.ID, "endpointAvgMs": m.EndpointAvg,
		"endpointLossPct": m.EndpointLoss, "destinationReached": m.Reached, "hops": hops, "summaryStops": stops,
		"changeCount30d": changes, "stableSinceAt": stable, "probeCountInRun": run, "bottleneck": bottleneck,
		"anomalySinceAt": anomaly, "events": events, "ghost": ghost, "hopTrends": trends,
		"endpoint": map[string]any{"resolvedAddress": map[bool]string{true: "", false: m.Address}[masked]}}
}

// lineTag 识别出的线路（cn2-gia、cu-9929…），认不出是 unknown。
func lineTag(carrier string, hops []map[string]any) string {
	if l := detectLine(carrier, hops); l != nil {
		return l.Tag
	}
	return "unknown"
}

func maskHops(hops []map[string]any) []map[string]any {
	var out []map[string]any
	for _, h := range hops {
		c := maps.Clone(h)
		if ip, _ := c["host"].(string); ip != "" {
			c["host"], c["hopIp"] = maskHost(ip), maskHost(ip)
		}
		out = append(out, c)
	}
	return out
}

// mtrChanges 一个目标的线路变更记录，新的在前，最多 20 条。
func (s *Server) mtrChanges(sid, key string, masked bool) []map[string]any {
	out := []map[string]any{}
	rows, err := s.store.DB.Query(`SELECT id,started_at,from_line,to_line,samples,avg,loss,hops FROM mtr_changes WHERE sid=? AND target_key=? ORDER BY started_at DESC LIMIT 20`, sid, key)
	if err != nil {
		return out
	}
	defer rows.Close()
	until := time.Now().Unix()
	for rows.Next() {
		var id, from, to, raw string
		var at, n int64
		var avg sql.NullFloat64
		var loss float64
		if rows.Scan(&id, &at, &from, &to, &n, &avg, &loss, &raw) != nil {
			continue
		}
		var hops []map[string]any
		_ = json.Unmarshal([]byte(raw), &hops)
		if masked {
			hops = maskHops(hops)
		}
		e := map[string]any{"id": id, "startedAt": at, "durationSec": max(0, until-at), "sampleCount": n, "fromCarrierTag": from, "toCarrierTag": to,
			"carrierTag": to, "endpointAvgMs": nil, "endpointLossPct": loss, "hops": hops}
		if avg.Valid {
			e["endpointAvgMs"] = avg.Float64
		}
		out = append(out, e)
		until = at
	}
	return out
}

// hopTrends 路径没变过的最近几次检测里，每一跳的延迟变化（从旧到新，最多 24 次）。同时按「国家:城市」给一份，和地图上的站点对应。
func hopTrends(hist []*mtrSnap, run int) map[string][]float64 {
	out := map[string][]float64{}
	for i := min(run, len(hist), 24) - 1; i >= 0; i-- {
		seen := map[string]bool{}
		for _, h := range hist[i].Hops {
			avg, okA := h["avgMs"].(float64)
			if !okA || avg <= 0 {
				continue
			}
			keys := []string{"hop:" + fmtStr(h["hop"])}
			if city := fmtStr(h["city"]); city != "" {
				if cc := fmtStr(h["country"]); cc != "" {
					city = cc + ":" + city
				}
				keys = append(keys, city)
			}
			for _, k := range keys {
				if !seen[k] {
					seen[k] = true
					out[k] = append(out[k], math.Round(avg*10)/10)
				}
			}
		}
	}
	return out
}

func maskHost(h string) string {
	bare, _, _ := strings.Cut(h, "%") // 第一跳的网关可能用链路本地地址回应，后面带着网卡名：fe80::1%eth0
	if ip := net.ParseIP(bare); ip != nil {
		if v4 := ip.To4(); v4 != nil {
			return fmt.Sprintf("%d.%d.*.*", v4[0], v4[1])
		}
		p := strings.Split(bare, ":")
		if len(p) > 2 {
			return p[0] + ":" + p[1] + ":****:****"
		}
	}
	return h
}

// hideTargets 访客看不到路由目标的地址：IP 打码；域名不返回，名称是管理员起的可以看，没有名称的按计划的顺序写「目标 1」「目标 2」。
func hideTargets(list []map[string]any) {
	n := 0
	for _, t := range list {
		host, name := fmtStr(t["targetHost"]), fmtStr(t["displayName"])
		if net.ParseIP(host) != nil {
			t["targetHost"], t["displayName"] = maskHost(host), maskHost(strings.ReplaceAll(name, host, maskHost(host)))
			continue
		}
		t["targetHost"], t["displayName"] = "", maskHost(name)
		if name == "" || strings.Contains(strings.ToLower(name), strings.ToLower(host)) { // 没有名称时显示的就是地址；名称里带着地址的也不能给
			n++
			t["displayName"] = fmt.Sprintf("目标 %d", n)
		}
	}
}

func (s *Server) mtrBoard(v *store.Server, trigger, focusKey string, masked bool) map[string]any {
	keys := map[string]bool{}
	var order []string
	pending := []map[string]any{}
	if trigger != "manual" {
		for _, sc := range s.mtrSchedules(v.SID) {
			k := "sch:" + sc.ID
			keys[k] = true
			order = append(order, k)
		}
	} else {
		rows, err := s.store.DB.Query(`SELECT target_key, MAX(created_at) m FROM mtr_snapshots WHERE sid=? AND trigger_type='manual' GROUP BY target_key ORDER BY m DESC`, v.SID)
		if err == nil {
			for rows.Next() {
				var k string
				var t int64
				if rows.Scan(&k, &t) == nil {
					order = append(order, k)
				}
			}
			rows.Close()
		}
	}
	targets := []map[string]any{}
	var all []map[string]any // 有结果的和还没有结果的，按计划的顺序
	for _, k := range order {
		if t := s.boardTarget(v.SID, k, masked); t != nil {
			targets, all = append(targets, t), append(all, t)
		} else if trigger != "manual" {
			for _, sc := range s.mtrSchedules(v.SID) {
				if "sch:"+sc.ID == k {
					p := map[string]any{"targetKey": k, "targetHost": sc.TargetHost, "displayName": cmp.Or(sc.Label, mtrLabel(sc.TargetHost))}
					if !masked { // 为什么还没有结果，只写给管理员看
						if p["reason"] = s.planWhy(v.SID, sc); !sc.Enabled {
							p["reason"] = "计划已暂停"
						}
					}
					pending, all = append(pending, p), append(all, p)
				}
			}
		}
	}
	def := ""
	_, _ = s.store.GetSetting("mtr.default."+v.SID, &def)
	defKey := ""
	for _, t := range targets {
		if def != "" && t["targetHost"] == def {
			defKey = t["targetKey"].(string)
		}
	}
	if defKey == "" && len(targets) > 0 {
		defKey = targets[0]["targetKey"].(string)
	}
	var focus any
	fk := focusKey
	if fk == "" {
		fk = defKey
	}
	for _, t := range targets {
		// 快速检测后点「查看快照」传的是地址。访客传地址不算，不然能一个个试出来
		if t["targetKey"] == fk || !masked && focus == nil && fk != "" && strings.EqualFold(fmtStr(t["targetHost"]), fk) {
			focus = t
		}
	}
	if masked {
		hideTargets(all)
	}
	var manualN, schedN int
	_ = s.store.DB.QueryRow(`SELECT count(*) FROM mtr_snapshots WHERE sid=? AND trigger_type='manual'`, v.SID).Scan(&manualN)
	schedN = len(s.mtrSchedules(v.SID))
	var origin any
	ip := nodeIP(v.Host, v.IPv6)
	geo, wait := geoSoon([]string{ip})
	if g := geo[ip]; g != nil && (g.Lat != 0 || g.Lon != 0) {
		origin = map[string]any{"lat": g.Lat, "lon": g.Lon, "country": g.Country, "city": safeText(g.City)}
	}
	return map[string]any{"sid": v.SID, "triggerType": trigger, "defaultTargetKey": defKey, "nodeOrigin": origin,
		"hasManualSnapshots": manualN > 0, "hasScheduleTargets": schedN > 0, "targets": targets, "pendingTargets": pending,
		"focus": focus, "serverName": v.Name, "backfillPending": len(wait) > 0} // 起点的位置还在查，页面过两秒再取一次
}

// ---------- 路由 ----------

func (s *Server) mtrRoutes(a func(string, http.HandlerFunc), m *http.ServeMux) {
	srv := func(w http.ResponseWriter, r *http.Request) *store.Server {
		v, err := s.store.Server(r.PathValue("sid"))
		if err != nil {
			nodeErr(w, err)
			return nil
		}
		return v
	}
	// noPlan 没找到要改的计划
	noPlan := func(w http.ResponseWriter) { goneOrUnread(w, s.store.ReadFailed("mtr.schedules"), "计划不存在") }
	a("POST /api/admin/v1/servers/{sid}/mtr/diagnose", func(w http.ResponseWriter, r *http.Request) {
		v := srv(w, r)
		if v == nil {
			return
		}
		var b struct {
			Host          string `json:"host"`
			Count         int    `json:"count"`
			AddressFamily string `json:"addressFamily"`
		}
		_ = readJSON(r, &b)
		b.Host = strings.TrimSpace(b.Host)
		if !validTarget(b.Host) {
			fail(w, 400, "INVALID_TARGET", "检测目标需为域名或 IP")
			return
		}
		if b.Count < 1 || b.Count > 20 {
			b.Count = 10
		}
		if b.AddressFamily != "ipv4" && b.AddressFamily != "ipv6" {
			b.AddressFamily = "auto"
		}
		t, err := s.dispatchTask(v, "mtr", mtrTaskParams{Host: b.Host, Count: b.Count, Family: b.AddressFamily, Label: mtrLabel(b.Host)}, "manual", 30+b.Count*3)
		if err != nil {
			fail(w, 409, "AGENT_UNAVAILABLE", err.Error())
			return
		}
		s.audit(r, "mtr_diagnose", map[string]any{"sid": v.SID, "host": b.Host})
		ok(w, map[string]any{"mode": "task", "taskId": t.ID, "expireAt": t.ExpireAt, "targetKey": manualKey(b.Host, b.AddressFamily)})
	})
	a("GET /api/admin/v1/servers/{sid}/mtr/schedules", func(w http.ResponseWriter, r *http.Request) {
		sid := r.PathValue("sid")
		lack, list := unread(), []map[string]any{}
		for _, sc := range s.mtrSchedules(sid) {
			list = append(list, s.scheduleView(sid, sc))
		}
		if lacking(w, lack) { // 不能显示成一个计划都没有
			return
		}
		ok(w, map[string]any{"schedules": list, "quota": map[string]any{"max": mtrMaxSchedules, "used": len(list), "remaining": mtrMaxSchedules - len(list)}})
	})
	type schedBody struct {
		TargetHost    string `json:"targetHost"`
		AddressFamily string `json:"addressFamily"`
		IntervalType  string `json:"intervalType"`
		MtrCount      int    `json:"mtrCount"`
		Enabled       *bool  `json:"enabled"`

		ConfirmDisableLinkedRules []any `json:"confirmDisableLinkedRules"`
	}
	check := func(b *schedBody) string {
		b.TargetHost = strings.TrimSpace(b.TargetHost)
		if !validTarget(b.TargetHost) {
			return "检测目标需为域名或 IP"
		}
		if _, ok := intervalSec[b.IntervalType]; !ok {
			return "检测周期不正确"
		}
		if b.MtrCount < 1 || b.MtrCount > 20 {
			return "检测次数范围 1–20"
		}
		if b.AddressFamily != "ipv4" && b.AddressFamily != "ipv6" {
			b.AddressFamily = "auto"
		}
		return ""
	}
	a("POST /api/admin/v1/servers/{sid}/mtr/schedules", func(w http.ResponseWriter, r *http.Request) {
		v := srv(w, r)
		if v == nil {
			return
		}
		var b schedBody
		_ = readJSON(r, &b)
		if e := check(&b); e != "" {
			fail(w, 400, "INVALID_SCHEDULE", e)
			return
		}
		mtrMu.Lock()
		defer mtrMu.Unlock()
		list := s.mtrSchedules(v.SID)
		if len(list) >= mtrMaxSchedules {
			fail(w, 400, "QUOTA_EXCEEDED", fmt.Sprintf("每台节点最多 %d 个路由计划", mtrMaxSchedules))
			return
		}
		for _, x := range list {
			if strings.EqualFold(x.TargetHost, b.TargetHost) && x.AddressFamily == b.AddressFamily {
				fail(w, 409, "DUPLICATE_TARGET", "已有相同目标的计划")
				return
			}
		}
		sc := &mtrSchedule{ID: randHex(6), TargetHost: b.TargetHost, AddressFamily: b.AddressFamily, IntervalType: b.IntervalType,
			MtrCount: b.MtrCount, Enabled: b.Enabled == nil || *b.Enabled, ConfigVersion: 1, CreatedAt: time.Now().Unix()}
		if saveFailed(w, s.saveMTRSchedules(v.SID, append(list, sc))) {
			return
		}
		s.audit(r, "mtr_schedule_created", map[string]any{"sid": v.SID, "host": sc.TargetHost})
		if sc.Enabled { // 新计划马上测一次
			if s.runSchedule(v, sc, "schedule") == nil { // 节点离线时不算测过，上线后马上补测
				sc.LastRunAt = time.Now().Unix()
				s.saveMTRSchedules(v.SID, append(list, sc))
			}
		}
		ok(w, s.scheduleView(v.SID, sc))
	})
	a("PUT /api/admin/v1/servers/{sid}/mtr/schedules/{id}", func(w http.ResponseWriter, r *http.Request) {
		v := srv(w, r)
		if v == nil {
			return
		}
		var b schedBody
		_ = readJSON(r, &b)
		mtrMu.Lock()
		defer mtrMu.Unlock()
		list := s.mtrSchedules(v.SID)
		for _, sc := range list {
			if sc.ID != r.PathValue("id") {
				continue
			}
			if b.TargetHost == "" { // 只切换启用
				if b.Enabled != nil {
					sc.Enabled = *b.Enabled
				}
			} else {
				if e := check(&b); e != "" {
					fail(w, 400, "INVALID_SCHEDULE", e)
					return
				}
				if sc.TargetHost != b.TargetHost || sc.AddressFamily != b.AddressFamily { // 换了目标：专属告警不再适用，历史也分开记
					lack := unread()
					rules := s.scheduleRules(sc.ID)
					if lacking(w, lack) { // 不知道有没有专属告警，不能当成没有
						return
					}
					var on []map[string]any
					for _, r := range rules {
						if ruleEnabled(r) {
							on = append(on, map[string]any{"id": r["id"], "name": r["name"], "fingerprint": fmt.Sprint(r["updated_at"])})
						}
					}
					if len(on) > 0 && len(b.ConfirmDisableLinkedRules) == 0 {
						writeJSON(w, 409, map[string]any{"success": false, "errorCode": "MTR_LINKED_RULES_CONFIRM_REQUIRED",
							"message": "目标变更会停用这个计划的专属告警", "data": map[string]any{"linkedRules": on}})
						return
					}
					for _, r := range rules {
						r["enabled"] = false
						if err := s.updateRule(r); err != nil && !errors.Is(err, store.ErrNotFound) {
							fail(w, 500, "INTERNAL", "停用关联告警失败，计划没有修改", err)
							return
						}
					}
					sc.ID, sc.LastRunAt, sc.Label = randHex(6), 0, ""
					sc.Fails, sc.RetryAt, sc.LastError = 0, 0, ""
				}
				sc.TargetHost, sc.AddressFamily, sc.IntervalType, sc.MtrCount = b.TargetHost, b.AddressFamily, b.IntervalType, b.MtrCount
				if b.Enabled != nil {
					sc.Enabled = *b.Enabled
				}
			}
			sc.ConfigVersion++
			if saveFailed(w, s.saveMTRSchedules(v.SID, list)) {
				return
			}
			ok(w, s.scheduleView(v.SID, sc))
			return
		}
		noPlan(w)
	})
	a("DELETE /api/admin/v1/servers/{sid}/mtr/schedules/{id}", func(w http.ResponseWriter, r *http.Request) {
		sid := r.PathValue("sid")
		mtrMu.Lock()
		defer mtrMu.Unlock()
		list := s.mtrSchedules(sid)
		var out []*mtrSchedule
		for _, sc := range list {
			if sc.ID != r.PathValue("id") {
				out = append(out, sc)
			}
		}
		if len(out) == len(list) {
			noPlan(w)
			return
		}
		lack := unread()
		rules := s.scheduleRules(r.PathValue("id"))
		if lacking(w, lack) { // 计划删了，专属告警却留了下来
			return
		}
		if saveFailed(w, s.saveMTRSchedules(sid, out)) {
			return
		}
		for _, x := range rules {
			_, _ = s.store.DB.Exec(`DELETE FROM notify_rules WHERE id=?`, x["id"])
			s.resetRuleState(fmt.Sprint(x["id"]))
		}
		s.rulesChanged()
		if r.URL.Query().Get("retainHistory") == "false" {
			_, _ = s.store.DB.Exec(`DELETE FROM mtr_snapshots WHERE sid=? AND target_key=?`, sid, "sch:"+r.PathValue("id"))
		}
		okMsg(w, "已删除计划", nil)
	})
	a("GET /api/admin/v1/servers/{sid}/mtr/default-target", func(w http.ResponseWriter, r *http.Request) {
		sid := r.PathValue("sid")
		def := ""
		_, _ = s.store.GetSetting("mtr.default."+sid, &def)
		cands := []string{}
		valid := false
		for _, sc := range s.mtrSchedules(sid) {
			cands = append(cands, sc.TargetHost)
			valid = valid || sc.TargetHost == def
		}
		if s.store.ReadFailed("mtr.default."+sid, "mtr.schedules") {
			fail(w, 503, "DB_READ_FAILED", dbDownText)
			return
		}
		var th any
		if def != "" && valid {
			th = def
		} else if len(cands) > 0 {
			th = cands[0]
		}
		ok(w, map[string]any{"targetHost": th, "configuredTargetHost": nilIfEmpty(def), "configuredValid": valid, "candidates": cands})
	})
	a("PUT /api/admin/v1/servers/{sid}/mtr/default-target", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			TargetHost string `json:"targetHost"`
		}
		_ = readJSON(r, &b)
		if b.TargetHost != "" && !validTarget(b.TargetHost) {
			fail(w, 400, "INVALID_TARGET", "目标不正确")
			return
		}
		if saveFailed(w, s.store.SetSetting("mtr.default."+r.PathValue("sid"), b.TargetHost)) {
			return
		}
		okMsg(w, "已设为默认展示", nil)
	})
	board := func(admin bool) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			lack := unread()
			var v *store.Server
			if admin {
				if v = srv(w, r); v == nil {
					return
				}
			} else {
				var err error
				if v, err = s.visibleNode(r, r.PathValue("sid")); err != nil {
					nodeErr(w, err)
					return
				}
			}
			trig := r.URL.Query().Get("triggerType")
			if !admin || trig != "manual" {
				trig = "schedule"
			}
			out := s.mtrBoard(v, trig, r.URL.Query().Get("targetKey"), !admin && s.currentSession(r) == nil)
			if lacking(w, lack) { // 不能显示成没有监控目标
				return
			}
			okMsg(w, "获取路由看板成功", out)
		}
	}
	a("GET /api/admin/v1/servers/{sid}/mtr/snapshots/board", board(true))
	m.HandleFunc("GET /api/servers/{sid}/mtr/snapshots/board", board(false))
	a("DELETE /api/admin/v1/servers/{sid}/mtr/snapshots/{id}", func(w http.ResponseWriter, r *http.Request) {
		res, err := s.store.DB.Exec(`DELETE FROM mtr_snapshots WHERE sid=? AND id=?`, r.PathValue("sid"), r.PathValue("id"))
		if err != nil {
			fail(w, 500, "INTERNAL", "删除失败，请稍后再试", err)
			return
		}
		if n, _ := res.RowsAffected(); n == 0 {
			fail(w, 404, "NOT_FOUND", "快照不存在")
			return
		}
		okMsg(w, "已删除快照", nil)
	})
	a("DELETE /api/admin/v1/servers/{sid}/mtr/snapshots", func(w http.ResponseWriter, r *http.Request) {
		res, err := s.store.DB.Exec(`DELETE FROM mtr_snapshots WHERE sid=? AND trigger_type='manual'`, r.PathValue("sid"))
		if err != nil {
			fail(w, 500, "INTERNAL", "清理失败，请稍后再试", err)
			return
		}
		n, _ := res.RowsAffected()
		okMsg(w, "已清理手动快照", map[string]any{"deleted": n})
	})
	a("GET /api/admin/v1/servers/{sid}/mtr/nearest", func(w http.ResponseWriter, r *http.Request) {
		at := int64(0)
		_, _ = fmt.Sscan(r.URL.Query().Get("at"), &at)
		if at > 1e12 {
			at /= 1000
		}
		// 每个路由目标给出这一刻之前、之后最近的一份（前后 24 小时内）；和监控目标同一地址的排最前面
		host := ""
		if t := s.nq.Target(r.URL.Query().Get("targetId")); t != nil {
			host = strings.ToLower(t.Host)
		}
		lack, items := unread(), []map[string]any{}
		byKey := map[string]map[string]any{}
		for _, m := range s.snaps(`sid=? AND trigger_type='schedule' AND created_at BETWEEN ? AND ? ORDER BY ABS(created_at-?) LIMIT 200`,
			r.PathValue("sid"), at-86400, at+86400, at) {
			it := byKey[m.TargetKey]
			if it == nil {
				it = map[string]any{"targetKey": m.TargetKey, "targetHost": m.TargetHost, "displayName": snapName(m),
					"matched": host != "" && strings.ToLower(m.TargetHost) == host, "before": nil, "after": nil}
				byKey[m.TargetKey] = it
				items = append(items, it)
			}
			side := "before"
			if m.CreatedAt > at {
				side = "after"
			}
			if it[side] == nil {
				it[side] = map[string]any{"snapshotId": m.ID, "targetKey": m.TargetKey, "targetHost": m.TargetHost,
					"displayName": snapName(m), "carrierTag": lineTag(carrierOf(snapName(m), m.TargetHost), m.Hops), "createdAt": m.CreatedAt, "endpointAvgMs": m.EndpointAvg,
					"endpointLossPct": m.EndpointLoss, "destinationReached": m.Reached, "hops": m.Hops}
			}
		}
		if lacking(w, lack) { // 不能说成这段时间没有检测过
			return
		}
		sort.SliceStable(items, func(i, j int) bool { return items[i]["matched"] == true && items[j]["matched"] != true })
		okMsg(w, "获取同期路由快照成功", map[string]any{"items": items})
	})
}
