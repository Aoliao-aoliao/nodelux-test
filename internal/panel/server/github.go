package server

// GitHub 登录（只做"绑定模式"）：管理员在后台填好 GitHub OAuth 应用、授权绑定自己的 GitHub 账号后，
// 登录页出现"使用 GitHub 登录"，只有绑定的那个 GitHub 账号能登录。
//   GET  /github/login?popup=1&rememberDevice=1  → {authUrl}
//   GET  /github/callback?code&state              → 弹窗页，postMessage 通知登录页 / 设置页
// 管理员开了两步验证时，默认信任 GitHub 的两步验证（可在后台关掉；关掉后 GitHub 登录不再绕过本面板的两步验证，需改用密码登录）。

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	settingGitHub   = "security.github"
	settingAuthOpts = "security.auth"
)

type githubConf struct {
	ClientID     string `json:"clientId"`
	ClientSecret string `json:"clientSecret"`
	BoundID      string `json:"boundId"`
	BoundLogin   string `json:"boundLogin"`
	Trust2FA     *bool  `json:"trust2fa,omitempty"`   // 默认信任
	Unverified   bool   `json:"unverified,omitempty"` // 改过应用配置、还没成功授权过一次：这期间密码登录保持可用
}

func (g githubConf) configured() bool { return g.ClientID != "" && g.ClientSecret != "" }
func (g githubConf) trust() bool      { return g.Trust2FA == nil || *g.Trust2FA }

// verified 用 used 这套应用配置授权成功过一次（期间配置又被改过就不算）
func (g *githubConf) verified(used githubConf) {
	if g.ClientID == used.ClientID && g.ClientSecret == used.ClientSecret {
		g.Unverified = false
	}
}

type authOpts struct {
	PasswordLoginDisabled bool `json:"passwordLoginDisabled"`
}

func (s *Server) githubConf() githubConf {
	var g githubConf
	_, _ = s.store.GetSetting(settingGitHub, &g)
	return g
}

func (s *Server) authOpts() authOpts {
	var o authOpts
	_, _ = s.store.GetSetting(settingAuthOpts, &o)
	return o
}

// githubLoginReady 登录页是否显示 GitHub 按钮
func (s *Server) githubLoginReady() bool {
	g := s.githubConf()
	return g.configured() && g.BoundID != ""
}

// passwordLoginOff 密码登录是否真的关着：GitHub 登不进来的时候自动恢复密码登录，防止锁死
func (s *Server) passwordLoginOff() bool {
	return s.authOpts().PasswordLoginDisabled && s.githubStuck() == ""
}

// githubStuck 只靠 GitHub 登录会进不来的原因；进得来返回空
func (s *Server) githubStuck() string {
	g := s.githubConf()
	switch {
	case !g.configured() || g.BoundID == "":
		return "还没有其他登录方式：先配置 GitHub 并授权绑定账号，才能关闭密码登录"
	case g.Unverified:
		return "GitHub 应用配置改过，还没确认能用：先重新授权绑定，才能关闭密码登录"
	case !g.trust() && s.hasTwoFA():
		return "开着两步验证、又没有信任 GitHub 的 2FA，用 GitHub 也登不进来：先打开「信任 GitHub 的 2FA」，才能关闭密码登录"
	}
	return ""
}

func (s *Server) hasTwoFA() bool {
	a, err := s.adminAuth()
	return err == nil && a.anyTwoFA()
}

var ghMu sync.Mutex // GitHub 设置「读取 → 修改 → 保存」串行

func (s *Server) updateGitHub(f func(g *githubConf)) error {
	ghMu.Lock()
	defer ghMu.Unlock()
	g := s.githubConf()
	f(&g)
	return s.store.SetSetting(settingGitHub, g)
}

func githubBase() (oauth, api string) {
	oauth, api = "https://github.com", "https://api.github.com"
	if v := os.Getenv("NODELUX_GITHUB_OAUTH_BASE"); v != "" { // 只给测试用
		oauth = strings.TrimRight(v, "/")
	}
	if v := os.Getenv("NODELUX_GITHUB_API_BASE"); v != "" {
		api = strings.TrimRight(v, "/")
	}
	return
}

