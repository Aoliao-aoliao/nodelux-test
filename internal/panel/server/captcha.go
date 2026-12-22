package server

// 登录人机验证：Cap（自托管工作量证明，不依赖外部服务）或 Cloudflare Turnstile。
//   Cap 协议（与 cap.js 组件一致）：
//     POST {endpoint}challenge → {challenge:{c,s,d}, token, expires}
//       组件对 i=1..c 用 token 派生 salt=prng(token+i, s)、target=prng(token+i+"d", d)，
//       找 nonce 使 sha256(salt+nonce) 的十六进制以 target 开头。
//     POST {endpoint}redeem {token, solutions:[nonce...]} → {success, token(验证凭证), expires}
//   登录时把验证凭证作为 captchaToken 提交，服务端核对后作废（只能用一次）。
//   开启或修改人机验证前，必须在设置页先测试通过（拿到 enableTicket），防止配错把自己锁在外面。

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"html"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

const settingCaptcha = "security.captcha"

type captchaConf struct {
	Enabled         bool   `json:"enabled"`
	Provider        string `json:"provider"`      // cap / turnstile
	FailurePolicy   string `json:"failurePolicy"` // fail-closed / fail-open（Turnstile 连不上时）
	CapCount        int    `json:"capChallengeCount"`
	CapSize         int    `json:"capChallengeSize"`
	CapDiff         int    `json:"capChallengeDifficulty"`
	CapExpiresMs    int64  `json:"capExpiresMs"`
	CapTokenTtlMs   int64  `json:"capTokenTtlMs"`
	SiteKey         string `json:"turnstileSiteKey"`
	Secret          string `json:"turnstileSecretKey,omitempty"`
	VerifyTimeoutMs int    `json:"verifyTimeoutMs"`
}

func defaultCaptcha() captchaConf {
	return captchaConf{Provider: "cap", FailurePolicy: "fail-closed", CapCount: 50, CapSize: 32, CapDiff: 4,
		CapExpiresMs: 600000, CapTokenTtlMs: 1200000, VerifyTimeoutMs: 5000}
}

// clamp 把参数限制在设置页允许的范围内
func (c *captchaConf) clamp() {
	lim := func(v *int, lo, hi, def int) {
		if *v == 0 {
			*v = def
		}
		*v = max(lo, min(hi, *v))
	}
	lim(&c.CapCount, 1, 500, 50)
	lim(&c.CapSize, 8, 256, 32)
	lim(&c.CapDiff, 1, 20, 4)
	lim(&c.VerifyTimeoutMs, 1000, 30000, 5000)
	c.CapExpiresMs = max(10000, min(3600000, orDef64(c.CapExpiresMs, 600000)))
	c.CapTokenTtlMs = max(10000, min(86400000, orDef64(c.CapTokenTtlMs, 1200000)))
	if c.Provider != "turnstile" {
		c.Provider = "cap"
	}
	if c.FailurePolicy != "fail-open" {
		c.FailurePolicy = "fail-closed"
	}
	c.SiteKey = strings.TrimSpace(c.SiteKey)
	c.Secret = strings.TrimSpace(c.Secret)
}

func orDef64(v, d int64) int64 {
	if v == 0 {
		return d
	}
	return v
}

func (s *Server) captchaConf() captchaConf {
	c := defaultCaptcha()
	_, _ = s.store.GetSetting(settingCaptcha, &c)
	c.clamp()
	return c
}

func (c captchaConf) view(source string) map[string]any {
	return map[string]any{"enabled": c.Enabled, "provider": c.Provider, "failurePolicy": c.FailurePolicy,
		"capChallengeCount": c.CapCount, "capChallengeSize": c.CapSize, "capChallengeDifficulty": c.CapDiff,
		"capExpiresMs": c.CapExpiresMs, "capTokenTtlMs": c.CapTokenTtlMs, "turnstileSiteKey": c.SiteKey,
		"hasSecretKey": c.Secret != "", "verifyTimeoutMs": c.VerifyTimeoutMs, "source": source,
		"envLocked": map[string]any{"enabled": false, "provider": false, "failurePolicy": false, "siteKey": false, "secretKey": false, "verifyTimeoutMs": false}}
}

