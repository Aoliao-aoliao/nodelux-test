package store

import (
	"testing"
	"time"
)

// 同一毫秒添加的节点、分组，更新其中一个以后顺序不能变（PostgreSQL 更新一行会换位置）。
func TestOrderStableAfterUpdate(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.DB.Close()
	for _, id := range []string{"b", "a", "c"} {
		if err := s.SaveServer(&Server{SID: id, Name: id, Status: 1, APIKey: "k" + id, CreatedAt: 1000}); err != nil {
			t.Fatal(err)
		}
		if _, err := s.DB.Exec(`INSERT INTO groups(id,name,top,is_default,created_at) VALUES(?,?,0,0,1000)`, "g"+id, id); err != nil {
			t.Fatal(err)
		}
	}
	order := func() (out string) {
		vs, err := s.Servers()
		if err != nil {
			t.Fatal(err)
		}
		for _, v := range vs {
			out += v.SID
		}
		gs, err := s.Groups()
		if err != nil {
			t.Fatal(err)
		}
		for _, g := range gs {
			if !g.IsDefault {
				out += " " + g.ID
			}
		}
		return
	}
	want := order()
	for _, id := range []string{"a", "b"} {
		v, err := s.Server(id)
		if err != nil {
			t.Fatal(err)
		}
		v.Notes = "改一下"
		if err := s.SaveServer(v); err != nil {
			t.Fatal(err)
		}
		if err := s.RenameGroup("g"+id, id+"2"); err != nil {
			t.Fatal(err)
		}
		if got := order(); got != want {
			t.Fatalf("改了 %s 以后顺序变了：%s → %s", id, want, got)
		}
	}
}

// 刚读失败过的设置，马上写回去的多半是拿空的改出来的：不让写，过一会再试。
func TestSettingReadFailBlocksWrite(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.DB.Close()
	exec := func(q string) {
		if _, err := st.DB.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	if err := st.SetSetting("k", map[string]int{"a": 1}); err != nil {
		t.Fatal(err)
	}
	exec(`ALTER TABLE settings RENAME TO settings2`)
	m := map[string]int{}
	if _, err := st.GetSetting("k", &m); err == nil {
		t.Fatal("应该读不到")
	}
	exec(`ALTER TABLE settings2 RENAME TO settings`)
	m["b"] = 2
	if st.SetSetting("k", m) == nil {
		t.Error("刚才没读到，不能写回去")
	}
	if err := st.SetSetting("other", 1); err != nil {
		t.Errorf("别的设置不受影响：%v", err)
	}
	m = nil
	if _, err := st.GetSetting("k", &m); err != nil || m["a"] != 1 {
		t.Errorf("原来的内容要在：%v %v", m, err)
	}
}

// 一次存几项：有一项存不进去，其余的也不能变。
func TestSetSettingsAllOrNothing(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.DB.Close()
	check := func(when string, a, b int) {
		t.Helper()
		var ga, gb int
		if _, err := st.GetSetting("a", &ga); err != nil {
			t.Fatal(err)
		}
		if _, err := st.GetSetting("b", &gb); err != nil {
			t.Fatal(err)
		}
		if ga != a || gb != b {
			t.Errorf("%s：得到 %d、%d，应为 %d、%d", when, ga, gb, a, b)
		}
	}
	if err := st.SetSettings(map[string]any{"a": 1, "b": 2}); err != nil {
		t.Fatal(err)
	}
	check("两项都存", 1, 2)
	st.unread.Mark("b")
	if st.SetSettings(map[string]any{"a": 3, "b": 4}) == nil {
		t.Error("有一项刚才没读到，不能存")
	}
	st.unread.m.Clear()
	check("有一项刚才没读到", 1, 2)
	if st.Kind == KindPG {
		return
	}
	if _, err := st.DB.Exec(`CREATE TRIGGER full BEFORE UPDATE ON settings WHEN NEW.k='b' BEGIN SELECT RAISE(ABORT, 'no'); END`); err != nil {
		t.Fatal(err)
	}
	if st.SetSettings(map[string]any{"a": 5, "b": 6}) == nil {
		t.Error("第二项没写进去，要报错")
	}
	check("存到一半失败", 1, 2)
}

// 数据库把连接断开（重启、被管理员踢掉）以后，紧接着的查询自动换新连接，不报错；
// 事务里的不行：前面做的已经没了，要报错让整件事重来。
func TestReadRetriedAfterConnLoss(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.DB.Close()
	if st.Kind != KindPG {
		t.Skip("只有 PostgreSQL 会断开连接")
	}
	p, _ := ActivePG(st.Dir)
	adm, err := OpenPGRaw(p, false)
	if err != nil {
		t.Fatal(err)
	}
	defer adm.Close()
	kill := func() {
		if _, err := adm.Exec(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()`); err != nil {
			t.Fatal(err)
		}
		time.Sleep(50 * time.Millisecond)
	}
	for i := range 5 {
		if err := st.SetSetting("k", i); err != nil { // 刚用过的连接，驱动不会先试一下还通不通
			t.Fatal(err)
		}
		kill()
		n := -1
		if _, err := st.GetSetting("k", &n); err != nil || n != i {
			t.Errorf("第 %d 次断开后：%v，读到 %d", i+1, err, n)
		}
	}
	tx, err := st.DB.Begin()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(`UPDATE settings SET v='9' WHERE k='k'`); err != nil {
		t.Fatal(err)
	}
	kill()
	var v string
	if err := tx.QueryRow(`SELECT v FROM settings WHERE k='k'`).Scan(&v); err == nil {
		t.Error("事务里断开后不能当没事")
	}
	_ = tx.Rollback()
	if err := st.DB.QueryRow(`SELECT v FROM settings WHERE k='k'`).Scan(&v); err != nil || v != "4" {
		t.Errorf("事务没做完，应还是原来的：%q %v", v, err)
	}
}
