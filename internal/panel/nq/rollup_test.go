package nq

import (
	"io"
	"log/slog"
	"testing"
	"time"

	"nodelux/internal/panel/store"
)

// 分钟数据汇总成 5 分钟、小时、天：重跑一遍结果不变，没测通的分钟不影响平均延迟。
func TestRollupTables(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.DB.Close()
	e, err := New(st.DB, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	if err := e.SaveRegion(&Region{ID: "r", Name: "组", CreatedAt: 1}); err != nil {
		t.Fatal(err)
	}
	if err := e.SaveTarget(&Target{ID: "t", RegionID: "r", Name: "目标", Host: "192.0.2.1", TestType: "tcping", CreatedAt: 1}, nil); err != nil {
		t.Fatal(err)
	}
	end := time.Now().Unix()/86400*86400 - 28800
	for i := int64(1); i <= 2*1440; i++ {
		var avg any = 10.5
		loss, recv := 0.0, 4
		if i%10 == 0 {
			avg, loss, recv = nil, 100, 0
		}
		if _, err := st.DB.Exec(`INSERT INTO nq_m(sid,tid,ts,avg,min,max,loss,lossmax,jit,sent,recv) VALUES('a','t',?,?,?,?,?,?,0,4,?)`, end-i*60, avg, avg, avg, loss, loss, recv); err != nil {
			t.Fatal(err)
		}
	}
	for range 2 {
		e.Rollup()
		for tbl, want := range map[string]int{"nq_5m": 2 * 288, "nq_h": 48} {
			var n, sent int
			var avg, loss float64
			if err := st.DB.QueryRow(`SELECT count(*), AVG(avg), AVG(loss), SUM(sent) FROM `+tbl).Scan(&n, &avg, &loss, &sent); err != nil {
				t.Fatal(err)
			}
			if n != want || avg != 10.5 || loss < 9.99 || loss > 10.01 || sent != 4*2*1440 {
				t.Errorf("%s：%d 行（应 %d），平均 %v，丢包 %v，发包 %d", tbl, n, want, avg, loss, sent)
			}
		}
		if _, err := st.DB.Exec(`DELETE FROM nq_kv WHERE k LIKE 'wm.%'`); err != nil { // 忘掉汇总进度，重来一遍
			t.Fatal(err)
		}
	}
	if err := e.DeleteRegion("r"); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := st.DB.QueryRow(`SELECT count(*) FROM nq_targets WHERE region_id IS NULL`).Scan(&n); err != nil || n != 1 {
		t.Errorf("删分组后目标应变成未分组：%d %v", n, err)
	}
}

// 探测参数刚才没读出来（数据库断开了一下）：不能把默认值当成设好的记住，也不能写回去。
func TestScheduleReadFail(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.DB.Close()
	e, err := New(st.DB, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	if err := e.SetKV("sched.config", Schedule{IntervalSec: 300, ProbeCount: 4}); err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{`ALTER TABLE nq_kv RENAME TO nq_kv2`, `ALTER TABLE nq_kv2 RENAME TO nq_kv`} {
		if _, err := st.DB.Exec(q); err != nil {
			t.Fatal(err)
		}
		e.Interval()
	}
	if e.SetKV("sched.config", Schedule{IntervalSec: 60}) == nil {
		t.Error("刚才没读到，不能写回去")
	}
	if n := e.Interval(); n != 300 {
		t.Errorf("探测间隔应是 300 秒，得到 %d", n)
	}
}

// 面板停了好几天再启动：停机前那天的分钟数据已经过了保留天数，要先汇总再清理，那天的按天数据才不会丢。
func TestRunRollsUpFirst(t *testing.T) {
	e, now := hourlyEngine(t, 0, 1)
	day := bucketStart(now-int64(KeepDays(GranM)+2)*86400, 86400)
	for i := range int64(24) {
		if _, err := e.db.Exec(`INSERT INTO nq_m(sid,tid,ts,avg,loss,sent,recv) VALUES('sa','ta',?,50,0,8,8)`, day+i*3600); err != nil {
			t.Fatal(err)
		}
	}
	for _, g := range []Gran{Gran5m, GranH, GranD} {
		if err := e.SetKV("wm."+g.Name, day); err != nil {
			t.Fatal(err)
		}
	}
	stop := make(chan struct{})
	defer close(stop)
	go e.Run(stop)
	for i := 0; ; i++ {
		n := 0
		if err := e.db.QueryRow(`SELECT COUNT(*) FROM nq_m`).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n == 0 {
			break
		}
		if i > 100 {
			t.Fatalf("过期的分钟数据一直没清，还剩 %d 行", n)
		}
		time.Sleep(100 * time.Millisecond)
	}
	var sent int
	if err := e.db.QueryRow(`SELECT sent FROM nq_d WHERE sid='sa' AND tid='ta' AND ts=?`, day).Scan(&sent); err != nil || sent != 24*8 {
		t.Errorf("停机前那天的按天数据：发包 %d，应该是 %d（%v）", sent, 24*8, err)
	}
}

// 汇总进度刚才没读出来（数据库断开了一下）：这次先不汇总，不能从头再来，用只剩一部分的分钟数据盖掉早就汇总好的那一天。
func TestRollupReadFail(t *testing.T) {
	e, now := hourlyEngine(t, 1, 1)
	day := bucketStart(now-2*86400, 86400)
	run := func(q string, args ...any) {
		t.Helper()
		if _, err := e.db.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	run(`INSERT INTO nq_d(sid,tid,ts,avg,loss,sent,recv) VALUES('sa','ta',?,50,0,9999,9999)`, day)
	for i := int64(0); i < 60; i++ { // 那天的分钟数据只剩最后一小时
		run(`INSERT INTO nq_m(sid,tid,ts,avg,loss,sent,recv) VALUES('sa','ta',?,300,0,8,8)`, day+86400-3600+i*60)
	}
	for _, g := range []Gran{Gran5m, GranH, GranD} {
		if err := e.SetKV("wm."+g.Name, bucketStart(now-90, g.Bucket)); err != nil {
			t.Fatal(err)
		}
	}
	run(`ALTER TABLE nq_kv RENAME TO nq_kv2`)
	e.Rollup()
	run(`ALTER TABLE nq_kv2 RENAME TO nq_kv`)
	var sent int
	if err := e.db.QueryRow(`SELECT sent FROM nq_d WHERE sid='sa' AND tid='ta' AND ts=?`, day).Scan(&sent); err != nil || sent != 9999 {
		t.Errorf("汇总好的那一天被改成了发包 %d，应为 9999（%v）", sent, err)
	}
}
