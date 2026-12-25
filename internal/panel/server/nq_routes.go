package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"time"

	"nodelux/internal/panel/store"
	"nodelux/web"
)

var (
	targetCatalog = mustTemplate("target-catalog.json")
	mtrPresets    = mustTemplate("mtr-presets.json")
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

func (s *Server) nqOverviewCached() http.HandlerFunc {
	return s.cached(s.apiNQOverview, "view", "timeRange", "end", "sid", "sids", "fields", "granularity", "charts", "maxPoints", "series", "include", "groupId", "region", "status", "q")
}

func (s *Server) nqPublicRoutes(m *http.ServeMux) {
	m.HandleFunc("GET /api/network-quality/nodes-overview", s.nqOverviewCached())
	m.HandleFunc("POST /api/monitor/batch-network-summary", s.cached(s.apiBatchNetworkSummary))
	m.HandleFunc("GET /api/monitor/targets", s.apiMonitorTargets)
	m.HandleFunc("GET /api/monitor/data", s.cached(s.apiMonitorData, "node_id", "target_id", "time_range", "granularity", "include_external"))
	m.HandleFunc("GET /api/monitor/nodes", s.apiMonitorNodes)
	m.HandleFunc("GET /api/service-status", s.cached(s.apiServiceStatus))
	m.HandleFunc("GET /api/service-status/services/{key}", s.cached(s.apiServiceDetail, "range"))
	m.HandleFunc("GET /api/servers/{sid}/ip-info", s.apiIPInfo)
	m.HandleFunc("GET /api/network-quality/target/{id}", s.cached(s.apiLegacyTarget, "sid", "timeRange", "granularity", "full"))
	m.HandleFunc("GET /api/wallpaper-proxy", s.apiWallpaperProxy)
	m.HandleFunc("POST /api/stats/batch-traffic", s.apiBatchTraffic)
}

// 路由检测（MTR）、流媒体检测的部分接口：没配置时返回"未配置"的真实结构，页面不报错。
func (s *Server) mtrStubRoutes(a func(string, http.HandlerFunc)) {
	a("GET /api/admin/v1/mtr/nodes", func(w http.ResponseWriter, r *http.Request) {
		lack := unread()
		items := []map[string]any{}
		polNames := map[string]string{}
		for _, p := range s.mtrPolicies() {
			polNames[p.ID] = p.Name
		}
		q := r.URL.Query()
		onlyPol, onlyGroup, onlyState := q.Get("policyId"), q.Get("groupId"), q.Get("state")
		find, host := strings.ToLower(strings.TrimSpace(q.Get("search"))), strings.ToLower(strings.TrimSpace(q.Get("targetHost")))
		miss := map[string]bool{} // 最近一次检测没到达目标的节点
		if rows, err := s.store.DB.Query(`SELECT m.sid FROM mtr_snapshots m JOIN (SELECT sid,MAX(created_at) AS at FROM mtr_snapshots GROUP BY sid) x ON x.sid=m.sid AND x.at=m.created_at WHERE m.reached=0`); err == nil {
			for rows.Next() {
				var sid string
				if rows.Scan(&sid) == nil {
					miss[sid] = true
				}
			}
			_ = rows.Close()
		}
		names := s.groupNames()
		for _, n := range s.nqNodes(true) {
			if onlyGroup != "" && !slices.Contains(n.v.GroupIDs, onlyGroup) && !(onlyGroup == "default" && len(n.v.GroupIDs) == 0) {
				continue
			}
			tags := []string{}
			for _, t := range n.v.Tags {
				tags = append(tags, safeText(t.Name))
			}
			inGroups := []string{} // 一台可以同时在几个分组里，都要写出来、都搜得到
			for _, id := range n.v.GroupIDs {
				if x := names[id]; x != "" {
					inGroups = append(inGroups, x)
				}
			}
			if len(inGroups) == 0 {
				inGroups = append(inGroups, n.Group)
			}
			scs := s.mtrSchedules(n.SID)
			hosts := []string{}
			for _, sc := range scs {
				hosts = append(hosts, strings.ToLower(sc.TargetHost))
			}
			if host != "" && !strings.Contains(strings.Join(hosts, "\n"), host) {
				continue
			}
			if find != "" && !strings.Contains(strings.ToLower(n.Name+"\n"+n.SID+"\n"+strings.Join(inGroups, "\n")+"\n"+strings.Join(tags, "\n"))+"\n"+strings.Join(hosts, "\n"), find) {
				continue
			}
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
			if onlyPol == "__standalone__" && standalone == 0 || onlyPol != "" && onlyPol != "__standalone__" && !seenPol[onlyPol] {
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
			if slices.ContainsFunc(scs, func(sc *mtrSchedule) bool { return sc.Enabled && sc.LastError != "" }) {
				attn = append(attn, "agent_error")
			}
			if en > 0 { // 有启用的计划却测不了，或最近一次没测通
				switch {
				case !n.Online:
					attn = append(attn, "control_plane_offline")
				case !sup:
					attn = append(attn, "agent_upgrade_required")
				}
				if miss[n.SID] {
					attn = append(attn, "endpoint_unconfirmed")
				}
			}
			if onlyState == "attention" && len(attn) == 0 || onlyState != "" && onlyState != "all" && onlyState != "attention" && onlyState != state {
				continue
			}
			items = append(items, map[string]any{"sid": n.SID, "name": n.Name, "groupNames": inGroups, "tags": tags, "mode": "active",
				"policies": pols, "standaloneScheduleCount": standalone, "carriers": []any{}, "scheduleCount": len(scs), "enabledCount": en,
				"configurationState": state, "executionSummary": map[string]any{"state": "idle", "manualBusy": false, "slotBusy": false, "observedSince": nil},
				"nextRunAt": nil, "attentionReasons": attn,
				"ipv6": map[string]any{"network": n.v.IPv6 != "", "agentSupport": sup}})
		}
		total := len(items)
		page, size := pageArgs(r)
		page = min(page, max(1, (total+size-1)/size))
		items = items[min(total, (page-1)*size):min(total, page*size)]
		for _, it := range items { // 只查这一页的最近结果
			result := map[string]any{"lastOutcome": "unknown", "observedAt": nil, "source": nil, "reason": "no_result"}
			var lastAt any
			if ss := s.snaps(`sid=? ORDER BY created_at DESC LIMIT 1`, it["sid"]); len(ss) > 0 {
				oc := "complete"
				if !ss[0].Reached {
					oc = "partial"
				}
				lastAt = ss[0].CreatedAt
				result = map[string]any{"lastOutcome": oc, "observedAt": lastAt, "source": ss[0].Trigger, "reason": nilIfEmpty(snapWhy(ss[0])), "endpointConfirmed": ss[0].Reached, "eligible": true}
			}
			s.routeProblem(it["sid"].(string), result)
			it["resultSummary"], it["lastAttemptAt"], it["lastResultAt"] = result, lastAt, lastAt
		}
		now := time.Now()
		health := s.mtrSchedulerHealth(now.Unix())
		if lacking(w, lack) {
			return
		}
		okMsg(w, "获取 MTR 节点摘要成功", map[string]any{"items": items, "total": total, "page": page, "pageSize": size,
			"asOf": now.UTC().Format(time.RFC3339), "schedulerHealth": health})
	})
	a("POST /api/servers/{sid}/ip-location/refresh", s.apiIPRefresh)
	a("GET /api/admin/v1/notification/alert-events", s.apiAlertEvents) // 网络质量详情弹框里的告警标记
}

// routeProblem 把「为什么没测成」写进一台节点的最近结果：全部计划都没测成才算失败。
func (s *Server) routeProblem(sid string, result map[string]any) {
	on, bad, at, why := 0, 0, int64(0), ""
	for _, sc := range s.mtrSchedules(sid) {
		if !sc.Enabled {
			continue
		}
		on++
		if sc.LastError != "" {
			bad, at, why = bad+1, max(at, sc.LastRunAt), mtrWhy(sc.LastError)
		}
	}
	switch v, err := s.store.Server(sid); {
	case bad > 0:
		if result["reason"] = why; bad == on {
			result["lastOutcome"], result["observedAt"] = "failed", at
		}
	case on > 0 && err == nil && result["observedAt"] == nil: // 一次都没测过：离线、探针版本太旧
		if _, w := s.taskSupport(v); w != "" {
			result["reason"] = w
		}
	}
}

// nodeAddr 节点能被别人连到的地址：填了主机地址就用它，没填就用探针报上来的公网 IP。
func (s *Server) nodeAddr(v *store.Server) string {
	p, _ := s.nodePublicIP(v.SID)
	for _, h := range []string{v.Host, p.V4, v.IPv6, p.V6} {
		if h = strings.Trim(strings.TrimSpace(h), "[]"); h != "" {
			return h
		}
	}
	return ""
}

// apiMonitorNodes 可执行探测的节点（后台新建监控时选择节点用；访客返回空）。
func (s *Server) apiMonitorNodes(w http.ResponseWriter, r *http.Request) {
	lack := unread()
	out := []map[string]any{}
	if s.currentSession(r) == nil {
		if !lacking(w, lack) {
			ok(w, out)
		}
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
			"host": s.nodeAddr(n.v), "tags": tags, "country": n.Country, "region": countryZh[n.Country], "status": n.v.Status, "online": n.Online, "windows": n.v.Platform == "windows"})
	}
	if !lacking(w, lack) {
		ok(w, out)
	}
}

