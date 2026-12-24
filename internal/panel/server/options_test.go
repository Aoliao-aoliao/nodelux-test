package server

import (
	"context"
	"io"
	"log/slog"
	"strings"
	"testing"
	"time"

	"nodelux/internal/panel/hub"
	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

func cn(s string) time.Time {
	t, err := time.ParseInLocation("2006-01-02 15:04", s, tzCN)
	if err != nil {
		panic(err)
	}
	return t
}

func TestTrafficWindow(t *testing.T) {
	exp := cn("2026-03-31 23:59").Unix() + 59
	for _, c := range []struct {
		name             string
		reset            int
		expire           int64
		traffic, billing map[string]any
		now, start, end  string
	}{
		{"每月 1 日", 1, 0, nil, nil, "2026-05-10 12:00", "2026-05-01 00:00", "2026-06-01 00:00"},
		{"31 日遇到小月", 31, 0, nil, nil, "2026-03-01 00:00", "2026-02-28 00:00", "2026-03-31 00:00"},
		{"重置时刻还没到", 5, 0, map[string]any{"resetMinute": 570.0}, nil, "2026-05-05 09:29", "2026-04-05 09:30", "2026-05-05 09:30"},
		{"重置时刻刚到", 5, 0, map[string]any{"resetMinute": 570.0}, nil, "2026-05-05 09:30", "2026-05-05 09:30", "2026-06-05 09:30"},
		{"跟随季付账单", 1, exp, map[string]any{"cycleSource": "billing"}, map[string]any{"cycle": "quarterly"}, "2026-02-10 00:00", "2026-01-01 00:00", "2026-04-01 00:00"},
		{"跟随季付，30 日到期：续完当天就是新一期", 1, cn("2027-04-30 23:59").Unix() + 59, map[string]any{"cycleSource": "billing"}, map[string]any{"cycle": "quarterly"}, "2027-01-31 00:01", "2027-01-31 00:00", "2027-05-01 00:00"},
		{"跟随季付，11 月 30 日遇到 2 月", 1, cn("2027-05-30 23:59").Unix() + 59, map[string]any{"cycleSource": "billing"}, map[string]any{"cycle": "quarterly", "renewDay": 30.0}, "2027-03-01 00:01", "2027-03-01 00:00", "2027-05-31 00:00"},
		{"跟随年付，2 月 28 日到期、下一年是闰年", 1, cn("2028-02-28 23:59").Unix() + 59, map[string]any{"cycleSource": "billing"}, map[string]any{"cycle": "yearly"}, "2027-03-01 00:01", "2027-03-01 00:00", "2028-02-29 00:00"},
		{"跟随账单但没填到期：按月", 3, 0, map[string]any{"cycleSource": "billing"}, map[string]any{"cycle": "yearly"}, "2026-02-10 00:00", "2026-02-03 00:00", "2026-03-03 00:00"},
		{"按年", 1, 0, map[string]any{"cycle": "yearly", "anchorTime": float64(cn("2024-02-29 00:00").Unix())}, nil, "2026-12-01 00:00", "2026-02-28 00:00", "2027-02-28 00:00"},
		{"自定义 30 天", 1, 0, map[string]any{"cycle": "custom", "periodDays": 30.0, "anchorTime": float64(cn("2026-01-01 00:00").Unix())}, nil, "2026-01-31 00:00", "2026-01-31 00:00", "2026-03-02 00:00"},
		{"起始日在将来", 1, 0, map[string]any{"cycle": "custom", "periodDays": 10.0, "anchorTime": float64(cn("2026-02-01 00:00").Unix())}, nil, "2026-01-25 00:00", "2026-01-22 00:00", "2026-02-01 00:00"},
	} {
		v := &store.Server{SID: "a", TrafficReset: c.reset, ExpireTime: c.expire}
		if c.traffic != nil {
			v.SetData("traffic", c.traffic)
		}
		if c.billing != nil {
			v.SetData("billing", c.billing)
		}
		w := trafficWindow(v, cn(c.now))
		f := func(t time.Time) string { return t.In(tzCN).Format("2006-01-02 15:04") }
		if f(w.Start) != c.start || f(w.End) != c.end {
			t.Errorf("%s：%s ~ %s，应该是 %s ~ %s", c.name, f(w.Start), f(w.End), c.start, c.end)
		}
	}
	// 跟随账单：不管哪天到期，清零的日子都是账期的第一天
	for cycle, months := range cycleMonths {
		if months == 1 {
			continue // 月付按每月的重置日
		}
		for d := cn("2026-12-01 23:59"); d.Before(cn("2028-04-01 00:00")); d = d.AddDate(0, 0, 1) {
			for _, day := range []float64{0, 29, 30, 31} { // 0：没有记下原来的日子
				v := &store.Server{SID: "a", TrafficReset: 1, ExpireTime: d.Unix() + 59}
				v.SetData("traffic", map[string]any{"cycleSource": "billing"})
				v.SetData("billing", map[string]any{"cycle": cycle, "renewDay": day})
				for _, now := range []time.Time{d, d.AddDate(0, -months, 1), d.AddDate(0, -months, 5)} {
					w := trafficWindow(v, now)
					if ps, pe, _ := billingPeriod(v, v.Billing(), now); w.Start.Unix() != ps || w.End.Unix() != pe+1 {
						t.Fatalf("%s，%s 到期（原来 %v 日），%s：流量 %s ~ %s，账期从 %s 开始", cycle, d.Format("2006-01-02"), day, now.Format("2006-01-02 15:04"), w.Start.In(tzCN), w.End.In(tzCN), time.Unix(ps, 0).In(tzCN))
					}
				}
			}
		}
	}
	v := &store.Server{SID: "a"}
	v.SetData("traffic", map[string]any{"cycle": "one_time"})
	if w := trafficWindow(v, time.Now()); w.Start.Unix() != 0 || w.endUnix() != 0 {
		t.Errorf("累计不清零：%v", w)
	}
}

func TestNextExpire(t *testing.T) {
	for _, c := range []struct {
		name           string
		b              map[string]any
		exp, now, want string
	}{
		{"月付", map[string]any{"cycle": "monthly"}, "2026-01-15 00:00", "2026-01-15 00:01", "2026-02-15 00:00"},
		{"1 月 31 日 → 2 月 28 日", map[string]any{"cycle": "monthly"}, "2026-01-31 00:00", "2026-01-31 01:00", "2026-02-28 00:00"},
		{"2 月 28 日 → 回到 31 日", map[string]any{"cycle": "monthly", "renewDay": 31.0}, "2026-02-28 00:00", "2026-02-28 01:00", "2026-03-31 00:00"},
		{"过期很久：顺延到现在之后", map[string]any{"cycle": "quarterly"}, "2025-01-10 00:00", "2026-01-11 00:00", "2026-04-10 00:00"},
		{"自定义 45 天", map[string]any{"cycle": "custom", "periodDays": 45.0}, "2026-01-01 00:00", "2026-01-01 00:00", "2026-02-15 00:00"},
	} {
		next, _, ok := nextExpire(c.b, cn(c.exp).Unix(), cn(c.now))
		if got := time.Unix(next, 0).In(tzCN).Format("2006-01-02 15:04"); !ok || got != c.want {
			t.Errorf("%s：%s，应该是 %s", c.name, got, c.want)
		}
	}
	if _, _, ok := nextExpire(map[string]any{"cycle": "one_time"}, 1, time.Now()); ok {
		t.Error("一次性付费不应该顺延")
	}
}

func TestCustomMessage(t *testing.T) {
	r := map[string]any{"actions_json": map[string]any{"message": map[string]any{
		"triggered": map[string]any{"icon": "⚠️", "title": "{{服务器}} 的 {{metric}} 高了", "body": "现在 {{ value }}，{{不认识}}"},
		"recovered": map[string]any{"title": "好了"}}}}
	mk := func(phase string) nEvent {
		return nEvent{Phase: phase, Node: "hk-01", Title: "原标题", Body: "原正文", Vars: map[string]string{"metric": "CPU", "value": "95%"}}
	}
	e := mk("triggered")
	if icon := customMessage(r, &e); icon != "⚠️" || e.Title != "hk-01 的 CPU 高了" || e.Body != "现在 95%，{{不认识}}" {
		t.Errorf("%q %q %q", icon, e.Title, e.Body)
	}
	if e = mk("escalated"); customMessage(r, &e) != "⚠️" || e.Title != "hk-01 的 CPU 高了" {
		t.Errorf("升级没单独写时用触发的内容：%q", e.Title)
	}
	if e = mk("recovered"); customMessage(r, &e) != "" || e.Title != "好了" || e.Body != "原正文" {
		t.Errorf("没填的用默认：%q %q", e.Title, e.Body)
	}
	if checkMessage(map[string]any{"message": map[string]any{"triggered": map[string]any{"title": strings.Repeat("长", 81)}}}) == "" {
		t.Error("过长的标题应该被拒")
	}
	// 目录里的默认文案只能用声明过的变量
	for ui, slots := range messageCatalog()["kinds"].(map[string]any) {
		for _, x := range slots.([]msgSlot) {
			for _, m := range tplVar.FindAllStringSubmatch(x.Title+x.Body, -1) {
				if !strings.Contains(","+strings.Join(x.Vars, ",")+",", ","+strings.TrimSpace(m[1])+",") {
					t.Errorf("%s/%s 用了没声明的变量 %s", ui, x.Slot, m[1])
				}
			}
		}
	}
}

func TestDiskScope(t *testing.T) {
	var l hub.Live
	l.Stat.Disks = []protocol.DiskItem{{Mount: "/", Percent: 40}, {Mount: "/data", Percent: 95}, {Mount: "/backup/", Percent: 99}}
	names := func(c map[string]any) (out string) {
		for _, d := range scopedDisks(&l, c, "a") {
			out += d.Mount + " "
		}
		return
	}
	ex := func(m ...any) map[string]any { return map[string]any{"diskExclusions": m} }
	for _, c := range []struct {
		cond map[string]any
		want string
	}{
		{map[string]any{}, "/ /data /backup/ "},
		{map[string]any{"diskScope": "system"}, "/ "},
		{ex(map[string]any{"mount": "/backup"}), "/ /data "},
		{ex(map[string]any{"mount": "/data", "sid": "b"}), "/ /data /backup/ "},
		{ex(map[string]any{"mount": "/data", "sid": "a"}), "/ /backup/ "},
	} {
		if got := names(c.cond); got != c.want {
			t.Errorf("%v：%q，应该是 %q", c.cond, got, c.want)
		}
	}
}

func TestBandwidthAvg(t *testing.T) {
	n := &notifier{bw: map[string][]bwSample{}}
	for i := int64(0); i <= 30; i++ {
		n.bw["a"] = append(n.bw["a"], bwSample{at: 1000 + i*10, in: 100, out: float64(i%2) * 300})
	}
	if v, ok := n.bandwidthAvg("a", "out", 300, 1300); !ok || v < 140 || v > 160 {
		t.Errorf("平均 %v %v", v, ok)
	}
	if v, _ := n.bandwidthAvg("a", "in", 300, 1300); v != 100 {
		t.Errorf("入站 %v", v)
	}
	if _, ok := n.bandwidthAvg("a", "in", 600, 1300); ok {
		t.Error("数据不够一个窗口时不该判断")
	}
}

func TestDetectLine(t *testing.T) {
	hop := func(ip, asn string) map[string]any { return map[string]any{"host": ip, "asn": asn} }
	cn := func(asn, org string) map[string]any {
		return map[string]any{"host": "61.149.1.1", "asn": asn, "org": org, "country": "CN"}
	}
	tata, none := hop("195.219.1.1", "AS6453"), map[string]any{"host": "*"}
	for _, c := range []struct {
		isp  string
		hops []map[string]any
		want string
	}{
		{"telecom", []map[string]any{hop("59.43.1.1", ""), hop("61.1.1.1", "AS4134")}, "CN2 GIA"},
		{"telecom", []map[string]any{hop("59.43.1.1", "AS4809"), hop("202.97.1.1", "AS4134")}, "CN2 GT"},
		{"telecom", []map[string]any{hop("202.97.1.1", "AS4134")}, "163"},
		{"unicom", []map[string]any{hop("1.1.1.1", "9929"), hop("2.2.2.2", "AS4837")}, "9929"},
		{"unicom", []map[string]any{hop("2.2.2.2", "AS4837")}, "4837"},
		// 骨干那几跳不回应，只看得到省网
		{"unicom", []map[string]any{tata, none, cn("AS4808", "China Unicom Beijing Province Network"), none}, "4837"},
		{"unicom", []map[string]any{hop("218.105.1.1", "AS9929"), cn("AS4808", "China Unicom Beijing"), none}, "9929"},
		{"unicom", []map[string]any{tata, none, cn("AS140979", "China Unicom Shanghai FuTe IDC network")}, ""}, // 只看到目标自己，说不准
		{"unicom", []map[string]any{tata, cn("AS138421", "China Unicom"), none}, ""},
		{"mobile", []map[string]any{hop("1.1.1.1", "AS58453"), hop("2.2.2.2", "AS9808")}, "CMI"},
		{"mobile", []map[string]any{hop("1.1.1.1", "AS3356")}, ""},
	} {
		got := ""
		if l := detectLine(c.isp, c.hops); l != nil {
			got = l.Label
		}
		if got != c.want {
			t.Errorf("%s：%q，应该是 %q", c.isp, got, c.want)
		}
	}
}

func testServer(t *testing.T) *Server {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return &Server{store: st, hub: hub.New(), log: slog.New(slog.NewTextHandler(io.Discard, nil))}
}

func count(t *testing.T, s *Server, q string, args ...any) (n int) {
	if err := s.store.DB.QueryRow(q, args...).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return
}

func TestRouteChange(t *testing.T) {
	s := testServer(t)
	if err := s.store.SaveServer(&store.Server{SID: "a", Name: "hk", Status: 1, APIKey: "k"}); err != nil {
		t.Fatal(err)
	}
	r := newRule("路由", "mtr-route-change", "", map[string]any{"mode": "all"}, map[string]any{"targetHost": "1.2.3.4"}, map[string]any{}, map[string]any{}, defActions(), true)
	if err := s.saveRule(r); err != nil {
		t.Fatal(err)
	}
	hops := func(as ...string) (out []map[string]any) {
		for _, a := range as {
			out = append(out, map[string]any{"asn": a})
		}
		return
	}
	events := func() int { return count(t, s, `SELECT count(*) FROM notify_events`) }
	x, y := hops("AS1", "AS2", "", "AS2"), hops("AS1", "AS3")
	for i, c := range []struct {
		h    []map[string]any
		want int
	}{{x, 0}, {y, 0}, {x, 0}, {y, 0}, {hops("", ""), 0}, {y, 1}, {y, 1}, {x, 1}, {x, 2}} {
		s.routeChecked("a", "sch:1", mtrTaskParams{Host: "1.2.3.4", ScheduleID: "1"}, c.h, nil, 0)
		if n := events(); n != c.want {
			t.Fatalf("第 %d 次检测后 %d 条通知，应该是 %d", i+1, n, c.want)
		}
	}
	s.routeChecked("a", "sch:2", mtrTaskParams{Host: "5.6.7.8", ScheduleID: "2"}, x, nil, 0)
	s.routeChecked("a", "sch:2", mtrTaskParams{Host: "5.6.7.8", ScheduleID: "2"}, y, nil, 0)
	s.routeChecked("a", "sch:2", mtrTaskParams{Host: "5.6.7.8", ScheduleID: "2"}, y, nil, 0)
	if events() != 2 {
		t.Error("别的目标不该触发这条规则")
	}
	if list := s.nodeAlerts("a", 0, time.Now().Unix()+1); len(list) != 2 {
		t.Errorf("事件应能按节点查到：%d", len(list))
	}
}

func TestAutoRenew(t *testing.T) {
	s := testServer(t)
	now := time.Now()
	s.nt().started = now.Add(-time.Hour)
	status := 1
	add := func(sid string, exp time.Time, b map[string]any) {
		v := &store.Server{SID: sid, Name: sid, Status: status, APIKey: sid, ExpireTime: exp.Unix()}
		b["autoRenew"] = true
		v.SetData("billing", b)
		if err := s.store.SaveServer(v); err != nil {
			t.Fatal(err)
		}
	}
	add("在宽限期", now.Add(-time.Hour), map[string]any{"cycle": "monthly"})
	add("宽限期满", now.Add(-73*time.Hour), map[string]any{"cycle": "monthly", "graceDays": 3.0})
	add("视为未续费", now.Add(-73*time.Hour), map[string]any{"cycle": "monthly", "graceDays": 3.0, "offlineAsNoRenew": true})
	add("没到期", now.Add(time.Hour), map[string]any{"cycle": "monthly"})
	add("一次性，刚到期", now.Add(-time.Hour), map[string]any{"cycle": "one_time"}) // 没有下一期：不说宽限期，也不说续期失败
	add("一次性，过了 3 天", now.Add(-73*time.Hour), map[string]any{"cycle": "one_time", "offlineAsNoRenew": true})
	status = 0 // 停用只停监控和告警，续期照常
	add("停用，在宽限期", now.Add(-time.Hour), map[string]any{"cycle": "monthly"})
	add("停用，宽限期满", now.Add(-73*time.Hour), map[string]any{"cycle": "monthly", "graceDays": 3.0})
	run := func() {
		list, err := s.store.Servers()
		if err != nil {
			t.Fatal(err)
		}
		s.autoRenew(list, now)
	}
	run()
	run()
	for sid, want := range map[string]struct {
		status  string
		renewed bool
	}{"在宽限期": {"observing", false}, "宽限期满": {"confirmed", true}, "视为未续费": {"failed", false}, "没到期": {"", true}, "一次性，刚到期": {"", false}, "一次性，过了 3 天": {"", false},
		"停用，在宽限期": {"observing", false}, "停用，宽限期满": {"confirmed", true}} {
		v, _ := s.store.Server(sid)
		st, _ := v.Billing()["status"].(string)
		if st != want.status || (v.ExpireTime > now.Unix()) != want.renewed {
			t.Errorf("%s：状态 %q 到期 %v", sid, st, time.Unix(v.ExpireTime, 0))
		}
	}
}

// 停用的节点快到期照样提醒，同一次到期只提醒一遍。
func TestRenewalReminderDisabled(t *testing.T) {
	s := testServer(t)
	wait := hookTo(t, s)
	saveNode(t, s, &store.Server{SID: "a", Status: 0, ExpireTime: cn("2026-05-13 23:59").Unix()})
	r := newRule("续费", "server-renewal", "", map[string]any{"mode": "all"}, map[string]any{}, map[string]any{"reminderDays": []any{3.0}}, map[string]any{}, defActions(), true)
	if err := s.saveRule(r); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		s.runRenewal(r, cn("2026-05-10 12:00"))
	}
	if got := wait(1); len(got) != 1 || !strings.Contains(got[0], "3 天后到期") {
		t.Errorf("应该提醒一次：%q", got)
	}
}

