package server

import (
	"compress/gzip"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"testing"

	"nodelux/internal/panel/store"
)

func TestBackupBeforeUpgrade(t *testing.T) {
	dir := t.TempDir()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	pdir := filepath.Join(dir, "backups", "protection")
	count := func() int { return len(listFiles(pdir, protectNameRe)) }
	run := func() {
		t.Helper()
		if err := BackupBeforeUpgrade(dir, log); err != nil {
			t.Fatal(err)
		}
	}
	open := func(f func(*store.Store)) {
		t.Helper()
		st, err := store.Open(dir)
		if err != nil {
			t.Fatal(err)
		}
		f(st)
		st.DB.Close()
	}
	run()
	if count() != 0 {
		t.Fatal("全新安装不该备份")
	}
	// 0.1.0 的库：没有版本记录
	open(func(st *store.Store) { _ = st.SetSetting("mark", "old-data") })
	run()
	if count() != 1 {
		t.Fatal("旧版本升级没有备份")
	}
	// 副本能打开、数据在
	f, err := os.Open(filepath.Join(pdir, listFiles(pdir, protectNameRe)[0].Name))
	if err != nil {
		t.Fatal(err)
	}
	zr, err := gzip.NewReader(f)
	if err != nil {
		t.Fatal(err)
	}
	out := filepath.Join(t.TempDir(), "x.db")
	w, _ := os.Create(out)
	_, _ = io.Copy(w, zr)
	w.Close()
	f.Close()
	db, err := store.OpenSQLiteRaw(out, false)
	if err != nil {
		t.Fatal(err)
	}
	var v string
	if err := db.QueryRow(`SELECT v FROM settings WHERE k='mark'`).Scan(&v); err != nil || v != `"old-data"` {
		t.Fatalf("副本内容不对：%q %v", v, err)
	}
	db.Close()
	// 同版本重启不重复备份
	open(func(st *store.Store) { _ = MarkAppVersion(st) })
	run()
	if count() != 1 {
		t.Fatal("同版本重启不该再备份")
	}
	// 备份失败要报错，并且不留半成品；修好后能继续
	open(func(st *store.Store) { _ = st.SetSetting(appVersionKey, "0.0.9") })
	if err := os.RemoveAll(pdir); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(pdir, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if BackupBeforeUpgrade(dir, log) == nil {
		t.Fatal("备份失败应该报错")
	}
	_ = os.Remove(pdir)
	run()
	if ents, _ := os.ReadDir(pdir); len(ents) != 1 {
		t.Fatalf("应该只有一份副本：%v", ents)
	}
}
