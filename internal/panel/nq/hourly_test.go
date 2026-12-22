package nq

import (
	"io"
	"log/slog"
	"math"
	"math/rand"
	"testing"
	"time"

	"nodelux/internal/panel/store"
)

func hourlyEngine(t testing.TB, nodes, targets int) (*Engine, int64) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.DB.Close() })
	e, err := New(st.DB, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().Unix()
	wm := bucketStart(now-1800, 300) // 最近半小时只有分钟数据
	for g := 0; g < targets; g++ {
		if _, err := st.DB.Exec(`INSERT INTO nq_targets(id,name,test_type,created_at) VALUES(?,?,?,0)`, "t"+string(rune('a'+g)), "x", "tcping"); err != nil {
			t.Fatal(err)
		}
	}
	tx, _ := st.DB.Begin()
	ins := func(tbl, sid, tid string, ts int64) {
		var avg, loss any = 20 + rand.Float64()*200, float64(rand.Intn(5))
		if rand.Intn(20) == 0 {
			avg, loss = nil, 100.0
		}
		if _, err := tx.Exec(`INSERT INTO `+tbl+`(sid,tid,ts,avg,min,max,loss,lossmax,jit,sent,recv) VALUES(?,?,?,?,?,?,?,?,?,?,?)`, sid, tid, ts, avg, avg, avg, loss, loss, 1, 8, 8); err != nil {
			t.Fatal(err)
		}
	}
	for n := 0; n < nodes; n++ {
		for g := 0; g < targets; g++ {
			sid, tid := "s"+string(rune('a'+n)), "t"+string(rune('a'+g))
			for ts := wm - 2*86400; ts < wm; ts += 300 {
				ins("nq_5m", sid, tid, ts)
			}
			for ts := wm; ts < now; ts += 60 {
				ins("nq_m", sid, tid, ts)
			}
		}
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	if err := e.SetKV("wm."+Gran5m.Name, wm); err != nil {
		t.Fatal(err)
	}
	return e, now
}

// 数据库合计的结果要和逐行取出来算的一样
func TestHourlySumsSameAsFetch(t *testing.T) {
	e, now := hourlyEngine(t, 2, 3)
	from := now/3600*3600 - 23*3600
	got, err := e.HourlySums("sa", from, now+1)
	if err != nil {
		t.Fatal(err)
	}
	rows, err := e.Fetch(Gran5m, "sa", "", from, now+1)
	if err != nil {
		t.Fatal(err)
	}
	want := Hourly{}
	for _, r := range rows {
		if want[r.TID] == nil {
			want[r.TID] = map[int64]*HourSum{}
		}
		b := r.TS / 3600 * 3600
		if want[r.TID][b] == nil {
			want[r.TID][b] = &HourSum{}
		}
		w := want[r.TID][b]
		if r.Avg != nil {
			w.LatSum += *r.Avg
			w.LatN++
		}
		if r.Loss != nil {
			w.LossSum += *r.Loss
			w.LossN++
		}
	}
	if len(want) != 3 || len(got) != len(want) {
		t.Fatalf("目标数不对：%d / %d", len(got), len(want))
	}
	for tid, m := range want {
		if len(got[tid]) != len(m) || len(m) < 23 {
			t.Fatalf("%s 小时数不对：%d / %d", tid, len(got[tid]), len(m))
		}
		for b, w := range m {
			g := got[tid][b]
			if g == nil || g.LatN != w.LatN || g.LossN != w.LossN || math.Abs(g.LatSum-w.LatSum) > 1e-6 || math.Abs(g.LossSum-w.LossSum) > 1e-6 {
				t.Fatalf("%s %d：%+v / %+v", tid, b, g, w)
			}
		}
	}
	// 删节点后不能再拿到旧数据
	e.ForgetNode("sa")
	if got, _ := e.HourlySums("sa", from, now+1); len(got) != 0 {
		t.Fatal("删除节点后还有旧数据")
	}
}

func BenchmarkHome15x12(b *testing.B) {
	e, now := hourlyEngine(b, 15, 12)
	from := now/3600*3600 - 23*3600
	each := func(f func(sid string)) {
		for n := 0; n < 15; n++ {
			f("s" + string(rune('a'+n)))
		}
	}
	b.Run("old", func(b *testing.B) {
		for i := 0; i < b.N; i++ {
			each(func(s string) { _, _ = e.Fetch(Gran5m, s, "", from, now+1) })
		}
	})
	b.Run("new", func(b *testing.B) {
		for i := 0; i < b.N; i++ {
			e.forgetHourly()
			each(func(s string) { _, _ = e.HourlySums(s, from, now+1) })
		}
	})
	b.Run("cached", func(b *testing.B) {
		for i := 0; i < b.N; i++ {
			each(func(s string) { _, _ = e.HourlySums(s, from, now+1) })
		}
	})
}
