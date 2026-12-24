package metrics

import (
	"database/sql"
	"io"
	"log/slog"
	"testing"
	"time"

	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

func testRecorder(t *testing.T) (*Recorder, *sql.DB) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.DB.Close() })
	r, err := New(st.DB, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	return r, st.DB
}

func netStat(uptime time.Duration, total uint64) *protocol.Stat {
	return &protocol.Stat{Uptime: uint64(uptime.Seconds()), Net: protocol.Net{Total: protocol.InOut{In: total, Out: 2 * total}}}
}

// hourly 每小时记了多少（按时间排好），以及合计。
func hourly(t *testing.T, db *sql.DB, sid string) (list []int64, total int64) {
	rows, err := db.Query(`SELECT rx, tx FROM traffic_hourly WHERE sid=? ORDER BY ts`, sid)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	for rows.Next() {
		var rx, tx int64
		if err := rows.Scan(&rx, &tx); err != nil {
			t.Fatal(err)
		}
		if d := tx - 2*rx; d < -2 || d > 2 {
			t.Errorf("上行应该是下行的 2 倍：%d %d", rx, tx)
		}
		list, total = append(list, rx), total+rx
	}
	return list, total
}

var gapBase = time.Date(2026, 5, 1, 4, 10, 0, 0, time.UTC)

func TestTrafficWhileAway(t *testing.T) {
	r, db := testRecorder(t)
	up := 1000 * time.Second
	r.Add("a", netStat(up, 1000), gapBase)
	r.Add("a", netStat(up+2*time.Second, 1500), gapBase.Add(2*time.Second))
	r.Disconnect("a")
	if _, sum := hourly(t, db, "a"); sum != 500 {
		t.Errorf("断开前的 500 应该已经写库：%d", sum)
	}
	// 断开 3 小时后重连，机器没重启：中间的流量摊到各小时
	r.Add("a", netStat(up+3*time.Hour, 1500+3000), gapBase.Add(3*time.Hour))
	list, sum := hourly(t, db, "a")
	if sum != 3500 || len(list) != 4 || list[0] < 1300 || list[1] < 950 || list[1] > 1050 || list[3] > 200 {
		t.Errorf("断开期间的流量没有按小时补上：%v 合计 %d", list, sum)
	}
	// 面板重启（新的 Recorder）期间的也要补上
	r.Disconnect("a")
	r2, err := New(db, r.log)
	if err != nil {
		t.Fatal(err)
	}
	r2.Add("a", netStat(up+5*time.Hour, 4500+700), gapBase.Add(5*time.Hour))
	if _, sum := hourly(t, db, "a"); sum != 4200 {
		t.Errorf("面板重启期间的流量没补上：%d，应该是 4200", sum)
	}
}

func TestTrafficAfterReboot(t *testing.T) {
	for _, c := range []struct {
		name string
		up   time.Duration
		now  uint64
		want int64
	}{
		{"断开期间重启，计数器从 0 开始", 10 * time.Minute, 200, 200},
		{"断开期间重启，计数器已经超过上次", 10 * time.Minute, 9000, 9000},
		{"换了一台早就开着的机器：不算", 300 * 24 * time.Hour, 800000, 0},
		{"没重启", 100*time.Hour + 2*time.Hour, 5600, 600},
	} {
		r, db := testRecorder(t)
		r.Add("a", netStat(100*time.Hour, 5000), gapBase)
		r.Disconnect("a")
		r.Add("a", netStat(c.up, c.now), gapBase.Add(2*time.Hour))
		r.Disconnect("a")
		if _, sum := hourly(t, db, "a"); sum != c.want {
			t.Errorf("%s：记了 %d，应该是 %d", c.name, sum, c.want)
		}
	}
}

func TestTrafficKeptWhenWriteFails(t *testing.T) {
	r, db := testRecorder(t)
	r.Add("a", netStat(time.Hour, 1000), gapBase)
	r.Add("a", netStat(time.Hour+time.Second, 1400), gapBase.Add(time.Second))
	db.Close()
	r.Disconnect("a")
	if n := r.nodes["a"]; n == nil || n.pendIn != 400 || n.pendOut != 800 {
		t.Errorf("没写成的流量应该留着下次写：%+v", n)
	}
}

func TestSpread(t *testing.T) {
	h := int64(3600000)
	g := gapTraffic{from: h/2 + h/4, to: 3 * h, in: 900, out: 90}
	var in, out uint64
	parts := g.spread(h / 2)
	for i, p := range parts {
		in, out = in+p.in, out+p.out
		if i > 0 && p.from != parts[i-1].to {
			t.Errorf("各段应该首尾相接：%+v", parts)
		}
	}
	if in != 900 || out != 90 || len(parts) != 5 || parts[len(parts)-1].to != g.to {
		t.Errorf("摊完后的合计要和原来一样：%+v", parts)
	}
	if slot(h+h/2, h/2) != h+h/2 || slot(h+h/4, h/2) != h || slot(h+h/2, 0) != h {
		t.Error("重置时刻在半点时，一小时应该切成两格")
	}
}

