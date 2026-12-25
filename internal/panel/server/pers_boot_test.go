package server

import (
	"encoding/json"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"nodelux/web"
)

// persServer 带页面模板的测试面板
func persServer(t *testing.T) *Server {
	t.Helper()
	s := fullServer(t)
	read := func(name string) []byte {
		b, err := fs.ReadFile(web.Templates, "templates/"+name)
		mustDo(t, err)
		return b
	}
	mustDo(t, json.Unmarshal(read("public-bootstrap.json"), &s.bootPublic))
	mustDo(t, json.Unmarshal(read("admin-bootstrap.json"), &s.bootAdmin))
	s.persDefaultsRaw = read("personalization-defaults.json")
	setPersonalization(t, s, map[string]any{})
	return s
}

// 后台菜单按设置隐藏、排序；插件页面默认不显示，打开后放在它声明的位置
func TestAdminMenu(t *testing.T) {
	s := persServer(t)
	flat := func() string {
		var out []string
		for _, sec := range s.adminMenu() {
			for _, it := range mm(sec)["items"].([]any) {
				kids := []string{}
				l, _ := mm(it)["children"].([]any)
				for _, k := range l {
					kids = append(kids, fmtStr(mm(k)["id"]))
				}
				out = append(out, fmtStr(mm(it)["id"])+"["+strings.Join(kids, " ")+"]")
			}
		}
		return strings.Join(out, " ")
	}
	def := flat()
	if !strings.HasPrefix(def, "dashboard[] servers[servers-list active-probes groups merchants autodiscovery] monitor[") || !strings.HasSuffix(def, "billing-report[] ssh-scripts[]") {
		t.Fatalf("默认菜单：%s", def)
	}
	m := &pmManifest{Name: "解析"}
	m.Contributes.Pages = []pmPage{{ID: "main", Title: "域名解析", Menu: json.RawMessage(`{"group":"servers","after":"groups"}`)}, {ID: "help", Title: "说明"}}
	s.plugins().recs["ddns"] = &plugRec{ID: "ddns", Enabled: true, m: m}
	if got := flat(); got != def {
		t.Errorf("插件页面没打开就不该出现：%s", got)
	}
	setPersonalization(t, s, map[string]any{"navigation": map[string]any{"admin": map[string]any{
		"hidden": []string{"dashboard", "merchants", "analytics"}, "shown": []string{"plugin:ddns:main"},
		"order": map[string]any{"tools": []string{"log-management", "scheduled-tasks"}}}}})
	mustDo(t, s.store.SetSetting("settings.misc", miscSettings{WebSSHOff: true}))
	got := flat()
	if !strings.HasPrefix(got, "dashboard[] servers[servers-list active-probes groups plugin:ddns:main autodiscovery] ") ||
		!strings.HasSuffix(got, " log-management[] scheduled-tasks[] file-management[] billing-report[]") {
		t.Errorf("按设置隐藏、排序后：%s", got)
	}

	set, meta := s.personalization(), s.persMeta()
	model := mm(meta["navigationModel"])
	s.addPluginMenus(model, set)
	order := mm(mm(set["navigation"])["admin"])["order"].(map[string][]string)
	if i := slices.Index(order["servers"], "plugin:ddns:main"); i < 1 || order["servers"][i-1] != "groups" {
		t.Errorf("设置页里的顺序：%v", order["servers"])
	}
	if b, _ := json.Marshal(model["admin"]); strings.Count(string(b), `"plugin:ddns:`) != 1 {
		t.Errorf("设置页里要列出插件页面：%s", b)
	}
	s.plugins().recs["ddns"].Enabled = false
	if strings.Contains(flat(), "plugin:") {
		t.Errorf("插件关掉后菜单还在：%s", flat())
	}
}

// 直接打开（或刷新）插件自己的页面：要标明是插件页面，不能当成插件列表
func TestPluginPageBoot(t *testing.T) {
	s := persServer(t)
	s.tplAdmin, s.adminPages = "{{PAGEDATA}}", map[string]adminPage{"plugins": {Title: "插件"}}
	m := &pmManifest{Name: "解析"}
	m.Contributes.Pages = []pmPage{{ID: "main", Title: "域名解析"}}
	s.plugins().recs["ddns"] = &plugRec{ID: "ddns", m: m}
	lw := httptest.NewRecorder()
	mustDo(t, s.startSession(lw, httptest.NewRequest("POST", "/login", nil), false))
	for rest, want := range map[string]string{"": "plugins", "ddns/pages/main": "plugin-page", "gone/pages/main": "plugin-page"} {
		r := httptest.NewRequest("GET", strings.TrimSuffix("/admin/plugins/"+rest, "/"), nil)
		for _, c := range lw.Result().Cookies() {
			r.AddCookie(c)
		}
		r.SetPathValue("page", "plugins")
		r.SetPathValue("rest", rest)
		w := httptest.NewRecorder()
		s.pageAdmin(w, r)
		if out := w.Body.String(); w.Code != 200 || !strings.Contains(out, `"page":"`+want+`"`) {
			t.Errorf("%q 应该是 %s：%d %.300s", rest, want, w.Code, out)
		}
	}
}