func maskMiddle(v string) string {
	if len(v) <= 8 {
		return strings.Repeat("*", len(v))
	}
	return v[:4] + "****" + v[len(v)-4:]
}

var githubClientIDRe = regexp.MustCompile(`^[A-Za-z0-9._-]{8,64}$`)

type ghState struct {
	purpose  string // login / bind
	sessID   string // bind：发起绑定的会话
	remember bool
	popup    bool
	redirect string
	ip       string
	exp      time.Time
}

// githubLoginHTML 经典登录页里的 GitHub 按钮（login.js 认 #github-login）；关掉密码登录时隐藏密码表单
func (s *Server) githubLoginHTML() string {
	if !s.githubLoginReady() {
		return ""
	}
	out := `<div class="mt-4 space-y-3">
                <div class="flex items-center gap-3 text-xs text-theme-secondary"><span class="flex-1 border-t border-theme-light"></span><span>或</span><span class="flex-1 border-t border-theme-light"></span></div>
                <button type="button" id="github-login" class="flex items-center justify-center w-full px-4 py-2 rounded-md border border-theme-light text-theme-main hover:bg-theme-inner transition-colors">
                    <i class="ti ti-brand-github mr-2"></i><span>使用 GitHub 登录</span>
                </button>
            </div>`
	if s.passwordLoginOff() {
		out += `<style>#login-form>*:not(label){display:none!important}</style>`
	}
	return out
}

