package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"time"

	"nodelux/internal/panel/metrics"
)

// ---------- 控制台「在线状态」时间轴 ----------

const flapPerDay, rebootStormPerHour = 5, 3 // 一天掉线 5 次算抖动，一小时重启 3 次算重启风暴

// clustered 任意 window 毫秒内是否有 n 次。
func clustered(at []int64, window int64, n int) bool {
	for i := n - 1; i < len(at); i++ {
		if at[i]-at[i-n+1] <= window {
			return true
		}
	}
	return false
}

// overlapSec 若干区间落在 [a, b)（毫秒）内的秒数。
func overlapSec(list []metrics.Span, a, b int64) (sec int64) {
	for _, x := range list {
		if n := min(x.To, b) - max(x.From, a); n > 0 {
			sec += n / 1000
		}
	}
	return
}

func (s *Server) apiDashboardTimeline(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	days := map[string]int64{"7d": 7, "30d": 30, "90d": 90}[q.Get("range")]
	if days == 0 {
		days = 30
	}
	now := time.Now().Unix()
	from, to := now-days*86400, now
	if v, err := strconv.ParseInt(q.Get("from"), 10, 64); err == nil && v > now-91*86400 && v < now {
		from = v
	}
	if v, err := strconv.ParseInt(q.Get("to"), 10, 64); err == nil && v > from {
		to = min(v, now)
	}
	daily := q.Get("resolution") != "event" && to-from > 7*86400
	res := "event"
	if daily {
		res = "day"
	}
	lack := unread()
	servers, err := s.store.Servers()
	if err != nil {
		fail(w, 503, "DB_READ_FAILED", dbDownText)
		return
	}
	live := s.hub.Snapshot()
	lanes := []map[string]any{}
	var total, abnormal, onN, offN, unkN, flapN, reN int
	var onS, offS int64
	fms, tms := from*1000, to*1000
	for _, v := range servers {
		if v.Status == 0 {
			continue
		}
		total++
		l := live[v.SID]
		online := (&l).Online(time.Now())
		if online {
			onN++
		} else {
			offN++
		}
		past := to < now-60 // 查的是过去的一段：结尾那一刻在不在线，看数据，不看现在
		off, unk, reboots := s.metrics.Spans(v.SID, fms, tms, v.CreatedAt, online && !past)
		if n := len(off); past && n > 0 {
			off[n-1].Open = false
		}
		down, blank := overlapSec(off, fms, tms), overlapSec(unk, fms, tms)
		up := max(0, to-from-down-blank)
		onS, offS, reN = onS+up, offS+down, reN+len(reboots)
		if !online && up+down == 0 { // 不在线，这段时间也一点数据没有：下面会跳过它，要在这里数
			unkN++
		}
		if len(off) == 0 && len(reboots) == 0 {
			if q.Get("from") == "" || blank == 0 { // 放大看某一段时，这段没有数据的节点也要返回，不然会被当成一直在线
				continue
			}
		} else {
			abnormal++
		}
		segs, blanks, res, starts := []map[string]any{}, []map[string]any{}, []map[string]any{}, []int64{}
		var since any
		for _, x := range off {
			segs = append(segs, map[string]any{"from": x.From / 1000, "to": x.To / 1000, "openEnd": x.Open})
			starts = append(starts, x.From)
			if x.Open {
				since = x.From / 1000
			}
		}
		for _, x := range unk {
			blanks = append(blanks, map[string]any{"from": x.From / 1000, "to": x.To / 1000})
		}
		for _, t := range reboots {
			res = append(res, map[string]any{"at": t / 1000})
		}
		flap := clustered(starts, 86400000, flapPerDay)
		if flap {
			flapN++
		}
		end := "online"
		if len(off) > 0 && off[len(off)-1].To >= tms {
			end = "offline"
		}
		var rate any
		if up+down > 0 {
			rate = float64(up) / float64(up+down)
		}
		lane := map[string]any{"sid": v.SID, "name": v.Name, "removed": false, "quality": "exact", "endState": end,
			"startOnline":     len(off) == 0 || off[0].From > fms,
			"offlineSegments": segs, "unknownSegments": blanks, "reboots": res, "events": []any{}, "incidents": []any{},
			"coverage": map[string]any{"onlineSeconds": up, "offlineSeconds": down, "unknownSeconds": blank, "effectiveSeconds": up + down, "rate": rate},
			"stats":    map[string]any{"currentOfflineSince": since, "flapping": flap, "rebootStorm": clustered(reboots, 3600000, rebootStormPerHour)}}
		if daily {
			ds := []map[string]any{}
			for d := (from+8*3600)/86400*86400 - 8*3600; d < to; d += 86400 { // 按北京时间切日
				a, b := max(d*1000, fms), min((d+86400)*1000, tms)
				o, u := overlapSec(off, a, b), overlapSec(unk, a, b)
				n := 0
				for _, t := range reboots {
					if t >= a && t < b {
						n++
					}
				}
				ds = append(ds, map[string]any{"t": d, "onlineSeconds": max(0, (b-a)/1000-o-u), "offlineSeconds": o, "unknownSeconds": u, "rebootCount": n})
			}
			lane["days"] = ds
		}
		lanes = append(lanes, lane)
	}
	if lacking(w, lack) { // 不能把没读到的说成没有数据
		return
	}
	var rate any
	if onS+offS > 0 {
		rate = float64(onS) / float64(onS+offS)
	}
	okMsg(w, "", map[string]any{"state": "ready", "quality": "exact", "resolution": res, "from": from, "to": to, "truncated": false,
		"degradation": map[string]any{"reasons": []any{}}, "lanes": lanes,
		"coverage": map[string]any{"onlineSeconds": onS, "offlineSeconds": offS, "unknownSeconds": 0, "effectiveSeconds": onS + offS, "rate": rate},
		"summary": map[string]any{"totalHosts": total, "abnormalHosts": abnormal, "currentOnlineHosts": onN, "currentOfflineHosts": offN,
			"currentUnknownHosts": unkN, "downtimeSeconds": offS, "rebootCount": reN, "flappingHosts": flapN}})
}

