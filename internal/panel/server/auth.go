package server

import (
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/netip"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/pquerna/otp/totp"
	"golang.org/x/crypto/argon2"

	"nodelux/internal/panel/store"
)

const (
	sessionCookie   = "nodelux_sid"
	settingAuth     = "admin.auth"
	settingFirstKey = "admin.firstCode"
)

// AdminAuth 是唯一管理员的凭据（只有密码，没有用户名）。
type AdminAuth struct {
	PasswordHash string        `json:"passwordHash"`
	ForceChange  bool          `json:"forceChange"`
	TOTPSecret   string        `json:"totpSecret,omitempty"`
	TOTPEnabled  bool          `json:"totpEnabled"`
	TOTPPending  string        `json:"totpPending,omitempty"`  // 开启流程中尚未确认的密钥
	BackupCodes  []string      `json:"backupCodes,omitempty"`  // 哈希后的备用码
	LastTOTPStep int64         `json:"lastTotpStep,omitempty"` // 上次用过的动态码时间片，防止同一个码被重放
	TGEnabled    bool          `json:"tgEnabled,omitempty"`    // Telegram 验证码
	MailEnabled  bool          `json:"mailEnabled,omitempty"`  // 邮件验证码
	LoginPolicy  string        `json:"loginPolicy,omitempty"`  // every | new_device
	Preferred    string        `json:"preferred,omitempty"`    // 首选验证方式
	Trusted      []*trustedDev `json:"trusted,omitempty"`      // 记住的浏览器
	UpdatedAt    int64         `json:"updatedAt"`
}

type firstCode struct {
	Hash      string `json:"hash"`
	ExpiresAt int64  `json:"expiresAt"`
}

// ---------- 密码哈希（argon2id，OWASP 推荐参数：19MiB / 2 次 / 1 线程） ----------

const (
	argonMem  = 19 * 1024
	argonTime = 2
	argonPar  = 1
)

// 同时最多 2 个哈希在算，防止并发登录把小内存机器撑爆。
var hashSem = make(chan struct{}, 2)

func argonKey(pw string, salt []byte, mem, t uint32, par uint8) []byte {
	hashSem <- struct{}{}
	defer func() { <-hashSem }()
	return argon2.IDKey([]byte(pw), salt, t, mem, par, 32)
}

func hashPassword(pw string) string {
	salt := []byte(randHex(16))
	h := argonKey(pw, salt, argonMem, argonTime, argonPar)
	return fmt.Sprintf("argon2id$m=%d,t=%d,p=%d$%s$%s", argonMem, argonTime, argonPar, salt, base64.RawStdEncoding.EncodeToString(h))
}

func checkPassword(pw, enc string) bool {
	parts := strings.Split(enc, "$")
	if len(parts) != 4 || parts[0] != "argon2id" {
		return false
	}
	var mem, t uint32
	var par uint8
	if _, err := fmt.Sscanf(parts[1], "m=%d,t=%d,p=%d", &mem, &t, &par); err != nil || mem == 0 || mem > 256*1024 || t == 0 || par == 0 {
		return false
	}
	want, err := base64.RawStdEncoding.DecodeString(parts[3])
	if err != nil {
		return false
	}
	got := argonKey(pw, []byte(parts[2]), mem, t, par)
	return subtle.ConstantTimeCompare(got, want) == 1
}

func (s *Server) adminAuth() (*AdminAuth, error) {
	var a AdminAuth
	found, err := s.store.GetSetting(settingAuth, &a)
	if err != nil {
		return nil, err
	}
	if !found {
		return &AdminAuth{}, nil
	}
	return &a, nil
}

// readAuth 读出管理员信息；数据库暂时读不到就回 503、返回 nil。
func (s *Server) readAuth(w http.ResponseWriter) *AdminAuth {
	a, err := s.adminAuth()
	if err != nil {
		fail(w, 503, "DB_READ_FAILED", dbDownText)
		return nil
	}
	return a
}

func (s *Server) saveAdminAuth(a *AdminAuth) error {
	a.UpdatedAt = time.Now().Unix()
	return s.store.SetSetting(settingAuth, a)
}

// NewFirstLoginCode 生成首次登录码（命令行 `nodelux-panel login` 调用），30 分钟有效。
func NewFirstLoginCode(st *store.Store) (string, error) {
	code := strings.ToUpper(randID(4) + "-" + randID(4))
	err := st.SetSetting(settingFirstKey, firstCode{Hash: hashPassword(code), ExpiresAt: time.Now().Add(30 * time.Minute).Unix()})
	return code, err
}