func (s *Server) githubRoutes(m *http.ServeMux, a func(string, http.HandlerFunc)) {
	var mu sync.Mutex
	states := map[string]ghState{}
	newState := func(st ghState) string {
		mu.Lock()
		defer mu.Unlock()
		evictOldest(states, st.ip, 20, 1000, func(v ghState) (string, time.Time) { return v.ip, v.exp })
		k := randHex(20)
		st.exp = time.Now().Add(10 * time.Minute)
		states[k] = st
		return k
	}
	takeState := func(k string) (ghState, bool) {
		mu.Lock()
		defer mu.Unlock()
		st, ok := states[k]
		delete(states, k) // 只能用一次
		return st, ok && time.Now().Before(st.exp)
	}
	authURL := func(r *http.Request, g githubConf, st ghState) string {
		st.redirect, st.ip = origin(r)+"/github/callback", limitKey(clientIP(r))
		o, _ := githubBase()
		q := url.Values{"client_id": {g.ClientID}, "redirect_uri": {st.redirect}, "scope": {"read:user user:email"},
			"state": {newState(st)}, "allow_signup": {"false"}}
		return o + "/login/oauth/authorize?" + q.Encode()
	}

	// ---------- 后台设置 ----------
	a("GET /api/admin/github/config", func(w http.ResponseWriter, r *http.Request) {
		g := s.githubConf()
		var cid any
		if g.ClientID != "" {
			cid = maskMiddle(g.ClientID)
		}
		legacyOK(w, map[string]any{"configured": g.configured(), "source": "db", "clientIdMasked": cid, "secretMasked": g.ClientSecret != "",
			"callbackUrlSuggested": origin(r) + "/github/callback", "requiredScopes": []string{"user:email"}})
	})
	a("POST /api/admin/github/config", func(w http.ResponseWriter, r *http.Request) {
		if s.needReauth(w, r) {
			return
		}
		var b struct{ ClientID, ClientSecret string }
		if readJSON(r, &b) != nil {
			legacyFail(w, 400, "BAD_REQUEST", "请求格式错误")
			return
		}
		b.ClientID, b.ClientSecret = strings.TrimSpace(b.ClientID), strings.TrimSpace(b.ClientSecret)
		if b.ClientSecret == "" { // 留空保持不变
			b.ClientSecret = s.githubConf().ClientSecret
		}
		if !githubClientIDRe.MatchString(b.ClientID) || len(b.ClientSecret) < 16 || len(b.ClientSecret) > 128 || strings.Contains(b.ClientSecret, "*") {
			legacyFail(w, 400, "INVALID_CONFIG", "Client ID 或 Client Secret 格式不对")
			return
		}
		off := s.passwordLoginOff()
		if err := s.updateGitHub(func(g *githubConf) {
			if g.ClientID != b.ClientID || g.ClientSecret != b.ClientSecret {
				g.ClientID, g.ClientSecret, g.Unverified = b.ClientID, b.ClientSecret, true
			}
		}); err != nil {
			legacyFail(w, 500, "INTERNAL", "保存失败")
			return
		}
		s.audit(r, "github_config", map[string]any{"clientId": maskMiddle(b.ClientID)})
		if off && !s.passwordLoginOff() { // 填错了也还能用密码进来
			legacyOK(w, "GitHub OAuth 配置已保存。密码登录先恢复，重新授权绑定成功后再关闭")
			return
		}
		legacyOK(w, "GitHub OAuth 配置已保存")
	})
	a("GET /api/admin/github/whitelist", func(w http.ResponseWriter, r *http.Request) {
		legacyOK(w, map[string]any{"allowedAccounts": []any{}, "allowedOrganizations": []any{}, "githubTrust2fa": s.githubConf().trust(),
			"timestamp": time.Now().UTC().Format(time.RFC3339)})
	})
	a("POST /api/admin/github/whitelist", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			GithubTrust2fa *bool `json:"githubTrust2fa"`
		}
		if readJSON(r, &b) != nil || b.GithubTrust2fa == nil {
			legacyFail(w, 400, "BAD_REQUEST", "请求格式错误")
			return
		}
		if *b.GithubTrust2fa && s.needReauth(w, r) { // 放宽要再验证；收紧不用
			return
		}
		if !*b.GithubTrust2fa && s.passwordLoginOff() && s.hasTwoFA() {
			legacyFail(w, 400, "PASSWORD_LOGIN_DISABLED", "密码登录已关闭，又开着两步验证，取消信任后会登不进来：先启用密码登录")
			return
		}
		if err := s.updateGitHub(func(g *githubConf) { g.Trust2FA = b.GithubTrust2fa }); err != nil {
			legacyFail(w, 500, "INTERNAL", "保存失败")
			return
		}
		s.audit(r, "github_trust2fa", map[string]any{"trust": *b.GithubTrust2fa})
		legacyOK(w, map[string]any{"githubTrust2fa": *b.GithubTrust2fa})
	})
	a("GET /api/admin/github/binding/status", func(w http.ResponseWriter, r *http.Request) {
		g := s.githubConf()
		var id, login any
		if g.BoundID != "" {
			id, login = g.BoundID, g.BoundLogin
		}
		legacyOK(w, map[string]any{"mode": "binding-only", "bound": g.BoundID != "", "githubId": id, "githubUsername": login})
	})
	a("GET /api/admin/github/bind/start", func(w http.ResponseWriter, r *http.Request) {
		g := s.githubConf()
		if !g.configured() {
			legacyFail(w, 400, "GITHUB_NOT_CONFIGURED", "请先保存 GitHub OAuth 配置")
			return
		}
		if s.needReauth(w, r) {
			return
		}
		legacyOK(w, map[string]any{"authUrl": authURL(r, g, ghState{purpose: "bind", sessID: s.currentSession(r).ID, popup: true})})
	})
	a("POST /api/admin/github/binding/unbind", func(w http.ResponseWriter, r *http.Request) {
		if s.passwordLoginOff() {
			legacyFail(w, 400, "PASSWORD_LOGIN_DISABLED", "密码登录已关闭，先开启密码登录再解绑，免得登不进来")
			return
		}
		old := ""
		if err := s.updateGitHub(func(g *githubConf) { old, g.BoundID, g.BoundLogin = g.BoundLogin, "", "" }); err != nil {
			legacyFail(w, 500, "INTERNAL", "保存失败")
			return
		}
		_ = s.store.DeleteSetting(settingAuthOpts) // 解绑后密码登录就是唯一方式，以后再绑定也不自动关掉
		s.audit(r, "github_unbind", map[string]any{"user": old})
		legacyOK(w, "已解绑")
	})

	// 登录方式：关闭密码登录（必须先绑好 GitHub）
	a("GET /api/admin/security/auth-settings", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, map[string]any{"success": true, "data": map[string]any{"passwordLoginDisabled": s.passwordLoginOff(),
			"allowLegacyMd5": false, "githubConfigured": s.githubConf().configured(), "githubMode": "binding-only"}})
	})
	a("POST /api/admin/security/auth-settings", func(w http.ResponseWriter, r *http.Request) {
		var b struct{ PasswordLoginDisabled bool }
		_ = readJSON(r, &b)
		if b.PasswordLoginDisabled {
			if why := s.githubStuck(); why != "" {
				fail(w, 400, "NO_OTHER_LOGIN", why)
				return
			}
			if s.needReauth(w, r) {
				return
			}
		}
		if err := s.store.SetSetting(settingAuthOpts, authOpts{PasswordLoginDisabled: b.PasswordLoginDisabled}); err != nil {
			fail(w, 500, "INTERNAL", "保存失败")
			return
		}
		s.audit(r, "password_login", map[string]any{"disabled": b.PasswordLoginDisabled})
		okMsg(w, "已保存", map[string]any{"passwordLoginDisabled": b.PasswordLoginDisabled})
	})

	// ---------- 登录 ----------
	m.HandleFunc("GET /github/login", s.requireEntry(func(w http.ResponseWriter, r *http.Request) {
		ip := clientIP(r)
		if !s.loginLimit.allow(ip) {
			legacyFail(w, 429, "TOO_MANY_ATTEMPTS", "尝试次数过多，请 10 分钟后再试")
			return
		}
		g := s.githubConf()
		if !g.configured() {
			legacyFail(w, 200, "GITHUB_NOT_CONFIGURED", "GitHub 登录未配置")
			return
		}
		q := r.URL.Query()
		legacyOK(w, map[string]any{"authUrl": authURL(r, g, ghState{purpose: "login", remember: q.Get("rememberDevice") == "1", popup: q.Get("popup") == "1"})})
	}))
	m.HandleFunc("GET /github/callback", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		st, ok := takeState(q.Get("state"))
		purpose := st.purpose
		if purpose == "" {
			purpose = "login"
		}
		done := func(okv bool, msg, user string) {
			msgType := "github:" + purpose + ":success"
			data := map[string]any{"type": msgType}
			if purpose == "bind" {
				data["bound"] = okv
				data["user"] = user
				if !okv {
					data["type"], data["error"] = "github:bind:failed", msg
				}
			} else if okv {
				data["redirectTo"] = "/admin/dashboard"
			} else {
				data["type"], data["message"] = "github:login:failed", msg
			}
			githubDonePage(w, data, okv, msg, purpose)
		}
		if !ok {
			done(false, "授权已过期或无效，请重新发起", "")
			return
		}
		if e := q.Get("error"); e != "" {
			done(false, "你在 GitHub 上取消了授权", "")
			return
		}
		g := s.githubConf()
		if !g.configured() {
			done(false, "GitHub 登录未配置", "")
			return
		}
		id, login, err := githubUser(g, q.Get("code"), st.redirect)
		if err != nil {
			s.log.Warn("GitHub 授权失败", "err", err)
			done(false, "向 GitHub 确认身份失败，请重试", "")
			return
		}
		ip := clientIP(r)
		if purpose == "bind" {
			sess := s.currentSession(r)
			if sess == nil || sess.ID != st.sessID || sess.Demo {
				done(false, "登录状态已变化，请回到后台重新绑定", "")
				return
			}
			if err := s.updateGitHub(func(c *githubConf) { c.BoundID, c.BoundLogin = id, login; c.verified(g) }); err != nil {
				done(false, saveText("保存失败"), "")
				return
			}
			s.audit(r, "github_bind", map[string]any{"user": login, "id": id})
			done(true, "", login)
			return
		}
		if g.BoundID == "" {
			done(false, "还没有绑定 GitHub 账号：先用密码登录，在后台「安全与访问 → 登录后台」里授权绑定", "")
			return
		}
		if id != g.BoundID {
			s.loginLimit.take(ip, loginMax)
			s.loginFailed(ip)
			s.audit(r, "github_login_denied", map[string]any{"user": login, "id": id})
			done(false, "这个 GitHub 账号（"+login+"）没有绑定本面板", "")
			return
		}
		au, err := s.adminAuth()
		if err != nil || au.PasswordHash == "" {
			done(false, "面板还没完成首次登录设置", "")
			return
		}
		if au.anyTwoFA() && !g.trust() && !s.trustedOK(r, au) {
			done(false, "本面板开启了两步验证，且没有设置信任 GitHub 的两步验证，请用密码登录", "")
			return
		}
		s.loginLimit.reset(ip)
		if err := s.startSession(w, r, st.remember); err != nil {
			done(false, "创建会话失败", "")
			return
		}
		if g.Unverified {
			_ = s.updateGitHub(func(c *githubConf) { c.verified(g) })
		}
		s.audit(r, "github_login", map[string]any{"user": login})
		done(true, "", login)
	})
}

