package store

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
)

// PostgreSQL 的备份、切回 SQLite 都是把整库写进一个新文件：硬盘放得下一份就要能写成；
// 放不下要报错，不能把残缺的文件当成写好了。
func TestExportSmallDisk(t *testing.T) {
	if os.Getuid() != 0 {
		t.Skip("要 root 才能挂一块小硬盘")
	}
	src, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer src.DB.Close()
	const rows = 3000
	tx, err := src.DB.Begin()
	if err != nil {
		t.Fatal(err)
	}
	for i := range rows {
		if _, err := tx.Exec(`INSERT INTO settings(k,v) VALUES(?,?)`, fmt.Sprintf("zz%06d", i), `"`+strings.Repeat("a", 4000)+`"`); err != nil {
			t.Fatal(err)
		}
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	var pages, size int64
	if err := src.DB.QueryRow(`PRAGMA page_count`).Scan(&pages); err != nil {
		t.Fatal(err)
	}
	if err := src.DB.QueryRow(`PRAGMA page_size`).Scan(&size); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		pct int64
		ok  bool
	}{{60, false}, {120, true}, {150, true}, {180, true}, {300, true}} {
		dir := t.TempDir()
		if err := syscall.Mount("tmpfs", dir, "tmpfs", 0, fmt.Sprintf("size=%d", pages*size*c.pct/100)); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = syscall.Unmount(dir, 0) })
		p := filepath.Join(dir, "x.db")
		err := src.ExportSQLite(context.Background(), p)
		if (err == nil) != c.ok {
			t.Errorf("硬盘有库的 %d%% 大：%v", c.pct, err)
		}
		if err != nil {
			if !DiskFull(err) {
				t.Errorf("硬盘有库的 %d%% 大：要认得出是硬盘满了，%v", c.pct, err)
			}
			if left, _ := os.ReadDir(dir); len(left) != 0 {
				t.Errorf("硬盘有库的 %d%% 大：没写成的文件要删掉，%v", c.pct, left)
			}
			continue
		}
		db, err := OpenSQLiteRaw(p, false)
		if err != nil {
			t.Fatal(err)
		}
		var n int
		var chk string
		err = db.QueryRow(`SELECT COUNT(*) FROM settings WHERE k LIKE 'zz%'`).Scan(&n)
		_ = db.QueryRow(`PRAGMA integrity_check`).Scan(&chk)
		db.Close()
		if n != rows || chk != "ok" {
			t.Errorf("硬盘有库的 %d%% 大：说写好了，实际只有 %d 行（应有 %d），%v，检查结果 %.80q", c.pct, n, rows, err, chk)
		}
	}
}
