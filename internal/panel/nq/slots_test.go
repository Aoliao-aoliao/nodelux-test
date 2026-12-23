package nq

import (
	"math"
	"testing"
	"time"
)

// 数据库按格合计的结果要和逐行取出来算的一样（包括还没汇总的最近一段、晚高峰）
func TestSlotsSameAsFetch(t *testing.T) {
	e, now := hourlyEngine(t, 2, 3)
	for _, c := range []struct {
		g    Gran
		step int64
		n    int
	}{{Gran5m, 3600, 24}, {Gran5m, 900, 24}, {GranM, 150, 12}} {
		end := now / 60 * 60
		start := end - c.step*int64(c.n)
		got, err := e.Slots(c.g, "sa", start, end, c.step, c.n)
		if err != nil {
			t.Fatal(err)
		}
		rows, err := e.Fetch(c.g, "sa", "", start, end)
		if err != nil {
			t.Fatal(err)
		}
		type sums struct {
			slot map[int64]*[7]float64
			peak [7]float64
		}
		want := map[string]*sums{}
		put := func(a *[7]float64, r Row) {
			for i, p := range []*float64{r.Avg, r.Loss, r.Jit} {
				if p != nil {
					a[i*2] += *p
					a[i*2+1]++
				}
			}
			if r.Max != nil {
				a[6] = max(a[6], *r.Max)
			}
		}
		for _, r := range rows {
			if r.TS < start || r.TS >= end {
				continue
			}
			if want[r.TID] == nil {
				want[r.TID] = &sums{slot: map[int64]*[7]float64{}}
			}
			w, i := want[r.TID], (r.TS-start)/c.step
			if w.slot[i] == nil {
				w.slot[i] = &[7]float64{}
			}
			put(w.slot[i], r)
			if time.Unix(r.TS, 0).UTC().Add(8*time.Hour).Hour() >= 20 {
				put(&w.peak, r)
			}
		}
		same := func(what string, g *SlotSum, w *[7]float64) {
			t.Helper()
			mx := 0.0
			if g.Max != nil {
				mx = *g.Max
			}
			for i, v := range []float64{g.LatSum, float64(g.LatN), g.LossSum, float64(g.LossN), g.JitSum, float64(g.JitN), mx} {
				if math.Abs(v-w[i]) > 1e-6 {
					t.Fatalf("%s %s 第 %d 项：%v，应为 %v", c.g.Name, what, i, v, w[i])
				}
			}
		}
		if len(want) != 3 || len(got) != 3 {
			t.Fatalf("%s 目标数不对：%d / %d", c.g.Name, len(got), len(want))
		}
		for tid, w := range want {
			for i := range got[tid].Slot {
				if w.slot[int64(i)] == nil {
					w.slot[int64(i)] = &[7]float64{}
				}
				same(tid, &got[tid].Slot[i], w.slot[int64(i)])
			}
			same(tid+" 晚高峰", &got[tid].Peak, &w.peak)
		}
	}
}

func BenchmarkBoard30d(b *testing.B) {
	e, now := hourlyEngine(b, 0, 20)
	tx, _ := e.db.Begin()
	for g := 0; g < 20; g++ {
		for h := int64(1); h <= 720; h++ {
			_, _ = tx.Exec(`INSERT INTO nq_h(sid,tid,ts,avg,min,max,loss,lossmax,jit,sent,recv) VALUES('sa',?,?,50,40,60,1,2,3,60,59)`, "t"+string(rune('a'+g)), now/3600*3600-h*3600)
		}
	}
	_ = tx.Commit()
	_ = e.SetKV("wm.h", now/3600*3600)
	end := now / 3600 * 3600
	b.Run("fetch", func(b *testing.B) {
		for i := 0; i < b.N; i++ {
			_, _ = e.Fetch(GranH, "sa", "", end-720*3600, end)
		}
	})
	b.Run("slots", func(b *testing.B) {
		for i := 0; i < b.N; i++ {
			_, _ = e.Slots(GranH, "sa", end-720*3600, end, 86400, 30)
		}
	})
}
