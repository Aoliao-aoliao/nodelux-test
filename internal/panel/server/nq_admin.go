package server

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"math"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"nodelux/internal/panel/nq"
	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

// 网络质量：后台接口。

func (s *Server) nqAdminRoutes(a func(string, http.HandlerFunc)) {
	read := func(get func(r *http.Request) any) http.HandlerFunc { // 设置没读到时不给默认值：照着保存就把原来的冲掉了
		return func(w http.ResponseWriter, r *http.Request) {
			lack := unread()
			if v := get(r); !lacking(w, lack) {
				ok(w, v)
			}
		}
	}
	a("GET /api/admin/monitor/targets", read(func(*http.Request) any {
		out := []map[string]any{}
		for _, t := range s.nq.Targets() {
			out = append(out, s.targetJSON(t, false))
		}
		return out
	}))
	a("GET /api/admin/monitor/targets/{id}", func(w http.ResponseWriter, r *http.Request) {
		t := s.nq.Target(r.PathValue("id"))
		if t == nil {
			fail(w, 404, "NOT_FOUND", "监控目标不存在")
			return
		}
		lack := unread()
		if j := s.targetJSON(t, true); !lacking(w, lack) {
			ok(w, j)
		}
	})
	a("POST /api/admin/monitor/targets", s.apiTargetCreate)
	a("PUT /api/admin/monitor/targets/{id}", s.apiTargetUpdate)
	a("DELETE /api/admin/monitor/targets/{id}", func(w http.ResponseWriter, r *http.Request) {
		if s.nq.Target(r.PathValue("id")) == nil {
			fail(w, 404, "NOT_FOUND", "监控目标不存在")
			return
		}
		if err := s.dropTarget(r.PathValue("id")); err != nil {
			fail(w, 500, "INTERNAL", "删除失败", err)
			return
		}
		okMsg(w, "已删除", nil)
	})
	a("POST /api/admin/monitor/targets/batch-delete", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			IDs []string `json:"ids"`
		}
		_ = readJSON(r, &req)
		deleted, failed := 0, 0
		had := map[string]bool{} // 删双栈目标时，它的 IPv6 那条已经跟着删了，再轮到时不算失败
		for _, t := range s.nq.Targets() {
			had[t.ID] = true
		}
		var lost error
		for _, id := range req.IDs {
			if !had[id] {
				failed++
			} else if s.nq.Target(id) == nil {
				deleted++
			} else if err := s.dropTarget(id); err != nil {
				failed++
				lost = err
			} else {
				deleted++
			}
		}
		if deleted == 0 && lost != nil {
			fail(w, 500, "DELETE_FAILED", "删除失败", lost)
			return
		}
		writeJSON(w, 200, map[string]any{"success": true, "deleted": deleted, "failed": failed})
	})
	a("POST /api/admin/monitor/targets/batch", s.apiTargetBatch)
	a("POST /api/admin/v1/monitor/targets/batch-custom", s.apiTargetBatch)
	a("POST /api/admin/monitor/schemes", s.apiSchemeSave)
	a("PUT /api/admin/v1/monitor/targets/order", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			TargetIDs []string `json:"targetIds"`
			IDs       []string `json:"ids"`
			Order     []string `json:"order"`
		}
		_ = readJSON(r, &req)
		ids := req.TargetIDs
		if len(ids) == 0 {
			ids = req.IDs
		}
		if len(ids) == 0 {
			ids = req.Order
		}
		if len(ids) == 0 {
			fail(w, 400, "BAD_REQUEST", "没有收到要保存的顺序")
			return
		}
		if err := s.nq.SetOrder(ids); err != nil {
			fail(w, 500, "INTERNAL", "保存目标顺序失败", err)
			return
		}
		ok(w, map[string]any{"ids": ids})
	})
	bind := func(on bool) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			var req struct {
				NodeID string `json:"node_id"`
			}
			_ = readJSON(r, &req)
			if _, err := s.store.Server(req.NodeID); errors.Is(err, store.ErrNotFound) {
				fail(w, 400, "NODE_NOT_FOUND", "节点不存在")
				return
			} else if rowMissing(w, err, "节点不存在") {
				return
			}
			ids, err := s.nq.Bind(r.PathValue("id"), req.NodeID, on)
			if errors.Is(err, nq.ErrAllNodes) {
				fail(w, 409, "TARGET_ALL_NODES", "这个目标由全部节点探测，先把它改成「指定节点」")
				return
			}
			if errors.Is(err, nq.ErrNotFound) {
				fail(w, 404, "NOT_FOUND", "监控目标不存在")
				return
			}
			if saveFailed(w, err) {
				return
			}
			ok(w, map[string]any{"node_ids": ids})
		}
	}
	a("POST /api/admin/monitor/targets/{id}/nodes/bind", bind(true))
	a("POST /api/admin/monitor/targets/{id}/nodes/unbind", bind(false))
	a("GET /api/admin/monitor/targets/{id}/http-history", s.apiHTTPHistory)
	a("POST /api/admin/monitor/http-test", s.apiHTTPTest)
	a("GET /api/admin/monitor/alert-owner", read(func(r *http.Request) any { return s.serviceAlertOwner(r.URL.Query().Get("id")) }))

	// 分组
	a("GET /api/admin/monitor/regions", func(w http.ResponseWriter, r *http.Request) {
		out := []any{}
		for _, g := range s.nq.Regions() {
			out = append(out, g)
		}
		ok(w, out)
	})
	a("POST /api/admin/monitor/regions", func(w http.ResponseWriter, r *http.Request) {
		var g nq.Region
		_ = readJSON(r, &g)
		g.ID = ""
		if g.Name = strings.TrimSpace(g.Name); g.Name == "" {
			fail(w, 400, "NAME_REQUIRED", "请填写分组名称")
			return
		}
		if badNameChars(g.Name) || badNameChars(g.Description) {
			fail(w, 400, "INVALID_NAME", badNameMsg)
			return
		}
		if err := s.nq.SaveRegion(&g); err != nil {
			fail(w, 500, "INTERNAL", "新增分组失败", err)
			return
		}
		ok(w, g)
	})
	a("PUT /api/admin/monitor/regions/{id}", func(w http.ResponseWriter, r *http.Request) {
		var req map[string]any
		_ = readJSON(r, &req)
		defer editing("nq.targets")()
		var cur *nq.Region
		for _, g := range s.nq.Regions() {
			if g.ID == r.PathValue("id") {
				cur = g
			}
		}
		if cur == nil {
			fail(w, 404, "NOT_FOUND", "分组不存在")
			return
		}
		g := *cur
		if n, okN := req["name"].(string); okN && strings.TrimSpace(n) != "" {
			g.Name = strings.TrimSpace(n)
		}
		if d, okD := req["description"].(string); okD {
			g.Description = d
		}
		if badNameChars(g.Name) || badNameChars(g.Description) {
			fail(w, 400, "INVALID_NAME", badNameMsg)
			return
		}
		if err := s.nq.SaveRegion(&g); err != nil {
			fail(w, 500, "INTERNAL", "更新分组失败", err)
			return
		}
		ok(w, g)
	})
	a("DELETE /api/admin/monitor/regions/{id}", func(w http.ResponseWriter, r *http.Request) {
		defer editing("nq.targets")()
		if err := s.nq.DeleteRegion(r.PathValue("id")); err != nil {
			fail(w, 500, "INTERNAL", "删除分组失败", err)
			return
		}
		okMsg(w, "已删除", nil)
	})

	// 调度参数
	a("GET /api/admin/monitor/schedule-config", read(func(*http.Request) any { return s.scheduleJSON() }))
	a("PUT /api/admin/monitor/schedule-config", func(w http.ResponseWriter, r *http.Request) {
		defer editing("nq.sched")()
		c := s.nq.Schedule()
		was := c.IntervalSec
		_ = readJSON(r, &c)
		c.IntervalSec = clampInt(c.IntervalSec, 10, 3600)
		c.ProbeCount = clampInt(c.ProbeCount, 1, 20)
		c.ProbeTimeoutSec = clampInt(c.ProbeTimeoutSec, 1, 10)
		c.ProbeIntervalMs = clampInt(c.ProbeIntervalMs, 0, 2000)
		if err := s.nq.SetKV("sched.config", c); err != nil {
			fail(w, 500, "INTERNAL", "保存探测调度参数失败", err)
			return
		}
		if c.IntervalSec != was {
			s.noteInterval(int64(was), int64(c.IntervalSec), time.Now().Unix())
		}
		ok(w, s.scheduleJSON())
	})
	a("GET /api/admin/monitor/scheduler-settings", read(func(*http.Request) any { return s.nq.Concurrency() }))
	a("PUT /api/admin/monitor/scheduler-settings", func(w http.ResponseWriter, r *http.Request) {
		c := s.nq.Concurrency()
		_ = readJSON(r, &c)
		c.MaxTests = clampInt(c.MaxTests, 1, 2000)
		c.MaxPerNode = clampInt(c.MaxPerNode, 1, 100)
		if err := s.nq.SetKV("sched.concurrency", c); err != nil {
			fail(w, 500, "INTERNAL", "保存并发保护设置失败", err)
			return
		}
		ok(w, c)
	})
	a("GET /api/admin/monitor/status-page-settings", read(func(*http.Request) any { return s.statusPageSettings() }))
	a("PUT /api/admin/monitor/status-page-settings", func(w http.ResponseWriter, r *http.Request) {
		c := s.statusPageSettings()
		now, was := c.NavMode, c.NavWas
		_ = readJSON(r, &c)
		c.NavMode, c.NavWas = now, was // 这两项由面板记，不听页面的
		if c.Mode != "site" && c.Mode != "standalone" {
			c.Mode = "site"
		}
		if c.ShowInNav != (now == "all") { // 和「前台导航」里的「服务状态」是同一个开关
			mode := "hidden"
			switch {
			case c.ShowInNav:
				mode, c.NavWas = "all", now
			case was == "admin": // 打开之前是「仅管理员」，关掉要恢复成它，不能变成知道地址就能看
				mode, c.NavWas = "admin", ""
			}
			c.NavMode = mode
			if _, msg := s.savePers(map[string]any{"navigation": map[string]any{"public": map[string]any{"items": map[string]any{"service-status": mode}}}}, false); msg != "" {
				fail(w, 500, "INTERNAL", msg)
				return
			}
		}
		if err := s.nq.SetKV("status_page", c); err != nil {
			fail(w, 500, "INTERNAL", "保存状态页设置失败", err)
			return
		}
		ok(w, c)
	})
	a("GET /admin/advanced-settings/network-quality", func(w http.ResponseWriter, r *http.Request) {
		lack := unread()
		if c := s.curveConfig(); !lacking(w, lack) {
			legacyOK(w, c)
		}
	})
	a("POST /admin/advanced-settings/network-quality", func(w http.ResponseWriter, r *http.Request) {
		c := s.curveConfig()
		_ = readJSON(r, &c)
		c.MaxCurves = clampInt(c.MaxCurves, 0, 50)
		c.TooltipLimit = clampInt(c.TooltipLimit, 0, 50) // 0 = 不限制
		if err := s.nq.SetKV("curve", c); err != nil {
			legacyFail(w, 500, "INTERNAL", "保存曲线配置失败")
			return
		}
		legacyOK(w, c)
	})

	// 三网
	a("GET /api/admin/monitor/isp-display-targets", func(w http.ResponseWriter, r *http.Request) {
		b, lack := &bufWriter{head: http.Header{}}, unread()
		if s.apiISPDisplay(b, r); !lacking(w, lack) {
			b.sendTo(w)
		}
	})
	a("PUT /api/admin/monitor/isp-display-targets", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Global      map[string][]string `json:"global"`
			RoutePolicy map[string]any      `json:"routePolicy"`
			nodeISPPatch
		}
		if readJSON(r, &req) != nil {
			fail(w, 400, "INVALID_INPUT", "请求格式不对")
			return
		}
		defer editing("nq.isp")()
		cfg := s.ispConfig()
		if req.Global != nil {
			cfg.Global = cleanISP(req.Global)
		}
		cfg.Global = req.nodeISPPatch.apply(nodeISP{Overrides: cfg.Global}).Overrides
		if req.RoutePolicy != nil {
			cfg.RoutePolicy = req.RoutePolicy
		}
		if err := s.nq.SetKV("isp", cfg); err != nil {
			fail(w, 500, "INTERNAL", "保存三网展示目标失败", err)
			return
		}
		s.apiISPDisplay(w, r)
	})
	a("POST /api/admin/monitor/isp-display-targets/clear-overrides", func(w http.ResponseWriter, r *http.Request) {
		defer editing("nq.isp")()
		cfg := s.ispConfig()
		n := 0
		for sid, v := range cfg.Nodes { // 只清三网目标的锁定，手填的回程线路名留着
			if len(v.Overrides) > 0 {
				n++
			}
			if v.Overrides = nil; len(v.RouteOverrides) == 0 {
				delete(cfg.Nodes, sid)
				continue
			}
			cfg.Nodes[sid] = v
		}
		if err := s.nq.SetKV("isp", cfg); err != nil {
			fail(w, 500, "INTERNAL", "保存三网展示目标失败", err)
			return
		}
		ok(w, map[string]any{"cleared": n})
	})
	s.netPrefRoutes(a)
	a("GET /api/admin/servers/{sid}/isp-targets", func(w http.ResponseWriter, r *http.Request) {
		lack := unread()
		v, err := s.store.Server(r.PathValue("sid"))
		if rowMissing(w, err, "节点不存在") {
			return
		}
		cfg := s.ispConfig()
		if !lacking(w, lack) {
			ok(w, s.nodeISPJSON(&cfg, v.SID, v.Name))
		}
	})
	a("PUT /api/admin/servers/{sid}/isp-targets", func(w http.ResponseWriter, r *http.Request) {
		v, err := s.store.Server(r.PathValue("sid"))
		if rowMissing(w, err, "节点不存在") {
			return
		}
		var req struct {
			Overrides      map[string][]string `json:"overrides"`
			RouteOverrides map[string]any      `json:"routeOverrides"`
			nodeISPPatch
		}
		if readJSON(r, &req) != nil {
			fail(w, 400, "INVALID_INPUT", "请求格式不对")
			return
		}
		defer editing("nq.isp")()
		cfg := s.ispConfig()
		n := cfg.Nodes[v.SID]
		if req.Overrides != nil {
			n.Overrides = cleanISP(req.Overrides)
		}
		if req.RouteOverrides != nil {
			n.RouteOverrides = req.RouteOverrides
		}
		n = req.nodeISPPatch.apply(n)
		cfg.Nodes[v.SID] = n
		if err := s.nq.SetKV("isp", cfg); err != nil {
			fail(w, 500, "INTERNAL", "保存节点三网配置失败", err)
			return
		}
		cfg = s.ispConfig()
		ok(w, s.nodeISPJSON(&cfg, v.SID, v.Name))
	})

	a("GET /api/admin/v1/monitor/health/overview", s.apiNQHealth)
	a("GET /api/admin/v1/monitor/target-catalog", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_, _ = w.Write(targetCatalog)
	})
}