// ---------- 图表上的告警标记 ----------

type alertMark struct {
	rule, key, phase, severity, title string
	at                                int64
	data                              map[string]any
}

// nodeAlerts 某节点在 [from, to]（秒）内的告警事件，按时间先后。
func (s *Server) nodeAlerts(sid string, from, to int64) []alertMark {
	rows, err := s.store.DB.Query(`SELECT rule_id,target_key,phase,severity,title,payload,created_at FROM notify_events
		WHERE created_at>=? AND created_at<=? AND payload LIKE ? ORDER BY created_at LIMIT 2000`, from, to, `%"sid":"`+sid+`"%`)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []alertMark
	for rows.Next() {
		var a alertMark
		var p string
		if rows.Scan(&a.rule, &a.key, &a.phase, &a.severity, &a.title, &p, &a.at) != nil || json.Unmarshal([]byte(p), &a.data) != nil || a.data["sid"] != sid {
			continue
		}
		out = append(out, a)
	}
	return out
}

func (s *Server) chartAlerts(sid string, from, to int64) []map[string]any {
	out := []map[string]any{}
	open := map[string]map[string]any{}
	for _, a := range s.nodeAlerts(sid, from, to) {
		k := a.rule + "|" + a.key
		switch {
		case a.phase == "recovered":
			if m := open[k]; m != nil {
				m["until"] = a.at * 1000
				delete(open, k)
			}
		case a.phase == "triggered" && a.data["type"] == "stats-threshold":
			m := map[string]any{"at": a.at * 1000, "level": a.severity, "text": a.title, "metric": a.data["metric"], "value": a.data["value"],
				"threshold": a.data["threshold"], "unit": a.data["unit"], "until": nil}
			open[k] = m
			out = append(out, m)
		}
	}
	return out
}

// apiAlertEvents 网络质量弹框里的探测告警标记。
func (s *Server) apiAlertEvents(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	from, _ := strconv.ParseInt(q.Get("from"), 10, 64)
	to, _ := strconv.ParseInt(q.Get("to"), 10, 64)
	if from > 1e11 { // 毫秒
		from, to = from/1000, to/1000
	}
	if to == 0 {
		to = time.Now().Unix()
	}
	names := map[string]string{}
	for _, x := range s.rulesCached() {
		names[fmt.Sprint(x["id"])] = fmt.Sprint(x["name"])
	}
	out := []map[string]any{}
	for _, a := range s.nodeAlerts(q.Get("sid"), from, to) {
		ev := map[string]string{"triggered": "FIRING", "recovered": "RESOLVED"}[a.phase]
		if ev == "" || a.data["type"] != "monitor" {
			continue
		}
		n := names[a.rule]
		if n == "" {
			n = a.title
		}
		out = append(out, map[string]any{"created_at": a.at, "event_type": ev, "ruleName": n, "targetId": a.data["targetId"]})
	}
	okMsg(w, "获取事件列表成功", out)
}
