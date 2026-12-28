package server

import (
	"fmt"
	"slices"
	"time"

	"nodelux/internal/panel/store"
)

// 到期自动顺延：到期时节点在线就顺延一期；离线则进入宽限期，期间恢复在线马上顺延。
// 宽限期满仍离线：开了「离线视为未续费」记为失败，没开照样顺延。

// expireDay 原来的到期日：31 号遇到小月会停在月底，按记下的 renewDay 还原。
func expireDay(b map[string]any, base time.Time) int {
	day := base.Day()
	if d, ok := bnum(b, "renewDay"); ok && int(d) > day && base.AddDate(0, 0, 1).Day() == 1 {
		day = int(d)
	}
	return day
}

// keepRenewDay 手动改了到期时间以后，下次续到几号。was 是改之前的到期时间；day 是点「顺延」时带上的原来的到期日
// （31 日到期的顺延到 2 月 28 日，3 月还要回到 31 日），直接填日期的没有，就按新日子续。
func keepRenewDay(v *store.Server, was int64, day int) {
	b := v.Billing()
	if b == nil || v.ExpireTime == was {
		return
	}
	if t := time.Unix(expireSec(v), 0).In(tzCN); day > t.Day() && day <= 31 && t.AddDate(0, 0, 1).Day() == 1 {
		b["renewDay"] = day
	} else {
		delete(b, "renewDay")
	}
	v.SetData("billing", b)
}

// shiftMonths 把到期时间挪 n 个月（可以是负数），落在 day 号；当月没有这一天就取月底。
func shiftMonths(base time.Time, n, day int) time.Time {
	t := addMonths(base, n)
	if last := time.Date(t.Year(), t.Month()+1, 0, 0, 0, 0, 0, tzCN).Day(); day > t.Day() {
		t = t.AddDate(0, 0, min(day, last)-t.Day())
	}
	return t
}

// nextExpire 从 exp 起按账单周期顺延到 now 之后。day 是原来的到期日（31 号遇到小月后，下个大月还回到 31 号）。
func nextExpire(b map[string]any, exp int64, now time.Time) (next int64, day int, ok bool) {
	cycle, _ := b["cycle"].(string)
	if cycle == "" {
		cycle = "monthly"
	}
	base := time.Unix(exp, 0).In(tzCN)
	day = expireDay(b, base)
	if mo := cycleMonths[cycle]; mo > 0 {
		for i := 1; i <= 1200; i++ {
			if t := shiftMonths(base, mo*i, day); t.After(now) {
				return t.Unix(), day, true
			}
		}
		return 0, 0, false
	}
	days, _ := bnum(b, "periodDays")
	if cycle != "custom" || days < 1 {
		return 0, 0, false
	}
	step := int64(days) * 86400
	n := (now.Unix()-exp)/step + 1
	return exp + max(n, 1)*step, day, true
}

func (s *Server) autoRenew(servers []*store.Server, now time.Time) {
	live, settling := s.hub.Snapshot(), s.settling(now)
	for _, v := range servers {
		b := v.Billing()
		if b == nil || b["autoRenew"] != true || v.ExpireTime <= 0 { // 停用的只是不监控，照样续；看不到它在不在线，按离线走宽限期
			continue
		}
		exp := expireSec(v)
		if _, _, ok := nextExpire(b, exp, now); !ok { // 一次性付款没有下一期可顺延，宽限、失败的提醒也不用发
			continue
		}
		st, _ := b["status"].(string)
		if exp > now.Unix() {
			if st == "observing" || st == "failed" { // 手动改过到期时间，重新开始
				s.setRenewState(v.SID, "", 0, "", exp)
			}
			continue
		}
		if st == "failed" {
			continue
		}
		online := false
		if l, ok := live[v.SID]; ok {
			online = l.Online(now)
		}
		if !online && settling { // 可能只是还没连回来，先不下结论
			continue
		}
		grace, okG := bnum(b, "graceDays")
		if !okG {
			grace = 3
		}
		deadline := exp + int64(grace)*86400
		strict := b["offlineAsNoRenew"] == true
		switch {
		case online || now.Unix() >= deadline && !strict:
			s.renewOnce(v.SID, now)
		case now.Unix() < deadline:
			if st != "observing" {
				s.setRenewState(v.SID, "observing", deadline, "", exp)
			}
			s.graceNotice(v, exp, deadline, now)
		default:
			reason, why := "offline_at_expiry", "到期时节点离线"
			if st == "observing" {
				reason, why = "offline_in_grace", "宽限期内一直离线"
			}
			if v.Status == 0 {
				why = "节点已停用，看不到它在不在线"
			}
			s.setRenewState(v.SID, "failed", 0, reason, exp)
			s.renewalNotice("failed", v, "warning", v.Name+"：自动续期失败", why+"，到期时间没有顺延。续过费的话，请在编辑页改到期时间")
		}
	}
}

// recheckRenew 改了自动续期的几项设置：之前记下的「失败」「宽限中」不算了，按新设置重新判断。
func recheckRenew(was, b map[string]any) {
	if st, _ := b["status"].(string); st != "failed" && st != "observing" {
		return
	}
	same := was["autoRenew"] == true == (b["autoRenew"] == true) && was["offlineAsNoRenew"] == true == (b["offlineAsNoRenew"] == true)
	days := func(m map[string]any) float64 {
		if d, ok := bnum(m, "graceDays"); ok {
			return d
		}
		return 3
	}
	if same && days(was) == days(b) {
		return
	}
	for _, k := range []string{"status", "nextDecisionAt", "lastFailureReason"} {
		delete(b, k)
	}
}

