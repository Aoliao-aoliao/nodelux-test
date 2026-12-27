package server

// 两步验证的 Telegram / 邮件验证码、登录策略（每次 / 仅新设备）、记住的浏览器、首选方式、备用码重新生成。

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"
)

const (
	trustCookie = "nodelux_td"
	trustTTL    = 30 * 24 * time.Hour
	chanCodeTTL = 5 * time.Minute
)

// trustedDev 一个"记住此设备"的浏览器；只存令牌的哈希。
type trustedDev struct {
	ID        string `json:"id"`
	Hash      string `json:"hash"`
	CreatedAt int64  `json:"createdAt"`
	LastUsed  int64  `json:"lastUsed"`
	ExpiresAt int64  `json:"expiresAt"`
	UA        string `json:"ua"`
	IP        string `json:"ip"`
}

// anyTwoFA 是否开了任一种两步验证。
func (a *AdminAuth) anyTwoFA() bool {
	return a != nil && (a.TOTPEnabled || a.TGEnabled || a.MailEnabled)
}

func (a *AdminAuth) methods() []string {
	m := []string{}
	if a.TGEnabled {
		m = append(m, "telegram")
	}
	if a.TOTPEnabled {
		m = append(m, "totp")
	}
	if a.MailEnabled {
		m = append(m, "email")
	}
	if len(a.BackupCodes) > 0 {
		m = append(m, "backup")
	}
	return m
}

func sixDigitCode() string {
	n, _ := rand.Int(rand.Reader, big.NewInt(1000000))
	return fmt.Sprintf("%06d", n.Int64())
}

func sha(s string) string { h := sha256.Sum256([]byte(s)); return hex.EncodeToString(h[:]) }

// sendChanCode 把验证码发到 Telegram 或邮箱。
func (s *Server) sendChanCode(ch, code, purpose string) error {
	if ok, _ := s.channelReady(ch); !ok {
		return fmt.Errorf("%s 通知渠道未就绪", map[string]string{"telegram": "Telegram", "email": "邮件"}[ch])
	}
	site, siteURL := s.site2()
	msg := outMsg{Icon: "🔐", Title: purpose + "验证码", Body: "验证码：" + code + "\n5 分钟内有效。\n\n如果不是你本人操作，请立即修改后台密码。",
		At: time.Now(), Site: site, SiteURL: siteURL}
	if ch == "telegram" {
		c := s.tgConf()
		var last error
		sent := 0
		for _, id := range privateChats(c.ChatIDs) {
			if err := s.sendTelegram(c, id, s.tgMessage(msg, "none", true).noKeys()); err != nil {
				last = err
			} else {
				sent++
			}
		}
		if sent == 0 && last == nil {
			return &sendErr{code: "NOTIFICATION_UNAVAILABLE", text: "Telegram 里只填了群或频道，验证码只能发到私聊"}
		}
		if sent == 0 {
			return last
		}
		return nil
	}
	c := s.emailConf()
	return s.sendEmail(c, c.DefaultTo, "["+site+"] "+purpose+"验证码", msg.text("none"))
}

// codeChannelWarning 两步验证正在用这个渠道、它现在却发不了验证码时的提醒；没问题返回空。
func (s *Server) codeChannelWarning(ch string) string {
	a, _ := s.adminAuth()
	if a == nil {
		return ""
	}
	on, ready, name := a.TGEnabled, s.tgPrivateReady(), " Telegram 私聊"
	if ch == "email" {
		on, name = a.MailEnabled, "邮件"
		ready, _ = s.channelReady("email")
	}
	if !on || ready {
		return ""
	}
	return "登录两步验证正在用" + name + "，现在这样会收不到登录验证码。请确认有备用码，或先换一种验证方式"
}

// askEnableTelegram 开启前先确认消息收得到：发一条带按钮的消息，点「是我」或输入验证码都行。
func (s *Server) askEnableTelegram(code, ip string) (nonce string, err error) {
	if ok, _ := s.channelReady("telegram"); !ok {
		return "", errors.New("Telegram 通知渠道未就绪")
	}
	if !s.tgPrivateReady() {
		return "", errors.New("Telegram 里只填了群或频道，登录确认只能发到私聊")
	}
	c := s.tgConf()
	s.tgPollSync(c)
	site, _ := s.site2()
	nonce = randHex(12)
	refs, err := s.tgAsk(c, "🔐 "+site+" 开启登录确认\n\nIP："+ip+"\n\n以后登录后台会把确认消息发到这里。\n点「是我」完成开启，或在后台输入验证码："+code+"（5 分钟内有效）。", nonce)
	if len(refs) == 0 {
		return "", err
	}
	return nonce, nil
}

