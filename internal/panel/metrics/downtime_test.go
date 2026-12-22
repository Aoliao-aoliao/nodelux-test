package metrics

import "testing"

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
