package server

import (
	"bytes"
	"encoding/json"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

func mustDo(t testing.TB, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

// setAccessConf 改访问设置；测试结束后清掉缓存，不影响别的测试。
func setAccessConf(t *testing.T, s *Server, f func(c *accessConf)) {
	t.Helper()
	t.Cleanup(dropAccessCache)
	c := s.accessConf()
	f(&c)
	mustDo(t, s.saveAccess(c))
}

func dropAccessCache() {
	accMu.Lock()
	accCache = nil
	accMu.Unlock()
}

func gate204() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(204) })
}

// 口令、私有模式下，外部消息、插件页面的资源、恢复进度、登录状态这些地址不能拦
func TestGateOpen(t *testing.T) {
	s := fullServer(t)
	setAccessConf(t, s, func(c *accessConf) { c.Mode = "private" })
	gate := s.accessGate(gate204())
	for p, want := range map[string]bool{
		"/api/inbound/tok": true, "/_plugin/ddns/abc/ui/index.js": true, "/plugin-ui-sdk/v1/kit.css": true,
		"/api/db/restore-status": true, "/me": true, "/login": true, "/api/agent/ws": true,
		"/": false, "/api/allnode_status": false, "/api/inboundx": false, "/stats/a": false, "/ws/stats": false,
	} {
		w := httptest.NewRecorder()
		gate.ServeHTTP(w, httptest.NewRequest("GET", p, nil))
		if got := w.Code == 204; got != want {
			t.Errorf("私有模式下没登录访问 %s：%v，应该是 %v", p, got, want)
		}
	}
}

// 访问设置读不出来时不能当成公开，也不能把临时的结果存回去
func TestAccessUnreadable(t *testing.T) {
	s := fullServer(t)
	t.Cleanup(dropAccessCache)
	_, err := s.store.DB.Exec(`INSERT INTO settings(k,v) VALUES('access.control','{bad')`)
	mustDo(t, err)
	c := s.accessConf()
	if c.Mode != "private" {
		t.Fatalf("内容坏了：%s", c.Mode)
	}
	c.Mode = "public" // 内容坏了，管理员可以重新设置
	mustDo(t, s.saveAccess(c))
	if c = s.accessConf(); c.Mode != "public" || c.Secret == "" {
		t.Fatalf("重新设置后：%+v", c)
	}
	dropAccessCache()
	_ = s.store.DB.Close()
	if c = s.accessConf(); c.Mode != "private" || s.saveAccess(c) == nil {
		t.Error("数据库读不出来：应该按私有处理，并且不让保存")
	}
}

// 存着的口令解不开（换过 ssh.key）时要明说，不能放行再跳回口令页
func TestPassphraseUnreadable(t *testing.T) {
	s := fullServer(t)
	s.cfg.DataDir = t.TempDir()
	setAccessConf(t, s, func(c *accessConf) { c.Mode, c.Passphrase = "passphrase", "v1:AAAA" })
	m := http.NewServeMux()
	s.accessRoutes(m, func(string, http.HandlerFunc) {})
	w := httptest.NewRecorder()
	m.ServeHTTP(w, httptest.NewRequest("POST", "/api/site-access/validate-passphrase", strings.NewReader(`{"passphrase":"x","returnTo":"/"}`)))
	if w.Code != 409 || !strings.Contains(w.Body.String(), "PASSPHRASE_UNREADABLE") {
		t.Errorf("%d %s", w.Code, w.Body)
	}
}

func TestForceHTTPS(t *testing.T) {
	s := testServer(t)
	t.Cleanup(func() { httpSecCur.Store(nil); httpSecAt.Store(0) })
	mustDo(t, s.store.SetSetting(settingHTTPSec, httpSec{ForceHTTPS: true}))
	s.loadSecurity()
	h := s.securityHeaders(gate204())
	get := func(p, host, from string) int {
		r := httptest.NewRequest("GET", p, nil)
		r.Host, r.RemoteAddr = host, from
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w.Code
	}
	const out, dom = "9.9.9.9:1", "panel.example.com"
	for _, c := range []struct {
		p, host, from string
		want          int
	}{
		{"/", dom, out, http.StatusTemporaryRedirect},
		{"/api/inbound/tok", dom, out, 204}, {"/api/agent/ws", dom, out, 204}, {"/health", dom, out, 204},
		{"/login", "127.0.0.1:8080", "127.0.0.1:1", 204}, // 从服务器本机直连
	} {
		if got := get(c.p, c.host, c.from); got != c.want {
			t.Errorf("%s（%s）：%d，应该是 %d", c.p, c.host, got, c.want)
		}
	}
	mustDo(t, RescueHTTPSOff(s.store))
	httpSecAt.Store(0) // 过了几秒
	if got := get("/", dom, out); got != 204 {
		t.Errorf("救援关掉强制 HTTPS 后：%d", got)
	}
}