// ---------- 记住的浏览器 ----------

func (s *Server) trustedOK(r *http.Request, a *AdminAuth) bool {
	ck, err := r.Cookie(trustCookie)
	if err != nil || a.LoginPolicy != "new_device" {
		return false
	}
	id, secret, okC := strings.Cut(ck.Value, ".")
	if !okC {
		return false
	}
	now := time.Now().Unix()
	for _, d := range a.Trusted {
		if d.ID == id && d.ExpiresAt > now && subtle.ConstantTimeCompare([]byte(d.Hash), []byte(sha(secret))) == 1 {
			s.touchTrusted(id, now)
			return true
		}
	}
	return false
}

// touchTrusted 记下最近使用时间。a 是核对密码之前读的，要重新读一遍再存，免得盖掉刚改的密码、备用码。
func (s *Server) touchTrusted(id string, now int64) {
	s.authMu.Lock()
	defer s.authMu.Unlock()
	a, err := s.adminAuth()
	if err != nil {
		return
	}
	for _, d := range a.Trusted {
		if d.ID == id {
			d.LastUsed = now
			_ = s.saveAdminAuth(a)
		}
	}
}

// rememberBrowser 要在拿着 authMu 时调用。
func (s *Server) rememberBrowser(w http.ResponseWriter, r *http.Request) {
	a, err := s.adminAuth()
	if err != nil || a.LoginPolicy != "new_device" {
		return
	}
	id, secret := randHex(8), randHex(24)
	now := time.Now()
	keep := a.Trusted[:0]
	for _, d := range a.Trusted {
		if d.ExpiresAt > now.Unix() {
			keep = append(keep, d)
		}
	}
	a.Trusted = append(keep, &trustedDev{ID: id, Hash: sha(secret), CreatedAt: now.Unix(), LastUsed: now.Unix(),
		ExpiresAt: now.Add(trustTTL).Unix(), UA: cutUTF8(r.UserAgent(), 160), IP: maskIP(clientIP(r))})
	if len(a.Trusted) > 20 {
		a.Trusted = a.Trusted[len(a.Trusted)-20:]
	}
	if s.saveAdminAuth(a) == nil {
		http.SetCookie(w, &http.Cookie{Name: trustCookie, Value: id + "." + secret, Path: "/", Expires: now.Add(trustTTL),
			HttpOnly: true, Secure: cookieSecure(r), SameSite: http.SameSiteLaxMode})
	}
}

// ---------- 登录时发码 ----------

// sendLoginCodes 登录要求两步验证时，给开着的 Telegram / 邮件发同一个验证码。返回发出去的渠道。
func (s *Server) sendLoginCodes(p *pending2FA, a *AdminAuth, only string) []string {
	defer guard(s.log, "发送验证码")
	var chs []string
	if a.TGEnabled && (only == "" || only == "telegram") {
		chs = append(chs, "telegram")
	}
	if a.MailEnabled && (only == "" || only == "email") {
		chs = append(chs, "email")
	}
	if len(chs) == 0 {
		return nil
	}
	code := sixDigitCode()
	s.tfMu.Lock()
	p.codeHash, p.codeExp, p.sentAt = sha(code), time.Now().Add(chanCodeTTL), time.Now()
	s.tfMu.Unlock()
	sent := []string{}
	for _, ch := range chs {
		okS := false
		if ch == "telegram" { // 带「是我 / 不是我」按钮
			okS = s.sendLoginTelegram(p, code)
		} else {
			okS = s.sendChanCode(ch, code, "后台登录") == nil
		}
		s.tfMu.Lock()
		if p.sendState == nil {
			p.sendState = map[string]string{}
		}
		p.sendState[ch] = "send_failed"
		if okS {
			p.sendState[ch] = "sent"
			sent = append(sent, ch)
		}
		s.tfMu.Unlock()
	}
	return sent
}

// ---------- 设置页接口 ----------

type chanEnable struct {
	hash  string
	exp   time.Time
	nonce string // Telegram 按钮编号
	state string // "" / ok / no
}

