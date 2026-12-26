package server

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// 查看、导出保存的 SSH 密码：先记进操作记录再给看。记不进去（硬盘满了、数据库正在切换）就不给看，照实说原因；
// 不然那段时间里谁看过密码事后查不到。
func TestSecretNeedsAudit(t *testing.T) {
	e := newSecEnv(t, "public")
	r := httptest.NewRequest("GET", "http://panel.example/", nil)
	e.asAdmin(r)
	sess := e.s.currentSession(r)
	if sess == nil {
		t.Fatal("没取到管理员的登录会话")
	}
	reauthMu.Lock()
	reauthMap[sess.ID] = time.Now().Add(time.Minute) // 已经重新验证过身份
	reauthMu.Unlock()
	reveal := "/admin/servers/" + secPub + "/reveal-secret"
	export := "/api/admin/v1/servers/" + secPub + "/ssh-credentials/actions/export"
	logged := func(event string) (n int) {
		mustDo(t, e.s.store.DB.QueryRow(`SELECT count(*) FROM audit_logs WHERE event_type=?`, event).Scan(&n))
		return n
	}
	// 平时：看得到，也记了一条
	if w := e.do("POST", reveal, `{"field":"password"}`, e.asAdmin); w.Code != 200 || !strings.Contains(w.Body.String(), "zzsecret-ssh-password") {
		t.Fatalf("平时应该看得到保存的密码：%d %s", w.Code, w.Body.String())
	}
	if w := e.do("POST", export, `{}`, e.asAdmin); w.Code != 200 || !strings.Contains(w.Body.String(), "zzsecret-ssh-password") {
		t.Fatalf("平时应该导得出保存的认证：%d %s", w.Code, w.Body.String())
	}
	if a, b := logged("ssh_secret_revealed"), logged("ssh_credentials_exported"); a != 1 || b != 1 {
		t.Fatalf("查看、导出各记一条操作记录：%d %d", a, b)
	}
	// 操作记录写不进去：不给看，回的是失败，里面没有密码
	e.exec(`ALTER TABLE audit_logs RENAME TO nlx_audit_away`)
	for name, c := range map[string][2]string{"查看密码": {reveal, `{"field":"password"}`}, "导出认证": {export, `{}`}} {
		w := e.do("POST", c[0], c[1], e.asAdmin)
		var out struct {
			Success   bool
			ErrorCode string
			Message   string
		}
		_ = json.Unmarshal(w.Body.Bytes(), &out)
		if w.Code != 500 || out.Success || out.ErrorCode != "AUDIT_FAILED" || !strings.Contains(out.Message, "操作记录") {
			t.Errorf("%s：操作记录写不进去时应该回失败并说明原因：%d %s", name, w.Code, w.Body.String())
		}
		if strings.Contains(w.Body.String(), "zzsecret") {
			t.Errorf("%s：操作记录写不进去时不该给出密码：%s", name, w.Body.String())
		}
		if strings.Contains(out.Message, "SQLSTATE") || strings.Contains(out.Message, "no such table") {
			t.Errorf("%s：提示里不该带数据库的英文原话：%s", name, out.Message)
		}
	}
	// 恢复以后照常
	e.exec(`ALTER TABLE nlx_audit_away RENAME TO audit_logs`)
	if w := e.do("POST", reveal, `{"field":"password"}`, e.asAdmin); w.Code != 200 || !strings.Contains(w.Body.String(), "zzsecret-ssh-password") {
		t.Errorf("恢复以后应该又看得到：%d %s", w.Code, w.Body.String())
	}
	if n := logged("ssh_secret_revealed"); n != 2 {
		t.Errorf("恢复以后那次查看也要记上：%d", n)
	}
}