func TestAdminHidden(t *testing.T) {
	s := testServer(t)
	t.Cleanup(func() { splitCache.Store(nil) })
	for _, c := range []struct {
		hostOnly       bool
		host, fwd      string
		hidden, direct bool
	}{
		{true, "admin.example.com", "", false, false},
		{true, "www.example.com", "admin.example.com", true, false},
		{true, "x.example.com", "admin.example.com", true, false},
		{false, "admin.example.com", "", false, false},
		{false, "127.0.0.1:8080", "admin.example.com", false, false}, // 反代改写了 Host
		{false, "www.example.com", "admin.example.com", true, false}, // 访客自己加的头
		{false, "www.example.com", "", true, false},
		{true, "127.0.0.1:8080", "", false, true}, // SSH 隧道
	} {
		mustDo(t, s.saveSplit(domainSplit{Enabled: true, PublicDomain: "www.example.com", AdminDomain: "admin.example.com", HostOnly: c.hostOnly}))
		r := httptest.NewRequest("GET", "/login", nil)
		r.Host, r.RemoteAddr = c.host, "127.0.0.1:1"
		if !c.direct {
			r.Header.Set("X-Forwarded-For", "9.9.9.9")
		}
		if c.fwd != "" {
			r.Header.Set("X-Forwarded-Host", c.fwd)
		}
		if got := s.adminHidden(r); got != c.hidden {
			t.Errorf("%+v：%v", c, got)
		}
	}
}

// GitHub 登不进来的时候，密码登录要自动恢复
func TestPasswordLoginOff(t *testing.T) {
	s := testServer(t)
	no := false
	for _, c := range []struct {
		name       string
		g          githubConf
		twoFA, off bool
	}{
		{"绑好了", githubConf{ClientID: "a", ClientSecret: "b", BoundID: "1"}, false, true},
		{"没绑定", githubConf{ClientID: "a", ClientSecret: "b"}, false, false},
		{"改过配置还没授权成功", githubConf{ClientID: "a", ClientSecret: "b", BoundID: "1", Unverified: true}, false, false},
		{"开着两步验证，信任 GitHub", githubConf{ClientID: "a", ClientSecret: "b", BoundID: "1"}, true, true},
		{"开着两步验证，不信任 GitHub", githubConf{ClientID: "a", ClientSecret: "b", BoundID: "1", Trust2FA: &no}, true, false},
		{"没开两步验证，不信任 GitHub", githubConf{ClientID: "a", ClientSecret: "b", BoundID: "1", Trust2FA: &no}, false, true},
	} {
		mustDo(t, s.store.SetSetting(settingGitHub, c.g))
		mustDo(t, s.store.SetSetting(settingAuthOpts, authOpts{PasswordLoginDisabled: true}))
		mustDo(t, s.saveAdminAuth(&AdminAuth{TOTPEnabled: c.twoFA}))
		if got := s.passwordLoginOff(); got != c.off {
			t.Errorf("%s：密码登录关着 = %v，应该是 %v", c.name, got, c.off)
		}
	}
	g := githubConf{ClientID: "a", ClientSecret: "new", Unverified: true}
	if g.verified(githubConf{ClientID: "a", ClientSecret: "old"}); !g.Unverified {
		t.Error("用旧配置授权成功，不能说明新配置能用")
	}
	if g.verified(githubConf{ClientID: "a", ClientSecret: "new"}); g.Unverified {
		t.Error("用新配置授权成功后应该恢复正常")
	}
}

