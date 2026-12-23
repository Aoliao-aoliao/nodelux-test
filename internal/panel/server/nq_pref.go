package server

import (
	"math"
	"net/http"
	"strings"

	"nodelux/internal/panel/nq"
)

// 首页「默认显示目标」：每个节点可以指定一个监控目标，首页综合视图的延迟/丢包只看这个目标；
// 不指定（targetId 为空）就是所有目标的综合值。存在网络质量的 KV 里（键 nodePref）。

type nodeNetPref struct {
	TargetID   string `json:"targetId"`
	SourceMode string `json:"sourceMode,omitempty"`
}

func (s *Server) netPrefs() map[string]nodeNetPref {
	m := map[string]nodeNetPref{}
	s.nq.GetKV("nodePref", &m)
	return m
}

func (s *Server) netPrefRoutes(a func(string, http.HandlerFunc)) {
	a("POST /api/admin/servers/{sid}/network-preference", func(w http.ResponseWriter, r *http.Request) {
		v, err := s.store.Server(r.PathValue("sid"))
		if err != nil {
			fail(w, 404, "NOT_FOUND", "节点不存在")
			return
		}
		var req struct {
			TargetID   *string `json:"targetId"`
			SourceMode string  `json:"sourceMode"`
		}
		_ = readJSON(r, &req)
		id := ""
		if req.TargetID != nil {
			id = strings.TrimSpace(*req.TargetID)
		}
		if id != "" {
			t := s.nq.Target(id)
			if t == nil || !s.nq.Applies(t, v.SID) {
				fail(w, 400, "INVALID_TARGET", "这个监控目标不在该节点的监控范围里")
				return
			}
		}
		defer editing("nq.nodePref")()
		m := s.netPrefs()
		if id == "" {
			delete(m, v.SID)
		} else {
			mode := ""
			if req.SourceMode == "target_probers" {
				mode = "target_probers"
			}
			m[v.SID] = nodeNetPref{TargetID: id, SourceMode: mode}
		}
		if err := s.nq.SetKV("nodePref", m); err != nil {
			fail(w, 500, "INTERNAL", "保存默认显示目标失败")
			return
		}
		ok(w, map[string]any{"sid": v.SID, "targetId": nilIfEmpty(id)})
	})
}

// applyNetPref 有默认目标时，把节点汇总换成只看这一个目标（current、24 小时汇总、趋势、scope、selected）
func (s *Server) applyNetPref(p nodeNetPref, sid string, res map[string]any, mine []*nq.Target, now, from int64) {
	if p.TargetID == "" {
		return
	}
	scope := res["scope"].(map[string]any)
	scope["requestedTargetId"] = p.TargetID
	if p.SourceMode != "" {
		scope["sourceMode"] = p.SourceMode
	}
	var t *nq.Target
	for _, x := range mine {
		if x.ID == p.TargetID {
			t = x
		}
	}
	if t == nil {
		scope["resolved"], scope["reason"] = false, "target_unavailable"
		return
	}
	scope["mode"], scope["targetId"], scope["targetName"] = "target", t.ID, t.Name
	for _, st := range res["targetStatuses"].([]map[string]any) {
		if st["targetId"] == t.ID {
			st["selected"] = true
		}
	}
	cur := map[string]any{"latencyMs": nil, "packetLossPct": nil, "sampledAt": nil}
	if l := s.nq.LatestOf(t.ID, sid); l != nil && now-l.At <= s.nq.FreshSec() {
		lat, loss := hourNow(s.nq.HourStats(sid, now)[t.ID], l)
		cur["latencyMs"] = numOrNil(lat, math.Round)
		cur["packetLossPct"], cur["sampledAt"] = r1(loss), l.At
	}
	res["current"] = cur
	hourly, _ := s.nq.HourlySums(sid, from, now+1)
	var all nq.HourSum
	for _, h := range hourly[t.ID] {
		all.Add(h)
	}
	res["summary24h"] = map[string]any{"avgLatencyMs": numOrNil(all.Lat(), math.Round), "avgPacketLossPct": numOrNil(all.Loss(), r1)}
	res["trend24h"] = hourTrend(hourly[t.ID], from, now)
}
