package server

import (
	"context"
	"encoding/json"
	"math"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"nodelux/internal/panel/store"
)

// 账单参考摘要、账单调整、汇率。
// 摘要按"固定价格 × 周期"计算本期费用并叠加手动调整；按流量计费（超额/按量/阶梯/流量包）的明细
// 不在这里算，如实标为不可用，不编数字。

var cycleMonths = map[string]int{"monthly": 1, "quarterly": 3, "semiannual": 6, "yearly": 12, "two_yearly": 24, "three_yearly": 36}

func bnum(b map[string]any, k string) (float64, bool) {
	switch x := b[k].(type) {
	case float64:
		return x, true
	case string:
		f, err := strconv.ParseFloat(strings.TrimSpace(x), 64)
		return f, err == nil
	}
	return 0, false
}

// billingPeriod 以到期时间为本期结束，往前推一个周期。
func billingPeriod(v *store.Server, b map[string]any) (start, end int64, ptype string) {
	cycle, _ := b["cycle"].(string)
	if cycle == "" {
		cycle = "monthly"
	}
	if cycle == "one_time" || cycle == "once" {
		st, _ := bnum(b, "startTime")
		return int64(st), 0, "one_time"
	}
	if v.ExpireTime <= 0 {
		return 0, 0, cycle
	}
	end = v.ExpireTime
	e := time.Unix(end, 0)
	if mo, okM := cycleMonths[cycle]; okM {
		start = addMonths(e, -mo).Unix() + 1
	} else {
		days, _ := bnum(b, "periodDays")
		if days <= 0 {
			days = 30
		}
		start = end - int64(days)*86400 + 1
	}
	return start, end, cycle
}

type billAdj struct {
	ID          string `json:"id"`
	Type        string `json:"type"` // credit 减免 / debit 加收
	AmountCents int64  `json:"amount_cents"`
	SignedCents int64  `json:"signed_cents"`
	Currency    string `json:"currency"`
	Reason      string `json:"reason,omitempty"`
	PeriodStart int64  `json:"period_start"`
	PeriodEnd   int64  `json:"period_end"`
	CreatedAt   int64  `json:"created_at"`
}

func adjustments(v *store.Server) []billAdj {
	var out []billAdj
	if raw, okR := v.Data2Raw("billing_adjustments"); okR {
		_ = json.Unmarshal(raw, &out)
	}
	return out
}

func (s *Server) billingSummary(v *store.Server) map[string]any {
	b := v.Billing()
	if b == nil {
		b = map[string]any{}
	}
	currency, _ := b["currency"].(string)
	if currency == "" {
		currency = "CNY"
	}
	mode, _ := b["billingMode"].(string)
	ps, pe, ptype := billingPeriod(v, b)
	sum := map[string]any{"period_start": ps, "period_end": pe, "period_type": ptype, "currency": currency}
	if ps == 0 && pe == 0 && ptype != "one_time" { // 长期有效：按当前流量周期出参考账期
		st, en := trafficPeriod(time.Now(), v.TrafficReset, 0)
		ps, pe = st.Unix(), en.Unix()-1
		sum["period_start"], sum["period_end"] = ps, pe
	}
	price, okP := bnum(b, "price")
	traffic := mode == "overage" || mode == "paygo" || mode == "tiered" || mode == "package"
	var tfee int64
	if traffic {
		used := s.periodUsed(v, ps)
		var det map[string]any
		tfee, det = trafficFee(mode, b, used, v.TrafficLimit)
		sum["used_bytes"], sum["traffic_details"] = used, det
		if !okP {
			price, okP = 0, true
		}
	}
	if !okP { // 没填价格：账期可用，金额为空（页面会提示"还没有可计算的价格"）
		sum["available"] = true
		sum["base_fee_cents"], sum["traffic_fee_cents"], sum["total_fee_cents"], sum["adjustment_cents"] = nil, nil, nil, 0
		return map[string]any{"billing": b, "summary": sum}
	}
	base := int64(math.Round(price * 100))
	var adj int64
	applied, skipped := []billAdj{}, []billAdj{}
	for _, a := range adjustments(v) {
		if a.Currency == currency && a.PeriodStart == ps && a.PeriodEnd == pe {
			adj += a.SignedCents
			applied = append(applied, a)
		} else if a.PeriodStart == ps && a.PeriodEnd == pe {
			skipped = append(skipped, a)
		}
	}
	sum["available"] = true
	sum["base_fee_cents"], sum["traffic_fee_cents"], sum["adjustment_cents"] = base, tfee, adj
	sum["total_fee_cents"] = max(base+tfee+adj, 0)
	sum["billing_mode"] = firstNonEmpty(mode, "fixed")
	sum["details"] = map[string]any{"adjustments": map[string]any{"applied": applied, "skipped": skipped}}
	return map[string]any{"billing": b, "summary": sum}
}