// loginCaptcha 登录页要的人机验证配置
func (s *Server) loginCaptcha() map[string]any {
	c := s.captchaConf()
	if !c.Enabled {
		return map[string]any{"enabled": false}
	}
	if c.Provider == "turnstile" {
		return map[string]any{"enabled": true, "provider": "turnstile", "siteKey": c.SiteKey,
			"scriptSrc": "https://challenges.cloudflare.com/turnstile/v0/api.js"}
	}
	return map[string]any{"enabled": true, "provider": "cap", "endpoint": "/api/captcha/cap/",
		"scriptSrc": "/vendor/cap/cap.min.js", "wasmUrl": "/vendor/cap/cap_wasm_bg.wasm", "pakoUrl": "/vendor/cap/pako_inflate.min.js"}
}

// captchaHTML 经典登录页里的验证组件（login.js 读 window.__CAPTCHA_* 取凭证）
func (s *Server) captchaHTML() string {
	c := s.captchaConf()
	if !c.Enabled {
		return ""
	}
	if c.Provider == "turnstile" {
		return `<div class="cf-turnstile flex justify-center" data-sitekey="` + html.EscapeString(c.SiteKey) + `" data-response-field-name="cf-turnstile-response"></div>
<script>window.__CAPTCHA_ENABLED=true;window.__CAPTCHA_PROVIDER="turnstile";window.__CAPTCHA_TOKEN_FIELD="cf-turnstile-response";</script>
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>`
	}
	return `<div class="flex justify-center"><cap-widget data-cap-api-endpoint="/api/captcha/cap/" data-cap-hidden-field-name="cap-token"><input type="hidden" name="cap-token"></cap-widget></div>
<script>window.__CAPTCHA_ENABLED=true;window.__CAPTCHA_PROVIDER="cap";window.__CAPTCHA_TOKEN_FIELD="cap-token";window.CAP_CUSTOM_WASM_URL="/vendor/cap/cap_wasm_bg.wasm";window.CAP_PAKO_URL="/vendor/cap/pako_inflate.min.js";</script>
<script type="module" src="/vendor/cap/cap.min.js"></script>`
}

// ---------- Cap ----------

type capChal struct {
	c, s, d int
	exp     time.Time
}

type capStore struct {
	mu    sync.Mutex
	chals map[string]capChal
	toks  map[string]time.Time // 验证凭证（只能用一次）
}

func newCapStore() *capStore {
	return &capStore{chals: map[string]capChal{}, toks: map[string]time.Time{}}
}

func (cs *capStore) gc(now time.Time) {
	for k, v := range cs.chals {
		if now.After(v.exp) {
			delete(cs.chals, k)
		}
	}
	for k, v := range cs.toks {
		if now.After(v) {
			delete(cs.toks, k)
		}
	}
}

func (cs *capStore) issue(c captchaConf) (map[string]any, error) {
	cs.mu.Lock()
	defer cs.mu.Unlock()
	now := time.Now()
	cs.gc(now)
	if len(cs.chals) > 20000 {
		return nil, errors.New("too many pending challenges")
	}
	tok := randHex(25)
	exp := now.Add(time.Duration(c.CapExpiresMs) * time.Millisecond)
	cs.chals[tok] = capChal{c: c.CapCount, s: c.CapSize, d: c.CapDiff, exp: exp}
	return map[string]any{"challenge": map[string]any{"c": c.CapCount, "s": c.CapSize, "d": c.CapDiff},
		"token": tok, "expires": exp.UnixMilli()}, nil
}

func (cs *capStore) redeem(tok string, sol []json.Number, ttl time.Duration) (string, int64, bool) {
	cs.mu.Lock()
	ch, ok := cs.chals[tok]
	delete(cs.chals, tok) // 一个挑战只能提交一次
	cs.mu.Unlock()
	now := time.Now()
	if !ok || now.After(ch.exp) || len(sol) != ch.c {
		return "", 0, false
	}
	for i := 1; i <= ch.c; i++ {
		salt := capPRNG(tok+strconv.Itoa(i), ch.s)
		target := capPRNG(tok+strconv.Itoa(i)+"d", ch.d)
		n := sol[i-1].String()
		if _, err := strconv.ParseUint(n, 10, 64); err != nil {
			return "", 0, false
		}
		h := sha256.Sum256([]byte(salt + n))
		if !strings.HasPrefix(hex.EncodeToString(h[:]), target) {
			return "", 0, false
		}
	}
	vt := randHex(16) + ":" + randHex(16)
	exp := now.Add(ttl)
	cs.mu.Lock()
	cs.toks[vt] = exp
	cs.mu.Unlock()
	return vt, exp.UnixMilli(), true
}

func (cs *capStore) consume(vt string) bool {
	cs.mu.Lock()
	defer cs.mu.Unlock()
	exp, ok := cs.toks[vt]
	delete(cs.toks, vt)
	return ok && time.Now().Before(exp)
}