func clampInt(v, lo, hi int) int { return min(max(v, lo), hi) }

// intervalStep 从 At 起，探测间隔是 Sec 秒。
type intervalStep struct {
	At  int64 `json:"at"`
	Sec int64 `json:"sec"`
}

// noteInterval 探测间隔改了，记下原来的用到了什么时候。
func (s *Server) noteInterval(was, sec, now int64) {
	var log []intervalStep
	s.nq.GetKV("interval.log", &log)
	if len(log) == 0 {
		log = []intervalStep{{0, was}}
	}
	log[len(log)-1].Sec = was // 上次改动没记成的话，最后一段还是更早的间隔
	log = append(log, intervalStep{now, sec})
	for log[1].At < now-91*86400 { // 网页监控的记录只留 91 天
		log = log[1:]
	}
	if err := s.nq.SetKV("interval.log", log); err != nil {
		s.log.Warn("探测间隔的改动没有记下来", "err", err)
	}
}

// intervalLog 探测间隔的改动记录，最后一段是现在的间隔。
func (s *Server) intervalLog() []intervalStep {
	var log []intervalStep
	s.nq.GetKV("interval.log", &log)
	if len(log) == 0 {
		log = []intervalStep{{}}
	}
	log[len(log)-1].Sec = s.nq.Interval()
	return log
}

// intervalAt 返回一个函数：某个时刻的探测间隔。
func (s *Server) intervalAt() func(ts int64) int64 {
	log := s.intervalLog()
	return func(ts int64) int64 {
		sec := log[0].Sec
		for _, x := range log[1:] {
			if x.At <= ts {
				sec = x.Sec
			}
		}
		return sec
	}
}

