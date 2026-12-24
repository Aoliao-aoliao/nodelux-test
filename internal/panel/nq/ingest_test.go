package nq

import (
	"math"
	"math/rand"
	"testing"
	"time"

	"nodelux/internal/protocol"
)

func f64(v float64) *float64 { return &v }

// 探测间隔不到一分钟：同一分钟的几轮要合在一起，后一轮不能盖掉前一轮的丢包。
func TestIngestSameMinute(t *testing.T) {
	e, _ := hourlyEngine(t, 0, 0)
	tg := &Target{Name: "x", TestType: "http", Mode: "all"}
	if err := e.SaveTarget(tg, nil); err != nil {
		t.Fatal(err)
	}
	m := time.Now().Unix() / 60 * 60
	round := func(at int64, sent, recv int, avg *float64) {
		e.Ingest("a", protocol.ProbeReport{Round: at, Results: []protocol.ProbeResult{{ID: tg.ID, At: at, Sent: sent, Recv: recv, Avg: avg, Min: avg, Max: avg}}}, false)
	}
	round(m, 4, 1, f64(100))
	round(m+20, 4, 4, f64(20))
	round(m+40, 4, 0, nil)
	rows, err := e.scan("nq_m", "sid=? AND tid=?", "a", tg.ID)
	if err != nil || len(rows) != 1 {
		t.Fatalf("应该只有一行：%v %v", rows, err)
	}
	r := rows[0]
	if r.Sent != 12 || r.Recv != 5 || math.Abs(*r.Loss-700.0/12) > 0.01 || *r.LossMax != 100 || *r.Avg != 36 || *r.Min != 20 || *r.Max != 100 {
		t.Errorf("合并不对：发 %d 收 %d 丢包 %v 最高 %v 平均 %v 最小 %v 最大 %v", r.Sent, r.Recv, *r.Loss, *r.LossMax, *r.Avg, *r.Min, *r.Max)
	}
	if got := e.HTTPRecent(tg.ID, m, 10); len(got) != 1 || got[0].OK != 2 || got[0].Fail != 1 {
		t.Errorf("HTTP 投票：%+v", got)
	}
}

// HTTPSums 按段汇总要和逐行算的一样；按天的有缓存，新来的数据也要算进去。
func TestHTTPSums(t *testing.T) {
	e, _ := hourlyEngine(t, 0, 1)
	now := time.Now().Unix() / 60 * 60
	from := bucketStart(now-6*86400, 86400) + 3*3600
	rows := map[int64]HTTPRound{}
	put := func(ts int64) {
		r := HTTPRound{TS: ts, OK: rand.Intn(4), Fail: rand.Intn(3), LatSum: float64(rand.Intn(500)), LatN: 2}
		if r.OK+r.Fail == 0 {
			r.OK = 1
		}
		rows[ts] = r
		if _, err := e.db.Exec(`INSERT INTO nq_http(tid,ts,ok,fail,lat_sum,lat_n) VALUES('ta',?,?,?,?,?)`, r.TS, r.OK, r.Fail, r.LatSum, r.LatN); err != nil {
			t.Fatal(err)
		}
	}
	for ts := from - 7200; ts < now-3600; ts += 60 {
		if rand.Intn(10) > 0 {
			put(ts)
		}
	}
	check := func(step int64) {
		t.Helper()
		first := from
		if step == 86400 { // 按天的整天算
			first = bucketStart(from, step)
		}
		want := map[int64]HTTPSum{}
		for ts, r := range rows {
			if ts < first || ts >= now+1 {
				continue
			}
			s := HTTPSum{Obs: 1, LatSum: r.LatSum, LatN: r.LatN}
			switch {
			case r.OK > 0 && r.OK >= r.Fail:
				s.OK = 1
			default:
				s.Fail = 1
			}
			if r.OK == 0 {
				s.Down = 1
			} else if r.Fail > 0 {
				s.Partial = 1
			}
			a := want[bucketStart(ts, step)]
			a.Add(s)
			want[bucketStart(ts, step)] = a
		}
		got := e.HTTPSums("ta", from, now+1, step)
		if len(got) != len(want) {
			t.Errorf("每 %d 秒一段：%d 段，应该是 %d 段", step, len(got), len(want))
		}
		for b, w := range want {
			if got[b] != w {
				t.Errorf("每 %d 秒一段，%d：%+v，应该是 %+v", step, b, got[b], w)
			}
		}
	}
	for _, step := range []int64{900, 3600, 86400} {
		check(step)
	}
	put(now - 60) // 今天刚来的数据
	check(86400)
	e.forgetHTTPDays()
	check(86400)
}

