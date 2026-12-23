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
// 摘要是「本期价格 + 流量费 + 手动调整」，流量费的算法在 billing_report.go 的 trafficFee。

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

const customDaysMsg = "账单周期选「自定义」时要填天数"

// noCustomDays 付款周期选了「自定义」却没有天数：算不出下一期，自动续期不会执行。
func noCustomDays(b map[string]any) bool {
	days, _ := bnum(b, "periodDays")
	return b["cycle"] == "custom" && days < 1
}

// billingPeriod 现在所处的账期。填了到期时间就从它往前一期一期推：提前续了几期也不会跳到以后的账期，
// 过期没续的停在最后一期。没填的从账单开始日往后推；都没填就取到本流量周期结束为止的一个付款周期。
func billingPeriod(v *store.Server, b map[string]any, now time.Time) (start, end int64, ptype string) {
	cycle, _ := b["cycle"].(string)
	if cycle == "" {
		cycle = "monthly"
	}
	st, _ := bnum(b, "startTime")
	if cycle == "one_time" || cycle == "once" {
		return int64(st), 0, "one_time"
	}
	days, _ := bnum(b, "periodDays")
	if days < 1 {
		days = 30
	}
	var base time.Time
	var day int
	var gap int64
	exp := expireSec(v)
	switch {
	case exp > 0: // 到期时间是一期的最后一秒，下一秒才是新一期
		base, gap = time.Unix(exp, 0).In(tzCN), 1
		day = expireDay(b, base)
	case st > 0:
		base = time.Unix(int64(st), 0).In(tzCN)
		day = base.Day()
	default:
		_, base = trafficPeriod(now, v.TrafficReset, 0)
		day = v.TrafficReset
	}
	at := func(k int) int64 { // 往后第 k 期的第一秒
		if mo := cycleMonths[cycle]; mo > 0 {
			return shiftMonths(base, k*mo, day).Unix() + gap
		}
		return base.Unix() + int64(k)*int64(days)*86400 + gap
	}
	k := 0
	if exp <= 0 && st > 0 {
		for k = 1; k < 40000 && at(k) <= now.Unix(); k++ {
		}
	} else {
		for k > -40000 && at(k-1) > now.Unix() {
			k--
		}
	}
	return at(k - 1), at(k) - 1, cycle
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

// inPeriod 这笔调整算不算在账期 [ps, pe] 里：看它记的账期的中点，到期日改动几天也不会对不上。
func (a billAdj) inPeriod(ps, pe int64) bool {
	if pe == 0 { // 一次性付款只有一期
		return a.PeriodEnd == 0
	}
	at := (a.PeriodStart + a.PeriodEnd) / 2
	if a.PeriodEnd == 0 { // 没记账期的按添加时间算
		at = a.CreatedAt
	}
	return at >= ps && at <= pe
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
	now := time.Now()
	ps, pe, ptype := billingPeriod(v, b, now)
	sum := map[string]any{"period_start": ps, "period_end": pe, "period_type": ptype, "currency": currency}
	price, okP := bnum(b, "price")
	traffic := mode == "overage" || mode == "paygo" || mode == "tiered" || mode == "package"
	var tfee int64
	if traffic {
		used, over := s.periodUsed(v, ps, pe, now), int64(0)
		if mode == "overage" {
			over = s.overageBytes(v, ps, pe, now)
		}
		var det map[string]any
		tfee, det = trafficFee(mode, b, used, over, unitBase(v))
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
		if !a.inPeriod(ps, pe) {
			continue
		}
		if a.Currency == currency {
			adj += a.SignedCents
			applied = append(applied, a)
		} else {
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
		cur, total := fmtCur(v.Billing()["currency"]), int64(0)
		items, applied, skipped := []billAdj{}, []billAdj{}, []billAdj{}
		for _, x := range adjustments(v) {
			if x.PeriodStart != ps || x.PeriodEnd != pe {
				continue
			}
			items = append(items, x)
			if x.Currency == cur {
				applied, total = append(applied, x), total+x.SignedCents
			} else {
				skipped = append(skipped, x)
			}
		}
		legacyOK(w, map[string]any{"items": items, "applied": applied, "skipped": skipped, "adjustment_cents": total, "currency": cur, "period_start": ps, "period_end": pe})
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
			body.PeriodStart, body.PeriodEnd, _ = billingPeriod(v, v.Billing(), time.Now())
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
		if !okR {
			if err != nil {
				fail(w, 424, "RATE_UNAVAILABLE", "暂时取不到汇率")
			} else {
				fail(w, 404, "RATE_UNAVAILABLE", "没有这个币种的汇率")
			}
			return
		}
		ok(w, map[string]any{"base": base, "rate": rate, "source": "open.er-api.com", "ts": ts})
	})
	m.HandleFunc("GET /api/exchange/cny/table", func(w http.ResponseWriter, r *http.Request) {
		rates, ts, err := s.cnyRates(r.Context())
		if err != nil {
			fail(w, 424, "RATE_UNAVAILABLE", "暂时取不到汇率")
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

type fxTable struct {
	Rates map[string]float64 `json:"rates"`
	TS    int64              `json:"ts"`
}

var fx = struct {
	sync.Mutex
	cur    fxTable
	loaded bool
	tried  time.Time
	busy   chan struct{} // 正在取新汇率时非空，取完关闭
}{}

// cnyRates 返回手上的汇率（重启后用数据库里存的那份）。超过 6 小时就在后台取新的，不让页面等外网；
// 失败时 10 分钟内不重试。一份都还没有时才等它取完，最多 3 秒。
func (s *Server) cnyRates(ctx context.Context) (map[string]float64, int64, error) {
	fx.Lock()
	if !fx.loaded {
		fx.loaded = true
		fx.Unlock()
		var old fxTable
		_, _ = s.store.GetSetting("fx.cny", &old)
		fx.Lock()
		if len(fx.cur.Rates) == 0 {
			fx.cur = old
		}
	}
	if fx.busy == nil && time.Since(time.Unix(fx.cur.TS, 0)) >= 6*time.Hour && time.Since(fx.tried) >= 10*time.Minute {
		fx.tried, fx.busy = time.Now(), make(chan struct{})
		go s.fetchRates(fx.busy)
	}
	cur, busy := fx.cur, fx.busy
	fx.Unlock()
	if len(cur.Rates) == 0 && busy != nil {
		select {
		case <-busy:
		case <-ctx.Done():
		case <-time.After(3 * time.Second):
		}
		fx.Lock()
		cur = fx.cur
		fx.Unlock()
	}
	if len(cur.Rates) == 0 {
		return nil, 0, errString("rate unavailable")
	}
	return cur.Rates, cur.TS, nil
}

// fetchRates 从免费公开接口取汇率并存库；取不到就保留原来的。
func (s *Server) fetchRates(done chan struct{}) {
	var got fxTable
	defer func() {
		fx.Lock()
		if len(got.Rates) > 0 {
			fx.cur = got
		}
		fx.busy = nil
		fx.Unlock()
		close(done)
	}()
	c, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(c, "GET", "https://open.er-api.com/v6/latest/CNY", nil)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return
	}
	defer resp.Body.Close()
	var body struct {
		Result string             `json:"result"`
		Rates  map[string]float64 `json:"rates"`
	}
	if json.NewDecoder(http.MaxBytesReader(nil, resp.Body, 1<<20)).Decode(&body) != nil || body.Result != "success" {
		return
	}
	out := map[string]float64{}
	for k, per := range body.Rates { // 接口给的是 1 CNY = per 外币，换成 1 外币 = ? CNY
		if per > 0 {
			out[k] = math.Round(1/per*1e6) / 1e6
		}
	}
	got = fxTable{Rates: out, TS: time.Now().Unix()}
	_ = s.store.SetSetting("fx.cny", got)
}