// expectRounds 返回一个函数：一段时间里该检测多少轮。改过探测间隔的，之前那段按当时的间隔算，不然调长过再调短，那些天会一直算成缺数据。
func (s *Server) expectRounds() func(from, to int64) int {
	log := s.intervalLog()
	return func(from, to int64) int {
		n := 0.0
		for i, x := range log {
			end := to
			if i+1 < len(log) {
				end = min(to, log[i+1].At)
			}
			if start := max(from, x.At); start < end {
				n += float64(end-start) / float64(max(60, x.Sec)) // 结果按分钟存，间隔不到一分钟的合成一轮
			}
		}
		return int(n)
	}
}

func (s *Server) scheduleJSON() map[string]any {
	c := s.nq.Schedule()
	probeMs := c.ProbeCount*(c.ProbeTimeoutSec*1000+c.ProbeIntervalMs) + 1650 + 10000
	return map[string]any{"intervalSec": c.IntervalSec, "probeCount": c.ProbeCount, "probeTimeoutSec": c.ProbeTimeoutSec,
		"probeIntervalMs": c.ProbeIntervalMs, "estimatedProbeDurationMs": probeMs,
		"passiveRequestTimeoutMs": probeMs + 5000, "passiveRoundTimeoutMs": probeMs + 7000}
}

type statusPageCfg struct {
	ShowInNav bool   `json:"service_status_show_in_home_nav"`
	Mode      string `json:"service_status_page_mode"`
	NavMode   string `json:"service_status_nav_mode"`          // 「前台导航」里现在的可见范围
	NavWas    string `json:"service_status_nav_was,omitempty"` // 打开入口之前的可见范围
}

func (s *Server) statusPageSettings() statusPageCfg {
	c := statusPageCfg{Mode: "site"}
	s.nq.GetKV("status_page", &c)
	nav := mm(s.personalization()["navigation"])
	c.NavMode, _ = mm(mm(nav["public"])["items"])["service-status"].(string)
	c.ShowInNav = c.NavMode == "all" // 前台导航里对所有人显示
	return c
}

type curveCfg struct {
	MaxCurves        int    `json:"maxCurves"`
	TooltipLimit     int    `json:"tooltipLimit"`
	CurvePriority    string `json:"curvePriority"`
	DefaultNodeScope string `json:"defaultNodeScope"`
}

func (s *Server) curveConfig() curveCfg {
	c := curveCfg{TooltipLimit: 10, CurvePriority: "default", DefaultNodeScope: "all"}
	s.nq.GetKV("curve", &c)
	return c
}

// ---------- 目标 JSON ----------

func (s *Server) targetJSON(t *nq.Target, withStates bool) map[string]any {
	binding := s.nq.Bindings(t.ID)
	bm := t.Mode
	if bm == "specific" {
		bm = "manual"
	} else {
		binding = []string{}
	}
	var auto any = t.Mode
	if t.Mode == "specific" {
		auto = nil
	}
	nodes := s.nqNodes(true)
	var runtime []string
	for _, n := range nodes {
		if n.Online && s.nq.Applies(t, n.SID) {
			runtime = append(runtime, n.SID)
		}
	}
	if runtime == nil {
		runtime = []string{}
	}
	rs, rm := "ready", "当前可执行 "+itoa(len(runtime))+" 个节点"
	if len(runtime) == 0 {
		rs, rm = "no_nodes", "暂无可执行的在线节点"
	}
	var pc any
	if t.ProbeConfig != nil { // 请求头的值和请求体可能是密钥，只告诉界面有哪些、有没有
		c := maps.Clone(t.ProbeConfig)
		hints := []map[string]any{}
		for _, k := range slices.Sorted(maps.Keys(mm(c["headers"]))) {
			hints = append(hints, map[string]any{"name": k})
		}
		c["headerHints"], c["bodySet"] = hints, c["body"] != nil && c["body"] != ""
		delete(c, "headers")
		delete(c, "body")
		pc = c
	}
	m := map[string]any{
		"id": t.ID, "region_id": nilIfEmpty(t.RegionID), "name": t.Name, "host": t.Host, "port": t.Port, "description": t.Description,
		"mode": t.Mode, "auto_assign": auto, "node_id": nil, "test_type": t.TestType, "created_at": t.CreatedAt,
		"identity_key": t.IdentityKey(), "probe_config": pc, "public_status_key": nilIfEmpty(t.PublicStatusKey),
		"isp": nilIfEmpty(t.ISP), "address_family": t.AddressFamily, "dual_parent_id": nilIfEmpty(t.DualParentID),
		"region_name": nilIfEmpty(s.nq.RegionName(t.RegionID)), "binding_mode": bm, "binding_node_ids": binding,
		"binding_node_count": len(binding), "runtime_node_ids": runtime, "runtime_node_count": len(runtime),
		"runtime_status": rs, "runtime_message": rm, "has_runtime_nodes": len(runtime) > 0,
		"isp_resolved": ispOf(t), "isp_source": map[bool]string{true: "manual", false: "auto"}[t.ISP != ""],
		"alert_enabled": t.AlertEnabled, "alert_owner": nil,
	}
	if t.TestType == "http" {
		m["alert_owner"] = s.serviceAlertOwner(t.ID)
	}
	now := time.Now().Unix()
	latest := s.nq.LatestFor(t.ID)
	var srs, lats []float64
	var checked int64
	nodeAvg := map[string]any{}
	states := map[string]any{}
	byAgent := []map[string]any{}
	okVotes, failVotes := 0, 0
	var lastFailKind, lastFailMsg any
	var addrs []string
	for _, sid := range runtime {
		l := latest[sid]
		if l == nil {
			continue
		}
		freshL := now-l.At <= s.nq.FreshSec()
		states[sid] = map[string]any{"status": "completed", "family": nil, "address": nilIfEmpty(l.Address), "avgTime": numOrNil(l.Avg, r2),
			"successRate": math.Round(l.SuccessRate()*10000) / 10000, "failureKind": nilIfEmpty(l.FailureKind), "reason": nilIfEmpty(l.Error), "checkedAt": l.At}
		if !freshL {
			continue
		}
		checked = max(checked, l.At)
		srs = append(srs, l.SuccessRate())
		if l.Avg != nil {
			lats = append(lats, *l.Avg)
			nodeAvg[sid] = r2(*l.Avg)
		}
		if l.Address != "" {
			addrs = append(addrs, l.Address)
		}
		success := l.Recv > 0
		if success {
			okVotes++
		} else {
			failVotes++
			lastFailKind, lastFailMsg = nilIfEmpty(l.FailureKind), nilIfEmpty(l.Error)
		}
		rsx := "online"
		if !success {
			rsx = "offline"
		}
		byAgent = append(byAgent, map[string]any{"sid": sid, "execution_status": "completed", "result_status": rsx, "success": success,
			"latency_ms": numOrNil(l.Avg, r2), "avg_time": numOrNil(l.Avg, r2), "failure_kind": nilIfEmpty(l.FailureKind),
			"failure_message": nilIfEmpty(l.Error), "failure_detail": nil, "checked_at": l.At, "fresh": true})
	}
	ds, dt, dm, result, exec := "unknown", "等待数据", "尚未收到探测结果", any(nil), any(nil)
	if len(srs) > 0 {
		exec = "completed"
		sr := *avgOf(srs)
		loss := (1 - sr) * 100
		switch {
		case okVotes == 0:
			ds, dt, dm, result = "offline", "无响应", "所有节点都无法连通该目标", "offline"
		case failVotes > 0: // 平均丢包可能很低，也要说出来
			ds, dt, dm, result = "warning", "部分异常", itoa(failVotes)+" 台节点完全不通", "warning"
		case loss >= lossWarn:
			pct := "丢包 " + fmtNum(r1(loss)) + "%"
			ds, dt, dm, result = "warning", pct, "最近一轮平均"+pct, "warning"
		default:
			ds, dt, dm, result = "online", "正常", "延迟与丢包正常", "online"
		}
		if t.TestType == "http" {
			switch {
			case okVotes == 0:
				dt, dm = "异常", "HTTP 服务不可用"
			case failVotes > 0:
				ds, dt, dm, result = "warning", "部分异常", "部分节点访问失败", "warning"
			default:
				ds, dt, dm, result = "online", "正常", "HTTP 服务正常", "online"
			}
		}
	}
	m["display_status"], m["display_text"], m["display_message"] = ds, dt, dm
	m["execution_status"], m["result_status"] = exec, result
	m["failure_kind"], m["failure_message"] = nil, nil
	if result == "offline" {
		m["failure_kind"], m["failure_message"] = lastFailKind, lastFailMsg
	}
	var chk any
	if checked > 0 {
		chk = checked
	}
	m["checked_at"] = chk
	m["latest_success_rate"], m["latest_avg_time"] = numOrNil(avgOf(srs), func(v float64) float64 { return v }), numOrNil(avgOf(lats), r2)
	m["completed_probe_count"], m["observer_failed_count"] = len(srs), 0
	if t.TestType == "http" {
		status := "unknown"
		alert := "UNKNOWN"
		switch result {
		case "online":
			status, alert = "healthy", "OK"
		case "warning":
			status, alert = "degraded", "WARN"
		case "offline":
			status, alert = "down", "DOWN"
		}
		m["http_health"] = map[string]any{"status": status, "execution_status": exec, "result_status": result, "display_status": ds,
			"display_text": dt, "display_message": dm, "alert_state": alert, "alert_enabled": t.AlertEnabled, "reliable_votes": okVotes + failVotes,
			"failed_votes": failVotes, "success_votes": okVotes, "observer_votes": 0, "partial_failure": okVotes > 0 && failVotes > 0,
			"latest_latency_ms": numOrNil(avgOf(lats), math.Round), "checked_at": chk, "failure_kind": m["failure_kind"], "failure_detail": nil,
			"failure_streak": 0, "recovery_streak": 0, "round_bucket": now / 60}
		m["latest_by_agent"] = byAgent
	} else {
		m["node_avg_times"] = nodeAvg
		m["legacy_agent_count"] = 0
		if addrs == nil {
			addrs = []string{}
		}
		m["latest_addresses"] = uniq(addrs)
	}
	na := 0
	m["not_applicable_message"] = nil
	for sid, why := range s.nq.NotApplicable(t.ID) {
		if slices.Contains(runtime, sid) {
			na++
			m["not_applicable_message"] = why
			states[sid] = map[string]any{"status": "not_applicable", "reason": why, "failureKind": nil}
		}
	}
	m["not_applicable_count"] = na
	if withStates {
		m["node_probe_states"] = states
	}
	return m
}

