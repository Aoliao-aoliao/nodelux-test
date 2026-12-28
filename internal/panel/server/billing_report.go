package server

import (
	"fmt"
	"math"
	"net/http"
	"slices"
	"sort"
	"strings"
	"time"

	"nodelux/internal/panel/metrics"
	"nodelux/internal/panel/store"
)

// trafficFee 按流量计费的部分（分）。used 是本账期按方向统计的用量，over 是超出配额的部分，base 是流量单位进制（1000 或 1024）。
func trafficFee(mode string, b map[string]any, used, over int64, base float64) (int64, map[string]any) {
	gb := base * base * base // 单价按「每 GB」填，一 GB 多少字节跟着节点的进制走
	cents := func(m map[string]any, k string) float64 { return fnum(m[k], 0) }
	det := map[string]any{"used_bytes": used}
	switch mode {
	case "overage":
		p := cents(mm(b["overage"]), "pricePerGiBCents")
		det["over_bytes"], det["price_per_gib_cents"] = over, p
		return int64(math.Round(float64(over) / gb * p)), det
	case "paygo":
		p := cents(mm(b["paygo"]), "pricePerGiBCents")
		det["price_per_gib_cents"] = p
		return int64(math.Round(float64(used) / gb * p)), det
	case "tiered":
		tiers, _ := mm(b["tiered"])["tiers"].([]any)
		var fee float64
		prev := int64(0)
		rows := []any{}
		for _, t := range tiers {
			tm := mm(t)
			up := int64(fnum(tm["upToBytes"], 0))
			p := fnum(tm["pricePerGiBCents"], 0)
			top := used
			if up > 0 && up < used {
				top = up
			}
			if top > prev {
				f := float64(top-prev) / gb * p
				fee += f
				rows = append(rows, map[string]any{"from_bytes": prev, "to_bytes": top, "price_per_gib_cents": p, "fee_cents": math.Round(f)})
			}
			if up <= 0 || up >= used {
				break
			}
			prev = up
		}
		det["tiers"] = rows
		return int64(math.Round(fee)), det
	case "package":
		pk := mm(b["package"])
		list, _ := pk["packages"].([]any)
		if len(list) == 0 {
			return 0, det
		}
		auto := pk["autoRenewPackage"] != false
		var covered int64
		var fee int64
		bought := 0
		for i := 0; ; i++ {
			idx := i
			if idx >= len(list) {
				if !auto {
					break
				}
				idx = 0 // 买完列出的规格还不够，按第一个规格续购
			}
			p := mm(list[idx])
			size := int64(fnum(p["sizeBytes"], 0))
			if size <= 0 {
				break
			}
			fee += int64(fnum(p["priceCents"], 0))
			covered += size
			bought++
			if covered >= used || bought >= 1000 {
				break
			}
		}
		det["packages_bought"], det["covered_bytes"] = bought, covered
		return fee, det
	}
	return 0, det
}

// periodUsed 账期 [ps, pe] 内按方向统计的流量，过期没续的不算账期之后的。计费按原始流量，手动校准只影响页面显示和提醒。
func (s *Server) periodUsed(v *store.Server, ps, pe int64, now time.Time) int64 {
	if ps <= 0 { // 一次性付款没填开始日：按当前流量周期
		return int64(dirUsed(v, s.trafficOne(v, now)))
	}
	if pe <= 0 || pe >= now.Unix() {
		return int64(dirUsed(v, s.metrics.Usage(v.SID, time.Unix(ps, 0))))
	}
	x := s.metrics.TrafficBuckets(v.SID, []int64{ps * 1000, (pe + 1) * 1000})[0]
	return int64(dirUsed(v, metrics.Traffic{In: x.In, Out: x.Out}))
}

