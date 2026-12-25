package protocol

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
)

const testNonce = "00112233445566778899aabbccddeeff"

// 冒充探针的：拿不出证明、或自称旧版，面板都不接着连。
func TestDialPassiveImpostor(t *testing.T) {
	for _, c := range []struct {
		name, body string
		allowOld   bool
		proof      string
		want       error
	}{
		{"自称新版，拿不出证明", `{"nonce":"` + testNonce + `","v":2}`, true, "", ErrPassiveProof},
		{"自称新版，乱写证明", `{"nonce":"` + testNonce + `","v":2}`, true, strings.Repeat("a", 64), ErrPassiveProof},
		{"自称旧版", `{"nonce":"` + testNonce + `"}`, false, "", ErrPassiveOld},
		{"真的旧版", `{"nonce":"` + testNonce + `"}`, true, "", nil},
		{"不是探针", `<html>`, true, "", ErrPassivePeer},
		{"随机数不对", `{"nonce":"` + strings.Repeat("z", 32) + `","v":2}`, true, "", ErrPassivePeer},
	} {
		m, oldAuth := http.NewServeMux(), atomic.Bool{}
		m.HandleFunc("/nodelux/challenge", func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, c.body) })
		m.HandleFunc("/nodelux/ws", func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get(HeadAuth) == PassiveAuth("k", testNonce) {
				oldAuth.Store(true)
			}
			w.Header().Set(HeadProof, c.proof)
			if ws, err := websocket.Accept(w, r, nil); err == nil {
				_, _, _ = ws.Read(r.Context())
			}
		})
		srv := httptest.NewServer(m)
		got, _, err := DialPassive(t.Context(), &http.Client{Timeout: 5 * time.Second}, srv.URL, "k", c.allowOld)
		if !errors.Is(err, c.want) {
			t.Errorf("%s：%v，应该是 %v", c.name, err, c.want)
		}
		if oldAuth.Load() != (c.want == nil) { // 旧签名能拿去连真正的探针，只能给确实是旧版的
			t.Errorf("%s：给出旧签名 %v", c.name, oldAuth.Load())
		}
		if got != nil {
			_ = got.CloseNow()
		}
		srv.CloseClientConnections()
		srv.Close()
	}
}

// 加密的连接两头能通；改过的、重放的、没加密的都解不开。
func TestSecurePassive(t *testing.T) {
	pair := func() (raw *websocket.Conn, agent Conn, panel Conn) {
		got := make(chan *websocket.Conn, 1)
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			c, err := websocket.Accept(w, r, nil)
			if err != nil {
				t.Error(err)
				return
			}
			got <- c
			<-c.CloseRead(context.Background()).Done()
		}))
		t.Cleanup(srv.Close)
		c, _, err := websocket.Dial(t.Context(), srv.URL, nil)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = c.CloseNow() })
		raw = <-got
		return raw, SecurePassive(raw, "k", testNonce, testNonce, false), SecurePassive(c, "k", testNonce, testNonce, true)
	}
	ctx := t.Context()
	_, agent, panel := pair()
	for _, s := range []string{"第一条", "", strings.Repeat("长", 5000)} {
		if err := agent.Write(ctx, websocket.MessageText, []byte(s)); err != nil {
			t.Fatal(err)
		}
		if typ, b, err := panel.Read(ctx); err != nil || string(b) != s || typ != websocket.MessageText {
			t.Fatalf("收到 %d 字节，%v", len(b), err)
		}
	}
	first := SecurePassive(nil, "k", testNonce, testNonce, false).(*secureConn).enc.Seal(nil, seqNonce(0), []byte("x"), nil)
	bad := append([]byte{first[0] ^ 1}, first[1:]...)
	for name, c := range map[string]struct {
		typ  websocket.MessageType
		msgs [][]byte
	}{
		"改过": {websocket.MessageBinary, [][]byte{bad}}, "重放": {websocket.MessageBinary, [][]byte{first, first}}, "没加密": {websocket.MessageText, [][]byte{[]byte(`{"t":"hello"}`)}},
	} {
		raw, _, panel := pair()
		for i, m := range c.msgs {
			if err := raw.Write(ctx, c.typ, m); err != nil {
				t.Fatal(err)
			}
			if _, _, err := panel.Read(ctx); (err != nil) != (i == len(c.msgs)-1) {
				t.Errorf("%s第 %d 条：%v", name, i+1, err)
			}
		}
	}
	if a, b := PassivePanelAuth("k", testNonce, testNonce), PassiveAgentProof("k", testNonce, testNonce); a == b || a == PassivePanelAuth("k2", testNonce, testNonce) {
		t.Error("两边的签名不能一样，换了密钥也不能一样")
	}
}
