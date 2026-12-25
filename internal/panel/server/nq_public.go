package server

import (
	"errors"
	"math"
	"net/http"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	"nodelux/internal/panel/hub"
	"nodelux/internal/panel/nq"
	"nodelux/internal/panel/store"
)

// 网络质量：前台接口。

const (
	lossWarn = 3.0
	lossCrit = 10.0
)

type nqNode struct {
	SID, Name, Group, Country string
	Online                    bool
	v                         *store.Server
}

// nqNodes 当前访客能看到的节点。
func (s *Server) nqNodes(admin bool) []nqNode {
	servers, _ := s.store.Servers()
	snap := s.hub.Snapshot()
	groups := s.groupNames()
	now := time.Now()
	var out []nqNode
	for _, v := range servers {
		if v.Status == 0 || (v.Status == 2 && !admin) {
			continue
		}
		g := groups["default"]
		if len(v.GroupIDs) > 0 {
			if n, ok := groups[v.GroupIDs[0]]; ok {
				g = n
			}
		}
		l, ok := snap[v.SID]
		var lp *hub.Live
		if ok {
			lp = &l
		}
		out = append(out, nqNode{SID: v.SID, Name: v.Name, Group: g, Country: v.LocationCode, Online: lp.Online(now), v: v})
	}
	return out
}

func countryJSON(code string) any {
	if code == "" {
		return nil
	}
	return map[string]any{"code": code, "name": countryZh[code], "flag": "/img/flags/" + code + ".SVG"}
}

// latencyTargets 参与网络质量统计的目标（TCP / Ping，HTTP 走服务状态）。
func (s *Server) latencyTargets() []*nq.Target {
	var out []*nq.Target
	for _, t := range s.nq.Targets() {
		if t.TestType == "tcping" || t.TestType == "ping" {
			out = append(out, t)
		}
	}
	return out
}

func ispOf(t *nq.Target) string {
	switch t.ISP {
	case "telecom", "unicom", "mobile":
		return t.ISP
	}
	return guessISP(t.Name + " " + t.Host)
}

// guessISP 名字或域名里带运营商就自动识别。
func guessISP(s string) string {
	l := strings.ToLower(s)
	switch {
	case strings.Contains(s, "电信") || strings.Contains(l, "-ct-") || strings.Contains(l, "telecom") || strings.Contains(l, "chinanet"):
		return "telecom"
	case strings.Contains(s, "联通") || strings.Contains(l, "-cu-") || strings.Contains(l, "unicom"):
		return "unicom"
	case strings.Contains(s, "移动") || strings.Contains(l, "-cm-") || strings.Contains(l, "mobile") || strings.Contains(l, "cmcc"):
		return "mobile"
	}
	return "other"
}

func r1(v float64) float64 { return math.Round(v*10) / 10 }
func r3(v float64) float64 { return math.Round(v*1000) / 1000 }

func numOrNil(p *float64, f func(float64) float64) any {
	if p == nil || math.IsNaN(*p) {
		return nil
	}
	return f(*p)
}

// ---------- /api/network-quality/nodes-overview ----------

type boardSpec struct {
	slotSec, slots int64
	gran           nq.Gran
	refresh        int64
	start, end     int64
}

func specFor(rng string, now int64) (boardSpec, bool) {
	switch rng {
	case "1h":
		end := now / 60 * 60
		return boardSpec{150, 24, nq.GranM, 60, end - 3600, end}, true
	case "6h":
		end := now / 300 * 300
		return boardSpec{900, 24, nq.Gran5m, 300, end - 21600, end}, true
	case "24h":
		end := now / 300 * 300
		return boardSpec{3600, 24, nq.Gran5m, 3600, end - 86400, end}, true
	case "7d":
		end := now / 3600 * 3600
		st := (end+8*3600)/21600*21600 - 8*3600 - 27*21600
		return boardSpec{21600, 28, nq.GranH, 3600, st, end}, true
	case "30d":
		end := now / 3600 * 3600
		st := (end+8*3600)/86400*86400 - 8*3600 - 29*86400
		return boardSpec{86400, 30, nq.GranH, 3600, st, end}, true
	}
	return boardSpec{}, false
}

