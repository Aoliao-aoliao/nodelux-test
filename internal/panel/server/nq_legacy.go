package server

import (
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"nodelux/internal/panel/nq"
)

// 旧版（经典）网络质量页：/api/network-quality/nodes-overview（不带 view 参数）与 /api/network-quality/target/{id}。

var legacyRetention = map[string]int{"m": nq.GranM.Keep, "5m": nq.Gran5m.Keep, "h": nq.GranH.Keep, "d": nq.GranD.Keep, "month": 365}

var legacyGran = map[string]struct {
	def       string
	list, det []string
	minuteOK  bool
}{
	"1h":  {"m", []string{"default", "m", "5m"}, []string{"default", "m", "5m"}, true},
	"6h":  {"5m", []string{"default", "m", "5m"}, []string{"default", "m", "5m"}, true},
	"24h": {"5m", []string{"default", "m", "5m"}, []string{"default", "m", "5m"}, true},
	"7d":  {"h", []string{"default", "h"}, []string{"default", "h", "5m"}, false},
	"30d": {"d", []string{"default", "d"}, []string{"default", "d", "h"}, false},
}

var rangeSec = map[string]int64{"1h": 3600, "6h": 21600, "24h": 86400, "7d": 7 * 86400, "30d": 30 * 86400}

func legacyMeta(rng, want string, detail bool) (nq.Gran, map[string]any) {
	spec := legacyGran[rng]
	eff := spec.def
	allowed := spec.list
	if detail {
		allowed = spec.det
	}
	if want != "" && want != "default" && contains(allowed, want) {
		eff = want
	} else {
		want = "default"
	}
	return nq.Grans[eff], map[string]any{
		"requestedGranularity": want, "effectiveGranularity": eff, "isDefault": want == "default",
		"availableGranularities": spec.list, "availableDetailGranularities": spec.det,
		"minuteAvailableForRange": spec.minuteOK, "minuteRetentionDays": nq.GranM.Keep,
		"retentionDays": legacyRetention, "requestedMode": want,
	}
}

// legacyPoints 按节点概览一次最多给多少个点。200 台 × 20 个目标、每条 300 个点有 36MB，小机器内存装不下，超了就把每条曲线合并得粗一点。
var legacyPoints = 150_000

type legacySeries struct {
	times           []string
	lat, minL, maxL []any
	loss            []any
	metrics         map[string]any
	lossSummary     map[string]any
	sampling        map[string]any
	samples         int
	hasData         bool
	avg, avail      float64
}

