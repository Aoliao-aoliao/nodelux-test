package main

import (
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"sort"
	"strings"
	"time"
)

// ep 一个要量的接口。{sid} {sids} {ids100} {tid} {end} 会换成真实的值；g 访客、a 管理员。
type ep struct{ who, name, method, path, body string }

var eps = []ep{
	{"g", "首页网页", "GET", "/", ""},
	{"g", "首页全部节点", "GET", "/api/allnode_status?view=home", ""},
	{"g", "首页分组", "GET", "/api/groups", ""},
	{"g", "首页账单", "GET", "/api/servers/billing", ""},
	{"g", "首页网络小结(100台)", "POST", "/api/monitor/batch-network-summary", `{"serverIds":[{ids100}],"isp":true}`},
	{"g", "首页网络小结+走势(100台)", "POST", "/api/monitor/batch-network-summary", `{"serverIds":[{ids100}],"isp":true,"ispTrend":true}`},
	{"g", "首页流量(100台)", "POST", "/api/stats/batch-traffic", `{"serverIds":[{ids100}]}`},
	{"g", "健康检查", "GET", "/health", ""},
	{"g", "大屏网页", "GET", "/theme/orbit", ""},
	{"g", "网络质量 1h", "GET", "/api/network-quality/nodes-overview?view=board&timeRange=1h", ""},
	{"g", "网络质量 6h", "GET", "/api/network-quality/nodes-overview?view=board&timeRange=6h", ""},
	{"g", "网络质量 24h", "GET", "/api/network-quality/nodes-overview?view=board&timeRange=24h", ""},
	{"g", "网络质量 7d", "GET", "/api/network-quality/nodes-overview?view=board&timeRange=7d", ""},
	{"g", "网络质量 30d", "GET", "/api/network-quality/nodes-overview?view=board&timeRange=30d", ""},
	{"g", "网络质量格子 24h", "GET", "/api/network-quality/nodes-overview?view=slots&timeRange=24h&end={end}", ""},
	{"g", "网络质量卡片曲线 24h(12台)", "GET", "/api/network-quality/nodes-overview?view=series&timeRange=24h&end={end}&sids={sids}", ""},
	{"g", "网络质量单台曲线 24h", "GET", "/api/network-quality/nodes-overview?view=series&timeRange=24h&end={end}&sid={sid}", ""},
	{"g", "网络质量单台曲线 7d", "GET", "/api/network-quality/nodes-overview?view=series&timeRange=7d&end={end}&sid={sid}", ""},
	{"g", "网络质量单台曲线 30d", "GET", "/api/network-quality/nodes-overview?view=series&timeRange=30d&end={end}&sid={sid}", ""},
	{"g", "网络质量单线路", "GET", "/api/network-quality/target/{tid}?sid={sid}", ""},
	{"g", "网络质量旧接口", "GET", "/api/network-quality/nodes-overview", ""},
	{"g", "详情网页", "GET", "/stats/{sid}/", ""},
	{"g", "详情最新数据", "GET", "/stats/{sid}/latest", ""},
	{"g", "详情数据", "GET", "/api/stats/{sid}/detail", ""},
	{"g", "详情图表 1h", "GET", "/api/stats/{sid}/bandwidth/history?range=1h&fields=cpu,mem,ibw,obw", ""},
	{"g", "详情图表 24h", "GET", "/api/stats/{sid}/bandwidth/history?range=24h&fields=cpu,mem,ibw,obw", ""},
	{"g", "详情图表 30d", "GET", "/api/stats/{sid}/bandwidth/history?range=30d&fields=cpu,mem,ibw,obw,cpu_max", ""},
	{"g", "详情事件 30d", "GET", "/api/stats/{sid}/chart-events?range=30d", ""},
	{"g", "详情流量", "GET", "/stats/{sid}/traffic", ""},
	{"g", "详情硬盘", "GET", "/stats/{sid}/disk-history", ""},
	{"g", "详情网络 24h", "GET", "/api/monitor/data?node_id={sid}&time_range=24h", ""},
	{"g", "详情网络 7d", "GET", "/api/monitor/data?node_id={sid}&time_range=7d", ""},
	{"g", "详情网络 30d", "GET", "/api/monitor/data?node_id={sid}&time_range=30d", ""},
	{"g", "服务状态", "GET", "/api/service-status", ""},

	{"a", "后台服务器列表页", "GET", "/admin/servers", ""},
	{"a", "后台全部节点(minimal)", "GET", "/api/allnode_status?view=minimal", ""},
	{"a", "后台服务器总览", "GET", "/api/admin/v1/servers/overview", ""},
	{"a", "后台单台设置", "GET", "/api/admin/v1/servers/{sid}/detail", ""},
	{"a", "后台节点数量", "GET", "/api/admin/nodes/stats", ""},
	{"a", "仪表盘网页", "GET", "/admin/dashboard", ""},
	{"a", "仪表盘费用", "GET", "/api/admin/v1/dashboard/cost", ""},
	{"a", "仪表盘硬盘预测", "GET", "/api/admin/v1/dashboard/disk-forecast", ""},
	{"a", "仪表盘闲置", "GET", "/api/admin/v1/dashboard/idle", ""},
	{"a", "仪表盘时间轴", "GET", "/api/admin/v1/dashboard/timeline", ""},
	{"a", "仪表盘趋势 负载 30d", "GET", "/api/admin/v1/dashboard/trends?metric=load&range=30d", ""},
	{"a", "仪表盘趋势 在线率 90d", "GET", "/api/admin/v1/dashboard/trends?metric=uptime&range=90d", ""},
	{"a", "仪表盘趋势 流量 90d", "GET", "/api/admin/v1/dashboard/trends?metric=traffic_usage&range=90d", ""},
	{"a", "仪表盘版本", "GET", "/api/admin/v1/dashboard/versions", ""},
	{"a", "监控目标列表", "GET", "/api/admin/monitor/targets", ""},
	{"a", "监控三网线路", "GET", "/api/admin/monitor/isp-display-targets", ""},
	{"a", "监控健康总览", "GET", "/api/admin/v1/monitor/health/overview", ""},
	{"a", "管理员网络质量 24h", "GET", "/api/network-quality/nodes-overview?view=board&timeRange=24h", ""},
	{"a", "管理员网络质量 7d", "GET", "/api/network-quality/nodes-overview?view=board&timeRange=7d", ""},
	{"a", "管理员网络质量 30d", "GET", "/api/network-quality/nodes-overview?view=board&timeRange=30d", ""},
	{"a", "路由监控节点", "GET", "/api/admin/v1/mtr/nodes", ""},
	{"a", "费用报表", "GET", "/api/admin/billing-report/summary", ""},
	{"a", "费用历史", "GET", "/api/admin/billing-report/history", ""},
	{"a", "审计日志", "GET", "/api/admin/audit/logs", ""},
	{"a", "通知记录", "GET", "/api/admin/v1/notifications/incidents?range=30d", ""},
	{"a", "通知投递", "GET", "/api/admin/v1/notifications/deliveries", ""},
	{"a", "通知统计", "GET", "/api/admin/v1/notifications/stats", ""},
	{"a", "存储状态", "GET", "/api/storage/status", ""},
	{"a", "日志分析", "GET", "/api/analytics/snapshot", ""},
	{"a", "安全概况", "GET", "/api/admin/security/stats", ""},
	{"a", "流媒体节点", "GET", "/api/admin/streaming-unlock/nodes", ""},
	{"a", "已发现节点", "GET", "/admin/autodiscovery/discovered", ""},
	{"a", "备份列表", "GET", "/api/admin/database-backups", ""},
	{"a", "设置总览", "GET", "/api/admin/settings/overview", ""},
}

