package server

import (
	"strings"
	"testing"
	"time"

	"nodelux/internal/panel/hub"
	"nodelux/internal/panel/store"
)

// hookSwitch 规则默认只发到一个 Webhook，它可以随时开关，刚开始是关的。
func hookSwitch(t *testing.T, s *Server) (turn func(on bool), wait func(n int) []string) {
	url, wait := recorder(t, "ok")
	set(t, s, keyPolicy, map[string]any{"defaultChannels": []string{"webhook"}})
	turn = func(on bool) {
		set(t, s, keyWebhooks, []webhookConfig{{ID: "w", Name: "w", Enabled: on, URL: url, BodyTemplate: "{{title}}"}})
	}
	turn(false)
	return turn, wait
}

// 告警时一个能用的渠道都没有：配好以后还没恢复就补发一次；一直没发出去过的，恢复也不发。
func TestNoChannelThenReady(t *testing.T) {
	s := testServer(t)
	turn, wait := hookSwitch(t, s)
	r := offlineRule(t, s)
	t0 := time.Now()
	list := []*store.Server{{SID: "a", Name: "hk", Status: 1, AgentVersion: "0.3.6", LastOnline: t0.Unix()}}
	s.nt().started = t0.Add(-time.Hour)
	s.nt().watchNodes(list, t0.Unix())
	at := func(sec int, online bool) {
		now := t0.Add(time.Duration(sec) * time.Second)
		live := map[string]hub.Live{}
		if online {
			live["a"] = hub.Live{Connected: true, UpdatedAt: now.UnixMilli()}
		}
		s.evalOffline(r, list, live, now)
	}
	at(130, false)
	at(140, false)
	if a, b := eventCount(t, s, "triggered"), eventCount(t, s, "repeated"); a != 1 || b != 0 {
		t.Fatalf("没有渠道时只记一次：%d %d", a, b)
	}
	turn(true)
	at(150, false)
	if got := wait(1); !strings.Contains(got[0], "仍然离线") {
		t.Fatalf("渠道能用了还没恢复，应该补发：%q", got)
	}
	at(160, false)
	at(170, true)
	if got := wait(2); !strings.Contains(got[1], "恢复在线") {
		t.Fatalf("补发过的，恢复要通知：%q", got)
	}
	turn(false)
	at(400, false)
	turn(true)
	at(410, true)
	wait(2)
	if n := count(t, s, `SELECT COUNT(*) FROM notify_deliveries WHERE reason_code='NOT_NOTIFIED'`); n != 1 {
		t.Errorf("没通知过的告警恢复时记一条跳过：%d", n)
	}
}

// 没有能用的渠道期间，重复提醒和升级通知的次数都留着。
func TestNoChannelKeepsTurns(t *testing.T) {
	s := testServer(t)
	turn, _ := hookSwitch(t, s)
	r := newRule("CPU", "stats", "", map[string]any{"mode": "all"}, map[string]any{"metric": "cpu"}, map[string]any{"thresholds": []any{90.0}},
		map[string]any{"repeat": map[string]any{"enabled": true, "intervalSec": 60.0, "maxCount": 2.0}, "escalation": map[string]any{"enabled": true, "afterSec": 60.0}}, defActions(), true)
	t0 := time.Now()
	for _, c := range []struct {
		sec   int
		ready bool
		phase string
		esc   bool
	}{{0, false, "triggered", false}, {300, false, "", false}, {600, false, "", false}, {610, true, "repeated", true}, {620, true, "", false},
		{670, true, "repeated", false}, {730, true, "repeated", false}, {790, true, "", false}} {
		turn(c.ready)
		now := t0.Add(time.Duration(c.sec) * time.Second)
		phase, _ := s.step(r, "sid:a", true, 90, 95, false, now)
		if phase == "triggered" {
			s.emit(r, nEvent{TargetKey: "sid:a", SID: "a", Phase: phase, Category: "alert", Title: "CPU"})
		}
		if _, esc := s.escalateDue(r, "sid:a", now); phase != c.phase || esc != c.esc {
			t.Errorf("第 %d 秒：%q %v，应该是 %q %v", c.sec, phase, esc, c.phase, c.esc)
		}
	}
}

