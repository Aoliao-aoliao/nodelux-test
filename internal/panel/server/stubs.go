package server

import (
	"encoding/json"
	"errors"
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
	m.HandleFunc("GET /api/stats/{sid}/detail", whole(s.apiStatDetail))
	m.HandleFunc("GET /api/stats/{sid}/bandwidth/history", s.apiStatHistory)
	m.HandleFunc("GET /api/stats/{sid}/chart-events", whole(s.apiChartEvents))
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

// statNode 节点详情页的基础信息：接口和页面里内嵌的首屏数据共用，刷新页面后看到的才一样。
func (s *Server) statNode(v *store.Server, admin bool) map[string]any {
	var lp *hub.Live
	if l, okL := s.hub.Snapshot()[v.SID]; okL {
		lp = &l
	}
	node := s.withMoney(decorate(redact(nodeView(v, lp, s.groupNames(), s.trafficOne(v, time.Now()), time.Now()), admin), v, s.merchantMap(), admin), v, admin)
	var hi hostInfo
	_ = json.Unmarshal(v.HostInfo, &hi)
	node["platformInfo"] = strings.TrimSpace(hi.Platform + " " + hi.PlatformVersion)
	node["location"] = map[string]any{"code": v.LocationCode, "nameZh": countryZh[v.LocationCode]}
	if _, okM := node["merchant"]; !okM {
		node["merchant"] = nil
	}
	node["pushIntervalMs"] = s.pushMs.Load()
	up := ""
	if lp.Online(time.Now()) {
		up = uptimeDisplay(lp.Stat.Host.Uptime)
	}
	node["uptimeDisplay"] = up
	return node
}

func (s *Server) apiStatDetail(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("sid")
	v, err := s.visibleNode(r, sid)
	if err != nil {
		nodeErr(w, err)
		return
	}
	node := s.statNode(v, s.currentSession(r) != nil)
	ok(w, map[string]any{"sid": sid, "node": node,
		"realtime": map[string]any{"pushIntervalMs": s.pushMs.Load(), "realtimeRangeKey": "10min", "realtimeWindowMs": 600000, "arrivalDriven": true}})
}

// statVisible 访客只能看公开节点；私有节点要管理员，或者拿着这台的分享链接。
func (s *Server) statVisible(r *http.Request, sid string) (*store.Server, bool) {
	v, err := s.visibleNode(r, sid)
	return v, err == nil
}

// visibleNode 同上，看不到时分清原因：store.ErrNotFound 是没有这台或不公开，其余是数据库暂时读不到。
func (s *Server) visibleNode(r *http.Request, sid string) (*store.Server, error) {
	v, err := s.store.Server(sid)
	if err != nil {
		return nil, err
	}
	if v.Status == 0 || (v.Status == 2 && s.currentSession(r) == nil && !s.sharedNode(r, sid)) {
		return nil, store.ErrNotFound
	}
	return v, nil
}

// nodeErr 看不到这台节点时回给页面：没有这台、不公开的是 404；数据库暂时读不到的是 503，不能说成节点不存在。
func nodeErr(w http.ResponseWriter, err error) {
	code, name, msg := 404, "NOT_FOUND", "节点不存在"
	if !errors.Is(err, store.ErrNotFound) {
		code, name, msg = 503, "DB_READ_FAILED", dbDownText
	}
	writeJSON(w, code, map[string]any{"success": false, "status": "error", "errorCode": name, "message": msg})
}

// apiStatHistory 详情页图表历史（格式：status + data.timestamps + 各字段数组）。
func (s *Server) apiStatHistory(w http.ResponseWriter, r *http.Request) {
	v, err := s.visibleNode(r, r.PathValue("sid"))
	if err != nil {
		nodeErr(w, err)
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
	if _, known := metrics.Ranges[rng]; !known {
		writeJSON(w, 400, map[string]any{"status": "error", "message": "不支持的时间范围"})
		return
	}
	data, err := s.metrics.History(v.SID, rng, fields)
	if err != nil {
		writeJSON(w, 503, map[string]any{"status": "error", "message": dbDownText})
		return
	}
	writeJSON(w, 200, map[string]any{"status": "success", "data": data})
}

func (s *Server) apiChartEvents(w http.ResponseWriter, r *http.Request) {
	v, err := s.visibleNode(r, r.PathValue("sid"))
	if err != nil {
		nodeErr(w, err)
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