func r2(v float64) float64 { return math.Round(v*100) / 100 }

func uniq(xs []string) []string {
	seen := map[string]bool{}
	var out []string
	for _, x := range xs {
		if !seen[x] {
			seen[x] = true
			out = append(out, x)
		}
	}
	sort.Strings(out)
	return out
}

func itoa(n int) string {
	b, _ := json.Marshal(n)
	return string(b)
}

// ---------- 新建 / 修改 ----------

type targetForm struct {
	RegionID      *string        `json:"region_id"`
	RegionName    string         `json:"region_name"`
	Name          string         `json:"name"`
	Host          string         `json:"host"`
	Port          *int           `json:"port"`
	TestType      string         `json:"test_type"`
	AddressFamily string         `json:"address_family"`
	ISP           *string        `json:"isp"`
	Description   *string        `json:"description"`
	Mode          string         `json:"mode"`
	NodeIDs       []string       `json:"node_ids"`
	GroupID       string         `json:"group_id"` // 批量新建：把这个分组的节点都加为目标
	ProbeConfig   map[string]any `json:"probe_config"`
	ClearBody     bool           `json:"clearBody"`
	CopyFrom      string         `json:"copy_from"` // 复制自哪条 HTTP 监控：没改的请求头、请求体从那条带过来
	AlertEnabled  *bool          `json:"alert_enabled"`
	Items         []targetForm   `json:"items"`
	Targets       []targetForm   `json:"targets"`
}

// normalizeHTTP 校验并整理 HTTP 配置；保留旧的请求头/请求体（前端只回传提示）。
func normalizeHTTP(pc map[string]any, old map[string]any, clearBody bool) (map[string]any, string) {
	u, _ := pc["url"].(string)
	u = strings.TrimSpace(u)
	pu, err := url.Parse(u)
	if err != nil || (pu.Scheme != "http" && pu.Scheme != "https") || pu.Host == "" {
		return nil, "网址格式无效"
	}
	out := map[string]any{}
	for k, v := range pc {
		out[k] = v
	}
	out["url"], out["version"] = u, 2
	if m, _ := out["method"].(string); m == "" {
		out["method"] = "GET"
	}
	if _, okE := out["enabled"]; !okE {
		out["enabled"] = true
	}
	hdr := map[string]any{}
	if old != nil {
		if h, okH := old["headers"].(map[string]any); okH {
			for k, v := range h {
				hdr[k] = v
			}
		}
	}
	if h, okH := pc["headers"].(map[string]any); okH {
		for k, v := range h {
			if v == nil {
				delete(hdr, k)
			} else {
				hdr[k] = v
			}
		}
	}
	out["headers"] = hdr
	if _, okB := pc["body"]; !okB && old != nil && !clearBody {
		if b, okOB := old["body"]; okOB {
			out["body"] = b
		}
	}
	if clearBody {
		delete(out, "body")
	}
	delete(out, "clearBody")
	return out, ""
}

func (s *Server) buildTarget(f targetForm, base targetForm, old *nq.Target) (*nq.Target, []string, string) {
	t := &nq.Target{}
	if old != nil {
		c := *old
		t = &c
	}
	tt := f.TestType
	if tt == "" {
		tt = base.TestType
	}
	if tt == "" && old != nil {
		tt = old.TestType
	}
	switch tt {
	case "tcping", "ping", "http":
	default:
		return nil, nil, "不支持的检测类型"
	}
	t.TestType = tt
	if f.RegionID != nil {
		t.RegionID = *f.RegionID
	} else if base.RegionID != nil {
		t.RegionID = *base.RegionID
	}
	if t.RegionID != "" && !slices.ContainsFunc(s.nq.Regions(), func(g *nq.Region) bool { return g.ID == t.RegionID }) {
		t.RegionID = "" // 分组已经不在了：算默认分组
	}
	if name := strings.TrimSpace(f.Name); name != "" {
		t.Name = name
	}
	if f.Description != nil {
		t.Description = *f.Description
	} else if base.Description != nil && old == nil {
		t.Description = *base.Description
	}
	fam := f.AddressFamily
	if fam == "" {
		fam = base.AddressFamily
	}
	if fam == "" && old != nil {
		fam = old.AddressFamily
	}
	if fam == "" {
		fam = "auto"
	}
	if fam != "auto" && fam != "ipv4" && fam != "ipv6" && fam != "dual" {
		fam = "auto"
	}
	t.AddressFamily = fam
	if f.ISP != nil {
		t.ISP = *f.ISP
	}
	if f.AlertEnabled != nil {
		t.AlertEnabled = *f.AlertEnabled
	} else if base.AlertEnabled != nil {
		t.AlertEnabled = *base.AlertEnabled
	} else if old == nil {
		t.AlertEnabled = tt == "http"
	}
	mode := f.Mode
	if mode == "" {
		mode = base.Mode
	}
	var nodes []string
	switch mode {
	case "all", "online":
		t.Mode, nodes = mode, []string{}
	case "specific":
		t.Mode = "specific"
		nodes = f.NodeIDs
		if nodes == nil {
			nodes = base.NodeIDs
		}
		if nodes == nil {
			nodes = []string{}
		}
	default:
		if old == nil {
			t.Mode = "all"
		}
	}
	if tt == "http" {
		pc := f.ProbeConfig
		if pc == nil && old != nil {
			pc = old.ProbeConfig
		}
		if pc == nil {
			return nil, nil, "缺少 HTTP 配置"
		}
		var oldPC map[string]any
		if old != nil {
			oldPC = old.ProbeConfig
		} else if src := s.nq.Target(cmp.Or(f.CopyFrom, base.CopyFrom)); src != nil {
			oldPC = src.ProbeConfig
		}
		npc, msg := normalizeHTTP(pc, oldPC, f.ClearBody || base.ClearBody)
		if msg != "" {
			return nil, nil, msg
		}
		t.ProbeConfig = npc
		pu, _ := url.Parse(npc["url"].(string))
		t.Host = pu.Hostname()
		t.Port = 443
		if pu.Scheme == "http" {
			t.Port = 80
		}
		if p := pu.Port(); p != "" {
			t.Port = atoiDef(p, t.Port)
		}
		if t.Name == "" {
			t.Name = t.Host
		}
		if badNameChars(t.Name) || badNameChars(t.Description) {
			return nil, nil, badNameMsg
		}
		return t, nodes, ""
	}
	host := strings.TrimSpace(f.Host)
	if host != "" {
		t.Host = strings.Trim(host, "[]")
	}
	if t.Host == "" || strings.ContainsAny(t.Host, " /\\<>\"'`") {
		return nil, nil, "目标地址无效"
	}
	if tt == "tcping" {
		port := 0
		if f.Port != nil {
			port = *f.Port
		}
		if port == 0 && base.Port != nil {
			port = *base.Port
		}
		if port == 0 && old != nil {
			port = old.Port
		}
		if port < 1 || port > 65535 {
			return nil, nil, "请填写 1–65535 端口"
		}
		t.Port = port
	} else {
		t.Port = 0
	}
	if t.Name == "" {
		t.Name = t.Host
	}
	if badNameChars(t.Name) || badNameChars(t.Description) {
		return nil, nil, badNameMsg
	}
	if t.AddressFamily == "dual" && t.TestType != "http" && pairHost6(t.Host) == "" {
		return nil, nil, "这个 IP 只有 IPv4，双栈请填域名"
	}
	return t, nodes, ""
}