func avgOf(xs []float64) *float64 {
	if len(xs) == 0 {
		return nil
	}
	s := 0.0
	for _, x := range xs {
		s += x
	}
	v := s / float64(len(xs))
	return &v
}

func median(xs []float64) *float64 {
	if len(xs) == 0 {
		return nil
	}
	c := append([]float64(nil), xs...)
	sort.Float64s(c)
	v := c[len(c)/2]
	return &v
}

func (s *Server) apiNQOverview(w http.ResponseWriter, r *http.Request) {
	admin := s.currentSession(r) != nil
	q := r.URL.Query()
	if q.Get("view") == "" { // 旧版（经典）网络质量页
		s.legacyOverview(w, r, admin)
		return
	}
	rng := q.Get("timeRange")
	if rng == "" {
		rng = "24h"
	}
	now := time.Now().Unix()
	spec, ok := specFor(rng, now)
	if !ok {
		writeJSON(w, 400, map[string]any{"success": false, "message": "不支持的时间范围", "error": "INVALID_TIME_RANGE"})
		return
	}
	if q.Get("view") != "series" {
		s.boards.saw(rng, time.Now())
	}
	switch q.Get("view") {
	case "slots":
		if e, err := strconv.ParseInt(q.Get("end"), 10, 64); err == nil && e > 0 && e <= now {
			if x, _ := specFor(rng, e); x.end == e { // 和页面上那份总览同一个窗口：7 天、30 天的起点对齐到整格，窗口长短每小时不一样
				spec = x
			} else {
				spec.end, spec.start = e, e-(spec.end-spec.start)
			}
		}
		s.nqSlots(w, admin, rng, spec)
		return
	case "series":
		if ids := q.Get("sids"); ids != "" {
			s.nqSeries(w, admin, rng, strings.Split(ids, ","), q.Get("end"), spec, true, false)
			return
		}
		s.nqSeries(w, admin, rng, []string{q.Get("sid")}, q.Get("end"), spec, false, q.Get("fields") == "range")
		return
	}
	s.nqBoard(w, admin, rng, spec)
}

// nodeTargetIndex 节点要展示哪些目标（在 targets 里的下标）。
func (s *Server) nodeTargetIndex(sid string, targets []*nq.Target) []int {
	var idx []int
	for i, t := range targets {
		if s.nq.Applies(t, sid) {
			idx = append(idx, i)
		}
	}
	return idx
}

// usedTargets 至少有一台给定节点在测的目标。
func (s *Server) usedTargets(ts []*nq.Target, nodes []nqNode) []*nq.Target {
	return slices.DeleteFunc(slices.Clone(ts), func(t *nq.Target) bool {
		return !slices.ContainsFunc(nodes, func(n nqNode) bool { return s.nq.Applies(t, n.SID) })
	})
}

// usedGroups 给定节点在用的分组；默认分组总是算。
func usedGroups(nodes []nqNode) map[string]bool {
	m := map[string]bool{"default": true}
	for _, n := range nodes {
		for _, id := range n.v.GroupIDs {
			m[id] = true
		}
	}
	return m
}

// targetName 双栈目标的 IPv6 那条和 IPv4 同名，显示时标出来。
func targetName(t *nq.Target) string {
	if t.DualParentID != "" {
		return t.Name + " · IPv6"
	}
	return t.Name
}

// boardNodes 总览里给当前访问者看的节点和目标。
func (s *Server) boardNodes(admin bool) ([]nqNode, []*nq.Target) {
	nodes := s.nqNodes(admin)
	targets := s.latencyTargets()
	if !admin { // 只用在私有节点上的线路，名称也不告诉访客
		targets = s.usedTargets(targets, nodes)
	}
	return nodes, targets
}

