package server

// 数据库在别的机器上（PostgreSQL）：写入发出去了，连接却在等回话时断开，这一次存没存上面板不知道。
// 要照实说「不确定，先刷新看一下」，不能一口咬定没存上；数据库明确回了错的，照旧说没存上。
// 「说不准」跟着那一次写入的错误走：只有拿到这个错误的请求这么说，同一时刻别的请求失败不能跟着说。

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"nodelux/internal/panel/store"
)

func TestSaveUnsure(t *testing.T) {
	e := newSecEnv(t, "public")
	db := e.s.store.DB
	// said 手里拿着这些错误回一个失败，页面上看到的是什么
	said := func(status int, msg string, errs ...error) string {
		rec := httptest.NewRecorder()
		fail(rec, status, "INTERNAL", msg, errs...)
		var out struct{ Message string }
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatalf("回复不是 JSON：%s", rec.Body.String())
		}
		return out.Message
	}
	// 数据库明确回了错：确定没存上，提示里不能多出「不确定」
	_, err := db.Exec(`INSERT INTO nlx_no_such_table(x) VALUES(1)`)
	if err == nil || store.Unsure(err) {
		t.Fatalf("写一张不存在的表：%v，认成不确定 %v", err, store.Unsure(err))
	}
	if got := said(500, "保存失败", err); strings.Contains(got, "不确定") {
		t.Fatalf("确定没存上的，提示成了：%s", got)
	}
	if !e.s.store.IsPG() {
		t.Skip("SQLite 在本机，报错就是没存上；连接在等回话时断开的只有 PostgreSQL 才有")
	}
	mustDo(t, e.s.store.SetSetting("nlx-unsure", 1))
	other, err := sql.Open("pgx", store.LoadDBConfig(e.dir).PG.DSN()) // 另开一条连接，去把面板那条掐断
	mustDo(t, err)
	defer other.Close()
	// slow 做一件要 5 秒才完的事（run），做到一半把它那条连接掐断，返回它报的错。like 是那条连接上正在跑的命令长什么样；
	// 只找这个测试自己的库，别的测试同时在跑的连接不能碰
	slow := func(run func() error, like string) error {
		done := make(chan error, 1)
		go func() { done <- run() }()
		for i := 0; ; i++ {
			var n int
			_ = other.QueryRow(`SELECT count(*) FROM (SELECT pg_terminate_backend(pid) FROM pg_stat_activity
				WHERE pid <> pg_backend_pid() AND datname = current_database() AND state = 'active' AND lower(query) LIKE $1) x`, like).Scan(&n)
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
	const q = `UPDATE settings SET v='2' WHERE k='nlx-unsure' AND (SELECT count(*) FROM pg_sleep(5)) >= 0`

	// 事务里写到一半断开：整个事务都不算数，确定没存上
	tx, err := db.Begin()
	mustDo(t, err)
	err = slow(func() error { _, err := tx.Exec(q); return err }, "%pg_sleep(5)%")
	_ = tx.Rollback()
	if err == nil || store.Unsure(err) {
		t.Errorf("事务里写到一半断开：%v，认成不确定 %v", err, store.Unsure(err))
	}

	// 不在事务里：这条命令自己就是一次提交，发出去以后断开，说不准
	err = slow(func() error { _, err := db.Exec(q); return err }, "%pg_sleep(5)%")
	if err == nil || !store.Unsure(err) {
		t.Fatalf("写到一半连接断开：%v，认成不确定 %v", err, store.Unsure(err))
	}
	if cause := store.UnsureCause(err); cause == nil || strings.Contains(cause.Error(), "不确定") {
		t.Errorf("数据库当时报的原话要留着（记日志用）：%v", cause)
	}
	for name, got := range map[string]string{
		"把错误交给 fail":     said(500, "保存失败", err),
		"外面又包了一层":        said(500, "保存失败", fmt.Errorf("认证没有存上：%w", err)),
		"好几个错误里有一个":      said(500, "保存失败", nil, err),
		"saveText":       saveText("保存失败", err),
		"提示里带着错误原话的":     said(500, "删除失败，节点还在："+whyText(err)),
		"提示里带着原话、又交了错误的": said(500, "删除失败，节点还在："+whyText(err), err),
	} {
		if !strings.Contains(got, "不确定有没有存上") || !strings.Contains(got, "刷新") {
			t.Errorf("%s：提示应该照实说不确定：%s", name, got)
		}
		if strings.Count(got, "不确定有没有存上") != 1 || strings.Contains(got, "SQLSTATE") {
			t.Errorf("%s：这句话只说一遍，也不带数据库的英文原话：%s", name, got)
		}
	}
	// 一批节点一台都没删掉：平时说「节点都还在」；里面有说不准删没删掉的，这句就不能说
	if got := noneDropped("删除失败", []error{fmt.Errorf("别的原因"), fmt.Errorf("账单历史没有存上：%w", err)}); got != "删除失败" {
		t.Errorf("有说不准的，不能说节点都还在：%s", got)
	}
	if got := noneDropped("删除失败", []error{fmt.Errorf("别的原因")}); got != "删除失败，节点都还在" {
		t.Errorf("都是明确没删掉的，照旧说节点都还在：%s", got)
	}
	// 同一时刻别的请求失败（手里没有这个错误）：不能跟着说不确定。后台自己写监控数据时断开的也是这样
	for name, got := range map[string]string{
		"别的请求没存上": said(500, "保存失败"),
		"别的请求读不出": said(500, "读取失败"),
		"拿着别的错误的": said(500, "保存失败", fmt.Errorf("别的原因")),
		"不是没存上的":  said(400, "名称不能为空"),
		"explain": explain(500, "保存失败"),
	} {
		if strings.Contains(got, "不确定") {
			t.Errorf("%s：不该说不确定：%s", name, got)
		}
	}

	// 提交事务的那一下断开：约束推迟到提交时才检查，检查里睡 5 秒，这期间把连接掐断，提交成没成说不准
	for _, ddl := range []string{
		`CREATE TABLE nlx_unsure_t(x int)`,
		`CREATE FUNCTION nlx_unsure_f() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN PERFORM pg_sleep(5); RETURN NULL; END'`,
		`CREATE CONSTRAINT TRIGGER nlx_unsure_g AFTER INSERT ON nlx_unsure_t DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION nlx_unsure_f()`,
	} {
		_, err := other.Exec(ddl)
		mustDo(t, err)
	}
	tx, err = db.Begin()
	mustDo(t, err)
	_, err = tx.Exec(`INSERT INTO nlx_unsure_t(x) VALUES(1)`)
	mustDo(t, err)
	err = slow(tx.Commit, "commit%")
	if err == nil || !store.Unsure(err) {
		t.Errorf("提交时连接断开：%v，认成不确定 %v", err, store.Unsure(err))
	}

	var v string
	mustDo(t, db.QueryRow(`SELECT v FROM settings WHERE k='nlx-unsure'`).Scan(&v)) // 断开以后自己会重新连上
	if v != "1" {
		t.Errorf("被掐断的那次写入不该生效：%s", v)
	}
}