func atoiDef(s string, d int) int {
	n := 0
	for _, c := range s {
		if c < '0' || c > '9' {
			return d
		}
		n = n*10 + int(c-'0')
	}
	return n
}

// 界面目录里的公共 DNS：IPv4 和 IPv6 是两个地址。
var dualHosts = map[string]string{"1.1.1.1": "2606:4700:4700::1111", "8.8.8.8": "2001:4860:4860::8888", "9.9.9.9": "2620:fe::fe", "223.5.5.5": "2400:3200::1"}

var zstaticV4 = regexp.MustCompile(`^([a-z]{2}-(?:cu|cm|ct))-v4(\.ip\.zstaticcdn\.com)$`)

// pairHost6 双栈目标的 IPv6 那条该测哪个地址；空 = 只有 IPv4，配不出来。
func pairHost6(host string) string {
	h := strings.ToLower(strings.Trim(strings.TrimSpace(host), "[]"))
	if v, has := dualHosts[h]; has {
		return v
	}
	if m := zstaticV4.FindStringSubmatch(h); m != nil {
		return m[1] + "-v6" + m[2]
	}
	if ip := net.ParseIP(h); ip != nil && ip.To4() != nil {
		return ""
	}
	return host
}

// fixDualHosts 以前双栈的 IPv6 那条直接抄了 IPv4 的地址，一直 100% 丢包：启动时换成对应的 IPv6 地址。
func (s *Server) fixDualHosts() {
	for _, x := range s.nq.Targets() {
		p := s.nq.Target(x.DualParentID)
		if x.DualParentID == "" || p == nil || x.TestType == "http" || x.Host != p.Host {
			continue
		}
		c := *x
		if c.Host = pairHost6(p.Host); c.Host == x.Host {
			continue
		}
		if c.Host == "" { // 纯 IPv4 地址，本来就没有 IPv6 可测
			_ = s.nq.DeleteTarget(x.ID)
			continue
		}
		if err := s.nq.SaveTarget(&c, nil); err != nil {
			s.log.Warn("修正双栈目标失败", "target", x.Name, "err", err)
		}
	}
}

// dropTarget 删除监控目标，并从三网展示目标、节点默认目标里去掉它。
func (s *Server) dropTarget(id string) error {
	defer editing("nq.targets")()
	if err := s.nq.DeleteTarget(id); err != nil {
		return err
	}
	s.forgetTargets()
	return nil
}

// forgetTargets 删了监控目标以后，从三网展示目标、节点默认目标里去掉已经不在的。
func (s *Server) forgetTargets() {
	gone := func(x string) bool { return s.nq.Target(x) == nil } // 双栈的 IPv6 那条也一起删了
	defer editing("nq.isp")()
	defer editing("nq.nodePref")()
	cfg, changed := s.ispConfig(), false
	clean := func(m map[string][]string) {
		for k, ids := range m {
			if left := slices.DeleteFunc(slices.Clone(ids), gone); len(left) != len(ids) {
				if m[k], changed = left, true; len(left) == 0 {
					delete(m, k)
				}
			}
		}
	}
	clean(cfg.Global)
	for _, n := range cfg.Nodes {
		clean(n.Overrides)
	}
	if changed {
		_ = s.nq.SetKV("isp", cfg)
	}
	prefs, changed := s.netPrefs(), false
	for sid, p := range prefs {
		if p.TargetID != "" && gone(p.TargetID) {
			delete(prefs, sid)
			changed = true
		}
	}
	if changed {
		_ = s.nq.SetKV("nodePref", prefs)
	}
}

// saveWithDual 双栈：建一个 IPv4 目标，再建一个 IPv6 配对目标。
func (s *Server) saveWithDual(t *nq.Target, nodes []string) error {
	if t.AddressFamily != "dual" {
		return s.nq.SaveTarget(t, nodes)
	}
	t.AddressFamily = "ipv4"
	return s.savePaired(t, true, nodes)
}

// savePaired 保存目标和它的 IPv6 配对目标：dual 为 true 时没有配对就补建，有就跟着同步；
// 改成单栈就删掉配对。nodes 为 nil 表示保持原来绑定的节点。
func (s *Server) savePaired(t *nq.Target, dual bool, nodes []string) error {
	if err := s.nq.SaveTarget(t, nodes); err != nil {
		return err
	}
	pair, nodes, drop := s.pairOf(t, dual, nodes)
	if drop != "" {
		return s.nq.DeleteTarget(drop)
	}
	if pair == nil {
		return nil
	}
	return s.nq.SaveTarget(pair, nodes)
}

// pairOf 目标的 IPv6 那条该是什么样：返回要存的那条和它绑定的节点（没有就是 nil），或者要删掉的那条的编号。
func (s *Server) pairOf(t *nq.Target, dual bool, nodes []string) (*nq.Target, []string, string) {
	dual = dual && (t.TestType == "http" || pairHost6(t.Host) != "") // 改成了只有 IPv4 的地址，就不再有 IPv6 那条
	var pair *nq.Target
	for _, x := range s.nq.Targets() {
		if x.DualParentID == t.ID {
			pair = x
		}
	}
	if !dual {
		if pair == nil {
			return nil, nil, ""
		}
		return nil, nil, pair.ID
	}
	c := *t
	c.ID, c.CreatedAt, c.PublicStatusKey = "", 0, ""
	if pair != nil {
		c.ID, c.CreatedAt, c.PublicStatusKey, c.Sort = pair.ID, pair.CreatedAt, pair.PublicStatusKey, pair.Sort
	} else if nodes == nil {
		nodes = s.nq.Bindings(t.ID)
	}
	c.AddressFamily, c.DualParentID = "ipv6", t.ID
	if t.TestType != "http" {
		c.Host = pairHost6(t.Host)
	}
	return &c, nodes, ""
}

func (s *Server) resolveRegion(f *targetForm) {
	if (f.RegionID == nil || *f.RegionID == "") && strings.TrimSpace(f.RegionName) != "" {
		if g, err := s.nq.RegionByName(strings.TrimSpace(f.RegionName)); err == nil {
			f.RegionID = &g.ID
		}
	}
}

func (s *Server) apiTargetCreate(w http.ResponseWriter, r *http.Request) {
	var f targetForm
	if err := readJSON(r, &f); err != nil {
		fail(w, 400, "BAD_REQUEST", "请求格式错误")
		return
	}
	defer editing("nq.targets")() // 同时提交两次也只建一个
	s.resolveRegion(&f)
	t, nodes, msg := s.buildTarget(f, targetForm{}, nil)
	if msg != "" {
		fail(w, 400, "INVALID_TARGET", msg)
		return
	}
	for _, x := range s.nq.Targets() {
		if x.IdentityKey() == t.IdentityKey() && x.DualParentID == "" {
			fail(w, 409, "TARGET_EXISTS", "该目标已存在")
			return
		}
	}
	if err := s.saveWithDual(t, nodes); err != nil {
		fail(w, 500, "INTERNAL", "创建监控目标失败", err)
		return
	}
	ok(w, s.savedTarget(t, true))
}

// savedTarget 刚保存的目标转成页面数据；没能重新读出来的，按刚保存的内容转。
func (s *Server) savedTarget(t *nq.Target, withStates bool) map[string]any {
	return s.targetJSON(cmp.Or(s.nq.Target(t.ID), t), withStates)
}