func TestCompactTraffic(t *testing.T) {
	r, db := testRecorder(t)
	day := time.Date(2025, 1, 10, 0, 0, 0, 0, Location())
	for i := 0; i < 72; i++ {
		if _, err := db.Exec(`INSERT INTO traffic_hourly(sid,ts,rx,tx) VALUES('a',?,?,?)`, day.Add(time.Duration(i)*time.Hour).UnixMilli(), i, 2*i); err != nil {
			t.Fatal(err)
		}
	}
	_, before := hourly(t, db, "a")
	for i := 0; i < 2; i++ { // 重复执行也不能改变结果
		r.compactTraffic(day.Add(48*time.Hour + 30*time.Minute))
		list, after := hourly(t, db, "a")
		if after != before || len(list) != 2+24 {
			t.Fatalf("合并后总量 %d（原来 %d），行数 %d（应该是 26）", after, before, len(list))
		}
		if list[0] != 23*24/2 {
			t.Errorf("第一天应该是 %d：%d", 23*24/2, list[0])
		}
	}
}

// 一天里只有一个小时有流量的：合并后那点流量不能丢。
func TestCompactTrafficLoneHour(t *testing.T) {
	r, db := testRecorder(t)
	day := time.Date(2025, 1, 10, 0, 0, 0, 0, Location())
	for h, rx := range map[int]int{15: 100, 24: 7, 48 + 23: 3} { // 第一天 15 点、第二天 0 点、第三天 23 点
		if _, err := db.Exec(`INSERT INTO traffic_hourly(sid,ts,rx,tx) VALUES('a',?,?,?)`, day.Add(time.Duration(h)*time.Hour).UnixMilli(), rx, 2*rx); err != nil {
			t.Fatal(err)
		}
	}
	for range 2 {
		r.compactTraffic(day.Add(72*time.Hour + 30*time.Minute))
		if list, sum := hourly(t, db, "a"); sum != 110 || len(list) != 3 {
			t.Fatalf("合并后总量 %d（应该是 110），每天 %v", sum, list)
		}
	}
	var n int
	if err := db.QueryRow(`SELECT COUNT(*) FROM traffic_hourly WHERE (ts+28800000)%86400000<>0`).Scan(&n); err != nil || n != 0 {
		t.Errorf("合并后都要记在当天 0 点，还有 %d 条不是（%v）", n, err)
	}
}

func TestTrafficSkipsMissingNet(t *testing.T) {
	r, db := testRecorder(t)
	r.Add("a", netStat(time.Hour, 1000), gapBase)
	r.Add("a", netStat(time.Hour+2*time.Second, 0), gapBase.Add(2*time.Second)) // 探针这次没读到网卡
	r.Add("a", netStat(time.Hour+4*time.Second, 1500), gapBase.Add(4*time.Second))
	r.Disconnect("a")
	if _, sum := hourly(t, db, "a"); sum != 500 {
		t.Errorf("没读到网卡的那次不能把开机以来的总量算进来：%d，应该是 500", sum)
	}
}

func TestOfflineRecorded(t *testing.T) {
	r, db := testRecorder(t)
	add := func(after time.Duration) { r.Add("a", netStat(time.Hour+after, 1000), gapBase.Add(after)) }
	events := func() (out []int64) {
		rows, err := db.Query(`SELECT at FROM node_events WHERE sid='a' AND kind IN ('offline','online') ORDER BY at`)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		for rows.Next() {
			var at int64
			if err := rows.Scan(&at); err != nil {
				t.Fatal(err)
			}
			out = append(out, (at-gapBase.UnixMilli())/60000)
		}
		return out
	}
	add(0)
	add(2 * time.Minute) // 中间只缺一分钟，不算掉线
	if e := events(); len(e) != 0 {
		t.Errorf("不该记掉线：%v", e)
	}
	add(12 * time.Minute)
	if e := events(); len(e) != 2 || e[0] != 3 || e[1] != 12 {
		t.Errorf("应该记下第 3～12 分钟掉线：%v", e)
	}
}

func TestLoadLastOffline(t *testing.T) {
	r, db := testRecorder(t)
	now := time.Now().UnixMilli()
	for sid, at := range map[string]int64{"在线": now - 3600000, "早就断开": now - 7200000} {
		if _, err := db.Exec(`INSERT INTO traffic_last(sid,at,rx,tx) VALUES(?,?,1,1)`, sid, at); err != nil {
			t.Fatal(err)
		}
	}
	r.loadLast()
	if n := r.nodes["在线"]; n.seen < now {
		t.Errorf("面板停着的那段不算节点掉线：%d", n.seen)
	}
	if n := r.nodes["早就断开"]; n.seen != now-7200000 {
		t.Errorf("面板停之前就断开的，从断开时算起：%d", n.seen)
	}
}

func TestDiskPct(t *testing.T) {
	for _, c := range []struct {
		name string
		p    DiskPoint
		want float64
	}{
		{"留给 root 的 5% 不算可用", DiskPoint{Used: 76, Total: 100, Avail: 19}, 80},
		{"没记到可用空间的按总量算", DiskPoint{Used: 40, Total: 100}, 40},
		{"写满了", DiskPoint{Used: 95, Total: 100}, 100},
		{"没有数据", DiskPoint{}, 0},
	} {
		if got := c.p.Pct(); got != c.want {
			t.Errorf("%s：%v，应该是 %v", c.name, got, c.want)
		}
	}
}
