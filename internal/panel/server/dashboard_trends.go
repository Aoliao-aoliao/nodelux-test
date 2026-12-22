package server

// 后台仪表盘趋势图：所有启用节点按天汇总（记账时区）。
//   metric=load     每天平均 CPU / 内存（cpuPct、memPct）
//   metric=uptime   每天在线率（有数据的小时数 ÷ 应有小时数）
//   metric=traffic_usage  每天入站 / 出站 / 合计流量和区间累计
//   metric=traffic  每天平均带宽（当天流量 ÷ 当天秒数，所有节点相加）
//   range=7d / 30d / 90d（负载数据保留 91 天）

import (
	"net/http"
	"time"
)

func (s *Server) apiDashboardTrends(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	metric, rng := q.Get("metric"), q.Get("range")
	days := map[string]int{"7d": 7, "30d": 30, "90d": 90}[rng]
	if days == 0 {
		rng, days = "30d", 30
	}
	switch metric {
	case "load", "uptime", "traffic_usage", "traffic":
	default:
		fail(w, 400, "INVALID_METRIC", "不支持的指标")
		return
	}
	servers, _ := s.store.Servers()
	var sids []string
	for _, v := range servers {
		if v.Status != 0 {
			sids = append(sids, v.SID)
		}
	}
	loc := s.metrics.Loc()
	now := time.Now().In(loc)
	start := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, loc).AddDate(0, 0, -(days - 1))
	agg := s.metrics.DailyAgg(sids, start.UnixMilli())
	points := []map[string]any{}
	var cum int64
	hasData := false
	for d := start; !d.After(now); d = d.AddDate(0, 0, 1) {
		key := d.Format("2006-01-02")
		a := agg[key]
		p := map[string]any{"day": key, "t": d.Unix()}
		secs := 86400.0
		if key == now.Format("2006-01-02") { // 今天只算到现在
			secs = max(now.Sub(d).Seconds(), 1)
		}
		switch metric {
		case "load":
			if a != nil && a.LoadN > 0 {
				p["cpuPct"], p["memPct"] = r1(a.CPU/float64(a.LoadN)), r1(a.Mem/float64(a.LoadN))
				hasData = true
			} else {
				p["cpuPct"], p["memPct"] = nil, nil
			}
		case "uptime":
			if a != nil && a.LoadN > 0 && len(sids) > 0 {
				rate := float64(a.LoadN) / (float64(len(sids)) * max(secs/3600, 1))
				p["rate"] = min(1.0, float64(int(rate*1000+0.5))/1000)
				hasData = true
			} else {
				p["rate"] = nil
			}
		case "traffic_usage":
			if a != nil && a.HasTraffic {
				cum += a.Rx + a.Tx
				p["inBytes"], p["outBytes"], p["totalBytes"], p["cumulativeBytes"] = a.Rx, a.Tx, a.Rx+a.Tx, cum
				hasData = true
			} else {
				p["missing"] = true
			}
		case "traffic":
			if a != nil && a.HasTraffic {
				in, out := float64(a.Rx)/secs, float64(a.Tx)/secs
				p["inBps"], p["outBps"], p["totalBps"] = int64(in), int64(out), int64(in+out)
				hasData = true
			} else {
				p["inBps"], p["outBps"], p["totalBps"] = nil, nil, nil
			}
		}
		points = append(points, p)
	}
	state := "ready"
	if !hasData {
		state = "empty"
	}
	okMsg(w, "", map[string]any{"metric": metric, "range": rng, "granularity": "day", "state": state, "quality": "exact",
		"availableSince": nil, "retentionCappedAt": nil, "maxPoints": 400, "downsampled": false, "points": points})
}
