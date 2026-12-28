package server

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"nodelux/internal/panel/metrics"
	"nodelux/internal/panel/store"
)

func TestBillingPeriod(t *testing.T) {
	last := func(d string) float64 { return float64(cn(d+" 23:59").Unix() + 59) }
	for _, c := range []struct {
		name            string
		expire          string
		reset           int
		b               map[string]any
		now, start, end string
	}{
		{"没提前续", "2026-12-15", 1, map[string]any{"cycle": "monthly"}, "2026-12-10 12:00", "2026-11-16", "2026-12-15"},
		{"提前续了一期，本期不变", "2027-01-15", 1, map[string]any{"cycle": "monthly"}, "2026-12-10 12:00", "2026-11-16", "2026-12-15"},
		{"提前续了一年", "2027-12-15", 1, map[string]any{}, "2026-12-10 12:00", "2026-11-16", "2026-12-15"},
		{"到期第二天进入新一期", "2027-01-15", 1, map[string]any{"cycle": "monthly"}, "2026-12-16 00:00", "2026-12-16", "2027-01-15"},
		{"过期没续停在最后一期", "2026-11-15", 1, map[string]any{"cycle": "monthly"}, "2026-12-10 12:00", "2026-10-16", "2026-11-15"},
		{"31 日到期遇到小月", "2026-02-28", 1, map[string]any{"cycle": "monthly", "renewDay": 31.0}, "2026-02-10 12:00", "2026-02-01", "2026-02-28"},
		{"自定义 10 天", "2026-12-31", 1, map[string]any{"cycle": "custom", "periodDays": 10.0}, "2026-12-10 12:00", "2026-12-02", "2026-12-11"},
		{"年付没填到期：从开始日推", "", 1, map[string]any{"cycle": "yearly", "startTime": float64(cn("2024-03-05 00:00").Unix())}, "2026-12-10 12:00", "2026-03-05", "2027-03-04"},
		{"年付什么都没填：也是一整年", "", 1, map[string]any{"cycle": "yearly"}, "2026-12-10 12:00", "2026-01-01", "2026-12-31"},
		{"月付什么都没填：同流量周期", "", 5, map[string]any{}, "2026-12-10 12:00", "2026-12-05", "2027-01-04"},
	} {
		v := &store.Server{SID: "a", TrafficReset: c.reset}
		if c.expire != "" {
			v.ExpireTime = int64(last(c.expire))
		}
		ps, pe, _ := billingPeriod(v, c.b, cn(c.now))
		if want := cn(c.start + " 00:00").Unix(); ps != want || pe != int64(last(c.end)) {
			f := func(x int64) string { return time.Unix(x, 0).In(tzCN).Format("2006-01-02 15:04:05") }
			t.Errorf("%s：%s ~ %s，应该是 %s ~ %s", c.name, f(ps), f(pe), c.start, c.end)
		}
	}
	if ps, pe, kind := billingPeriod(&store.Server{ExpireTime: int64(last("2026-12-15"))}, map[string]any{"cycle": "one_time", "startTime": 100.0}, time.Now()); ps != 100 || pe != 0 || kind != "one_time" {
		t.Errorf("一次性付款只有一期：%d %d %s", ps, pe, kind)
	}
}

func TestAdjustmentPeriod(t *testing.T) {
	ps, pe := cn("2026-11-16 00:00").Unix(), cn("2026-12-15 23:59").Unix()+59
	for _, c := range []struct {
		name string
		a    billAdj
		want bool
	}{
		{"同一期", billAdj{PeriodStart: ps, PeriodEnd: pe}, true},
		{"后来到期日改了 3 天", billAdj{PeriodStart: ps - 3*86400, PeriodEnd: pe - 3*86400}, true},
		{"上一期", billAdj{PeriodStart: cn("2026-10-16 00:00").Unix(), PeriodEnd: ps - 1}, false},
		{"没记账期的按添加时间", billAdj{CreatedAt: ps + 86400}, true},
	} {
		if got := c.a.inPeriod(ps, pe); got != c.want {
			t.Errorf("%s：%v", c.name, got)
		}
	}
	if (billAdj{PeriodStart: ps, PeriodEnd: pe}).inPeriod(ps, 0) || !(billAdj{PeriodStart: ps}).inPeriod(ps, 0) {
		t.Error("一次性付款只认没有结束时间的调整")
	}
}

