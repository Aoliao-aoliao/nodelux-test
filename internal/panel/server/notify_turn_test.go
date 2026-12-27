package server

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

// tgBounce 假的 Telegram：标题里带 bounce 的那条第一次来时先不回话，等标题里带 until 的那条收下了
// （until 为空就等 300 毫秒），再说「发得太快，1 秒后再来」；其它的都收下。
// got() 是收下的每条消息的标题，按收下的先后；等了 3 秒 until 还没来，stuck() 为真。
func tgBounce(t *testing.T, bounce, until string) (url string, got func() []string, stuck func() bool) {
	var mu sync.Mutex
	var ok []string
	seen, late, came := false, false, make(chan struct{})
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var m struct {
			Text string `json:"text"`
		}
		b, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(b, &m)
		title, _, _ := strings.Cut(m.Text, "\n")
		mu.Lock()
		first := strings.Contains(title, bounce) && !seen
		seen = seen || first
		mu.Unlock()
		if first {
			if until == "" {
				time.Sleep(300 * time.Millisecond)
			} else {
				select {
				case <-came:
				case <-time.After(3 * time.Second):
					mu.Lock()
					late = true
					mu.Unlock()
				}
			}
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = io.WriteString(w, `{"ok":false,"description":"Too Many Requests: retry after 1","parameters":{"retry_after":1}}`)
			return
		}
		mu.Lock()
		ok = append(ok, title)
		if until != "" && strings.Contains(title, until) {
			select {
			case <-came:
			default:
				close(came)
			}
		}
		mu.Unlock()
		_, _ = io.WriteString(w, `{"ok":true}`)
	}))
	t.Cleanup(ts.Close)
	return ts.URL, func() []string {
			mu.Lock()
			defer mu.Unlock()
			return append([]string{}, ok...)
		}, func() bool {
			mu.Lock()
			defer mu.Unlock()
			return late
		}
}

// freshChat 清掉这个收件人以前的发送记录：每分钟的名额整个进程共用，同一个测试连着跑很多遍时不能被上一遍占着。
func freshChat(id string) string {
	sendRate.Lock()
	delete(sendRate.at, "chat:"+id)
	sendRate.Unlock()
	return id
}