func (s *Server) apiTargetUpdate(w http.ResponseWriter, r *http.Request) {
	old := s.nq.Target(r.PathValue("id"))
	if old == nil {
		fail(w, 404, "NOT_FOUND", "监控目标不存在")
		return
	}
	var f targetForm
	if err := readJSON(r, &f); err != nil {
		fail(w, 400, "BAD_REQUEST", "请求格式错误")
		return
	}
	defer editing("nq.targets")()
	if old = s.nq.Target(old.ID); old == nil { // 排队时被别人删了：不能又存回去
		fail(w, 404, "NOT_FOUND", "监控目标不存在")
		return
	}
	s.resolveRegion(&f)
	t, dual, nodes, msg := s.buildUpdate(f, old)
	if msg != "" {
		fail(w, 400, "INVALID_TARGET", msg)
		return
	}
	if err := s.savePaired(t, dual, nodes); err != nil {
		fail(w, 500, "INTERNAL", "更新监控目标失败", err)
		return
	}
	ok(w, s.savedTarget(t, true))
}

// buildUpdate 改已有的目标：dual 是要不要 IPv6 那条，nodes 为 nil 表示绑定的节点不变。
func (s *Server) buildUpdate(f targetForm, old *nq.Target) (*nq.Target, bool, []string, string) {
	t, nodes, msg := s.buildTarget(f, targetForm{}, old)
	if msg != "" {
		return nil, false, nil, msg
	}
	dual := t.AddressFamily == "dual"
	if dual {
		t.AddressFamily = "ipv4"
	} else if f.AddressFamily == "" { // 没提交地址类型：原来有配对就继续保持
		dual = slices.ContainsFunc(s.nq.Targets(), func(x *nq.Target) bool { return x.DualParentID == t.ID })
	}
	if f.Mode == "" {
		nodes = nil // 没提交模式：保持原绑定
	}
	return t, dual, nodes, ""
}

type schemeForm struct {
	IDs      []string   `json:"ids"`       // 方案里原来的目标
	RegionID string     `json:"region_id"` // 目标放到哪个分组
	Rename   string     `json:"rename"`    // 新的方案名，没改就不传
	Add      targetForm `json:"add"`       // 新加的，写法和批量新建一样
	Update   []struct {
		ID string `json:"id"`
		targetForm
	} `json:"update"`
	Delete []string `json:"delete"`
}

// apiSchemeSave 编辑一组监控：分组名、新加的、改了的、去掉的一次存。有一个不对就都不存，不会留下存了一半的。
func (s *Server) apiSchemeSave(w http.ResponseWriter, r *http.Request) {
	var f schemeForm
	if err := readJSON(r, &f); err != nil {
		fail(w, 400, "BAD_REQUEST", "请求格式错误")
		return
	}
	if len(f.IDs)+len(f.Update)+len(f.Add.Items) == 0 {
		fail(w, 400, "BAD_REQUEST", "没有收到要改的监控")
		return
	}
	defer editing("nq.targets")()
	var c nq.Change
	if name := strings.TrimSpace(f.Rename); name != "" {
		if badNameChars(name) {
			fail(w, 400, "INVALID_NAME", badNameMsg)
			return
		}
		c.Region = s.schemeRegion(f.RegionID, name, f.IDs)
		f.RegionID = c.Region.ID
	}
	// 哪些地址算已经有了：改的、去掉的先让出来，改好的再占上
	free, taken := map[string]bool{}, map[string]bool{}
	for _, id := range f.Delete {
		if s.nq.Target(id) != nil { // 已经被别人删了的不用再删
			free[id], c.Delete = true, append(c.Delete, id)
		}
	}
	for _, u := range f.Update {
		free[u.ID] = true
	}
	for _, x := range s.nq.Targets() {
		if !free[x.ID] && !free[x.DualParentID] {
			taken[x.IdentityKey()] = true
		}
	}
	// 双栈的两条绑的节点不一样时，在编辑框里各占一行：IPv6 那行去掉了的不再建回来，留着的按它自己那行存
	own, single := map[string]bool{}, map[string]bool{}
	for _, id := range f.Delete {
		own[id] = true
	}
	for _, u := range f.Update {
		own[u.ID] = true
	}
	put := func(t *nq.Target, dual bool, nodes []string) {
		if c.Region != nil {
			t.RegionID = c.Region.ID // 分组可能还没建，buildTarget 认不出来
		}
		c.Save = append(c.Save, nq.Saved{Target: t, Nodes: nodes, New: s.nq.Target(t.ID) == nil})
		taken[t.IdentityKey()] = true
		pair, nodes, drop := s.pairOf(t, dual, nodes)
		if pair != nil && !own[pair.ID] {
			c.Save = append(c.Save, nq.Saved{Target: pair, Nodes: nodes, New: pair.ID == ""})
			taken[pair.IdentityKey()] = true
		}
		if drop != "" && !own[drop] {
			c.Delete = append(c.Delete, drop)
		}
		if drop != "" {
			single[drop] = true // 不再是一对了：IPv6 那行留着的话，从此自己单过
		}
	}
	bad := func(name, msg string) { fail(w, 400, "INVALID_TARGET", "没有保存，「"+name+"」"+msg) }
	for _, u := range f.Update {
		old := s.nq.Target(u.ID)
		if old == nil {
			fail(w, 404, "NOT_FOUND", "没有保存，有监控目标刚被删除，请再保存一次")
			return
		}
		u.RegionID = &f.RegionID
		t, dual, nodes, msg := s.buildUpdate(u.targetForm, old)
		if msg != "" {
			bad(cmp.Or(u.Name, old.Name), msg)
			return
		}
		put(t, dual, nodes)
	}
	f.Add.RegionID = &f.RegionID
	created, skipped := 0, 0
	for _, it := range f.Add.Items {
		t, nodes, msg := s.buildTarget(it, f.Add, nil)
		if msg != "" {
			bad(cmp.Or(it.Name, it.Host), msg)
			return
		}
		if taken[t.IdentityKey()] {
			skipped++
			continue
		}
		t.ID = nq.NewID()
		dual := t.AddressFamily == "dual"
		if dual {
			t.AddressFamily = "ipv4"
		}
		put(t, dual, nodes)
		created++
	}
	for _, x := range c.Save {
		if single[x.Target.ID] {
			x.Target.DualParentID = ""
		}
	}
	if err := s.nq.Apply(c); err != nil {
		fail(w, 500, "INTERNAL", "保存失败，原来的监控都没有变", err)
		return
	}
	if len(c.Delete) > 0 {
		s.forgetTargets()
	}
	ok(w, map[string]any{"created": created, "skipped": skipped})
}

// schemeRegion 改了方案名：分组里只有这个方案的目标就改分组名，不然新建一个分组。
func (s *Server) schemeRegion(id, name string, mine []string) *nq.Region {
	var cur *nq.Region
	for _, g := range s.nq.Regions() {
		if g.ID == id {
			c := *g
			cur = &c
		}
		if g.Name != name || len(mine) == 0 {
			continue
		}
		// 上次其实存上了、只是没收到回复，又点了一次：接着用那个分组，不再建一个同名的
		if !slices.ContainsFunc(mine, func(x string) bool { t := s.nq.Target(x); return t == nil || t.RegionID != g.ID }) {
			c := *g
			return &c
		}
	}
	shared := slices.ContainsFunc(s.nq.Targets(), func(t *nq.Target) bool {
		return t.RegionID == id && !slices.Contains(mine, t.ID) && !slices.Contains(mine, t.DualParentID)
	})
	if cur == nil || shared {
		return &nq.Region{ID: nq.NewID(), Name: name}
	}
	cur.Name = name
	return cur
}

