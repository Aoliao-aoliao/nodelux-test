package server

import (
	"fmt"
	"math"
	"net/http"
	"sort"
	"strings"
	"time"

	"nodelux/internal/panel/store"
)

const gib = float64(1 << 30)

// trafficFee 按流量计费的部分（分）。used 为本账期按方向统计的用量。
func trafficFee(mode string, b map[string]any, used, limit int64) (int64, map[string]any) {
	cents := func(m map[string]any, k string) float64 { return fnum(m[k], 0) }
	det := map[string]any{"used_bytes": used}
	switch mode {
	case "overage":
		over := max(0, used-limit)
		if limit <= 0 {
			over = 0
		}
		p := cents(mm(b["overage"]), "pricePerGiBCents")
		det["over_bytes"], det["price_per_gib_cents"] = over, p
		return int64(math.Round(float64(over) / gib * p)), det
	case "paygo":
		p := cents(mm(b["paygo"]), "pricePerGiBCents")
		det["price_per_gib_cents"] = p
		return int64(math.Round(float64(used) / gib * p)), det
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
				f := float64(top-prev) / gib * p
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
				idx = len(list) - 1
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

// periodUsed 账期内按方向统计的流量。计费按原始流量，手动校准只影响页面显示和提醒。
func (s *Server) periodUsed(v *store.Server, ps int64) int64 {
	if ps <= 0 {
		return s.trafficRaw(v, time.Now())
	}
	return int64(dirUsed(v, s.metrics.Usage(v.SID, time.Unix(ps, 0))))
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

// renewals 未来 days 天内的续费日期（按周期往后推）。
func renewals(v *store.Server, b map[string]any, now int64, days int) []int64 {
	exp := expireSec(v)
	cycle, _ := b["cycle"].(string)
	if exp <= 0 || cycle == "one_time" || cycle == "once" {
		return nil
	}
	end := now + int64(days)*86400
	var out []int64
	if exp >= now {
		if exp > end {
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
		if !ok || next > end {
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

// keepBillingHistory 删除节点前保存它的账单快照。
func (s *Server) keepBillingHistory(v *store.Server) {
	b := v.Billing()
	if b == nil {
		return
	}
	if _, okP := bnum(b, "price"); !okP && (b["billingMode"] == nil || b["billingMode"] == "fixed") {
		return
	}
	mname := ""
	if mid := v.MerchantID(); mid > 0 {
		if m, okM := s.merchantMap()[mid]; okM {
			mname = m.Name
		}
	}
	h := s.billingHistory()
	h = append(h, histItem{SID: v.SID, Name: v.Name, IsDeleted: true, DeletedAt: time.Now().Unix(), ExpireTime: v.ExpireTime, MerchantName: mname,
		Billing: b, BillingSummary: mm(s.billingSummary(v)["summary"]), Data: map[string]any{"billing": b}})
	if len(h) > 500 {
		h = h[len(h)-500:]
	}
	_ = s.store.SetSetting("billing.history", h)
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
			cur, r30, r360 money
			nodes          int
			events         []any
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
			_, hasStart := bnum(b, "startTime")
			sum["supported"], sum["has_price"], sum["is_one_time"] = true, hasPrice, oneTime
			sum["has_expire_time"], sum["has_start_time"] = v.ExpireTime > 0, hasStart
			sum["missing_expire_time"], sum["missing_start_time"] = v.ExpireTime <= 0 && !oneTime, !hasStart
			sum["include_in_spent"], sum["include_in_forecast"], sum["include_in_history"] = hasPrice, hasPrice && !oneTime, hasPrice
			sum["billing_mode"] = firstNonEmpty(fmtStr(b["billingMode"]), "fixed")
			sum["cycle"], sum["period_label"] = firstNonEmpty(fmtStr(b["cycle"]), "monthly"), sum["period_type"]
			if hasPrice {
				q["spent_nodes"]++
				q["history_nodes"]++
				if !oneTime {
					q["forecast_nodes"]++
				}
			}
			if oneTime {
				q["one_time_nodes"]++
			}
			if v.ExpireTime <= 0 && !oneTime {
				q["missing_expire_time"]++
			}
			if !hasStart {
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
			sidsOf[mid] = append(sidsOf[mid], v.SID)
			if mid > 0 && hasPrice {
				g := maggs[mid]
				if g == nil {
					g = &magg{}
					maggs[mid] = g
				}
				g.nodes++
				rate, okR := rateCNY(b, cur, rates)
				if tf := sum["total_fee_cents"]; tf != nil {
					g.cur.add(cur, fnum(tf, 0)/100, rate, okR)
				}
				price, _ := bnum(b, "price")
				for i, t := range renewals(v, b, now.Unix(), 360) {
					g.r360.add(cur, price, rate, okR)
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
			} else if mid > 0 {
				if maggs[mid] == nil {
					maggs[mid] = &magg{}
				}
				maggs[mid].nodes++
			}
		}
		merchants := []any{}
		for id, mi := range mmap {
			g := maggs[id]
			if g == nil {
				g = &magg{}
			}
			if g.events == nil {
				g.events = []any{}
			}
			merchants = append(merchants, map[string]any{"id": id, "key": fmtStr(id), "name": mi.Name, "admin_url": nilIfEmpty(mi.AdminURL), "node_count": g.nodes,
				"current_period": g.cur.view(), "renewal_30d": g.r30.view(), "renewal_360d": g.r360.view(), "events": g.events,
				"aff_clicks": map[string]any{"total": s.merchantClicks(id), "last_clicked_at": nil},
				"network_quality": quality(sidsOf[id], true)})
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
		if h == nil {
			h = []histItem{}
		}
		legacyOK(w, map[string]any{"items": h})
	})
	a("DELETE /api/admin/billing-report/history/{sid}", func(w http.ResponseWriter, r *http.Request) {
		h := s.billingHistory()
		out := []histItem{}
		for _, x := range h {
			if x.SID != r.PathValue("sid") {
				out = append(out, x)
			}
		}
		if len(out) == len(h) {
			fail(w, 404, "NOT_FOUND", "历史账单不存在")
			return
		}
		_ = s.store.SetSetting("billing.history", out)
		legacyOK(w, "已删除")
	})
	a("POST /api/admin/billing-report/history/clear-deleted", func(w http.ResponseWriter, r *http.Request) {
		_ = s.store.SetSetting("billing.history", []histItem{})
		legacyOK(w, "已清空")
	})
	a("POST /api/admin/servers/{sid}/renew", func(w http.ResponseWriter, r *http.Request) {
		v, err := s.store.Server(r.PathValue("sid"))
		if err != nil {
			fail(w, 404, "NOT_FOUND", "服务器不存在")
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
		base := v.ExpireTime
		if base < time.Now().Unix() {
			base = time.Now().Unix()
		}
		v.ExpireTime = addMonths(time.Unix(base, 0), months).Unix()
		if err := s.store.SaveServer(v); err != nil {
			fail(w, 500, "INTERNAL", "保存失败")
			return
		}
		s.audit(r, "server_renewed", map[string]any{"sid": v.SID, "period": req.Period})
		legacyOK(w, map[string]any{"sid": v.SID, "expire_time": v.ExpireTime, "expire_date": time.Unix(v.ExpireTime, 0).In(cst).Format("2006-01-02")})
	})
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