// 平时的渠道没配好，升级通知的渠道能用：到点照样升级，发到过的渠道恢复时也要通知。
func TestNoChannelEscalates(t *testing.T) {
	s := testServer(t)
	wait := hookTo(t, s)
	r := newRule("CPU", "stats", "", map[string]any{"mode": "all"}, map[string]any{"metric": "cpu"}, map[string]any{"thresholds": []any{90.0}},
		map[string]any{"escalation": map[string]any{"enabled": true, "afterSec": 60.0}},
		map[string]any{"channelMode": "only", "channels": []any{"email"}, "escalationLevels": []any{map[string]any{"channels": []any{"webhook"}}}}, true)
	t0 := time.Now()
	send := func(phase string, force []string) {
		s.emit(r, nEvent{TargetKey: "sid:a", SID: "a", Phase: phase, Category: "alert", Title: phase, ForceChannels: force})
	}
	phase, _ := s.step(r, "sid:a", true, 90, 95, false, t0)
	send(phase, nil)
	now := t0.Add(70 * time.Second)
	if phase, _ = s.step(r, "sid:a", true, 90, 95, false, now); phase != "" {
		t.Errorf("平时的渠道还不能用，不该补发：%q", phase)
	}
	chans, due := s.escalateDue(r, "sid:a", now)
	if !due {
		t.Fatal("升级的渠道能用，到点要升级")
	}
	send("escalated", chans)
	wait(1)
	phase, _ = s.step(r, "sid:a", false, 0, 10, true, now.Add(time.Minute))
	send(phase, nil)
	if got := wait(2); !strings.Contains(got[1], "recovered") {
		t.Errorf("升级时通知过的渠道，恢复也要通知：%q", got)
	}
}

// 没有能用的渠道时流量先不判断；渠道能用后按当时的用量提醒一次，预览也说清楚。
func TestTrafficWaitsForChannel(t *testing.T) {
	s := fullServer(t)
	turn, wait := hookSwitch(t, s)
	v := &store.Server{SID: "a", Name: "hk", Status: 1, TrafficReset: 1, TrafficLimit: 100 << 30}
	saveNode(t, s, v)
	now := time.Now()
	hour := now.Truncate(time.Hour).UnixMilli()
	if trafficStart(v, now).UnixMilli() > hour {
		t.Skip("正好跨月")
	}
	if _, err := s.store.DB.Exec(`INSERT INTO traffic_hourly(sid,ts,rx,tx) VALUES('a',?,?,0)`, hour, int64(85)<<30); err != nil {
		t.Fatal(err)
	}
	r := newRule("流量", "traffic-threshold", "", map[string]any{"mode": "all"}, map[string]any{"metric": "traffic.ratio"},
		map[string]any{"thresholds": []any{80.0}, "forecast": false}, map[string]any{}, defActions(), true)
	mustDo(t, s.saveRule(r))
	run := func() {
		list, err := s.store.Servers()
		mustDo(t, err)
		s.evalTraffic(s.rulesCached(), list, now)
	}
	preview := func(want string) {
		t.Helper()
		rows := s.previewRule(r, "", now)["明细"].([]previewRow)
		if len(rows) != 1 || !strings.Contains(rows[0].Outcome, want) {
			t.Errorf("预览应该写「%s」：%+v", want, rows)
		}
	}
	run()
	run()
	if n := count(t, s, `SELECT COUNT(*) FROM notify_events`); n != 0 {
		t.Fatalf("没有渠道时先不判断：%d", n)
	}
	preview("没有可用的通知渠道")
	turn(true)
	preview("已达到 80%，会提醒")
	run()
	run()
	if got := wait(1); !strings.Contains(got[0], "流量用量达到 80%") {
		t.Errorf("渠道能用后按当时的用量提醒：%q", got)
	}
	preview("本周期已提醒过")
}

