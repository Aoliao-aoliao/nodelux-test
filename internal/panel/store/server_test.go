package store

import (
	"errors"
	"testing"
)

// 两处同时读出同一台节点再各自保存：各改各的，互不覆盖；已删除的节点不会被存回来。
func TestSaveServerKeepsOtherChanges(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.DB.Close()
	first := &Server{SID: "a", Name: "hk", Status: 1, Top: 1, ExpireTime: 100}
	first.SetData("billing", map[string]any{"price": 10, "status": "", "graceDays": 3})
	first.SetData("aff_click_total", 1)
	if err := s.SaveServer(first); err != nil {
		t.Fatal(err)
	}
	get := func() *Server {
		v, err := s.Server("a")
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	edit, renew, click := get(), get(), get()

	// 期间：探针上报、拖动排序、自动续期、访客点击
	if err := s.SetAgentInfo("a", "0.3.7", []byte(`{"os":"linux"}`), "1.2.3.4", ""); err != nil {
		t.Fatal(err)
	}
	if err := s.TouchServer("a", 555); err != nil {
		t.Fatal(err)
	}
	renew.ExpireTime, renew.Top = 200, 9
	b := renew.Billing()
	b["status"] = "confirmed"
	renew.SetData("billing", b)
	click.SetData("aff_click_total", 2)
	for _, v := range []*Server{renew, click} {
		if err := s.SaveServer(v); err != nil {
			t.Fatal(err)
		}
	}
	// 编辑：改名、改价、删一项
	edit.Name = "hk2"
	b = edit.Billing()
	b["price"] = 20
	delete(b, "graceDays")
	edit.SetData("billing", b)
	edit.SetData("notes", "n")
	if err := s.SaveServer(edit); err != nil {
		t.Fatal(err)
	}
	v := get()
	b = v.Billing()
	if v.Name != "hk2" || v.ExpireTime != 200 || v.Top != 9 || v.AgentVersion != "0.3.7" || v.Host != "1.2.3.4" || v.LastOnline != 555 || v.AffClicks() != 2 || v.DataString("notes") != "n" {
		t.Errorf("保存后别处的改动丢了：%+v %s", v, v.Data)
	}
	if _, has := b["graceDays"]; b["price"] != 20.0 || b["status"] != "confirmed" || has {
		t.Errorf("账单合并不对：%v", b)
	}
	// 同一个对象接着改、接着存
	edit.Status = 2
	if err := s.SaveServer(edit); err != nil {
		t.Fatal(err)
	}
	if v = get(); v.Status != 2 || v.ExpireTime != 200 {
		t.Errorf("第二次保存不对：%+v", v)
	}

	v.Name = "ghost"
	if err := s.DeleteServer("a"); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveServer(v); !errors.Is(err, ErrNotFound) {
		t.Errorf("已删除的节点还能保存：%v", err)
	}
	if _, err := s.Server("a"); !errors.Is(err, ErrNotFound) {
		t.Error("已删除的节点又出现了")
	}
}

// 存节点时要改的那几项库里已经是这样了（上一遍其实存上了、连接却在等回话时断开，这是再做的第二遍；或者别处先改成了一样的）：
// 没有东西要写，但记着的「读出来时的样子」要跟上，不然同一个节点接着把那一项改回原值时，会被当成没改过、不写。
func TestSaveServerSecondPass(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.DB.Close()
	first := &Server{SID: "a", Name: "hk", Status: 1}
	first.SetData("device", "eth0")
	if err := s.SaveServer(first); err != nil {
		t.Fatal(err)
	}
	get := func() *Server {
		v, err := s.Server("a")
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	mine, landed := get(), get()
	// 「上一遍」其实存上了：库里已经是 eth9，手里这个节点还不知道
	landed.SetData("device", "eth9")
	if err := s.SaveServer(landed); err != nil {
		t.Fatal(err)
	}
	mine.SetData("device", "eth9")
	if err := s.SaveServer(mine); err != nil { // 第二遍：没有东西要写
		t.Fatal(err)
	}
	// 同一个节点接着改回原值：要真的写进去
	mine.SetData("device", "eth0")
	if err := s.SaveServer(mine); err != nil {
		t.Fatal(err)
	}
	if got, _ := get().Data2Raw("device"); string(got) != `"eth0"` {
		t.Errorf("改回原值没有存上：%s", got)
	}
}
