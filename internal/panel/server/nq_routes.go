package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net"
	"net/http"
	"strings"
	"syscall"
	"time"

	"nodelux/web"
)

var (
	targetCatalog   = mustTemplate("target-catalog.json")
	mtrPresets      = mustTemplate("mtr-presets.json")
	streamingGroups = mustTemplate("streaming-groups.json")
)

func mustTemplate(name string) []byte {
	b, err := fs.ReadFile(web.Templates, "templates/"+name)
	if err != nil {
		panic(err)
	}
	return b
}

func readBody(r *http.Request) ([]byte, error) {
	return io.ReadAll(io.LimitReader(r.Body, 1<<20))
}

func (s *Server) nqPublicRoutes(m *http.ServeMux) {
	m.HandleFunc("GET /api/network-quality/nodes-overview", s.apiNQOverview)
	m.HandleFunc("POST /api/monitor/batch-network-summary", s.apiBatchNetworkSummary)
	m.HandleFunc("GET /api/monitor/targets", s.apiMonitorTargets)
	m.HandleFunc("GET /api/monitor/data", s.apiMonitorData)
	m.HandleFunc("GET /api/monitor/nodes", s.apiMonitorNodes)
	m.HandleFunc("GET /api/service-status", s.apiServiceStatus)
	m.HandleFunc("GET /api/service-status/services/{key}", s.apiServiceDetail)
	m.HandleFunc("GET /api/servers/{sid}/ip-info", s.apiIPInfo)
	m.HandleFunc("GET /api/network-quality/target/{id}", s.apiLegacyTarget)
	m.HandleFunc("GET /api/wallpaper-proxy", s.apiWallpaperProxy)
	m.HandleFunc("POST /api/stats/batch-traffic", s.apiBatchTraffic)
	// 经典页依赖：个性化设置（取页面内置的那份）
	m.HandleFunc("GET /api/personalization-settings", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, map[string]any{"code": 1, "msg": "获取设置成功", "data": s.personalization()})
	})
}

// 路由检测（MTR）、流媒体检测的部分接口：没配置时返回"未配置"的真实结构，页面不报错。
func (s *Server) mtrStubRoutes(a func(string, http.HandlerFunc)) {
	a("GET /api/admin/v1/mtr/nodes", func(w http.ResponseWriter, r *http.Request) {
		items := []map[string]any{}
		polNames := map[string]string{}
		for _, p := range s.mtrPolicies() {
			polNames[p.ID] = p.Name
		}
		onlyPol := r.URL.Query().Get("policyId")
		for _, n := range s.nqNodes(true) {
			tags := []string{}
			for _, t := range n.v.Tags {
				tags = append(tags, safeText(t.Name))
			}
			scs := s.mtrSchedules(n.SID)
			en, standalone := 0, 0
			pols := []map[string]any{}
			seenPol := map[string]bool{}
			for _, sc := range scs {
				if sc.Enabled {
					en++
				}
				if sc.PolicyID == "" {
					standalone++
				} else if !seenPol[sc.PolicyID] {
					seenPol[sc.PolicyID] = true
					pols = append(pols, map[string]any{"id": sc.PolicyID, "name": polNames[sc.PolicyID]})
				}
			}
			if onlyPol != "" && !seenPol[onlyPol] {
				continue
			}
			state, attn := "unconfigured", []string{"unconfigured"}
			switch {
			case len(scs) > 0 && en == len(scs):
				state, attn = "enabled", []string{}
			case len(scs) > 0 && en == 0:
				state, attn = "paused", []string{}
			case len(scs) > 0:
				state, attn = "mixed", []string{}
			}
			sup, _ := s.taskSupport(n.v)
			result := map[string]any{"lastOutcome": "unknown", "observedAt": nil, "source": nil, "reason": "no_result"}
			var lastAt any
			if ss := s.snaps(`sid=? ORDER BY created_at DESC LIMIT 1`, n.SID); len(ss) > 0 {
				oc := "complete"
				if !ss[0].Reached {
					oc = "partial"
				}
				lastAt = ss[0].CreatedAt
				result = map[string]any{"lastOutcome": oc, "observedAt": lastAt, "source": ss[0].Trigger, "reason": nil, "endpointConfirmed": ss[0].Reached, "eligible": true}
			}
			items = append(items, map[string]any{"sid": n.SID, "name": n.Name, "groupNames": []string{n.Group}, "tags": tags, "mode": "active",
				"policies": pols, "standaloneScheduleCount": standalone, "carriers": []any{}, "scheduleCount": len(scs), "enabledCount": en,
				"configurationState": state, "executionSummary": map[string]any{"state": "idle", "manualBusy": false, "slotBusy": false, "observedSince": nil},
				"resultSummary": result, "lastAttemptAt": lastAt, "lastResultAt": lastAt, "nextRunAt": nil, "attentionReasons": attn,
				"ipv6": map[string]any{"network": n.v.IPv6 != "", "agentSupport": sup}})
		}
		now := time.Now().UTC().Format(time.RFC3339)
		okMsg(w, "获取 MTR 节点摘要成功", map[string]any{"items": items, "total": len(items), "page": 1, "pageSize": 25, "asOf": now,
			"schedulerHealth": map[string]any{"running": true, "paused": false, "inFlight": false, "state": "running", "queueRecoveryState": "not_required",
				"lastTickAt": now, "lastErrorAt": nil, "updatedAt": now, "dueCount": 0, "backlogLagSec": 0}})
	})
	a("POST /api/servers/{sid}/ip-location/refresh", s.apiIPRefresh)
	a("GET /api/admin/v1/notification/alert-events", s.apiAlertEvents) // 网络质量详情弹框里的告警标记
}