// legacyBuild 把一段时间的行聚合成曲线（按 maxPoints 合并成更粗的桶）。
func legacyBuild(rows []nq.Row, g nq.Gran, from, to int64, maxPoints int) legacySeries {
	bucket := g.Bucket
	if maxPoints > 0 {
		need := (to - from) / int64(maxPoints)
		if need > bucket {
			bucket = (need + g.Bucket - 1) / g.Bucket * g.Bucket
		}
	}
	type acc struct {
		at          int64 // 这一段里最早一行的时间，曲线就标这个：按天的数据标到当天，不会错到前一天
		lat, mn, mx []float64
		lossSum     float64
		lossN       int
		sent, recv  int
	}
	buckets := map[int64]*acc{}
	var keys []int64
	var allLat []float64
	var mins, maxs []float64
	sent, recv := 0, 0
	peak := 0.0
	var lastLoss int64
	for _, r := range rows {
		if r.TS < from || r.TS > to {
			continue
		}
		k := (r.TS - from) / bucket
		a := buckets[k]
		if a == nil {
			a = &acc{at: r.TS}
			buckets[k] = a
			keys = append(keys, k)
		}
		if r.Avg != nil {
			a.lat = append(a.lat, *r.Avg)
			allLat = append(allLat, *r.Avg)
		}
		if r.Min != nil {
			a.mn = append(a.mn, *r.Min)
			mins = append(mins, *r.Min)
		}
		if r.Max != nil {
			a.mx = append(a.mx, *r.Max)
			maxs = append(maxs, *r.Max)
		}
		if r.Loss != nil {
			a.lossSum += *r.Loss
			a.lossN++
			if *r.Loss > peak {
				peak = *r.Loss
			}
			if *r.Loss > 0 && r.TS > lastLoss {
				lastLoss = r.TS
			}
		}
		a.sent += r.Sent
		a.recv += r.Recv
		sent += r.Sent
		recv += r.Recv
	}
	sort.Slice(keys, func(i, j int) bool { return keys[i] < keys[j] })
	out := legacySeries{times: []string{}, lat: []any{}, minL: []any{}, maxL: []any{}, loss: []any{}}
	mean := func(xs []float64) any {
		if len(xs) == 0 {
			return nil
		}
		s := 0.0
		for _, x := range xs {
			s += x
		}
		return math.Round(s / float64(len(xs)))
	}
	ext := func(xs []float64, f func(float64, float64) float64) any {
		if len(xs) == 0 {
			return nil
		}
		v := xs[0]
		for _, x := range xs[1:] {
			v = f(v, x)
		}
		return math.Round(v)
	}
	for _, k := range keys {
		a := buckets[k]
		out.times = append(out.times, time.Unix(a.at, 0).UTC().Format("2006-01-02T15:04:05.000Z"))
		out.lat = append(out.lat, mean(a.lat))
		out.minL = append(out.minL, ext(a.mn, math.Min))
		out.maxL = append(out.maxL, ext(a.mx, math.Max))
		if a.lossN > 0 {
			out.loss = append(out.loss, r2(a.lossSum/float64(a.lossN)))
		} else {
			out.loss = append(out.loss, nil)
		}
	}
	out.samples = len(rows)
	out.hasData = sent > 0
	m := map[string]any{"avgLatency": nil, "packetLoss": nil, "availability": nil, "minLatency": nil, "maxLatency": nil, "hasData": out.hasData, "sampleCount": len(rows)}
	if out.hasData {
		lossPct := r2(float64(sent-recv) / float64(sent) * 100)
		out.avail = r2(100 - lossPct)
		m["packetLoss"] = lossPct
		m["availability"] = math.Round(out.avail)
		m["avgLatency"] = mean(allLat)
		m["minLatency"] = ext(mins, math.Min)
		m["maxLatency"] = ext(maxs, math.Max)
		if v, ok := m["avgLatency"].(float64); ok {
			out.avg = v
		}
	}
	out.metrics = m
	var ll any
	if lastLoss > 0 {
		ll = time.Unix(lastLoss, 0).UTC().Format("2006-01-02T15:04:05.000Z")
	}
	out.lossSummary = map[string]any{"hasData": out.hasData, "hasLoss": peak > 0, "peakPacketLoss": peak, "lastLossAt": ll, "granularity": g.Name}
	out.sampling = map[string]any{"requestedMaxPoints": maxPoints, "returnedPoints": len(keys), "budgetExceeded": false}
	return out
}