func (s *Server) renewOnce(sid string, now time.Time) {
	v, err := s.store.Server(sid) // 重新读一次，避免盖掉刚保存的修改
	if err != nil || v.ExpireTime <= 0 || expireSec(v) > now.Unix() {
		return
	}
	b := v.Billing()
	next, day, ok := nextExpire(b, expireSec(v), now)
	if !ok {
		return
	}
	old := expireSec(v)
	v.ExpireTime = next
	b["status"], b["renewDay"], b["lastRenewedAt"] = "confirmed", day, now.Unix()
	delete(b, "nextDecisionAt")
	delete(b, "lastFailureReason")
	v.SetData("billing", b)
	if s.store.SaveServer(v) != nil {
		return
	}
	s.pluginNodeUpdated(sid)
	f := func(t int64) string { return time.Unix(t, 0).In(tzCN).Format("2006-01-02") }
	s.audit(nil, "server_auto_renewed", map[string]any{"sid": sid, "from": f(old), "to": f(next)})
	s.renewalNotice("success", v, "", v.Name+"：已自动顺延一期", "到期时间由 "+f(old)+" 改为 "+f(next))
}

func (s *Server) setRenewState(sid, status string, next int64, reason string, exp int64) {
	v, err := s.store.Server(sid)
	if err != nil || expireSec(v) != exp {
		return
	}
	b := v.Billing()
	if b == nil {
		return
	}
	b["status"], b["nextDecisionAt"], b["lastFailureReason"] = status, next, reason
	v.SetData("billing", b)
	_ = s.store.SaveServer(v)
}

func renewalEvents(r map[string]any) []string {
	if evs := strs(mm(r["condition_json"])["events"]); len(evs) > 0 {
		return evs
	}
	return []string{"reminder"}
}

// renewalTaken 续费规则按通知的种类分开算：这台服务器的这一类有没有更具体的规则负责，对方没勾这一类的不算。
func renewalTaken(rules []map[string]any, r map[string]any, v *store.Server, kind string) bool {
	return ownedByOther(rules, r, v, func(o map[string]any) bool { return slices.Contains(renewalEvents(o), kind) })
}

// renewalRules 对这台服务器负责、并勾选了 kind 的续费规则。
func (s *Server) renewalRules(kind string, v *store.Server) []map[string]any {
	rules := s.rulesCached()
	var out []map[string]any
	for _, r := range rules {
		if ruleEnabled(r) && (r["type"] == "server-renewal" || builtinKey(r) == "renewal") &&
			slices.Contains(renewalEvents(r), kind) && inScope(mm(r["scope_json"]), v) && !renewalTaken(rules, r, v, kind) {
			out = append(out, r)
		}
	}
	return out
}

func (s *Server) renewalNotice(kind string, v *store.Server, severity, title, body string) {
	for _, r := range s.renewalRules(kind, v) {
		s.emit(r, nEvent{TargetKey: "sid:" + v.SID, SID: v.SID, Phase: "notice", Severity: severity, Category: "billing", Node: v.Name,
			Title: title, Body: body, Slot: kind, Status: "续费提醒", Vars: map[string]string{"expire": time.Unix(expireSec(v), 0).In(tzCN).Format("2006-01-02"), "detail": body}, Type: "renewal" + map[string]string{"success": "Success", "failed": "Failed"}[kind]})
	}
}

// graceNotice 宽限期内每隔 graceIntervalHours 小时提醒一次。
func (s *Server) graceNotice(v *store.Server, exp, deadline int64, now time.Time) {
	rules := s.renewalRules("grace", v)
	if len(rules) == 0 {
		return
	}
	marks := map[string]int64{}
	_, _ = s.store.GetSetting("notify.grace_marks", &marks)
	changed := false
	state, then := "已到期且离线", "恢复在线会自动顺延一期"
	if v.Status == 0 {
		state, then = "已到期，节点停用中", "启用后恢复在线会自动顺延一期"
	}
	for _, r := range rules {
		k := fmt.Sprintf("%v|%s|%d", r["id"], v.SID, exp)
		every := int64(max(fnum(mm(r["condition_json"])["graceIntervalHours"], 24), 1) * 3600)
		if now.Unix()-marks[k] < every || !s.reachable(r) { // 没有能用的渠道时不记「提醒过」
			continue
		}
		marks[k], changed = now.Unix(), true
		s.emit(r, nEvent{TargetKey: "sid:" + v.SID, SID: v.SID, Phase: "notice", Severity: "warning", Category: "billing", Node: v.Name, Type: "renewalGrace", Slot: "grace", Status: "续费提醒",
			Vars:  map[string]string{"expire": time.Unix(deadline, 0).In(tzCN).Format("2006-01-02 15:04")},
			Title: v.Name + "：" + state + "，宽限期中", Body: then + "；宽限期到 " + time.Unix(deadline, 0).In(tzCN).Format("2006-01-02 15:04") + " 结束"})
	}
	if changed {
		for k, t := range marks {
			if now.Unix()-t > 60*86400 {
				delete(marks, k)
			}
		}
		_ = s.store.SetSetting("notify.grace_marks", marks)
	}
}