// capPRNG 与 cap.js 的 prng 一致：FNV-1a 变体做种子，xorshift32 输出十六进制。
func capPRNG(seed string, n int) string {
	var h uint32 = 2166136261
	for i := 0; i < len(seed); i++ {
		h ^= uint32(seed[i])
		h += h<<1 + h<<4 + h<<7 + h<<8 + h<<24
	}
	var b strings.Builder
	for b.Len() < n {
		h ^= h << 13
		h ^= h >> 17
		h ^= h << 5
		b.WriteString(leftPad8(strconv.FormatUint(uint64(h), 16)))
	}
	return b.String()[:n]
}

func leftPad8(s string) string {
	for len(s) < 8 {
		s = "0" + s
	}
	return s
}

// ---------- Turnstile ----------

func turnstileURL() string {
	if u := os.Getenv("NODELUX_TURNSTILE_VERIFY_URL"); u != "" { // 只给测试用
		return u
	}
	return "https://challenges.cloudflare.com/turnstile/v0/siteverify"
}

// turnstileVerify 返回 (通过, 网络是否正常)
func turnstileVerify(ctx context.Context, c captchaConf, token, ip string) (bool, bool) {
	ctx, cancel := context.WithTimeout(ctx, time.Duration(c.VerifyTimeoutMs)*time.Millisecond)
	defer cancel()
	form := url.Values{"secret": {c.Secret}, "response": {token}}
	if ip != "" {
		form.Set("remoteip", ip)
	}
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, turnstileURL(), strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return false, false
	}
	defer res.Body.Close()
	var r struct {
		Success bool `json:"success"`
	}
	b, _ := io.ReadAll(io.LimitReader(res.Body, 64<<10))
	if res.StatusCode >= 500 || json.Unmarshal(b, &r) != nil {
		return false, false
	}
	return r.Success, true
}

// captchaCheck 校验一个人机验证凭证（登录 / 测试共用）。
func (s *Server) captchaCheck(ctx context.Context, c captchaConf, token, ip string, cs *capStore) bool {
	token = strings.TrimSpace(token)
	if token == "" || len(token) > 4096 {
		return false
	}
	if c.Provider == "turnstile" {
		ok, reachable := turnstileVerify(ctx, c, token, ip)
		if !reachable {
			s.log.Warn("连不上 Cloudflare Turnstile", "policy", c.FailurePolicy, "source", "system")
			return c.FailurePolicy == "fail-open"
		}
		return ok
	}
	return cs.consume(token)
}

// ---------- 路由 ----------

type enableTicket struct {
	provider, siteKey string
	exp               time.Time
}

