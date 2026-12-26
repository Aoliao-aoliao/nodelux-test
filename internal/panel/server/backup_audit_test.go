package server

import (
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// 下载备份、下载保护副本（还原、升级、换数据库之前自动留的那份）都记进操作记录：文件里是整个数据库，谁下过事后要查得到。
// 没有这个文件的不记：没下到东西，记了反而是假的。
// 操作记录写不进去时照样给下载（查看保存的 SSH 密码那边是不给看）：那多半是硬盘满了、数据库出错了，正是要把备份拿出来的时候。
func TestBackupDownloadAudit(t *testing.T) {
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
	const bk, pre = "nodelux-20260101-000000.db.gz", "pre-upgrade-20260101-000000.db.gz"
	mustDo(t, os.MkdirAll(e.s.protectDir(), 0o700)) // 在备份目录下面，一起建好
	mustDo(t, os.WriteFile(filepath.Join(e.s.backupDir(), bk), []byte("backup-body"), 0o600))
	mustDo(t, os.WriteFile(filepath.Join(e.s.protectDir(), pre), []byte("protect-body"), 0o600))
	logged := func(has string) (n int) {
		rows, err := e.s.store.DB.Query(`SELECT event_data FROM audit_logs WHERE event_type='database_backup_downloaded'`)
		mustDo(t, err)
		defer rows.Close()
		for rows.Next() {
			var d string
			mustDo(t, rows.Scan(&d))
			if strings.Contains(d, has) {
				n++
			}
		}
		mustDo(t, rows.Err())
		return n
	}
	get := func(path string) *httptest.ResponseRecorder { return e.do("GET", path, "", e.asAdmin) }
	backup, protect := "/api/admin/database-backups/download/", "/api/admin/database-backups/protection/download/"

	// 平时：下得到，各记一条，保护副本那条写明是保护副本
	if w := get(backup + bk); w.Code != 200 || w.Body.String() != "backup-body" {
		t.Fatalf("备份应该下得到：%d %s", w.Code, w.Body.String())
	}
	if w := get(protect + pre); w.Code != 200 || w.Body.String() != "protect-body" {
		t.Fatalf("保护副本应该下得到：%d %s", w.Code, w.Body.String())
	}
	if a, b := logged(bk), logged(pre); a != 1 || b != 1 {
		t.Fatalf("下载备份、下载保护副本各记一条操作记录：%d %d", a, b)
	}
	if n := logged(`"kind":"protection"`); n != 1 {
		t.Errorf("保护副本那条要写明是保护副本：%d", n)
	}

	// 没有这个文件：回 404，不记成下载过
	for _, p := range []string{backup + "nodelux-20270101-000000.db.gz", protect + "pre-restore-20270101-000000.db.gz"} {
		if w := get(p); w.Code != 404 {
			t.Errorf("没有这个文件应该回 404：%s %d", p, w.Code)
		}
	}
	if n := logged("20270101"); n != 0 {
		t.Errorf("没下到东西的不该记成下载过：%d", n)
	}

	// 操作记录写不进去：照样给下载
	e.exec(`ALTER TABLE audit_logs RENAME TO nlx_audit_away`)
	for p, want := range map[string]string{backup + bk: "backup-body", protect + pre: "protect-body"} {
		if w := get(p); w.Code != 200 || w.Body.String() != want {
			t.Errorf("操作记录写不进去时备份也要下得到：%s %d %s", p, w.Code, w.Body.String())
		}
	}
	e.exec(`ALTER TABLE nlx_audit_away RENAME TO audit_logs`)
	if a, b := logged(bk), logged(pre); a != 1 || b != 1 {
		t.Errorf("写不进去的那两次不会补记，还是各一条：%d %d", a, b)
	}
}