// HasPassword 设过管理员密码没有；设过以后登录码就不能用了
func HasPassword(st *store.Store) bool {
	a, err := rescueAuth(st)
	return err == nil && a.PasswordHash != ""
}

// ResetAdmin 清空管理员密码和 2FA，回到首次登录状态。
func ResetAdmin(st *store.Store) error {
	if err := st.DeleteSetting(settingAuth); err != nil {
		return err
	}
	var g githubConf // 解除 GitHub 绑定，原来的账号不能再登录；应用配置留着，重新授权就能用
	if _, err := st.GetSetting(settingGitHub, &g); err != nil {
		return err
	}
	if g.BoundID != "" {
		g.BoundID, g.BoundLogin = "", ""
		if err := st.SetSetting(settingGitHub, g); err != nil {
			return err
		}
	}
	_ = st.DeleteSetting(settingAuthOpts) // 恢复密码登录
	_ = st.DeleteSetting(settingPasskeys) // 通行密钥也一起清掉
	_, _ = rescueSplitOff(st)             // 关闭前后台分离，防止域名配错进不了后台
	_ = RescueHTTPSOff(st)                // 关闭强制 HTTPS，证书坏了也能用 http 地址进来
	_ = rescueCaptchaOff(st)
	return st.DeleteAllSessions()
}

// ---------- 会话 ----------

func (s *Server) currentSession(r *http.Request) *store.Session {
	sess, _ := s.session(r)
	return sess
}

// session 当前登录会话，没登录返回 nil。数据库暂时读不到时返回错误，和没登录分开。
func (s *Server) session(r *http.Request) (*store.Session, error) {
	if mc := mcpCallerOf(r); mc != nil {
		return &store.Session{ID: "mcp:" + mc.CredKey, CSRF: "mcp-internal"}, nil
	}
	c, err := r.Cookie(sessionCookie)
	if err != nil || c.Value == "" {
		return nil, nil
	}
	sess, err := s.store.Session(c.Value)
	if errors.Is(err, store.ErrNotFound) {
		return nil, nil
	}
	if err == nil && sess.Demo && !demoEnabled() { // 演示模式关掉以后没有只读那一层拦着，以前进演示后台的人会变成站长
		return nil, nil
	}
	return sess, err
}

func (s *Server) startSession(w http.ResponseWriter, r *http.Request, remember bool, demo ...bool) error {
	ttl := 24 * time.Hour
	if remember {
		ttl = 30 * 24 * time.Hour
	}
	now := time.Now()
	sess := store.Session{ID: randHex(32), CSRF: randHex(32), CreatedAt: now.Unix(), ExpiresAt: now.Add(ttl).Unix(), Demo: len(demo) > 0 && demo[0]}
	if err := s.store.CreateSession(sess, clientIP(r), r.UserAgent()); err != nil {
		return err
	}
	if !sess.Demo { // 演示访客不算管理员登录
		s.loginSucceeded(clientIP(r))
		s.sawAdmin(r)
	}
	c := &http.Cookie{Name: sessionCookie, Value: sess.ID, Path: "/", HttpOnly: true, Secure: cookieSecure(r), SameSite: http.SameSiteLaxMode}
	if remember {
		c.MaxAge = int(ttl.Seconds())
	}
	http.SetCookie(w, c)
	return nil
}

func clearSessionCookie(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{Name: sessionCookie, Value: "", Path: "/", MaxAge: -1, HttpOnly: true, Secure: cookieSecure(r), SameSite: http.SameSiteLaxMode})
}

// ---------- 登录失败限速（按 IP，10 分钟内最多 10 次） ----------

type limiter struct {
	mu   sync.Mutex
	hits map[string][]time.Time
}

const (
	loginMax  = 10 // 每个 IP
	twoFAMax  = 20 // 两步验证码：全站合计，防止知道密码的人换着 IP 猜验证码
	twoFAKey  = "2fa:all"
	fwdMax    = 100 // 来源地址由转发头给出的密码登录：全站合计，见 spoofable
	fwdKey    = "fwd:all"
	passFwd   = "passfwd:all" // 站点口令同样，见 spoofable
	limitSpan = 10 * time.Minute
)

