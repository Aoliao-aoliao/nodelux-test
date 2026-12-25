package server

// 登录、救援、演示站：外面的服务坏了也要有办法进后台，数据库断开时说清楚原因，演示访客拿不到不该拿的。

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"nodelux/internal/panel/store"
)

// 选了「跳过验证」的，验证组件加载不出来、没有凭证时也能登录，但要面板自己也连不上 Cloudflare 才行。
func TestLoginWithoutCaptcha(t *testing.T) {
	s := testServer(t)
	s.capLogin = newCapStore()
	mustDo(t, s.saveAdminAuth(&AdminAuth{PasswordHash: hashPassword("right-pass")}))
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, `{"success":false,"error-codes":["invalid-input-response"]}`)
	}))
	defer up.Close()
	const down = "http://127.0.0.1:1"
	for _, c := range []struct{ name, provider, policy, verify, want string }{
		{"拒绝登录，Cloudflare 连不上", "turnstile", "fail-closed", down, "CAPTCHA_REQUIRED"},
		{"跳过验证，Cloudflare 连不上", "turnstile", "fail-open", down, ""},
		{"跳过验证，Cloudflare 其实连得上", "turnstile", "fail-open", up.URL, "CAPTCHA_REQUIRED"},
		{"自带的验证不靠外面的服务", "cap", "fail-open", down, "CAPTCHA_REQUIRED"},
	} {
		t.Setenv("NODELUX_TURNSTILE_VERIFY_URL", c.verify)
		set(t, s, settingCaptcha, captchaConf{Enabled: true, Provider: c.provider, FailurePolicy: c.policy, SiteKey: "k", Secret: "s"})
		r := do(s.handleLogin, "POST", "/login", `{"originalPassword":"right-pass"}`)
		if code, _ := r["errorCode"].(string); code != c.want || (r["status"] == float64(1)) != (c.want == "") {
			t.Errorf("%s：%v，应该是 %q", c.name, r, c.want)
		}
	}
}

// 救援和重置管理员都要关掉登录时的人机验证，填好的密钥留着。
func TestRescueCaptchaOff(t *testing.T) {
	s := testServer(t)
	for name, f := range map[string]func() error{
		"重置密码":   func() error { _, err := RescueSetPassword(s.store, "new-pass-1"); return err },
		"恢复登录入口": func() error { _, err := RescueLoginPathOff(s.store); return err },
		"关闭两步验证": func() error { return RescueDisable2FA(s.store) },
		"重置管理员":  func() error { return ResetAdmin(s.store) },
	} {
		set(t, s, settingCaptcha, captchaConf{Enabled: true, Provider: "turnstile", SiteKey: "k", Secret: "填好的"})
		if st := RescueStatus(s.store); !strings.Contains(st, "人机验证：开启") {
			t.Errorf("状态里要写明开着人机验证：%s", st)
		}
		mustDo(t, f())
		if c := s.captchaConf(); c.Enabled || CaptchaOn(s.store) || c.Secret != "填好的" || c.Provider != "turnstile" {
			t.Errorf("%s 以后：%+v", name, c)
		}
	}
	if st := RescueStatus(s.store); !strings.Contains(st, "人机验证：关闭") {
		t.Errorf("状态里要写明已关闭：%s", st)
	}
	mustDo(t, s.store.DeleteSetting(settingCaptcha))
	mustDo(t, RescueDisable2FA(s.store))
	if n := count(t, s, `SELECT COUNT(*) FROM settings WHERE k=?`, settingCaptcha); n != 0 {
		t.Error("没设过人机验证的不用写")
	}
}