type res struct {
	Who   string  `json:"who"`
	Name  string  `json:"name"`
	Path  string  `json:"path"`
	N     int     `json:"n"`
	Bad   int     `json:"bad"`
	Code  int     `json:"code"`
	P50   float64 `json:"p50"`
	P95   float64 `json:"p95"`
	Max   float64 `json:"max"`
	KB    float64 `json:"kb"`
	First float64 `json:"first"`
	d     []time.Duration
	hint  string
}

// bench 轮流请求每个接口，几轮之后算 p50 / p95。访客的部分接口有 20 秒缓存，所以轮与轮之间拉开。
func bench(args []string) {
	fs := flag.NewFlagSet("bench", flag.ExitOnError)
	panel := fs.String("panel", "http://127.0.0.1:18200", "面板地址")
	file := fs.String("nodes", "nodes.json", "节点清单")
	cookie := fs.String("cookie", "", "管理员 Cookie（name=value）")
	csrf := fs.String("csrf", "", "CSRF")
	rounds := fs.Int("rounds", 10, "几轮")
	gap := fs.Duration("gap", 0, "每次请求之间停多久")
	only := fs.String("only", "", "只量名字或地址里带这段文字的（逗号分开）")
	limit := fs.Duration("limit", 8*time.Minute, "最多跑多久")
	timeout := fs.Duration("timeout", 120*time.Second, "单个请求最多等多久")
	out := fs.String("out", "", "结果写到文件（JSON）")
	warn := fs.Float64("warn", 1000, "p95 超过这么多毫秒就标出来")
	_ = fs.Parse(args)
	list := readNodes(*file)
	cl := &http.Client{Timeout: *timeout, Transport: &http.Transport{MaxIdleConnsPerHost: 8, DisableCompression: true}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	do := func(e ep, path, body string) (time.Duration, int, int, string) {
		req, err := http.NewRequest(e.method, *panel+path, strings.NewReader(body))
		must(err)
		req.Header.Set("Accept-Encoding", "gzip")
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		if e.who == "a" {
			req.Header.Set("Cookie", *cookie)
			req.Header.Set("X-CSRF-Token", *csrf)
		}
		st := time.Now()
		resp, err := cl.Do(req)
		if err != nil {
			return time.Since(st), 0, 0, err.Error()
		}
		defer resp.Body.Close()
		var b bytes.Buffer
		n, err := io.Copy(&b, resp.Body)
		d := time.Since(st)
		if err != nil {
			return d, 0, int(n), err.Error()
		}
		return d, resp.StatusCode, int(n), string(b.Bytes()[:min(b.Len(), 160)])
	}
	tid := ""
	if req, err := http.NewRequest("GET", *panel+"/api/monitor/targets", nil); err == nil {
		if resp, err := cl.Do(req); err == nil {
			var v struct {
				Data []struct {
					ID string `json:"id"`
				} `json:"data"`
			}
			_ = json.NewDecoder(resp.Body).Decode(&v)
			resp.Body.Close()
			if len(v.Data) > 0 {
				tid = v.Data[0].ID
			}
		}
	}
	var rs []*res
	var use []ep
	for _, e := range eps {
		hit := *only == ""
		for _, k := range strings.Split(*only, ",") {
			hit = hit || k != "" && (strings.Contains(e.name, k) || strings.Contains(e.path, k))
		}
		if hit && (e.who != "a" || *cookie != "") {
			use = append(use, e)
			rs = append(rs, &res{Who: map[string]string{"g": "访客", "a": "管理员"}[e.who], Name: e.name, Path: e.path})
		}
	}
	t0 := time.Now()
	done := 0
	for r := 0; r < *rounds && time.Since(t0) < *limit; r++ {
		for i, e := range use {
			if time.Since(t0) > *limit {
				break
			}
			pick := (r*7 + i) % len(list)
			var ids, sids []string
			for k := range 100 {
				if k < len(list) {
					ids = append(ids, `"`+list[(pick+k)%len(list)].SID+`"`)
				}
				if k < 12 && k < len(list) {
					sids = append(sids, list[(pick+k)%len(list)].SID)
				}
			}
			rp := strings.NewReplacer("{sid}", list[pick].SID, "{sids}", strings.Join(sids, ","), "{ids100}", strings.Join(ids, ","), "{tid}", tid, "{end}", fmt.Sprint(time.Now().Unix()/300*300))
			d, code, n, hint := do(e, rp.Replace(e.path), rp.Replace(e.body))
			x := rs[i]
			x.d, x.N, x.KB = append(x.d, d), x.N+1, float64(n)/1024
			if x.N == 1 {
				x.First, x.Code = float64(d.Milliseconds()), code
			}
			if code != 200 {
				x.Bad++
				x.Code, x.hint = code, hint
			}
			time.Sleep(*gap)
		}
		done++
	}
	fmt.Printf("接口耗时（毫秒，%d 轮，%.0f 秒）\n%-6s %-34s %4s %8s %8s %8s %8s %9s\n", done, time.Since(t0).Seconds(), "身份", "接口", "次数", "第一次", "p50", "p95", "最慢", "大小KB")
	slow := []string{}
	for _, x := range rs {
		x.P50, x.P95, x.Max = pct(x.d, .5), pct(x.d, .95), pct(x.d, 1)
		mark := ""
		if x.Bad > 0 {
			mark = fmt.Sprintf("  !! %d 次不正常（%d %s）", x.Bad, x.Code, strings.ReplaceAll(x.hint, "\n", " "))
		}
		if x.P95 > *warn {
			mark += "  <<慢"
			slow = append(slow, fmt.Sprintf("%s %.0f", x.Name, x.P95))
		}
		fmt.Printf("%-6s %-34s %4d %8.0f %8.1f %8.1f %8.1f %9.1f%s\n", x.Who, x.Name, x.N, x.First, x.P50, x.P95, x.Max, x.KB, mark)
	}
	sort.Strings(slow)
	fmt.Printf("p95 超过 %.0fms 的有 %d 个：%s\n", *warn, len(slow), strings.Join(slow, "、"))
	if *out != "" {
		b, _ := json.MarshalIndent(rs, "", " ")
		must(os.WriteFile(*out, b, 0o644))
	}
}