// overageBytes 账期 [ps, pe] 内超出配额的流量。配额每个流量周期给一份，所以逐个流量周期算超出再相加；
// 一个流量周期跨两个账期时，超出的部分记到真正超出的那个账期。
func (s *Server) overageBytes(v *store.Server, ps, pe int64, now time.Time) int64 {
	if v.TrafficLimit <= 0 {
		return 0
	}
	from, to := time.Unix(ps, 0), now.Add(time.Hour) // 往后留一小时，还没写库的流量也算进来
	if ps <= 0 {
		from = trafficStart(v, now)
	}
	if pe > 0 && pe < now.Unix() {
		to = time.Unix(pe+1, 0)
	}
	if !from.Before(to) {
		return 0
	}
	first := trafficWindow(v, from).Start
	bounds := []int64{first.UnixMilli()}
	if first.Before(from) { // 账期开始前，这个流量周期已经用掉的单独一段
		bounds = append(bounds, from.UnixMilli())
	}
	for t := from; t.Before(to) && len(bounds) < 40000; {
		end := trafficWindow(v, t).End
		if end.IsZero() || end.After(to) {
			end = to
		}
		bounds, t = append(bounds, end.UnixMilli()), end
	}
	over := func(in, out uint64) int64 {
		return max(0, int64(dirUsed(v, metrics.Traffic{In: in, Out: out}))-v.TrafficLimit)
	}
	var sum int64
	segs := s.metrics.TrafficBuckets(v.SID, bounds)
	if first.Before(from) {
		pre := segs[0]
		segs = segs[1:]
		segs[0].In, segs[0].Out = segs[0].In+pre.In, segs[0].Out+pre.Out
		sum -= over(pre.In, pre.Out)
	}
	for _, x := range segs {
		sum += over(x.In, x.Out)
	}
	return sum
}

// rateCNY 1 单位 currency 折合人民币；手动汇率优先。
func rateCNY(b map[string]any, currency string, rates map[string]float64) (float64, bool) {
	if currency == "CNY" {
		return 1, true
	}
	if r, ok := bnum(b, "manualRateCNY"); ok && r > 0 {
		return r, true
	}
	r, ok := rates[currency]
	return r, ok && r > 0
}

// recurringCents 每期都要付的钱（分）：基础费 + 流量费，一次性的手动调整不算。
func recurringCents(sum map[string]any) float64 {
	return fnum(sum["base_fee_cents"], 0) + fnum(sum["traffic_fee_cents"], 0)
}

type money struct {
	CNY        *float64
	Currencies map[string]float64
}

func (m *money) add(cur string, amt float64, rate float64, okRate bool) {
	if m.Currencies == nil {
		m.Currencies = map[string]float64{}
	}
	m.Currencies[cur] += amt
	if okRate {
		if m.CNY == nil {
			z := 0.0
			m.CNY = &z
		}
		*m.CNY += amt * rate
	}
}

func (m money) view() map[string]any {
	cs := []any{}
	keys := []string{}
	for k := range m.Currencies {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		cs = append(cs, map[string]any{"currency": k, "amount": math.Round(m.Currencies[k]*100) / 100})
	}
	var cny any
	if m.CNY != nil {
		cny = math.Round(*m.CNY*100) / 100
	}
	return map[string]any{"cny": cny, "currencies": cs}
}

// yearAhead 「12 个月续费预计」和「续费日历」算到什么时候：明年的今天这一刻。按 360 天算，会漏掉最后几天到期的年付节点。
func yearAhead(now time.Time) time.Time { return addMonths(now, 12) }

// cycleLen 一个付款周期合几个月，用来把一期的钱摊到每个月。自定义天数的按一年 365 天折算（365 天的正好 12 个月），没填天数按 30 天；一次性付款的摊不了，不要用它。
func cycleLen(b map[string]any) float64 {
	cycle, _ := b["cycle"].(string)
	if mo := cycleMonths[cycle]; mo > 0 {
		return float64(mo)
	}
	if cycle == "" {
		return 1
	}
	d, _ := bnum(b, "periodDays")
	if d < 1 {
		d = 30
	}
	return d * 12 / 365
}

// renewals 从 now 到 end 的续费日期（按周期往后推），刚好在 end 的不算。
func renewals(v *store.Server, b map[string]any, now, end int64) []int64 {
	exp := expireSec(v)
	cycle, _ := b["cycle"].(string)
	if exp <= 0 || cycle == "one_time" || cycle == "once" {
		return nil
	}
	var out []int64
	if exp >= now {
		if exp >= end {
			return nil
		}
		out = append(out, exp)
	}
	if mo := cycleMonths[cycle]; mo == 0 && cycle != "" { // 自定义天数；没填天数按 30 天
		if d, _ := bnum(b, "periodDays"); d < 1 {
			b = map[string]any{"cycle": "custom", "periodDays": 30.0}
		} else {
			b = map[string]any{"cycle": "custom", "periodDays": d}
		}
	}
	for t := max(exp, now-1); len(out) < 400; {
		next, _, ok := nextExpire(b, exp, time.Unix(t, 0))
		if !ok || next >= end {
			break
		}
		out, t = append(out, next), next
	}
	return out
}