// apiMonitorNodes 可执行探测的节点（后台新建监控时选择节点用；访客返回空）。
func (s *Server) apiMonitorNodes(w http.ResponseWriter, r *http.Request) {
	out := []map[string]any{}
	if s.currentSession(r) == nil {
		ok(w, out)
		return
	}
	for _, n := range s.nqNodes(true) {
		tags := []string{}
		for _, t := range n.v.Tags {
			tags = append(tags, safeText(t.Name))
		}
		gid := "default"
		if len(n.v.GroupIDs) > 0 {
			gid = n.v.GroupIDs[0]
		}
		out = append(out, map[string]any{"id": n.SID, "sid": n.SID, "name": safeText(n.Name), "group_id": gid, "group_ids": n.v.GroupIDs,
			"tags": tags, "country": n.Country, "region": countryZh[n.Country], "status": n.v.Status, "online": n.Online})
	}
	ok(w, out)
}

var wpSem = make(chan struct{}, 2) // 同时最多下载 2 张，防止没缓存时被大量请求撑大内存

// apiWallpaperProxy 背景图中转：只转发站点个性化里设定的那几张图（防止被当成任意网址代理），结果缓存在内存里。
func (s *Server) apiWallpaperProxy(w http.ResponseWriter, r *http.Request) {
	u := r.URL.Query().Get("u")
	saved := s.wallpaperAllowed()[u] // 只代理个性化配置里原样出现的地址（精确匹配，不接受前缀/子串）
	client := wallpaperClient
	if !saved && strings.HasPrefix(u, "https://") && !demoEnabled() && s.currentSession(r) != nil {
		saved, client = true, wallpaperTryClient // 管理员保存前要能预览和测试链接，只连公网地址
	}
	if !saved {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	s.wpMu.Lock()
	c := s.wpCache[u]
	s.wpMu.Unlock()
	if c == nil {
		ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
		defer cancel()
		select {
		case wpSem <- struct{}{}:
			defer func() { <-wpSem }()
		case <-ctx.Done():
			http.Error(w, "busy", http.StatusServiceUnavailable)
			return
		}
		s.wpMu.Lock()
		c = s.wpCache[u] // 排队期间可能已经下载好了
		s.wpMu.Unlock()
	}
	if c == nil {
		ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
		defer cancel()
		req, err := http.NewRequestWithContext(ctx, "GET", u, nil)
		if err != nil {
			http.Error(w, "upstream", http.StatusBadGateway)
			return
		}
		req.Header.Set("User-Agent", "Mozilla/5.0 Nodelux")
		resp, err := client.Do(req)
		if err != nil {
			http.Error(w, "upstream", http.StatusBadGateway)
			return
		}
		defer resp.Body.Close()
		ct := resp.Header.Get("Content-Type")
		if resp.StatusCode != 200 || !(strings.HasPrefix(ct, "image/") || strings.HasPrefix(ct, "video/")) {
			http.Error(w, "upstream", http.StatusBadGateway)
			return
		}
		b, err := io.ReadAll(io.LimitReader(resp.Body, 30<<20))
		if err != nil {
			http.Error(w, "upstream", http.StatusBadGateway)
			return
		}
		c = &wpEntry{ct: ct, b: b}
		s.wpMu.Lock()
		s.wpCache[u] = c
		s.wpMu.Unlock()
	}
	h := w.Header()
	h.Set("Content-Type", c.ct)
	h.Set("Cache-Control", "public, max-age=86400")
	h.Set("X-Content-Type-Options", "nosniff")
	_, _ = w.Write(c.b)
}

// wallpaperTryClient 试新地址用：解析到内网的一律不连。
var wallpaperTryClient = &http.Client{CheckRedirect: wallpaperClient.CheckRedirect, Transport: &http.Transport{
	DialContext: (&net.Dialer{Timeout: 10 * time.Second, Control: func(_, addr string, _ syscall.RawConn) error {
		if h, _, err := net.SplitHostPort(addr); err != nil || !isPublicIP(h) {
			return errors.New("只能连公网地址")
		}
		return nil
	}}).DialContext}}

// wallpaperClient 跳转也只允许 https，最多 3 次。
var wallpaperClient = &http.Client{CheckRedirect: func(req *http.Request, via []*http.Request) error {
	if len(via) >= 3 || req.URL.Scheme != "https" {
		return http.ErrUseLastResponse
	}
	return nil
}}

// wallpaperAllowed 从个性化 JSON 里收集所有 https 地址。
func (s *Server) wallpaperAllowed() map[string]bool {
	s.wpMu.Lock()
	defer s.wpMu.Unlock()
	if s.wpAllow != nil {
		return s.wpAllow
	}
	s.wpAllow = map[string]bool{}
	var walk func(v any)
	walk = func(v any) {
		switch x := v.(type) {
		case string:
			if strings.HasPrefix(x, "https://") {
				s.wpAllow[x] = true
			}
		case []any:
			for _, e := range x {
				walk(e)
			}
		case map[string]any:
			for _, e := range x {
				walk(e)
			}
		}
	}
	var v any
	_ = json.Unmarshal(s.nqPers, &v)
	walk(v)
	return s.wpAllow
}

type wpEntry struct {
	ct string
	b  []byte
}

// apiBatchTraffic 经典首页卡片的流量数据：本周期 / 今日。
func (s *Server) apiBatchTraffic(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ServerIDs []string `json:"serverIds"`
	}
	b, _ := readBody(r)
	if json.Unmarshal(b, &body) != nil || len(body.ServerIDs) == 0 {
		writeJSON(w, 400, map[string]any{"success": false, "message": "请提供有效的服务器ID数组", "data": map[string]any{}})
		return
	}
	body.ServerIDs = uniqIDs(body.ServerIDs, 1000)
	frame := s.buildFrame(s.currentSession(r) != nil, false)
	nodes, _ := frame["data"].(map[string]any)
	out := map[string]any{}
	invalid := 0
	for _, id := range body.ServerIDs {
		n, okN := nodes[id].(map[string]any)
		if !okN {
			invalid++
			continue
		}
		ts, _ := n["traffic_stats"].(map[string]any)
		out[id] = map[string]any{"monthly": ts, "period": ts, "today": map[string]any{"used": ts["today_used"]}}
	}
	writeJSON(w, 200, map[string]any{"success": true, "data": out, "summary": map[string]any{"requestedServers": len(body.ServerIDs),
		"serversWithData": len(out), "invalidServers": invalid, "timestamp": time.Now().UnixMilli()}})
}