func TestEvictOldest(t *testing.T) {
	type item struct {
		ip  string
		exp time.Time
	}
	m, now := map[string]item{}, time.Now()
	add := func(k, ip string, sec int) {
		evictOldest(m, ip, 3, 5, func(v item) (string, time.Time) { return v.ip, v.exp })
		m[k] = item{ip, now.Add(time.Duration(sec) * time.Second)}
	}
	add("过期的", "a", -1)
	add("我", "me", 60)
	for i := range 10 {
		add("刷"+strconv.Itoa(i), "evil", 61+i)
	}
	if _, okMe := m["我"]; !okMe || len(m) != 4 {
		t.Errorf("一个来源刷再多，只挤掉它自己的：%v", m)
	}
	for i := range 10 {
		add("多"+strconv.Itoa(i), "ip"+strconv.Itoa(i), 100+i)
	}
	if _, okNew := m["多9"]; !okNew || len(m) != 5 {
		t.Errorf("总数满了去掉最旧的：%v", m)
	}
}

// 库里不存能直接登录的会话编号；以前明文存的，升级后不用重新登录
func TestSessionHashed(t *testing.T) {
	dir := t.TempDir()
	st, err := store.Open(dir)
	mustDo(t, err)
	exp := time.Now().Add(time.Hour).Unix()
	mustDo(t, st.CreateSession(store.Session{ID: "raw", CSRF: "c", ExpiresAt: exp}, "", ""))
	v, err := st.Session("raw")
	mustDo(t, err)
	if v.ID == "raw" || !st.SessionOK(v.ID) {
		t.Errorf("库里的编号：%s", v.ID)
	}
	if _, err := st.Session(v.ID); err == nil {
		t.Error("拿库里的编号不能登录")
	}
	_, err = st.DB.Exec(`INSERT INTO sessions(id,csrf,created_at,expires_at) VALUES('old','c',0,?)`, exp)
	mustDo(t, err)
	mustDo(t, st.DB.Close())
	st, err = store.Open(dir)
	mustDo(t, err)
	defer st.DB.Close()
	for _, raw := range []string{"raw", "old"} {
		if v, err := st.Session(raw); err != nil || v.ID == raw {
			t.Errorf("重新打开后 %s 应该还能用，并且不是明文：%+v %v", raw, v, err)
		}
	}
	mustDo(t, st.DeleteSession(v.ID))
	if st.SessionOK(v.ID) {
		t.Error("踢出后应该失效")
	}
}

// 实时连接的复查：退出登录、切到私有模式后要断开
func TestWSRecheck(t *testing.T) {
	s := fullServer(t)
	s.tickets = map[string]wsTicket{}
	setAccessConf(t, s, func(c *accessConf) { c.Mode = "public" })
	mustDo(t, s.store.CreateSession(store.Session{ID: "raw", CSRF: "c", ExpiresAt: time.Now().Add(time.Hour).Unix()}, "", ""))
	adm := httptest.NewRequest("GET", "/ws/stats", nil)
	adm.AddCookie(&http.Cookie{Name: sessionCookie, Value: "raw"})
	id := s.wsSession(adm)
	tk := s.issueTicket(id)
	byTicket := httptest.NewRequest("GET", "/ws/stats?ds_ws_ticket="+tk, nil)
	if id == "" || s.wsSession(byTicket) != id || s.wsSession(byTicket) != "" {
		t.Error("凭证只能用一次，而且算在要它的那个会话上")
	}
	guest := httptest.NewRequest("GET", "/ws/stats", nil)
	if s.wsSession(guest) != "" || !s.wsStillOK(guest, "") || !s.wsStillOK(adm, id) {
		t.Error("公开模式、会话有效时不该断开")
	}
	mustDo(t, s.store.DeleteAllSessions())
	setAccessConf(t, s, func(c *accessConf) { c.Mode = "private" })
	if s.wsStillOK(guest, "") || s.wsStillOK(adm, id) {
		t.Error("退出登录、切到私有模式后应该断开")
	}
}

