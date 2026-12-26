package server

// 后台仪表盘：疑似闲置节点、硬盘容量预测。
//   闲置：近 30 天有效数据至少 21 天，平均 CPU ≤ 10%，日均流量 ≤ 10 GiB（内存只展示，不参与判定）；可忽略 / 恢复。
//   硬盘：每个挂载点看最近 7 天的小时数据，至少 6 个点、跨度 48 小时才预测；按线性增长估算写满天数。

import (
	"math"
	"net/http"
	"slices"
	"strconv"
	"time"

	"nodelux/internal/panel/metrics"
)

const settingIdleIgnores = "dashboard.idle_ignores"

const (
	idleMinDays    = 21
	idleMaxCPU     = 10.0
	idleMaxTraffic = 10 << 30 // 每天
)

func (s *Server) idleIgnores() []string {
	var v []string
	_, _ = s.store.GetSetting(settingIdleIgnores, &v)
	return v
}

func pageArgs(r *http.Request) (page, size int) {
	page, _ = strconv.Atoi(r.URL.Query().Get("page"))
	size, _ = strconv.Atoi(r.URL.Query().Get("pageSize"))
	if page < 1 {
		page = 1
	}
	if size < 1 || size > 100 {
		size = 20
	}
	return
}

func (s *Server) dashboardRoutes(a func(string, http.HandlerFunc)) {
	a("GET /api/admin/v1/dashboard/idle", func(w http.ResponseWriter, r *http.Request) {
		lack := unread()
		servers, _ := s.store.Servers()
		ign := s.idleIgnores()
		now := time.Now()
		since := now.AddDate(0, 0, -30).UnixMilli()
		rates, _, _ := s.cnyRates(r.Context())
		items, ignored := []map[string]any{}, []map[string]any{}
		insufficient := 0
		for _, v := range servers {
			if v.Status == 0 {
				continue
			}
			if slices.Contains(ign, v.SID) {
				ignored = append(ignored, map[string]any{"sid": v.SID, "name": v.Name})
				continue
			}
			days, hours, cpu, mem, traffic := s.metrics.LoadSummary(v.SID, since)
			if days < idleMinDays {
				insufficient++
				continue
			}
			perDay := traffic * 24 / int64(max(hours, 1)) // 按有数据的小时折算成每天
			if cpu > idleMaxCPU || perDay > idleMaxTraffic {
				continue
			}
			it := map[string]any{"sid": v.SID, "name": v.Name, "avgCpu30d": r1(cpu), "avgMem30d": r1(mem), "avgTrafficBytesPerDay": perDay,
				"unitBase": int(unitBase(v)), "coverageDays": min(days, 30), "expireTime": nullInt(v.ExpireTime)}
			// 月费（参考）：每期费用 ÷ 周期月数
			bs := s.billingSummary(v)
			sum, b := mm(bs["summary"]), mm(bs["billing"])
			cur := fmtCur(sum["currency"])
			it["currency"] = cur
			if sum["total_fee_cents"] != nil && sum["period_type"] != "one_time" {
				cm := float64(cycleMonths[firstNonEmpty(fmtStr(b["cycle"]), "monthly")])
				if cm == 0 { // 自定义天数
					pd, _ := bnum(b, "periodDays")
					if pd <= 0 {
						pd = 30
					}
					cm = pd / 30
				}
				monthly := recurringCents(sum) / cm
				it["monthlyCostCents"] = int64(math.Round(monthly))
				if rate, okR := rateCNY(b, cur, rates); okR {
					it["monthlyCostCnyCents"] = int64(math.Round(monthly * rate))
				}
			}
			if v.ExpireTime > 0 && v.ExpireTime-now.Unix() <= 30*86400 && v.ExpireTime > now.Unix() {
				it["renewalAdvice"] = map[string]any{"label": "即将到期，可考虑不续费"}
			}
			items = append(items, it)
		}
		if lacking(w, lack) { // 不能说成没有闲置的节点
			return
		}
		slices.SortFunc(items, func(x, y map[string]any) int {
			return int(x["avgCpu30d"].(float64)*10) - int(y["avgCpu30d"].(float64)*10)
		})
		page, size := pageArgs(r)
		from := min((page-1)*size, len(items))
		to := min(from+size, len(items))
		state := "ready"
		if len(items) == 0 {
			state = "empty"
		}
		ok(w, map[string]any{"contractVersion": 4, "items": items[from:to], "total": len(items), "page": page, "pageSize": size,
			"hasMore": to < len(items), "ignoredCount": len(ignored), "ignored": ignored, "insufficientCount": insufficient,
			"idleCostBuckets": []any{}, "state": state,
			"criteria": map[string]any{"minCoverageDays": idleMinDays, "maxAvgCpu": idleMaxCPU, "maxTrafficBytesPerDay": idleMaxTraffic}})
	})
	a("POST /api/admin/v1/dashboard/idle-ignores", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			SID string `json:"sid"`
		}
		_ = readJSON(r, &b)
		v, err := s.store.Server(b.SID)
		if rowMissing(w, err, "服务器不存在") {
			return
		}
		defer editing(settingIdleIgnores)()
		ign := s.idleIgnores()
		if !slices.Contains(ign, v.SID) {
			ign = append(ign, v.SID)
			if err := s.store.SetSetting(settingIdleIgnores, ign); err != nil {
				fail(w, 500, "INTERNAL", "保存失败", err)
				return
			}
		}
		okMsg(w, "已忽略", map[string]any{"sid": v.SID})
	})
	a("DELETE /api/admin/v1/dashboard/idle-ignores/{sid}", func(w http.ResponseWriter, r *http.Request) {
		sid := r.PathValue("sid")
		defer editing(settingIdleIgnores)()
		ign := slices.DeleteFunc(s.idleIgnores(), func(x string) bool { return x == sid })
		if err := s.store.SetSetting(settingIdleIgnores, ign); err != nil {
			fail(w, 500, "INTERNAL", "保存失败", err)
			return
		}
		okMsg(w, "已恢复", map[string]any{"sid": sid})
	})

	a("GET /api/admin/v1/dashboard/disk-forecast", func(w http.ResponseWriter, r *http.Request) {
		lack := unread()
		servers, _ := s.store.Servers()
		now := time.Now().UnixMilli()
		items := []map[string]any{}
		for _, v := range servers {
			if v.Status == 0 {
				continue
			}
			hist, order := s.metrics.DiskHistory(v.SID, now-7*86400000)
			for _, mnt := range order {
				items = append(items, diskForecast(v.SID, v.Name, mnt, hist[mnt], now))
			}
		}
		if lacking(w, lack) { // 不能说成没有硬盘数据
			return
		}
		rank := map[string]int{"forecast": 0, "stale": 1, "healthy": 2, "accumulating": 3}
		slices.SortStableFunc(items, func(x, y map[string]any) int {
			if d := rank[x["state"].(string)] - rank[y["state"].(string)]; d != 0 {
				return d
			}
			dx, _ := x["daysToFull"].(float64)
			dy, _ := y["daysToFull"].(float64)
			return int(dx - dy)
		})
		page, size := pageArgs(r)
		from := min((page-1)*size, len(items))
		to := min(from+size, len(items))
		state := "ready"
		if len(items) == 0 {
			state = "empty"
		}
		ok(w, map[string]any{"items": items[from:to], "total": len(items), "page": page, "pageSize": size, "hasMore": to < len(items), "state": state})
	})
}