func TestTrafficFee(t *testing.T) {
	const gib = int64(1) << 30
	price := func(p float64) map[string]any { return map[string]any{"pricePerGiBCents": p} }
	pack := func(auto bool) map[string]any {
		return map[string]any{"package": map[string]any{"autoRenewPackage": auto, "packages": []any{
			map[string]any{"sizeBytes": float64(100 * gib), "priceCents": 500.0}, map[string]any{"sizeBytes": float64(1000 * gib), "priceCents": 3000.0}}}}
	}
	tiers := map[string]any{"tiered": map[string]any{"tiers": []any{
		map[string]any{"upToBytes": float64(1000 * gib), "pricePerGiBCents": 0.0}, map[string]any{"upToBytes": 0.0, "pricePerGiBCents": 10.0}}}}
	for _, c := range []struct {
		name, mode string
		b          map[string]any
		used, over int64
		base       float64
		want       int64
	}{
		{"按量", "paygo", map[string]any{"paygo": price(10)}, 100 * gib, 0, 1024, 1000},
		{"按量，1000 进制", "paygo", map[string]any{"paygo": price(10)}, 100e9, 0, 1000, 1000},
		{"不到 1 分的单价不能抹掉", "paygo", map[string]any{"paygo": price(0.4)}, 1000 * gib, 0, 1024, 400},
		{"超量只算超出的", "overage", map[string]any{"overage": price(20)}, 500 * gib, 50 * gib, 1024, 1000},
		{"阶梯：免费档以内", "tiered", tiers, 900 * gib, 0, 1024, 0},
		{"阶梯：超出免费档的才收", "tiered", tiers, 1200 * gib, 0, 1024, 2000},
		{"流量包：买到够用为止", "package", pack(true), 600 * gib, 0, 1024, 3500},
		{"流量包：用完按第一个规格续购", "package", pack(true), 1250 * gib, 0, 1024, 4500},
		{"流量包：不自动续购", "package", pack(false), 5000 * gib, 0, 1024, 3500},
	} {
		if got, _ := trafficFee(c.mode, c.b, c.used, c.over, c.base); got != c.want {
			t.Errorf("%s：%d 分，应该是 %d", c.name, got, c.want)
		}
	}
}

// 超量按流量周期逐期算：没用完的月份不能抵给别的月，跨两个账期的月份只算各自的部分。
func TestOverageBytes(t *testing.T) {
	s := fullServer(t)
	const gb = int64(1) << 30
	v := &store.Server{SID: "a", Status: 1, TrafficReset: 1, TrafficLimit: 100 * gb}
	saveNode(t, s, v)
	for d, n := range map[string]int64{"2026-01-10": 90, "2026-01-20": 30, "2026-02-05": 80, "2026-03-05": 150, "2026-04-10": 60, "2026-04-20": 100} {
		if _, err := s.store.DB.Exec(`INSERT INTO traffic_hourly(sid,ts,rx,tx) VALUES('a',?,?,0)`, cn(d+" 12:00").UnixMilli(), n*gb); err != nil {
			t.Fatal(err)
		}
	}
	now := cn("2026-12-01 00:00")
	a, b, c := cn("2026-01-16 00:00").Unix(), cn("2026-04-16 00:00").Unix(), cn("2026-07-16 00:00").Unix()
	if got := s.overageBytes(v, a, b-1, now); got != 70*gb {
		t.Errorf("1/16～4/15 应该超 20 + 50 GB：%d", got/gb)
	}
	if got := s.overageBytes(v, b, c-1, now); got != 60*gb {
		t.Errorf("4/16～7/15 应该超 60 GB：%d", got/gb)
	}
	if got := s.periodUsed(v, a, b-1, now); got != 320*gb {
		t.Errorf("账期结束以后的流量不算：%d", got/gb)
	}
	v.TrafficLimit = 0
	if got := s.overageBytes(v, a, b-1, now); got != 0 {
		t.Errorf("没有配额就没有超量：%d", got/gb)
	}
}