var wpSem = make(chan struct{}, 2) // 同时最多下载 2 张，防止没缓存时被大量请求拖住

const wpMaxBytes = 60 << 20

type wpEntry struct {
	ct, file string
	at       time.Time
}

// apiWallpaperProxy 背景图中转：只转发站点个性化里设定的那几张图（防止被当成任意网址代理），下载后放在数据目录的 cache 里。
func (s *Server) apiWallpaperProxy(w http.ResponseWriter, r *http.Request) {
	u := r.URL.Query().Get("u")
	random, saved := s.wallpaperAllowed()[u] // 只代理个性化配置里原样出现的地址（精确匹配，不接受前缀/子串）
	client := wallpaperClient
	if !saved && (strings.HasPrefix(u, "https://") || strings.HasPrefix(u, "http://")) && !demoEnabled() && s.currentSession(r) != nil {
		saved, client = true, wallpaperTryClient // 管理员保存前要能预览和测试链接，只连公网地址
		random = r.URL.Query().Get("mode") == "random-api"
	}
	if !saved {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	cached := func() *wpEntry {
		s.wpMu.Lock()
		defer s.wpMu.Unlock()
		if c := s.wpCache[u]; c != nil && !(random && time.Since(c.at) > time.Minute) { // 随机图接口：最多一分钟换一张
			return c
		}
		return nil
	}
	c := cached()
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
		if c = cached(); c == nil { // 排队期间可能已经下载好了
			var err error
			if c, err = s.fetchWallpaper(ctx, client, u); err != nil {
				s.log.Warn("壁纸没取到", "err", err)
				http.Error(w, "upstream", http.StatusFailedDependency) // 502、504 会被 Cloudflare 换成它自己的错误页
				return
			}
		}
	}
	f, err := os.Open(c.file)
	if err != nil {
		s.wpMu.Lock()
		delete(s.wpCache, u) // 文件被清掉了：下次重新下载
		s.wpMu.Unlock()
		http.Error(w, "upstream", http.StatusFailedDependency)
		return
	}
	defer f.Close()
	h := w.Header()
	h.Set("Content-Type", c.ct)
	h.Set("Cache-Control", "public, max-age=86400")
	if random {
		h.Set("Cache-Control", "no-store")
	}
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Content-Security-Policy", "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox") // 直接打开这个地址时，里面的脚本不能以面板的身份运行
	http.ServeContent(w, r, "", c.at, f)                                                                                               // 支持分段读取，苹果设备放视频壁纸要用
}

