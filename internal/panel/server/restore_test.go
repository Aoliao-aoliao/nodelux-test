package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"nodelux/internal/panel/store"
)

// markDB 在目录里建一个只写了一条标记的数据库。
func markDB(t *testing.T, dir, mark string) {
	t.Helper()
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer st.DB.Close()
	if err := st.SetSetting("mark", mark); err != nil {
		t.Fatal(err)
	}
}

func readMark(t *testing.T, dir string) (v string) {
	t.Helper()
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer st.DB.Close()
	_, _ = st.GetSetting("mark", &v)
	return
}

// pendRestore 准备好一份待恢复的数据库和标记，返回数据目录。
func pendRestore(t *testing.T) (dir, rdir string) {
	t.Helper()
	dir = t.TempDir()
	markDB(t, dir, "旧")
	rdir = filepath.Join(dir, "restore")
	if err := os.MkdirAll(rdir, 0o700); err != nil {
		t.Fatal(err)
	}
	from := t.TempDir()
	markDB(t, from, "新")
	if err := os.Rename(filepath.Join(from, "nodelux.db"), filepath.Join(rdir, "stage-1.db")); err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(pendingRestore{RestoreID: "0011223344", File: "stage-1.db"})
	if err := os.WriteFile(filepath.Join(rdir, restorePend), b, 0o600); err != nil {
		t.Fatal(err)
	}
	return
}

func TestApplyPendingRestore(t *testing.T) {
	dir, rdir := pendRestore(t)
	rid, rollback, err := ApplyPendingRestore(dir)
	if err != nil || rid != "0011223344" || rollback == nil {
		t.Fatal(rid, err)
	}
	if m := readMark(t, dir); m != "新" {
		t.Fatalf("应该换上新库：%q", m)
	}
	if fileExists(filepath.Join(rdir, restorePend)) || !fileExists(filepath.Join(rdir, "previous.db")) {
		t.Fatal("换完要删掉标记、留着旧库")
	}
	if err := rollback("硬盘满了"); err != nil {
		t.Fatal(err)
	}
	if m := readMark(t, dir); m != "旧" {
		t.Fatalf("应该换回旧库：%q", m)
	}
	b, _ := os.ReadFile(filepath.Join(rdir, restoreStatus))
	if !strings.Contains(string(b), `"restarted":false`) || !strings.Contains(string(b), "硬盘满了，已换回原数据库") {
		t.Fatalf("要写明原因：%s", b)
	}
	// 没有待恢复的：什么都不做
	if rid, rollback, err := ApplyPendingRestore(dir); rid != "" || rollback != nil || err != nil {
		t.Fatal(rid, err)
	}
}

// 旧库已经挪走、新库还没换上时断电：下次启动接着换，旧库还在。
func TestApplyPendingRestoreInterrupted(t *testing.T) {
	dir, rdir := pendRestore(t)
	if err := os.Rename(filepath.Join(dir, "nodelux.db"), filepath.Join(rdir, "previous.db")); err != nil {
		t.Fatal(err)
	}
	_, rollback, err := ApplyPendingRestore(dir)
	if err != nil {
		t.Fatal(err)
	}
	if m := readMark(t, dir); m != "新" {
		t.Fatalf("应该接着换上新库：%q", m)
	}
	if err := rollback("测试"); err != nil {
		t.Fatal(err)
	}
	if m := readMark(t, dir); m != "旧" {
		t.Fatalf("旧库丢了：%q", m)
	}
}

func TestSweepLeftovers(t *testing.T) {
	dir := t.TempDir()
	put := func(names ...string) {
		for _, n := range names {
			p := filepath.Join(dir, filepath.FromSlash(n))
			_ = os.MkdirAll(filepath.Dir(p), 0o700)
			if err := os.WriteFile(p, []byte("x"), 0o600); err != nil {
				t.Fatal(err)
			}
		}
	}
	has := func(n string) bool { return fileExists(filepath.Join(dir, filepath.FromSlash(n))) }
	keep := []string{"nodelux.db", "nodelux.db-wal", "restore/previous.db", "restore/status.json", "backups/nodelux-20260101-030000.db.gz",
		"backups/protection/pre-upgrade-20260101-030000.db.gz"}
	junk := []string{"restore/upload-ab12.part", "restore/.dl-ab12.db", "restore/.dl-ab12.db.gz", "backups/.snap-ab12.db", "backups/.snap-ab12.db-journal",
		"backups/nodelux-20260101-040000.db.gz.part", "backups/protection/.snap-ab12.db", "backups/protection/pre-restore-20260101-040000.db.gz.part",
		".switch-ab12.db", ".switch-ab12.db-wal"}
	put(keep...)
	put(junk...)
	put("restore/stage-ab12.db", "restore/pending.json")
	SweepLeftovers(dir)
	for _, n := range append(keep, "restore/stage-ab12.db") {
		if !has(n) {
			t.Errorf("%s 不该删", n)
		}
	}
	for _, n := range junk {
		if has(n) {
			t.Errorf("%s 应该清掉", n)
		}
	}
	_ = os.Remove(filepath.Join(dir, "restore", "pending.json"))
	SweepLeftovers(dir)
	if has("restore/stage-ab12.db") {
		t.Error("没有待恢复标记的准备文件应该清掉")
	}
	// 换下来的旧库留 7 天
	now := time.Now()
	dropPreviousDB(dir, now.Add(6*24*time.Hour))
	if !has("restore/previous.db") {
		t.Error("旧库不到 7 天不该删")
	}
	dropPreviousDB(dir, now.Add(8*24*time.Hour))
	if has("restore/previous.db") {
		t.Error("旧库满 7 天应该删")
	}
}

