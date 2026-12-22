package server

// 远程 MCP 的授权：哪些操作要再验证身份、刷新令牌重试、安全输入里的私钥、查看权限能看到什么。

import (
	"crypto/ed25519"
	"encoding/json"
	"encoding/pem"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"

	"nodelux/internal/panel/store"
)

// mcpTest 一个已设密码（pass-123）、已登录的测试面板；返回带登录 Cookie 发请求的函数。
func mcpTest(t *testing.T) (*Server, func(method, path, body string) *httptest.ResponseRecorder) {
	t.Helper()
	s := testServer(t)
	if err := s.saveAdminAuth(&AdminAuth{PasswordHash: hashPassword("pass-123")}); err != nil {
		t.Fatal(err)
	}
	now := time.Now().Unix()
	if err := s.store.CreateSession(store.Session{ID: "sess", CSRF: "csrf", CreatedAt: now, ExpiresAt: now + 3600}, "1.2.3.4", "test"); err != nil {
		t.Fatal(err)
	}
	reauthMu.Lock()
	clear(reauthMap)
	reauthMu.Unlock()
	m := http.NewServeMux()
	a := func(p string, h http.HandlerFunc) { m.HandleFunc(p, h) }
	s.reauthRoutes(a)
	s.oauthRoutes(m, a)
	s.mcpRoutes(m, a)
	return s, func(method, path, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		if !strings.HasPrefix(path, "/api/") {
			r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		}
		r.AddCookie(&http.Cookie{Name: sessionCookie, Value: "sess"})
		w := httptest.NewRecorder()
		m.ServeHTTP(w, r)
		return w
	}
}

// 启用 MCP、放宽工具权限要先验证身份；停用、收紧不用。
func TestMCPReauth(t *testing.T) {
	s, call := mcpTest(t)
	asked := func(path, body string) bool {
		return strings.Contains(call("PUT", "/api/admin/v1/mcp/"+path, body).Body.String(), "REAUTH_REQUIRED")
	}
	if err := s.store.SetSetting(settingMCPTokens, []mcpToken{{ID: "t1", Name: "x", ToolGroups: map[string]bool{"terminal": true}}}); err != nil {
		t.Fatal(err)
	}
	const one = "credentials/tokens/t1/tool-groups"
	for _, c := range []struct {
		path, body string
		want       bool
	}{
		{"settings", `{"enabled":true}`, true},
		{"settings", `{"readRatePerMinute":60}`, false},
		{"settings", `{"toolGroups":{"files":false}}`, false},
		{"settings", `{"toolGroups":{"files":true}}`, true},
		{"settings", `{"ToolGroups":{"node_delete":true}}`, true}, // 换个大小写也绕不过去
		{one, `{"toolGroups":{"terminal":false}}`, false},
		{one, `{"toolGroups":{"terminal":true}}`, true},
		{one, `{"mode":"default"}`, true}, // 默认权限比现在的宽
	} {
		if asked(c.path, c.body) != c.want {
			t.Errorf("%s %s：要不要验证身份不对，应该是 %v", c.path, c.body, c.want)
		}
	}
	if c := s.mcpSettings(); c.Enabled || c.ToolGroups["files"] || c.ToolGroups["node_delete"] || s.mcpTokens()[0].ToolGroups["terminal"] {
		t.Fatalf("没验证身份就改了：%+v %+v", c, s.mcpTokens())
	}
	if b := call("POST", "/api/admin/v1/auth/reauth", `{"secret":"pass-123"}`).Body.String(); !strings.Contains(b, `"fresh":true`) {
		t.Fatal(b)
	}
	if asked("settings", `{"enabled":true}`) || asked(one, `{"toolGroups":{"terminal":true}}`) || !s.mcpSettings().Enabled || !s.mcpTokens()[0].ToolGroups["terminal"] {
		t.Fatal("验证过身份后应该能改")
	}
}