// 数据库断开时用通行密钥、GitHub 登录：说数据库连不上，不能说成没设置过、还没完成首次登录。
func TestOtherLoginsDBDown(t *testing.T) {
	s := fullServer(t)
	mustDo(t, s.saveAdminAuth(&AdminAuth{PasswordHash: hashPassword("pass-123")}))
	mustDo(t, s.savePasskeys(passkeyStore{UserID: "u", Creds: []passkeyCred{{ID: "pk", Name: "x"}}}))
	set(t, s, settingGitHub, githubConf{ClientID: "client-123", ClientSecret: "b", BoundID: "1", BoundLogin: "alice"})
	h := s.Handler()
	call := func(method, path, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, "http://localhost"+path, strings.NewReader(body))
		r.Header.Set("Origin", "http://localhost")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	var out struct {
		Data struct {
			AuthURL string `json:"authUrl"`
		} `json:"data"`
	}
	mustDo(t, json.Unmarshal(call("GET", "/github/login", "").Body.Bytes(), &out))
	u, err := url.Parse(out.Data.AuthURL)
	mustDo(t, err)
	state := u.Query().Get("state")
	const pk = "/api/admin/v1/auth/passkey-login/"
	if w := call("POST", pk+"options", "{}"); w.Code != 200 || !strings.Contains(w.Body.String(), "challenge") || state == "" {
		t.Fatalf("平时应该能用：%d %s，GitHub 授权编号 %q", w.Code, w.Body, state)
	}
	s.accessConf()
	s.store.DB.Close()
	for _, c := range [][3]string{{"POST", pk + "options", "{}"}, {"POST", pk + "verify", `{"response":{"id":"pk","type":"public-key"}}`}, {"GET", "/github/login", ""}} {
		if w := call(c[0], c[1], c[2]); w.Code != 503 || !strings.Contains(w.Body.String(), dbDownText) {
			t.Errorf("%s %s：%d %s", c[0], c[1], w.Code, w.Body)
		}
	}
	if w := call("GET", "/github/callback?code=x&state="+state, ""); !strings.Contains(w.Body.String(), dbDownText) {
		t.Errorf("从 GitHub 回来时：%d %s", w.Code, w.Body)
	}
}

// 有人一直刷通行密钥登录：只挤掉他自己的，站长那边点到一半的还能用。
func TestPasskeyChalFlood(t *testing.T) {
	get := func(ip string) string {
		r := httptest.NewRequest("POST", "https://panel.example.com/", nil)
		r.RemoteAddr = ip + ":1"
		return newPasskeyChal(r, "login", "")
	}
	mine := get("203.0.113.5")
	for range 20000 {
		get("198.51.100.7")
	}
	if _, okC := takePasskeyChal(mine, "login", ""); !okC {
		t.Error("站长的登录被别人刷没了")
	}
	pkMu.Lock()
	defer pkMu.Unlock()
	if n := len(pkChals); n > 100 {
		t.Errorf("同一个来源留了 %d 条", n)
	}
}

// 只开了 Telegram 或邮件两步验证的：再验证身份时用不上，但不能说成没开。
func TestReauthTwoFactor(t *testing.T) {
	s := testServer(t)
	for _, c := range []struct {
		a       AdminAuth
		two     bool
		methods string
	}{
		{AdminAuth{PasswordHash: "x"}, false, "[password]"},
		{AdminAuth{PasswordHash: "x", TGEnabled: true}, true, "[password]"},
		{AdminAuth{PasswordHash: "x", MailEnabled: true}, true, "[password]"},
		{AdminAuth{PasswordHash: "x", TOTPEnabled: true}, true, "[password code]"},
	} {
		mustDo(t, s.saveAdminAuth(&c.a))
		if v := s.reauthView(); v["twoFactor"] != c.two || fmt.Sprint(v["methods"]) != c.methods {
			t.Errorf("%+v：%v", c.a, v)
		}
	}
	// 管理员资料没读出来：不知道开没开，不能说成没开
	mustDo(t, s.saveAdminAuth(&AdminAuth{PasswordHash: "x", TOTPEnabled: true}))
	withoutTable(t, s, "settings", func() {
		if v := s.reauthView(); v["twoFactor"] != nil || fmt.Sprint(v["methods"]) != "[password]" {
			t.Errorf("管理员资料没读出来时：%v", v)
		}
	})
	if v := s.reauthView(); v["twoFactor"] != true {
		t.Errorf("读得出来了：%v", v)
	}
}