type histItem struct {
	SID            string         `json:"sid"`
	Name           string         `json:"name"`
	IsDeleted      bool           `json:"isDeleted"`
	DeletedAt      int64          `json:"deleted_at"`
	ExpireTime     int64          `json:"expire_time"`
	MerchantName   string         `json:"merchant_name,omitempty"`
	Billing        map[string]any `json:"billing"`
	BillingSummary map[string]any `json:"billingSummary"`
	Data           map[string]any `json:"data"`
}

func (s *Server) billingHistory() []histItem {
	var h []histItem
	_, _ = s.store.GetSetting("billing.history", &h)
	return h
}

// keepBillingHistory 删除节点前保存它的账单快照（调用方占着 billing.history）。没存上就返回错误，这时不要接着删；
// 存好了但节点没删掉，用 undo 撤回，不然账单里会有一台「已删除」的节点其实还在。
func (s *Server) keepBillingHistory(v *store.Server) (undo func(), err error) {
	lack := unread()
	b := v.Billing()
	if b == nil {
		return func() {}, nil
	}
	if _, okP := bnum(b, "price"); !okP && (b["billingMode"] == nil || b["billingMode"] == "fixed") {
		return func() {}, nil
	}
	mname := ""
	if mid := v.MerchantID(); mid > 0 {
		if m, okM := s.merchantMap()[mid]; okM {
			mname = m.Name
		}
	}
	it := histItem{SID: v.SID, Name: v.Name, IsDeleted: true, DeletedAt: time.Now().Unix(), ExpireTime: v.ExpireTime, MerchantName: mname,
		Billing: b, BillingSummary: mm(s.billingSummary(v)["summary"]), Data: map[string]any{"billing": b}}
	was := s.billingHistory()
	if lack() { // 流量、商家没读到：存下来的费用是错的，节点接着就删了，补不回来
		return func() {}, errUnread
	}
	h := append(slices.DeleteFunc(slices.Clone(was), func(x histItem) bool { return x.SID == it.SID }), it) // 同一台只留一条
	if len(h) > 500 {
		h = h[len(h)-500:]
	}
	if err := s.store.SetSetting("billing.history", h); err != nil {
		return func() {}, err
	}
	return func() {
		if _, err := s.store.Server(v.SID); err == nil { // 确实还在才撤回；其实已经删掉了的，历史要留着
			_ = s.store.SetSetting("billing.history", was)
		}
	}, nil
}

// dropKeepingBill 删除节点，账单快照留在历史里。几个人同时删时一台一台来，不会留下两条，也不会撤掉别人刚留下的。
func (s *Server) dropKeepingBill(v *store.Server) error {
	defer editing("billing.history")()
	undo, err := s.keepBillingHistory(v)
	if err != nil {
		return fmt.Errorf("账单历史没有存上：%w", err)
	}
	if err := s.dropServer(v.SID); err != nil {
		undo()
		return err
	}
	return nil
}