// 访客看不到磁盘设备名、网卡名、只有私有节点在用的分组；关掉节点详情后，首页只给卡片上要显示的数据
func TestGuestData(t *testing.T) {
	s := fullServer(t)
	setPersonalization(t, s, map[string]any{})
	raw := func(v any) string { b, _ := json.Marshal(v); return string(b) }
	disk := protocol.DiskItem{Device: "/dev/vda1", Mount: "/data"}
	st := protocol.Stat{Disks: []protocol.DiskItem{disk}, DisksDisplay: []protocol.DiskDisplay{{Device: "/dev/vda1", Mount: "/data", Raw: &disk}}}
	st.CPU.Model, st.Host.KernelVersion = "EPYC", "6.1.0"
	st.Net.DeviceSelection = &protocol.DeviceSelection{Source: "manual", Selected: "eth0,wg"}
	saveNode(t, s, &store.Server{SID: "a", Status: 1, GroupIDs: []string{"g1"}})
	saveNode(t, s, &store.Server{SID: "b", Status: 2, GroupIDs: []string{"g2"}})
	s.hub.Update("a", st, 2000)

	pub := raw(s.buildFrame(false, false))
	if strings.Contains(pub, "vda1") || strings.Contains(pub, "eth0") || !strings.Contains(pub, `"et***,**"`) || !strings.Contains(pub, "/data") {
		t.Errorf("访客：%s", pub)
	}
	if adm := raw(s.buildFrame(true, false)); !strings.Contains(adm, "/dev/vda1") || !strings.Contains(adm, "eth0,wg") {
		t.Errorf("管理员看到的不能少：%s", adm)
	}
	if u := usedGroups(s.nqNodes(false)); !u["default"] || !u["g1"] || u["g2"] {
		t.Errorf("访客能知道的分组：%v", u)
	}
	setPersonalization(t, s, map[string]any{"nodeDetail": map[string]any{"guestVisible": false}})
	if pub = raw(s.buildFrame(false, false)); strings.Contains(pub, "/data") || strings.Contains(pub, "6.1.0") || !strings.Contains(pub, "EPYC") {
		t.Errorf("关掉节点详情后：%s", pub)
	}
}

// 换着假的来源地址猜密码，会撞上全站合计的次数；最近登录过的地址不受影响
func TestSpoofedLogin(t *testing.T) {
	s := testServer(t)
	mustDo(t, s.saveAdminAuth(&AdminAuth{PasswordHash: hashPassword("right-pass")}))
	login := func(from string) int {
		r := httptest.NewRequest("POST", "/login", strings.NewReader(`{"originalPassword":"right-pass"}`))
		r.RemoteAddr = "172.18.0.1:1"
		if from != "" {
			r.Header.Set("X-Forwarded-For", from)
		}
		w := httptest.NewRecorder()
		s.handleLogin(w, r)
		return w.Code
	}
	for range fwdMax - 1 {
		s.loginLimit.take(fwdKey, fwdMax)
	}
	if c := login("9.9.9.9"); c != 200 || len(s.loginLimit.hits[fwdKey]) != fwdMax-1 {
		t.Errorf("还有次数时能登录，登录成功不占次数：%d", c)
	}
	s.loginLimit.take(fwdKey, fwdMax)
	for from, want := range map[string]int{"8.8.8.8": 429, "9.9.9.9": 200, "": 200} {
		if c := login(from); c != want {
			t.Errorf("全站次数用完后，从 %q 登录：%d，应该是 %d", from, c, want)
		}
	}
}

// SSH 凭据加密状态：存了几台、几台解不开
func TestSSHEncryptionStatus(t *testing.T) {
	s := testServer(t)
	s.cfg.DataDir = t.TempDir()
	good, err := s.seal("x")
	mustDo(t, err)
	for sid, pw := range map[string]string{"a": good, "b": "v1:AAAA", "c": ""} {
		_, err = s.store.DB.Exec(`INSERT INTO ssh_credentials(sid,password,updated_at) VALUES(?,?,0)`, sid, pw)
		mustDo(t, err)
	}
	m := http.NewServeMux()
	s.securityExtraRoutes(func(p string, h http.HandlerFunc) { m.HandleFunc(p, h) })
	w := httptest.NewRecorder()
	m.ServeHTTP(w, httptest.NewRequest("GET", "/api/admin/security/ssh-encryption/status", nil))
	if b := w.Body.String(); !strings.Contains(b, `"withSsh":2`) || !strings.Contains(b, `"broken":1`) {
		t.Error(b)
	}
}

