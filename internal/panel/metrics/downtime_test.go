package metrics

import (
	"testing"
	"time"
)

func TestPanelDown(t *testing.T) {
	r, db := testRecorder(t)
	const min = int64(60000)
	base := int64(1_760_000_400_000) / 3600000 * 3600000
	add := func(sid string, from, to int64) {
		t.Helper()
		for ts := base + from*min; ts < base+to*min; ts += min {
			if _, err := db.Exec(`INSERT INTO metrics_m(sid,ts,cpu) VALUES(?,?,1)`, sid, ts); err != nil {
				t.Fatal(err)
			}
		}
	}
	// 面板 30~50 分停着
	for i := int64(0); i <= 30; i++ {
		r.beat(base + i*min)
	}
	r.beat(base + 50*min)
	r.beat(base + 51*min)
	if d := r.panelDown(base, base+100*min); len(d) != 1 || d[0] != (Span{From: base + 30*min, To: base + 50*min}) {
		t.Fatalf("停机时段 %v", d)
	}
	if d := r.panelDown(base+50*min, base+100*min); len(d) != 0 {
		t.Errorf("不在查询范围里的停机也算进来了：%v", d)
	}

	mins := func(list []Span) (n int64) {
		for _, x := range list {
			n += (x.To - x.From) / min
		}
		return
	}
	for _, c := range []struct {
		name     string
		on       [][2]int64 // 有数据的时段（分钟）
		online   bool
		off, unk int64 // 应该算掉线、没有数据的分钟数
		times    int
	}{
		{"面板一恢复就连回来", [][2]int64{{0, 31}, {51, 100}}, true, 0, 20, 0},
		{"停机前就掉线，恢复后连回来", [][2]int64{{0, 20}, {51, 100}}, true, 10, 21, 1},
		{"停机期间掉线，后来才回来", [][2]int64{{0, 31}, {70, 100}}, true, 20, 19, 1},
		{"一直不在线", [][2]int64{{0, 20}}, false, 80, 0, 1},
		{"面板恢复以后才掉线", [][2]int64{{0, 31}, {51, 60}, {80, 100}}, true, 20, 20, 1},
	} {
		for _, x := range c.on {
			add(c.name, x[0], x[1])
		}
		off, unk, _ := r.Spans(c.name, base, base+100*min, 0, c.online)
		if mins(off) != c.off || mins(unk) != c.unk || len(off) != c.times {
			t.Errorf("%s：掉线 %v，没有数据 %v", c.name, off, unk)
		}
	}
}

// 系统时间跳到过将来、又改回来：记到将来去的停机和掉线要去掉，不然到那一天之前都算没有数据。
func TestClockJumpBack(t *testing.T) {
	r, db := testRecorder(t)
	const min, day = int64(60000), int64(86400000)
	now := int64(1_760_000_400_000) / min * min
	r.beat(now)
	r.beat(now + 10*day) // 跳到 10 天后
	if _, err := db.Exec(`INSERT INTO node_events(sid,kind,at) VALUES('a','offline',?),('a','online',?),('a','reboot',?)`, now, now+10*day, now-day); err != nil {
		t.Fatal(err)
	}
	if d := r.panelDown(now, now+day); len(d) != 1 {
		t.Fatalf("跳过去的时候会记一次停机：%v", d)
	}
	r.beat(now + 3*min) // 改回来了
	if d := r.panelDown(now, now+day); len(d) != 0 {
		t.Errorf("改回来以后不该还有停机：%v", d)
	}
	var future, past int
	_ = db.QueryRow(`SELECT COUNT(*) FROM node_events WHERE at>?`, now+5*min).Scan(&future)
	_ = db.QueryRow(`SELECT COUNT(*) FROM node_events WHERE sid='a' AND kind='reboot'`).Scan(&past)
	if future != 0 || past != 1 {
		t.Errorf("将来的记录还剩 %d 条，以前的 %d 条", future, past)
	}
	r.beat(now + 4*min)
	r.beat(now + 30*min) // 真的停过
	if d := r.panelDown(now, now+day); len(d) != 1 || d[0] != (Span{From: now + 4*min, To: now + 30*min}) {
		t.Errorf("之后的停机照常记：%v", d)
	}
}

// 系统时间快了几小时、又改回来：实时图里不能还留着将来的点，页面按最新的一点往回取 10 分钟，只会看到它。
func TestRealtimeAfterClockJump(t *testing.T) {
	r, _ := testRecorder(t)
	now := time.Now()
	add := func(at time.Time) { r.Add("a", netStat(time.Hour, 1000), at) }
	for i := 0; i < 4; i++ {
		add(now.Add(8*time.Hour + time.Duration(i)*15*time.Second))
	}
	for i := 8; i >= 0; i-- {
		add(now.Add(-time.Duration(i) * 15 * time.Second))
	}
	h, err := r.History("a", "10min", []string{"cpu"})
	if err != nil {
		t.Fatal(err)
	}
	ts := h["timestamps"].([]int64)
	if len(ts) < 7 {
		t.Fatalf("改回来以后的点应该都在：%v", ts)
	}
	for i, x := range ts {
		if x > now.UnixMilli() || i > 0 && x <= ts[i-1] {
			t.Errorf("第 %d 个点不对：离现在 %d 秒，%v", i, (x-now.UnixMilli())/1000, ts)
			break
		}
	}
}