// 关掉演示模式以后，以前进过演示后台的人不能变成站长；一直刷演示入口会被拦下，不影响正常登录的次数。
func TestDemoSessions(t *testing.T) {
	t.Setenv("NODELUX_DEMO", "1")
	e := newSecEnv(t, "public")
	w := e.do("GET", "/demo", "")
	if w.Code != 302 || len(w.Result().Cookies()) == 0 {
		t.Fatalf("进演示后台：%d %s", w.Code, w.Body)
	}
	who := func(r *http.Request) {
		for _, c := range w.Result().Cookies() {
			r.AddCookie(c)
		}
	}
	const page = "/api/admin/v1/servers/overview"
	if c := e.do("GET", page, "", who).Code; c != 200 {
		t.Fatalf("演示会话应该能看：%d", c)
	}
	last := 0
	for range 40 {
		last = e.do("GET", "/demo", "").Code
	}
	if last != 429 {
		t.Errorf("一直刷演示入口：%d，应该被拦下", last)
	}
	if n := count(t, e.s, `SELECT COUNT(*) FROM sessions WHERE demo=1`); n > 31 {
		t.Errorf("存了 %d 个演示登录", n)
	}
	if !e.s.loginLimit.allow("203.0.113.50") {
		t.Error("刷演示入口不能占用登录的次数")
	}
	t.Setenv("NODELUX_DEMO", "")
	if c := e.do("GET", page, "", who).Code; c != 401 {
		t.Errorf("关掉演示模式后，以前的演示登录还能用：%d", c)
	}
	if c := e.do("GET", page, "", e.asAdmin).Code; c != 200 {
		t.Errorf("站长不受影响：%d", c)
	}
}

// AI 工具调后台接口时，写进节点的面板地址要用 AI 连进来时的，不能是内部请求里的假地址。
func TestMCPOrigin(t *testing.T) {
	s := testServer(t)
	r := httptest.NewRequest("POST", "/x", nil)
	mc := &mcpCaller{CredKey: "token:1", Origin: "https://panel.example.net"}
	if got := s.reportURL(r.WithContext(context.WithValue(r.Context(), mcpCtxKey{}, mc)), &store.Server{SID: "a"}); got != mc.Origin {
		t.Errorf("让节点连的地址是 %s，应该是 %s", got, mc.Origin)
	}
	if got := origin(r); got != "http://example.com" {
		t.Errorf("平常打开后台的地址：%s", got)
	}
}

// 几个窗口同时改 WebDAV 的不同项：后存的不能把先存的冲掉。
func TestWebDAVEditsTogether(t *testing.T) {
	s := testServer(t)
	s.cfg.DataDir = s.store.Dir
	h := verified(t, s, s.saveSettings)
	set(t, s, "backup.webdav", webdavConfig{BaseURL: "https://dav.example.com", Username: "u", Password: "p", RootPath: "/a"})
	for i := range 20 {
		pass, root := fmt.Sprintf("p%d", i), fmt.Sprintf("/r%d", i)
		together(2, func(n int) {
			body := map[string]string{davKey + "password": pass}
			if n == 1 {
				body = map[string]string{davKey + "root_path": root}
			}
			b, _ := json.Marshal(body)
			if r := do(h, "POST", "/admin/setting", string(b)); r["_status"] != 200 {
				t.Errorf("保存：%v", r)
			}
		})
		if c := s.webdavCfg(); c.Password != pass || c.RootPath != root {
			t.Fatalf("第 %d 次：同时改密码和目录，只存下一个：%+v", i+1, c)
		}
	}
}