func (s *Server) captchaRoutes(m *http.ServeMux, a func(string, http.HandlerFunc)) {
	login, test := newCapStore(), newCapStore()
	s.capLogin = login
	var tmu sync.Mutex
	tickets := map[string]enableTicket{}

	// cap.js 组件和解题用的文件
	if sub, err := fs.Sub(s.assets, "vendor/cap"); err == nil {
		m.Handle("GET /vendor/cap/", cacheDay(noList(http.StripPrefix("/vendor/cap/", http.FileServer(http.FS(sub))))))
	}

	capAPI := func(cs *capStore, conf func(r *http.Request) captchaConf) {
		prefix := "/api/captcha/cap/"
		if cs == test {
			prefix = "/api/admin/security/captcha-cap-test/"
		}
		h := func(w http.ResponseWriter, r *http.Request) {
			if cs == login && !s.loginLimit.allow(clientIP(r)) {
				writeJSON(w, 429, map[string]any{"error": "请求太频繁，请稍后再试"})
				return
			}
			c := conf(r)
			switch r.PathValue("act") {
			case "challenge":
				out, err := cs.issue(c)
				if err != nil {
					writeJSON(w, 503, map[string]any{"error": "服务繁忙，请稍后再试"})
					return
				}
				writeJSON(w, 200, out)
			case "redeem":
				var b struct {
					Token     string        `json:"token"`
					Solutions []json.Number `json:"solutions"`
				}
				if readJSON(r, &b) != nil || len(b.Solutions) > 500 {
					writeJSON(w, 400, map[string]any{"success": false, "error": "格式错误"})
					return
				}
				vt, exp, ok := cs.redeem(b.Token, b.Solutions, time.Duration(c.CapTokenTtlMs)*time.Millisecond)
				if !ok {
					writeJSON(w, 200, map[string]any{"success": false, "error": "验证未通过，请重试"})
					return
				}
				writeJSON(w, 200, map[string]any{"success": true, "token": vt, "expires": exp})
			default:
				http.NotFound(w, r)
			}
		}
		if cs == login {
			m.HandleFunc("POST "+prefix+"{act}", s.requireEntry(h))
		} else {
			a("POST "+prefix+"{act}", h)
		}
	}
	capAPI(login, func(*http.Request) captchaConf { return s.captchaConf() })
	// 测试区：用设置页里还没保存的参数出题
	capAPI(test, func(r *http.Request) captchaConf {
		c := s.captchaConf()
		if r.PathValue("act") == "challenge" {
			_ = json.NewDecoder(io.LimitReader(r.Body, 8<<10)).Decode(&c)
			c.clamp()
		}
		return c
	})

	a("GET /api/admin/security/captcha-settings", func(w http.ResponseWriter, r *http.Request) {
		var raw captchaConf
		found, _ := s.store.GetSetting(settingCaptcha, &raw)
		src := "default"
		if found {
			src = "db"
		}
		ok(w, s.captchaConf().view(src))
	})
	// 测试：拿测试区的凭证验证一次，通过后发一张 10 分钟内有效的"启用凭证"
	a("POST /api/admin/security/captcha-test", func(w http.ResponseWriter, r *http.Request) {
		c := s.captchaConf()
		var b struct {
			captchaConf
			CaptchaToken string `json:"captchaToken"`
		}
		b.captchaConf = c
		if readJSON(r, &b) != nil {
			fail(w, 400, "BAD_REQUEST", "请求格式错误")
			return
		}
		t := b.captchaConf
		if t.Secret == "" {
			t.Secret = c.Secret
		}
		t.clamp()
		if t.Provider == "turnstile" && (t.SiteKey == "" || t.Secret == "") {
			fail(w, 400, "TURNSTILE_KEYS_REQUIRED", "请先填写 Turnstile Site Key 和 Secret Key")
			return
		}
		t.FailurePolicy = "fail-closed" // 测试必须真正通过
		if !s.captchaCheck(r.Context(), t, b.CaptchaToken, clientIP(r), test) {
			fail(w, 400, "CAPTCHA_TEST_FAILED", "人机验证测试未通过，请重新完成验证")
			return
		}
		tk := randHex(24)
		tmu.Lock()
		for k, v := range tickets {
			if time.Now().After(v.exp) {
				delete(tickets, k)
			}
		}
		tickets[tk] = enableTicket{provider: t.Provider, siteKey: t.SiteKey, exp: time.Now().Add(10 * time.Minute)}
		tmu.Unlock()
		writeJSON(w, 200, map[string]any{"success": true, "message": "测试通过", "enableTicket": tk})
	})
	a("POST /api/admin/security/captcha-settings", func(w http.ResponseWriter, r *http.Request) {
		old := s.captchaConf()
		var b struct {
			captchaConf
			CaptchaEnableTicket string `json:"captchaEnableTicket"`
		}
		b.captchaConf = old
		b.Secret = ""
		if readJSON(r, &b) != nil {
			fail(w, 400, "BAD_REQUEST", "请求格式错误")
			return
		}
		n := b.captchaConf
		if n.Secret == "" {
			n.Secret = old.Secret // 不填就保留原来的
		}
		n.clamp()
		if n.Provider == "turnstile" && n.Enabled && (n.SiteKey == "" || n.Secret == "") {
			fail(w, 400, "TURNSTILE_KEYS_REQUIRED", "启用 Turnstile 需要填写 Site Key 和 Secret Key")
			return
		}
		// 开启，或在开启状态下换了验证服务 / Site Key：必须先测试通过
		if n.Enabled && (!old.Enabled || old.Provider != n.Provider || old.SiteKey != n.SiteKey || old.Secret != n.Secret) {
			tmu.Lock()
			t, ok := tickets[b.CaptchaEnableTicket]
			delete(tickets, b.CaptchaEnableTicket)
			tmu.Unlock()
			if !ok || time.Now().After(t.exp) || t.provider != n.Provider || (n.Provider == "turnstile" && t.siteKey != n.SiteKey) {
				fail(w, 400, "CAPTCHA_TEST_REQUIRED", "启用或修改开启状态的人机验证前，请先完成测试验证")
				return
			}
		}
		if err := s.store.SetSetting(settingCaptcha, n); err != nil {
			fail(w, 500, "INTERNAL", "保存失败")
			return
		}
		s.audit(r, "captcha_settings", map[string]any{"enabled": n.Enabled, "provider": n.Provider})
		okMsg(w, "人机验证配置已保存", n.view("db"))
	})
}
