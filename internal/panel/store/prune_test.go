package store

import "testing"

func TestPrune(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.DB.Close()
	run := func(q string, args ...any) {
		t.Helper()
		if _, err := st.DB.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	run(`CREATE TABLE IF NOT EXISTS nq_5m (sid TEXT, tid TEXT, ts INTEGER, PRIMARY KEY (sid,tid,ts)) WITHOUT ROWID`)
	run(`CREATE TABLE IF NOT EXISTS metrics_h (sid TEXT, ts INTEGER, PRIMARY KEY (sid,ts)) WITHOUT ROWID`)
	run(`CREATE TABLE other (id INTEGER PRIMARY KEY, at INTEGER)`)
	for _, sid := range []string{"a", "b", "节点", "节点2"} {
		for ts := 0; ts < 10; ts++ {
			for _, tid := range []string{"t1", "t2", "没有这个目标了"} {
				run(`INSERT INTO nq_5m VALUES(?,?,?)`, sid, tid, ts)
			}
			run(`INSERT INTO metrics_h VALUES(?,?)`, sid, ts)
			run(`INSERT INTO other(at) VALUES(?)`, ts)
		}
	}
	run(`INSERT INTO metrics_h VALUES('new',99)`)
	defer func(n int64) { pruneStep["nq_5m"] = n }(pruneStep["nq_5m"])
	pruneStep["nq_5m"] = 3 // 分几段删，结果一样
	for tb, want := range map[string]int64{"nq_5m": 4 * 3 * 7, "metrics_h": 4 * 7, "other": 4 * 7} {
		col := "ts"
		if tb == "other" {
			col = "at"
		}
		n, err := Prune(st.DB, tb, col, 7)
		if err != nil || n != want {
			t.Errorf("%s 删了 %d 行，应为 %d（%v）", tb, n, want, err)
		}
		var left, old int64
		_ = st.DB.QueryRow(`SELECT count(*), COALESCE(SUM(CASE WHEN `+col+`<7 THEN 1 ELSE 0 END),0) FROM `+tb).Scan(&left, &old)
		if old != 0 || left < want/7*3 {
			t.Errorf("%s 剩 %d 行，其中该删没删的 %d 行", tb, left, old)
		}
		if n, err := Prune(st.DB, tb, col, 7); err != nil || n != 0 {
			t.Errorf("%s 第二次不该再删：%d %v", tb, n, err)
		}
	}
	if _, err := Prune(st.DB, "nq_http", "ts", 7); err == nil {
		t.Error("表不存在时应该报错")
	}
}