var (
	chanEnableMu sync.Mutex
	chanEnables  = map[string]*chanEnable{}
)

func newBackupCodes() (plain, hashed []string) {
	for range 8 {
		c := strings.ToUpper(randID(8))
		plain = append(plain, c[:4]+"-"+c[4:])
		hashed = append(hashed, hashPassword(c))
	}
	return
}

func (s *Server) secondFactorView(r *http.Request) map[string]any {
	a, _ := s.adminAuth()
	if a == nil {
		a = &AdminAuth{}
	}
	ch := func(name string, on bool) map[string]any {
		ready, _ := s.channelReady(name)
		if name == "telegram" {
			ready = s.tgPrivateReady()
		}
		reason := map[string]string{"telegram": "需先在通知设置中启用 Telegram 并填写私聊 Chat ID", "email": "需先在通知设置中配置邮件和收件人"}[name]
		m := map[string]any{"enabled": on, "available": ready, "deliverable": nil, "reason": nil}
		if !ready {
			m["reason"] = reason
			if on {
				m["deliverable"], m["reason"] = false, "通知渠道已不可用，验证码发不出去；可用其他方式或备用码登录"
			}
		} else if on {
			m["deliverable"] = true
		}
		return m
	}
	pol := a.LoginPolicy
	if pol != "new_device" {
		pol = "every"
	}
	devs := []map[string]any{}
	now := time.Now().Unix()
	if pol == "new_device" {
		for _, d := range a.Trusted {
			if d.ExpiresAt > now {
				devs = append(devs, map[string]any{"id": d.ID, "createdAt": d.CreatedAt * 1000, "lastUsedAt": d.LastUsed * 1000,
					"expiresAt": d.ExpiresAt * 1000, "userAgent": d.UA, "ip": d.IP})
			}
		}
	}
	var pref any
	if a.Preferred != "" {
		pref = a.Preferred
	}
	return map[string]any{"loginPolicy": pol, "preferredMethod": pref,
		"methods":    map[string]any{"totp": map[string]any{"enabled": a.TOTPEnabled}, "telegram": ch("telegram", a.TGEnabled), "email": ch("email", a.MailEnabled)},
		"anyEnabled": a.anyTwoFA(), "backupCodes": len(a.BackupCodes), "trustedDevices": devs, "passkeys": map[string]any{"count": len(s.passkeys().Creds)}}
}