// 没有能用的渠道时，续费提醒、宽限期提醒和状态汇总都不记「发过」，渠道能用后照常发。
func TestNoticeWaitsForChannel(t *testing.T) {
	s := testServer(t)
	turn, wait := hookSwitch(t, s)
	now := time.Now()
	v := &store.Server{SID: "a", Name: "hk", Status: 1, ExpireTime: now.Add(72 * time.Hour).Unix()}
	saveNode(t, s, v)
	all := map[string]any{"mode": "all"}
	renew := newRule("续费", "server-renewal", "", all, map[string]any{}, map[string]any{"events": []any{"reminder", "grace"}, "reminderDays": []any{7.0, 3.0, 1.0}}, map[string]any{}, defActions(), true)
	sum := newRule("汇总", "builtin", "", all, map[string]any{"builtin": "status-summary"},
		map[string]any{"params": map[string]any{"times": []any{now.In(cst).Format("15:04")}}}, map[string]any{}, defActions(), true)
	mustDo(t, s.saveRule(renew))
	mustDo(t, s.saveRule(sum))
	run := func() {
		s.runRenewal(renew, now)
		s.graceNotice(v, now.Unix()-60, now.Unix()+3600, now)
		s.runSummary(sum, now)
	}
	run()
	if n := count(t, s, `SELECT COUNT(*) FROM notify_events`); n != 0 {
		t.Fatalf("没有渠道时先不发也不记：%d", n)
	}
	turn(true)
	run()
	run()
	got := strings.Join(wait(3), "\n")
	for _, want := range []string{"将在 3 天后到期", "宽限期中", "状态汇总"} {
		if !strings.Contains(got, want) {
			t.Errorf("少了「%s」：%q", want, got)
		}
	}
	if rows := s.previewRule(renew, "", now)["明细"].([]previewRow); len(rows) != 1 || !strings.Contains(rows[0].Outcome, "今天已提醒过") {
		t.Errorf("预览要写今天已提醒过：%+v", rows)
	}
}

// 控制台用：一个地方都没发到的才算没发出去，只有部分渠道没配好的不算，测试的也不算。
func TestUnsentEvents(t *testing.T) {
	s := testServer(t)
	r := offlineRule(t, s)
	send := func(target string) {
		s.emit(r, nEvent{TargetKey: target, Phase: "notice", Category: "alert", Title: target})
	}
	send("sid:a")
	send("test")
	if n := s.unsentEvents(0); n != 1 {
		t.Errorf("没有渠道时应该算 1 条：%d", n)
	}
	wait := hookTo(t, s)
	send("sid:b")
	set(t, s, keyPolicy, map[string]any{"defaultChannels": []string{"webhook", "email"}})
	send("sid:c")
	wait(2)
	if n := s.unsentEvents(0); n != 1 {
		t.Errorf("有一个渠道发到了就不算：%d", n)
	}
	if n := s.unsentEvents(time.Now().Unix() + 60); n != 0 {
		t.Errorf("只数这段时间的：%d", n)
	}
}

// 测试「登录与安全」要和真的一样：只填了群就发不出去；别的规则照常发到群。
func TestSecurityRuleTest(t *testing.T) {
	s := testServer(t)
	url, wait := recorder(t, `{"ok":true}`)
	set(t, s, keyPolicy, map[string]any{"defaultChannels": []string{"telegram"}})
	set(t, s, keyTG, tgConfig{Enabled: true, Token: "t", ChatIDs: []string{"-100"}, BaseAPIURL: url})
	s.ensureBuiltinRules()
	try := func(key string) string {
		r := s.inboundRule(key)
		return s.testSkipped(s.emit(r, s.testEvent(r, "", "")))
	}
	if why := try("security"); !strings.Contains(why, "不发到群") {
		t.Errorf("只填了群时应该说没发出去：%q", why)
	}
	if why := try("node-status"); why != "" {
		t.Errorf("别的规则照常发到群：%q", why)
	}
	wait(1)
}

// 两步验证正在用的渠道发不了验证码了，保存渠道时要提醒。
func TestCodeChannelWarning(t *testing.T) {
	s := testServer(t)
	tg := func(on bool, ids ...string) { set(t, s, keyTG, tgConfig{Enabled: on, Token: "t", ChatIDs: ids}) }
	tg(false, "1")
	if w := s.codeChannelWarning("telegram"); w != "" {
		t.Errorf("没用它做两步验证，不用提醒：%q", w)
	}
	mustDo(t, s.saveAdminAuth(&AdminAuth{TGEnabled: true}))
	if s.codeChannelWarning("telegram") == "" {
		t.Error("关掉了要提醒")
	}
	if tg(true, "-100"); s.codeChannelWarning("telegram") == "" {
		t.Error("只剩群要提醒")
	}
	if tg(true, "1", "-100"); s.codeChannelWarning("telegram") != "" {
		t.Error("有私聊就能收到")
	}
	if s.codeChannelWarning("email") != "" {
		t.Error("没用邮件做两步验证")
	}
	mustDo(t, s.saveAdminAuth(&AdminAuth{MailEnabled: true}))
	if s.codeChannelWarning("email") == "" {
		t.Error("邮件没配好要提醒")
	}
}

