package server

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"nodelux/internal/panel/hub"
	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

// recorder 假的接收端，记下收到的内容；wait(n) 等到收满 n 条。
func recorder(t *testing.T, reply string) (url string, wait func(n int) []string) {
	var mu sync.Mutex
	var got []string
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		mu.Lock()
		got = append(got, string(b))
		mu.Unlock()
		_, _ = io.WriteString(w, reply)
	}))
	t.Cleanup(ts.Close)
	return ts.URL, func(n int) []string {
		t.Helper()
		for range 100 {
			mu.Lock()
			have := len(got)
			mu.Unlock()
			if have >= n {
				break
			}
			time.Sleep(50 * time.Millisecond)
		}
		time.Sleep(150 * time.Millisecond) // 多出来的也要看得见
		mu.Lock()
		defer mu.Unlock()
		if len(got) != n {
			t.Fatalf("应该收到 %d 条，实际 %d 条：%q", n, len(got), got)
		}
		return append([]string{}, got...)
	}
}

func set(t *testing.T, s *Server, k string, v any) {
	t.Helper()
	if err := s.store.SetSetting(k, v); err != nil {
		t.Fatal(err)
	}
}

func hookTo(t *testing.T, s *Server) func(int) []string {
	url, wait := recorder(t, "ok")
	set(t, s, keyWebhooks, []webhookConfig{{ID: "w", Name: "w", Enabled: true, URL: url, BodyTemplate: "{{title}}"}})
	set(t, s, keyPolicy, map[string]any{"defaultChannels": []string{"webhook"}})
	return wait
}

func offlineRule(t *testing.T, s *Server) map[string]any {
	r := newRule("掉线", "builtin", "", map[string]any{"mode": "all"}, map[string]any{"builtin": "node-status"}, map[string]any{}, map[string]any{}, defActions(), true)
	if err := s.saveRule(r); err != nil {
		t.Fatal(err)
	}
	return r
}

// 静默期间掉线：期间不发，静默结束还没恢复就补发；一直没通知过的，恢复也不发。
func TestMuteThenStillDown(t *testing.T) {
	s := testServer(t)
	wait := hookTo(t, s)
	r := offlineRule(t, s)
	t0 := time.Now()
	list := []*store.Server{{SID: "a", Name: "hk", Status: 1, AgentVersion: "0.3.6", LastOnline: t0.Unix()}}
	s.nt().started = t0.Add(-time.Hour)
	s.nt().watchNodes(list, t0.Unix())
	mute := func(on bool) { set(t, s, keyNodeMute, map[string]any{"a": map[string]any{"muteForever": on}}) }
	at := func(sec int, online bool) {
		now := t0.Add(time.Duration(sec) * time.Second)
		live := map[string]hub.Live{}
		if online {
			live["a"] = hub.Live{Connected: true, UpdatedAt: now.UnixMilli()}
		}
		s.evalOffline(r, list, live, now)
	}
	mute(true)
	at(60, false) // 刚开始盯，还没到 2 分钟：不能拿面板运行了多久当离线时长
	if n := eventCount(t, s, "triggered"); n != 0 {
		t.Fatalf("才 60 秒，不该算离线：%d", n)
	}
	at(130, false)
	at(140, false)
	if n := count(t, s, `SELECT COUNT(*) FROM notify_deliveries WHERE reason_code='MUTED'`); n != 1 {
		t.Fatalf("静默期间记一条跳过：%d", n)
	}
	mute(false)
	at(150, false)
	if got := wait(1); !strings.Contains(got[0], "仍然离线") {
		t.Fatalf("静默结束还没恢复，应该补发：%q", got)
	}
	at(160, false)
	at(170, true)
	if got := wait(2); !strings.Contains(got[1], "恢复在线") {
		t.Fatalf("补发过的，恢复要通知：%q", got)
	}
	mute(true)
	at(400, false)
	mute(false)
	at(410, true)
	wait(2)
	if n := count(t, s, `SELECT COUNT(*) FROM notify_deliveries WHERE reason_code='NOT_NOTIFIED'`); n != 1 {
		t.Errorf("没通知过的告警恢复时记一条跳过：%d", n)
	}
}