// 恢复旧版本的备份，启动时还要再留一份副本；同版本的不用。
func TestUpgradeCopySize(t *testing.T) {
	dir := t.TempDir()
	markDB(t, dir, "x")
	p := filepath.Join(dir, "nodelux.db")
	if n := upgradeCopySize(p); n <= 0 {
		t.Errorf("旧版本的库：%d", n)
	}
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	_ = MarkAppVersion(st)
	st.DB.Close()
	if n := upgradeCopySize(p); n != 0 {
		t.Errorf("同版本的库：%d", n)
	}
}

// 清理遗留数据：已删除节点的分享令牌删掉，整站访问令牌留着。
func TestOrphansKeepSiteTokens(t *testing.T) {
	s := testServer(t)
	saveNode(t, s, &store.Server{SID: "alive", Status: 1})
	for _, sid := range []string{siteSID, "alive", "gone"} {
		if _, msg := s.createShare(sid, 3600, ""); msg != "" {
			t.Fatal(msg)
		}
	}
	if n := s.orphanCounts(false)["stats_share_tokens"]; n != 1 {
		t.Errorf("应该只有 1 个遗留令牌：%v", n)
	}
	m := http.NewServeMux()
	s.orphanRoutes(func(p string, h http.HandlerFunc) { m.HandleFunc(p, h) })
	w := httptest.NewRecorder()
	m.ServeHTTP(w, httptest.NewRequest("POST", "/admin/servers/cleanup-orphans", strings.NewReader(`{}`)))
	if w.Code != 200 || count(t, s, `SELECT count(*) FROM share_tokens WHERE sid=?`, siteSID) != 1 || count(t, s, `SELECT count(*) FROM share_tokens`) != 2 {
		t.Errorf("清理结果不对：%d %s", w.Code, w.Body)
	}
}

// 恢复后检查存着的密码能不能解开：解不开的按类别列出来，不算恢复失败；没检查成也要说。
func TestRestoreLockedSecrets(t *testing.T) {
	s := testServer(t)
	s.cfg.DataDir = t.TempDir()
	mustDo(t, os.MkdirAll(s.restoreDir(), 0o700))
	m := http.NewServeMux()
	s.restoreRoutes(func(string, http.HandlerFunc) {}, m)
	status := func(done bool) map[string]any {
		writeRestoreStatus(s.restoreDir(), pendingRestore{RestoreID: "0011223344"}, done, "")
		return do(m.ServeHTTP, "GET", "/api/db/restore-status?restoreId=0011223344", "")
	}
	add := func(id, enc string) {
		t.Helper()
		_, err := s.store.DB.Exec(`INSERT INTO ssh_credentials(sid,private_key,updated_at) VALUES(?,?,0)`, id, enc)
		mustDo(t, err)
		_, err = s.store.DB.Exec(`INSERT INTO plugin_secrets(plugin,name,enc,last4,updated_at) VALUES(?,'k',?,'',0)`, id, enc)
		mustDo(t, err)
		mustDo(t, s.inboundSave(&inboundEP{ID: id, Name: id, Kind: "webhook", Source: "json", TokenHash: id, TokenEnc: enc}))
		setAccessConf(t, s, func(c *accessConf) { c.Passphrase = enc })
	}
	good, err := s.seal("x")
	mustDo(t, err)
	add("good", good)
	if r := status(true); r["restarted"] != true || r["uncheckable"] != false || len(r["unreadable"].([]any)) != 0 {
		t.Errorf("都能解开：%v", r)
	}
	add("bad", "v1:AAAA")
	r := status(true)
	got, _ := json.Marshal(r["unreadable"])
	for _, want := range []string{"站点口令", "SSH 密码和私钥", "插件密钥", "接收入口"} {
		if !strings.Contains(string(got), want) {
			t.Errorf("少了 %s：%s", want, got)
		}
	}
	if r["restarted"] != true || r["error"] != "" {
		t.Errorf("解不开不算恢复失败：%v", r)
	}
	if r := status(false); r["unreadable"] != nil {
		t.Errorf("没恢复成的不用检查：%v", r)
	}
	mustDo(t, s.store.DB.Close())
	if r := status(true); r["uncheckable"] != true {
		t.Errorf("没检查成要说：%v", r)
	}
}

// 解压多大只看硬盘还剩多少：装得下就能恢复，装不下要说清楚，不能把硬盘写满。
func TestRestoreRoom(t *testing.T) {
	dir := t.TempDir()
	markDB(t, dir, "新")
	src := filepath.Join(dir, "nodelux.db")
	fi, err := os.Stat(src)
	if err != nil {
		t.Fatal(err)
	}
	gz := filepath.Join(dir, "b.db.gz")
	if err := gzipFile(src, gz); err != nil {
		t.Fatal(err)
	}
	defer func(f func(string) int64) { unpackRoom = f }(unpackRoom)
	for _, f := range []string{src, gz} {
		unpackRoom = func(string) int64 { return fi.Size() }
		if err := stageCopy(f, filepath.Join(dir, "stage.db"), &prepJob{}); err != nil {
			t.Errorf("%s 刚好装得下：%v", filepath.Base(f), err)
		}
		unpackRoom = func(string) int64 { return fi.Size() - 1 }
		if err := stageCopy(f, filepath.Join(dir, "stage.db"), &prepJob{}); err == nil || !strings.Contains(err.Error(), "空间不够") {
			t.Errorf("%s 装不下应该说清楚：%v", filepath.Base(f), err)
		}
	}
}
