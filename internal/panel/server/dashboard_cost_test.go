package server

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"testing"
	"time"

	"nodelux/internal/panel/store"
)

// 控制台「节点到期」和「续费日历」：各种周期折算成月均、30 天内要付的、换算人民币，都用已知数字核对。
func TestDashboardCost(t *testing.T) {
	s := testServer(t)
	fx.Lock()
	old, oldLoaded := fx.cur, fx.loaded
	fx.loaded, fx.cur = true, fxTable{TS: time.Now().Unix(), Rates: map[string]float64{"USD": 7, "EUR": 8}}
	fx.Unlock()
	defer func() { fx.Lock(); fx.cur, fx.loaded = old, oldLoaded; fx.Unlock() }()
	node := func(sid string, status, days int, b map[string]any) {
		v := &store.Server{SID: sid, Status: status}
		if days != 0 {
			v.ExpireTime = time.Now().AddDate(0, 0, days).Unix()
		}
		if b != nil {
			v.SetData("billing", b)
		}
		saveNode(t, s, v)
	}
	node("month", 1, 10, map[string]any{"price": 10.0, "currency": "USD", "cycle": "monthly"})
	node("year", 1, 200, map[string]any{"price": 120.0, "currency": "USD", "cycle": "yearly"})
	node("ninety", 1, 10, map[string]any{"price": 30.0, "currency": "EUR", "cycle": "custom", "periodDays": 90.0})
	node("lastdays", 1, 363, map[string]any{"price": 12.0, "currency": "CNY", "cycle": "yearly"}) // 一年里最后几天才到期的，也要算进去
	node("once", 1, 0, map[string]any{"price": 99.0, "currency": "CNY", "cycle": "one_time"})
	node("late", 1, -5, map[string]any{"price": 20.0, "currency": "CNY", "cycle": "monthly"})
	node("blank", 1, 0, nil)
	node("stopped", 0, 3, map[string]any{"price": 500.0, "currency": "USD", "cycle": "monthly"}) // 停用的不算
	w := httptest.NewRecorder()
	s.apiDashboardCost(w, httptest.NewRequest("GET", "/api/admin/v1/dashboard/cost", nil))
	var r map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &r); err != nil {
		t.Fatal(err)
	}
	d := mm(r["data"])
	got := map[string]string{}
	for _, x := range d["currencyBuckets"].([]any) {
		b := mm(x)
		got[b["currency"].(string)] = fmt.Sprintf("%v/%v/%v", b["monthlyDueCents"], b["next30dExpiringCents"], b["annualizedCents"])
	}
	for cur, want := range map[string]string{ // 月均 / 30 天内要付 / 一年（分）
		"USD": "2000/1000/24000", // 每月 10 + 每年 120 摊到每月 10；30 天内只有月付那次
		"EUR": "1014/3000/12167", // 90 天 30，一年 365 天合 121.67；10 天后付一次
		"CNY": "2100/4000/25200", // 逾期的那次，加上 30 天内的下一次；每年 12 摊到每月 1；一次性付款不算
	} {
		if got[cur] != want {
			t.Errorf("%s：%s，应该是 %s", cur, got[cur], want)
		}
	}
	if len(got) != 3 || d["currency"] != "MULTI" {
		t.Errorf("币种：%v %v", got, d["currency"])
	}
	nodes := map[string]map[string]any{}
	for _, x := range d["nodes"].([]any) {
		nodes[mm(x)["sid"].(string)] = mm(x)
	}
	if len(nodes) != 7 || nodes["month"]["totalFeeCents"] != 1000.0 || nodes["month"]["totalFeeCnyCents"] != 7000.0 || nodes["once"]["includeInForecast"] != false || nodes["blank"]["totalFeeCents"] != nil {
		t.Errorf("节点：%v", nodes)
	}
	if q := mm(d["quality"]); q["missingPrice"] != 1.0 || q["missingExpire"] != 1.0 || q["overall"] != "partial" || q["multiCurrency"] != true {
		t.Errorf("缺少的资料：%v", q)
	}
	events, overdue, today := map[string]int{}, 0, time.Now().In(cnLoc()).Format("2006-01-02")
	for _, m := range mm(d["renewalCalendar"])["months"].([]any) {
		for _, x := range mm(m)["days"].([]any) {
			day := mm(x)
			sum := 0.0
			for _, e := range day["events"].([]any) {
				ev := mm(e)
				events[ev["sid"].(string)]++
				sum += ev["amount_cny"].(float64)
				if ev["overdue"] == true {
					overdue++
					if day["date"] != today || ev["sid"] != "late" {
						t.Errorf("逾期的应该放在今天：%v", day)
					}
				}
			}
			if day["reference_cny"] != sum || int(day["count"].(float64)) != len(day["events"].([]any)) {
				t.Errorf("%v 的合计不对：%v", day["date"], day)
			}
		}
	}
	if overdue != 1 || events["month"] != 12 || events["year"] != 1 || events["ninety"] != 4 || events["lastdays"] != 1 || events["once"] != 0 || events["stopped"] != 0 {
		t.Errorf("续费次数：%v，逾期 %d", events, overdue)
	}
}