func TestLiveCounts(t *testing.T) {
	s := testServer(t)
	n := s.nt()
	n.state["r1|sid:a:disk:/"] = &alertState{Firing: true}
	n.state["r2|sid:a"] = &alertState{Firing: true}
	n.state["r1|sid:b"] = &alertState{}
	if c := s.alertingNodes(); c != 1 {
		t.Errorf("同一台只算一次、已恢复的不算：%d", c)
	}
	s.audit(nil, "login_success", map[string]any{"ip": "1.2.3.4"})
	s.audit(nil, "login_failure", map[string]any{"ip": "1.2.3.4"})
	for i := 0; i < loginMax; i++ {
		s.loginLimit.take("1.2.3.4", loginMax)
		s.loginLimit.take("2001:db8::1", loginMax)
		s.loginLimit.take("agent:1.2.3.5", loginMax)
	}
	s.loginLimit.take("1.2.3.6", loginMax)
	if a, b, c, d := s.loginCounts(); a != 1 || b != 1 || c != 1 || d != 2 {
		t.Errorf("登录统计：%d %d %d %d", a, b, c, d)
	}
	if got := privateChats([]string{"123", "-100", "@ch"}); len(got) != 1 || got[0] != "123" {
		t.Errorf("只留私聊：%v", got)
	}
}

