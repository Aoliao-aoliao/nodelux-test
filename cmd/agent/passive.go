package main

// 被动模式：探针在本机端口监听，面板来连。
//   1. 面板 GET /nodelux/challenge 拿一个一次性随机数（30 秒有效）；
//   2. 面板带上随机数和签名连 /nodelux/ws，双方用通信密钥互相确认，之后的数据加密（见 protocol/passive.go）；
//      没升级的面板不带 X-Nodelux-Panel-Nonce，按旧的方式只验面板、不加密；
//   3. 校验通过后，这条连接上的会话和主动模式完全一样。
// 通信密钥本身不在网络上传输；同一时间只保留一个面板连接（新连接顶掉旧的）。

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"github.com/coder/websocket"

	"nodelux/internal/agent/collector"
	"nodelux/internal/protocol"
)

const nonceTTL = 30 * time.Second

// nonceBox 随机数自带签发时间和签名，不用保存：外人刷再多次也占不满，不会把真正的面板挡在外面。
// 格式：4 字节时间 + 4 字节随机 + 8 字节签名（十六进制共 32 位）。只记用过的，防止重放。
type nonceBox struct {
	secret [32]byte
	mu     sync.Mutex
	used   map[string]time.Time
}

func newNonceBox() *nonceBox {
	b := &nonceBox{used: map[string]time.Time{}}
	_, _ = rand.Read(b.secret[:])
	return b
}

func (b *nonceBox) tag(head []byte) []byte {
	m := hmac.New(sha256.New, b.secret[:])
	m.Write(head)
	return m.Sum(nil)[:8]
}

func (b *nonceBox) issue(now time.Time) string {
	buf := make([]byte, 8, 16)
	binary.BigEndian.PutUint32(buf, uint32(now.Unix()))
	_, _ = rand.Read(buf[4:])
	return hex.EncodeToString(append(buf, b.tag(buf)...))
}

// take 校验随机数和签名（want 是正确的签名）；通过后这个随机数作废
func (b *nonceBox) take(n, sig, want string, now time.Time) bool {
	raw, err := hex.DecodeString(n)
	if err != nil || len(raw) != 16 || !hmac.Equal(raw[8:], b.tag(raw[:8])) {
		return false
	}
	age := now.Unix() - int64(binary.BigEndian.Uint32(raw))
	if age < 0 || age > int64(nonceTTL/time.Second) || !hmac.Equal([]byte(sig), []byte(want)) {
		return false
	}
	n = hex.EncodeToString(raw) // 大小写统一，防止换个写法重放
	b.mu.Lock()
	defer b.mu.Unlock()
	for k, t := range b.used {
		if now.Sub(t) > 2*nonceTTL {
			delete(b.used, k)
		}
	}
	if _, dup := b.used[n]; dup {
		return false
	}
	b.used[n] = now
	return true
}

func runPassive(ctx context.Context, cfg config, col *collector.Collector, log *slog.Logger) {
	box := newNonceBox()
	var (
		curMu  sync.Mutex
		cancel context.CancelFunc
	)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /nodelux/challenge", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"nonce": box.issue(time.Now()), "version": version, "v": 2})
	})
	mux.HandleFunc("GET /nodelux/ws", func(w http.ResponseWriter, r *http.Request) {
		n, pn := r.Header.Get(protocol.HeadNonce), r.Header.Get(protocol.HeadPanelNonce)
		want := protocol.PassiveAuth(cfg.APIKey, n)
		if pn != "" {
			want = protocol.PassivePanelAuth(cfg.APIKey, pn, n)
		}
		if pn != "" && !protocol.PassiveNonceOK(pn) || !box.take(n, r.Header.Get(protocol.HeadAuth), want, time.Now()) {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		if pn != "" {
			w.Header().Set(protocol.HeadProof, protocol.PassiveAgentProof(cfg.APIKey, pn, n))
		}
		c, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
		if err != nil {
			return
		}
		c.SetReadLimit(4 << 20)
		var conn protocol.Conn = c
		if pn != "" {
			conn = protocol.SecurePassive(c, cfg.APIKey, pn, n, false)
		}
		sctx, sc := context.WithCancel(ctx)
		curMu.Lock()
		if cancel != nil {
			cancel() // 新连接顶掉旧的
		}
		cancel = sc
		curMu.Unlock()
		log.Info("面板已连接（被动模式）", "from", r.RemoteAddr, "encrypted", pn != "")
		err = serve(sctx, conn, cfg.Panel, col, log)
		sc()
		log.Warn("面板连接断开（被动模式）", "err", err)
	})
	srv := &http.Server{Addr: fmt.Sprintf(":%d", cfg.Listen), Handler: mux, ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout: 5 * time.Second, MaxHeaderBytes: 16 << 10}
	srv.SetKeepAlivesEnabled(false) // 每个普通请求用完就断开：外人占不住连接（面板的 WebSocket 不受影响）
	go func() {
		<-ctx.Done()
		sctx, c := context.WithTimeout(context.Background(), 3*time.Second)
		defer c()
		_ = srv.Shutdown(sctx)
	}()
	log.Info("被动模式：等待面板连接", "port", cfg.Listen)
	for ctx.Err() == nil {
		err := srv.ListenAndServe()
		if errors.Is(err, http.ErrServerClosed) {
			return
		}
		log.Error("监听端口失败，10 秒后重试", "port", cfg.Listen, "err", err)
		select {
		case <-ctx.Done():
			return
		case <-time.After(10 * time.Second):
		}
	}
}

// switchMode 面板要求切换通信模式：改写配置文件（重启后生效）
func switchMode(m protocol.ModeSwitch) error {
	cfg, err := loadConfig(cfgFile)
	if err != nil {
		return err
	}
	switch m.Mode {
	case "passive":
		if m.Port < 1 || m.Port > 65535 {
			return errors.New("端口无效")
		}
		cfg.Listen = m.Port
	case "active":
		cfg.Listen = 0
	default:
		return errors.New("未知模式")
	}
	return saveConfig(cfgFile, cfg)
}