// 自定义 CSS、Logo、页脚图标、终端总开关都要写进前台启动数据；登录页不带自定义 CSS
func TestBootPersonalization(t *testing.T) {
	s := persServer(t)
	const css = "@media (width < 600px) { a { color: red } }"
	setPersonalization(t, s, map[string]any{"publicUserCustomCss": map[string]any{"enabled": true, "css": css},
		"branding": map[string]any{"logo": "/media/a.png"},
		"footer":   map[string]any{"customLinks": []any{map[string]any{"text": "a", "url": "/", "iconKey": "brandGithub"}}, "showCredits": false}})
	r := httptest.NewRequest("GET", "/", nil)
	boot := s.publicBootstrap(r)
	if got := mm(boot["theme"])["customCss"]; got != css {
		t.Errorf("前台的自定义 CSS：%v", got)
	}
	if got := mm(s.loginBootstrap(r)["theme"])["customCss"]; got != nil {
		t.Errorf("登录页不该带自定义 CSS：%v", got)
	}
	links, _ := mm(mm(boot["site"])["footer"])["customLinks"].([]any)
	if len(links) != 1 || mm(links[0])["icon"] != "brand-github" {
		t.Errorf("页脚链接：%v", links)
	}
	if got := mm(mm(boot["site"])["footer"])["showCredits"]; got != false {
		t.Errorf("后台关了作者，页脚还显示：%v", got)
	}
	w := httptest.NewRecorder()
	s.renderStatus(w, 200, "<!--ds:icon-->\n<link href=\"/old.png\" />\n<!--/ds:icon--><title>{{TITLE}}</title>{{BOOTSTRAP}}", "t", boot, "")
	if out := w.Body.String(); strings.Contains(out, "/old.png") || !strings.Contains(out, `<link rel="icon" href="/media/a.png" />`) || strings.Contains(out, "width < 600px") {
		t.Errorf("页面：%.300s", out)
	}
	setPersonalization(t, s, map[string]any{"publicUserCustomCss": map[string]any{"enabled": false, "css": css}})
	if got := mm(s.publicBootstrap(r)["theme"])["customCss"]; got != nil {
		t.Errorf("关掉后还带着：%v", got)
	}

	tools := func() []string {
		b := map[string]any{}
		s.applyBootStat(b, map[string]any{}, true)
		return mm(mm(b["stat"])["tabs"])["tools"].([]string)
	}
	if !slices.Contains(tools(), "terminal") {
		t.Errorf("默认有终端：%v", tools())
	}
	mustDo(t, s.store.SetSetting("settings.misc", miscSettings{WebSSHOff: true}))
	if slices.Contains(tools(), "terminal") {
		t.Errorf("网页终端关掉后不该有终端标签：%v", tools())
	}
}

func TestCheckCustomCSS(t *testing.T) {
	for css, want := range map[string]bool{"@media (width < 600px) {}": true, "</STYLE><script>": false, "a{width:expression(1)}": false, strings.Repeat("a", 128<<10+1): false} {
		if got := checkPers(map[string]any{"publicUserCustomCss": map[string]any{"css": css}}, "") == ""; got != want {
			t.Errorf("%.40q：%v，应该是 %v", css, got, want)
		}
	}
	for k, want := range map[string]string{"": "", "link": "link", "mapPin": "map-pin", "warning": "alert-triangle", "info": "info-circle"} {
		if got := footerIcon(k); got != want {
			t.Errorf("页脚图标 %q：%q，应该是 %q", k, got, want)
		}
	}
}

// 身份验证弹窗里的备用码：能用，用过作废；/me 能查到登录状态
func TestReauthBackupCode(t *testing.T) {
	s := testServer(t)
	mustDo(t, s.saveAdminAuth(&AdminAuth{PasswordHash: hashPassword("right-pass"), TOTPEnabled: true, TOTPSecret: "JBSWY3DPEHPK3PXP", BackupCodes: []string{hashPassword("ABCD2345")}}))
	m := http.NewServeMux()
	s.reauthRoutes(func(p string, h http.HandlerFunc) { m.HandleFunc(p, h) })
	m.HandleFunc("GET /me", s.handleStatus)
	lw := httptest.NewRecorder()
	mustDo(t, s.startSession(lw, httptest.NewRequest("POST", "/login", nil), false))
	call := func(method, path, body string, login bool) string {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		if login {
			for _, c := range lw.Result().Cookies() {
				r.AddCookie(c)
			}
		}
		w := httptest.NewRecorder()
		m.ServeHTTP(w, r)
		return w.Body.String()
	}
	if got := call("GET", "/me", "", false); !strings.Contains(got, `"authenticated":false`) {
		t.Errorf("没登录：%s", got)
	}
	if got := call("GET", "/me", "", true); !strings.Contains(got, `"admin":true`) || !strings.Contains(got, `"authenticated":true`) {
		t.Errorf("已登录：%s", got)
	}
	const path = "/api/admin/v1/auth/reauth"
	if got := call("POST", path, `{"secret":"abcd-2345"}`, true); !strings.Contains(got, `"fresh":true`) {
		t.Errorf("备用码：%s", got)
	}
	if got := call("POST", path, `{"secret":"abcd-2345"}`, true); !strings.Contains(got, "REAUTH_INVALID") {
		t.Errorf("备用码只能用一次：%s", got)
	}
}