// 密钥文件：没有就生成；在但读不出来时报错，不能盖掉；内容坏了先留着原件再生成。
func TestLoadSSHKey(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "ssh.key")
	k, err := loadSSHKey(p)
	if err != nil || len(k) != 32 {
		t.Fatal(len(k), err)
	}
	if again, err := loadSSHKey(p); err != nil || !bytes.Equal(again, k) {
		t.Error("再读一次应该是同一个密钥", err)
	}
	if err := os.WriteFile(p, k[:10], 0o600); err != nil {
		t.Fatal(err)
	}
	if fresh, err := loadSSHKey(p); err != nil || len(fresh) != 32 {
		t.Error("内容坏了应该重新生成", err)
	}
	if old, _ := os.ReadFile(p + ".bad"); !bytes.Equal(old, k[:10]) {
		t.Error("坏掉的原件要留着")
	}
	bad := filepath.Join(dir, "sub")
	if err := os.Mkdir(bad, 0o700); err != nil { // 用文件夹冒充「在但读不出来」
		t.Fatal(err)
	}
	if _, err := loadSSHKey(bad); err == nil {
		t.Error("读不出来时要报错")
	}
	if l, _ := filepath.Glob(filepath.Join(dir, ".ssh.key-*")); len(l) > 0 {
		t.Error("临时文件没清掉", l)
	}
}

// 恢复登录入口：随机入口、前后台分离一起关，密码登录重新启用。
func TestRescueLoginPath(t *testing.T) {
	s := testServer(t)
	if _, err := SetLoginEntry(s.store, true, "/my-entry-1"); err != nil {
		t.Fatal(err)
	}
	set(t, s, settingDomainSplit, domainSplit{Enabled: true, PublicDomain: "a.example.com", AdminDomain: "b.example.com"})
	set(t, s, settingAuthOpts, authOpts{PasswordLoginDisabled: true})
	if st := RescueStatus(s.store); !strings.Contains(st, "b.example.com") || !strings.Contains(st, "/my-entry-1") {
		t.Errorf("状态里要写明后台域名和入口：%s", st)
	}
	split, err := RescueLoginPathOff(s.store)
	var ds domainSplit
	_, _ = s.store.GetSetting(settingDomainSplit, &ds)
	if err != nil || !split || ds.Enabled || ds.AdminDomain != "b.example.com" || GetLoginEntry(s.store).Enabled || s.authOpts().PasswordLoginDisabled {
		t.Errorf("%v %v %+v %+v", split, err, ds, GetLoginEntry(s.store))
	}
	if split, err = RescueLoginPathOff(s.store); err != nil || split {
		t.Errorf("本来就没开分离：%v %v", split, err)
	}
	if HasPassword(s.store) {
		t.Error("还没设过密码")
	}
	set(t, s, settingAuth, AdminAuth{PasswordHash: "x"})
	if !HasPassword(s.store) {
		t.Error("设过密码")
	}
}

// 保存口令时可以一起切到口令模式；没要求切换的，模式不变。
func TestPassphraseEnable(t *testing.T) {
	s := fullServer(t)
	s.cfg.DataDir = t.TempDir()
	t.Cleanup(dropAccessCache)
	m := http.NewServeMux()
	s.accessRoutes(m, func(p string, h http.HandlerFunc) { m.HandleFunc(p, h) })
	for _, c := range []struct{ body, pass, mode string }{
		{`{"passphrase":"open-1"}`, "open-1", "public"},
		{`{"passphrase":"open-2","enable":true}`, "open-2", "passphrase"},
		{`{"passphrase":"open-3"}`, "open-3", "passphrase"},
	} {
		r := do(m.ServeHTTP, "POST", "/api/admin/v1/access-control/passphrase", c.body)
		if d := mm(r["data"]); d["currentPassphrase"] != c.pass || d["mode"] != c.mode {
			t.Errorf("%s → %v，模式应该是 %s", c.body, r, c.mode)
		}
	}
	if n := count(t, s, `SELECT count(*) FROM audit_logs WHERE event_type='access_mode_changed'`); n != 1 {
		t.Errorf("只有真的切换了模式才记审计：%d", n)
	}
}