// diskForecast 用最小二乘拟合已用空间随时间的增长，估算写满时间。
func diskForecast(sid, name, mount string, pts []metrics.DiskPoint, now int64) map[string]any {
	it := map[string]any{"sid": sid, "name": name, "mount": mount, "state": "accumulating"}
	const hour = 3600 * 1000
	ready := func(span int64) { // 点数和时长两样都够了才开始预测，都告诉页面，不然点数满了还显示积累中，看不出在等什么
		it["readyAfter"] = map[string]any{"currentPoints": len(pts), "requiredPoints": 6, "currentHours": int(span / hour), "requiredHours": 48}
	}
	if len(pts) == 0 {
		ready(0)
		return it
	}
	last := pts[len(pts)-1]
	it["usedBytes"], it["totalBytes"], it["updatedAt"] = last.Used, last.Total, last.T/1000
	if last.Total > 0 {
		it["usedPct"] = r1(last.Pct())
	}
	span := last.T - pts[0].T
	switch {
	case now-last.T > 48*hour:
		it["state"] = "stale"
		return it
	case len(pts) < 6 || span < 48*hour:
		ready(span)
		return it
	}
	var sx, sy, sxx, sxy float64
	t0 := float64(pts[0].T)
	for _, p := range pts {
		x := (float64(p.T) - t0) / 86400000 // 天
		y := float64(p.Used)
		sx, sy, sxx, sxy = sx+x, sy+y, sxx+x*x, sxy+x*y
	}
	n := float64(len(pts))
	den := n*sxx - sx*sx
	slope := 0.0 // 字节 / 天
	if den != 0 {
		slope = (n*sxy - sx*sy) / den
	}
	free := float64(last.Avail)
	if free <= 0 && last.Used < last.Total/10*9 { // 没记到可用空间
		free = float64(last.Total - last.Used)
	}
	if slope <= 0 || last.Total <= 0 || free/slope > 3650 { // 不增长或 10 年都写不满：视为平稳
		it["state"] = "healthy"
		return it
	}
	days := free / slope
	it["state"], it["daysToFull"] = "forecast", r1(days)
	it["fullAt"] = last.T/1000 + int64(days*86400)
	it["growthBytesPerDay"] = int64(slope)
	return it
}
