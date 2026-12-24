package server

// 并发读写：这些测试要用 go test -race 跑才有意义。

import (
	"encoding/json"
	"errors"
	"fmt"
	"math/rand/v2"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"nodelux/internal/panel/store"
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
	refill := e.keep()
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
	loop(func() { // 删掉的隔一会儿补回来：一直有人在改、有人在删同一样东西，才碰得上「改到一半没了」
		refill()
		time.Sleep(100 * time.Millisecond)
	})
	done := make(chan struct{})
	go func() { wg.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(3 * time.Minute):
		t.Fatal("过了 3 分钟还有请求没结束，可能互相等锁")
	}
}

// 同一个监控目标一边改一边删：不崩；删成功了就不能又冒出来，也不能剩下它的 IPv6 那条。
func TestTargetEditWhileDelete(t *testing.T) {
	e := newSecEnv(t, "public")
	for i := range 40 {
		w := e.do("POST", "/api/admin/monitor/targets", fmt.Sprintf(`{"name":"双栈%d","host":"dual%d.example","port":443,"test_type":"tcping","address_family":"dual","mode":"all"}`, i, i), e.asAdmin)
		var v struct {
			Data struct{ ID string }
		}
		if err := json.Unmarshal(w.Body.Bytes(), &v); err != nil || w.Code != 200 || v.Data.ID == "" {
			t.Fatalf("新建：%d %.300s", w.Code, w.Body)
		}
		url := "/api/admin/monitor/targets/" + v.Data.ID
		var wg sync.WaitGroup
		for k := range 3 {
			wg.Go(func() {
				if w := e.do("PUT", url, fmt.Sprintf(`{"name":"改过%d","address_family":"dual"}`, k), e.asAdmin); w.Code != 200 && w.Code != 404 {
					t.Errorf("改：%d %.300s", w.Code, w.Body)
				}
			})
		}
		wg.Go(func() {
			if w := e.do("DELETE", url, "", e.asAdmin); w.Code != 200 {
				t.Errorf("删：%d %.300s", w.Code, w.Body)
			}
		})
		wg.Wait()
		for _, x := range e.s.nq.Targets() {
			if x.ID == v.Data.ID || x.DualParentID == v.Data.ID {
				t.Fatalf("第 %d 次：删掉以后又有了：%s（%s）", i+1, x.Name, x.AddressFamily)
			}
		}
	}
}

// 同时提交两次一样的监控目标，只建一个。
func TestTargetCreateTwice(t *testing.T) {
	e := newSecEnv(t, "public")
	for i := range 20 {
		host := fmt.Sprintf("twice%d.example", i)
		var wg sync.WaitGroup
		for range 4 {
			wg.Go(func() {
				if w := e.do("POST", "/api/admin/monitor/targets", `{"name":"一样的","host":"`+host+`","port":443,"test_type":"tcping","mode":"all"}`, e.asAdmin); w.Code != 200 && w.Code != 409 {
					t.Errorf("新建：%d %.300s", w.Code, w.Body)
				}
			})
		}
		wg.Wait()
		n := 0
		for _, x := range e.s.nq.Targets() {
			if x.Host == host {
				n++
			}
		}
		if n != 1 {
			t.Fatalf("%s 建了 %d 个", host, n)
		}
	}
}

// 存进去了、但没能重新读出来（数据库刚好断开）：照样回复刚保存的，不崩。
func TestTargetSavedUnread(t *testing.T) {
	e := newSecEnv(t, "public")
	e.exec(`ALTER TABLE nq_regions RENAME TO nq_regions_off`)
	w := e.do("POST", "/api/admin/monitor/targets", `{"name":"刚存的","host":"saved.example","port":443,"test_type":"tcping","mode":"all"}`, e.asAdmin)
	e.exec(`ALTER TABLE nq_regions_off RENAME TO nq_regions`)
	if w.Code != 200 || !strings.Contains(w.Body.String(), "刚存的") {
		t.Errorf("%d %.300s", w.Code, w.Body)
	}
}

// 改通知规则改到一半，规则被删了：说规则不存在，不能又存回来。
func TestRuleGoneWhileEditing(t *testing.T) {
	e := newSecEnv(t, "public")
	rule := newRule("要删的", "offline", "", map[string]any{"mode": "all"}, nil, nil, nil, nil, true)
	mustDo(t, e.s.saveRule(rule))
	rule["name"] = "改过"
	mustDo(t, e.s.updateRule(rule))
	if r, err := e.s.findRule(rule["id"].(string)); err != nil || r["name"] != "改过" {
		t.Errorf("没改成：%v %v", r, err)
	}
	e.exec(`DELETE FROM notify_rules WHERE id=?`, rule["id"])
	if err := e.s.updateRule(rule); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("规则已经删了：%v", err)
	}
	if r, _ := e.s.findRule(rule["id"].(string)); r != nil {
		t.Error("删掉的规则又存回来了")
	}
}

// 启用插件要等它启动，等的时候被卸载了：说插件不存在，不能崩。
func TestPluginGoneWhileStarting(t *testing.T) {
	e := newSecEnv(t, "public")
	if r, err := e.s.plugins().settled("zz-gone"); r != nil || err == nil || !strings.Contains(err.Error(), "插件不存在") {
		t.Errorf("%v %v", r, err)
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