func (s *Server) nqBoard(w http.ResponseWriter, admin bool, rng string, spec boardSpec) {
	lack := unread()
	nodes, targets := s.boardNodes(admin)
	data := s.board(spec)
	if lacking(w, lack) {
		return
	}
	tj := make([]map[string]any, 0, len(targets))
	for i, t := range targets {
		tj = append(tj, map[string]any{"id": t.ID, "name": targetName(t), "group": s.nq.RegionName(t.RegionID), "isp": ispOf(t), "order": i})
	}
	none := strings.Repeat("-", int(spec.slots))
	nj := []map[string]any{}
	for _, n := range nodes {
		idx := s.nodeTargetIndex(n.SID, targets)
		if len(idx) == 0 {
			continue
		}
		cells := []any{}
		hs := make([]string, 0, len(idx))
		for _, i := range idx {
			c := data[n.SID][targets[i].ID]
			if c == nil {
				cells = append(cells, []any{i, nil, nil, nil, nil, nil, nil, nil, none})
				continue
			}
			hs = append(hs, c.health)
			cells = append(cells, []any{i, shown(c.all[0], r1), shown(c.all[1], r3), shown(c.all[2], r1), shown(c.max, r1),
				shown(c.peak[0], r1), shown(c.peak[1], r3), shown(c.peak[2], r1), c.health})
		}
		h := make([]byte, spec.slots)
		var ds []byte
		for k := range h {
			ds = ds[:0]
			for _, x := range hs {
				if x[k] != '-' {
					ds = append(ds, x[k])
				}
			}
			if len(ds) == 0 {
				h[k] = '-'
				continue
			}
			slices.Sort(ds)
			h[k] = ds[len(ds)/2]
		}
		nj = append(nj, map[string]any{"id": n.SID, "name": n.Name, "group": n.Group, "country": countryJSON(n.Country),
			"online": n.Online, "c": cells, "h": string(h)})
	}
	ok(w, map[string]any{"v": 1, "range": rng, "at": spec.end * 1000, "start": spec.start, "end": spec.end,
		"slotSec": spec.slotSec, "slots": spec.slots, "peak": []int{20, 24}, "peakSupported": spec.end-spec.start <= int64(nq.KeepDays(spec.gran))*86400,
		"targets": tj, "nodes": nj, "granularity": spec.gran.Name, "refreshSec": spec.refresh, "dataAsOf": spec.end})
}

func (s *Server) nqSlots(w http.ResponseWriter, admin bool, rng string, spec boardSpec) {
	lack := unread()
	nodes, targets := s.boardNodes(admin)
	data := s.board(spec)
	if lacking(w, lack) {
		return
	}
	nj := []map[string]any{}
	for _, n := range nodes {
		idx := s.nodeTargetIndex(n.SID, targets)
		if len(idx) == 0 {
			continue
		}
		cs := []any{}
		for _, i := range idx {
			lat, loss, jit := make([]any, spec.slots), make([]any, spec.slots), make([]any, spec.slots)
			if c := data[n.SID][targets[i].ID]; c != nil {
				for k, v := range c.slot {
					lat[k], loss[k], jit[k] = shown(v[0], r1), shown(v[1], r3), shown(v[2], r1)
				}
			}
			cs = append(cs, []any{targets[i].ID, lat, loss, jit})
		}
		nj = append(nj, map[string]any{"id": n.SID, "c": cs})
	}
	ok(w, map[string]any{"v": 1, "range": rng, "at": spec.end * 1000, "start": spec.start, "end": spec.end,
		"slotSec": spec.slotSec, "slots": spec.slots, "nodes": nj})
}

func seriesStep(rng string) (int64, nq.Gran) {
	switch rng {
	case "1h":
		return 60, nq.GranM
	case "6h", "24h":
		return 300, nq.Gran5m
	}
	return 3600, nq.GranH
}