func TestRenewBy(t *testing.T) {
	for _, c := range []struct {
		name, exp string
		b         map[string]any
		months    int
		want      string
	}{
		{"过期了也从原到期日算", "2026-01-20", map[string]any{"cycle": "monthly"}, 1, "2026-02-20 23:59:59"},
		{"31 日遇到小月", "2026-01-31", map[string]any{"cycle": "monthly"}, 1, "2026-02-28 23:59:59"},
		{"小月之后回到 31 日", "2026-02-28", map[string]any{"cycle": "monthly", "renewDay": 31.0}, 1, "2026-03-31 23:59:59"},
	} {
		v := &store.Server{SID: "a", ExpireTime: cn(c.exp+" 23:59").Unix() + 59}
		v.SetData("billing", c.b)
		if !renewBy(v, c.months) {
			t.Fatal(c.name)
		}
		if got := time.Unix(v.ExpireTime, 0).In(tzCN).Format("2006-01-02 15:04:05"); got != c.want {
			t.Errorf("%s：%s，应该是 %s", c.name, got, c.want)
		}
	}
	v := &store.Server{SID: "a", ExpireTime: 1800000000}
	v.SetData("billing", map[string]any{"cycle": "one_time"})
	if renewBy(v, 1) || renewBy(&store.Server{SID: "b"}, 1) {
		t.Error("一次性付款、没填到期时间的不能续费")
	}
}

// 手动改到期时间：点顺延改的，31 日到期的遇到小月停在月底，以后还回到 31 日；直接填日期的按新日子续。
func TestKeepRenewDay(t *testing.T) {
	s := testServer(t)
	at := func(d string) int64 { return cn(d+" 23:59").Unix() + 59 }
	for _, c := range []struct {
		name, from string
		day        int // 以前记下的
		to         string
		sent       int    // 页面带来的
		next       string // 再续一个月
	}{
		{"31 日顺延到 2 月底", "2027-01-31", 0, "2027-02-28", 31, "2027-03-31"},
		{"30 日顺延到 2 月底", "2027-01-30", 0, "2027-02-28", 30, "2027-03-30"},
		{"2 月底（原来 31 日）再顺延两个月", "2027-02-28", 31, "2027-04-30", 31, "2027-05-31"},
		{"闰年 2 月 29 日顺延一年", "2028-02-29", 0, "2029-02-28", 29, "2029-03-29"},
		{"直接填 2 月 28 日", "2027-01-31", 0, "2027-02-28", 0, "2027-03-28"},
		{"改成 4 月 30 日，以前记的作废", "2027-02-28", 31, "2027-04-30", 0, "2027-05-30"},
		{"带来的日子对不上就不认", "2027-02-28", 31, "2027-03-15", 31, "2027-04-15"},
		{"没改到期时间", "2027-02-28", 31, "2027-02-28", 0, "2027-03-31"},
	} {
		v := &store.Server{SID: "a", Status: 1, TrafficReset: 1, ExpireTime: at(c.from)}
		b := map[string]any{"cycle": "monthly", "price": 1}
		if c.day > 0 {
			b["renewDay"] = c.day
		}
		v.SetData("billing", b)
		saveNode(t, s, v)
		check := func(how string, x *store.Server) {
			t.Helper()
			if renewBy(x, 1); x.ExpireTime != at(c.next) {
				t.Errorf("%s（%s）：再续一个月到 %s，应该是 %s", c.name, how, time.Unix(x.ExpireTime, 0).In(tzCN).Format("2006-01-02"), c.next)
			}
		}
		check("预览", s.previewServer(v, map[string]any{"expire_time": float64(at(c.to)), "renew_day": float64(c.sent), "billing_cycle": "monthly"}))
		if c.sent == 0 {
			x := *v
			if msg := s.applyBulkPatch(&x, map[string]any{"expireDate": c.to}); msg != "" {
				t.Fatal(msg)
			}
			check("批量改", &x)
		}
		x, msg := editForm(t, s, "a", fmt.Sprintf(`{"expire_time":%d,"renew_day":%d,"data":{"billing":{"cycle":"monthly","price":1}}}`, at(c.to), c.sent))
		if msg != "" {
			t.Fatal(msg)
		}
		check("编辑页", x)
	}
}

