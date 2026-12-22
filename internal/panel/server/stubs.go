package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"nodelux/internal/panel/hub"
	"nodelux/internal/panel/metrics"
	"nodelux/internal/panel/store"
)

// 这里是"页面能打开、显示空状态"的接口：
// 没有数据时也返回结构正确的空状态，不让页面报"加载失败"或 404。

func (s *Server) stubRoutes(m *http.ServeMux, a func(string, http.HandlerFunc)) {
	// 前台
	m.HandleFunc("GET /api/stats/{sid}/detail", s.apiStatDetail)
	m.HandleFunc("GET /api/stats/{sid}/bandwidth/history", s.apiStatHistory)
	m.HandleFunc("GET /api/stats/{sid}/chart-events", s.apiChartEvents)
	s.statsDetailRoutes(m)
	s.nqPublicRoutes(m)
}

func uptimeDisplay(sec uint64) string {
	d := sec / 86400
	if d > 0 {
		return fmt.Sprintf("%d天", d)
	}
	h := sec / 3600
	if h > 0 {
		return fmt.Sprintf("%d小时", h)
	}
	return fmt.Sprintf("%d分钟", sec/60)
}

// apiStatDetail 节点详情页的基础信息。
func (s *Server) apiStatDetail(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("sid")
	v, err := s.store.Server(sid)
	admin := s.currentSession(r) != nil
	if err != nil || v.Status == 0 || (v.Status == 2 && !admin) {
		fail(w, 404, "NOT_FOUND", "节点不存在")
		return
	}
	var lp *hub.Live
	if l, okL := s.hub.Snapshot()[sid]; okL {
		lp = &l
	}
	node := s.withMoney(decorate(redact(nodeView(v, lp, s.groupNames(), s.trafficOne(v, time.Now()), time.Now()), admin), v, s.merchantMap(), admin), v, admin)
	var hi hostInfo
	_ = json.Unmarshal(v.HostInfo, &hi)
	node["platformInfo"] = hi.Platform + " " + hi.PlatformVersion
	node["location"] = map[string]any{"code": v.LocationCode, "nameZh": countryZh[v.LocationCode]}
	if _, okM := node["merchant"]; !okM {
		node["merchant"] = nil
	}
	node["pushIntervalMs"] = s.pushMs
	up := ""
	if lp.Online(time.Now()) {
		up = uptimeDisplay(lp.Stat.Host.Uptime)
	}
	node["uptimeDisplay"] = up
	ok(w, map[string]any{"sid": sid, "node": node,
		"realtime": map[string]any{"pushIntervalMs": s.pushMs, "realtimeRangeKey": "10min", "realtimeWindowMs": 600000, "arrivalDriven": true}})
}

// statVisible 访客只能看公开节点，管理员能看私有节点。
func (s *Server) statVisible(r *http.Request, sid string) (*store.Server, bool) {
	v, err := s.store.Server(sid)
	if err != nil || v.Status == 0 || (v.Status == 2 && s.currentSession(r) == nil) {
		return nil, false
	}
	return v, true
}

// apiStatHistory 详情页图表历史（格式与演示站一致：status + data.timestamps + 各字段数组）。
func (s *Server) apiStatHistory(w http.ResponseWriter, r *http.Request) {
	v, okV := s.statVisible(r, r.PathValue("sid"))
	if !okV {
		writeJSON(w, 404, map[string]any{"status": "error", "message": "节点不存在"})
		return
	}
	rng := r.URL.Query().Get("range")
	if rng == "" {
		rng = "24h"
	}
	var fields []string
	if f := r.URL.Query().Get("fields"); f != "" {
		fields = strings.Split(f, ",")
	}
	data, err := s.metrics.History(v.SID, rng, fields)
	if err != nil {
		writeJSON(w, 400, map[string]any{"status": "error", "message": "不支持的时间范围"})
		return
	}
	writeJSON(w, 200, map[string]any{"status": "success", "data": data})
}

func (s *Server) apiChartEvents(w http.ResponseWriter, r *http.Request) {
	v, okV := s.statVisible(r, r.PathValue("sid"))
	if !okV {
		writeJSON(w, 404, map[string]any{"status": "error", "message": "节点不存在"})
		return
	}
	rng := r.URL.Query().Get("range")
	if rng == "" {
		rng = "24h"
	}
	online := false
	if l, okL := s.hub.Snapshot()[v.SID]; okL {
		online = l.Online(time.Now())
	}
	off, reboots, err := s.metrics.Events(v.SID, rng, online)
	if err != nil {
		writeJSON(w, 400, map[string]any{"status": "error", "message": "不支持的时间范围"})
		return
	}
	now := time.Now().UnixMilli()
	alerts := []map[string]any{}
	if s.currentSession(r) != nil { // 告警线只给管理员看
		alerts = s.chartAlerts(v.SID, (now-metrics.Ranges[rng].Milliseconds())/1000, now/1000)
	}
	writeJSON(w, 200, map[string]any{"status": "success", "data": map[string]any{
		"range": rng, "from": now - metrics.Ranges[rng].Milliseconds(), "to": now,
		"offline": off, "reboots": reboots, "alerts": alerts}})
}