// nqSeries 单节点（sid=）或多节点（sids=，网络质量「卡片」视图）的延迟曲线；多节点时返回 nodes:[{sid,lines}]。
// minmax：再给出每一格的最低、最高延迟（单线路的区间图用）。
func (s *Server) nqSeries(w http.ResponseWriter, admin bool, rng string, sids []string, endQ string, spec boardSpec, multi, minmax bool) {
	lack := unread()
	visible := map[string]bool{}
	for _, n := range s.nqNodes(admin) {
		visible[n.SID] = true
	}
	var want []string
	for _, sid := range sids {
		if sid = strings.TrimSpace(sid); sid != "" && visible[sid] && !slices.Contains(want, sid) {
			want = append(want, sid)
		}
		if len(want) >= 60 {
			break
		}
	}
	if lacking(w, lack) {
		return
	}
	if len(want) == 0 {
		fail(w, 404, "NOT_FOUND", "节点不存在")
		return
	}
	step, gran := seriesStep(rng)
	end := spec.end
	if e, err := strconv.ParseInt(endQ, 10, 64); err == nil && e > 0 && e <= time.Now().Unix() {
		end = e / step * step
	}
	start := end - (spec.end - spec.start)
	start = start / step * step
	var ts []int64
	for t := start; t < end; t += step {
		ts = append(ts, t)
	}
	targets := s.latencyTargets()
	head := map[string]any{"v": 1, "range": rng, "at": end * 1000, "start": start, "end": end, "step": step, "t": ts, "dataAsOf": end}
	if !multi {
		head["sid"] = want[0]
		head["lines"] = s.seriesLines(want[0], targets, gran, start, end, step, ts, minmax)
		if !lacking(w, lack) {
			ok(w, head)
		}
		return
	}
	nodes := make([]map[string]any, 0, len(want))
	for _, sid := range want {
		nodes = append(nodes, map[string]any{"sid": sid, "lines": s.seriesLines(sid, targets, gran, start, end, step, ts, minmax)})
		if lacking(w, lack) {
			return
		}
	}
	head["nodes"] = nodes
	ok(w, head)
}

func (s *Server) seriesLines(sid string, targets []*nq.Target, gran nq.Gran, start, end, step int64, ts []int64, minmax bool) []map[string]any {
	rows, _ := s.nq.Fetch(gran, sid, "", start, end)
	every := s.intervalAt()
	byT := map[string]map[int64]nq.Row{}
	for _, rw := range rows {
		if byT[rw.TID] == nil {
			byT[rw.TID] = map[int64]nq.Row{}
		}
		byT[rw.TID][rw.TS/step*step] = rw
	}
	lines := []map[string]any{}
	for _, t := range targets {
		if !s.nq.Applies(t, sid) {
			continue
		}
		lat, loss, lossPeak := make([]any, len(ts)), make([]any, len(ts)), make([]any, len(ts))
		lo, hi := make([]any, len(ts)), make([]any, len(ts))
		var peakLoss float64
		var lastLoss any
		for i, x := range ts {
			rw, okR := byT[t.ID][x]
			if !okR {
				continue
			}
			lat[i], loss[i] = numOrNil(rw.Avg, r1), numOrNil(rw.Loss, r3)
			lossPeak[i] = numOrNil(rw.LossMax, r3)
			lo[i], hi[i] = numOrNil(rw.Min, r1), numOrNil(rw.Max, r1)
			if rw.LossMax != nil && *rw.LossMax > peakLoss {
				peakLoss = *rw.LossMax
			}
			if rw.Loss != nil && *rw.Loss > 0 {
				lastLoss = x
			}
		}
		line := map[string]any{"id": t.ID, "lat": lat, "loss": loss, "lossPeak": lossPeak, "peakLoss": r3(peakLoss), "lastLossAt": lastLoss}
		if sk := skipSlots(loss, ts, step, every); len(sk) > 0 {
			line["skip"] = sk
		}
		if minmax {
			line["min"], line["max"] = lo, hi
		}
		lines = append(lines, line)
	}
	return lines
}

// skipSlots 探测间隔比一格长时，两次探测之间的空格不是断线：告诉图表跳过它们，把线连起来。
// 间隔按那两次探测当时的算：间隔从 10 分钟改成 1 分钟以后，改之前那段还是 10 分钟一个点，也要连起来，不能散成一个个点。
func skipSlots(vals []any, ts []int64, step int64, every func(ts int64) int64) []int {
	var out []int
	last := -1
	for i, v := range vals {
		if v == nil {
			continue
		}
		if last >= 0 && i-last > 1 {
			if gap := max(every(ts[last]), every(ts[i])); gap > step && int64(i-last)*step <= gap+step {
				for k := last + 1; k < i; k++ {
					out = append(out, k)
				}
			}
		}
		last = i
	}
	return out
}

// ---------- /api/monitor/targets ----------