// 重置当期基线：上行、下行、已用一起从 0 开始；「取较大」也按重置之后的比。
func TestResetBaseline(t *testing.T) {
	const gb = uint64(1) << 30
	v := &store.Server{SID: "a", TrafficReset: 1}
	v.SetData("traffic_direction", "max")
	start := cn("2026-05-01 00:00")
	v.SetData("traffic_reset", map[string]any{"at": cn("2026-05-10 00:00").Unix(), "in": 300 * gb, "out": 500 * gb})
	tr := metrics.Traffic{In: 340 * gb, Out: 510 * gb}
	if x := sinceReset(v, tr, start); x.In != 40*gb || x.Out != 10*gb {
		t.Errorf("上下行都要扣掉重置前的：%d %d", x.In/gb, x.Out/gb)
	}
	if u := shownUsed(v, tr, start); u != 40*gb {
		t.Errorf("取较大：%d", u/gb)
	}
	if u := shownUsed(v, tr, cn("2026-06-01 00:00")); u != 510*gb {
		t.Errorf("下个周期不受影响：%d", u/gb)
	}
	v.SetData("traffic_reset", nil) // 旧数据：只记了重置时的总数
	v.SetData("traffic_calibration_value", 0)
	v.SetData("traffic_calibration_date", cn("2026-05-10 00:00").Unix())
	v.SetData("traffic_calibration_base", 500*gb)
	if u := shownUsed(v, tr, start); u != 10*gb {
		t.Errorf("以前重置过的照旧：%d", u/gb)
	}
}

// 批量改进制：编辑页上填的数字不变；批量改币种：原来币种的手动汇率不再沿用。
func TestBulkUnitAndCurrency(t *testing.T) {
	s := testServer(t)
	v := &store.Server{SID: "a", TrafficLimit: 1 << 40}
	v.SetData("billing", map[string]any{"currency": "USD", "manualRateCNY": 7.2,
		"tiered":  map[string]any{"tiers": []any{map[string]any{"upToBytes": 1024 * float64(1<<30)}, map[string]any{"upToBytes": nil}}},
		"package": map[string]any{"packages": []any{map[string]any{"sizeBytes": 500 * float64(1<<30)}}}})
	if msg := s.applyBulkPatch(v, map[string]any{"trafficUnitBase": 1000.0, "currency": "jpy"}); msg != "" {
		t.Fatal(msg)
	}
	b := v.Billing()
	tier := mm(mm(b["tiered"])["tiers"].([]any)[0])["upToBytes"]
	pack := mm(mm(b["package"])["packages"].([]any)[0])["sizeBytes"]
	if v.TrafficLimit != 1e12 || tier != 1024e9 || pack != 500e9 || unitBase(v) != 1000 {
		t.Errorf("1 TB / 1024 GB / 500 GB 换进制后数字要不变：%d %v %v", v.TrafficLimit, tier, pack)
	}
	if _, ok := b["manualRateCNY"]; ok || b["currency"] != "JPY" {
		t.Errorf("换币种后不该留着美元的汇率：%v", b)
	}
	s.applyBulkPatch(v, map[string]any{"currency": "USD", "manualRateCNY": 7.1})
	if s.applyBulkPatch(v, map[string]any{"currency": "USD"}); v.Billing()["manualRateCNY"] != 7.1 {
		t.Error("币种没变，手动汇率要留着")
	}
	if n := rebaseQuota(1500e9, 1000, 1024); n != 1649267441664 { // 1.5 TB
		t.Errorf("1.5 TB：%d", n)
	}
	if n := rebaseQuota(500<<30, 1024, 1000); n != 500e9 {
		t.Errorf("500 GB：%d", n)
	}
}

