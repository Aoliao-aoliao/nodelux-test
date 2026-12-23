package server

// 并发读写：这些测试要用 go test -race 跑才有意义。

import (
	"math/rand/v2"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"nodelux/internal/protocol"
)

// 同时大量请求所有接口，节点不停上报，告警和每分钟的后台任务也在跑：
// 带竞态检测时用来找没加锁的地方，平时看有没有崩溃和卡死。
func TestSecHammer(t *testing.T) {
	if testing.Short() {
		t.Skip()
	}
	e := newSecEnv(t, "public")
	type req struct{ method, url, body string }
	var list []req
	for _, p := range secPatterns(t, e.s.apiMux.(*http.ServeMux)) {
		methods, path := secSplit(p)
		if p == "GET /logout" || secSkipAdmin[p] != "" || strings.Contains(path, "/admin/db/") || strings.Contains(path, "database-switch") || strings.Contains(path, "revoke") || strings.Contains(path, "change-password") {
			continue // 会让自己下线，或者重启进程的
		}
		q := req{method: methods[0], url: firstNonEmpty(secOpen[p].url, e.secURL(path))}
		if q.method != "GET" {
			q.body = `{"name":"并发","enabled":true,"sid":"` + secPub + `","sids":["` + secPub + `"],"ids":["1"],"data":{}}`
		}
		list = append(list, q)
	}
	until := time.Now().Add(45 * time.Second)
	var wg sync.WaitGroup
	loop := func(f func()) {
		wg.Go(func() {
			for time.Now().Before(until) {
				f()
			}
		})
	}
	for i := range 12 {
		rnd := rand.New(rand.NewPCG(uint64(i), 7))
		loop(func() {
			q := list[rnd.IntN(len(list))]
			if w := e.do(q.method, q.url, q.body, e.asAdmin); w.Code == 500 {
				t.Errorf("%s %s：%d %.200s", q.method, q.url, w.Code, w.Body)
			}
		})
	}
	ms := 12.5
	loop(func() {
		now := time.Now()
		st := secStat()
		e.s.hub.Update(secPub, st, 2000)
		e.s.metrics.Add(secPub, &st, now)
		e.s.nq.Ingest(secPub, protocol.ProbeReport{Round: now.Unix(), Results: []protocol.ProbeResult{{ID: e.ids["tcp"], At: now.Unix(), Sent: 4, Recv: 4, Avg: &ms, Min: &ms, Max: &ms}}}, false)
		time.Sleep(5 * time.Millisecond)
	})
	loop(func() {
		e.s.evaluate(time.Now())
		e.s.minuteJobs(time.Now())
		time.Sleep(20 * time.Millisecond)
	})
	done := make(chan struct{})
	go func() { wg.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(3 * time.Minute):
		t.Fatal("过了 3 分钟还有请求没结束，可能互相等锁")
	}
}

// 定时任务执行时，「立即执行」和查进度的请求会同时读这次的记录。
func TestSecRaceSchedRun(t *testing.T) {
	s := testServer(t)
	for range 20 {
		run, err := s.startRun(schedTask{ID: "t1", Name: "脚本", Type: "agent_script", Params: map[string]any{"sid": "none", "script": "true"}}, "manual")
		if err != nil {
			t.Fatal(err)
		}
		for until := time.Now().Add(10 * time.Second); ; {
			schedMu.Lock()
			v := *run
			schedMu.Unlock()
			if v.Status != "running" {
				break
			}
			if time.Now().After(until) {
				t.Fatal("一直没跑完")
			}
		}
	}
}
