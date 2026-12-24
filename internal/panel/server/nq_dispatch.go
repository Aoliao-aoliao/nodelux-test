package server

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"slices"
	"sort"
	"sync"
	"time"

	"nodelux/internal/panel/nq"
	"nodelux/internal/protocol"
)

// ---------- 给探针下发探测任务 ----------

// probeConfigFor 节点应该执行的任务。
func (s *Server) probeConfigFor(sid string) protocol.ProbeConfig {
	sc := s.nq.Schedule()
	cc := s.nq.Concurrency()
	cfg := protocol.ProbeConfig{IntervalSec: sc.IntervalSec, Count: sc.ProbeCount, TimeoutSec: sc.ProbeTimeoutSec,
		GapMs: sc.ProbeIntervalMs, Concurrency: cc.MaxPerNode, Tasks: []protocol.ProbeTask{}}
	v, err := s.store.Server(sid)
	if err != nil || v.Status == 0 {
		return cfg
	}
	for _, t := range s.nq.Targets() {
		if !s.nq.Applies(t, sid) {
			continue
		}
		switch t.TestType {
		case "tcping", "ping":
			cfg.Tasks = append(cfg.Tasks, protocol.ProbeTask{ID: t.ID, Type: t.TestType, Host: t.Host, Port: t.Port, Family: t.AddressFamily})
		case "http":
			if en, okE := t.ProbeConfig["enabled"].(bool); okE && !en {
				continue
			}
			cfg.Tasks = append(cfg.Tasks, httpTask(t.ID, t.ProbeConfig, t.AddressFamily))
		}
	}
	return cfg
}

// pushProbes 把最新任务发给某个（或全部）在线探针。
func (s *Server) pushProbes(sid string) {
	send := func(id string) {
		a := s.agent(id)
		if a == nil {
			return
		}
		lack := unread()
		cfg := s.probeConfigFor(id)
		if lack() { // 没读到节点时任务是空的，发过去这台会停掉全部探测：先不发，过一会儿再来
			time.AfterFunc(10*time.Second, func() { s.pushProbes(id) })
			return
		}
		_ = a.Send("probes", cfg)
	}
	if sid != "" {
		send(sid)
		return
	}
	s.agentsMu.Lock()
	ids := make([]string, 0, len(s.agents))
	for id := range s.agents {
		ids = append(ids, id)
	}
	s.agentsMu.Unlock()
	for _, id := range ids {
		send(id)
	}
}

func (s *Server) agent(sid string) *agentConn {
	s.agentsMu.Lock()
	defer s.agentsMu.Unlock()
	return s.agents[sid]
}

func (s *Server) setAgent(sid string, a *agentConn) {
	s.agentsMu.Lock()
	defer s.agentsMu.Unlock()
	if a == nil {
		delete(s.agents, sid)
	} else {
		s.agents[sid] = a
	}
}

// dropAgent 连接断开时拿掉它；已经被这台节点的新连接顶替的不动，返回 false。
// 核对和删除在同一次加锁里做：分开做的话，新连接正好夹在中间接进来，会被当成旧的删掉，页面上就一直显示离线。
func (s *Server) dropAgent(sid string, a *agentConn) bool {
	s.agentsMu.Lock()
	defer s.agentsMu.Unlock()
	if s.agents[sid] != a {
		return false
	}
	delete(s.agents, sid)
	return true
}

// ---------- 立即测试：等探针回传 ----------

type pendingRuns struct {
	mu sync.Mutex
	m  map[string]chan protocol.ProbeResult
}

func (s *Server) runProbe(ctx context.Context, sid string, task protocol.ProbeTask, count int) (protocol.ProbeResult, error) {
	a := s.agent(sid)
	if a == nil {
		return protocol.ProbeResult{}, errors.New("agent offline")
	}
	id := randHex(8)
	ch := make(chan protocol.ProbeResult, 1)
	s.runs.mu.Lock()
	s.runs.m[id] = ch
	s.runs.mu.Unlock()
	defer func() {
		s.runs.mu.Lock()
		delete(s.runs.m, id)
		s.runs.mu.Unlock()
	}()
	if err := a.Send("probe_run", protocol.ProbeRun{ReqID: id, Task: task, Count: count}); err != nil {
		return protocol.ProbeResult{}, err
	}
	select {
	case res := <-ch:
		return res, nil
	case <-ctx.Done():
		return protocol.ProbeResult{}, ctx.Err()
	}
}

func (s *Server) probeRunResult(raw json.RawMessage) {
	var r protocol.ProbeRunResult
	if json.Unmarshal(raw, &r) != nil {
		return
	}
	s.runs.mu.Lock()
	ch := s.runs.m[r.ReqID]
	s.runs.mu.Unlock()
	if ch != nil {
		select {
		case ch <- r.Result:
		default:
		}
	}
}

// ---------- 服务状态（HTTP 监控的公开页） ----------

