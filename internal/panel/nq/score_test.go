package nq

import (
	"testing"
	"time"
)

func TestScores(t *testing.T) {
	e, _ := hourlyEngine(t, 0, 1)
	now := time.Now().Unix()
	day := bucketStart(now, GranD.Bucket)
	_ = e.SetKV("wm."+GranD.Name, day)
	put := func(tbl, sid, tid string, ts int64, avg any, loss float64) {
		if _, err := e.db.Exec(`INSERT INTO `+tbl+`(sid,tid,ts,avg,min,max,loss,lossmax,jit,sent,recv) VALUES(?,?,?,?,?,?,?,?,0,8,8)`, sid, tid, ts, avg, avg, avg, loss, loss); err != nil {
			t.Fatal(err)
		}
	}
	put("nq_d", "好", "ta", day-86400, 50.0, 0)
	put("nq_d", "丢包", "ta", day-86400, 50.0, 5)
	put("nq_d", "丢包", "tb", day-86400, 250.0, 0)
	put("nq_d", "太久", "ta", day-40*86400, 50.0, 0)
	put("nq_d", "不通", "ta", day-86400, nil, 100)
	put("nq_h", "今天才加", "ta", day, 30.0, 0)
	put("nq_h", "好", "ta", day-3600, 50.0, 100) // 已经按天汇总过的小时不重复算
	got := e.Scores(30)
	for sid, want := range map[string]float64{"好": 100, "丢包": 87.5, "不通": 0, "今天才加": 100} {
		if v, ok := got[sid]; !ok || v != want {
			t.Errorf("%s：得到 %v，应为 %v", sid, v, want)
		}
	}
	if _, ok := got["太久"]; ok {
		t.Error("30 天以前的数据不该算")
	}
}