// 免打扰：掉线照常发，其它的先存着，结束后按时间合并成一条。
func TestDNDDigest(t *testing.T) {
	s := testServer(t)
	url, wait := recorder(t, `{"ok":true}`)
	set(t, s, keyTG, tgConfig{Enabled: true, Token: "t", ChatIDs: []string{"1"}, BaseAPIURL: url})
	now := time.Now()
	dnd := func(on bool) {
		set(t, s, keyPolicy, map[string]any{"defaultChannels": []string{"telegram"}, "doNotDisturb": map[string]any{"enabled": on,
			"start": now.Add(-time.Hour).In(cst).Format("15:04"), "end": now.Add(time.Hour).In(cst).Format("15:04"), "days": []int{}}})
	}
	dnd(true)
	r := offlineRule(t, s)
	s.emit(r, nEvent{TargetKey: "sid:a", Phase: "triggered", Category: "alert", Title: "第一条", Body: "甲"})
	s.emit(r, nEvent{TargetKey: "sid:b", Phase: "notice", Category: "billing", Title: "第二条", Body: "乙"})
	s.emit(r, nEvent{TargetKey: "sid:c", Phase: "triggered", Category: "availability", Title: "掉线了"})
	if got := wait(1); !strings.Contains(got[0], "掉线了") {
		t.Fatalf("免打扰期间掉线要照常发：%q", got)
	}
	s.flushHeld(now)
	wait(1)
	dnd(false)
	s.flushHeld(now)
	var m struct {
		Text string `json:"text"`
	}
	_ = json.Unmarshal([]byte(wait(2)[1]), &m)
	a, b := strings.Index(m.Text, "第一条"), strings.Index(m.Text, "第二条")
	if !strings.Contains(m.Text, "2 条通知") || a < 0 || b < a {
		t.Errorf("应该合并成一条、按时间排好：%q", m.Text)
	}
	if n := count(t, s, `SELECT COUNT(*) FROM notify_deliveries WHERE status='success'`); n != 3 {
		t.Errorf("合并的每一条都要记成已送达：%d", n)
	}
}

func TestRecoverHold(t *testing.T) {
	n := testServer(t).nt()
	n.state["r|sid:a"] = &alertState{Firing: true}
	for _, c := range []struct {
		below bool
		at    int64
		want  bool
	}{{true, 100, false}, {true, 390, false}, {false, 395, false}, {true, 400, false}, {true, 699, false}, {true, 700, true}} {
		if got := n.holdRecover("r|sid:a", c.below, 300, c.at); got != c.want {
			t.Errorf("第 %d 秒：%v，应该是 %v", c.at, got, c.want)
		}
	}
	for _, c := range []struct {
		m          string
		line, want float64
	}{{"cpu", 90, 80}, {"disk", 10, 5}, {"connections_total", 1000, 900}} {
		if got := recoverLine(c.m, c.line); got != c.want {
			t.Errorf("%s 告警线 %v：恢复线 %v，应该是 %v", c.m, c.line, got, c.want)
		}
	}
}

