package store

import (
	"context"
	"database/sql/driver"
	"path/filepath"
	"testing"
)

type noConn struct{ driver.Conn }

// 写进 PostgreSQL 的文字要去掉 NUL 和不是 UTF-8 的字节；SQLite 原样存。
func TestPGText(t *testing.T) {
	gbk := "\xb1\xb8\xb7\xdd ok"
	for in, want := range map[string]string{"备份 ok": "备份 ok", "a\x00b": "ab", "半个字" + "备"[:2]: "半个字\uFFFD", gbk: "\uFFFD ok"} {
		if got := pgText(in); got != want {
			t.Errorf("%q → %q，应该是 %q", in, got, want)
		}
	}
	for _, pg := range []bool{true, false} {
		nv := &driver.NamedValue{Value: gbk}
		_ = (&wrapConn{inner: noConn{}, pg: pg}).CheckNamedValue(nv)
		if (nv.Value == gbk) == pg {
			t.Errorf("pg=%v：%q", pg, nv.Value)
		}
	}
}

// 整库复制：目标库里 Nodelux 自己的旧数据换掉，别的程序的表不碰。
func TestCopyAllKeepsForeignTables(t *testing.T) {
	src, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer src.DB.Close()
	dst, err := OpenSQLiteRaw(filepath.Join(t.TempDir(), "x.db"), false)
	if err != nil {
		t.Fatal(err)
	}
	defer dst.Close()
	for _, q := range []string{`CREATE TABLE other_app(id INTEGER, v TEXT)`, `INSERT INTO other_app VALUES(1,'别人的')`} {
		if _, err := dst.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	if err := InitSchema(dst); err != nil {
		t.Fatal(err)
	}
	if _, err := dst.Exec(`INSERT INTO settings(k,v) VALUES('mark','"旧"')`); err != nil {
		t.Fatal(err)
	}
	if err := src.SetSetting("mark", "新"); err != nil {
		t.Fatal(err)
	}
	if _, err := CopyAll(context.Background(), src.DB, KindSQLite, dst, KindSQLite, nil); err != nil {
		t.Fatal(err)
	}
	var v string
	if err := dst.QueryRow(`SELECT v FROM settings WHERE k='mark'`).Scan(&v); err != nil || v != `"新"` {
		t.Errorf("复制后的设置：%q %v", v, err)
	}
	if count(dst, "other_app") != 1 {
		t.Error("别的程序的表不能动")
	}
}

// 源库是空的（多半是连错了库）：要报错，目标库里的数据不能动。
func TestCopyAllEmptySource(t *testing.T) {
	src, err := OpenSQLiteRaw(filepath.Join(t.TempDir(), "empty.db"), false)
	if err != nil {
		t.Fatal(err)
	}
	defer src.Close()
	dst, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer dst.DB.Close()
	if err := dst.SetSetting("mark", "原来的"); err != nil {
		t.Fatal(err)
	}
	if _, err := CopyAll(context.Background(), src, KindSQLite, dst.DB, dst.Kind, nil); err == nil {
		t.Error("源库是空的，应该报错")
	}
	var mark string
	if _, err := dst.GetSetting("mark", &mark); err != nil || mark != "原来的" {
		t.Errorf("目标库里的数据没了：%q %v", mark, err)
	}
}

// 存了新的连接信息、还没重启：读的还是面板正在用的库；库没变、只改了账号密码的，用新的才连得上。
func TestInUse(t *testing.T) {
	t.Setenv("DATABASE_URL", "")
	now := PGConfig{Enabled: true, Host: "db1", Port: 5432, Database: "a", Username: "u", Password: "旧"}
	st := &Store{Kind: KindPG, Dir: t.TempDir(), pg: now}
	pw, host, name := now, now, now
	pw.Password, host.Host, name.Database = "新", "db2", "b"
	for _, c := range []struct {
		name        string
		saved, want PGConfig
	}{{"没改过", now, now}, {"只改了密码", pw, pw}, {"换了服务器", host, now}, {"换了库名", name, now}} {
		if err := SaveDBConfig(st.Dir, DBConfig{Type: KindPG, PG: c.saved}); err != nil {
			t.Fatal(err)
		}
		if got := st.InUse(); got != c.want {
			t.Errorf("%s：%+v，应该是 %+v", c.name, got, c.want)
		}
	}
}

// PostgreSQL 下保存了别的连接信息、还没重启时做备份：备份的是正在用的库，不是新填的那个。
func TestExportAfterConfigChange(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.DB.Close()
	if !st.IsPG() {
		t.Skip("只有 PostgreSQL 有连接信息")
	}
	if err := st.SetSetting("mark", "在用的"); err != nil {
		t.Fatal(err)
	}
	c := LoadDBConfig(st.Dir)
	c.PG.Host, c.PG.Port = "127.0.0.1", 1
	if err := SaveDBConfig(st.Dir, c); err != nil {
		t.Fatal(err)
	}
	out := filepath.Join(t.TempDir(), "x.db")
	if err := st.ExportSQLite(context.Background(), out); err != nil {
		t.Fatal(err)
	}
	db, err := OpenSQLiteRaw(out, false)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var v string
	if err := db.QueryRow(`SELECT v FROM settings WHERE k='mark'`).Scan(&v); err != nil || v != `"在用的"` {
		t.Errorf("备份里的内容不对：%q %v", v, err)
	}
}

// 源库里没有的表（备份来自旧版本），目标库里对应的旧数据要清空。
func TestCopyAllClearsMissingTables(t *testing.T) {
	src, err := OpenSQLiteRaw(filepath.Join(t.TempDir(), "old.db"), false)
	if err != nil {
		t.Fatal(err)
	}
	defer src.Close()
	for _, q := range []string{`CREATE TABLE settings(k TEXT PRIMARY KEY, v TEXT NOT NULL)`, `INSERT INTO settings VALUES('mark','"旧版"')`} {
		if _, err := src.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	dst, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer dst.DB.Close()
	if _, err := dst.DB.Exec(`INSERT INTO ssh_host_keys(sid,addr,key,seen_at) VALUES('a','x','k',1)`); err != nil {
		t.Fatal(err)
	}
	if _, err := CopyAll(context.Background(), src, KindSQLite, dst.DB, dst.Kind, nil); err != nil {
		t.Fatal(err)
	}
	var mark string
	if ok, err := dst.GetSetting("mark", &mark); !ok || err != nil || mark != "旧版" || count(dst.DB, "ssh_host_keys") != 0 {
		t.Errorf("复制后：%q %v，旧数据还剩 %d 条", mark, err, count(dst.DB, "ssh_host_keys"))
	}
}