func (s *Server) billingReportRoutes(m *http.ServeMux) {
	a := func(p string, h http.HandlerFunc) { m.Handle(p, s.requireAdmin(h)) }
	a("GET /api/admin/billing-report/summary", func(w http.ResponseWriter, r *http.Request) {
		now := time.Now()
		servers, _ := s.store.Servers()
		rates, rts, _ := s.cnyRates(r.Context())
		live := s.hub.Snapshot()
		gnames := s.groupNames()
		mmap := s.merchantMap()
		type magg struct {
			cur, mon, r30, r12 money
			nodes              int
			events             []any
		}
		maggs := map[int64]*magg{}
		usedCur := map[string]bool{}
		nodes := []any{}
		scores := s.nq.Scores(30)
		quality := func(sids []string, group bool) map[string]any {
			t, n := 0.0, 0
			for _, sid := range sids {
				if x, okS := scores[sid]; okS {
					t, n = t+x, n+1
				}
			}
			out := map[string]any{"score": nil, "hasData": n > 0, "status": "no-data", "window": "30d", "scored_nodes": n, "missing_nodes": len(sids) - n}
			if n > 0 {
				out["score"], out["status"] = math.Round(t/float64(n)*10)/10, "ok"
			}
			if group {
				out["aggregation"] = "average"
			}
			return out
		}
		sidsOf := map[int64][]string{}
		q := map[string]int{"spent_nodes": 0, "forecast_nodes": 0, "history_nodes": 0, "missing_expire_time": 0, "missing_start_time": 0, "one_time_nodes": 0}
		for _, v := range servers {
			if v.Status == 0 {
				continue
			}
			bs := s.billingSummary(v)
			sum := mm(bs["summary"])
			b := mm(bs["billing"])
			cur := fmtCur(sum["currency"])
			usedCur[cur] = true
			_, hasPrice := bnum(b, "price")
			hasPrice = hasPrice || sum["total_fee_cents"] != nil
			oneTime := sum["period_type"] == "one_time"
			st, _ := bnum(b, "startTime")
			hasStart := st > 0
			sum["supported"], sum["has_price"], sum["is_one_time"] = true, hasPrice, oneTime
			sum["has_expire_time"], sum["has_start_time"] = v.ExpireTime > 0, hasStart
			sum["missing_expire_time"], sum["missing_start_time"] = hasPrice && v.ExpireTime <= 0 && !oneTime, hasPrice && !hasStart
			sum["include_in_spent"], sum["include_in_forecast"], sum["include_in_history"] = hasPrice, hasPrice && !oneTime, hasPrice && hasStart
			sum["billing_mode"] = firstNonEmpty(fmtStr(b["billingMode"]), "fixed")
			sum["cycle"], sum["period_label"] = firstNonEmpty(fmtStr(b["cycle"]), "monthly"), sum["period_type"]
			if hasPrice {
				q["spent_nodes"]++
				if hasStart {
					q["history_nodes"]++
				}
				if !oneTime {
					q["forecast_nodes"]++
				}
			}
			if oneTime {
				q["one_time_nodes"]++
			}
			if hasPrice && v.ExpireTime <= 0 && !oneTime { // 没填价格的不进账单，不用催着补
				q["missing_expire_time"]++
			}
			if hasPrice && !hasStart {
				q["missing_start_time"]++
			}
			gid := firstOr(v.GroupIDs, "default")
			mid := v.MerchantID()
			var mname any
			if mi, okM := mmap[mid]; okM {
				mname = mi.Name
			}
			var stat any
			l, has := live[v.SID]
			online := has && l.Online(now)
			if has {
				stat = l.Stat
			}
			nodes = append(nodes, map[string]any{"__billingReportSummary": true, "sid": v.SID, "name": v.Name, "stat": stat, "online": online,
				"expire_time": nullInt(v.ExpireTime), "group_id": gid, "groupName": gnames[gid], "regionCode": nilIfEmpty(v.LocationCode),
				"tags": v.Tags, "data": map[string]any{"billing": b}, "merchant_id": nullInt(mid), "merchant_name": mname, "billingSummary": sum,
				"network_quality": quality([]string{v.SID}, false)})
			if mname == nil { // 没关联商家的合成一行
				mid = 0
			}
			sidsOf[mid] = append(sidsOf[mid], v.SID)
			g := maggs[mid]
			if g == nil {
				g = &magg{}
				maggs[mid] = g
			}
			g.nodes++
			if hasPrice {
				rate, okR := rateCNY(b, cur, rates)
				if tf := sum["total_fee_cents"]; tf != nil {
					g.cur.add(cur, fnum(tf, 0)/100, rate, okR)
				}
				price, due := recurringCents(sum)/100, renewals(v, b, now.Unix(), yearAhead(now).Unix())
				if !oneTime {
					g.mon.add(cur, price/cycleLen(b), rate, okR)
				}
				if exp := expireSec(v); !oneTime && exp > 0 && exp < now.Unix() { // 过期没续的欠一期
					due = append([]int64{exp}, due...)
				}
				for i, t := range due {
					g.r12.add(cur, price, rate, okR)
					if t <= now.Unix()+30*86400 {
						g.r30.add(cur, price, rate, okR)
					}
					if i == 0 {
						ev := map[string]any{"sid": v.SID, "name": v.Name, "expire_time": t, "amount": price, "currency": cur, "amount_cny": nil}
						if okR {
							ev["amount_cny"] = math.Round(price*rate*100) / 100
						}
						g.events = append(g.events, ev)
					}
				}
			}
		}
		merchants := []any{}
		addMerchant := func(id int64, key, name, adminURL string) {
			g := maggs[id]
			if g == nil {
				g = &magg{}
			}
			if g.events == nil {
				g.events = []any{}
			}
			merchants = append(merchants, map[string]any{"id": id, "key": key, "name": name, "admin_url": nilIfEmpty(adminURL), "node_count": g.nodes,
				"current_period": g.cur.view(), "monthly": g.mon.view(), "renewal_30d": g.r30.view(), "renewal_12m": g.r12.view(), "events": g.events,
				"aff_clicks":      map[string]any{"total": s.merchantClicks(id), "last_clicked_at": nil},
				"network_quality": quality(sidsOf[id], true)})
		}
		for id, mi := range mmap {
			addMerchant(id, fmtStr(id), mi.Name, mi.AdminURL)
		}
		if len(mmap) > 0 && maggs[0] != nil {
			addMerchant(0, "ungrouped", "未关联商家", "")
		}
		fxOut := map[string]any{}
		for c := range usedCur {
			if c != "CNY" {
				if x, okR := rates[c]; okR {
					fxOut[c] = map[string]any{"rate": x, "source": "er-api", "updatedAt": rts}
				}
			}
		}
		gs, _ := s.store.Groups()
		legacyOK(w, map[string]any{"generated_at": now.Unix(), "groups": gs, "nodes": nodes, "fx_rates": fxOut, "merchants": merchants, "quality": q})
	})
	a("GET /api/admin/billing-report/history", func(w http.ResponseWriter, r *http.Request) {
		h := s.billingHistory()
		if lacking(w, func() bool { return s.store.ReadFailed("billing.history") }) {
			return
		}
		if h == nil {
			h = []histItem{}
		}
		legacyOK(w, map[string]any{"items": h})
	})
	a("DELETE /api/admin/billing-report/history/{sid}", func(w http.ResponseWriter, r *http.Request) {
		defer editing("billing.history")()
		h := s.billingHistory()
		out := []histItem{}
		for _, x := range h {
			if x.SID != r.PathValue("sid") {
				out = append(out, x)
			}
		}
		if len(out) == len(h) {
			goneOrUnread(w, s.store.ReadFailed("billing.history"), "历史账单不存在")
			return
		}
		if saveFailed(w, s.store.SetSetting("billing.history", out)) {
			return
		}
		legacyOK(w, "已删除")
	})
	a("POST /api/admin/billing-report/history/clear-deleted", func(w http.ResponseWriter, r *http.Request) {
		defer editing("billing.history")()
		if saveFailed(w, s.store.SetSetting("billing.history", []histItem{})) {
			return
		}
		legacyOK(w, "已清空")
	})
	a("POST /api/admin/servers/{sid}/renew", func(w http.ResponseWriter, r *http.Request) {
		v, err := s.store.Server(r.PathValue("sid"))
		if rowMissing(w, err, "服务器不存在") {
			return
		}
		var req struct {
			Period string `json:"period"`
		}
		_ = readJSON(r, &req)
		months := map[string]int{"1m": 1, "3m": 3, "6m": 6, "1y": 12}[req.Period]
		if months == 0 {
			fail(w, 400, "INVALID_PERIOD", "续费周期无效")
			return
		}
		old := *v
		if !renewBy(v, months) {
			fail(w, 400, "NOT_RENEWABLE", "一次性付款或没填到期时间的节点不用续费")
			return
		}
		if !s.moveBaseline(&old, v) { // 流量周期跟着账单的，续的不是整期时，周期的起点会变
			fail(w, 503, "DB_READ_FAILED", dbDownText)
			return
		}
		if goneOrFailed(w, s.store.SaveServer(v), "服务器不存在") {
			return
		}
		s.audit(r, "server_renewed", map[string]any{"sid": v.SID, "period": req.Period})
		legacyOK(w, map[string]any{"sid": v.SID, "expire_time": v.ExpireTime, "expire_date": time.Unix(v.ExpireTime, 0).In(cst).Format("2006-01-02")})
	})
}

// renewBy 手动续费：从原到期日往后推，和编辑页、自动续期一致。一次性付款、没填到期时间的不能续。
func renewBy(v *store.Server, months int) bool {
	exp, b := expireSec(v), v.Billing()
	if c := fmtStr(b["cycle"]); exp <= 0 || c == "one_time" || c == "once" {
		return false
	}
	base := time.Unix(exp, 0).In(tzCN)
	day := expireDay(b, base)
	v.ExpireTime = shiftMonths(base, months, day).Unix()
	if b != nil {
		b["renewDay"] = day
		v.SetData("billing", b)
	}
	return true
}

func (s *Server) merchantClicks(id int64) int64 {
	var n int64
	if vs, err := s.store.Servers(); err == nil {
		for _, v := range vs {
			if v.MerchantID() == id {
				n += v.AffClicks()
			}
		}
	}
	return n
}

func fmtStr(v any) string {
	if v == nil {
		return ""
	}
	return strings.TrimSpace(strings.Trim(strings.TrimSpace(fmt.Sprint(v)), `"`))
}

func fmtCur(v any) string {
	c := strings.ToUpper(fmtStr(v))
	if c == "" {
		return "CNY"
	}
	return c
}