// linesHidden 节点详情和「网络质量」页都不给访客看时，直接按节点编号要线路也不给；凭分享链接的照常。
func (s *Server) linesHidden(r *http.Request, sid string) bool {
	return s.currentSession(r) == nil && !s.guestVisible("nodeDetail") && s.adminOnly("/network-quality") && !s.sharedNode(r, sid)
}

func (s *Server) apiMonitorTargets(w http.ResponseWriter, r *http.Request) {
	sid := r.URL.Query().Get("node_id")
	ext := r.URL.Query().Get("include_external") == "1"
	lack := unread()
	admin := s.currentSession(r) != nil
	out := []map[string]any{}
	if sid != "" {
		if s.linesHidden(r, sid) {
			if !lacking(w, lack) {
				fail(w, 403, "GUEST_DETAIL_HIDDEN", "节点详情不对访客开放")
			}
			return
		}
		if _, err := s.visibleNode(r, sid); errors.Is(err, store.ErrNotFound) {
			if !lacking(w, lack) {
				okMsg(w, "ok", out)
			}
			return
		} else if err != nil {
			nodeErr(w, err)
			return
		}
	}
	targets := s.nq.Targets()
	if sid == "" && !admin {
		if s.adminOnly("/network-quality") { // 全站的线路清单和「网络质量」页一起收起来；单台的跟着节点详情的标签走
			if !lacking(w, lack) {
				fail(w, 403, "NAV_ADMIN_ONLY", "这项内容只对管理员开放")
			}
			return
		}
		targets = s.usedTargets(targets, s.nqNodes(false))
	}
	open := s.guestTargets()
	for i, t := range targets {
		if sid != "" && !s.nq.Applies(t, sid) {
			continue
		}
		if t.DualParentID != "" && (sid == "" || s.nq.NotApplicable(t.ID)[sid] != "") { // 没有 IPv6 的节点不列 IPv6 那条
			continue
		}
		if !ext && t.TestType == "http" || !admin && !open(t) { // 经典页只展示延迟类目标（TCP / Ping）；HTTP 走服务状态
			continue
		}
		m := map[string]any{"id": t.ID, "region_id": nilIfEmpty(t.RegionID), "name": safeText(targetName(t)), "description": safeText(t.Description),
			"mode": t.Mode, "node_id": nil, "test_type": t.TestType, "region_name": nilIfEmpty(safeText(s.nq.RegionName(t.RegionID))),
			"created_at": t.CreatedAt, "order": i}
		if ext {
			m["source_mode"] = "self"
		}
		out = append(out, m)
	}
	if !lacking(w, lack) {
		okMsg(w, "ok", out)
	}
}

func nilIfEmpty(s string) any {
	if s == "" {
		return nil
	}
	return s
}

// ---------- /api/monitor/data ----------

func dataGran(rng, want string) (nq.Gran, int64) {
	dur := map[string]int64{"1h": 3600, "6h": 21600, "24h": 86400, "7d": 7 * 86400, "30d": 30 * 86400}[rng]
	if g, okG := nq.Grans[want]; okG {
		return g, dur
	}
	switch rng {
	case "1h":
		return nq.GranM, dur
	case "6h", "24h":
		return nq.Gran5m, dur
	}
	return nq.GranH, dur
}