func TestHopTrends(t *testing.T) {
	hop := func(n int, avg any, city string) map[string]any {
		return map[string]any{"hop": n, "avgMs": avg, "city": city, "country": "CN"}
	}
	hist := []*mtrSnap{ // 从新到旧
		{Hops: []map[string]any{hop(1, 3.0, "上海"), hop(2, 9.0, "")}},
		{Hops: []map[string]any{hop(1, 2.0, "上海"), hop(2, nil, "")}},
		{Hops: []map[string]any{hop(1, 1.0, "上海")}},
	}
	got := hopTrends(hist, 2)
	if x := got["CN:上海"]; len(x) != 2 || x[0] != 2 || x[1] != 3 {
		t.Errorf("从旧到新，只取路径没变的几次：%v", x)
	}
	if x := got["hop:2"]; len(x) != 1 || x[0] != 9 {
		t.Errorf("没有延迟的不算：%v", x)
	}
}

func TestCapResult(t *testing.T) {
	for _, c := range []struct {
		r    protocol.ProbeResult
		err  error
		want bool
	}{
		{protocol.ProbeResult{Sent: 1, Recv: 1}, nil, true},
		{protocol.ProbeResult{FailureKind: "refused", Error: "连接被拒绝"}, nil, true},
		{protocol.ProbeResult{FailureKind: "error", Error: "目标无响应"}, nil, true},
		{protocol.ProbeResult{FailureKind: "error", Error: "Ping 失败：permission denied"}, nil, false},
		{protocol.ProbeResult{}, context.DeadlineExceeded, false},
	} {
		if got := capResult(c.r, c.err)["available"]; got != c.want {
			t.Errorf("%+v %v: got %v", c.r, c.err, got)
		}
	}
}