// spoofable 来源地址是转发头里写的，而且最近没有从这个地址登录过。
// 有的网络环境里面板看到的来源都是网关，转发头能伪造，每次换一个假地址就绕过了按 IP 的限制，所以这类登录再按全站合计限一次。
func (s *Server) spoofable(r *http.Request, ip string) bool {
	if ip == remoteHost(r) {
		return false
	}
	list, _ := s.store.ListSessions()
	return !slices.ContainsFunc(list, func(v store.SessionRow) bool { return !v.Demo && limitKey(v.IP) == limitKey(ip) })
}

// limitKey IPv6 按 /64 计：一个用户通常拿到整个 /64，按单个地址计等于没限制。key 可以带 "agent:" 这类前缀。
func limitKey(key string) string {
	pre, ip := "", key
	a, err := netip.ParseAddr(ip)
	if err != nil {
		i := strings.IndexByte(key, ':')
		if i < 0 {
			return key
		}
		pre, ip = key[:i+1], key[i+1:]
		if a, err = netip.ParseAddr(ip); err != nil {
			return key
		}
	}
	a = a.Unmap().WithZone("")
	if a.Is4() {
		return pre + a.String()
	}
	p, _ := a.Prefix(64)
	return pre + p.String()
}

// recent 取窗口内的记录（调用方持锁）
func (l *limiter) recent(key string) []time.Time {
	if l.hits == nil {
		l.hits = map[string][]time.Time{}
	}
	cut := time.Now().Add(-limitSpan)
	if len(l.hits) > 5000 { // 定期清掉过期的 IP，防止大量不同 IP 把内存撑大
		for k, ts := range l.hits {
			if len(ts) == 0 || !ts[len(ts)-1].After(cut) {
				delete(l.hits, k)
			}
		}
	}
	var keep []time.Time
	for _, t := range l.hits[key] {
		if t.After(cut) {
			keep = append(keep, t)
		}
	}
	if len(keep) == 0 {
		delete(l.hits, key)
	} else {
		l.hits[key] = keep
	}
	return keep
}

// allow 只查询是否还有次数，不计数。
func (l *limiter) allow(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	return len(l.recent(limitKey(key))) < loginMax
}

// take 查询并立即计一次（校验密码之前调用）：先计数再校验，同时发来的大量请求也绕不过去。
func (l *limiter) take(key string, max int) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	key = limitKey(key)
	keep := l.recent(key)
	if len(keep) >= max {
		return false
	}
	l.hits[key] = append(keep, time.Now())
	return true
}

// refund 退回一次 take（校验通过时）
func (l *limiter) refund(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	key = limitKey(key)
	if n := len(l.hits[key]); n > 1 {
		l.hits[key] = l.hits[key][:n-1]
	} else {
		delete(l.hits, key)
	}
}

func (l *limiter) reset(key string) {
	l.mu.Lock()
	delete(l.hits, limitKey(key))
	l.mu.Unlock()
}

// evictOldest 放新的一条之前腾位置：先清过期的；同一来源（ip）满 perIP 条时挤掉它自己最旧的，总数满 max 时挤掉全部里最旧的。
// 这样外人刷再多请求，也不会让别人登录不了。
func evictOldest[T any](m map[string]T, ip string, perIP, max int, info func(T) (string, time.Time)) {
	now, n := time.Now(), 0
	var mine, old string
	var mineAt, oldAt time.Time
	for k, v := range m {
		from, exp := info(v)
		if now.After(exp) {
			delete(m, k)
			continue
		}
		if old == "" || exp.Before(oldAt) {
			old, oldAt = k, exp
		}
		if from == ip {
			if n++; mine == "" || exp.Before(mineAt) {
				mine, mineAt = k, exp
			}
		}
	}
	if n >= perIP {
		delete(m, mine)
	} else if len(m) >= max {
		delete(m, old)
	}
}

// ---------- 两步验证临时票据 ----------

type pending2FA struct {
	remember    bool
	forceChange bool
	expires     time.Time
	tries       int
	codeHash    string // 发到 Telegram / 邮件的验证码
	codeExp     time.Time
	sentAt      time.Time
	ip, ua      string            // 发起登录的 IP 和浏览器（Telegram 确认消息里显示）
	tgNonce     string            // Telegram 一键确认按钮编号
	tgState     string            // "" / approved / denied
	tgMsgs      []tgMsgRef        // 已发出的确认消息
	sendState   map[string]string // 渠道 → sent / send_failed；没有就是还在发
}

