package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"nodelux/internal/agent/collector"
	"nodelux/internal/protocol"
)

func TestNonceBox(t *testing.T) {
	b, now := newNonceBox(), time.Now()
	n := b.issue(now)
	if len(n) != 32 {
		t.Fatal("长度必须是 32，面板会检查")
	}
	sig := protocol.PassiveAuth("k", n)
	for range 1000 { // 外人乱试不影响真正的面板
		b.issue(now)
		if b.take(n, "bad", "k", now) {
			t.Fatal("错误签名通过了")
		}
	}
	if b.take(n, sig, "k", now.Add(31*time.Second)) {
		t.Fatal("过期的通过了")
	}
	if !b.take(n, sig, "k", now) {
		t.Fatal("正确的没通过")
	}
	if b.take(n, sig, "k", now) {
		t.Fatal("重放通过了")
	}
	if o := newNonceBox().issue(now); b.take(o, protocol.PassiveAuth("k", o), "k", now) {
		t.Fatal("别处签发的通过了")
	}
}

// 普通请求用完就断开，外人占不住连接；面板的 WebSocket 仍然能连上、能收到上报。
func TestPassiveIdleConn(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := l.Addr().(*net.TCPAddr).Port
	l.Close()
	cfgFile = filepath.Join(t.TempDir(), "agent.json")
	cfg := config{Panel: "http://127.0.0.1", APIKey: "k1", Listen: port}
	if err := saveConfig(cfgFile, cfg); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go runPassive(ctx, cfg, collector.New(), slog.New(slog.NewTextHandler(io.Discard, nil)))
	addr := fmt.Sprintf("127.0.0.1:%d", port)
	var c net.Conn
	for i := 0; i < 50; i++ {
		if c, err = net.Dial("tcp", addr); err == nil {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	if err != nil {
		t.Fatal(err)
	}
	fmt.Fprintf(c, "GET /nodelux/challenge HTTP/1.1\r\nHost: x\r\n\r\n")
	_ = c.SetReadDeadline(time.Now().Add(3 * time.Second))
	b, err := io.ReadAll(c) // 服务端主动断开才会读完
	if err != nil {
		t.Fatalf("回答完没有断开连接：%v", err)
	}
	i := strings.Index(string(b), `"nonce":"`)
	if i < 0 {
		t.Fatalf("没有随机数：%s", b)
	}
	nonce := string(b[i+9 : i+9+32])
	ws, _, err := websocket.Dial(ctx, "ws://"+addr+"/nodelux/ws", &websocket.DialOptions{HTTPHeader: http.Header{
		"X-Nodelux-Nonce": {nonce}, "X-Nodelux-Auth": {protocol.PassiveAuth("k1", nonce)}}})
	if err != nil {
		t.Fatal(err)
	}
	ws.SetReadLimit(4 << 20)
	time.Sleep(6 * time.Second) // 超过闲置时限，WebSocket 不能被断开
	for got := ""; got != "stat"; {
		rctx, rc := context.WithTimeout(ctx, 10*time.Second)
		_, msg, err := ws.Read(rctx)
		rc()
		if err != nil {
			t.Fatal(err)
		}
		var env protocol.Envelope
		_ = json.Unmarshal(msg, &env)
		got = env.T
	}
	_ = ws.CloseNow()
}