// 详情页「月度」：季付这类周期的节点单独算本月，按月的节点就是本周期。
func TestMonthStats(t *testing.T) {
	s := fullServer(t)
	v := &store.Server{SID: "a", TrafficReset: 1, TrafficLimit: 1000}
	for day, n := range map[string]int{"2026-05-10 00:00": 500, "2026-06-10 00:00": 30} {
		if _, err := s.store.DB.Exec(`INSERT INTO traffic_hourly(sid,ts,rx,tx) VALUES('a',?,?,?)`, cn(day).UnixMilli(), n, n); err != nil {
			t.Fatal(err)
		}
	}
	quarter := map[string]any{"period_type": "quarterly", "used": uint64(1060)}
	m := s.monthStats(v, quarter, cn("2026-06-20 12:00"))
	if m["period_type"] != "monthly" || m["used"] != uint64(60) || m["remaining"] != int64(940) || m["period_start"] != cn("2026-06-01 00:00").Unix() {
		t.Errorf("本月只有 60：%v", m)
	}
	if quarter["used"] != uint64(1060) {
		t.Error("不能改到「当期」的数字")
	}
	month := map[string]any{"period_type": "monthly", "used": uint64(7)}
	if s.monthStats(v, month, cn("2026-06-20 12:00"))["used"] != uint64(7) {
		t.Error("按月的节点直接用本周期")
	}
}

// 删节点时留账单历史：节点没删掉，历史里不能多出一台「已删除」；历史没存上，节点要留着。
func TestDeleteKeepsBill(t *testing.T) {
	s := fullServer(t)
	if s.store.IsPG() {
		t.Skip("下面的触发器是 SQLite 的写法")
	}
	saveNode(t, s, &store.Server{SID: "a", Status: 1, Data: json.RawMessage(`{"billing":{"price":"10","currency":"USD","cycle":"monthly"}}`)})
	v, err := s.store.Server("a")
	mustDo(t, err)
	blocked := func(on string) { // 让某一种写入失败，试着删一次
		_, err := s.store.DB.Exec(`CREATE TRIGGER no BEFORE ` + on + ` BEGIN SELECT RAISE(ABORT,'no'); END`)
		mustDo(t, err)
		if s.dropKeepingBill(v) == nil {
			t.Errorf("%s 不成功时应该报失败", on)
		}
		_, err = s.store.DB.Exec(`DROP TRIGGER no`)
		mustDo(t, err)
		if _, err := s.store.Server("a"); err != nil {
			t.Errorf("%s 不成功时节点要还在：%v", on, err)
		}
		if h := s.billingHistory(); len(h) != 0 {
			t.Errorf("%s 不成功，历史里多出了 %d 台「已删除」", on, len(h))
		}
	}
	blocked(`DELETE ON servers`)
	blocked(`INSERT ON settings WHEN NEW.k='billing.history'`)
	mustDo(t, s.dropKeepingBill(v))
	if h := s.billingHistory(); len(h) != 1 || h[0].SID != "a" {
		t.Errorf("删掉后应该留一条账单历史：%v", h)
	}
	if _, err := s.store.Server("a"); err == nil {
		t.Error("节点应该已经删掉")
	}
}

// 删节点时流量没读出来：流量费会按 0 存进账单历史，节点又已经没了，补不回来。这时先不删。
func TestDeleteUnreadTraffic(t *testing.T) {
	s := fullServer(t)
	saveNode(t, s, &store.Server{SID: "a", Status: 1, Data: json.RawMessage(`{"billing":{"billingMode":"paygo","currency":"USD","cycle":"monthly"}}`)})
	v, err := s.store.Server("a")
	mustDo(t, err)
	withoutTable(t, s, "traffic_hourly", func() {
		if err := s.dropKeepingBill(v); err == nil || !strings.Contains(whyText(err), dbDownText) {
			t.Errorf("应该说没读到：%v", err)
		}
	})
	if _, err := s.store.Server("a"); err != nil {
		t.Errorf("节点要还在：%v", err)
	}
	if h := s.billingHistory(); len(h) != 0 {
		t.Errorf("历史里多出了 %d 台「已删除」", len(h))
	}
	mustDo(t, s.dropKeepingBill(v))
	if h := s.billingHistory(); len(h) != 1 {
		t.Errorf("读得到时照常留一条：%v", h)
	}
}