// 每天固定时间的心跳：一天里多报几次，截止只往后推一次。
func TestHeartbeatDue(t *testing.T) {
	s := testServer(t)
	e := &inboundEP{ID: "e", Name: "备份", Kind: "heartbeat", Source: "heartbeat", TokenHash: "h", GraceSec: 900, Enabled: true, HBStatus: "pending",
		Schedule: inboundSchedule{Type: "daily", Time: "03:00"}}
	e.DueAt = nextDue(e.Schedule, cn("2026-05-10 14:00")).UnixMilli()
	if err := s.inboundSave(e); err != nil {
		t.Fatal(err)
	}
	for _, c := range [][2]string{
		{"2026-05-10 14:00", "05-12 03:00"}, {"2026-05-10 14:01", "05-12 03:00"}, {"2026-05-10 20:00", "05-12 03:00"}, // 连着测试几次
		{"2026-05-11 02:50", "05-12 03:00"}, {"2026-05-12 03:05", "05-13 03:00"}, {"2026-05-13 05:00", "05-14 03:00"}, // 按时、宽限内迟到、超时后才报
	} {
		s.inboundHeartbeat(e, cn(c[0]))
		x, err := s.inboundGet("e")
		if err != nil {
			t.Fatal(err)
		}
		if got := time.UnixMilli(x.DueAt).In(cst).Format("01-02 15:04"); got != c[1] {
			t.Errorf("%s 上报后截止 %s，应该是 %s", c[0], got, c[1])
		}
	}
}

// 渠道没配好时收到的告警没发出去，配好之后同一个故障要能再发。
func TestInboundRetry(t *testing.T) {
	s := testServer(t)
	s.ensureBuiltinRules()
	e := &inboundEP{ID: "e", Name: "宝塔", Kind: "webhook", Source: "json", TokenHash: "h", Enabled: true}
	if err := s.inboundSave(e); err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest("POST", "/x", nil)
	req.Header.Set("Content-Type", "application/json")
	send := func(body, want string) {
		t.Helper()
		if _, st, _ := s.inboundWebhook(e, req, []byte(body), time.Now()); st != want {
			t.Errorf("%s → %s，应该是 %s", body, st, want)
		}
	}
	fire := `{"title":"备份失败","content":1234567,"key":"k"}`
	send(fire, "skipped")
	wait := hookTo(t, s)
	send(fire, "delivered")
	wait(1)
	send(fire, "merged")
	send(`{"title":"备份正常","key":"k","status":"resolved"}`, "delivered")
	wait(2)
	if ms := s.inboundMsgs("e", "", 50); len(ms) != 4 || ms[3]["status"] != "skipped" || ms[2]["status"] != "delivered" || ms[2]["summary"] != "1234567" {
		t.Errorf("接收记录不对：%v", ms)
	}
	set(t, s, keyWebhooks, []webhookConfig{{ID: "w", Name: "w", Enabled: true, URL: "http://127.0.0.1:1/x", RetryCount: 1}})
	if s.inboundOpen()["inbound:e:key:k"] {
		t.Error("恢复后不该还算在告警中")
	}
}

func TestWebhookRefused(t *testing.T) {
	for _, c := range []struct {
		host, body string
		bad        bool
	}{
		{"oapi.dingtalk.com", `{"errcode":0,"errmsg":"ok"}`, false},
		{"oapi.dingtalk.com", `{"errcode":310000,"errmsg":"keywords not in content"}`, true},
		{"open.feishu.cn", `{"StatusCode":0,"StatusMessage":"success","code":0}`, false},
		{"open.feishu.cn", `{"code":19021,"msg":"sign match fail"}`, true},
		{"www.pushplus.plus", `{"code":200,"msg":"请求成功"}`, false},
		{"www.pushplus.plus", `{"code":903,"msg":"无效的用户token"}`, true},
		{"example.com", `{"code":500}`, false}, // 不认识的服务只看 HTTP 状态码
		{"example.com", `ok`, false},
	} {
		if e := webhookRefused(c.host, []byte(c.body)); (e != nil) != c.bad {
			t.Errorf("%s %s：%v", c.host, c.body, e)
		}
	}
}

// 旧数据库缺少后加的列时，打开时自动补上。
func TestAddColumn(t *testing.T) {
	s := testServer(t)
	if _, err := s.store.DB.Exec(`ALTER TABLE inbound_messages DROP COLUMN event_id`); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := store.InitSchema(s.store.DB); err != nil {
			t.Fatal(err)
		}
	}
	count(t, s, `SELECT COUNT(event_id) FROM inbound_messages`)
}