func (s *Server) twoFactorChannelRoutes(a func(string, http.HandlerFunc)) {
	a("GET /api/admin/v1/auth/second-factor", func(w http.ResponseWriter, r *http.Request) {
		if s.readAuth(w) != nil {
			okMsg(w, "ok", s.secondFactorView(r))
		}
	})

	policy := func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			LoginPolicy string `json:"loginPolicy"`
		}
		_ = readJSON(r, &b)
		if b.LoginPolicy != "every" && b.LoginPolicy != "new_device" {
			fail(w, 400, "INVALID_POLICY", "登录验证策略无效")
			return
		}
		s.authMu.Lock()
		defer s.authMu.Unlock()
		au := s.readAuth(w)
		if au == nil {
			return
		}
		if !au.anyTwoFA() {
			fail(w, 400, "TWO_FACTOR_DISABLED", "需先开启任一验证方式")
			return
		}
		if s.needReauth(w, r) {
			return
		}
		au.LoginPolicy = b.LoginPolicy
		if b.LoginPolicy == "every" {
			au.Trusted = nil
		}
		if err := s.saveAdminAuth(au); err != nil {
			fail(w, 500, "INTERNAL", "保存失败", err)
			return
		}
		s.audit(r, "2fa_login_policy", map[string]any{"policy": b.LoginPolicy})
		okMsg(w, "已保存", s.secondFactorView(r))
	}
	a("PUT /api/admin/v1/auth/second-factor", policy)
	a("PATCH /api/admin/v1/auth/second-factor", policy)

	prefer := func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			PreferredMethod string `json:"preferredMethod"`
		}
		_ = readJSON(r, &b)
		s.authMu.Lock()
		defer s.authMu.Unlock()
		au := s.readAuth(w)
		if au == nil {
			return
		}
		if b.PreferredMethod != "" && !slices.Contains(au.methods(), b.PreferredMethod) && !(b.PreferredMethod == "passkey" && s.hasPasskeys()) {
			fail(w, 400, "METHOD_NOT_ENABLED", "该验证方式未开启")
			return
		}
		au.Preferred = b.PreferredMethod
		if err := s.saveAdminAuth(au); err != nil {
			fail(w, 500, "INTERNAL", "保存失败", err)
			return
		}
		okMsg(w, "已保存", s.secondFactorView(r))
	}
	a("PUT /api/admin/v1/auth/second-factor/preferred-method", prefer)
	a("PATCH /api/admin/v1/auth/second-factor/preferred-method", prefer)

	a("DELETE /api/admin/v1/auth/second-factor/trusted-devices", func(w http.ResponseWriter, r *http.Request) {
		s.authMu.Lock()
		defer s.authMu.Unlock()
		au := s.readAuth(w)
		if au == nil {
			return
		}
		au.Trusted = nil
		if err := s.saveAdminAuth(au); err != nil {
			fail(w, 500, "INTERNAL", "保存失败", err)
			return
		}
		http.SetCookie(w, &http.Cookie{Name: trustCookie, Value: "", Path: "/", MaxAge: -1, HttpOnly: true})
		s.audit(r, "2fa_trusted_cleared", nil)
		okMsg(w, "已清除", s.secondFactorView(r))
	})

	regen := func(w http.ResponseWriter, r *http.Request) {
		s.authMu.Lock()
		defer s.authMu.Unlock()
		au := s.readAuth(w)
		if au == nil {
			return
		}
		if !au.anyTwoFA() {
			fail(w, 400, "TWO_FACTOR_DISABLED", "需先开启任一验证方式")
			return
		}
		if s.needReauth(w, r) {
			return
		}
		plain, hashed := newBackupCodes()
		au.BackupCodes = hashed
		if err := s.saveAdminAuth(au); err != nil {
			fail(w, 500, "INTERNAL", "保存失败", err)
			return
		}
		s.audit(r, "2fa_backup_regenerated", nil)
		writeJSON(w, 200, map[string]any{"success": true, "message": "已生成新备用码", "backupCodes": plain, "data": map[string]any{"backupCodes": plain}})
	}
	a("POST /api/admin/v1/auth/second-factor/backup-codes/actions/regenerate", regen)
	a("POST /api/admin/2fa/regenerate-backup-codes", regen)

	chOK := func(w http.ResponseWriter, r *http.Request) string {
		ch := r.PathValue("method")
		if ch != "telegram" && ch != "email" {
			fail(w, 404, "NOT_FOUND", "不支持的验证方式")
			return ""
		}
		return ch
	}
	a("POST /api/admin/v1/auth/second-factor/{method}/actions/start-enable", func(w http.ResponseWriter, r *http.Request) {
		ch := chOK(w, r)
		if ch == "" {
			return
		}
		if s.needReauth(w, r) {
			return
		}
		code := sixDigitCode()
		p := &chanEnable{hash: sha(code), exp: time.Now().Add(chanCodeTTL)}
		var err error
		if ch == "telegram" {
			p.nonce, err = s.askEnableTelegram(code, clientIP(r))
		} else {
			err = s.sendChanCode(ch, code, "开启两步验证")
		}
		if err != nil {
			fail(w, 424, "SEND_FAILED", "验证码发送失败："+err.Error())
			return
		}
		chanEnableMu.Lock()
		chanEnables[ch] = p
		chanEnableMu.Unlock()
		if ch == "telegram" {
			s.tgPollEnsure()
		}
		okMsg(w, "验证码已发送", map[string]any{"state": "pending", "channel": ch, "expiresAt": time.Now().Add(chanCodeTTL).UTC().Format(time.RFC3339)})
	})
	a("POST /api/admin/v1/auth/second-factor/{method}/actions/confirm-enable", func(w http.ResponseWriter, r *http.Request) {
		ch := chOK(w, r)
		if ch == "" {
			return
		}
		var b struct {
			Code string `json:"code"`
		}
		_ = readJSON(r, &b)
		b.Code = strings.TrimSpace(b.Code)
		chanEnableMu.Lock()
		p := chanEnables[ch]
		live := p != nil && time.Now().Before(p.exp)
		good := live && (p.state == "ok" || p.state == "" && subtle.ConstantTimeCompare([]byte(p.hash), []byte(sha(b.Code))) == 1)
		state := "expired"
		if live && p.state == "no" {
			state = "denied"
		} else if live {
			state = "pending"
		}
		if good || state == "denied" {
			delete(chanEnables, ch)
		}
		chanEnableMu.Unlock()
		if !good && b.Code == "" { // 弹窗在等 Telegram 里点「是我」
			okMsg(w, "等待确认", map[string]any{"state": state, "channel": ch})
			return
		}
		if !good {
			fail(w, 400, "INVALID_CODE", "验证码不正确或已过期")
			return
		}
		s.authMu.Lock()
		defer s.authMu.Unlock()
		au := s.readAuth(w)
		if au == nil {
			return
		}
		first := !au.anyTwoFA()
		if ch == "telegram" {
			au.TGEnabled = true
		} else {
			au.MailEnabled = true
		}
		var plain []string
		if first || len(au.BackupCodes) == 0 {
			plain, au.BackupCodes = newBackupCodes()
		}
		if err := s.saveAdminAuth(au); err != nil {
			fail(w, 500, "INTERNAL", "保存失败", err)
			return
		}
		name := map[string]string{"telegram": "Telegram 验证码", "email": "邮件验证码"}[ch]
		s.audit(r, "2fa_enabled", map[string]any{"method": ch})
		s.securityEvent("twoFactorChange", "两步验证已开启", "后台已开启"+name+"（来自 "+clientIP(r)+"）")
		okMsg(w, "已开启", map[string]any{"state": "enabled", "backupCodes": plain})
	})
	a("POST /api/admin/v1/auth/second-factor/{method}/actions/disable", func(w http.ResponseWriter, r *http.Request) {
		ch := chOK(w, r)
		if ch == "" {
			return
		}
		if s.needReauth(w, r) {
			return
		}
		s.authMu.Lock()
		defer s.authMu.Unlock()
		au := s.readAuth(w)
		if au == nil {
			return
		}
		if ch == "telegram" {
			au.TGEnabled = false
		} else {
			au.MailEnabled = false
		}
		if !au.anyTwoFA() {
			au.BackupCodes, au.Trusted, au.Preferred = nil, nil, ""
		}
		if err := s.saveAdminAuth(au); err != nil {
			fail(w, 500, "INTERNAL", "保存失败", err)
			return
		}
		name := map[string]string{"telegram": "Telegram 验证码", "email": "邮件验证码"}[ch]
		s.audit(r, "2fa_disabled", map[string]any{"method": ch})
		s.securityEvent("twoFactorChange", "两步验证已关闭", "后台已关闭"+name+"（来自 "+clientIP(r)+"）")
		okMsg(w, "已关闭", s.secondFactorView(r))
	})
}

