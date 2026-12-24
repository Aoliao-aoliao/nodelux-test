package server

import (
	"cmp"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"
)

type evRow struct {
	ID, RuleID, TargetKey, Phase, Severity, Category, Title, Body, Node, Mount, Payload string
	At                                                                                  int64
}

type dlRow struct {
	ID, EventID, Channel, RecipientKey, RecipientDisplay, Status, ReasonCode, ReasonText string
	Latency                                                                              *int64
	Attempts                                                                             int
	At, Updated                                                                          int64
}

func (d dlRow) view() map[string]any {
	return map[string]any{"id": d.ID, "event_id": d.EventID, "channel": d.Channel, "recipient_key": d.RecipientKey, "recipient_display": d.RecipientDisplay,
		"status": d.Status, "reason_code": nilIfEmpty(d.ReasonCode), "reason_text": nilIfEmpty(d.ReasonText), "latency_ms": d.Latency,
		"attempt_count": d.Attempts, "created_at": d.At, "updated_at": d.Updated}
}

func (s *Server) eventsSince(since int64) []evRow {
	rows, err := s.store.DB.Query(`SELECT id,rule_id,target_key,phase,severity,category,title,body,node,mount,payload,created_at FROM notify_events WHERE created_at>=? ORDER BY created_at DESC, id DESC LIMIT 20000`, since)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []evRow
	for rows.Next() {
		var e evRow
		if rows.Scan(&e.ID, &e.RuleID, &e.TargetKey, &e.Phase, &e.Severity, &e.Category, &e.Title, &e.Body, &e.Node, &e.Mount, &e.Payload, &e.At) == nil {
			out = append(out, e)
		}
	}
	slices.Reverse(out) // 太多时留最新的，返回时仍按从旧到新
	return out
}

func (s *Server) deliveriesWhere(where string, args ...any) []dlRow {
	rows, err := s.store.DB.Query(`SELECT id,event_id,channel,recipient_key,recipient_display,status,reason_code,reason_text,latency_ms,attempt_count,created_at,updated_at
		FROM notify_deliveries WHERE `+where, args...)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []dlRow
	for rows.Next() {
		var d dlRow
		if rows.Scan(&d.ID, &d.EventID, &d.Channel, &d.RecipientKey, &d.RecipientDisplay, &d.Status, &d.ReasonCode, &d.ReasonText, &d.Latency, &d.Attempts, &d.At, &d.Updated) == nil {
			out = append(out, d)
		}
	}
	return out
}

// deliveryFilter 投递记录按 since（秒，不传就用默认值）和 status 筛选。
func deliveryFilter(q url.Values, since int64) (where string, args []any) {
	if n, err := strconv.ParseInt(q.Get("since"), 10, 64); err == nil && n > 0 {
		since = n
	}
	where, args = `created_at>=?`, []any{since}
	if st := q.Get("status"); st != "" {
		where, args = where+` AND status=?`, append(args, st)
	}
	return
}

// unsentEvents 这段时间里因为没有能用的渠道、一个地方都没发到的通知有几条；测试的不算。
func (s *Server) unsentEvents(since int64) (n int) {
	err := s.store.DB.QueryRow(`SELECT COUNT(*) FROM (SELECT d.event_id FROM notify_deliveries d JOIN notify_events e ON e.id=d.event_id
		WHERE d.created_at>=? AND e.target_key<>'test' GROUP BY d.event_id
		HAVING SUM(CASE WHEN d.status='skipped' AND d.reason_code IN ('NOTIFICATION_UNAVAILABLE','EMAIL_NOT_CONFIGURED','WEBHOOK_NOT_CONFIGURED','GROUP_SKIPPED') THEN 0 ELSE 1 END)=0) AS u`, since).Scan(&n)
	if err != nil {
		s.log.Warn("统计没发出去的通知失败", "err", err, "source", "notification")
	}
	return
}

func incRange(r string) (string, int64) {
	switch r {
	case "24h":
		return r, 86400
	case "30d":
		return r, 30 * 86400
	}
	return "7d", 7 * 86400
}

