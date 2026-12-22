package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"nodelux/internal/panel/logs"
)

func TestHideHosts(t *testing.T) {
	for in, want := range map[string]string{
		"无法连接 203.0.113.7:22":                        "无法连接 ***:22",
		"dial tcp [2001:db8::1]:443: i/o timeout":    "dial tcp [***]:443: i/o timeout",
		"来自:2001:db8::1，已拒绝":                         "来自:***，已拒绝",
		"12:30:05 网卡 aa:bb:cc:dd:ee:ff":              "12:30:05 网卡 aa:bb:cc:dd:ee:ff",
		`Get "https://panel.example.com/x?a=1": EOF`: `Get "https://***": EOF`,
		`Post "https://api.telegram.org/bot1:AB/x"`:  `Post "https://api.telegram.org"`,
		"发给 me@example.com 失败":                       "发给 ***@*** 失败",
		"open /opt/nodelux/data/nodelux.db: 没有权限":    "open /opt/nodelux/data/nodelux.db: 没有权限",
	} {
		if got := hideHosts(in); got != want {
			t.Errorf("%s\n  得到 %s\n  应该 %s", in, got, want)
		}
	}
	if s := truncate(strings.Repeat("中", 200), 300); len(s) != 300 || !utf8.ValidString(s) {
		t.Error("整字截断不该少")
	}
	if s := truncate("a"+strings.Repeat("中", 200), 300); !utf8.ValidString(s) {
		t.Error("不能留下半个字")
	}
}

func TestLogProblems(t *testing.T) {
	s := testServer(t)
	s.SetLogs(logs.New(t.TempDir()))
	now := time.Now().UnixMilli()
	add := func(level, msg, err string) {
		s.logStore.Add(logs.Entry{Timestamp: now, Level: level, Source: "system", Message: msg + " err=" + err, Attrs: map[string]any{"err": err}})
	}
	add("WARN", "定时任务失败", "无法连接 203.0.113.7:22")
	add("WARN", "定时任务失败", "无法连接 203.0.113.8:2222")
	add("ERROR", "备份失败", "密码是 password=abc123")
	add("INFO", "启动", "")

	m := http.NewServeMux()
	s.logRoutes(func(p string, h http.HandlerFunc) { m.HandleFunc(p, h) })
	const base = "/api/admin/v1/logs"
	groups := mm(do(m.ServeHTTP, "GET", base+"/problems?hours=1", "")["data"])["groups"].([]any)
	if len(groups) != 2 {
		t.Fatalf("应该归成两类：%v", groups)
	}
	for _, g := range groups {
		want := map[string]float64{"WARN": 2, "ERROR": 1}[mm(g)["level"].(string)]
		d := mm(do(m.ServeHTTP, "GET", base+"/entries?hours=1&levels=ERROR,WARN&problem="+mm(g)["key"].(string), "")["data"])
		if d["matched"] != want || mm(g)["count"] != want {
			t.Errorf("只该列出这一类：%v → %v", g, d)
		}
	}
	w := httptest.NewRecorder()
	m.ServeHTTP(w, httptest.NewRequest("GET", base+"/support-bundle?hours=1", nil))
	b := w.Body.String()
	for _, bad := range []string{"203.0.113", "abc123"} {
		if strings.Contains(b, bad) {
			t.Errorf("排障文件里不该有 %s：\n%s", bad, b)
		}
	}
	for _, good := range []string{"运行环境：", "问题汇总", "2 次 [WARN] 定时任务失败", "无法连接 ***:22"} {
		if !strings.Contains(b, good) {
			t.Errorf("排障文件里应该有 %s：\n%s", good, b)
		}
	}
}

func TestAuditExportCSV(t *testing.T) {
	s := testServer(t)
	r := httptest.NewRequest("GET", "/", nil)
	r.Header.Set("User-Agent", `=HYPERLINK("http://evil","点我")`)
	s.audit(r, "login_failure", nil)
	m := http.NewServeMux()
	s.auditRoutes(func(p string, h http.HandlerFunc) { m.HandleFunc(p, h) })
	w := httptest.NewRecorder()
	m.ServeHTTP(w, httptest.NewRequest("GET", "/api/admin/audit/export?format=csv", nil))
	if b := w.Body.String(); !strings.Contains(b, "'=HYPERLINK") || strings.Contains(b, `,"=HYPERLINK`) {
		t.Errorf("浏览器标识不能当公式执行：%s", b)
	}
}

// 演示会话看不到别人的 IP；进演示后台不算管理员登录。
func TestDemoHidesIPs(t *testing.T) {
	t.Setenv("NODELUX_DEMO", "1")
	s := testServer(t)
	w := httptest.NewRecorder()
	if err := s.startSession(w, httptest.NewRequest("GET", "/demo", nil), false, true); err != nil {
		t.Fatal(err)
	}
	if n := count(t, s, `SELECT count(*) FROM audit_logs`); n != 0 {
		t.Errorf("进演示后台不该记成管理员登录：%d", n)
	}
	gate := s.demoGate(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, 200, map[string]any{"at": "12:30:05", "body": "管理员从 203.0.113.9 登录了后台", "ip": "2001:db8::9"})
	}))
	get := func(p string) (int, string) {
		r := httptest.NewRequest("GET", p, nil)
		for _, c := range w.Result().Cookies() {
			r.AddCookie(c)
		}
		rec := httptest.NewRecorder()
		gate.ServeHTTP(rec, r)
		return rec.Code, rec.Body.String()
	}
	for _, p := range []string{"/api/admin/audit/logs", "/api/admin/v1/logs/entries", "/api/admin/v1/logs/support-bundle"} {
		if c, b := get(p); c != 403 || !strings.Contains(b, "DEMO_READONLY") {
			t.Errorf("%s 演示会话不该打开：%d %s", p, c, b)
		}
	}
	if c, b := get("/api/admin/v1/notifications/incidents"); c != 200 || strings.Contains(b, "203.0.113.9") || strings.Contains(b, "2001:db8") || !strings.Contains(b, "12:30:05") {
		t.Errorf("通知记录里的 IP 要打码：%d %s", c, b)
	}
}