// apiTargetBatch 批量新建：重复的跳过，失败的单独列出。
func (s *Server) apiTargetBatch(w http.ResponseWriter, r *http.Request) {
	var f targetForm
	if err := readJSON(r, &f); err != nil {
		fail(w, 400, "BAD_REQUEST", "请求格式错误")
		return
	}
	unlock := sync.OnceFunc(editing("nq.targets"))
	defer unlock()
	s.resolveRegion(&f)
	items := f.Items
	if len(items) == 0 {
		items = f.Targets
	}
	created, failed, skipped := []any{}, []any{}, []any{}
	if len(items) == 0 && (len(f.NodeIDs) > 0 || f.GroupID != "") { // 把节点本身加为目标，让其他节点来测它
		servers, err := s.store.Servers()
		if rowMissing(w, err, "节点不存在") {
			return
		}
		for _, v := range servers {
			if !slices.Contains(f.NodeIDs, v.SID) && (f.GroupID == "" || !slices.Contains(v.GroupIDs, f.GroupID)) {
				continue
			}
			host := s.nodeAddr(v)
			if host == "" {
				failed = append(failed, map[string]any{"name": v.Name, "host": "", "error": v.Name + " 没有地址"})
				continue
			}
			items = append(items, targetForm{Name: v.Name, Host: host})
		}
		f.NodeIDs = nil // 这里的节点是目标，不是负责测的节点
	}
	total := len(items) + len(failed)
	existing := map[string]bool{}
	for _, x := range s.nq.Targets() {
		existing[x.IdentityKey()] = true
	}
	for _, it := range items {
		t, nodes, msg := s.buildTarget(it, f, nil)
		label := it.Name
		if label == "" {
			label = it.Host
		}
		if msg != "" {
			failed = append(failed, map[string]any{"name": label, "host": it.Host, "error": msg})
			continue
		}
		if existing[t.IdentityKey()] {
			skipped = append(skipped, map[string]any{"name": t.Name, "host": t.Host, "reason": "目标已存在"})
			continue
		}
		if err := s.saveWithDual(t, nodes); err != nil {
			failed = append(failed, map[string]any{"name": t.Name, "host": t.Host, "error": saveText("保存失败", err)})
			continue
		}
		existing[t.IdentityKey()] = true
		created = append(created, s.savedTarget(t, false))
	}
	unlock() // 回复可能很长，网慢时不让别的改动等着
	summary := map[string]any{"total": total, "created": len(created), "failed": len(failed), "skipped": len(skipped)}
	writeJSON(w, 200, map[string]any{"success": true, "data": map[string]any{"created": created, "failed": failed, "skipped": skipped, "summary": summary},
		"summary": summary})
}

// ---------- HTTP 即时测试与历史 ----------

func httpTask(id string, pc map[string]any, fam string) protocol.ProbeTask {
	h := &protocol.HTTPProbe{FollowRedirects: true, TimeoutSec: 10}
	b, _ := json.Marshal(pc)
	var raw struct {
		URL             string         `json:"url"`
		Method          string         `json:"method"`
		Headers         map[string]any `json:"headers"`
		Body            string         `json:"body"`
		BodyType        string         `json:"bodyType"`
		ExpectedStatus  []int          `json:"expectedStatus"`
		Assertion       struct{ Operator, Value string }
		FollowRedirects *bool `json:"followRedirects"`
		TLSSkipVerify   bool  `json:"tlsSkipVerify"`
		TimeoutSec      int   `json:"timeoutSec"`
	}
	_ = json.Unmarshal(b, &raw)
	h.URL, h.Method, h.Body, h.BodyType, h.ExpectedStatus = raw.URL, raw.Method, raw.Body, raw.BodyType, raw.ExpectedStatus
	h.AssertOperator, h.AssertValue = raw.Assertion.Operator, raw.Assertion.Value
	if raw.FollowRedirects != nil {
		h.FollowRedirects = *raw.FollowRedirects
	}
	h.TLSSkipVerify = raw.TLSSkipVerify
	if raw.TimeoutSec > 0 {
		h.TimeoutSec = min(raw.TimeoutSec, 30)
	}
	if len(raw.Headers) > 0 {
		h.Headers = map[string]string{}
		for k, v := range raw.Headers {
			if sv, okS := v.(string); okS {
				h.Headers[k] = sv
			}
		}
	}
	if fam == "" {
		fam = "auto"
	}
	return protocol.ProbeTask{ID: id, Type: "http", Family: fam, HTTP: h}
}

func (s *Server) apiHTTPTest(w http.ResponseWriter, r *http.Request) {
	var f targetForm
	var raw struct {
		TargetID string `json:"target_id"`
	}
	body, _ := readBody(r)
	_ = json.Unmarshal(body, &f)
	_ = json.Unmarshal(body, &raw)
	var oldPC map[string]any
	if t := s.nq.Target(raw.TargetID); t != nil {
		oldPC = t.ProbeConfig
	}
	pc, msg := normalizeHTTP(f.ProbeConfig, oldPC, f.ClearBody)
	if msg != "" {
		fail(w, 400, "INVALID_URL", msg)
		return
	}
	// 选一台在线节点执行
	lack := unread()
	nodes := s.nqNodes(true)
	if lacking(w, lack) {
		return
	}
	var pick, name string
	for _, n := range nodes {
		if s.agent(n.SID) == nil { // 以探针连接为准，刚连上还没上报指标也能用
			continue
		}
		if f.Mode == "specific" && !contains(f.NodeIDs, n.SID) {
			continue
		}
		pick, name = n.SID, safeText(n.Name)
		break
	}
	if pick == "" {
		ok(w, map[string]any{"mode": "pending", "reason": "暂无可用 HTTP Agent，可保存为待验证"})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 40*time.Second)
	defer cancel()
	res, err := s.runProbe(ctx, pick, httpTask("test", pc, ""), 1)
	if err != nil {
		ok(w, map[string]any{"mode": "pending", "reason": "节点未在规定时间内返回结果"})
		return
	}
	rs := "online"
	if res.Recv == 0 {
		rs = "offline"
	}
	ok(w, map[string]any{"mode": "direct", "sid": pick, "nodeName": name, "outcome": map[string]any{"result_status": rs, "success": res.Recv > 0,
		"statusCode": nilIfZero(res.StatusCode), "latencyMs": numOrNil(res.Avg, r2), "failure_kind": nilIfEmpty(res.FailureKind),
		"failure_message": nilIfEmpty(res.Error)}})
}

func nilIfZero(n int) any {
	if n == 0 {
		return nil
	}
	return n
}

func contains(xs []string, x string) bool {
	for _, v := range xs {
		if v == x {
			return true
		}
	}
	return false
}

// httpBuckets 按小时/天统计 HTTP 可用率。
func (s *Server) httpBuckets(t *nq.Target, from, to, step int64) ([]map[string]any, map[string]any) {
	m := s.nq.HTTPSums(t.ID, from, to, step)
	expect := s.expectRounds()
	var out []map[string]any
	totExp, totRel, totOK := 0, 0, 0
	var latSum float64
	latN := 0
	created := t.CreatedAt
	for b := from; b < to; b += step {
		end := b + step
		exp := expect(max(b, created), min(end, time.Now().Unix()))
		a := m[b]
		item := map[string]any{"start_at": b, "end_at": end, "state": "no_data", "quality": "no_data", "availability": nil, "coverage": nil,
			"avg_latency_ms": nil, "latency_count": 0, "expected_rounds": exp, "observed_rounds": 0, "reliable_rounds": 0,
			"successful_rounds": 0, "failed_rounds": 0, "partial_failure_rounds": 0, "no_data_rounds": exp}
		if a.Obs > 0 {
			avail := float64(a.OK) / float64(a.Obs) * 100
			cov := 100.0
			if exp > 0 {
				cov = math.Min(100, float64(a.Obs)/float64(exp)*100)
			}
			state, quality := "operational", "stable"
			switch {
			case avail < 95:
				state, quality = "outage", "critical"
			case avail < 99.5:
				state, quality = "degraded", "degraded"
			}
			var lat any
			if a.LatN > 0 {
				lat = math.Round(a.LatSum / float64(a.LatN))
				latSum += a.LatSum
				latN += a.LatN
			}
			item["state"], item["quality"], item["availability"], item["coverage"] = state, quality, r2(avail), r2(cov)
			item["avg_latency_ms"], item["latency_count"] = lat, a.LatN
			item["observed_rounds"], item["reliable_rounds"], item["successful_rounds"] = a.Obs, a.Obs, a.OK
			item["failed_rounds"], item["partial_failure_rounds"], item["no_data_rounds"] = a.Fail, a.Partial, max(exp-a.Obs, 0)
			totRel += a.Obs
			totOK += a.OK
		}
		totExp += exp
		out = append(out, item)
	}
	sum := map[string]any{"availability": nil, "coverage": nil, "avg_latency_ms": nil, "expected_rounds": totExp, "reliable_rounds": totRel}
	if totRel > 0 {
		sum["availability"] = r2(float64(totOK) / float64(totRel) * 100)
		if totExp > 0 {
			sum["coverage"] = r2(math.Min(100, float64(totRel)/float64(totExp)*100))
		}
	}
	if latN > 0 {
		sum["avg_latency_ms"] = math.Round(latSum / float64(latN))
	}
	if out == nil {
		out = []map[string]any{}
	}
	return out, sum
}