func (s *Server) notifyRecordRoutes(a func(string, http.HandlerFunc)) {
	a("GET /api/admin/v1/notifications/incidents", func(w http.ResponseWriter, r *http.Request) {
		lack := unread()
		rng, sec := incRange(r.URL.Query().Get("range"))
		since := time.Now().Unix() - sec
		evs := s.eventsSince(since)
		dls := s.deliveriesWhere(`created_at>=?`, since)
		byEv := map[string][]dlRow{}
		for _, d := range dls {
			byEv[d.EventID] = append(byEv[d.EventID], d)
		}
		names := map[string]string{}
		for _, ru := range s.loadRules() {
			names[fmt.Sprint(ru["id"])] = fmt.Sprint(ru["name"])
		}
		// 同一规则、同一对象的"触发→…→恢复"合并成一次告警
		open := map[string]map[string]any{}
		var incidents []map[string]any
		addDeliveries := func(inc map[string]any, evID string) {
			chs := inc["channels"].([]map[string]any)
			for _, d := range byEv[evID] {
				found := false
				for _, c := range chs {
					if c["channel"] == d.Channel {
						if d.Status == "failed" || c["status"] == "success" && d.Status != "success" {
							c["status"] = d.Status
						}
						found = true
					}
				}
				if !found {
					chs = append(chs, map[string]any{"channel": d.Channel, "status": d.Status})
				}
				if d.Status == "failed" {
					inc["failedCount"] = inc["failedCount"].(int) + 1
				}
				rc := inc["recipients"].([]string)
				if d.RecipientDisplay != "" && !contains(rc, d.RecipientDisplay) {
					inc["recipients"] = append(rc, d.RecipientDisplay)
				}
			}
			inc["channels"] = chs
		}
		for _, e := range evs {
			key := e.RuleID + "|" + e.TargetKey
			step := map[string]any{"eventId": e.ID, "phase": e.Phase, "at": e.At}
			if inc := open[key]; inc != nil && e.Phase != "notice" && e.Phase != "triggered" {
				inc["steps"] = append(inc["steps"].([]map[string]any), step)
				if e.Phase == "recovered" {
					inc["state"], inc["endedAt"] = "resolved", e.At
					delete(open, key)
				}
				if e.Severity == "critical" {
					inc["severity"] = "critical"
				}
				addDeliveries(inc, e.ID)
				continue
			}
			state := "notice"
			switch e.Phase {
			case "triggered", "escalated", "repeated":
				state = "firing"
			case "recovered":
				state = "resolved"
			}
			var pl map[string]any
			_ = json.Unmarshal([]byte(e.Payload), &pl)
			_, known := names[e.RuleID]
			inc := map[string]any{"id": e.ID, "ruleId": nilIfEmpty(e.RuleID), "ruleName": nilIfEmpty(names[e.RuleID]), "ruleDeleted": e.RuleID != "" && !known, "sid": pl["sid"], "title": e.Title, "node": nilIfEmpty(e.Node),
				"mount": nilIfEmpty(e.Mount), "category": e.Category, "severity": nilIfEmpty(e.Severity), "state": state, "startedAt": e.At, "endedAt": nil,
				"steps": []map[string]any{step}, "channels": []map[string]any{}, "failedCount": 0, "recipients": []string{}, "observation": nil,
				"startBeforeWindow": e.Phase == "recovered", "historicalOnly": false}
			if e.Phase == "recovered" {
				inc["endedAt"] = e.At
			}
			addDeliveries(inc, e.ID)
			incidents = append(incidents, inc)
			if state == "firing" {
				if old := open[key]; old != nil { // 上一段没收到恢复就重新触发：视为已结束
					old["state"] = "ended"
				}
				open[key] = inc
			}
		}
		// 当前已不在告警状态的（例如规则停用、对象已删除）标记为已结束
		_, now := s.firingCounts()
		inbound := s.inboundOpen()
		for key, inc := range open {
			if _, target, _ := strings.Cut(key, "|"); !now[key] && !inbound[target] {
				inc["state"] = "ended"
			}
		}
		sort.Slice(incidents, func(i, j int) bool { return incidents[i]["startedAt"].(int64) > incidents[j]["startedAt"].(int64) })
		alerts, firing, failed := 0, 0, 0
		for _, inc := range incidents {
			if inc["state"] != "notice" {
				alerts++
			}
			if inc["state"] == "firing" {
				firing++
			}
		}
		chStat := map[string]map[string]any{}
		why := map[string]map[string]int{} // 每个渠道没送达的原因各有几次
		for _, d := range dls {
			c := chStat[d.Channel]
			if c == nil {
				c = map[string]any{"channel": d.Channel, "success": 0, "failed": 0, "skipped": 0, "pending": 0}
				chStat[d.Channel] = c
			}
			switch d.Status {
			case "success", "failed", "skipped":
				c[d.Status] = c[d.Status].(int) + 1
			default:
				c["pending"] = c["pending"].(int) + 1
			}
			if d.Status == "failed" {
				failed++
			}
			if reason := cmp.Or(d.ReasonText, d.ReasonCode); reason != "" && (d.Status == "failed" || d.Status == "skipped") {
				if why[d.Channel] == nil {
					why[d.Channel] = map[string]int{}
				}
				if d.Status == "failed" { // 有失败时优先显示失败原因
					why[d.Channel][reason] += 1000
				}
				why[d.Channel][reason]++
			}
		}
		chs := []any{}
		for _, k := range notifyChannels {
			if c := chStat[k]; c != nil {
				best := 0
				for reason, n := range why[k] {
					if n > best || n == best && reason < fmt.Sprint(c["topReason"]) {
						best, c["topReason"] = n, reason
					}
				}
				chs = append(chs, c)
			}
		}
		truncated := len(incidents) > 2000
		if truncated {
			incidents = incidents[:2000]
		}
		if lacking(w, lack) { // 不能显示成「没有通知」
			return
		}
		ok(w, map[string]any{"range": rng, "truncated": truncated, "summary": map[string]any{"alerts": alerts, "firing": firing, "failedDeliveries": failed},
			"channels": chs, "incidents": nonNilMaps(incidents)})
	})
	a("GET /api/admin/v1/notifications/events/{id}", func(w http.ResponseWriter, r *http.Request) {
		var e evRow
		err := s.store.DB.QueryRow(`SELECT id,rule_id,target_key,phase,severity,category,title,body,node,mount,payload,created_at FROM notify_events WHERE id=?`, r.PathValue("id")).
			Scan(&e.ID, &e.RuleID, &e.TargetKey, &e.Phase, &e.Severity, &e.Category, &e.Title, &e.Body, &e.Node, &e.Mount, &e.Payload, &e.At)
		if err != nil {
			goneOrUnread(w, !errors.Is(err, sql.ErrNoRows), "通知不存在或已清理")
			return
		}
		var pl map[string]any
		_ = json.Unmarshal([]byte(e.Payload), &pl)
		dl := []any{}
		for _, d := range s.deliveriesWhere(`event_id=? ORDER BY created_at`, e.ID) {
			dl = append(dl, d.view())
		}
		ok(w, map[string]any{"event": map[string]any{"id": e.ID, "rule_id": nilIfEmpty(e.RuleID), "target_key": e.TargetKey, "phase": e.Phase, "severity": e.Severity,
			"category": e.Category, "title": e.Title, "summary": e.Title, "body": e.Body, "node": e.Node, "payload_json": pl, "created_at": e.At},
			"deliveries": dl, "attempts": []any{}})
	})
	a("GET /api/admin/v1/notifications/deliveries", func(w http.ResponseWriter, r *http.Request) {
		lack, evs := unread(), map[string]evRow{}
		for _, e := range s.eventsSince(time.Now().Unix() - 30*86400) {
			evs[e.ID] = e
		}
		out := []any{}
		q := r.URL.Query()
		where, args := deliveryFilter(q, 0)
		limit, _ := strconv.Atoi(q.Get("limit"))
		offset, _ := strconv.Atoi(q.Get("offset"))
		if limit < 1 || limit > 200 {
			limit = 200
		}
		for _, d := range s.deliveriesWhere(where+` ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`, append(args, limit, max(offset, 0))...) {
			v := d.view()
			if e, okE := evs[d.EventID]; okE {
				v["event_source"], v["event_title"], v["event_summary"], v["event_created_at"] = "alert-rule", e.Title, e.Body, e.At
				v["related_rule_id"], v["related_alert_event_id"], v["related_target_key"] = nilIfEmpty(e.RuleID), e.ID, e.TargetKey
			}
			out = append(out, v)
		}
		if lacking(w, lack) {
			return
		}
		okMsg(w, "获取投递记录成功", out)
	})
	a("GET /api/admin/v1/notifications/stats", func(w http.ResponseWriter, r *http.Request) {
		where, args := deliveryFilter(r.URL.Query(), time.Now().Unix()-30*86400)
		lack := unread()
		dls := s.deliveriesWhere(where, args...)
		byStatus, byCh, reasons, daily := map[string]int{}, map[[2]string]int{}, map[[3]string]int{}, map[[3]string]int{}
		for _, d := range dls {
			byStatus[d.Status]++
			byCh[[2]string{d.Channel, d.Status}]++
			if d.ReasonCode != "" {
				reasons[[3]string{d.Status, d.ReasonCode, d.ReasonText}]++
			}
			daily[[3]string{time.Unix(d.At, 0).In(cst).Format("2006-01-02"), d.Channel, d.Status}]++
		}
		a1, a2, a3, a4 := []any{}, []any{}, []any{}, []any{}
		for k, v := range byStatus {
			a1 = append(a1, map[string]any{"status": k, "count": v})
		}
		for k, v := range byCh {
			a2 = append(a2, map[string]any{"channel": k[0], "status": k[1], "count": v})
		}
		for k, v := range reasons {
			a3 = append(a3, map[string]any{"status": k[0], "reason_code": k[1], "reason_text": k[2], "count": v})
		}
		for k, v := range daily {
			a4 = append(a4, map[string]any{"day": k[0], "channel": k[1], "status": k[2], "count": v})
		}
		sort.Slice(a4, func(i, j int) bool {
			return a4[i].(map[string]any)["day"].(string) < a4[j].(map[string]any)["day"].(string)
		})
		unsent, ready := s.unsentEvents(args[0].(int64)), s.anyReady(notifyChannels)
		if lacking(w, lack) {
			return
		}
		okMsg(w, "获取投递统计成功", map[string]any{"totalsByStatus": a1, "totalsByChannelStatus": a2, "topReasons": a3, "dailyByChannelStatus": a4,
			"unsentEvents": unsent, "channelReady": ready})
	})
}

func nonNilMaps(a []map[string]any) []map[string]any {
	if a == nil {
		return []map[string]any{}
	}
	return a
}

var _ = strings.TrimSpace
