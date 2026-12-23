package store

import "testing"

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