func (s *Server) publicServices() []*nq.Target {
	var out []*nq.Target
	for _, t := range s.nq.Targets() {
		if t.TestType == "http" && t.PublicStatusKey != "" && guestTarget(t) {
			out = append(out, t)
		}
	}
	return out
}

// guestTarget 访客能不能看到这个目标：HTTP 监控要打开了「在公开状态页展示」。
func guestTarget(t *nq.Target) bool {
	on, _ := t.ProbeConfig["publicStatusEnabled"].(bool)
	return t.TestType != "http" || on
}

// guestTargets 按节点查监控数据的接口用：「服务状态」只给管理员看时，网页监控在这里也不给访客，不然换个地址就查到了。
func (s *Server) guestTargets() func(*nq.Target) bool {
	hide := s.adminOnly("/service-status")
	return func(t *nq.Target) bool { return guestTarget(t) && !(hide && t.TestType == "http") }
}

var stateLabels = map[string][2]string{
	"operational": {"运行正常", "最近一轮可靠观测正常"},
	"degraded":    {"部分异常", "最近一轮部分节点访问失败"},
	"outage":      {"服务中断", "最近一轮所有节点都无法访问"},
	"unknown":     {"暂无数据", "等待首轮观测结果"},
	"paused":      {"已暂停监测", "管理员暂停了这项监测"},
	"offline":     {"监测节点离线", "监测节点恢复连接后继续"},
}

// serviceCurrent 服务现在的状态，以及给访客看的说法（stateLabels 的键）：没有结果时分清是暂停了、节点离线还是刚建好。
func (s *Server) serviceCurrent(t *nq.Target) (state, label string, checked, lat any) {
	if en, okE := t.ProbeConfig["enabled"].(bool); okE && !en {
		return "unknown", "paused", nil, nil
	}
	tj := s.targetJSON(t, false)
	switch tj["result_status"] {
	case "online":
		return "operational", "operational", tj["checked_at"], numOrNilAny(tj["latest_avg_time"])
	case "warning":
		return "degraded", "degraded", tj["checked_at"], numOrNilAny(tj["latest_avg_time"])
	case "offline":
		return "outage", "outage", tj["checked_at"], nil
	}
	if tj["has_runtime_nodes"] == false {
		return "unknown", "offline", nil, nil
	}
	return "unknown", "unknown", nil, nil
}

func numOrNilAny(v any) any {
	if f, okF := v.(float64); okF {
		return math.Round(f)
	}
	return nil
}

func dayStart(ts int64) int64 { return (ts+8*3600)/86400*86400 - 8*3600 }

func (s *Server) serviceJSON(t *nq.Target, withHistory bool) map[string]any {
	state, label, checked, lat := s.serviceCurrent(t)
	now := time.Now().Unix()
	from := dayStart(now) - 89*86400
	buckets, sum := s.httpBuckets(t, from, now+1, 86400)
	m := map[string]any{"public_key": t.PublicStatusKey, "name": t.Name, "description": t.Description, "state": state,
		"state_label": stateLabels[label][0], "state_message": stateLabels[label][1], "checked_at": checked, "latency_ms": lat,
		"availability_90d": sum["availability"], "coverage_90d": sum["coverage"], "avg_latency_90d": sum["avg_latency_ms"]}
	if withHistory {
		h := make([]map[string]any, 0, len(buckets))
		for _, b := range buckets {
			h = append(h, map[string]any{"start_at": b["start_at"], "state": b["state"], "quality": b["quality"],
				"availability": b["availability"], "coverage": b["coverage"], "avg_latency_ms": b["avg_latency_ms"]})
		}
		m["history"] = h
	}
	return m
}

// serviceIncidents 一个服务最近 90 天的故障，新的在前。5 分钟内恢复的标成短暂波动；刚开始失败、还不满 5 分钟的先不列。
func (s *Server) serviceIncidents(t *nq.Target, state string, now int64) []map[string]any {
	out := []map[string]any{}
	downs := s.nq.HTTPDowns(t.ID, now)
	slices.Reverse(downs)
	for _, d := range downs[:min(len(downs), 1000)] {
		end, status := d.End, "resolved"
		if end == 0 && state == "operational" { // 刚恢复，恢复的那一轮还没算进记录
			end = min(now, d.Last+max(60, s.nq.Interval()))
		}
		var resolved any = end
		if end == 0 {
			end, status, resolved = now, "ongoing", nil
			if end-d.Start < 300 {
				continue
			}
		}
		out = append(out, map[string]any{"public_key": t.PublicStatusKey, "service_name": t.Name, "status": status, "started_at": d.Start,
			"resolved_at": resolved, "duration_seconds": end - d.Start, "brief": status == "resolved" && end-d.Start < 300, "data_lost": d.Lost})
	}
	return out
}