func (s *Server) apiHTTPHistory(w http.ResponseWriter, r *http.Request) {
	t := s.nq.Target(r.PathValue("id"))
	if t == nil || t.TestType != "http" {
		fail(w, 404, "NOT_FOUND", "监控目标不存在")
		return
	}
	rng := r.URL.Query().Get("range")
	now := time.Now().Unix()
	var from, step int64
	gran := "hour"
	switch rng {
	case "24h":
		step, from = 3600, now/3600*3600-23*3600
	case "30d":
		step, gran = 86400, "day"
		from = (now+8*3600)/86400*86400 - 8*3600 - 29*86400
	case "90d":
		step, gran = 86400, "day"
		from = (now+8*3600)/86400*86400 - 8*3600 - 89*86400
	default:
		rng, step, gran = "7d", 86400, "day"
		from = (now+8*3600)/86400*86400 - 8*3600 - 6*86400
	}
	lack := unread()
	buckets, sum := s.httpBuckets(t, from, now+1, step)
	tj := s.targetJSON(t, false)
	runs := []map[string]any{}
	for _, rd := range s.nq.HTTPRecent(t.ID, from, 500) {
		var lat any
		if rd.LatN > 0 {
			lat = math.Round(rd.LatSum / float64(rd.LatN))
		}
		name := "全部节点"
		if rd.OK+rd.Fail > 1 {
			name = fmt.Sprintf("检测 %d 次（%d 次正常）", rd.OK+rd.Fail, rd.OK) // 间隔不到一分钟时，一台一分钟里会测好几次
		}
		runs = append(runs, map[string]any{"checked_at": rd.TS, "success": rd.OK >= rd.Fail && rd.OK > 0, "latency_ms": lat, "node_name": name})
	}
	var all nq.HTTPSum
	for _, x := range s.nq.HTTPSums(t.ID, from, now+1, step) {
		all.Add(x)
	}
	if lacking(w, lack) {
		return
	}
	summary := map[string]any{"total_rounds": all.Obs, "reliable_rounds": all.Obs, "successful_rounds": all.Obs - all.Down - all.Partial, "failed_rounds": all.Down,
		"no_data_rounds": 0, "partial_failure_rounds": all.Partial, "availability_rate": nil, "avg_latency_ms": nil}
	if all.Obs > 0 {
		summary["availability_rate"] = float64(all.OK) / float64(all.Obs) // 口径和按天、按小时的可用率一样
	}
	if all.LatN > 0 {
		summary["avg_latency_ms"] = math.Round(all.LatSum / float64(all.LatN))
	}
	ok(w, map[string]any{"range": rng, "granularity": gran, "bucket_summary": sum, "buckets": buckets, "summary": summary,
		"runs": runs, "latest_by_agent": tj["latest_by_agent"], "http_health": tj["http_health"], "alert_owner": tj["alert_owner"]})
}

// ---------- 系统健康 ----------

func (s *Server) apiNQHealth(w http.ResponseWriter, r *http.Request) {
	now := time.Now()
	// 该上报的探测和真的报上来的。暂停的网页监控、测不了这个目标的节点不算。
	type lane struct{ want, got int }
	var ping, web lane
	var late []string
	lack := unread()
	nodes := s.nqNodes(true)
	targets := s.nq.Targets()
	for _, t := range targets {
		l := &ping
		if t.TestType == "http" {
			if en, has := t.ProbeConfig["enabled"].(bool); has && !en {
				continue
			}
			l = &web
		}
		na, latest := s.nq.NotApplicable(t.ID), s.nq.LatestFor(t.ID)
		for _, n := range nodes {
			if !n.Online || na[n.SID] != "" || !s.nq.Applies(t, n.SID) {
				continue
			}
			l.want++
			if x := latest[n.SID]; x != nil && now.Unix()-x.At <= s.nq.FreshSec() {
				l.got++
			} else if !slices.Contains(late, n.Name) {
				late = append(late, n.Name)
			}
		}
	}
	want, got := ping.want+web.want, ping.got+web.got

	issues, flow := []map[string]any{}, []map[string]any{}
	issue := func(sev, stage, text string) {
		issues = append(issues, map[string]any{"severity": sev, "stage": stage, "text": text})
	}
	lanes := func(chain, label string, l lane) {
		if l.want == 0 {
			return
		}
		st := "ok"
		if l.got < l.want {
			st = "overdue"
		}
		flow = append(flow, map[string]any{"chain": chain, "stage": "report", "label": label, "status": st, "text": fmt.Sprintf("%d / %d 已上报", l.got, l.want)})
	}
	lanes("latency", "延迟与丢包探测", ping)
	lanes("http", "网页检测", web)
	if len(targets) > 0 {
		for _, g := range []struct {
			name, label string
			size        int64
		}{{"5m", "5 分钟汇总", 300}, {"h", "小时汇总", 3600}, {"d", "按天汇总", 86400}} {
			wm := s.nq.Watermark(g.name)
			st := "ok"
			switch {
			case wm == 0:
				st = "idle" // 刚开始监控，还没到第一次汇总
			case now.Unix()-wm > 2*g.size+900:
				st = "overdue"
				issue("warning", "processing", g.label+"没有按时生成，图表里较早的数据可能不全")
			}
			flow = append(flow, map[string]any{"chain": "rollup", "stage": g.name, "label": g.label, "status": st})
		}
	}

	health := map[string]any{"status": "ok", "title": "运行正常", "summary": "所有探测任务都按时上报。"}
	set := func(st, title, sum string) {
		health = map[string]any{"status": st, "title": title, "summary": sum}
	}
	switch {
	case len(targets) == 0:
		set("unknown", "还没有监控目标", "添加监控目标后，这里会显示探测是否正常。")
	case want == 0:
		set("attention", "没有可执行的节点", "当前没有在线节点可以执行探测任务。")
	case got == 0 && now.Sub(s.nt().since()) < time.Duration(s.nq.FreshSec()+60)*time.Second:
		set("attention", "等待首轮结果", "面板刚启动，等待节点上报结果。")
	case got == 0:
		set("critical", "没有收到探测结果", "在线节点都没有上报探测结果。")
		issue("critical", "report", "所有节点最近都没有上报探测结果")
	case got < want:
		set("attention", "部分任务未上报", fmt.Sprintf("%d 项探测里有 %d 项最近没有上报。", want, want-got))
		names := strings.Join(late[:min(len(late), 5)], "、")
		if len(late) > 5 {
			names += fmt.Sprintf(" 等 %d 台", len(late))
		}
		issue("warning", "report", "最近没有上报的节点："+names)
	case len(issues) > 0:
		set("attention", "数据汇总延迟", "探测正常，但历史数据的汇总没有按时完成。")
	}

	// 面板下发给探针的任务（路由检测、流媒体检测、手动诊断），最近 1 小时
	var created, sent, back, running int
	var queue, exec sql.NullFloat64
	_ = s.store.DB.QueryRow(`SELECT COUNT(*),
		COALESCE(SUM(CASE WHEN error='下发到节点失败' THEN 0 ELSE 1 END),0),
		COALESCE(SUM(CASE WHEN status='done' OR (status='failed' AND error<>'下发到节点失败') THEN 1 ELSE 0 END),0),
		COALESCE(SUM(CASE WHEN status IN ('running','canceled') THEN 1 ELSE 0 END),0),
		AVG(started_at-created_at), AVG(CASE WHEN status='done' THEN finished_at-started_at END)
		FROM agent_tasks WHERE created_at>=?`, now.Unix()-3600).Scan(&created, &sent, &back, &running, &queue, &exec)
	var rate, avgQueue, avgExec any
	if n := created - running; n > 0 {
		rate = math.Round(float64(back)/float64(n)*10000) / 10000 // 前端按 0~1 显示百分比
	}
	if created > 0 && queue.Valid {
		avgQueue = queue.Float64
	}
	if exec.Valid {
		avgExec = math.Round(exec.Float64*10) / 10
	}
	if lacking(w, lack) { // 节点没读出来，不能说成没有节点在探测
		return
	}
	okMsg(w, "获取当前系统健康成功", map[string]any{"asOf": now.UTC().Format(time.RFC3339), "health": health,
		"metrics":  map[string]any{"window": "1h", "reportSuccessRate": rate, "avgQueueSec": avgQueue, "avgExecutionSec": avgExec},
		"taskFlow": map[string]any{"window": "1h", "created": created, "dispatched": sent, "reported": back},
		"issues":   issues, "dataFlow": flow})
}