// 没过期的分享链接现在打不开时写明原因：节点停用、严格私有。
func TestShareBlocked(t *testing.T) {
	s := fullServer(t)
	saveNode(t, s, &store.Server{SID: "on", Status: 1})
	saveNode(t, s, &store.Server{SID: "off", Status: 0})
	var links []shareToken
	for _, sid := range []string{"on", "off", siteSID} {
		v, msg := s.createShare(sid, 3600, "")
		if msg != "" {
			t.Fatal(msg)
		}
		links = append(links, v)
	}
	for mode, want := range map[string][]string{
		"public": {"", "disabled", ""}, "passphrase": {"", "disabled", ""}, "private": {"private", "disabled", "private"},
	} {
		setAccessConf(t, s, func(c *accessConf) { c.Mode = mode })
		for i, v := range links {
			if got := s.shareBlocked(v); got != want[i] {
				t.Errorf("%s 模式，%s 的链接：%q，应该是 %q", mode, v.SID, got, want[i])
			}
		}
	}
	setAccessConf(t, s, func(c *accessConf) { c.Mode = "private" })
	links[0].ExpiresAt = 1
	if got := s.shareBlocked(links[0]); got != "" {
		t.Errorf("过期的本来就写着已过期：%q", got)
	}
}

// 「登录通知」按实际勾的事件和能用的渠道来：没配渠道、只有群，都不算发得出去。
func TestLoginNotice(t *testing.T) {
	s := testServer(t)
	s.ensureBuiltinRules()
	check := func(what string, success, failure, locked, reachable bool) {
		t.Helper()
		n := s.loginNotice()
		if n["loginSuccess"] != success || n["loginFailure"] != failure || n["accountLocked"] != locked || n["reachable"] != reachable {
			t.Errorf("%s：%v", what, n)
		}
	}
	tg := func(ids ...string) { set(t, s, keyTG, tgConfig{Enabled: true, Token: "1:x", ChatIDs: ids}) }
	set(t, s, keyPolicy, map[string]any{"defaultChannels": []string{"telegram", "webhook"}})
	check("没配渠道", false, true, true, false)
	tg("-100", "@ch")
	check("只有群和频道", false, true, true, false)
	tg("-100", "123")
	check("有私聊", false, true, true, true)
	tg()
	set(t, s, keyWebhooks, []webhookConfig{{ID: "w", Name: "w", Enabled: true, URL: "http://127.0.0.1:1"}})
	check("Webhook 也能收", false, true, true, true)
	for _, r := range s.rulesCached() {
		if builtinKey(r) != "security" {
			continue
		}
		r = maps.Clone(r)
		r["condition_json"] = map[string]any{"events": map[string]any{"loginSuccess": true}}
		mustDo(t, s.saveRule(r))
		check("只勾了登录成功", true, false, false, true)
		r["enabled"] = false
		mustDo(t, s.saveRule(r))
		check("规则关了", false, false, false, false)
	}
}