func TestSplitItems(t *testing.T) {
	if got := strings.Join(splitItems([]string{"1，2, 3", "3；-100 @abc"}), "|"); got != "1|2|3|-100|@abc" {
		t.Error(got)
	}
	for id, want := range map[string]bool{"123": true, "-100200": true, "@channel": true, "1，2": false, "abc": false} {
		if chatIDForm.MatchString(id) != want {
			t.Errorf("%s 应该是 %v", id, want)
		}
	}
}

// 外部推送刷屏时，告警还有名额可用。
func TestSendSlotReserve(t *testing.T) {
	now, sent := time.Now(), 0
	for range 100 {
		if takeSendSlot("t-reserve", 40-40/4, now) {
			sent++
		}
	}
	if sent != 30 {
		t.Errorf("推送一分钟最多 30 条，发了 %d", sent)
	}
	for i := range 10 {
		if !takeSendSlot("t-reserve", 40, now) {
			t.Fatalf("第 %d 条告警不该排队", i+1)
		}
	}
	if takeSendSlot("t-reserve", 40, now) || !takeSendSlot("t-reserve", 40, now.Add(time.Minute)) {
		t.Error("满了要等，一分钟后恢复")
	}
}

// 名额不够时按通知产生的先后发；对方限速时全都等着，被退回来的那条仍然先发。
func TestSendOrder(t *testing.T) {
	const key = "t-order"
	base := time.Now()
	for i := range 5 { // 半秒后开始，每 0.1 秒空出一个名额
		if !takeSendSlot(key, 5, base.Add(time.Duration(i*100-59500)*time.Millisecond)) {
			t.Fatal("前 5 条不该排队")
		}
	}
	got := make(chan int, 8)
	send := func(i int) {
		waitSendSlot(key, 5, false, base.Add(time.Duration(i)*time.Second))
		got <- i
	}
	for _, i := range []int{4, 1, 3, 2, 0} { // 排队的先后和产生的先后不一样
		go send(i)
		time.Sleep(20 * time.Millisecond)
	}
	for want := range 5 {
		select {
		case i := <-got:
			if i != want {
				t.Errorf("第 %d 个发的是 %d", want, i)
			}
		case <-time.After(5 * time.Second):
			t.Fatal("一直没轮到")
		}
	}

	const slow = "t-order-429"
	holdSend(slow, 300*time.Millisecond)
	start := time.Now()
	go func() { waitSendSlot(slow, 5, false, base.Add(2*time.Second)); got <- 2 }()
	time.Sleep(20 * time.Millisecond)
	go func() { waitSendSlot(slow, 5, false, base); got <- 0 }()
	go func() { waitSendSlot(slow, 5, true, base); got <- 9 }()
	if a := <-got; time.Since(start) < 700*time.Millisecond {
		t.Errorf("对方限速期间还在发：%d（%v）", a, time.Since(start))
	}
	<-got
	<-got
	if l := sendRate.at[slow]; len(l.wait)+len(l.push) != 0 || len(l.sent) != 3 {
		t.Errorf("都发完了，队伍应该是空的：%d %d，已发 %d", len(l.wait), len(l.push), len(l.sent))
	}
}

