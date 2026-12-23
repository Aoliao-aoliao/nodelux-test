package server

import (
	"strings"
	"testing"
	"time"

	"nodelux/internal/panel/nq"
	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

// 延迟规则按监控目标、路由规则按目标主机、续费规则按通知种类，同一件事才接管。
func TestTakenOverSameThing(t *testing.T) {
	rule := func(typ, mode string, sig, cond map[string]any) map[string]any {
		return map[string]any{"type": typ, "enabled": true, "scope_json": map[string]any{"mode": mode, "sids": []any{"a"}}, "signal_json": sig, "condition_json": cond}
	}
	mon := func(mode string, tids ...any) map[string]any {
		return rule("monitor", mode, map[string]any{"targetIds": tids}, nil)
	}
	mtr := func(mode, host, plan string) map[string]any {
		return rule("mtr-route-change", mode, map[string]any{"targetHost": host, "scheduleId": plan}, nil)
	}
	fee := func(mode string, events ...any) map[string]any {
		return rule("server-renewal", mode, nil, map[string]any{"events": events})
	}
	a, b := &store.Server{SID: "a"}, &store.Server{SID: "b"}
	for _, c := range []struct {
		name string
		r, o map[string]any // o 更具体，只管服务器 a
		want bool
	}{
		{"目标不同", mon("all", "t1"), mon("sids", "t2"), false},
		{"目标相同", mon("all", "t1"), mon("sids", "t1", "t2"), true},
		{"只有一部分目标相同", mon("all", "t1", "t2"), mon("sids", "t2"), false},
		{"主机不同", mtr("all", "1.2.3.4", ""), mtr("sids", "5.6.7.8", ""), false},
		{"主机相同，空格和大小写不算", mtr("all", "Example.com", ""), mtr("sids", " example.COM ", ""), true},
		{"对方只盯一个计划", mtr("all", "1.2.3.4", ""), mtr("sids", "1.2.3.4", "s1"), false},
		{"盯的是同一个计划", mtr("all", "1.2.3.4", "s1"), mtr("sids", "1.2.3.4", "s1"), true},
		{"续费：只勾了自动续期失败", fee("all", "reminder"), fee("sids", "failed"), false},
		{"续费：同一类", fee("all", "reminder"), fee("sids", "reminder", "failed"), true},
		{"续费：只有一类相同", fee("all", "reminder", "failed"), fee("sids", "failed"), false},
	} {
		rules := []map[string]any{c.r, c.o}
		if got := takenOver(rules, c.r, a); got != c.want {
			t.Errorf("%s：%v，应该是 %v", c.name, got, c.want)
		}
		if takenOver(rules, c.o, a) || takenOver(rules, c.r, b) {
			t.Errorf("%s：更具体的那条、范围外的服务器都不该被接管", c.name)
		}
	}
	all, one := mon("all", "t1", "t2"), mon("sids", "t2")
	if rules := []map[string]any{all, one}; monitorTaken(rules, all, a, "t1") || !monitorTaken(rules, all, a, "t2") {
		t.Error("延迟规则要按目标分开算")
	}
	wide, plan := mtr("all", "1.2.3.4", ""), mtr("sids", "1.2.3.4", "s1")
	if rules := []map[string]any{wide, plan}; !routeTaken(rules, wide, a, "1.2.3.4", "s1") || routeTaken(rules, wide, a, "1.2.3.4", "s2") {
		t.Error("只盯一个计划的规则，只接管自己那个计划")
	}
}

// 两条延迟规则范围重叠、目标不同：每分钟清理状态之后，「持续多久」还能攒满；目标相同的只由更具体的那条通知。
func TestMonitorTakeover(t *testing.T) {
	s := fullServer(t)
	saveNode(t, s, &store.Server{SID: "a", Status: 1})
	x, y := &nq.Target{Name: "x", TestType: "tcping", Host: "1.1.1.1", Port: 80, Mode: "all"}, &nq.Target{Name: "y", TestType: "tcping", Host: "2.2.2.2", Port: 80, Mode: "all"}
	mustDo(t, s.nq.SaveTarget(x, nil))
	mustDo(t, s.nq.SaveTarget(y, nil))
	rule := func(name string, scope map[string]any, tids ...any) map[string]any {
		r := newRule(name, "monitor", "", scope, map[string]any{"targetIds": tids}, map[string]any{"thresholds": []any{200.0}}, map[string]any{"sustainSec": 300.0}, defActions(), true)
		mustDo(t, s.saveRule(r))
		return r
	}
	all := rule("全部", map[string]any{"mode": "all"}, x.ID, y.ID)
	one := rule("指定", map[string]any{"mode": "sids", "sids": []any{"a"}}, y.ID)
	now := time.Now().Truncate(time.Minute)
	for i := range 8 {
		at, ms := now.Add(time.Duration(i)*time.Minute), 500.0
		s.nq.Ingest("a", protocol.ProbeReport{Round: at.Unix(), Results: []protocol.ProbeResult{
			{ID: x.ID, At: at.Unix(), Sent: 4, Recv: 4, Avg: &ms}, {ID: y.ID, At: at.Unix(), Sent: 4, Recv: 4, Avg: &ms}}}, false)
		s.evaluate(at)
		list, err := s.store.Servers()
		mustDo(t, err)
		s.pruneAlertState(s.rulesCached(), list)
	}
	fired := func(r map[string]any, tid string) int {
		return count(t, s, `SELECT COUNT(*) FROM notify_events WHERE rule_id=? AND target_key=? AND phase='triggered'`, r["id"], "monitor:"+tid+":a")
	}
	if n := fired(all, x.ID); n != 1 {
		t.Errorf("别的规则没盯这个目标，满 5 分钟要告警一次：%d", n)
	}
	if a, b := fired(all, y.ID), fired(one, y.ID); a != 0 || b != 1 {
		t.Errorf("同一个目标只由更具体的规则通知：%d %d", a, b)
	}
}

// 路由规则：同一个主机只由更具体的规则通知，别的主机互不影响；预览和真正发送一致。
func TestRouteTakeover(t *testing.T) {
	s := testServer(t)
	saveNode(t, s, &store.Server{SID: "a", Status: 1})
	s.saveMTRSchedules("a", []*mtrSchedule{{ID: "1", TargetHost: "1.2.3.4", Enabled: true}})
	rule := func(name, mode, host string) map[string]any {
		r := newRule(name, "mtr-route-change", "", map[string]any{"mode": mode, "sids": []any{"a"}}, map[string]any{"targetHost": host}, map[string]any{}, map[string]any{}, defActions(), true)
		mustDo(t, s.saveRule(r))
		return r
	}
	x, y := []map[string]any{{"asn": "AS1"}, {"asn": "AS2"}}, []map[string]any{{"asn": "AS1"}, {"asn": "AS3"}}
	change := func(to []map[string]any) { // 连续两次测到新路由才算变化
		for range 2 {
			s.routeChecked("a", "sch:1", mtrTaskParams{Host: "1.2.3.4", ScheduleID: "1"}, to, nil, 0)
		}
	}
	sent := func(r map[string]any) int {
		return count(t, s, `SELECT COUNT(*) FROM notify_events WHERE rule_id=?`, r["id"])
	}
	preview := func(r map[string]any) string {
		return s.previewRule(r, "", time.Now())["明细"].([]previewRow)[0].Outcome
	}
	all := rule("全部", "all", "1.2.3.4")
	rule("别的主机", "sids", "5.6.7.8")
	change(x)
	change(y)
	if n := sent(all); n != 1 || strings.Contains(preview(all), takenText) {
		t.Errorf("别的主机的规则不该接管：%d %s", n, preview(all))
	}
	one := rule("指定", "sids", "1.2.3.4")
	change(x)
	if a, b := sent(all), sent(one); a != 1 || b != 1 || preview(all) != takenText {
		t.Errorf("同一个主机只由更具体的规则通知：%d %d %s", a, b, preview(all))
	}
}

// 续费按种类接管：单独一条只勾「自动续期失败」，到期前提醒仍由内置规则发。
func TestRenewalTakeover(t *testing.T) {
	s := testServer(t)
	wait := hookTo(t, s)
	now := time.Now()
	v := &store.Server{SID: "a", Name: "hk", Status: 1, ExpireTime: now.Add(72 * time.Hour).Unix()}
	saveNode(t, s, v)
	rule := func(src string, events ...any) map[string]any {
		r := newRule("续费", "server-renewal", src, map[string]any{"mode": "all"}, map[string]any{}, map[string]any{"events": events, "reminderDays": []any{3.0}}, map[string]any{}, defActions(), true)
		mustDo(t, s.saveRule(r))
		return r
	}
	builtin, failed := rule("renewal:builtin", "reminder", "failed"), rule("", "failed")
	if list := s.renewalRules("failed", v); len(list) != 1 || list[0]["id"] != failed["id"] {
		t.Errorf("自动续期失败只由单独那条通知：%v", list)
	}
	s.runRenewal(builtin, now)
	if got := wait(1); !strings.Contains(got[0], "3 天后到期") {
		t.Errorf("到期前提醒仍由内置规则发：%q", got)
	}
	own := rule("", "reminder")
	v2 := &store.Server{SID: "b", Name: "jp", Status: 1, ExpireTime: v.ExpireTime}
	saveNode(t, s, v2)
	s.runRenewal(builtin, now)
	wait(1)
	s.runRenewal(own, now)
	wait(3)
}
