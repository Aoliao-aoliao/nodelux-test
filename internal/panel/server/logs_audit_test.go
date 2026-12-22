package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"unicode/utf8"

	"nodelux/internal/panel/store"
)

func TestAuditGroup(t *testing.T) {
	for typ, want := range map[string]string{
		"login_failure": "auth important", "passkey_deleted": "auth important", "2fa_enabled": "auth important", "session_revoked": "auth important",
		"mcp_exec": "ai important", "mcp_file_write": "ai important", "sftp_delete": "ai important", "webssh_execute": "ai important",
		"agent_install_ssh": "ai important", "tcping_diagnose": "ai",
		"revoke_all": "security important", "share_link_created": "security important", "mcp_token_create": "security important",
		"agent_key_rotated": "security important", "server_auto_renewed": "security",
	} {
		var got []string
		for _, g := range []string{"auth", "ai", "security", "important"} {
			if auditInGroup(g, typ) {
				got = append(got, g)
			}
		}
		if g := strings.Join(got, " "); g != want {
			t.Errorf("%s 在「%s」，应该在「%s」", typ, g, want)
		}
	}
}

func TestAuditQuery(t *testing.T) {
	s := testServer(t)
	saveNode(t, s, &store.Server{SID: "n1", Name: "东京一号", Status: 1})
	for range 3 {
		s.audit(nil, "login_failure", map[string]any{"ip": "1.1.1.1"})
	}
	s.audit(nil, "mcp_exec", map[string]any{"sid": "n1", "command": "uptime"})
	s.audit(nil, "tcping_diagnose", nil)
	for _, c := range []struct {
		q             map[string]string
		offset, n, of int
	}{
		{map[string]string{}, 0, 2, 5},
		{map[string]string{"eventGroup": "important"}, 2, 2, 4},
		{map[string]string{"eventGroup": "important"}, 4, 0, 4},
		{map[string]string{"eventGroup": "auth"}, 2, 1, 3},
		{map[string]string{"keyword": "登录失败", "keywordTypes": "login_failure"}, 0, 2, 3},
		{map[string]string{"keyword": "东京"}, 0, 1, 1}, // 按节点名搜
		{map[string]string{"keyword": "uptime"}, 0, 1, 1},
		{map[string]string{"keyword": "100%"}, 0, 0, 0},
		{map[string]string{"keyword": `\`}, 0, 0, 0},
	} {
		if list, total, _ := s.auditQuery(c.q, 2, c.offset); len(list) != c.n || total != c.of {
			t.Errorf("%v 从第 %d 条起：%d 条，共 %d 条，应该是 %d 条，共 %d 条", c.q, c.offset, len(list), total, c.n, c.of)
		}
	}
	if list, _, _ := s.auditQuery(map[string]string{"eventGroup": "ai", "keyword": "uptime"}, 5, 0); len(list) != 1 || list[0].EventData["server"] != "东京一号" {
		t.Errorf("应该带上节点名：%+v", list)
	}
}

// 访客能写进来的浏览器标识：导出 CSV 不能变成公式，里面的非法字符不能让记录存不进去
func TestAuditUserAgent(t *testing.T) {
	s := testServer(t)
	r := httptest.NewRequest("POST", "/login", nil)
	r.Header.Set("User-Agent", "=1+1\xff"+strings.Repeat("汉", 200))
	s.audit(r, "passkey_login_failed", nil)
	list, _, _ := s.auditQuery(map[string]string{}, 1, 0)
	if len(list) != 1 || !utf8.ValidString(list[0].UA) || len(list[0].UA) > 300 {
		t.Fatalf("%+v", list)
	}
	m := http.NewServeMux()
	s.auditRoutes(func(p string, h http.HandlerFunc) { m.Handle(p, h) })
	w := httptest.NewRecorder()
	m.ServeHTTP(w, httptest.NewRequest("GET", "/api/admin/audit/export?format=csv", nil))
	if b := w.Body.String(); !strings.Contains(b, ",'=1+1") {
		t.Errorf("%s", b)
	}
}
