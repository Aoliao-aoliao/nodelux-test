package server

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"

	"nodelux/internal/panel/store"
)

// 节点地址不合法时，连接要返回错误，不能让面板退出。
func TestPassiveDialBadHost(t *testing.T) {
	s := testServer(t)
	for _, h := range []string{"https://example.com/t", "a b", "fe80::1%eth0", "%zz"} {
		if err := s.passiveDial(context.Background(), &store.Server{SID: "x", APIKey: "k"}, h, 1); err == nil {
			t.Errorf("%q 应该报错", h)
		}
	}
}

// 自称旧版的：只有上次连上时确实是旧版的才接着连；已经用过新版的，说明对面不是原来那台。
func TestPassiveDialDowngrade(t *testing.T) {
	e := newSecEnv(t, "public")
	var got atomic.Int32
	m := http.NewServeMux()
	m.HandleFunc("/nodelux/challenge", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"nonce":"00112233445566778899aabbccddeeff","version":"0.3.7"}`))
	})
	m.HandleFunc("/nodelux/ws", func(w http.ResponseWriter, r *http.Request) {
		got.Add(1)
		if c, err := websocket.Accept(w, r, nil); err == nil {
			_ = c.Close(websocket.StatusNormalClosure, "")
		}
	})
	srv := httptest.NewServer(m)
	defer srv.Close()
	host, p, _ := net.SplitHostPort(srv.Listener.Addr().String())
	port, _ := strconv.Atoi(p)
	v := getNode(t, e.s, secPub)
	for ver, ok := range map[string]bool{"": false, "0.3.8": false, "0.4.0": false, "0.3.7": true} {
		got.Store(0)
		v.AgentVersion = ver
		if err := e.s.passiveDial(t.Context(), v, host, port); (err == nil) != ok || (got.Load() == 1) != ok {
			t.Errorf("记着的版本是 %q：%v，连了 %d 次", ver, err, got.Load())
		}
	}
}

func TestValidHost(t *testing.T) {
	for h, want := range map[string]bool{"": true, "1.2.3.4": true, "2001:db8::1": true, "[2001:db8::1]": true, "fe80::1%eth0": true,
		"example.com": true, "节点.example.com": true, "my_host-1": true,
		"https://example.com": false, "example.com/t": false, "example.com:22": false, "a b": false, "x@y": false} {
		if validHost(h) != want {
			t.Errorf("validHost(%q) = %v", h, !want)
		}
	}
}

// 常驻任务出错后会重新开始，正常结束就不再跑。
func TestKeepRunning(t *testing.T) {
	s, n := testServer(t), 0
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	KeepRunning(ctx, s.log, "测试", func(context.Context) {
		if n++; n == 1 {
			var p *store.Server
			_ = p.SID
		}
	})
	if n != 2 {
		t.Fatalf("跑了 %d 次", n)
	}
}

func TestRunTaskPanic(t *testing.T) {
	s := testServer(t)
	run := &schedRun{}
	s.runTask(schedTask{ID: "t1", Type: "没有这种任务"}, "manual", run)
	if run.Status != "failed" || run.Error == "" {
		t.Fatalf("%+v", run)
	}
}
