package server

// 高级分析页：
//   GET  /api/analytics/snapshot   全部节点的当前状态 + 近 24 小时汇总（资源、流量、到期、网络、离线 / 告警事件），标出需要关注的节点
//   POST /api/analytics/ai/overlay 让 AI 解读这份快照（后台任务），GET /api/analytics/ai/jobs/{id} 轮询结果
//   AI 只拿到快照数据（不含 IP、密钥），按固定 JSON 格式返回卡片。

import (
	"math"
	"net/http"
	"sort"
	"time"
)

var analyticsThresholds = map[string]float64{"cpu": 85, "mem": 90, "disk": 90, "trafficRatio": 90, "expireDays": 7, "lossPct": 10}

func avgCol(h map[string]any, f string) any {
	col, _ := h[f].([]any)
	sum, n := 0.0, 0
	for _, v := range col {
		if x, ok := v.(float64); ok && !math.IsNaN(x) {
			sum += x
			n++
		}
	}
	if n == 0 {
		return nil
	}
	return r1(sum / float64(n))
}

func (s *Server) analyticsSnapshot() (map[string]any, error) {
	now := time.Now()
	views, lives, order, err := s.mcpNodes()
	if err != nil {
		return nil, err
	}
	targets := s.latencyTargets()
	th := analyticsThresholds
	totals := map[string]any{}
	nodes := []any{}
	var online, offline, unknown, attention int
	var trafficToday int64
	trafficMissing := 0
	var statusEv []any
	for i, v := range views {
		sid := order[i]
		l := lives[sid]
		st := "unknown"
		if l.Online(now) {
			st = "online"
		} else if lo, _ := v["last_online"].(int64); lo > 0 {
			st = "offline"
		}
		var att []string
		n := map[string]any{"id": sid, "name": v["name"], "state": st, "offlineSince": nil, "current": nil, "avg24h": nil}
		gn := []string{}
		if gs, ok := v["groups"].([]map[string]any); ok {
			for _, g := range gs {
				if name, ok := g["name"].(string); ok {
					gn = append(gn, name)
				}
			}
		}
		n["groups"] = gn
		if d, ok := v["data"].(map[string]any); ok {
			if loc, ok := d["location"].(map[string]any); ok {
				n["country"] = loc["code"]
			}
		}
		switch st {
		case "online":
			online++
			x := l.Stat
			cur := map[string]any{"cpu": r1(x.CPU.Multi * 100), "mem": r1(x.Mem.Virtual.UsedPercent)}
			if x.FullestDisk != nil {
				cur["disk"] = map[string]any{"percent": r1(x.FullestDisk.Percent), "mount": x.FullestDisk.Mount}
			} else if x.DiskSummary != nil {
				cur["disk"] = map[string]any{"percent": r1(x.DiskSummary.UsedPercent), "mount": "/"}
			}
			n["current"] = cur
			if cur["cpu"].(float64) >= th["cpu"] {
				att = append(att, "cpu_high")
			}
			if cur["mem"].(float64) >= th["mem"] {
				att = append(att, "mem_high")
			}
			if d, ok := cur["disk"].(map[string]any); ok && d["percent"].(float64) >= th["disk"] {
				att = append(att, "disk_full")
			}
		case "offline":
			offline++
			lo, _ := v["last_online"].(int64)
			n["offlineSince"] = lo
			att = append(att, "offline")
			statusEv = append(statusEv, map[string]any{"at": lo, "type": "offline", "nodeId": sid, "nodeName": v["name"]})
		default:
			unknown++
		}
		if h, err := s.metrics.History(sid, "24h", []string{"cpu", "mem"}); err == nil {
			if c, m := avgCol(h, "cpu"), avgCol(h, "mem"); c != nil || m != nil {
				n["avg24h"] = map[string]any{"cpu": c, "mem": m}
			}
		}
		// 流量
		tr := map[string]any{"readState": "no_data", "today": nil, "monthUsed": nil, "monthLimit": nil, "monthRatio": nil, "unlimited": nil, "periodLabel": nil}
		if ts, ok := v["traffic_stats"].(map[string]any); ok && ts["readState"] == "ok" {
			lim, _ := ts["limit"].(int64)
			tr = map[string]any{"readState": "ok", "today": ts["today_used"], "monthUsed": ts["used"], "monthLimit": nil, "monthRatio": nil,
				"unlimited": lim <= 0, "periodLabel": ts["period_label"], "unitBase": ts["unit_base"]}
			if lim > 0 {
				tr["monthLimit"], tr["monthRatio"] = lim, ts["ratio"]
				if r, ok := ts["ratio"].(float64); ok && r >= th["trafficRatio"] {
					att = append(att, "traffic_quota")
				}
			}
			switch t := ts["today_used"].(type) {
			case uint64:
				trafficToday += int64(t)
			case int64:
				trafficToday += t
			case float64:
				trafficToday += int64(t)
			}
		} else {
			trafficMissing++
		}
		n["traffic"] = tr
		// 到期
		ex := map[string]any{"at": nil, "days": nil, "label": nil}
		if d, ok := v["days_until_expiry"].(int); ok {
			at, _ := v["expire_time"].(int64)
			ex = map[string]any{"at": at, "days": d, "label": v["expire"]}
			if d < 0 {
				att = append(att, "expired")
			} else if float64(d) <= th["expireDays"] {
				att = append(att, "expire_soon")
			}
		}
		n["expire"] = ex
		// 网络：最近一次延迟检测
		nw := map[string]any{"state": "no_data", "targets": 0, "avgLatencyMs": nil, "lossPct": nil, "checkedAt": nil}
		var lat, loss []float64
		var checked int64
		cnt := 0
		for _, t := range targets {
			if !s.nq.Applies(t, sid) {
				continue
			}
			cnt++
			lt := s.nq.LatestOf(t.ID, sid)
			if lt == nil || now.Unix()-lt.At > 15*60 {
				continue
			}
			if lt.Avg != nil {
				lat = append(lat, *lt.Avg)
			}
			loss = append(loss, lt.Loss())
			checked = max(checked, lt.At)
		}
		nw["targets"] = cnt
		if len(loss) > 0 {
			worst := 0.0
			for _, x := range loss {
				worst = math.Max(worst, x)
			}
			nw["lossPct"], nw["checkedAt"], nw["state"] = r1(worst), checked, "ok"
			if len(lat) > 0 {
				sum := 0.0
				for _, x := range lat {
					sum += x
				}
				nw["avgLatencyMs"] = math.Round(sum / float64(len(lat)))
			}
			if worst >= th["lossPct"] {
				nw["state"] = "lossy"
				att = append(att, "network_loss")
			}
		}
		n["network"] = nw
		if att == nil {
			att = []string{}
		}
		n["attention"] = att
		if len(att) > 0 {
			attention++
		}
		nodes = append(nodes, n)
	}
	totals["nodes"], totals["online"], totals["offline"], totals["unknown"] = len(views), online, offline, unknown
	totals["attention"], totals["trafficToday"], totals["trafficMissing"] = attention, trafficToday, trafficMissing
	// 告警事件（近 24 小时）
	evs := s.eventsSince(now.Add(-24 * time.Hour).Unix())
	sort.SliceStable(evs, func(i, j int) bool { return evs[i].At > evs[j].At })
	items := []any{}
	counts := map[string]int{"firing": 0, "resolved": 0, "other": 0}
	for _, e := range evs {
		typ := "OTHER"
		switch e.Phase {
		case "", "firing":
			typ = "FIRING"
			counts["firing"]++
		case "resolved", "recover", "recovered":
			typ = "RESOLVED"
			counts["resolved"]++
		default:
			counts["other"]++
		}
		if len(items) < 50 {
			items = append(items, map[string]any{"at": e.At, "type": typ, "severity": e.Severity, "summary": e.Title, "nodeName": e.Node})
		}
	}
	if statusEv == nil {
		statusEv = []any{}
	}
	return map[string]any{"version": 1, "generatedAt": now.UnixMilli(), "window": map[string]any{"start": now.Add(-24 * time.Hour).Unix(), "end": now.Unix()},
		"thresholds": th, "totals": totals, "nodes": nodes,
		"events": map[string]any{"status": statusEv, "statusReadable": true, "statusTruncated": false,
			"alerts": map[string]any{"counts": counts, "items": items}, "alertsReadable": true, "alertsTruncated": len(evs) > 50}}, nil
}

func (s *Server) analyticsRoutes(a func(string, http.HandlerFunc)) {
	a("GET /api/analytics/snapshot", func(w http.ResponseWriter, r *http.Request) {
		out, err := s.analyticsSnapshot()
		if err != nil {
			fail(w, 503, "DB_READ_FAILED", err.Error())
			return
		}
		ok(w, out)
	})
}
