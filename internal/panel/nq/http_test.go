package nq

import (
	"slices"
	"testing"
	"time"
)

// 故障记录：多数节点失败才算；断了数据的不能算一直在故障；分几次读和一次读完要一样。
func TestHTTPDowns(t *testing.T) {
	e, _ := hourlyEngine(t, 0, 1)
	base := time.Now().Unix()/60*60 - 6*3600
	at := func(m int64) int64 { return base + m*60 }
	fill := func(from, to int64, ok, fail int) {
		t.Helper()
		for m := from; m < to; m++ {
			if _, err := e.db.Exec(`INSERT INTO nq_http(tid,ts,ok,fail) VALUES('ta',?,?,?)`, at(m), ok, fail); err != nil {
				t.Fatal(err)
			}
		}
	}
	fill(0, 10, 3, 0)
	fill(10, 20, 1, 2) // 多数节点失败 10 分钟
	fill(20, 30, 2, 1) // 少数节点失败，不算故障
	fill(30, 32, 0, 3) // 2 分钟就恢复
	fill(32, 40, 3, 0)
	fill(40, 43, 0, 3) // 故障中断了数据，半小时后才又有结果
	fill(73, 80, 3, 0)
	fill(80, 100, 0, 3)
	want := []HTTPDown{{at(10), at(20), at(19), false}, {at(30), at(32), at(31), false}, {at(40), at(43), at(42), true}, {at(80), 0, at(99), false}}
	check := func(what string, now int64) {
		t.Helper()
		if got := e.HTTPDowns("ta", now); !slices.Equal(got, want) {
			t.Errorf("%s：%+v，应该是 %+v", what, got, want)
		}
	}
	for m := int64(5); m < 101; m += 7 {
		e.HTTPDowns("ta", at(m)+30)
	}
	check("分几次读", at(101)+30)
	e.forgetHTTPDays()
	check("一次读完", at(101)+30)

	want[3] = HTTPDown{at(80), at(100), at(99), true}
	check("一直没有新数据", at(120))

	e.forgetHTTPDays()
	fill(100, 110, 3, 0)
	want[3].Lost = false
	check("恢复了", at(111)+30)
	check("再读一次", at(130))
}