func (s *Server) apiMonitorData(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	sid, tid := q.Get("node_id"), q.Get("target_id")
	lack := unread()
	if s.linesHidden(r, sid) {
		if !lacking(w, lack) {
			fail(w, 403, "GUEST_DETAIL_HIDDEN", "节点详情不对访客开放")
		}
		return
	}
	if _, err := s.visibleNode(r, sid); err != nil {
		if !lacking(w, lack) {
			nodeErr(w, err)
		}
		return
	}
	rng := q.Get("time_range")
	if rng == "" {
		rng = "1h" // 不带范围时默认最近 1 小时
	}
	g, dur := dataGran(rng, q.Get("granularity"))
	if dur == 0 {
		fail(w, 400, "INVALID_TIME_RANGE", "不支持的时间范围")
		return
	}
	now := time.Now().Unix()
	from := now - dur
	if g.Name == nq.GranH.Name && dur > int64(nq.KeepDays(g))*86400 { // 小时数据保留得不够久：改用按天的
		g = nq.GranD
	}
	if keep := nq.KeepDays(g); dur > int64(keep)*86400 {
		writeJSON(w, 200, map[string]any{"success": true, "data": []any{}, "coverage": map[string]any{
			"available": true, "granularity": g.Name, "retentionDays": keep, "availableFrom": now - int64(keep)*86400,
			"reason": "请求范围超出该粒度的网络历史保留窗口，无法计算完整周期统计"}})
		return
	}
	rows, err := s.nq.Fetch(g, sid, tid, from, now+1)
	names := map[string]string{}
	allowed := map[string]bool{}
	admin, open := s.currentSession(r) != nil, s.guestTargets()
	if err != nil {
		nodeErr(w, err)
		return
	}
	if lacking(w, lack) {
		return
	}
	for _, t := range s.nq.Targets() {
		names[t.ID] = targetName(t)
		allowed[t.ID] = s.nq.Applies(t, sid) && (t.TestType != "http" || q.Get("include_external") == "1" || tid != "") && (admin || open(t))
	}
	data := []map[string]any{}
	var latSum, srSum float64
	var latN int
	for _, rw := range rows {
		if !allowed[rw.TID] {
			continue
		}
		sr := 0.0
		if rw.Sent > 0 {
			sr = float64(rw.Recv) / float64(rw.Sent)
		}
		data = append(data, map[string]any{"created_at": rw.TS, "avg_time": numOrNil(rw.Avg, math.Round), "min_time": numOrNil(rw.Min, math.Round),
			"max_time": numOrNil(rw.Max, math.Round), "success_rate": math.Round(sr*10000) / 10000, "packet_loss": numOrNil(rw.Loss, r3),
			"sid": sid, "target_id": rw.TID, "target_name": names[rw.TID]})
		if rw.Avg != nil {
			latSum += *rw.Avg
			latN++
		}
		srSum += sr
	}
	var avgLat, avgSR any
	if latN > 0 {
		avgLat = math.Round(latSum / float64(latN))
	}
	if len(data) > 0 {
		avgSR = srSum / float64(len(data))
	}
	var bucket any
	if g.Name == "m" {
		bucket = 60
	}
	writeJSON(w, 200, map[string]any{"success": true, "data": data,
		"stats":    map[string]any{"total": len(data), "avg_latency": avgLat, "avg_success_rate": avgSR},
		"metadata": map[string]any{"granularity": g.Name, "expectedBucketSizeSec": bucket, "actualDataPoints": len(data), "time_range": rng}})
}

// ---------- /api/monitor/batch-network-summary ----------

func (s *Server) apiBatchNetworkSummary(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ServerIDs []string `json:"serverIds"`
		NodeIDs   []string `json:"nodeIds"`
		ISP       bool     `json:"isp"`
		ISPTrend  bool     `json:"ispTrend"`
	}
	_ = readJSON(r, &req)
	ids := uniqIDs(append(req.ServerIDs, req.NodeIDs...), 1000)
	lack := unread()
	admin := s.currentSession(r) != nil
	avgOnly := !admin && s.adminOnly("/network-quality")
	visible := map[string]bool{}
	if admin || s.accessOpen(r, s.accessConf()) {
		for _, n := range s.nqNodes(admin) {
			visible[n.SID] = true
		}
	}
	for _, sid := range ids[:min(len(ids), 20)] { // 凭分享链接能看的节点
		if !visible[sid] && s.sharedNode(r, sid) {
			_, visible[sid] = s.statVisible(r, sid)
		}
	}
	targets := s.latencyTargets()
	now := time.Now().Unix()
	hour := now / 3600 * 3600
	from := hour - 24*3600 // 24 个完整小时，加上这一小时到现在
	out := map[string]any{}
	cfg, prefs := s.ispConfig(), s.netPrefs()
	if lacking(w, lack) { // 少给一台，首页会当成这台不给看
		return
	}
	for _, sid := range ids {
		if !visible[sid] {
			continue
		}
		var mine []*nq.Target
		for _, t := range targets {
			if s.nq.Applies(t, sid) {
				mine = append(mine, t)
			}
		}
		m := s.nodeSummary(&cfg, prefs[sid], sid, mine, now, from, req.ISP && !avgOnly, req.ISPTrend)
		if lacking(w, lack) {
			return
		}
		if avgOnly {
			hideLines(m)
		}
		out[sid] = m
	}
	writeJSON(w, 200, map[string]any{"success": true, "generatedAt": now, "data": out,
		"summary": map[string]any{"requestedServers": len(ids), "returnedServers": len(out)}})
}