func (s *Server) legacyOverview(w http.ResponseWriter, r *http.Request, admin bool) {
	q := r.URL.Query()
	rng := q.Get("timeRange")
	if rng == "" {
		rng = "24h"
	}
	dur, okR := rangeSec[rng]
	if !okR {
		writeJSON(w, 400, map[string]any{"success": false, "message": "不支持的时间范围", "error": "INVALID_TIME_RANGE"})
		return
	}
	g, meta := legacyMeta(rng, q.Get("granularity"), q.Get("charts") == "detailed")
	maxPoints, _ := strconv.Atoi(q.Get("maxPoints"))
	if maxPoints <= 0 || maxPoints > 2000 {
		maxPoints = 300
	}
	series := q.Get("series")
	withRange := strings.Contains(series, "range")
	withLoss := strings.Contains(series, "packetloss")
	include := q.Get("include")
	inc := func(k string) bool { return include == "" || strings.Contains(include, k) }
	now := time.Now().Unix()
	from := now - dur

	lack := unread()
	all := s.nqNodes(admin)
	groupsMap := s.groupNames()
	targets := s.latencyTargets()
	used := usedGroups(all)
	if !admin { // 只用在私有节点上的线路和分组，名称不告诉访客
		targets = s.usedTargets(targets, all)
	}
	order := []string{}
	for _, t := range targets {
		order = append(order, t.ID)
	}
	// 筛选
	fg, fr, fs, fq := q.Get("groupId"), q.Get("region"), q.Get("status"), strings.ToLower(strings.TrimSpace(q.Get("q")))
	statusCounts := func(ns []nqNode) map[string]int {
		c := map[string]int{"online": 0, "offline": 0}
		for _, n := range ns {
			if n.Online {
				c["online"]++
			} else {
				c["offline"]++
			}
		}
		return c
	}
	var scoped, nodes []nqNode
	for _, n := range all {
		if fg != "" && !contains(n.v.GroupIDs, fg) && !(fg == "default" && len(n.v.GroupIDs) == 0) {
			continue
		}
		if fr != "" && !strings.EqualFold(n.Country, fr) {
			continue
		}
		if fq != "" && !strings.Contains(strings.ToLower(n.Name), fq) {
			continue
		}
		scoped = append(scoped, n)
		if fs == "online" && !n.Online || fs == "offline" && n.Online {
			continue
		}
		nodes = append(nodes, n)
	}
	sort.SliceStable(nodes, func(i, j int) bool { return nodes[i].Online && !nodes[j].Online })

	curves := 0
	for _, n := range nodes {
		for _, t := range targets {
			if s.nq.Applies(t, n.SID) {
				curves++
			}
		}
	}
	over := curves*maxPoints > legacyPoints
	if over {
		maxPoints = max(1, legacyPoints/curves)
	}

	outNodes := []map[string]any{}
	var latSum, availSum float64
	var latN, availN, relations int
	for _, n := range nodes {
		gid := "default"
		if len(n.v.GroupIDs) > 0 {
			gid = n.v.GroupIDs[0]
		}
		gids := append([]string{"default"}, n.v.GroupIDs...)
		ts := []map[string]any{}
		var nLat, nAvail []float64
		active := 0
		byTarget := map[string][]nq.Row{}
		if len(targets) > 0 {
			rows, err := s.nq.Fetch(g, n.SID, "", from, now)
			if err != nil {
				nodeErr(w, err)
				return
			}
			for _, r := range rows {
				byTarget[r.TID] = append(byTarget[r.TID], r)
			}
		}
		for _, t := range targets {
			if !s.nq.Applies(t, n.SID) {
				continue
			}
			relations++
			ls := legacyBuild(byTarget[t.ID], g, from, now, maxPoints)
			ls.sampling["budgetExceeded"] = over
			cd := map[string]any{"times": ls.times, "latencies": ls.lat, "packetLoss": []any{}, "lossSummary": ls.lossSummary, "sampling": ls.sampling}
			if withLoss {
				cd["packetLoss"] = ls.loss
			}
			if withRange {
				cd["minLatencies"], cd["maxLatencies"] = ls.minL, ls.maxL
			}
			if ls.hasData {
				active++
				nAvail = append(nAvail, ls.avail)
				if ls.metrics["avgLatency"] != nil { // 全丢包的目标没有延迟，不能当成 0 拉低平均值
					nLat = append(nLat, ls.avg)
				}
			}
			ts = append(ts, map[string]any{"targetId": t.ID, "targetName": safeText(t.Name), "region": safeText(s.nq.RegionName(t.RegionID)), "testType": t.TestType,
				"metrics": ls.metrics, "chartData": cd, "dataPoints": ls.samples})
		}
		nm := map[string]any{"avgLatency": nil, "avgAvailability": nil, "totalTargets": len(ts), "activeTargets": active, "healthScore": nil}
		if a := avgOf(nAvail); a != nil {
			nm["avgAvailability"], nm["healthScore"] = math.Round(*a), math.Round(*a)
			availSum += *a
			availN++
		}
		if l := avgOf(nLat); l != nil {
			nm["avgLatency"] = math.Round(*l)
			latSum += *l
			latN++
		}
		cc := n.Country
		loc := map[string]any{"country": nil, "region": cc}
		if cc != "" {
			nm2 := countryZh[cc]
			if nm2 == "" {
				nm2 = cc
			}
			loc["country"] = map[string]any{"code": cc, "name_zh": nm2, "name": cc, "flag": "/img/flags/" + cc + ".SVG"}
		}
		online := n.Online
		outNodes = append(outNodes, map[string]any{"nodeId": n.SID, "nodeName": safeText(n.Name), "nodeStatus": n.v.Status, "realtimeOnline": online,
			"groupId": gid, "groupName": safeText(n.Group), "groupIds": uniq(gids), "location": loc, "targets": ts, "nodeMetrics": nm})
	}
	data := map[string]any{"timeRange": rng, "targetOrder": order, "lastUpdated": time.Now().UnixMilli(), "granularityMeta": meta,
		"pagination": map[string]any{"totalNodes": len(nodes), "hasMore": false},
		"scope":      map[string]any{"appliedFilters": map[string]any{"groupId": nilIfEmpty(fg), "region": nilIfEmpty(fr), "status": nilIfEmpty(fs), "q": fq}},
		"config":     s.curveConfig(),
	}
	if lacking(w, lack) {
		return
	}
	if inc("nodes") {
		data["nodes"] = outNodes
	}
	if inc("summary") {
		sm := map[string]any{"totalNodes": len(nodes), "totalTargets": relations, "avgLatency": nil, "avgAvailability": nil, "healthScore": nil}
		if latN > 0 {
			sm["avgLatency"] = math.Round(latSum / float64(latN))
		}
		if availN > 0 {
			sm["avgAvailability"] = math.Round(availSum / float64(availN))
			sm["healthScore"] = sm["avgAvailability"]
		}
		data["summary"] = sm
	}
	if inc("facets") {
		gc := map[string]int{}
		rc := map[string]int{}
		var rcKeys []string
		for _, n := range scoped {
			gc["default"]++
			for _, id := range n.v.GroupIDs {
				if id != "default" {
					gc[id]++
				}
			}
			if n.Country != "" {
				if rc[n.Country] == 0 {
					rcKeys = append(rcKeys, n.Country)
				}
				rc[n.Country]++
			}
		}
		groups := []map[string]any{}
		gids := []string{"default"}
		for id := range gc {
			if id != "default" {
				gids = append(gids, id)
			}
		}
		sort.SliceStable(gids[1:], func(i, j int) bool { return gc[gids[1+i]] > gc[gids[1+j]] })
		for _, id := range gids {
			if gc[id] > 0 {
				groups = append(groups, map[string]any{"id": id, "name": safeText(groupsMap[id]), "count": gc[id]})
			}
		}
		sort.SliceStable(rcKeys, func(i, j int) bool { return rc[rcKeys[i]] > rc[rcKeys[j]] })
		regions := []map[string]any{}
		rmap := map[string]any{}
		for _, c := range rcKeys {
			name := countryZh[c]
			if name == "" {
				name = c
			}
			regions = append(regions, map[string]any{"code": c, "name": name, "count": rc[c]})
			rmap[c] = map[string]any{"name": name, "flag": "/img/flags/" + c + ".SVG"}
		}
		data["facets"] = map[string]any{"totalCount": len(scoped), "statusCounts": statusCounts(scoped), "groups": groups, "regions": regions}
		data["facetsAll"] = map[string]any{"totalCount": len(all), "statusCounts": statusCounts(all)}
		if inc("maps") {
			gm := map[string]string{}
			for id, nm := range groupsMap {
				if admin || used[id] {
					gm[id] = safeText(nm)
				}
			}
			data["maps"] = map[string]any{"groups": gm, "regions": rmap}
		}
	}
	writeJSON(w, 200, map[string]any{"success": true, "data": data})
}