func (s *Server) fetchWallpaper(ctx context.Context, client *http.Client, u string) (*wpEntry, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", u, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 Nodelux")
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	ct, _, _ := mime.ParseMediaType(resp.Header.Get("Content-Type"))
	if resp.StatusCode != 200 || !(strings.HasPrefix(ct, "image/") || strings.HasPrefix(ct, "video/")) || strings.Contains(ct, "svg") || strings.Contains(ct, "xml") { // SVG 里能写脚本
		return nil, fmt.Errorf("对方返回 HTTP %d，类型 %q", resp.StatusCode, ct)
	}
	return s.keepWallpaper(u, ct, resp.Body)
}

// keepWallpaper 存一张壁纸；不再使用的顺手删掉，预览用的只留最近 4 张。
func (s *Server) keepWallpaper(u, ct string, body io.Reader) (*wpEntry, error) {
	dir := filepath.Join(s.cfg.DataDir, "cache", "wallpaper")
	s.wpSweep.Do(func() { _ = os.RemoveAll(dir) }) // 面板重启后重新下载，先清掉上次留下的
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	f, err := os.CreateTemp(dir, "w-*")
	if err != nil {
		return nil, err
	}
	n, err := io.Copy(f, io.LimitReader(body, wpMaxBytes+1))
	if e := f.Close(); err == nil {
		err = e
	}
	if err == nil && n > wpMaxBytes {
		err = errors.New("图片或视频超过 60 MB")
	}
	if err != nil {
		_ = os.Remove(f.Name())
		return nil, err
	}
	allowed := s.wallpaperAllowed()
	s.wpMu.Lock() // 下完再加锁：对方很慢的时候，别的壁纸照样打得开
	defer s.wpMu.Unlock()
	var tries []string
	for k := range s.wpCache {
		if _, used := allowed[k]; !used {
			tries = append(tries, k)
		}
	}
	slices.SortFunc(tries, func(a, b string) int { return s.wpCache[b].at.Compare(s.wpCache[a].at) })
	for i, k := range tries {
		if i >= 3 {
			_ = os.Remove(s.wpCache[k].file)
			delete(s.wpCache, k)
		}
	}
	e := &wpEntry{ct: ct, file: f.Name(), at: time.Now()}
	if old := s.wpCache[u]; old != nil {
		_ = os.Remove(old.file)
	}
	s.wpCache[u] = e
	return e, nil
}