func (s *Server) newTwoFactorTicket(remember, forceChange bool) (string, time.Time) {
	s.tfMu.Lock()
	defer s.tfMu.Unlock()
	now := time.Now()
	for k, v := range s.tfPending {
		if now.After(v.expires) {
			delete(s.tfPending, k)
		}
	}
	tok := randHex(24)
	exp := now.Add(5 * time.Minute)
	s.tfPending[tok] = &pending2FA{remember: remember, forceChange: forceChange, expires: exp}
	return tok, exp
}

// ---------- 接口 ----------

func (s *Server) loginView() map[string]any {
	a, err := s.adminAuth()
	mode := "form"
	if err == nil && a.PasswordHash == "" { // 数据库暂时读不到时不能当成第一次登录
		mode = "first-login"
	}
	resetCmd, demoEntry := "nlx reset-password", ""
	if demoEnabled() { // 演示站：给一键进后台的按钮，访客用不上重置命令
		resetCmd, demoEntry = "", "/demo"
	}
	return map[string]any{
		"mode":                  mode,
		"captcha":               s.loginCaptcha(),
		"passkeyHosts":          s.passkeyHosts(),
		"passwordLoginDisabled": s.passwordLoginOff(),
		"preferPasskey":         s.hasPasskeys(),
		"showGitHubButton":      s.githubLoginReady(),
		"showSendButton":        false,
		"forgotPassword":        false,
		"firstLoginGuide":       false,
		"firstLoginCommand":     "nlx login",
		"resetPasswordCommand":  resetCmd,
		"demoEntry":             demoEntry,
	}
}

// loginDown 登录时数据库读不到：说清楚原因，不能说成登录码无效、验证已过期。
func loginDown(w http.ResponseWriter) { legacyFail(w, 503, "AUTH_UNAVAILABLE", dbDownText) }

// POST /login {originalPassword, rememberDevice}
func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	if !sameOrigin(r) {
		legacyFail(w, 403, "ORIGIN_MISMATCH", "请求来源不一致")
		return
	}
	var req struct {
		Password string `json:"originalPassword"`
		Remember bool   `json:"rememberDevice"`
		Captcha  string `json:"captchaToken"`
	}
	if err := readJSON(r, &req); err != nil {
		legacyFail(w, 400, "BAD_REQUEST", "请求格式错误")
		return
	}
	ip := clientIP(r)
	if !s.loginLimit.allow(ip) {
		s.accountLocked(ip)
		legacyFail(w, 429, "TOO_MANY_ATTEMPTS", "尝试次数过多，请 10 分钟后再试")
		return
	}
	if s.passwordLoginOff() {
		legacyFail(w, 200, "PASSWORD_LOGIN_DISABLED", "密码登录已关闭，请使用 GitHub 登录")
		return
	}
	if c := s.captchaConf(); c.Enabled {
		if strings.TrimSpace(req.Captcha) == "" {
			if !s.captchaSkip(r.Context(), c, ip) {
				legacyFail(w, 200, "CAPTCHA_REQUIRED", "请先完成人机验证")
				return
			}
		} else if !s.captchaCheck(r.Context(), c, req.Captcha, ip, s.capLogin) {
			legacyFail(w, 200, "CAPTCHA_FAILED", "人机验证未通过或已过期，请重新验证")
			return
		}
	}
	if s.store.ReadFailed(settingAuthOpts, settingCaptcha) { // 不知道有没有关掉密码登录、要不要人机验证
		loginDown(w)
		return
	}
	if demoEnabled() && req.Password == demoPassword() {
		if !s.demoAllow(ip) {
			legacyFail(w, 429, "TOO_MANY_ATTEMPTS", "请求太频繁，请稍后再试")
			return
		}
		if err := s.startSession(w, r, false, true); err != nil {
			legacyFail(w, 500, "INTERNAL", "创建会话失败")
			return
		}
		legacyOK(w, map[string]any{"accessToken": "cookie", "forceChangePassword": false})
		return
	}
	a, err := s.adminAuth()
	if err != nil {
		loginDown(w)
		return
	}
	if a.PasswordHash == "" {
		legacyFail(w, 200, "FIRST_LOGIN_REQUIRED", "首次登录需使用登录码")
		return
	}
	if !s.loginLimit.take(ip, loginMax) {
		s.accountLocked(ip)
		legacyFail(w, 429, "TOO_MANY_ATTEMPTS", "尝试次数过多，请 10 分钟后再试")
		return
	}
	shared := s.spoofable(r, ip)
	if shared && !s.loginLimit.take(fwdKey, fwdMax) {
		s.loginLimit.refund(ip)
		s.accountLocked("")
		legacyFail(w, 429, "TOO_MANY_ATTEMPTS", "尝试次数过多，请 10 分钟后再试")
		return
	}
	if !checkPassword(req.Password, a.PasswordHash) {
		s.loginFailed(ip)
		legacyFail(w, 200, "INVALID_PASSWORD", "密码错误")
		return
	}
	if shared {
		s.loginLimit.refund(fwdKey)
	}
	if a.anyTwoFA() && !s.trustedOK(r, a) { // 次数等两步验证通过后才清零
		tok, exp := s.newTwoFactorTicket(req.Remember, a.ForceChange)
		s.tfMu.Lock()
		p := s.tfPending[tok]
		p.ip, p.ua = clientIP(r), r.UserAgent()
		s.tfMu.Unlock()
		if a.TGEnabled || a.MailEnabled {
			go s.sendLoginCodes(p, a, "")
		}
		auto := []string{} // 已经自动发出验证码的渠道，登录页切过去时不用再发
		if a.TGEnabled {
			auto = append(auto, "telegram")
		}
		if a.MailEnabled {
			auto = append(auto, "email")
		}
		ms := a.methods()
		primary := a.Preferred
		if !slices.Contains(ms, primary) {
			primary = ms[0]
		}
		pol := a.LoginPolicy
		if pol != "new_device" {
			pol = "every"
		}
		legacyOK(w, map[string]any{
			"requireTwoFactor": true, "tempToken": tok, "methods": ms, "primaryMethod": primary,
			"expiresAt": exp.UTC().Format(time.RFC3339), "rememberDevice": req.Remember, "loginPolicy": pol,
			"forceChangePassword": a.ForceChange, "preferredMethod": a.Preferred, "autoChannels": auto,
		})
		return
	}
	s.loginLimit.reset(ip)
	if err := s.startSession(w, r, req.Remember); err != nil {
		legacyFail(w, 500, "INTERNAL", "创建会话失败")
		return
	}
	legacyOK(w, map[string]any{"accessToken": "cookie", "forceChangePassword": a.ForceChange})
}

