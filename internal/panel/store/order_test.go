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