// wallpaperTryClient 试新地址用：解析到内网的一律不连。
var wallpaperTryClient = &http.Client{CheckRedirect: wallpaperClient.CheckRedirect, Transport: &http.Transport{
	DialContext: (&net.Dialer{Timeout: 10 * time.Second, Control: func(_, addr string, _ syscall.RawConn) error {
		if h, _, err := net.SplitHostPort(addr); err != nil || !isPublicIP(h) {
			return errors.New("只能连公网地址")
		}
		return nil
	}}).DialContext}}

// wallpaperClient 最多跳转 3 次；原来是 https 的不能跳去 http。
var wallpaperClient = &http.Client{CheckRedirect: func(req *http.Request, via []*http.Request) error {
	if len(via) >= 3 || req.URL.Scheme != "https" && (req.URL.Scheme != "http" || via[0].URL.Scheme != "http") {
		return http.ErrUseLastResponse
	}
	return nil
}}

// wallpaperAllowed 站点当前设定的外链壁纸；值表示是不是「随机图接口」。改了个性化会清掉缓存重算。
func (s *Server) wallpaperAllowed() map[string]bool {
	ver := persVer.Load()
	s.wpMu.Lock()
	allow := s.wpAllow
	fresh := allow != nil && s.wpAllowVer == ver
	s.wpMu.Unlock()
	if fresh {
		return allow
	}
	allow = map[string]bool{}
	wp := mm(s.personalization()["wallpaper"])
	random := wp["sourceMode"] == "random-api"
	var walk func(v any)
	walk = func(v any) {
		switch x := v.(type) {
		case string:
			if strings.HasPrefix(x, "https://") || strings.HasPrefix(x, "http://") {
				allow[x] = random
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
	walk(wp)
	s.wpMu.Lock()
	s.wpAllow, s.wpAllowVer = allow, ver
	s.wpMu.Unlock()
	return allow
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
	if frame == nil {
		fail(w, 503, "DB_READ_FAILED", dbDownText)
		return
	}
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
		month := ts
		if ts["period_type"] != "monthly" {
			if v, err := s.store.Server(id); err == nil {
				month = s.monthStats(v, ts, time.Now())
			}
		}
		out[id] = map[string]any{"monthly": month, "period": ts, "today": map[string]any{"used": ts["today_used"]}}
	}
	writeJSON(w, 200, map[string]any{"success": true, "data": out, "summary": map[string]any{"requestedServers": len(body.ServerIDs),
		"serversWithData": len(out), "invalidServers": invalid, "timestamp": time.Now().UnixMilli()}})
}