// POST /login/first-code {code, rememberDevice}
func (s *Server) handleFirstCode(w http.ResponseWriter, r *http.Request) {
	if !sameOrigin(r) {
		legacyFail(w, 403, "ORIGIN_MISMATCH", "请求来源不一致")
		return
	}
	var req struct {
		Code     string `json:"code"`
		Remember bool   `json:"rememberDevice"`
	}
	_ = readJSON(r, &req)
	s.authMu.Lock() // 登录码只能用一次
	defer s.authMu.Unlock()
	a, err := s.adminAuth()
	if err != nil {
		loginDown(w)
		return
	}
	if a.PasswordHash != "" {
		legacyFail(w, 200, "FIRST_LOGIN_CLOSED", "已设置密码，请用密码登录")
		return
	}
	ip := clientIP(r)
	if !s.loginLimit.take(ip, loginMax) {
		legacyFail(w, 429, "TOO_MANY_ATTEMPTS", "尝试次数过多，请 10 分钟后再试")
		return
	}
	var fc firstCode
	found, err := s.store.GetSetting(settingFirstKey, &fc)
	if err != nil {
		loginDown(w)
		return
	}
	code := strings.ToUpper(strings.TrimSpace(req.Code))
	if !found || time.Now().Unix() > fc.ExpiresAt || !checkPassword(code, fc.Hash) {
		legacyFail(w, 200, "INVALID_CODE", "登录码无效或已过期，请在服务器上重新执行 nlx login")
		return
	}
	s.loginLimit.reset(ip)
	_ = s.store.DeleteSetting(settingFirstKey)
	if err := s.startSession(w, r, req.Remember); err != nil {
		legacyFail(w, 500, "INTERNAL", "创建会话失败")
		return
	}
	legacyOK(w, map[string]any{"accessToken": "cookie", "forceChangePassword": true})
}