// 浏览器授权页：没验证过身份的要填对密码才能点允许，拒绝不用；一键收回时没兑换的授权码也作废。
func TestOAuthConsent(t *testing.T) {
	s, call := mcpTest(t)
	clear(oauthCodes)
	const back = "https://claude.example/cb"
	if s.store.SetSetting(settingMCP, mcpSettings{Enabled: true}) != nil ||
		s.oauthSave(oauthData{Clients: []oauthClient{{ID: "c1", Name: "Claude", RedirectURIs: []string{back}}}}) != nil {
		t.Fatal("准备失败")
	}
	q := url.Values{"response_type": {"code"}, "client_id": {"c1"}, "redirect_uri": {back}, "state": {"st"},
		"code_challenge": {strings.Repeat("a", 43)}, "code_challenge_method": {"S256"}, "csrf": {"csrf"}}
	if b := call("GET", "/oauth/authorize?"+q.Encode(), "").Body.String(); !strings.Contains(b, `name="secret"`) {
		t.Fatalf("授权页没有要求填密码：%s", b)
	}
	post := func(decision, secret string) (int, string) {
		q.Set("decision", decision)
		q.Set("secret", secret)
		w := call("POST", "/oauth/authorize", q.Encode())
		return w.Code, w.Header().Get("Location")
	}
	if code, to := post("deny", ""); code != 302 || !strings.Contains(to, "access_denied") {
		t.Fatalf("拒绝：%d %s", code, to)
	}
	for _, secret := range []string{"", "wrong"} {
		if code, to := post("allow", secret); code == 302 || len(oauthCodes) > 0 {
			t.Fatalf("密码 %q 也通过了：%d %s", secret, code, to)
		}
	}
	if code, to := post("allow", "pass-123"); code != 302 || !strings.Contains(to, "code=") || len(oauthCodes) != 1 {
		t.Fatalf("密码正确应该给授权码：%d %s", code, to)
	}
	if !s.mcpRevokeAll() || len(oauthCodes) != 0 {
		t.Fatal("一键收回后授权码还能用")
	}
}

// 刚换掉的刷新令牌重试（两个窗口同时刷新、没收到回复）：给回同一对；更早的旧令牌算泄露，整个授权作废。
func TestOAuthRefreshRetry(t *testing.T) {
	s, call := mcpTest(t)
	clear(oauthRetry)
	now := time.Now().UnixMilli()
	if s.store.SetSetting(settingMCP, mcpSettings{Enabled: true}) != nil ||
		s.oauthSave(oauthData{Grants: []oauthGrant{{ID: "g1", ClientID: "c1", ClientName: "Claude", RefreshHash: mcpHash("r0"), CreatedAt: now}}}) != nil {
		t.Fatal("准备失败")
	}
	refresh := func(tok string) (m map[string]any) {
		q := url.Values{"grant_type": {"refresh_token"}, "client_id": {"c1"}, "refresh_token": {tok}}
		if err := json.Unmarshal(call("POST", "/oauth/token", q.Encode()).Body.Bytes(), &m); err != nil {
			t.Fatal(err)
		}
		return
	}
	a, b := refresh("r0"), refresh("r0")
	r1, _ := a["refresh_token"].(string)
	if r1 == "" || b["refresh_token"] != a["refresh_token"] || b["access_token"] != a["access_token"] {
		t.Fatalf("重试应该给回同一对：%v %v", a, b)
	}
	if c := refresh(r1); c["refresh_token"] == nil || c["refresh_token"] == r1 {
		t.Fatalf("正常刷新失败：%v", c)
	}
	if d := refresh("r0"); d["error"] != "invalid_grant" || len(s.oauthLoad().Grants) != 0 {
		t.Fatalf("更早的旧令牌应该让授权作废：%v", d)
	}
}

