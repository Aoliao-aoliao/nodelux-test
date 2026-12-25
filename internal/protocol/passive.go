package protocol

// 被动模式的握手和加密（探针 0.3.8 起）：
//  1. 面板 GET /nodelux/challenge 拿探针的随机数，自己也生成一个；
//  2. 面板连 /nodelux/ws，带上两个随机数和用通信密钥算的签名；探针验过后回一个只有它算得出的签名，面板也验一遍；
//  3. 之后每条消息都加密（AES-256-GCM，两个方向各一把密钥，由通信密钥和两个随机数算出来，每次连接都不一样）。
// 这样冒充节点的人过不了第 2 步；有人在中间转手的，看不懂也改不了里面的内容。通信密钥本身始终不传。

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"sync"

	"github.com/coder/websocket"
)

// Conn 面板和探针之间的一条连接：直接用的 WebSocket，或外面再加了密的。
type Conn interface {
	Read(ctx context.Context) (websocket.MessageType, []byte, error)
	Write(ctx context.Context, typ websocket.MessageType, p []byte) error
	Close(code websocket.StatusCode, reason string) error
	CloseNow() error
	SetReadLimit(n int64)
}

const (
	HeadNonce      = "X-Nodelux-Nonce"
	HeadAuth       = "X-Nodelux-Auth"
	HeadPanelNonce = "X-Nodelux-Panel-Nonce"
	HeadProof      = "X-Nodelux-Proof"
)

// PassiveNonceOK 随机数是不是 32 位十六进制。
func PassiveNonceOK(n string) bool {
	b, err := hex.DecodeString(n)
	return err == nil && len(b) == 16
}

func passiveMAC(key, use, panelNonce, nonce string) []byte {
	m := hmac.New(sha256.New, []byte(key))
	m.Write([]byte("nodelux-passive2:" + use + ":" + panelNonce + ":" + nonce))
	return m.Sum(nil)
}

// PassivePanelAuth 面板证明自己有通信密钥；PassiveAgentProof 探针证明自己有。
func PassivePanelAuth(key, panelNonce, nonce string) string {
	return hex.EncodeToString(passiveMAC(key, "panel", panelNonce, nonce))
}

func PassiveAgentProof(key, panelNonce, nonce string) string {
	return hex.EncodeToString(passiveMAC(key, "agent", panelNonce, nonce))
}

type secureConn struct {
	*websocket.Conn
	wmu, rmu sync.Mutex
	enc, dec cipher.AEAD
	wn, rn   uint64 // 两个方向各自的消息序号，丢了、重放、换了顺序的都解不开
}

// SecurePassive 给一条被动模式的连接加密。panel 表示自己是面板这一头。
func SecurePassive(c *websocket.Conn, key, panelNonce, nonce string, panel bool) Conn {
	aead := func(use string) cipher.AEAD {
		b, err := aes.NewCipher(passiveMAC(key, use, panelNonce, nonce)) // 32 字节，不会出错
		if err != nil {
			panic(err)
		}
		g, err := cipher.NewGCM(b)
		if err != nil {
			panic(err)
		}
		return g
	}
	s := &secureConn{Conn: c, enc: aead("to-agent"), dec: aead("to-panel")}
	if !panel {
		s.enc, s.dec = s.dec, s.enc
	}
	return s
}

func seqNonce(n uint64) []byte {
	b := make([]byte, 12)
	binary.BigEndian.PutUint64(b[4:], n)
	return b
}

func (s *secureConn) Write(ctx context.Context, _ websocket.MessageType, p []byte) error {
	s.wmu.Lock()
	defer s.wmu.Unlock()
	out := s.enc.Seal(nil, seqNonce(s.wn), p, nil)
	s.wn++
	return s.Conn.Write(ctx, websocket.MessageBinary, out)
}

var errPassiveSealed = errors.New("收到的数据对不上，可能被改过")

func (s *secureConn) Read(ctx context.Context) (websocket.MessageType, []byte, error) {
	s.rmu.Lock()
	defer s.rmu.Unlock()
	typ, p, err := s.Conn.Read(ctx)
	if err != nil {
		return typ, nil, err
	}
	out, err := s.dec.Open(nil, seqNonce(s.rn), p, nil)
	if err != nil || typ != websocket.MessageBinary {
		_ = s.Conn.CloseNow()
		return typ, nil, errPassiveSealed
	}
	s.rn++
	return websocket.MessageText, out, nil
}

var (
	ErrPassiveAddr  = errors.New("bad address")
	ErrPassiveDial  = errors.New("dial failed")
	ErrPassivePeer  = errors.New("not an agent")
	ErrPassiveOld   = errors.New("agent without mutual auth")
	ErrPassiveAuth  = errors.New("handshake refused")
	ErrPassiveProof = errors.New("agent could not prove its key")
)

// DialPassive 面板连被动模式的探针。base 是 http://地址:端口；allowOld 为真时，探针不会新的握手（0.3.7 及更早）也接着连，不加密。
// 第二个返回值是取随机数时的 HTTP 状态码，对方不是探针时用来说明。
func DialPassive(ctx context.Context, hc *http.Client, base, key string, allowOld bool) (Conn, int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/nodelux/challenge", nil)
	if err != nil {
		return nil, 0, ErrPassiveAddr
	}
	resp, err := hc.Do(req)
	if err != nil {
		return nil, 0, ErrPassiveDial
	}
	var ch struct {
		Nonce string `json:"nonce"`
		V     int    `json:"v"`
	}
	_ = json.NewDecoder(io.LimitReader(resp.Body, 4096)).Decode(&ch)
	resp.Body.Close()
	if !PassiveNonceOK(ch.Nonce) {
		return nil, resp.StatusCode, ErrPassivePeer
	}
	h, pn := http.Header{}, ""
	h.Set(HeadNonce, ch.Nonce)
	switch {
	case ch.V >= 2:
		b := make([]byte, 16)
		if _, err := rand.Read(b); err != nil {
			return nil, resp.StatusCode, ErrPassiveDial
		}
		pn = hex.EncodeToString(b)
		h.Set(HeadPanelNonce, pn)
		h.Set(HeadAuth, PassivePanelAuth(key, pn, ch.Nonce))
	case allowOld:
		h.Set(HeadAuth, PassiveAuth(key, ch.Nonce))
	default:
		return nil, resp.StatusCode, ErrPassiveOld
	}
	c, up, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(base, "http")+"/nodelux/ws", &websocket.DialOptions{HTTPHeader: h, HTTPClient: hc})
	if err != nil {
		return nil, resp.StatusCode, ErrPassiveAuth
	}
	if pn == "" {
		return c, resp.StatusCode, nil
	}
	if !hmac.Equal([]byte(up.Header.Get(HeadProof)), []byte(PassiveAgentProof(key, pn, ch.Nonce))) {
		_ = c.CloseNow()
		return nil, resp.StatusCode, ErrPassiveProof
	}
	return SecurePassive(c, key, pn, ch.Nonce, true), resp.StatusCode, nil
}