// 数据库写不进去（硬盘满了）时，掉线、恢复照样通知，不会每轮重复发；靠数据库记「发过没有」的提醒不发。
func TestAlertWhenDBUnwritable(t *testing.T) {
	s := testServer(t)
	wait := hookTo(t, s)
	r := offlineRule(t, s)
	t0 := time.Now()
	list := []*store.Server{{SID: "a", Name: "hk", Status: 1, AgentVersion: "0.3.6", LastOnline: t0.Unix()}}
	s.nt().started = t0.Add(-time.Hour)
	s.nt().watchNodes(list, t0.Unix())
	store.PauseWrites(true)
	defer store.PauseWrites(false)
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
	if got := wait(1); !strings.Contains(got[0], "离线") {
		t.Fatalf("%q", got)
	}
	at(200, true)
	at(210, true)
	if got := wait(2); !strings.Contains(got[1], "恢复在线") {
		t.Fatalf("%q", got)
	}
	if id := s.emit(r, nEvent{TargetKey: "summary", Phase: "notice", Category: "summary", Title: "状态汇总"}); id != "" {
		t.Error("状态汇总记不下发没发过，不该发")
	}
	wait(2)
}

// 面板所在的机器休眠了很久再醒来：探针还没连回来，不能每台都报一次离线；真没回来的，过一会儿照样报。
func TestNoFalseOfflineAfterSleep(t *testing.T) {
	s := testServer(t)
	wait := hookTo(t, s)
	r := offlineRule(t, s)
	list := []*store.Server{{SID: "a", Name: "hk", Status: 1, AgentVersion: "0.3.6"}, {SID: "b", Name: "jp", Status: 1, AgentVersion: "0.3.6"}}
	t0 := time.Now()
	n := s.nt()
	n.started = t0.Add(-time.Hour)
	n.watchNodes(list, t0.Unix())
	wake := t0.Add(8 * time.Hour)
	seen := map[string]time.Time{"a": t0, "b": t0}
	at := func(sec int) {
		now, live := wake.Add(time.Duration(sec)*time.Second), map[string]hub.Live{}
		for id, x := range seen {
			live[id] = hub.Live{Connected: now.Sub(x) < 10*time.Second, UpdatedAt: x.UnixMilli()}
		}
		s.evalOffline(r, list, live, now)
	}
	n.resume(wake)
	at(1)
	at(80)
	seen["a"] = wake.Add(85 * time.Second)
	at(91)
	if c := eventCount(t, s, "triggered"); c != 0 {
		t.Fatalf("刚醒来不该报离线：%d", c)
	}
	seen["a"] = wake.Add(125 * time.Second)
	at(130)
	if got := wait(1); !strings.Contains(got[0], "jp 离线") {
		t.Fatalf("一直没回来的要报：%q", got)
	}
}

// 系统时间跳到过将来、又改回来：记下的时间都在将来，掉线照样要报，重复间隔从现在算。
func TestAlertAfterClockJumpBack(t *testing.T) {
	s := testServer(t)
	wait := hookTo(t, s)
	r := offlineRule(t, s)
	list := []*store.Server{{SID: "a", Name: "hk", Status: 1, AgentVersion: "0.3.6"}}
	now := time.Now()
	future := now.Add(240 * time.Hour)
	n := s.nt()
	n.started = future
	n.watchNodes(list, future.Unix())
	n.state["x|sid:a"] = &alertState{FiredAt: future.Unix(), RecoveredAt: future.Unix(), LastSent: future.Unix()}
	n.resume(now)
	if st := n.state["x|sid:a"]; st.FiredAt > now.Unix() || st.RecoveredAt > now.Unix() || st.LastSent > now.Unix() {
		t.Errorf("记下的时间不能比现在晚：%+v", st)
	}
	live := map[string]hub.Live{"a": {UpdatedAt: future.UnixMilli()}} // 时间不对的那会儿断开的
	s.evalOffline(r, list, live, now.Add(100*time.Second))
	s.evalOffline(r, list, live, now.Add(125*time.Second))
	if got := wait(1); !strings.Contains(got[0], "hk 离线") {
		t.Fatalf("%q", got)
	}
}