// 批量改账单周期：选「自定义」必须有天数；以前就这样存着的不影响改别的。
func TestBulkCustomCycle(t *testing.T) {
	s := testServer(t)
	for _, c := range []struct {
		name string
		old  map[string]any
		p    map[string]any
		ok   bool
	}{
		{"没填天数", map[string]any{"cycle": "monthly"}, map[string]any{"cycle": "custom"}, false},
		{"天数是 0", map[string]any{"cycle": "custom", "periodDays": 45.0}, map[string]any{"periodDays": 0.0}, false},
		{"填了天数", map[string]any{"cycle": "monthly"}, map[string]any{"cycle": "custom", "periodDays": 45.0}, true},
		{"原来就有天数", map[string]any{"cycle": "monthly", "periodDays": 45.0}, map[string]any{"cycle": "custom"}, true},
		{"旧数据没有天数，只改价格", map[string]any{"cycle": "custom"}, map[string]any{"price": 5.0}, true},
	} {
		v := &store.Server{SID: "a"}
		v.SetData("billing", c.old)
		if msg := s.applyBulkPatch(v, c.p); (msg == "") != c.ok {
			t.Errorf("%s：%q", c.name, msg)
		}
	}
}

// 单台保存也一样：选「自定义」没填天数存不了；以前就这样存着的不影响改别的。
func TestEditCustomCycle(t *testing.T) {
	s := testServer(t)
	saveNode(t, s, &store.Server{SID: "a", Status: 1, TrafficReset: 1})
	if _, msg := editForm(t, s, "a", `{"data":{"billing":{"cycle":"custom","periodDays":null}}}`); msg != customDaysMsg {
		t.Errorf("没填天数要拦下：%q", msg)
	}
	v, msg := editForm(t, s, "a", `{"data":{"billing":{"cycle":"custom","periodDays":45}}}`)
	if days, _ := bnum(v.Billing(), "periodDays"); msg != "" || days != 45 {
		t.Errorf("填了天数能存：%q %v", msg, v.Billing())
	}
	v.SetData("billing", map[string]any{"cycle": "custom"})
	mustDo(t, s.store.SaveServer(v))
	if v, msg = editForm(t, s, "a", `{"name":"hk","data":{"billing":{"cycle":"custom","price":5}}}`); msg != "" || v.Name != "hk" {
		t.Errorf("旧数据没有天数，改别的照常能存：%q %s", msg, v.Name)
	}
}

// 旧的「系统提醒」规则里还没有「插件故障」这一项时按勾上算；取消勾选就不发。
func TestPluginStatusDefaultOn(t *testing.T) {
	s := testServer(t)
	r := newRule("系统提醒", "builtin", "", map[string]any{"mode": "all"}, map[string]any{"builtin": "system-notice"},
		map[string]any{"events": map[string]any{"storageCapacity": true}}, map[string]any{}, defActions(), true)
	mustDo(t, s.saveRule(r))
	s.pluginStatusAlert("p", "插件", "启动失败")
	if n := eventCount(t, s, "notice"); n != 1 {
		t.Fatalf("应该发一条：%d", n)
	}
	mm(mm(r["condition_json"])["events"])["pluginStatus"] = false
	mustDo(t, s.saveRule(r))
	s.pluginStatusAlert("p", "插件", "启动失败")
	if n := eventCount(t, s, "notice"); n != 1 {
		t.Errorf("取消勾选就不该发：%d", n)
	}
}

// 通知末尾的时间按北京时间写，并且写明；来源按设置显示。
func TestMessageText(t *testing.T) {
	m := outMsg{Title: "测试机 离线", Body: "已离线 2 分钟", At: time.Date(2026, 12, 23, 5, 29, 11, 0, time.UTC), Site: "Nodelux", SiteURL: "https://a.example"}
	base := "测试机 离线\n\n已离线 2 分钟\n\n时间：2026-12-23 13:29:11（北京时间）"
	for show, want := range map[string]string{"none": base, "name": base + "\n来源：Nodelux", "": base + "\n来源：Nodelux (https://a.example)"} {
		if got := m.text(show); got != want {
			t.Errorf("%q：%q", show, got)
		}
	}
}