// accepted 等到收下 n 条，返回各条的标题。
func accepted(t *testing.T, got func() []string, n int) []string {
	t.Helper()
	for range 200 {
		if len(got()) >= n {
			time.Sleep(150 * time.Millisecond) // 多出来的也要看得见
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	g := got()
	if len(g) != n {
		t.Fatalf("应该收下 %d 条，实际 %d 条：%q", n, len(g), g)
	}
	return g
}

// delivered 等到记成已投递的有 n 条。
func delivered(t *testing.T, s *Server, n int) {
	t.Helper()
	have := 0
	for range 100 {
		if have = count(t, s, `SELECT COUNT(*) FROM notify_deliveries WHERE status='success'`); have == n {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Errorf("应该有 %d 条记成已投递，实际 %d 条", n, have)
}

// inOrder 收下的标题是不是依次带着 want 里的字。
func inOrder(titles []string, want ...string) bool {
	if len(titles) != len(want) {
		return false
	}
	for i, w := range want {
		if !strings.Contains(titles[i], w) {
			return false
		}
	}
	return true
}

// 对方限速把「离线」退了回来：同一台节点的「恢复」等它发完再发，不能先到；别的节点不用跟着等。
func TestRecoveryWaitsForOffline(t *testing.T) {
	s := testServer(t)
	url, got, stuck := tgBounce(t, "hk 离线", "jp 离线")
	set(t, s, keyTG, tgConfig{Enabled: true, Token: "t", ChatIDs: []string{freshChat("770011")}, BaseAPIURL: url})
	set(t, s, keyPolicy, map[string]any{"defaultChannels": []string{"telegram"}})
	r := offlineRule(t, s)
	s.emit(r, nEvent{TargetKey: "sid:a", Node: "hk", Phase: "triggered", Category: "availability", Title: "hk 离线"})
	time.Sleep(50 * time.Millisecond) // 「离线」已经发出去，对方还没回话
	s.emit(r, nEvent{TargetKey: "sid:a", Node: "hk", Phase: "recovered", Category: "availability", Title: "hk 恢复在线"})
	s.emit(r, nEvent{TargetKey: "sid:b", Node: "jp", Phase: "triggered", Category: "availability", Title: "jp 离线"})
	if g := accepted(t, got, 3); !inOrder(g, "jp 离线", "hk 离线", "hk 恢复在线") {
		t.Errorf("先后不对：%q", g)
	}
	if stuck() {
		t.Error("别的节点的通知不该跟着等")
	}
	delivered(t, s, 3)
}

// 面板重启前没发完的「离线」和「恢复」：重启后接着发，先后不能反。
func TestResumeKeepsOrder(t *testing.T) {
	s := testServer(t)
	url, got, _ := tgBounce(t, "hk 离线", "")
	set(t, s, keyTG, tgConfig{Enabled: true, Token: "t", ChatIDs: []string{freshChat("770012")}, BaseAPIURL: url})
	set(t, s, keyPolicy, map[string]any{"defaultChannels": []string{"telegram"}})
	r := offlineRule(t, s)
	at := time.Now().Unix() - 10
	for i, e := range []struct{ phase, title, status string }{{"triggered", "hk 离线", "retrying"}, {"recovered", "hk 恢复在线", "queued"}} {
		id := newUUID()
		if _, err := s.store.DB.Exec(`INSERT INTO notify_events(id,rule_id,target_key,phase,severity,category,title,body,node,mount,payload,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
			id, fmt.Sprint(r["id"]), "sid:a", e.phase, "critical", "availability", e.title, "", "hk", "", `{"eventType":"nodeStatus"}`, at+int64(i)); err != nil {
			t.Fatal(err)
		}
		if err := s.saveDelivery(&delivery{ID: newUUID(), EventID: id, Channel: "telegram", RecipientKey: "chat:770012", RecipientDisplay: "770012", Status: e.status, CreatedAt: at + int64(i)}); err != nil {
			t.Fatal(err)
		}
	}
	s.nt().started = time.Now()
	s.resumeDeliveries()
	if g := accepted(t, got, 2); !inOrder(g, "hk 离线", "hk 恢复在线") {
		t.Errorf("先后不对：%q", g)
	}
	delivered(t, s, 2)
}

// 前一条最后没发出去（渠道已经删了）：后面的照样轮得到，不会一直等着；都发完以后不留排队的记录。
func TestTurnMovesOnAfterFailure(t *testing.T) {
	s := testServer(t)
	for i := range 3 {
		s.inTurn(delivery{ID: fmt.Sprintf("d%d", i), EventID: "e", Channel: "webhook", RecipientKey: "webhook:gone", Status: "queued", CreatedAt: time.Now().Unix()},
			outMsg{Title: "x", At: time.Now()}, turnKey("r", "sid:a", "triggered"))
	}
	failed, left := 0, -1
	for range 100 {
		n := s.nt()
		n.turnMu.Lock()
		left = len(n.turn)
		n.turnMu.Unlock()
		if failed = count(t, s, `SELECT COUNT(*) FROM notify_deliveries WHERE status='failed' AND reason_code='WEBHOOK_NOT_CONFIGURED'`); failed == 3 && left == 0 {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	if failed != 3 || left != 0 {
		t.Errorf("三条都该发过并记成失败、不再排队：失败 %d 条，还排着 %d 个", failed, left)
	}
	if turnKey("r", "", "triggered") != "" || turnKey("r", "test", "notice") != "" || turnKey("r", "sid:a", "recovered") == "" {
		t.Error("没有对象的、一次性的通知不排队；恢复要排队")
	}
}

// 一次性的通知（测试发送、安全提醒这类）没有先后：前一条被对方退回、还在等着重发，后一条照样马上发。
func TestNoticeDoesNotWait(t *testing.T) {
	s := testServer(t)
	url, got, stuck := tgBounce(t, "第一条", "第二条")
	set(t, s, keyTG, tgConfig{Enabled: true, Token: "t", ChatIDs: []string{freshChat("770013")}, BaseAPIURL: url})
	set(t, s, keyPolicy, map[string]any{"defaultChannels": []string{"telegram"}})
	r := offlineRule(t, s)
	s.emit(r, nEvent{TargetKey: "test", Phase: "notice", Category: "other", Title: "第一条"})
	time.Sleep(50 * time.Millisecond)
	s.emit(r, nEvent{TargetKey: "test", Phase: "notice", Category: "other", Title: "第二条"})
	if g := accepted(t, got, 2); !inOrder(g, "第二条", "第一条") {
		t.Errorf("先后不对：%q", g)
	}
	if stuck() {
		t.Error("后一条不该等前一条")
	}
	delivered(t, s, 2)
}

// quietNow 让规则现在处于（或者不处于）静默时段。
func quietNow(t *testing.T, s *Server, r map[string]any, on bool) {
	t.Helper()
	r["suppression_json"] = map[string]any{}
	if on {
		now := time.Now().In(cst)
		r["suppression_json"] = map[string]any{"quietHours": map[string]any{"windows": []any{map[string]any{
			"start": now.Add(-time.Hour).Format("15:04"), "end": now.Add(time.Hour).Format("15:04"), "days": []any{}}}}}
	}
	if err := s.saveRule(r); err != nil {
		t.Fatal(err)
	}
}

// 静默时段刚结束，暂存的两台「恢复」还没补发，这两台又掉线了：先补发「恢复」再发「离线」，不然最后一条看着像已经恢复了。
// 补发的被对方退回、等着重发时，这两台的「离线」都等着；别的节点不用跟着等。
func TestHeldGoesFirst(t *testing.T) {
	s := testServer(t)
	url, got, stuck := tgBounce(t, "2 条通知", "jp 离线")
	set(t, s, keyTG, tgConfig{Enabled: true, Token: "t", ChatIDs: []string{freshChat("770014")}, BaseAPIURL: url})
	set(t, s, keyPolicy, map[string]any{"defaultChannels": []string{"telegram"}})
	r := offlineRule(t, s)
	quietNow(t, s, r, true)
	s.flushHeld(time.Now()) // 查过一遍：一条暂存的都没有
	s.emit(r, nEvent{TargetKey: "sid:a", Node: "hk", Phase: "recovered", Category: "availability", Title: "hk 恢复在线"})
	s.emit(r, nEvent{TargetKey: "sid:b", Node: "sg", Phase: "recovered", Category: "availability", Title: "sg 恢复在线"})
	if n := count(t, s, `SELECT COUNT(*) FROM notify_deliveries WHERE status='held'`); n != 2 {
		t.Fatalf("静默时段里的「恢复」应该先存着：%d 条", n)
	}
	quietNow(t, s, r, false)
	s.emit(r, nEvent{TargetKey: "sid:a", Node: "hk", Phase: "triggered", Category: "availability", Title: "hk 离线"})
	s.emit(r, nEvent{TargetKey: "sid:b", Node: "sg", Phase: "triggered", Category: "availability", Title: "sg 离线"})
	time.Sleep(50 * time.Millisecond)
	s.emit(r, nEvent{TargetKey: "sid:c", Node: "jp", Phase: "triggered", Category: "availability", Title: "jp 离线"})
	g := accepted(t, got, 4)
	if !inOrder(g[:2], "jp 离线", "2 条通知") || !inOrder(g[2:], "hk 离线", "sg 离线") && !inOrder(g[2:], "sg 离线", "hk 离线") {
		t.Errorf("先后不对：%q", g)
	}
	if stuck() {
		t.Error("别的节点的通知不该跟着等")
	}
	delivered(t, s, 5)
}

// 每分钟那次补发也排队：「离线」被对方退回、还在等着重发时，补发的「恢复」等它发完。
func TestHeldWaitsForEarlier(t *testing.T) {
	s := testServer(t)
	url, got, stuck := tgBounce(t, "hk 离线", "jp 离线")
	set(t, s, keyTG, tgConfig{Enabled: true, Token: "t", ChatIDs: []string{freshChat("770015")}, BaseAPIURL: url})
	set(t, s, keyPolicy, map[string]any{"defaultChannels": []string{"telegram"}})
	r := offlineRule(t, s)
	s.emit(r, nEvent{TargetKey: "sid:a", Node: "hk", Phase: "triggered", Category: "availability", Title: "hk 离线"})
	quietNow(t, s, r, true)
	s.emit(r, nEvent{TargetKey: "sid:a", Node: "hk", Phase: "recovered", Category: "availability", Title: "hk 恢复在线"})
	quietNow(t, s, r, false)
	time.Sleep(50 * time.Millisecond) // 「离线」已经发出去，对方还没回话
	s.flushHeld(time.Now())
	time.Sleep(50 * time.Millisecond)
	s.emit(r, nEvent{TargetKey: "sid:b", Node: "jp", Phase: "triggered", Category: "availability", Title: "jp 离线"})
	if g := accepted(t, got, 3); !inOrder(g, "jp 离线", "hk 离线", "[静默后补发] hk 恢复在线") {
		t.Errorf("先后不对：%q", g)
	}
	if stuck() {
		t.Error("别的节点的通知不该跟着等")
	}
	delivered(t, s, 3)
}

// Webhook 逐条补发：免打扰时存下的「过高」「恢复」都发完，才轮到同一台节点新的「过高」。别的节点有新通知时，不会提前把它们带出来。
func TestHeldGoesFirstWebhook(t *testing.T) {
	s := testServer(t)
	wait := hookTo(t, s)
	r := offlineRule(t, s)
	now := time.Now()
	dnd := func(on bool) {
		set(t, s, keyPolicy, map[string]any{"defaultChannels": []string{"webhook"}, "doNotDisturb": map[string]any{"enabled": on,
			"start": now.Add(-time.Hour).In(cst).Format("15:04"), "end": now.Add(time.Hour).In(cst).Format("15:04"), "days": []int{}}})
	}
	ev := func(sid, phase, title string) {
		s.emit(r, nEvent{TargetKey: "sid:" + sid, Phase: phase, Category: "alert", Title: title})
	}
	dnd(true)
	ev("a", "triggered", "hk 过高")
	ev("a", "recovered", "hk 已恢复")
	s.flushHeld(now) // 还在免打扰：不发，但要记得这台有暂存着的
	wait(0)
	dnd(false)
	ev("b", "triggered", "jp 过高")
	if got := wait(1); !strings.Contains(got[0], "jp 过高") {
		t.Fatalf("%q", got)
	}
	ev("a", "triggered", "hk 又过高")
	if got := wait(4); !inOrder(got[1:], "[免打扰补发] hk 过高", "[免打扰补发] hk 已恢复", "hk 又过高") {
		t.Errorf("先后不对：%q", got)
	}
}

// 补发的还没发完，面板重启了：通知是很久以前产生的，但刚刚还在发，重启后接着发；停了一个多小时才启动的，不再发。
func TestLateOneSurvivesRestart(t *testing.T) {
	s := testServer(t)
	wait := hookTo(t, s)
	r := offlineRule(t, s)
	now := time.Now().Unix()
	for title, touched := range map[string]int64{"刚刚还在发": now - 30, "停了很久": now - 7200} {
		id := newUUID()
		if _, err := s.store.DB.Exec(`INSERT INTO notify_events(id,rule_id,target_key,phase,severity,category,title,body,node,mount,payload,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
			id, fmt.Sprint(r["id"]), "sid:"+title, "recovered", "info", "alert", title, "", "hk", "", `{"eventType":"nodeStatus"}`, now-8*3600); err != nil {
			t.Fatal(err)
		}
		if err := s.saveDelivery(&delivery{ID: newUUID(), EventID: id, Channel: "webhook", RecipientKey: "webhook:w", RecipientDisplay: "w", Status: "queued", CreatedAt: now - 8*3600}); err != nil {
			t.Fatal(err)
		}
		if _, err := s.store.DB.Exec(`UPDATE notify_deliveries SET updated_at=? WHERE event_id=?`, touched, id); err != nil {
			t.Fatal(err)
		}
	}
	s.nt().started = time.Now()
	s.resumeDeliveries()
	if got := wait(1); !strings.Contains(got[0], "刚刚还在发") {
		t.Errorf("%q", got)
	}
	if n := count(t, s, `SELECT COUNT(*) FROM notify_deliveries WHERE status='failed' AND reason_code='PANEL_RESTARTED'`); n != 1 {
		t.Errorf("停了很久的那条应该记成没有发完：%d 条", n)
	}
}

// 对方说要停很久：排第一个的等满时限先发一条试试，后面的接着排，不会时间一到全部一起发出去。
func TestSlotLimitOneByOne(t *testing.T) {
	const key, most = "t-most", 300 * time.Millisecond
	sendRate.Lock()
	delete(sendRate.at, key)
	sendRate.Unlock()
	holdSend(key, time.Minute)
	came := func() int { // 来排过队的有几个（含已经发走的）
		sendRate.Lock()
		defer sendRate.Unlock()
		return len(sendRate.at[key].wait) + len(sendRate.at[key].sent)
	}
	base, got := time.Now(), make(chan int, 3)
	for i := range 3 {
		go func() { waitSlot(key, 40, false, base.Add(time.Duration(i)*time.Second), most); got <- i }()
		for came() <= i {
			time.Sleep(time.Millisecond)
		}
	}
	for range 3 {
		<-got
	}
	if d := time.Since(base); d > 30*time.Second {
		t.Errorf("时限没起作用，等了 %v", d)
	}
	sendRate.Lock()
	defer sendRate.Unlock()
	l := sendRate.at[key]
	if len(l.wait) != 0 || len(l.sent) != 3 {
		t.Fatalf("还排着 %d 个，发了 %d 条", len(l.wait), len(l.sent))
	}
	for i := 1; i < 3; i++ {
		if d := l.sent[i].Sub(l.sent[i-1]); d < most {
			t.Errorf("第 %d 条只隔了 %v 就发了", i+1, d)
		}
	}
}
