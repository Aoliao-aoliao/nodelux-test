package server

import (
	"slices"
	"net/http"
	"time"

	"nodelux/internal/panel/hub"
	"nodelux/internal/panel/metrics"
)

// 详情页的三个接口（路径没有 /api 前缀，与演示站一致）。

func (s *Server) statsDetailRoutes(m *http.ServeMux) {
	m.HandleFunc("GET /stats/{sid}/latest", s.statsLatest)
	m.HandleFunc("GET /stats/{sid}/traffic", s.statsTraffic)
	m.HandleFunc("GET /stats/{sid}/disk-history", s.statsDiskHistory)
}

func (s *Server) nodeOf(r *http.Request) (map[string]any, string, bool) {
	v, ok := s.statVisible(r, r.PathValue("sid"))
	if !ok {
		return nil, "", false
	}
	var lp *hub.Live
	if l, okL := s.hub.Snapshot()[v.SID]; okL {
		lp = &l
	}
	now := time.Now()
	admin := s.currentSession(r) != nil
	return s.withMoney(decorate(redact(nodeView(v, lp, s.groupNames(), s.trafficOne(v, now), now), admin), v, s.merchantMap(), admin), v, admin), v.SID, true
}

func (s *Server) statsLatest(w http.ResponseWriter, r *http.Request) {
	n, sid, ok := s.nodeOf(r)
	if !ok {
		writeJSON(w, 404, map[string]any{"status": "error", "message": "节点不存在"})
		return
	}
	writeJSON(w, 200, map[string]any{"status": "success", "timestamp": time.Now().Unix(), "pushIntervalMs": s.pushMs,
		"data": map[string]any{sid: n}})
}

func bucketsJSON(bs []metrics.Bucket, now int64) ([][2]uint64, []map[string]any) {
	pairs := make([][2]uint64, len(bs))
	hist := make([]map[string]any, len(bs))
	for i, b := range bs {
		cur := now >= b.Start && now < b.End
		status := "complete"
		if cur {
			status = "partial"
		}
		pairs[i] = [2]uint64{b.In, b.Out}
		hist[i] = map[string]any{"start": b.Start, "end": b.End, "timeZone": "Etc/GMT-8", "shiftHour": 0, "businessTime": 1,
			"in": b.In, "out": b.Out, "status": status, "current": cur}
	}
	return pairs, hist
}

// statsTraffic 流量统计：最近 24 小时、31 天、12 个计费周期，以及本周期用量。
func (s *Server) statsTraffic(w http.ResponseWriter, r *http.Request) {
	n, sid, ok := s.nodeOf(r)
	if !ok {
		fail(w, 404, "NOT_FOUND", "节点不存在")
		return
	}
	v, _ := s.store.Server(sid)
	loc := s.metrics.Loc()
	now := time.Now()
	nowMs := now.UnixMilli()
	t := now.In(loc)

	hour := time.Date(t.Year(), t.Month(), t.Day(), t.Hour(), 0, 0, 0, loc)
	var hb []int64
	for i := 23; i >= -1; i-- {
		hb = append(hb, hour.Add(-time.Duration(i)*time.Hour).UnixMilli())
	}
	day := time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, loc)
	var db []int64
	for i := 30; i >= -1; i-- {
		db = append(db, day.AddDate(0, 0, -i).UnixMilli())
	}
	// 月柱状图始终按月；节点用季 / 年等周期时，当期用量另外在 period 里
	minute := trafficWindow(v, now).Minute
	ps, pe := trafficPeriod(now, v.TrafficReset, minute)
	mb := []int64{pe.UnixMilli(), ps.UnixMilli()}
	for i := 0; i < 11; i++ {
		ps, _ = trafficPeriod(ps.Add(-time.Minute), v.TrafficReset, minute)
		mb = append(mb, ps.UnixMilli())
	}
	slices.Reverse(mb)
	hs, hh := bucketsJSON(s.metrics.TrafficBuckets(sid, hb), nowMs)
	ds, dh := bucketsJSON(s.metrics.TrafficBuckets(sid, db), nowMs)
	ms, mh := bucketsJSON(s.metrics.TrafficBuckets(sid, mb), nowMs)
	ts := n["traffic_stats"]
	ok2(w, map[string]any{"hs": hs, "ds": ds, "ms": ms,
		"history": map[string]any{"hs": hh, "ds": dh, "ms": mh},
		"monthly": ts, "period": ts})
}

func ok2(w http.ResponseWriter, data any) {
	writeJSON(w, 200, map[string]any{"data": data})
}

// statsDiskHistory 各分区每小时使用率。
func (s *Server) statsDiskHistory(w http.ResponseWriter, r *http.Request) {
	v, okV := s.statVisible(r, r.PathValue("sid"))
	if !okV {
		fail(w, 404, "NOT_FOUND", "节点不存在")
		return
	}
	rng := r.URL.Query().Get("range")
	days := map[string]int{"7d": 7, "30d": 30, "90d": 90, "all": 0}
	d, okR := days[rng]
	if !okR {
		rng, d = "7d", 7
	}
	var since int64
	if d > 0 {
		since = time.Now().AddDate(0, 0, -d).UnixMilli()
	}
	hist, order := s.metrics.DiskHistory(v.SID, since)
	series := []map[string]any{}
	var first int64
	for _, mnt := range order {
		pts := hist[mnt]
		list := make([]map[string]any, 0, len(pts))
		for i, p := range pts {
			pct := 0.0
			if p.Total > 0 {
				pct = float64(p.Used) / float64(p.Total) * 100
			}
			gap := i+1 < len(pts) && pts[i+1].T-p.T > 2*3600000
			list = append(list, map[string]any{"t": p.T / 1000, "usedBytes": p.Used, "totalBytes": p.Total, "availableBytes": p.Avail,
				"legacyCalculation": false, "usedPct": pct, "gapAfter": gap})
			if first == 0 || p.T < first {
				first = p.T
			}
		}
		series = append(series, map[string]any{"mount": mnt, "points": list})
	}
	state := "ready"
	var since2 any
	if len(series) == 0 {
		state = "empty"
	} else {
		since2 = first / 1000
	}
	okMsg(w, "", map[string]any{"sid": v.SID, "range": rng, "granularity": "hourly", "state": state, "availableSince": since2, "series": series})
}