// 休眠刚醒来，探针都还没连回来：到期的不能说成「离线」、更不能记成续期失败，状态汇总也不能说全部离线。连回来以后照常处理。
func TestNoFalseRenewFailAfterSleep(t *testing.T) {
	s := fullServer(t)
	wait := hookTo(t, s)
	now := time.Now()
	wake, all := now.Add(-4*time.Minute), map[string]any{"mode": "all"}
	mustDo(t, s.saveRule(newRule("续费", "server-renewal", "", all, map[string]any{}, map[string]any{"events": []any{"grace", "failed", "success"}}, map[string]any{}, defActions(), true)))
	sum := newRule("汇总", "builtin", "", all, map[string]any{"builtin": "status-summary"},
		map[string]any{"params": map[string]any{"times": []any{wake.Add(-time.Minute).In(cst).Format("15:04")}}}, map[string]any{}, defActions(), true)
	sum["updated_at"] = now.Add(-time.Hour).Unix()
	mustDo(t, s.saveRule(sum))
	for sid, grace := range map[string]float64{"a": 0, "b": 3, "c": 3} {
		v := &store.Server{SID: sid, Name: sid, Status: 1, AgentVersion: "0.3.6", ExpireTime: now.Add(-time.Hour).Unix()}
		v.SetData("billing", map[string]any{"price": 5.0, "cycle": "monthly", "autoRenew": true, "offlineAsNoRenew": true, "graceDays": grace})
		saveNode(t, s, v)
	}
	s.nt().resume(wake)
	s.minuteJobs(wake.Add(10 * time.Second))
	wait(0)
	for _, sid := range []string{"a", "b"} {
		s.hub.Update(sid, protocol.Stat{}, 1000)
	}
	s.minuteJobs(now)
	got := strings.Join(wait(4), "\n")
	if strings.Count(got, "已自动顺延一期") != 2 || !strings.Contains(got, "状态汇总") {
		t.Errorf("连回来以后要顺延、发汇总：%q", got)
	}
	if !strings.Contains(got, "c：已到期且离线，宽限期中") {
		t.Errorf("过了 3 分钟还没连回来的是真离线，宽限期提醒要照发：%q", got)
	}
	if n := count(t, s, `SELECT COUNT(*) FROM notify_events WHERE body LIKE '在线 2 台，离线 1 台%'`); n != 1 {
		t.Error("汇总里应该是 2 台在线、1 台离线")
	}
}

// 硬盘满了的提醒赶上免打扰：这时候发不出去，也存不进数据库、没法补发，不能算提醒过，免打扰一结束就要发。
func TestDiskFullNoticeAfterDND(t *testing.T) {
	s := testServer(t)
	wait := hookTo(t, s)
	s.ensureBuiltinRules()
	now := time.Now()
	dnd := func(on bool) {
		set(t, s, keyPolicy, map[string]any{"defaultChannels": []string{"webhook"}, "doNotDisturb": map[string]any{"enabled": on,
			"start": now.Add(-time.Hour).In(cst).Format("15:04"), "end": now.Add(time.Hour).In(cst).Format("15:04"), "days": []int{}}})
	}
	tell := func(min int) {
		store.PauseWrites(true)
		defer store.PauseWrites(false)
		s.checkWrites("面板所在的硬盘满了", now.Add(time.Duration(min)*time.Minute))
	}
	dnd(true)
	tell(0)
	wait(0)
	dnd(false)
	tell(1)
	if got := wait(1); !strings.Contains(got[0], "面板存不进数据") {
		t.Fatalf("%q", got)
	}
	tell(2)
	wait(1)
}

// 没设每分钟几条的（Webhook 默认就是）：平时不排队，对方说发得太快时一样要等。
func TestHoldUnlimited(t *testing.T) {
	const key = "t-free"
	start := time.Now()
	together(50, func(int) { waitSendSlot(key, 0, false, start) })
	if d := time.Since(start); d > 500*time.Millisecond {
		t.Errorf("没有限速却等了 %v", d)
	}
	holdSend(key, 300*time.Millisecond)
	start = time.Now()
	waitSendSlot(key, 0, false, start)
	if d := time.Since(start); d < 700*time.Millisecond {
		t.Errorf("对方限速期间还在发：只等了 %v", d)
	}
}

