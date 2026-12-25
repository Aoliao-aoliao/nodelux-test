package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"path/filepath"
	"strings"
	"sync"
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
		if b.take(n, "bad", sig, now) {
			t.Fatal("错误签名通过了")
		}
	}
	if b.take(n, sig, sig, now.Add(31*time.Second)) {
		t.Fatal("过期的通过了")
	}
	if !b.take(n, sig, sig, now) {
		t.Fatal("正确的没通过")
	}
	if b.take(n, sig, sig, now) {
		t.Fatal("重放通过了")
	}
	o := newNonceBox().issue(now)
	if s := protocol.PassiveAuth("k", o); b.take(o, s, s, now) {
		t.Fatal("别处签发的通过了")
	}
}

// passiveAgent 起一个被动模式的探针，密钥是 k1，返回它的地址。
func passiveAgent(t *testing.T) (context.Context, string) {
	t.Helper()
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
	t.Cleanup(cancel)
	go runPassive(ctx, cfg, collector.New(), slog.New(slog.NewTextHandler(io.Discard, nil)))
	addr := fmt.Sprintf("127.0.0.1:%d", port)
	for i := 0; i < 50; i++ {
		if c, err := net.Dial("tcp", addr); err == nil {
			c.Close()
			return ctx, addr
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatal("探针没有开始监听")
	return nil, ""
}

// 新的握手：双方都要有通信密钥，之后的数据是加密的；冒充的探针拿不到面板的数据。
func TestPassiveMutual(t *testing.T) {
	ctx, addr := passiveAgent(t)
	hc := &http.Client{Timeout: 10 * time.Second}
	if _, _, err := protocol.DialPassive(ctx, hc, "http://"+addr, "wrong", true); !errors.Is(err, protocol.ErrPassiveAuth) {
		t.Errorf("密钥不对：%v", err)
	}
	// 从中间转手，记下线路上的内容
	mid, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer mid.Close()
	var mu sync.Mutex
	var wire bytes.Buffer
	go func() {
		for {
			a, err := mid.Accept()
			if err != nil {
				return
			}
			b, err := net.Dial("tcp", addr)
			if err != nil {
				a.Close()
				return
			}
			go func() { _, _ = io.Copy(b, a); b.Close() }()
			go func() {
				_, _ = io.Copy(writerFunc(func(p []byte) (int, error) {
					mu.Lock()
					wire.Write(p)
					mu.Unlock()
					return a.Write(p)
				}), b)
				a.Close()
			}()
		}
	}()
	c, _, err := protocol.DialPassive(ctx, hc, "http://"+mid.Addr().String(), "k1", false)
	if err != nil {
		t.Fatal(err)
	}
	defer c.CloseNow()
	c.SetReadLimit(4 << 20)
	rctx, rc := context.WithTimeout(ctx, 10*time.Second)
	defer rc()
	_, msg, err := c.Read(rctx)
	var env protocol.Envelope
	if err != nil || json.Unmarshal(msg, &env) != nil || env.T != "hello" {
		t.Fatalf("第一条应是探针的自我介绍：%v %.80s", err, msg)
	}
	mu.Lock()
	defer mu.Unlock()
	if s := wire.String(); !strings.Contains(s, `"v":2`) || strings.Contains(s, `"t":"hello"`) || strings.Contains(s, "hostname") {
		t.Error("线路上应看得到握手、看不到上报的内容")
	}
}

type writerFunc func([]byte) (int, error)

func (f writerFunc) Write(p []byte) (int, error) { return f(p) }

// 普通请求用完就断开，外人占不住连接；没升级的面板按旧的方式仍然能连上、能收到上报。
func TestPassiveIdleConn(t *testing.T) {
	ctx, addr := passiveAgent(t)
	c, err := net.Dial("tcp", addr)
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