// 发送登录入口：没真发出去时管理员看得到原因；没登录的人永远是同一句回复。
func TestSendLoginPath(t *testing.T) {
	s := testServer(t)
	m := http.NewServeMux()
	s.loginEntryRoutes(m)
	now := time.Now().Unix()
	for id, demo := range map[string]bool{"admin": false, "demo": true} {
		mustDo(t, s.store.CreateSession(store.Session{ID: id, CSRF: "c", CreatedAt: now, ExpiresAt: now + 3600, Demo: demo}, "", ""))
	}
	send := func(who string) map[string]any {
		r := httptest.NewRequest("POST", "/send-login-path", nil)
		if who != "" {
			r.AddCookie(&http.Cookie{Name: sessionCookie, Value: who})
		}
		w := httptest.NewRecorder()
		m.ServeHTTP(w, r)
		var out map[string]any
		mustDo(t, json.Unmarshal(w.Body.Bytes(), &out))
		return out
	}
	guest := func(what string) {
		t.Helper()
		for _, who := range []string{"", "demo"} {
			if r := send(who); r["status"] != float64(1) || !strings.HasPrefix(fmtStr(r["data"]), "如果已配置通知渠道") {
				t.Errorf("%s，没登录的人看到的回复要固定：%v", what, r)
			}
		}
	}
	admin := func(what, want string) {
		t.Helper()
		if r := send("admin"); (r["status"] == float64(1)) != strings.HasPrefix(want, "登录入口已发送") || !strings.Contains(fmtStr(r["data"])+fmtStr(r["message"]), want) {
			t.Errorf("%s：%v，应该有「%s」", what, r, want)
		}
	}
	tg := func(url string) {
		set(t, s, keyTG, tgConfig{Enabled: true, Token: "1:x", ChatIDs: []string{"123"}, BaseAPIURL: url})
	}

	guest("没开动态入口")
	admin("没开动态入口", "请先启用动态登录入口")
	if _, err := SetLoginEntry(s.store, true, "/my-entry-1"); err != nil {
		t.Fatal(err)
	}
	guest("没有渠道")
	admin("没有渠道", "没有可用的渠道")
	bad, _ := recorder(t, `{"ok":false}`)
	good, wait := recorder(t, `{"ok":true}`)
	tg(bad)
	admin("发送失败", "没能发到")
	tg(good)
	admin("刚才没发成功，不用等 10 分钟", "登录入口已发送")
	admin("10 分钟内再点", "10 分钟内已经发过一次")
	guest("10 分钟内再点")
	if got := wait(1); !strings.Contains(got[0], "/my-entry-1") {
		t.Errorf("只发一次，内容要有入口：%q", got)
	}

	n := s.nt() // 别人触发的那次没发成功，管理员也能马上再发
	n.mu.Lock()
	delete(n.failIP, "sendpath")
	n.mu.Unlock()
	tg(bad)
	send("")
	for range 100 {
		n.mu.Lock()
		unsent := n.pathUnsent
		n.mu.Unlock()
		if unsent {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	tg(good)
	guest("没发成功也不多发")
	admin("别人触发的没发成功", "登录入口已发送")
	wait(2)
}

// 重置管理员：GitHub 绑定一起解除，不能再用原来的账号登录；应用配置留着。
func TestResetAdmin(t *testing.T) {
	s := testServer(t)
	set(t, s, settingAuth, AdminAuth{PasswordHash: "x", TOTPEnabled: true})
	set(t, s, settingGitHub, githubConf{ClientID: "a", ClientSecret: "b", BoundID: "1", BoundLogin: "alice"})
	mustDo(t, ResetAdmin(s.store))
	if g := s.githubConf(); g.BoundID != "" || g.BoundLogin != "" || !g.configured() || s.githubLoginReady() {
		t.Errorf("GitHub 绑定应该解除，应用配置留着：%+v", g)
	}
	if HasPassword(s.store) || s.hasTwoFA() {
		t.Error("密码和两步验证应该清空")
	}
	mustDo(t, s.store.DeleteSetting(settingGitHub))
	mustDo(t, ResetAdmin(s.store))
	if g := s.githubConf(); g.configured() {
		t.Errorf("没配过 GitHub 的不用写：%+v", g)
	}
}

// 生成反代配置用的面板地址：直装版用实际端口；容器里看不到映射的端口，用安装脚本的默认值。
func TestDefaultOrigin(t *testing.T) {
	old := containerMarks
	t.Cleanup(func() { containerMarks = old })
	s := testServer(t)
	s.cfg.Listen = "0.0.0.0:18122"
	containerMarks = nil
	if got := s.defaultOrigin(); got != "127.0.0.1:18122" {
		t.Errorf("直装版：%s", got)
	}
	s.cfg.Listen, containerMarks = ":8080", []string{t.TempDir()}
	if got := s.defaultOrigin(); got != "127.0.0.1:5555" {
		t.Errorf("容器里：%s", got)
	}
}

func TestReleaseChannel(t *testing.T) {
	for v, want := range map[string]string{"0.1.2": "stable", "0.2.0-dev.1": "dev"} {
		if got := releaseChannel(v); got != want {
			t.Errorf("%s → %s，应该是 %s", v, got, want)
		}
	}
}