// 免打扰结束时数据库写不进去（硬盘满了）：改不了「已补发」，就先不发，不能每分钟都把同一批再发一遍；能写了以后补发一次。
func TestHeldOnceWhenDBUnwritable(t *testing.T) {
	s := testServer(t)
	wait := hookTo(t, s)
	now := time.Now()
	dnd := func(on bool) {
		set(t, s, keyPolicy, map[string]any{"defaultChannels": []string{"webhook"}, "doNotDisturb": map[string]any{"enabled": on,
			"start": now.Add(-time.Hour).In(cst).Format("15:04"), "end": now.Add(time.Hour).In(cst).Format("15:04"), "days": []int{}}})
	}
	dnd(true)
	s.emit(offlineRule(t, s), nEvent{TargetKey: "sid:a", Phase: "notice", Category: "billing", Title: "快到期了"})
	dnd(false)
	store.PauseWrites(true)
	defer store.PauseWrites(false)
	for range 3 {
		s.flushHeld(now)
	}
	wait(0)
	store.PauseWrites(false)
	for range 2 {
		s.flushHeld(now)
	}
	if got := wait(1); !strings.Contains(got[0], "快到期了") {
		t.Errorf("%q", got)
	}
}

// 外部推送、心跳没存下来：如实回 503，让对方重发；重发以后照常通知，不会多也不会少。
func TestInboundUnsaved(t *testing.T) {
	s := testServer(t)
	s.ensureBuiltinRules()
	wait := hookTo(t, s)
	mustDo(t, s.inboundSave(&inboundEP{ID: "w", Name: "宝塔", Kind: "webhook", Source: "json", TokenHash: inboundHash("w"), Enabled: true}))
	mustDo(t, s.inboundSave(&inboundEP{ID: "h", Name: "备份", Kind: "heartbeat", Source: "heartbeat", TokenHash: inboundHash("h"), GraceSec: 900, Enabled: true,
		HBStatus: "missed", Schedule: inboundSchedule{Type: "daily", Time: "03:00"}}))
	m := http.NewServeMux()
	m.HandleFunc("/api/inbound/{token}", s.handleInbound)
	send := func(when, tok, body string, want int) {
		t.Helper()
		w := httptest.NewRecorder()
		m.ServeHTTP(w, httptest.NewRequest("POST", "/api/inbound/"+tok, strings.NewReader(body)))
		if w.Code != want || strings.Contains(w.Body.String(), `"ok":true`) != (want == 200) {
			t.Errorf("%s：%s 回了 %d %s，应该是 %d", when, tok, w.Code, w.Body, want)
		}
	}
	fire, fixed := `{"title":"备份失败","key":"k"}`, `{"title":"备份正常","key":"k","status":"resolved"}`
	defer store.PauseWrites(false)
	store.PauseWrites(true)
	send("存不进去", "w", fire, 503)
	send("存不进去", "h", "", 503)
	wait(0)
	store.PauseWrites(false)
	send("好了以后重发", "w", fire, 200)
	send("好了以后重报", "h", "", 200)
	if got := strings.Join(wait(2), "\n"); !strings.Contains(got, "备份失败") || !strings.Contains(got, "恢复上报：备份") {
		t.Errorf("重发以后的通知不对：%q", got)
	}
	store.PauseWrites(true)
	send("恢复消息存不进去", "w", fixed, 503)
	store.PauseWrites(false)
	send("恢复消息重发", "w", fixed, 200)
	if got := wait(3); !strings.Contains(got[2], "备份正常") {
		t.Errorf("恢复通知不对：%q", got)
	}
	send("没有这个地址", "x", fire, 404)
	_ = s.store.DB.Close()
	send("数据库断开", "w", fire, 503)
	send("数据库断开", "h", "", 503)
}