// hideLines 「网络质量」只给管理员看时，访客在首页、大屏只拿到这台的平均延迟、丢包和总走势，不带线路名、逐条数值和回程线路。
func hideLines(m map[string]any) {
	scope := mm(m["scope"])
	name := any("全部目标")
	if scope["mode"] != "aggregate" { // 指定了只看某一条：数字照样显示，不说是哪一条
		name = nil
	}
	m["scope"] = map[string]any{"mode": "aggregate", "requestedTargetId": nil, "resolved": true, "targetId": nil, "targetName": name,
		"eligibleTargetCount": scope["eligibleTargetCount"], "reason": nil}
	m["targetStatuses"], m["isps"] = []map[string]any{}, map[string]any{}
}

func addHour(m map[int64]*nq.HourSum, b int64, h *nq.HourSum) {
	if m[b] == nil {
		m[b] = &nq.HourSum{}
	}
	m[b].Add(h)
}

func hourTrend(m map[int64]*nq.HourSum, from, now int64) []map[string]any {
	out := []map[string]any{}
	for b := from; b <= now; b += 3600 {
		if a := m[b]; a != nil {
			out = append(out, map[string]any{"bucketAt": b, "latencyMs": numOrNil(a.Lat(), math.Round), "packetLossPct": numOrNil(a.Loss(), r1)})
		}
	}
	return out
}

// hourNow 一个目标现在该显示的延迟和丢包：近 1 小时的平均，还没有合计时用最新一轮。
func hourNow(h *nq.HourStat, l *nq.Latest) (lat *float64, loss float64) {
	lat, loss = l.Avg, l.Loss()
	if h == nil {
		return
	}
	if v := h.Lat.Lat(); v != nil {
		lat = v
	}
	if v := h.Loss.Loss(); v != nil {
		loss = *v
	}
	return
}