// ---------- 登录页：重发验证码 / 状态 ----------

func (s *Server) verify2FAChannelRoutes(m *http.ServeMux) {
	m.HandleFunc("POST /verify-2fa/send", s.requireEntry(func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			TempToken string `json:"tempToken"`
			Channel   string `json:"channel"`
		}
		_ = readJSON(r, &b)
		s.tfMu.Lock()
		p := s.tfPending[b.TempToken]
		valid := p != nil && p.tgState != "denied" && time.Now().Before(p.expires)
		wait := valid && time.Since(p.sentAt) < 30*time.Second
		if valid && !wait {
			p.sentAt = time.Now() // 先占住，同时点多次也只发一条
		}
		s.tfMu.Unlock()
		if !valid {
			legacyFail(w, 200, "TWO_FACTOR_EXPIRED", "验证已过期，请重新登录")
			return
		}
		if wait {
			legacyFail(w, 200, "TOO_FREQUENT", "发送太频繁，请 30 秒后再试")
			return
		}
		a, err := s.adminAuth()
		if err != nil {
			loginDown(w)
			return
		}
		if len(s.sendLoginCodes(p, a, b.Channel)) == 0 {
			legacyFail(w, 200, "SEND_FAILED", "验证码发送失败，可用其他方式或备用码登录")
			return
		}
		legacyOK(w, map[string]any{"sent": true})
	}))
	// 登录页轮询：Telegram 里点了「是我」就完成登录（tg_confirm.go）
	m.HandleFunc("POST /verify-2fa/status", s.requireEntry(s.verify2FAStatus))
}