func (s *Server) billingRoutes(m *http.ServeMux) {
	a := func(pattern string, h http.HandlerFunc) { m.Handle(pattern, s.requireAdmin(h)) }
	a("GET /api/admin/servers/{sid}/billing-summary", func(w http.ResponseWriter, r *http.Request) {
		v, err := s.store.Server(r.PathValue("sid"))
		if err != nil {
			fail(w, 404, "NOT_FOUND", "服务器不存在")
			return
		}
		legacyOK(w, s.billingSummary(v))
	})
	a("GET /api/admin/servers/{sid}/billing-adjustments", func(w http.ResponseWriter, r *http.Request) {
		v, err := s.store.Server(r.PathValue("sid"))
		if err != nil {
			fail(w, 404, "NOT_FOUND", "服务器不存在")
			return
		}
		ps, _ := strconv.ParseInt(r.URL.Query().Get("period_start"), 10, 64)
		pe, _ := strconv.ParseInt(r.URL.Query().Get("period_end"), 10, 64)
		items := []billAdj{}
		for _, x := range adjustments(v) {
			if x.PeriodStart == ps && x.PeriodEnd == pe {
				items = append(items, x)
			}
		}
		legacyOK(w, map[string]any{"items": items, "period_start": ps, "period_end": pe})
	})
	a("POST /api/admin/servers/{sid}/billing-adjustments", func(w http.ResponseWriter, r *http.Request) {
		v, err := s.store.Server(r.PathValue("sid"))
		if err != nil {
			fail(w, 404, "NOT_FOUND", "服务器不存在")
			return
		}
		var body struct {
			Type        string  `json:"type"`
			Amount      float64 `json:"amount"`
			Currency    string  `json:"currency"`
			Reason      string  `json:"reason"`
			PeriodStart int64   `json:"period_start"`
			PeriodEnd   int64   `json:"period_end"`
		}
		if readJSON(r, &body) != nil || (body.Type != "credit" && body.Type != "debit") || body.Amount <= 0 || body.Amount > 1e8 {
			fail(w, 400, "BAD_REQUEST", "调整类型或金额不正确")
			return
		}
		if body.PeriodStart == 0 && body.PeriodEnd == 0 { // 未指定账期时记到本期
			body.PeriodStart, body.PeriodEnd, _ = billingPeriod(v, v.Billing())
		}
		if body.PeriodEnd != 0 && body.PeriodEnd < body.PeriodStart {
			fail(w, 400, "BAD_REQUEST", "账期结束时间必须晚于开始时间")
			return
		}
		cents := int64(math.Round(body.Amount * 100))
		signed := cents
		if body.Type == "credit" {
			signed = -cents
		}
		cur := strings.ToUpper(strings.TrimSpace(body.Currency))
		if cur == "" {
			cur = "CNY"
		}
		reason := strings.TrimSpace(body.Reason)
		if len([]rune(reason)) > 200 {
			reason = string([]rune(reason)[:200])
		}
		adj := billAdj{ID: randHex(6), Type: body.Type, AmountCents: cents, SignedCents: signed, Currency: cur, Reason: reason,
			PeriodStart: body.PeriodStart, PeriodEnd: body.PeriodEnd, CreatedAt: time.Now().Unix()}
		list := append(adjustments(v), adj)
		if len(list) > 500 {
			list = list[len(list)-500:]
		}
		v.SetData("billing_adjustments", list)
		if err := s.store.SaveServer(v); err != nil {
			fail(w, 500, "INTERNAL", "保存失败")
			return
		}
		legacyOK(w, map[string]any{"id": adj.ID, "period_start": adj.PeriodStart, "period_end": adj.PeriodEnd})
	})

	// 汇率：1 单位外币 = rate 人民币
	m.HandleFunc("GET /api/exchange/cny", func(w http.ResponseWriter, r *http.Request) {
		base := strings.ToUpper(strings.TrimSpace(r.URL.Query().Get("base")))
		rates, ts, err := s.cnyRates(r.Context())
		rate, okR := rates[base]
		if base == "CNY" {
			rate, okR = 1, true
		}
		if err != nil || !okR {
			fail(w, 404, "RATE_UNAVAILABLE", "暂无可用汇率")
			return
		}
		ok(w, map[string]any{"base": base, "rate": rate, "source": "open.er-api.com", "ts": ts})
	})
	m.HandleFunc("GET /api/exchange/cny/table", func(w http.ResponseWriter, r *http.Request) {
		rates, ts, err := s.cnyRates(r.Context())
		if err != nil {
			fail(w, 503, "RATE_UNAVAILABLE", "暂无可用汇率")
			return
		}
		out := map[string]float64{}
		for _, b := range strings.Split(r.URL.Query().Get("bases"), ",") {
			b = strings.ToUpper(strings.TrimSpace(b))
			if b == "CNY" {
				out[b] = 1
			} else if x, okR := rates[b]; okR {
				out[b] = x
			}
			if len(out) >= 50 {
				break
			}
		}
		writeJSON(w, 200, map[string]any{"success": true, "rates": out, "ts": ts, "data": map[string]any{"rates": out, "ts": ts}})
	})
}

