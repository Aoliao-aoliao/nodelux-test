package metrics

import (
	"io"
	"log/slog"
	"testing"

	"nodelux/internal/panel/store"
)

func TestSpans(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	r, err := New(st.DB, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	const min, hour = int64(60000), int64(3600000)
	base := int64(1_760_000_400_000) / hour * hour
	add := func(table string, from, to, step int64) {
		for ts := from; ts < to; ts += step {
			if _, err := st.DB.Exec(`INSERT INTO `+table+`(sid,ts,cpu) VALUES('a',?,1)`, ts); err != nil {
				t.Fatal(err)
			}
		}
	}
	add("metrics_h", base, base+10*hour, hour) // 更早只有小时数据，10~20 时掉线
	add("metrics_h", base+20*hour, base+24*hour, hour)
	add("metrics_m", base+24*hour, base+25*hour, min) // 近期有分钟数据，25:00 起掉线 10 分钟
	add("metrics_m", base+25*hour+10*min, base+26*hour, min)
	_, _ = st.DB.Exec(`INSERT INTO node_events(sid,kind,at) VALUES('a','reboot',?)`, base+25*hour+10*min)

	from, to := base-5*hour, base+27*hour
	off, unk, boots := r.Spans("a", from, to, 0, false)
	want := []Span{{base + 10*hour, base + 20*hour, false}, {base + 25*hour, base + 25*hour + 10*min, false}, {base + 26*hour, to, true}}
	if len(off) != 3 || off[0] != want[0] || off[1] != want[1] || off[2] != want[2] {
		t.Errorf("掉线区间 %v，应该是 %v", off, want)
	}
	if len(unk) != 1 || unk[0] != (Span{From: from, To: base}) {
		t.Errorf("接入前应算没有数据：%v", unk)
	}
	if len(boots) != 1 {
		t.Errorf("重启 %v", boots)
	}
	if off, _, _ := r.Spans("a", from, to, 0, true); len(off) != 2 {
		t.Errorf("在线时末尾不算掉线：%v", off)
	}
	if off, _, _ := r.Spans("a", base+12*hour, base+13*hour, 0, true); len(off) != 0 && off[0].From != base+12*hour {
		t.Errorf("区间要从查询起点算：%v", off)
	}
	if off, unk, _ := r.Spans("没有数据", from, to, 0, false); len(off) != 0 || len(unk) != 1 {
		t.Errorf("没有数据的节点：%v %v", off, unk)
	}
}

// 分钟数据清理之后，一小时左右的掉线还查得到。
func TestSpansShortOutage(t *testing.T) {
	r, db := testRecorder(t)
	const min, hour = int64(60000), int64(3600000)
	base := int64(1_760_000_400_000) / hour * hour
	for i := int64(0); i < 48; i++ {
		if _, err := db.Exec(`INSERT INTO metrics_h(sid,ts,cpu) VALUES('a',?,1)`, base+i*hour); err != nil {
			t.Fatal(err)
		}
	}
	lost, back := base+5*hour+10*min, base+6*hour+20*min
	if _, err := db.Exec(`INSERT INTO node_events(sid,kind,at) VALUES('a','online',?),('a','offline',?),('a','online',?)`, base-hour, lost, back); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		name     string
		from, to int64
		want     []Span
	}{
		{"整段", base, base + 48*hour, []Span{{From: lost, To: back}}},
		{"从掉线中间开始", base + 6*hour, base + 48*hour, []Span{{From: base + 6*hour, To: back}}},
		{"在掉线中间结束", base, base + 6*hour, []Span{{From: lost, To: base + 6*hour}}},
		{"没有掉线的一段", base + 7*hour, base + 48*hour, nil},
	} {
		off, _, _ := r.Spans("a", c.from, c.to, 0, true)
		if len(off) != len(c.want) || len(off) > 0 && off[0] != c.want[0] {
			t.Errorf("%s：%v，应该是 %v", c.name, off, c.want)
		}
	}
}

func TestMergeSpans(t *testing.T) {
	got := mergeSpans([]Span{{From: 50, To: 60, Open: true}, {From: 10, To: 20}, {From: 12, To: 30}, {From: 55, To: 58}})
	if len(got) != 2 || got[0] != (Span{From: 10, To: 30}) || got[1] != (Span{From: 50, To: 60, Open: true}) {
		t.Errorf("%v", got)
	}
}
