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

// 过完的小时沿用上次的结果，要和整段重新算的一样；新来的数据也要算进去
func TestHourlySumsIncremental(t *testing.T) {
	e, now := hourlyEngine(t, 1, 2)
	from := now/3600*3600 - 23*3600
	if _, err := e.HourlySums("sa", from-3600, now+1); err != nil { // 上一个小时打开过首页
		t.Fatal(err)
	}
	if _, err := e.db.Exec(`UPDATE nq_m SET avg=avg+500, loss=50 WHERE ts=(SELECT MAX(ts) FROM nq_m)`); err != nil {
		t.Fatal(err)
	}
	e.hourly.m["sa"].at = time.Now().Add(-time.Minute)
	got, err := e.HourlySums("sa", from, now+1)
	if err != nil {
		t.Fatal(err)
	}
	want, done, err := e.hourlySums("sa", from, now+1)
	if err != nil {
		t.Fatal(err)
	}
	if done <= from || done > now {
		t.Fatalf("汇总到哪了：%d（%d ~ %d）", done, from, now)
	}
	if len(got) != 2 || len(got) != len(want) {
		t.Fatalf("目标数：%d / %d", len(got), len(want))
	}
	for tid, m := range want {
		if len(got[tid]) != len(m) {
			t.Fatalf("%s 小时数：%d / %d", tid, len(got[tid]), len(m))
		}
		for h, w := range m {
			g := got[tid][h]
			if g == nil || g.LatN != w.LatN || g.LossN != w.LossN || math.Abs(g.LatSum-w.LatSum) > 1e-6 || math.Abs(g.LossSum-w.LossSum) > 1e-6 {
				t.Fatalf("%s %d：%+v / %+v", tid, h, g, w)
			}
		}
	}
}

func TestLatestOf(t *testing.T) {
	e, _ := hourlyEngine(t, 0, 0)
	e.latest["t"] = map[string]*Latest{"a": {At: 5, Sent: 4, Recv: 3}}
	if l := e.LatestOf("t", "a"); l == nil || l.At != 5 || l.Loss() != 25 {
		t.Errorf("%+v", l)
	}
	if e.LatestOf("t", "b") != nil || e.LatestOf("x", "a") != nil {
		t.Error("没有结果的应为空")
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

// 系统时间跳到过将来、又改回来：汇总要接着走，不能等到那一天。
func TestRollupAfterClockJump(t *testing.T) {
	e, now := hourlyEngine(t, 1, 1) // 最近半小时只有分钟数据
	for _, g := range []Gran{Gran5m, GranH, GranD} {
		if err := e.SetKV("wm."+g.Name, bucketStart(now+10*86400, g.Bucket)); err != nil {
			t.Fatal(err)
		}
	}
	last := func() (ts int64) {
		_ = e.db.QueryRow(`SELECT MAX(ts) FROM nq_5m WHERE ts<=?`, now).Scan(&ts)
		return
	}
	gen, before := e.DataGen(), last()
	e.Rollup()
	for _, g := range []Gran{Gran5m, GranH, GranD} {
		if wm := e.watermark(g); wm > now || wm < bucketStart(now, g.Bucket)-g.Bucket {
			t.Errorf("%s：汇总到 %d，现在 %d", g.Name, wm, now)
		}
	}
	closed := bucketStart(now-90, Gran5m.Bucket) == bucketStart(now, Gran5m.Bucket) // 每 5 分钟的头 90 秒里，上一格还在等晚到的数据，下次才汇总
	if after := last(); closed && (after <= before || after < now-900) {
		t.Errorf("改回来以后应该有新的 5 分钟数据：%d → %d，现在 %d", before, after, now)
	}
	if e.DataGen() == gen {
		t.Error("缓存着的历史数据要作废")
	}
	rows, err := e.Fetch(Gran5m, "sa", "ta", now-900, now)
	if err != nil || len(rows) == 0 || rows[len(rows)-1].TS < now-600 {
		t.Errorf("曲线应该到现在为止：%d 行，%v", len(rows), err)
	}
}