// githubUser 用授权码换令牌，再读 GitHub 用户（id、用户名）
func githubUser(g githubConf, code, redirect string) (string, string, error) {
	if code == "" || len(code) > 256 {
		return "", "", fmt.Errorf("缺少授权码")
	}
	o, api := githubBase()
	c := &http.Client{Timeout: 10 * time.Second}
	form := url.Values{"client_id": {g.ClientID}, "client_secret": {g.ClientSecret}, "code": {code}, "redirect_uri": {redirect}}
	req, err := http.NewRequest(http.MethodPost, o+"/login/oauth/access_token", strings.NewReader(form.Encode()))
	if err != nil {
		return "", "", err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Accept", "application/json")
	res, err := c.Do(req)
	if err != nil {
		return "", "", err
	}
	var t struct {
		AccessToken string `json:"access_token"`
		Error       string `json:"error"`
	}
	b, _ := io.ReadAll(io.LimitReader(res.Body, 64<<10))
	res.Body.Close()
	if json.Unmarshal(b, &t) != nil || t.AccessToken == "" {
		return "", "", fmt.Errorf("换令牌失败：%s %s", res.Status, t.Error)
	}
	req, err = http.NewRequest(http.MethodGet, api+"/user", nil)
	if err != nil {
		return "", "", err
	}
	req.Header.Set("Authorization", "Bearer "+t.AccessToken)
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "nodelux-panel")
	res, err = c.Do(req)
	if err != nil {
		return "", "", err
	}
	defer res.Body.Close()
	var u struct {
		ID    int64  `json:"id"`
		Login string `json:"login"`
	}
	b, _ = io.ReadAll(io.LimitReader(res.Body, 256<<10))
	if res.StatusCode != 200 || json.Unmarshal(b, &u) != nil || u.ID <= 0 {
		return "", "", fmt.Errorf("读取用户失败：%s", res.Status)
	}
	return strconv.FormatInt(u.ID, 10), u.Login, nil
}

