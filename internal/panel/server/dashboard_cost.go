package server

import (
	"math"
	"net/http"
	"sort"
	"time"

	"nodelux/internal/panel/store"
)

// 控制台「节点到期」与「续费日历」：GET /api/admin/v1/dashboard/cost（scope=summary|calendar）。
// 数据结构：nodes 给「节点到期」，renewalCalendar 给续费日历，currencyBuckets 按币种汇总。

func (s *Server) apiDashboardCost(w http.ResponseWriter, r *http.Request) {
	now := time.Now()
	loc := cnLoc()
	end := yearAhead(now).In(loc)
	servers, _ := s.store.Servers()
	rates, _, _ := s.cnyRates(r.Context())
	mmap := s.merchantMap()

	type bucket struct{ monthly, next30, annual float64 }
	buckets := map[string]*bucket{}
	nodes := []any{}
	missingPrice, missingExpire := 0, 0
	type dayAgg struct {
		count  int
		cny    float64
		noFX   int
		curs   map[string]float64
		events []any
	}
	days := map[string]*dayAgg{}
	addEvent := func(v *store.Server, b map[string]any, cur string, price float64, due, orig int64, overdue bool) {
		date := time.Unix(due, 0).In(loc).Format("2006-01-02")
		d := days[date]
		if d == nil {
			d = &dayAgg{curs: map[string]float64{}}
			days[date] = d
		}
		var amtCNY any
		if rate, ok := rateCNY(b, cur, rates); ok {
			c := math.Round(price*rate*100) / 100
			amtCNY = c
			d.cny += c
		} else {
			d.noFX++
		}
		var mname, murl any
		if mi, ok := mmap[v.MerchantID()]; ok {
			mname, murl = mi.Name, nilIfEmpty(mi.AdminURL)
		}
		d.count++
		d.curs[cur] += price
		d.events = append(d.events, map[string]any{"sid": v.SID, "name": v.Name, "amount": price, "currency": cur, "amount_cny": amtCNY,
			"merchant_name": mname, "admin_url": murl, "due_sec": due, "original_due_sec": orig, "overdue": overdue})
	}

	for _, v := range servers {
		if v.Status == 0 {
			continue
		}
		b := v.Billing()
		if b == nil {
			b = map[string]any{}
		}
		cur := fmtCur(b["currency"])
		cycle := firstNonEmpty(fmtStr(b["cycle"]), "monthly")
		price, hasPrice := bnum(b, "price")
		oneTime := cycle == "one_time" || cycle == "once"
		if sum := mm(s.billingSummary(v)["summary"]); !oneTime && sum["total_fee_cents"] != nil { // 按流量收的也算进来，和账单报告一样
			price, hasPrice = recurringCents(sum)/100, true
		}
		if !hasPrice {
			missingPrice++
		}
		if v.ExpireTime <= 0 && !oneTime {
			missingExpire++
		}
		pd, _ := bnum(b, "periodDays")
		cents := int64(math.Round(price * 100))
		var cnyCents any
		if rate, ok := rateCNY(b, cur, rates); ok && hasPrice {
			cnyCents = int64(math.Round(price * rate * 100))
		}
		node := map[string]any{"sid": v.SID, "name": v.Name, "totalFeeCents": nil, "totalFeeCnyCents": cnyCents, "cycle": cycle,
			"periodDays": int(pd), "expireTime": nullInt(v.ExpireTime), "includeInSpent": hasPrice, "includeInForecast": hasPrice && !oneTime, "currency": cur}
		if hasPrice {
			node["totalFeeCents"] = cents
		}
		nodes = append(nodes, node)
		if !hasPrice || oneTime {
			continue
		}

		// 按币种汇总：月均、未来 30 天、年化
		months := cycleLen(b)
		bk := buckets[cur]
		if bk == nil {
			bk = &bucket{}
			buckets[cur] = bk
		}
		bk.monthly += price / months
		bk.annual += price / months * 12

		// 续费日历：已过期 30 天内的节点放在今天，标记逾期
		if v.ExpireTime > 0 && v.ExpireTime < now.Unix() && v.ExpireTime > now.Unix()-30*86400 {
			addEvent(v, b, cur, price, now.Unix(), v.ExpireTime, true)
			bk.next30 += price
		}
		for _, t := range renewals(v, b, now.Unix(), end.Unix()) {
			addEvent(v, b, cur, price, t, t, false)
			if t <= now.Unix()+30*86400 {
				bk.next30 += price
			}
		}
	}

	// 月份：从本月到明年这个月，每月一项（没有续费的月份 days 为空）
	monthsOut := []any{}
	start := time.Date(now.In(loc).Year(), now.In(loc).Month(), 1, 0, 0, 0, 0, loc)
	for m := start; !m.After(end); m = m.AddDate(0, 1, 0) {
		key := m.Format("2006-01")
		dl := []any{}
		keys := []string{}
		for d := range days {
			if d[:7] == key {
				keys = append(keys, d)
			}
		}
		sort.Strings(keys)
		for _, k := range keys {
			d := days[k]
			cs := []string{}
			for c := range d.curs {
				cs = append(cs, c)
			}
			sort.Strings(cs)
			curs := []any{}
			for _, c := range cs {
				curs = append(curs, map[string]any{"currency": c, "amount": math.Round(d.curs[c]*100) / 100})
			}
			dl = append(dl, map[string]any{"date": k, "count": d.count, "reference_cny": math.Round(d.cny*100) / 100,
				"missing_fx_count": d.noFX, "currencies": curs, "events": d.events})
		}
		monthsOut = append(monthsOut, map[string]any{"month": key, "days": dl})
	}

	cs := []string{}
	for c := range buckets {
		cs = append(cs, c)
	}
	sort.Strings(cs)
	cb := []any{}
	for _, c := range cs {
		bk := buckets[c]
		cb = append(cb, map[string]any{"currency": c, "monthlyDueCents": int64(math.Round(bk.monthly * 100)),
			"next30dExpiringCents": int64(math.Round(bk.next30 * 100)), "annualizedCents": int64(math.Round(bk.annual * 100))})
	}
	currency := "MULTI"
	var monthly, next30, annual any
	if len(cs) == 1 {
		currency = cs[0]
		bk := buckets[cs[0]]
		monthly, next30, annual = int64(math.Round(bk.monthly*100)), int64(math.Round(bk.next30*100)), int64(math.Round(bk.annual*100))
	} else if len(cs) == 0 {
		currency = "CNY"
	}
	overall := "exact"
	if missingPrice > 0 || missingExpire > 0 {
		overall = "partial"
	}
	okMsg(w, "", map[string]any{
		"currency": currency, "monthlyDueCents": monthly, "next30dExpiringCents": next30, "annualizedCents": annual,
		"nodes":           nodes,
		"quality":         map[string]any{"overall": overall, "missingPrice": missingPrice, "missingExpire": missingExpire, "multiCurrency": len(cs) > 1},
		"renewalCalendar": map[string]any{"timezone": "Etc/GMT-8", "horizon_months": 12, "today": now.In(loc).Format("2006-01-02"), "months": monthsOut},
		"currencyBuckets": cb,
	})
}

func cnLoc() *time.Location {
	if l, err := time.LoadLocation("Asia/Shanghai"); err == nil {
		return l
	}
	return time.FixedZone("UTC+8", 8*3600)
}