// pickIncidents 总览页用：还没恢复的里故障最久的单独放最上面，其余的（30 天内、满 5 分钟的）按时间倒着排。
func pickIncidents(all []map[string]any, now int64) (current map[string]any, recent []map[string]any, active int) {
	recent = []map[string]any{}
	at := func(m map[string]any) int64 { return m["started_at"].(int64) }
	for _, x := range all {
		if x["status"] == "ongoing" {
			active++
			if current == nil || at(x) < at(current) {
				x, current = current, x
			}
		} else if x["brief"] == true || x["resolved_at"].(int64) < now-30*86400 {
			continue
		}
		if x != nil {
			recent = append(recent, x)
		}
	}
	sort.SliceStable(recent, func(i, j int) bool { return at(recent[i]) > at(recent[j]) })
	return
}

func (s *Server) apiServiceStatus(w http.ResponseWriter, r *http.Request) {
	lack := unread()
	svcs := s.publicServices()
	now := time.Now().Unix()
	list, incidents := []map[string]any{}, []map[string]any{}
	counts := map[string]int{}
	var avail, cov []float64
	for _, t := range svcs {
		j := s.serviceJSON(t, true)
		counts[j["state"].(string)]++
		incidents = append(incidents, s.serviceIncidents(t, j["state"].(string), now)...)
		if a, okA := j["availability_90d"].(float64); okA {
			avail = append(avail, a)
		}
		if c, okC := j["coverage_90d"].(float64); okC {
			cov = append(cov, c)
		}
		list = append(list, j)
	}
	overall := map[string]any{"state": "operational", "title": "所有服务运行正常", "message": "最近一轮可靠观测正常"}
	switch {
	case len(svcs) == 0:
		overall = map[string]any{"state": "unknown", "title": "暂无公开服务", "message": "管理员尚未公开 HTTP 监控目标。"}
	case counts["outage"] > 0:
		overall = map[string]any{"state": "outage", "title": "部分服务中断", "message": "有服务在最近一轮观测中无法访问"}
	case counts["degraded"] > 0:
		overall = map[string]any{"state": "degraded", "title": "部分服务异常", "message": "有服务在最近一轮观测中部分节点访问失败"}
	case counts["unknown"] == len(svcs):
		overall = map[string]any{"state": "unknown", "title": list[0]["state_label"], "message": list[0]["state_message"]}
		if slices.ContainsFunc(list, func(j map[string]any) bool { return j["state_label"] != overall["title"] }) { // 原因不一样，逐个看各自的说明
			overall["title"], overall["message"] = "暂无数据", "各项服务都没有新的观测结果"
		}
	case counts["unknown"] > 0:
		overall["title"], overall["message"] = "已检测的服务运行正常", "有服务还没有观测结果"
	}
	current, recent, active := pickIncidents(incidents, now)
	site := s.site().Name
	if lacking(w, lack) {
		return
	}
	ok(w, map[string]any{"site": map[string]any{"name": site}, "generated_at": now, "interval_sec": s.nq.Schedule().IntervalSec,
		"overall": overall,
		"summary": map[string]any{"total_services": len(svcs), "operational_services": counts["operational"], "degraded_services": counts["degraded"],
			"outage_services": counts["outage"], "unknown_services": counts["unknown"], "active_incidents": active,
			"availability_90d": numOrNil(avgOf(avail), r2), "coverage_90d": numOrNil(avgOf(cov), r2)},
		"services": list, "current_incident": current, "recent_incidents": recent[:min(len(recent), 5)], "recent_incident_total": len(recent)})
}

func (s *Server) apiServiceDetail(w http.ResponseWriter, r *http.Request) {
	key := r.PathValue("key")
	var t *nq.Target
	for _, x := range s.publicServices() {
		if x.PublicStatusKey == key {
			t = x
		}
	}
	if t == nil {
		fail(w, 404, "NOT_FOUND", "服务不存在")
		return
	}
	rng := r.URL.Query().Get("range")
	lack := unread()
	now := time.Now().Unix()
	var from, step int64
	gran := "day"
	switch rng {
	case "24h":
		step, gran, from = 3600, "hour", now/3600*3600-23*3600
	case "30d":
		step, from = 86400, dayStart(now)-29*86400
	case "90d":
		step, from = 86400, dayStart(now)-89*86400
	default:
		rng, step, gran, from = "7d", 3600, "hour", now/3600*3600-167*3600
	}
	buckets, sum := s.httpBuckets(t, from, now+1, step)
	svc := s.serviceJSON(t, false)
	hasData := svc["availability_90d"] != nil
	delete(svc, "availability_90d")
	delete(svc, "coverage_90d")
	delete(svc, "avg_latency_90d")
	incidents := s.serviceIncidents(t, svc["state"].(string), now)
	if lacking(w, lack) {
		return
	}
	ok(w, map[string]any{"generated_at": now, "range": rng, "granularity": gran, "service": svc, "summary": sum, "history": buckets,
		"incidents": incidents, "has_data": hasData})
}
