package server

// 提交那一刻和数据库的连接断开、说不准有没有存上的写入，只要是「做两遍结果一样」的（存设置、存节点、删节点），
// 面板自己马上再做一遍：存上了就照常往下做，不再让人去刷新确认，也不会按「没存上」少做后面的事。

import (
	"database/sql"
	"errors"
	"strings"
	"testing"
	"time"

	"nodelux/internal/panel/store"
)

func TestSaveAgain(t *testing.T) {
	e := newSecEnv(t, "public")
	if !e.s.store.IsPG() {
		t.Skip("SQLite 在本机，报错就是没存上；连接在等回话时断开的只有 PostgreSQL 才有")
	}
	other, err := sql.Open("pgx", store.LoadDBConfig(e.dir).PG.DSN()) // 另开一条连接，去把面板那条掐断
	mustDo(t, err)
	defer other.Close()
	// 做了记号的那几行一被写到，触发器先数一下再睡 3 秒：序列不跟着事务回滚，被掐断的那一遍也数得到。
	// 存设置、删节点是单独一句，睡在这一句里；改节点在事务里，要睡在提交的那一下（推迟到提交时才触发），
	// 事务中途断开的整个事务都不算数、确定没存上，不属于「说不准」
	for _, ddl := range []string{
		`CREATE SEQUENCE nlx_again_n`,
		`CREATE FUNCTION nlx_again_f() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN PERFORM nextval(''nlx_again_n''); PERFORM pg_sleep(3); IF TG_OP = ''DELETE'' THEN RETURN OLD; END IF; RETURN NEW; END'`,
		`CREATE TRIGGER nlx_again_s BEFORE INSERT ON settings FOR EACH ROW WHEN (NEW.k = 'nlx-again') EXECUTE FUNCTION nlx_again_f()`,
		`CREATE TRIGGER nlx_again_d BEFORE DELETE ON servers FOR EACH ROW WHEN (OLD.sid = '` + secPriv + `') EXECUTE FUNCTION nlx_again_f()`,
		`CREATE CONSTRAINT TRIGGER nlx_again_u AFTER UPDATE ON servers DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD.sid = '` + secPub + `' AND NEW.name = 'nlx-again') EXECUTE FUNCTION nlx_again_f()`,
	} {
		_, err := other.Exec(ddl)
		mustDo(t, err)
	}
	wrote := func() (n int64) { // 做了记号的行一共被写了几遍
		mustDo(t, other.QueryRow(`SELECT CASE WHEN is_called THEN last_value ELSE 0 END FROM nlx_again_n`).Scan(&n))
		return n
	}
	// cut 开始做 run，等它在触发器里睡着了把面板那条连接掐断一次，返回 run 的结果。只掐这个测试自己的库里睡着的那一条
	cut := func(run func() error) error {
		done := make(chan error, 1)
		go func() { done <- run() }()
		for i := 0; ; i++ {
			var n int
			_ = other.QueryRow(`SELECT count(*) FROM (SELECT pg_terminate_backend(pid) FROM pg_stat_activity
				WHERE pid <> pg_backend_pid() AND datname = current_database() AND state = 'active' AND wait_event = 'PgSleep') x`).Scan(&n)
			if n > 0 {
				break
			}
			if i > 100 {
				t.Fatal("没等到那次写入")
			}
			time.Sleep(50 * time.Millisecond)
		}
		select {
		case err := <-done:
			return err
		case <-time.After(30 * time.Second):
			t.Fatal("连接掐断了，写入却一直不返回")
			return nil
		}
	}

	// 存一项设置：第一遍被掐断，自己再存一遍，存上了
	if err := cut(func() error { return e.s.store.SetSetting("nlx-again", 2) }); err != nil {
		t.Fatalf("存设置时连接断开，再存一遍应该存上：%v（说不准 %v）", err, store.Unsure(err))
	}
	if n := wrote(); n != 2 {
		t.Errorf("存设置应该正好做两遍（第一遍被掐断），实际 %d 遍", n)
	}
	var got int
	if has, err := e.s.store.GetSetting("nlx-again", &got); err != nil || !has || got != 2 {
		t.Errorf("设置没有存上：%v %v %d", has, err, got)
	}

	// 改一台节点：名字和 data 里的一项都要存上
	v, err := e.s.store.Server(secPub)
	mustDo(t, err)
	v.Name = "nlx-again"
	v.SetData("device", "nlxagain0")
	before := wrote()
	if err := cut(func() error { return e.s.store.SaveServer(v) }); err != nil {
		t.Fatalf("存节点时连接断开，再存一遍应该存上：%v（说不准 %v）", err, store.Unsure(err))
	}
	if n := wrote() - before; n != 2 {
		t.Errorf("存节点应该正好做两遍，实际 %d 遍", n)
	}
	if v2, err := e.s.store.Server(secPub); err != nil || v2.Name != "nlx-again" || !strings.Contains(string(v2.Data), "nlxagain0") {
		t.Errorf("节点的改动没有存上：%v", err)
	}

	// 删一台节点（留账单历史）：删掉了，账单历史留着，它名下别的表也清了——原来说不准时这些都不做
	v, err = e.s.store.Server(secPriv)
	mustDo(t, err)
	before = wrote()
	if err := cut(func() error { return e.s.dropKeepingBill(v) }); err != nil {
		t.Fatalf("删节点时连接断开，再删一遍应该删掉：%v（说不准 %v）", err, store.Unsure(err))
	}
	if n := wrote() - before; n != 2 {
		t.Errorf("删节点应该正好做两遍，实际 %d 遍", n)
	}
	if _, err := e.s.store.Server(secPriv); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("节点应该已经删掉：%v", err)
	}
	var left int
	mustDo(t, e.s.store.DB.QueryRow(`SELECT count(*) FROM ssh_credentials WHERE sid=?`, secPriv).Scan(&left))
	if left != 0 {
		t.Errorf("删掉的节点保存的 SSH 认证还在：%d 条", left)
	}
	kept := false
	for _, h := range e.s.billingHistory() {
		kept = kept || (h.SID == secPriv && h.IsDeleted)
	}
	if !kept {
		t.Error("删掉的节点没有留下账单历史")
	}
}