// apiLegacyTarget 单节点单目标的高精度曲线（经典页弹窗用）。
func (s *Server) apiLegacyTarget(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	lack := unread()
	admin, open := s.currentSession(r) != nil, s.guestTargets()
	t := s.nq.Target(r.PathValue("id"))
	sid := q.Get("sid")
	v, okV := s.statVisible(r, sid)
	if lacking(w, lack) {
		return
	}
	if t == nil || !okV || !admin && (v.Status == 2 || !s.nq.Applies(t, sid) || !open(t)) { // 访客只看得到这台自己在测的、公开的目标
		fail(w, 404, "NOT_FOUND", "目标不存在")
		return
	}
	rng := q.Get("timeRange")
	dur, okR := rangeSec[rng]
	if !okR {
		rng, dur = "24h", rangeSec["24h"]
	}
	g, _ := legacyMeta(rng, q.Get("granularity"), true)
	now := time.Now().Unix()
	from := now - dur
	rows, err := s.nq.Fetch(g, sid, t.ID, from, now)
	if err != nil {
		nodeErr(w, err)
		return
	}
	full := q.Get("full") == "1"
	mp := 0
	if !full {
		mp = 300
	}
	ls := legacyBuild(rows, g, from, now, mp)
	raw := []map[string]any{}
	for _, row := range rows {
		rate := any(nil)
		if row.Sent > 0 {
			rate = r2(float64(row.Recv) / float64(row.Sent))
		}
		raw = append(raw, map[string]any{"target_id": t.ID, "sid": sid, "node_id": nil, "success_rate": rate,
			"avg_time": numOrNil(row.Avg, math.Round), "min_time": numOrNil(row.Min, math.Round), "max_time": numOrNil(row.Max, math.Round), "created_at": row.TS})
	}
	ok(w, map[string]any{
		"target":    map[string]any{"id": t.ID, "name": safeText(t.Name), "region": safeText(s.nq.RegionName(t.RegionID)), "test_type": t.TestType},
		"timeRange": rng, "granularity": g.Name, "dataSource": "tcping_" + g.Name, "metrics": ls.metrics,
		"chartData": map[string]any{"times": ls.times, "latencies": ls.lat, "packetLoss": ls.loss, "lossSummary": ls.lossSummary, "sampling": ls.sampling},
		"rawData":   raw,
		"metadata":  map[string]any{"dataPoints": len(rows), "requestedGranularity": g.Name, "actualGranularity": g.Name, "dataSource": "tcping_" + g.Name, "full": full, "scope": "node", "sid": sid},
	})
}