func (s *Server) nodeSummary(cfg *ispCfg, pref nodeNetPref, sid string, mine []*nq.Target, now, from int64, wantISP, ispTrend bool) map[string]any {
	freshSec := s.nq.FreshSec()
	statuses := []map[string]any{}
	var curLat, curLoss []float64
	var oldest, newest int64
	fresh := 0
	byTarget := map[string]*nq.Latest{}
	recent := s.nq.HourStats(sid, now)
	for _, t := range mine {
		l := s.nq.LatestOf(t.ID, sid)
		st := map[string]any{"targetId": t.ID, "targetName": targetName(t), "isp": ispOf(t), "selected": false, "latencyMs": nil, "packetLossPct": nil,
			"sampledAt": nil, "ageSec": nil, "statusAgeSec": nil, "state": "no_data", "failureKind": nil}
		if l != nil {
			age := now - l.At
			st["sampledAt"], st["ageSec"], st["statusAgeSec"] = l.At, age, age
			st["packetLossPct"] = r1(l.Loss())
			if l.Avg != nil {
				st["latencyMs"] = math.Round(*l.Avg)
			}
			if l.FailureKind != "" {
				st["failureKind"] = l.FailureKind
			}
			if age <= freshSec {
				st["state"] = "fresh"
				fresh++
				byTarget[t.ID] = l
				lat, loss := hourNow(recent[t.ID], l)
				if lat != nil {
					curLat = append(curLat, *lat)
				}
				curLoss = append(curLoss, loss)
				if oldest == 0 || l.At < oldest {
					oldest = l.At
				}
				newest = max(newest, l.At)
			} else {
				st["state"] = "stale"
			}
		}
		statuses = append(statuses, st)
	}
	cur := map[string]any{"latencyMs": numOrNil(avgOf(curLat), math.Round), "packetLossPct": numOrNil(avgOf(curLoss), r1), "sampledAt": nil}
	if oldest > 0 {
		cur["sampledAt"] = oldest
	}
	hourly, _ := s.nq.HourlySums(sid, from, now+1)
	var all nq.HourSum
	trend := map[int64]*nq.HourSum{}
	for _, t := range mine {
		for b, h := range hourly[t.ID] {
			all.Add(h)
			addHour(trend, b, h)
		}
	}
	mkTrend := func(m map[int64]*nq.HourSum) []map[string]any { return hourTrend(m, from, now) }
	state := "no_data"
	var ageSec any
	if fresh > 0 {
		state = "fresh"
		ageSec = now - newest
	} else if len(mine) > 0 {
		for _, st := range statuses {
			if st["state"] == "stale" {
				state = "stale"
			}
		}
	}
	var oldestAny, latestAt any
	if oldest > 0 {
		oldestAny, latestAt = oldest, newest
	}
	attempt := any(nil)
	if newest > 0 {
		attempt = "completed"
	}
	res := map[string]any{
		"scope": map[string]any{"mode": "aggregate", "requestedTargetId": nil, "resolved": true, "targetId": nil, "targetName": "全部目标",
			"eligibleTargetCount": len(mine), "reason": nil},
		"current": cur, "targetStatuses": statuses, "isps": map[string]any{},
		"summary24h": map[string]any{"avgLatencyMs": numOrNil(all.Lat(), math.Round), "avgPacketLossPct": numOrNil(all.Loss(), r1)},
		"trend24h":   mkTrend(trend),
		"freshness": map[string]any{"state": state, "ageSec": ageSec, "staleAfterSec": freshSec, "freshTargetCount": fresh,
			"eligibleTargetCount": len(mine), "oldestIncludedAt": oldestAny, "failedTargetCount": 0,
			"latestAttemptStatus": attempt, "latestAttemptAt": latestAt},
		"readStatus": map[string]any{"current": "ok", "probe": "ok", "history24h": "ok"},
	}
	s.applyNetPref(pref, sid, res, mine, now, from)
	if wantISP {
		isps := map[string]any{}
		eff := s.effectiveISP(cfg, sid)
		for _, code := range []string{"telecom", "unicom", "mobile"} {
			e := eff[code]
			if len(e.ids) == 0 {
				continue
			}
			var lat, loss []float64
			var names []string
			replied := false // 最新一轮有没有任何目标回应
			fc := 0
			var sampled int64
			for _, id := range e.ids {
				t := s.nq.Target(id)
				if t == nil {
					continue
				}
				names = append(names, t.Name)
				l := s.nq.LatestOf(id, sid)
				if l == nil || now-l.At > freshSec {
					continue
				}
				fc++
				a, b := hourNow(recent[id], l)
				if a != nil {
					lat = append(lat, *a)
				}
				loss = append(loss, b)
				if l.Avg != nil {
					replied = true
				}
				if sampled == 0 || l.At < sampled {
					sampled = l.At
				}
			}
			st := "no_data"
			var sa any
			if fc > 0 {
				st, sa = "fresh", sampled
			}
			item := map[string]any{"isp": ispLabels[code], "latencyMs": numOrNil(avgOf(lat), math.Round), "packetLossPct": numOrNil(avgOf(loss), r1),
				"state": st, "sampledAt": sa, "eligibleTargetCount": len(e.ids), "freshTargetCount": fc, "targetIds": e.ids,
				"targetNames": names, "source": e.source}
			if fc > 0 && !replied {
				item["unresponsive"] = true
			}
			if ispTrend {
				tm := map[int64]*nq.HourSum{} // 和上面的延迟用同一批目标
				for _, id := range e.ids {
					for b, h := range hourly[id] {
						addHour(tm, b, h)
					}
				}
				item["trend24h"] = mkTrend(tm)
			}
			if rt := s.ispRoute(cfg, sid, code); rt != nil {
				item["route"] = rt
			}
			isps[code] = item
		}
		res["isps"] = isps
	}
	return res
}

var ispLabels = map[string]string{"telecom": "电信", "unicom": "联通", "mobile": "移动", "other": "其他"}