// POST /verify-2fa {tempToken, code, useBackupCode, rememberDevice}
func (s *Server) handleVerify2FA(w http.ResponseWriter, r *http.Request) {
	if !sameOrigin(r) {
		legacyFail(w, 403, "ORIGIN_MISMATCH", "请求来源不一致")
		return
	}
	var req struct {
		TempToken string `json:"tempToken"`
		Code      string `json:"code"`
		Backup    bool   `json:"useBackupCode"`
	}
	_ = readJSON(r, &req)
	s.tfMu.Lock()
	known := s.tfPending[req.TempToken] != nil
	s.tfMu.Unlock()
	ip := clientIP(r)
	if known { // 票据有效才计数，外人乱填票据不会占用全站次数
		if !s.loginLimit.take(ip, loginMax) {
			s.accountLocked(ip)
			legacyFail(w, 429, "TOO_MANY_ATTEMPTS", "尝试次数过多，请 10 分钟后再试")
			return
		}
		if !s.loginLimit.take(twoFAKey, twoFAMax) {
			s.accountLocked(ip)
			legacyFail(w, 429, "TOO_MANY_ATTEMPTS", "验证码错误次数过多，请 10 分钟后再试")
			return
		}
	}
	// 备用码、动态码、票据都只能用一次：读取、校验、保存要连着做完
	s.authMu.Lock()
	defer s.authMu.Unlock()
	s.tfMu.Lock()
	p := s.tfPending[req.TempToken]
	if p != nil {
		p.tries++
		if p.tries > 5 || time.Now().After(p.expires) || p.tgState == "denied" { // 在 Telegram 里点了「不是我」的，验证码也不能再用
			delete(s.tfPending, req.TempToken)
			p = nil
		}
	}
	s.tfMu.Unlock()
	if p == nil {
		legacyFail(w, 200, "TWO_FACTOR_EXPIRED", "验证已过期，请重新登录")
		return
	}
	a, err := s.adminAuth()
	if err != nil {
		loginDown(w)
		return
	}
	if !a.anyTwoFA() {
		legacyFail(w, 200, "TWO_FACTOR_EXPIRED", "验证已过期，请重新登录")
		return
	}
	code := strings.TrimSpace(req.Code)
	valid := false
	if req.Backup {
		if valid = useBackupCode(a, code); valid {
			if err := s.saveAdminAuth(a); err != nil { // 没存成就不算用过，不能放行
				legacyFail(w, 500, "INTERNAL", "保存失败，请重试")
				return
			}
		}
	} else {
		valid = a.TOTPEnabled && s.checkTOTP(a, code)
		if !valid && (a.TGEnabled || a.MailEnabled) { // Telegram / 邮件收到的验证码
			s.tfMu.Lock()
			valid = p.codeHash != "" && time.Now().Before(p.codeExp) && subtle.ConstantTimeCompare([]byte(p.codeHash), []byte(sha(code))) == 1
			s.tfMu.Unlock()
		}
	}
	if !valid {
		s.loginFailed(ip)
		legacyFail(w, 200, "INVALID_CODE", "验证码错误")
		return
	}
	s.loginLimit.reset(ip)
	s.loginLimit.refund(twoFAKey)
	s.tfMu.Lock()
	delete(s.tfPending, req.TempToken)
	s.tfMu.Unlock()
	if err := s.startSession(w, r, p.remember); err != nil {
		legacyFail(w, 500, "INTERNAL", "创建会话失败")
		return
	}
	if p.remember {
		s.rememberBrowser(w, r) // 仅新设备策略下，30 天内这个浏览器免两步验证
	}
	legacyOK(w, map[string]any{"accessToken": "cookie", "forceChangePassword": p.forceChange})
}

// useBackupCode 核对备用码，对的话从列表里去掉（调用方保存）。
func useBackupCode(a *AdminAuth, code string) bool {
	code = strings.ToUpper(strings.ReplaceAll(strings.TrimSpace(code), "-", ""))
	if code == "" {
		return false
	}
	for i, h := range a.BackupCodes {
		if checkPassword(code, h) {
			a.BackupCodes = append(a.BackupCodes[:i], a.BackupCodes[i+1:]...)
			return true
		}
	}
	return false
}

// GET /status — 登录页用来确认 Cookie 已生效。
func (s *Server) handleStatus(w http.ResponseWriter, r *http.Request) {
	in := s.currentSession(r) != nil
	legacyOK(w, map[string]any{"authenticated": in, "admin": in})
}

