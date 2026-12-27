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

// dndNow 现在处于（或者不处于）免打扰；ch 是通知发到哪个渠道。
func dndNow(t *testing.T, s *Server, ch string, on bool) {
	t.Helper()
	now := time.Now().In(cst)
	set(t, s, keyPolicy, map[string]any{"defaultChannels": []string{ch}, "doNotDisturb": map[string]any{"enabled": on,
		"start": now.Add(-time.Hour).Format("15:04"), "end": now.Add(time.Hour).Format("15:04"), "days": []int{}}})
}

// putEvent 直接往表里写一条事件（at 是产生的时间，秒）。
func putEvent(t *testing.T, s *Server, id string, r map[string]any, target, phase, title string, at int64) {
	t.Helper()
	if _, err := s.store.DB.Exec(`INSERT INTO notify_events(id,rule_id,target_key,phase,severity,category,title,body,node,mount,payload,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
		id, fmt.Sprint(r["id"]), target, phase, "critical", "availability", title, "", "hk", "", `{"eventType":"nodeStatus"}`, at); err != nil {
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
	ev := func(sid, phase, title string) {
		s.emit(r, nEvent{TargetKey: "sid:" + sid, Phase: phase, Category: "alert", Title: title})
	}
	dndNow(t, s, "webhook", true)
	ev("a", "triggered", "hk 过高")
	ev("a", "recovered", "hk 已恢复")
	s.flushHeld(time.Now()) // 还在免打扰：不发，但要记得这台有暂存着的
	wait(0)
	dndNow(t, s, "webhook", false)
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

// 编号越晚产生的越大，不会重复；同一秒里发的几条，按编号排就是先后。
func TestOrderedID(t *testing.T) {
	last := ""
	for range 5000 {
		id := orderedID()
		if len(id) != len(newUUID()) || id <= last {
			t.Fatalf("%s 之后是 %s", last, id)
		}
		last = id
	}
	s := testServer(t)
	hookTo(t, s)
	r := offlineRule(t, s)
	want := ""
	for i := range 20 {
		title := fmt.Sprintf("第%02d条", i)
		want += title
		s.emit(r, nEvent{TargetKey: "test", Phase: "notice", Category: "other", Title: title})
	}
	rows, err := s.store.DB.Query(`SELECT title FROM notify_events ORDER BY created_at, id`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	got := ""
	for rows.Next() {
		var title string
		if err := rows.Scan(&title); err != nil {
			t.Fatal(err)
		}
		got += title
	}
	if got != want {
		t.Errorf("先后不对：%s", got)
	}
	delivered(t, s, 20) // 都发完再收尾
}

// 同一秒产生的「离线」「恢复」，重启后接着发时按产生的先后，不看在表里的位置（PostgreSQL 会把新的填到删掉的旧行那里）。
func TestSameSecondKeepsOrder(t *testing.T) {
	s := testServer(t)
	wait := hookTo(t, s)
	r := offlineRule(t, s)
	at, down, up := time.Now().Unix()-10, orderedID(), orderedID()
	putEvent(t, s, up, r, "sid:a", "recovered", "hk 恢复在线", at) // 后产生的排在表的前面
	putEvent(t, s, down, r, "sid:a", "triggered", "hk 离线", at)
	for _, id := range []string{up, down} {
		if err := s.saveDelivery(&delivery{ID: newUUID(), EventID: id, Channel: "webhook", RecipientKey: "webhook:w", RecipientDisplay: "w", Status: "queued", CreatedAt: at}); err != nil {
			t.Fatal(err)
		}
	}
	s.nt().started = time.Now()
	s.resumeDeliveries()
	if got := wait(2); !inOrder(got, "hk 离线", "hk 恢复在线") {
		t.Errorf("先后不对：%q", got)
	}
}

// 免打扰存下六百多条：还在免打扰时，排在它们后面、静默已经结束的掉线类通知照样轮得到；
// 结束后一次全部补发完，最后那台的新通知排在它自己补发的后面。
func TestManyHeld(t *testing.T) {
	s := testServer(t)
	url, wait := recorder(t, `{"ok":true}`)
	set(t, s, keyTG, tgConfig{Enabled: true, Token: "t", ChatIDs: []string{freshChat("770016")}, BaseAPIURL: url})
	r, calm := offlineRule(t, s), offlineRule(t, s)
	dndNow(t, s, "telegram", true)
	const many = 620
	for i := range many {
		s.emit(r, nEvent{TargetKey: fmt.Sprintf("sid:n%d", i), Phase: "triggered", Category: "alert", Title: fmt.Sprintf("n%d 过高", i)})
	}
	quietNow(t, s, calm, true)
	s.emit(calm, nEvent{TargetKey: "sid:jp", Phase: "recovered", Category: "availability", Title: "jp 恢复在线"})
	quietNow(t, s, calm, false)
	s.flushHeld(time.Now())
	if got := wait(1); !strings.Contains(got[0], "[静默后补发] jp 恢复在线") {
		t.Fatalf("静默结束的应该先补发：%q", got)
	}
	dndNow(t, s, "telegram", false)
	last := fmt.Sprintf("n%d ", many-1)
	s.emit(r, nEvent{TargetKey: "sid:" + strings.TrimSpace(last), Phase: "recovered", Category: "alert", Title: last + "已恢复"})
	n := 1 + (many+49)/50 + 1 // 50 条合成一条
	got := wait(n)
	if !strings.Contains(got[n-1], last+"已恢复") || !strings.Contains(got[n-2], last+"过高") {
		t.Errorf("最后两条不对：%q", got[n-2:])
	}
	if left := count(t, s, `SELECT COUNT(*) FROM notify_deliveries WHERE status='held'`); left != 0 {
		t.Errorf("还有 %d 条没补发", left)
	}
}

// 面板重启时有六百多条没发完：全部接着发，不会只发前面一些、后面的一直停在「排队」。
func TestManyUnfinished(t *testing.T) {
	s := testServer(t)
	hookTo(t, s)
	r := offlineRule(t, s)
	at := time.Now().Unix() - 10
	const many = 620
	for i := range many {
		id := orderedID()
		putEvent(t, s, id, r, fmt.Sprintf("sid:n%d", i%20), "triggered", "离线", at)
		if err := s.saveDelivery(&delivery{ID: orderedID(), EventID: id, Channel: "webhook", RecipientKey: "webhook:w", RecipientDisplay: "w", Status: "queued", CreatedAt: at}); err != nil {
			t.Fatal(err)
		}
	}
	s.nt().started = time.Now()
	s.resumeDeliveries()
	done := 0
	for end := time.Now().Add(time.Minute); done < many && time.Now().Before(end); time.Sleep(50 * time.Millisecond) {
		was := done
		if done = count(t, s, `SELECT COUNT(*) FROM notify_deliveries WHERE status='success'`); done == was && done >= 500 {
			time.Sleep(time.Second) // 停在这里不动了没有：再等一秒看
			if count(t, s, `SELECT COUNT(*) FROM notify_deliveries WHERE status='success'`) == was {
				break
			}
		}
	}
	if done != many {
		t.Errorf("应该全部发完 %d 条，实际 %d 条", many, done)
	}
}