// githubDonePage 回调页：弹窗里通知原页面并关闭；没有原页面（新标签页）就直接跳转
func githubDonePage(w http.ResponseWriter, data map[string]any, ok bool, msg, purpose string) {
	j, _ := json.Marshal(data)
	js := strings.NewReplacer("<", `<`, ">", `>`, "&", `&`).Replace(string(j))
	title, body := "GitHub 登录成功", "登录成功，正在返回…"
	next := "/admin/dashboard"
	if purpose == "bind" {
		title, body, next = "GitHub 绑定成功", "绑定成功，可以关闭此窗口。", ""
	}
	if !ok {
		title, body, next = "GitHub 授权未完成", msg, ""
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	nj, _ := json.Marshal(next)
	fmt.Fprintf(w, `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>%s</title>
<style>body{font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:90vh;margin:0;color:#334155}p{max-width:360px;text-align:center;line-height:1.6;padding:0 16px}</style></head>
<body><p>%s</p><p><a href="/login">返回登录页</a></p><script>(function(){var d=%s,n=%s;try{if(window.opener&&!window.opener.closed){window.opener.postMessage(d,location.origin);setTimeout(function(){window.close()},300);return}}catch(e){}if(n)location.replace(n)})();</script></body></html>`,
		htmlEsc(title), htmlEsc(body), js, nj)
}

func htmlEsc(s string) string {
	return strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;", "'", "&#39;").Replace(s)
}
