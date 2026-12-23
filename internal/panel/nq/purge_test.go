package nq

import "testing"

// 删监控目标：目标马上没有了，历史在后台删干净；删到一半重启的接着删
func TestDeleteTargetPurge(t *testing.T) {
	e, _ := hourlyEngine(t, 3, 2)
	if err := e.reload(); err != nil {
		t.Fatal(err)
	}
	count := func(q string, args ...any) (n int) {
		t.Helper()
		if err := e.db.QueryRow(q, args...).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return
	}
	rows := func(tid string) int {
		return count(`SELECT (SELECT count(*) FROM nq_m WHERE tid=?) + (SELECT count(*) FROM nq_5m WHERE tid=?)`, tid, tid)
	}
	keep := rows("tb")
	if rows("ta") == 0 || keep == 0 {
		t.Fatal("没造出数据")
	}
	if err := e.DeleteTarget("ta"); err != nil {
		t.Fatal(err)
	}
	if len(e.Targets()) != 1 || e.Target("ta") != nil {
		t.Error("目标应该马上没有了")
	}
	e.purge() // 等后台那一次做完
	if n := rows("ta"); n != 0 {
		t.Errorf("还剩 %d 行历史", n)
	}
	if n := rows("tb"); n != keep {
		t.Errorf("别的目标的历史被动了：%d → %d", keep, n)
	}
	if n := count(`SELECT count(*) FROM nq_kv WHERE k LIKE 'purge.%'`); n != 0 {
		t.Errorf("删完了标记还在：%d", n)
	}
	// 上次没删完就重启了
	if _, err := e.db.Exec(`INSERT INTO nq_kv(k,v) VALUES('purge.tb','1')`); err != nil {
		t.Fatal(err)
	}
	e.purge()
	if n := rows("tb"); n != 0 {
		t.Errorf("重启后没有接着删：还剩 %d 行", n)
	}
}