// POST /logout
func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	if sess := s.currentSession(r); sess != nil {
		_ = s.store.DeleteSession(sess.ID)
		s.dropSessionSecrets(sess.ID + "|") // 临时 SSH 密码、文件管理连接一起清掉
		s.audit(r, "logout", map[string]any{"method": "manual"})
	}
	clearSessionCookie(w, r)
	if r.Method == http.MethodGet {
		http.Redirect(w, r, "/", http.StatusFound)
		return
	}
	legacyOK(w, map[string]any{})
}

// POST /admin/change-password {currentPassword?, newPassword}
func (s *Server) handleChangePassword(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Current string          `json:"currentPassword"`
		Old     string          `json:"oldPassword"`
		New     string          `json:"newPassword"`
		Passkey json.RawMessage `json:"passkeyResponse"`
		MCP     bool            `json:"revokeMcp"` // 同时收回远程 MCP 授权
	}
	_ = readJSON(r, &req)
	if len(req.New) < 8 {
		legacyFail(w, 200, "WEAK_PASSWORD", "新密码至少 8 位")
		return
	}
	key := s.identityKey(r)
	if !s.loginLimit.take(key, loginMax) {
		legacyFail(w, 429, "TOO_MANY_ATTEMPTS", "尝试次数过多，请 10 分钟后再试")
		return
	}
	s.authMu.Lock()
	defer s.authMu.Unlock()
	a, err := s.adminAuth()
	if err != nil {
		legacyFail(w, 500, "INTERNAL", "读取账户失败")
		return
	}
	cur := req.Current
	if cur == "" {
		cur = req.Old
	}
	if len(req.Passkey) > 0 && string(req.Passkey) != "null" && a.PasswordHash != "" && !a.ForceChange {
		// 用通行密钥代替当前密码（挑战值来自 reauth/passkey/options）
		var pr pkResponse
		if json.Unmarshal(req.Passkey, &pr) != nil {
			legacyFail(w, 400, "BAD_REQUEST", "请求格式错误")
			return
		}
		sess := s.currentSession(r)
		if sess == nil {
			legacyFail(w, 401, "AUTH_REQUIRED", "未登录")
			return
		}
		if _, err := s.passkeyAssert("reauth", sess.ID, pr); err != nil {
			legacyFail(w, 200, "PASSKEY_INVALID", "通行密钥验证未通过："+err.Error())
			return
		}
	} else if a.PasswordHash != "" && !a.ForceChange && !checkPassword(cur, a.PasswordHash) {
		legacyFail(w, 200, "INVALID_PASSWORD", "当前密码错误")
		return
	}
	a.PasswordHash = hashPassword(req.New)
	a.ForceChange = false
	if err := s.saveAdminAuth(a); err != nil {
		legacyFail(w, 500, "INTERNAL", "保存失败")
		return
	}
	s.loginLimit.reset(key)
	s.audit(r, "password_changed", nil)
	// 改密码后所有会话失效
	_ = s.store.DeleteAllSessions()
	s.dropSessionSecretsExcept("")
	clearSessionCookie(w, r)
	msg := "密码已修改，所有登录会话已失效，需用新密码重新登录"
	if req.MCP {
		if s.mcpRevokeAll() {
			msg += "；远程 MCP 授权已全部收回"
		} else {
			msg += "；远程 MCP 授权没有收回成功，登录后请到「安全与访问 → 远程操作」里收回"
		}
		s.audit(r, "revoke_all", map[string]any{"items": []string{"mcp"}, "username": "admin"})
	}
	writeJSON(w, 200, map[string]any{"status": 1, "code": 1, "success": true, "message": msg, "data": map[string]any{"changed": true}})
}

// checkTOTP 校验动态码（允许前后 30 秒误差），同一时间片的码只能用一次。
func (s *Server) checkTOTP(a *AdminAuth, code string) bool {
	now := time.Now()
	for _, off := range []int64{0, -1, 1} {
		t := now.Add(time.Duration(off*30) * time.Second)
		step := t.Unix() / 30
		if step <= a.LastTOTPStep {
			continue
		}
		want, err := totp.GenerateCodeCustom(a.TOTPSecret, t, totp.ValidateOpts{Period: 30, Digits: 6, Algorithm: 0})
		if err == nil && subtle.ConstantTimeCompare([]byte(want), []byte(code)) == 1 {
			a.LastTOTPStep = step
			_ = s.saveAdminAuth(a)
			return true
		}
	}
	return false
}
