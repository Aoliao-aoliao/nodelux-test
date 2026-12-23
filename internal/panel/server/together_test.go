package server

// 几个请求同时改同一项设置：后存的不能把先存的冲掉。

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"nodelux/internal/panel/store"
)

// together 让 n 个操作尽量在同一刻开始。
func together(n int, f func(i int)) {
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i := range n {
		wg.Go(func() {
			<-start
			f(i)
		})
	}
	close(start)
	wg.Wait()
}

func TestEditsTogether(t *testing.T) {
	s := fullServer(t)
	now := time.Now()
	mustDo(t, s.store.CreateSession(store.Session{ID: "raw", CSRF: "x", CreatedAt: now.Unix(), ExpiresAt: now.Add(time.Hour).Unix()}, "", ""))
	h := s.Handler()
	call := func(method, path, body string) {
		r := do(func(w http.ResponseWriter, r *http.Request) {
			r.Header.Set("Origin", "http://"+r.Host)
			r.Header.Set("X-CSRF-Token", "x")
			r.AddCookie(&http.Cookie{Name: sessionCookie, Value: "raw"})
			h.ServeHTTP(w, r)
		}, method, path, body)
		if r["_status"] != 200 {
			t.Errorf("%s %s：%v", method, path, r)
		}
	}
	const n = 12
	sid := func(i int) string { return fmt.Sprintf("n%02d", i) }
	keys := passkeyStore{UserID: "u"}
	for i := range n {
		saveNode(t, s, &store.Server{SID: sid(i), Status: 1, Data: json.RawMessage(`{"billing":{"price":"10","currency":"USD","cycle":"monthly"}}`)})
		keys.Creds = append(keys.Creds, passkeyCred{ID: sid(i), Name: "旧"})
	}
	mustDo(t, s.savePasskeys(keys))

	// 控制台连着点「忽略」
	together(n, func(i int) { call("POST", "/api/admin/v1/dashboard/idle-ignores", `{"sid":"`+sid(i)+`"}`) })
	if got := len(s.idleIgnores()); got != n {
		t.Errorf("忽略了 %d 台，只记下 %d 台", n, got)
	}

	// 通行密钥一半删除、一半改名
	together(n, func(i int) {
		if i%2 == 0 {
			call("DELETE", "/api/admin/v1/auth/passkeys/"+sid(i), "")
		} else {
			call("PATCH", "/api/admin/v1/auth/passkeys/"+sid(i), `{"name":"新"}`)
		}
	})
	left := s.passkeys().Creds
	if len(left) != n/2 {
		t.Errorf("删了一半通行密钥，应该剩 %d 个，现在有 %d 个", n/2, len(left))
	}
	for _, c := range left {
		if c.Name != "新" {
			t.Errorf("通行密钥 %s 的新名字没了", c.ID)
		}
	}

	// 同时删几台服务器，每台的历史账单都要留下
	together(n, func(i int) {
		v, err := s.store.Server(sid(i))
		if err != nil {
			t.Error(err)
			return
		}
		if _, err := s.keepBillingHistory(v); err != nil {
			t.Error(err)
		}
	})
	if got := len(s.billingHistory()); got != n {
		t.Errorf("删了 %d 台，只留下 %d 台的历史账单", n, got)
	}
}

// 同一条消息同时推来好几次，只通知一次。
func TestInboundTogether(t *testing.T) {
	s := testServer(t)
	s.ensureBuiltinRules()
	wait := hookTo(t, s)
	ep := inboundEP{ID: "e", Name: "宝塔", Kind: "webhook", Source: "json", TokenHash: "h", Enabled: true}
	mustDo(t, s.inboundSave(&ep))
	for _, body := range []string{`{"title":"备份完成","content":"x"}`, `{"title":"磁盘满","key":"disk"}`} {
		before := count(t, s, `SELECT COUNT(*) FROM notify_events`)
		together(8, func(int) {
			e, req := ep, httptest.NewRequest("POST", "/", nil)
			req.Header.Set("Content-Type", "application/json")
			s.inboundWebhook(&e, req, []byte(body), time.Now())
		})
		if got := count(t, s, `SELECT COUNT(*) FROM notify_events`) - before; got != 1 {
			t.Errorf("%s 同时来 8 次，通知了 %d 次", body, got)
		}
	}
	wait(2)
}
