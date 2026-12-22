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