// 两个人删同一台：账单历史只留一条；后一个没删成，不能把前一个留下的撤掉。
func TestDeleteSameNodeTwice(t *testing.T) {
	s := fullServer(t)
	node := func(sid string) *store.Server {
		saveNode(t, s, &store.Server{SID: sid, Status: 1, Data: json.RawMessage(`{"billing":{"price":"10","currency":"USD","cycle":"monthly"}}`)})
		v, err := s.store.Server(sid)
		mustDo(t, err)
		return v
	}
	kept := func(sid string) (n int) {
		for _, x := range s.billingHistory() {
			if x.SID == sid {
				n++
			}
		}
		return
	}
	v := node("a")
	mustDo(t, s.dropKeepingBill(v))
	mustDo(t, s.dropKeepingBill(v))
	if n := kept("a"); n != 1 {
		t.Errorf("同一台在账单历史里有 %d 条，应该是 1 条", n)
	}

	v = node("b")
	undo, err := s.keepBillingHistory(v)
	mustDo(t, err)
	mustDo(t, s.dropServer("b")) // 已经删掉了，只是没收到结果（刚好断开）
	undo()
	if n := kept("b"); n != 1 {
		t.Errorf("节点已经删掉，账单历史里有 %d 条，应该是 1 条", n)
	}
}

// 账单报告按商家汇总的几项：「每月平均」把年付、自定义天数的都摊到每个月，一次性付款不算；「12 个月」算到明年的今天。
func TestBillingReportMerchants(t *testing.T) {
	e := newSecEnv(t, "public")
	fx.Lock()
	old, oldLoaded := fx.cur, fx.loaded
	fx.loaded, fx.cur = true, fxTable{TS: time.Now().Unix(), Rates: map[string]float64{"USD": 7, "EUR": 8}}
	fx.Unlock()
	defer func() { fx.Lock(); fx.cur, fx.loaded = old, oldLoaded; fx.Unlock() }()
	mid, err := e.s.store.AddMerchant(store.Merchant{Name: "比价"})
	mustDo(t, err)
	for i, x := range []struct {
		days int
		b    map[string]any
	}{
		{10, map[string]any{"price": 10.0, "currency": "USD", "cycle": "monthly"}},
		{363, map[string]any{"price": 120.0, "currency": "CNY", "cycle": "yearly"}},
		{10, map[string]any{"price": 30.0, "currency": "EUR", "cycle": "custom", "periodDays": 90.0}},
		{0, map[string]any{"price": 99.0, "currency": "CNY", "cycle": "one_time"}},
	} {
		v := &store.Server{SID: fmt.Sprintf("bill-%d", i), Status: 1, TrafficReset: 1}
		if x.days > 0 {
			v.ExpireTime = time.Now().AddDate(0, 0, x.days).Unix()
		}
		v.SetData("billing", x.b)
		v.SetData("merchant_id", mid)
		saveNode(t, e.s, v)
	}
	var r map[string]any
	mustDo(t, json.Unmarshal(e.do("GET", "/api/admin/billing-report/summary", "", e.asAdmin).Body.Bytes(), &r))
	list, _ := mm(r["data"])["merchants"].([]any)
	for _, x := range list {
		m := mm(x)
		if m["name"] != "比价" {
			continue
		}
		cny := func(k string) any { return mm(m[k])["cny"] }
		got := fmt.Sprint(cny("current_period"), cny("monthly"), cny("renewal_30d"), cny("renewal_12m"))
		if want := fmt.Sprint(529.0, 161.11, 310.0, 1920.0); got != want { // 70+120+240+99；70+10+240×365÷12÷90；70+240；70×12+120+240×4
			t.Errorf("本期、每月平均、30 天、12 个月：%s，应该是 %s", got, want)
		}
		return
	}
	t.Fatalf("没有这个商家：%v", r)
}