// 安全输入：带口令的私钥要填对口令才收，连接节点时一起用。
func TestSecureKeyPassphrase(t *testing.T) {
	s, call := mcpTest(t)
	v := &store.Server{SID: "a", Status: 1, Host: "192.0.2.1"}
	saveNode(t, s, v)
	_, priv, _ := ed25519.GenerateKey(nil)
	block, err := ssh.MarshalPrivateKeyWithPassphrase(priv, "", []byte("kp"))
	if err != nil {
		t.Fatal(err)
	}
	secureMu.Lock()
	secureMap["x1"] = &secureEntry{ID: "x1", Cred: "token:t", Kind: "private_key", SID: "a", CreatedAt: time.Now(), Expires: time.Now().Add(time.Hour)}
	secureMu.Unlock()
	defer func() {
		secureMu.Lock()
		delete(secureMap, "x1")
		secureMu.Unlock()
	}()
	post := func(pass string) string {
		q := url.Values{"csrf": {"csrf"}, "value": {string(pem.EncodeToMemory(block))}, "passphrase": {pass}}
		return call("POST", "/secure-input/x1", q.Encode()).Body.String()
	}
	if b := post(""); !strings.Contains(b, "请填写私钥口令") {
		t.Fatalf("没填口令：%s", b)
	}
	if b := post("kp"); !strings.Contains(b, "已提交") {
		t.Fatalf("口令正确：%s", b)
	}
	if au, okA := s.secureSSHAuth("token:t", v); !okA || checkKey(au.PrivateKey, au.Passphrase) != nil {
		t.Fatal("连接节点时没带上口令")
	}
}

// 执行记录：列表不带输出，点开才有；旧版存在设置里的搬过来；最多 200 条。MCP 没有「执行命令」权限的看不到脚本正文和输出。
func TestSchedRuns(t *testing.T) {
	s := testServer(t)
	run := func(i int, out string) schedRun {
		return schedRun{ID: "r" + strconv.Itoa(i), TaskID: "t1", TaskName: "脚本", Type: "agent_script", Status: "completed",
			AgentRun: map[string]any{"output": out, "exitCode": 0}}
	}
	if err := s.store.SetSetting("sched.runs", []schedRun{run(2, "second password=abc123"), run(1, "first")}); err != nil {
		t.Fatal(err)
	}
	s.moveRuns()
	s.moveRuns()
	l, err := s.loadRuns(200)
	if err != nil || len(l) != 2 || l[0].ID != "r2" || l[0].AgentRun["hasOutput"] != true || l[0].AgentRun["output"] != nil {
		t.Fatalf("列表不对：%+v %v", l, err)
	}
	if b, err := s.runDetail("run_id", "r2"); err != nil || !strings.Contains(string(b), "second password=abc123") {
		t.Fatalf("详情不对：%s %v", b, err)
	}
	task := &schedTask{ID: "t1", Type: "agent_script", Name: "脚本", Params: map[string]any{"sid": "a", "script": "export TOKEN=abcdef; run"}}
	if err := s.saveTasks([]*schedTask{task}); err != nil {
		t.Fatal(err)
	}
	view := func(id string, full bool) string {
		v, err := s.mcpSchedList(id, full)
		if err != nil {
			t.Fatal(err)
		}
		b, _ := json.Marshal(v)
		return string(b)
	}
	for _, b := range []string{view("", false), view("", true), view("t1", false)} {
		if !strings.Contains(b, "脚本") || strings.Contains(b, "export") || strings.Contains(b, "second") {
			t.Fatalf("不该带脚本正文和输出：%s", b)
		}
	}
	if b := view("t1", true); !strings.Contains(b, "export TOKEN=") || !strings.Contains(b, "second password=") || strings.Contains(b, "abc") {
		t.Fatalf("应该有正文和输出，而且打了码：%s", b)
	}
	for i := 3; i < 206; i++ {
		s.addRun(run(i, ""))
	}
	if l, _ = s.loadRuns(500); len(l) != 200 || l[0].ID != "r205" {
		t.Fatalf("应该只留最近 200 条：%d 条，最新 %s", len(l), l[0].ID)
	}
}
