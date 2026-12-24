package nq

import (
	"fmt"
	"sync"
	"testing"
)

// 几处同时改：最后留在内存里的要和数据库一致，先读的不能盖掉后读的。
func TestReloadOrder(t *testing.T) {
	e, _ := hourlyEngine(t, 0, 0)
	x := &Target{Name: "x", Host: "x.example", TestType: "tcping", Mode: "specific"}
	if err := e.SaveTarget(x, nil); err != nil {
		t.Fatal(err)
	}
	for i := range 40 {
		var wg sync.WaitGroup
		for k := range 8 {
			wg.Go(func() {
				if _, err := e.Bind(x.ID, fmt.Sprintf("n%d-%d", i, k), true); err != nil {
					t.Error(err)
				}
			})
		}
		wg.Wait()
		if got, want := len(e.Bindings(x.ID)), (i+1)*8; got != want {
			t.Fatalf("第 %d 轮：绑定了 %d 台，内存里只有 %d 台", i+1, want, got)
		}
	}
}

// 改完没能重新读出来（数据库刚好断开）：先用原来的，等会儿自己补读。
func TestReloadCatchUp(t *testing.T) {
	e, _ := hourlyEngine(t, 0, 0)
	rename := func(from, to string) {
		t.Helper()
		if _, err := e.db.Exec(`ALTER TABLE ` + from + ` RENAME TO ` + to); err != nil {
			t.Fatal(err)
		}
	}
	old := &Target{Name: "原来的", Host: "old.example", TestType: "tcping", Mode: "all"}
	if err := e.SaveTarget(old, nil); err != nil {
		t.Fatal(err)
	}
	rename("nq_bind", "nq_bind_off")
	x := &Target{Name: "新的", Host: "new.example", TestType: "tcping", Mode: "all"}
	if err := e.SaveTarget(x, nil); err != nil {
		t.Fatal(err)
	}
	if e.Target(old.ID) == nil || e.Target(x.ID) != nil {
		t.Fatal("没读全时应该先用原来的")
	}
	e.catchUp() // 还没恢复：接着等
	rename("nq_bind_off", "nq_bind")
	e.catchUp()
	if e.Target(old.ID) == nil || e.Target(x.ID) == nil {
		t.Error("恢复以后没有补读")
	}
	if e.stale.Load() {
		t.Error("补读成功了还当成没读到")
	}
}