var fx = struct {
	sync.Mutex
	rates map[string]float64
	ts    int64
	tried time.Time
}{}

// cnyRates 从免费公开接口取汇率，缓存 6 小时；失败时 10 分钟内不重试，沿用旧值。
func (s *Server) cnyRates(ctx context.Context) (map[string]float64, int64, error) {
	fx.Lock()
	defer fx.Unlock()
	if fx.rates != nil && time.Since(time.Unix(fx.ts, 0)) < 6*time.Hour {
		return fx.rates, fx.ts, nil
	}
	if time.Since(fx.tried) < 10*time.Minute {
		if fx.rates != nil {
			return fx.rates, fx.ts, nil
		}
		return nil, 0, errString("rate unavailable")
	}
	fx.tried = time.Now()
	c, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(c, "GET", "https://open.er-api.com/v6/latest/CNY", nil)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		if fx.rates != nil {
			return fx.rates, fx.ts, nil
		}
		return nil, 0, err
	}
	defer resp.Body.Close()
	var body struct {
		Result string             `json:"result"`
		Rates  map[string]float64 `json:"rates"`
	}
	if json.NewDecoder(http.MaxBytesReader(nil, resp.Body, 1<<20)).Decode(&body) != nil || body.Result != "success" {
		if fx.rates != nil {
			return fx.rates, fx.ts, nil
		}
		return nil, 0, errString("rate unavailable")
	}
	out := map[string]float64{}
	for k, per := range body.Rates { // 接口给的是 1 CNY = per 外币，换成 1 外币 = ? CNY
		if per > 0 {
			out[k] = math.Round(1/per*1e6) / 1e6
		}
	}
	fx.rates, fx.ts = out, time.Now().Unix()
	_ = ctx
	return fx.rates, fx.ts, nil
}
