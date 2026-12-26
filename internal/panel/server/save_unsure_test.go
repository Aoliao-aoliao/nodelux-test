package server

// 数据库在别的机器上（PostgreSQL）：写入发出去了，连接却在等回话时断开，这一次存没存上面板不知道。
// 要照实说「不确定，先刷新看一下」，不能一口咬定没存上；数据库明确回了错的，照旧说没存上。

import (
	"database/sql"
	"strings"
	"testing"
	"time"

	"nodelux/internal/panel/store"
)

func TestSaveUnsure(t *testing.T) {
	e := newSecEnv(t, "public")
	db := e.s.store.DB
	if e.s.store.IsPG() {
		time.Sleep(store.UnsureFresh()) // 别的测试留下的不算
	}
	// 数据库明确回了错：确定没存上，提示里不能多出「不确定」
	if _, err := db.Exec(`INSERT INTO nlx_no_such_table(x) VALUES(1)`); err == nil || store.WriteUnsure() {
		t.Fatalf("写一张不存在的表：%v，说成不确定 %v", err, store.WriteUnsure())
	}
	if got := explain(500, "保存失败"); strings.Contains(got, "不确定") {
		t.Fatalf("确定没存上的，提示成了：%s", got)
	}
	if !e.s.store.IsPG() {
		t.Skip("SQLite 在本机，报错就是没存上；连接在等回话时断开的只有 PostgreSQL 才有")
	}
	mustDo(t, e.s.store.SetSetting("nlx-unsure", 1))
	other, err := sql.Open("pgx", store.LoadDBConfig(e.dir).PG.DSN()) // 另开一条连接，去把面板那条掐断
	mustDo(t, err)
	defer other.Close()
	// slow 发一条要 5 秒才写完的命令，写到一半把它那条连接掐断，返回它报的错
	slow := func(run func(q string) error) error {
		done := make(chan error, 1)
		go func() {
			done <- run(`UPDATE settings SET v='2' WHERE k='nlx-unsure' AND (SELECT count(*) FROM pg_sleep(5)) >= 0`)
		}()
		for i := 0; ; i++ {
			var n int
			_ = other.QueryRow(`SELECT count(*) FROM (SELECT pg_terminate_backend(pid) FROM pg_stat_activity
				WHERE pid <> pg_backend_pid() AND state = 'active' AND query LIKE '%pg_sleep(5)%') x`).Scan(&n)
			if n > 0 {
				break
			}
			if i > 80 {
				t.Fatal("没找到正在写的那条连接")
			}
			time.Sleep(50 * time.Millisecond)
		}
		select {
		case err := <-done:
			return err
		case <-time.After(20 * time.Second):
			t.Fatal("连接掐断了，写入却一直不返回")
			return nil
		}
	}

	// 事务里写到一半断开：整个事务都不算数，确定没存上
	tx, err := db.Begin()
	mustDo(t, err)
	err = slow(func(q string) error { _, err := tx.Exec(q); return err })
	_ = tx.Rollback()
	if err == nil || store.WriteUnsure() {
		t.Errorf("事务里写到一半断开：%v，说成不确定 %v", err, store.WriteUnsure())
	}

	// 不在事务里：这条命令自己就是一次提交，发出去以后断开，说不准
	err = slow(func(q string) error { _, err := db.Exec(q); return err })
	if err == nil || !store.WriteUnsure() {
		t.Fatalf("写到一半连接断开：%v，记成不确定 %v", err, store.WriteUnsure())
	}
	if got := explain(500, "保存失败"); !strings.Contains(got, "不确定有没有存上") || !strings.Contains(got, "刷新") {
		t.Errorf("提示应该照实说不确定：%s", got)
	}
	if got := explain(400, "名称不能为空"); strings.Contains(got, "不确定") {
		t.Errorf("不是没存上的提示，不该带上：%s", got)
	}
	time.Sleep(store.UnsureFresh())
	if got := explain(500, "保存失败"); strings.Contains(got, "不确定") {
		t.Errorf("过了一会儿别的请求再失败，不该还说不确定：%s", got)
	}
	var v string
	mustDo(t, db.QueryRow(`SELECT v FROM settings WHERE k='nlx-unsure'`).Scan(&v)) // 断开以后自己会重新连上
	if v != "1" {
		t.Errorf("被掐断的那次写入不该生效：%s", v)
	}
}