// 没有 IPv6 的节点测 IPv6 目标：标「不适用」，不记成丢包；以前记错的假丢包也清掉。
func TestNotApplicable(t *testing.T) {
	e, _ := hourlyEngine(t, 0, 0)
	tg := &Target{Name: "v6", Host: "2606:4700:4700::1111", Port: 443, TestType: "tcping", AddressFamily: "ipv6", Mode: "all"}
	if err := e.SaveTarget(tg, nil); err != nil {
		t.Fatal(err)
	}
	now := time.Now().Unix()
	send := func(sid, kind, msg string, sent, recv int, old bool) {
		e.Ingest(sid, protocol.ProbeReport{Round: now, Results: []protocol.ProbeResult{{ID: tg.ID, At: now, Sent: sent, Recv: recv, FailureKind: kind, Error: msg}}}, old)
	}
	rows := func(sid string) (n int) {
		_ = e.db.QueryRow(`SELECT COUNT(*) FROM nq_m WHERE sid=?`, sid).Scan(&n)
		return
	}
	send("a", "timeout", "连接超时", 4, 0, false) // 真的丢包
	send("b", "timeout", "连接超时", 4, 0, false) // 以前的假丢包
	send("b", "no_ipv6", "本机没有 IPv6", 0, 0, false)
	send("c", "unreachable", "网络不可达", 4, 0, true)
	send("d", "error", "Ping 失败：sendmsg: network is unreachable", 4, 0, true)
	send("e", "unreachable", "网络不可达", 4, 0, false) // 新版探针有 IPv6 却连不上：是真故障
	for sid, want := range map[string]int{"a": 1, "b": 0, "c": 0, "d": 0, "e": 1} {
		if n := rows(sid); n != want {
			t.Errorf("%s 记了 %d 行，应该是 %d", sid, n, want)
		}
		if na := e.NotApplicable(tg.ID)[sid] != ""; na != (want == 0) {
			t.Errorf("%s 不适用=%v", sid, na)
		}
	}
}

// 写库失败时不能卡住：数据库只有一个连接，事务还没放开就去清假记录的话会互相等，整个面板跟着停。
func TestIngestWriteFail(t *testing.T) {
	e, _ := hourlyEngine(t, 0, 0)
	v6 := &Target{Name: "v6", Host: "2606:4700:4700::1111", Port: 443, TestType: "tcping", AddressFamily: "ipv6", Mode: "all"}
	v4 := &Target{Name: "v4", Host: "1.1.1.1", Port: 443, TestType: "tcping", Mode: "all"}
	for _, x := range []*Target{v6, v4} {
		if err := e.SaveTarget(x, nil); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := e.db.Exec(`ALTER TABLE nq_m RENAME TO nq_m2`); err != nil {
		t.Fatal(err)
	}
	now := time.Now().Unix()
	done := make(chan struct{})
	go func() {
		defer close(done)
		e.Ingest("a", protocol.ProbeReport{Round: now, Results: []protocol.ProbeResult{
			{ID: v6.ID, At: now, FailureKind: "no_ipv6"}, {ID: v4.ID, At: now, Sent: 4, Recv: 4, Avg: f64(10)}}}, false)
	}()
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("写不进去时卡住了，数据库的连接一直没放开")
	}
	if _, err := e.db.Exec(`ALTER TABLE nq_m2 RENAME TO nq_m`); err != nil {
		t.Fatal(err)
	}
}

// 探针没有 Ping 权限：按不适用处理，不算丢包；同样是报错，真发不出去的还是故障。TCPing 不受影响。
func TestPingPermission(t *testing.T) {
	e, _ := hourlyEngine(t, 0, 0)
	ping := &Target{Name: "ping", Host: "1.1.1.1", TestType: "ping", Mode: "all"}
	tcp := &Target{Name: "tcp", Host: "1.1.1.1", Port: 443, TestType: "tcping", Mode: "all"}
	for _, x := range []*Target{ping, tcp} {
		if err := e.SaveTarget(x, nil); err != nil {
			t.Fatal(err)
		}
	}
	now := time.Now().Unix()
	for _, c := range []struct {
		sid, msg, why string
		tg            *Target
	}{
		{"user", "Ping 失败：socket: permission denied", "探针没有 Ping 权限，需要用 root 安装", ping},
		{"box", "Ping 失败：listen ip4:icmp : socket: operation not permitted", "容器没有 Ping 权限，需要加上 NET_RAW", ping},
		{"fw", "Ping 失败：sendto: operation not permitted", "", ping},
		{"tcp", "socket: permission denied", "", tcp},
	} {
		e.Ingest(c.sid, protocol.ProbeReport{Round: now, Results: []protocol.ProbeResult{{ID: c.tg.ID, At: now, Sent: 4, FailureKind: "error", Error: c.msg}}}, false)
		var n int
		if err := e.db.QueryRow(`SELECT COUNT(*) FROM nq_m WHERE sid=?`, c.sid).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if got := e.NotApplicable(c.tg.ID)[c.sid]; got != c.why || (n == 0) != (c.why != "") {
			t.Errorf("%s：不适用原因 %q，记了 %d 行丢包", c.sid, got, n)
		}
	}
}
