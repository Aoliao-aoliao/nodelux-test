package server

import (
	"net/http"
	"slices"
	"strings"
)

// 三网（电信/联通/移动）展示目标：单台锁定 > 全站指定 > 按目标运营商自动匹配。

type nodeISP struct {
	Overrides      map[string][]string `json:"overrides"`
	RouteOverrides map[string]any      `json:"routeOverrides"`
}

// nodeISPPatch 节点设置里一次只改一个运营商：没带的保持不变，空列表 / null 恢复跟随。
type nodeISPPatch struct {
	Telecom []string           `json:"telecom"`
	Unicom  []string           `json:"unicom"`
	Mobile  []string           `json:"mobile"`
	Routes  map[string]*string `json:"routes"`
}

func (p nodeISPPatch) apply(n nodeISP) nodeISP {
	ov := map[string][]string{}
	for k, v := range n.Overrides {
		ov[k] = v
	}
	for k, v := range map[string][]string{"telecom": p.Telecom, "unicom": p.Unicom, "mobile": p.Mobile} {
		if v != nil {
			ov[k] = v
		}
	}
	n.Overrides = cleanISP(ov)
	ro := map[string]any{}
	for k, v := range n.RouteOverrides {
		ro[k] = v
	}
	for k, v := range p.Routes {
		if !slices.Contains(ispCodes, k) {
			continue
		}
		delete(ro, k)
		if v == nil {
			continue
		}
		if name := []rune(strings.TrimSpace(safeText(*v))); len(name) > 0 {
			ro[k] = string(name[:min(len(name), 12)])
		}
	}
	n.RouteOverrides = ro
	return n
}

type ispCfg struct {
	Global      map[string][]string `json:"global"`
	RoutePolicy map[string]any      `json:"routePolicy"`
	Nodes       map[string]nodeISP  `json:"nodes"`
}

var ispCodes = []string{"telecom", "unicom", "mobile"}

var routePresets = map[string][]string{
	"telecom": {"CN2 GIA", "CTGNet", "CN2 GT", "163", "NTT", "PCCW", "BGP优化", "IPLC"},
	"unicom":  {"9929", "4837", "CUG", "软银", "IIJ", "NTT", "BGP优化", "IPLC"},
	"mobile":  {"CMIN2", "CMI", "直连", "NTT", "PCCW", "BGP优化", "IPLC"},
}

func emptyISP() map[string][]string {
	return map[string][]string{"telecom": {}, "unicom": {}, "mobile": {}}
}

func cleanISP(in map[string][]string) map[string][]string {
	out := emptyISP()
	for _, c := range ispCodes {
		if v := in[c]; v != nil {
			out[c] = v
		}
	}
	return out
}

func (s *Server) ispConfig() ispCfg {
	c := ispCfg{Global: emptyISP(), RoutePolicy: map[string]any{"preferBest": true}, Nodes: map[string]nodeISP{}}
	s.nq.GetKV("isp", &c)
	if c.Nodes == nil {
		c.Nodes = map[string]nodeISP{}
	}
	c.Global = cleanISP(c.Global)
	return c
}

type ispEff struct {
	source string
	ids    []string
}

// testedBy 只留下这台节点正在测的目标。
func (s *Server) testedBy(sid string, ids []string) []string {
	out := []string{}
	for _, id := range ids {
		if t := s.nq.Target(id); t != nil && s.nq.Applies(t, sid) {
			out = append(out, id)
		}
	}
	return out
}

// effectiveISP 节点三网各自用哪些目标。
func (s *Server) effectiveISP(cfg *ispCfg, sid string) map[string]ispEff {
	node := cfg.Nodes[sid]
	out := map[string]ispEff{}
	for _, c := range ispCodes {
		if ids := s.testedBy(sid, node.Overrides[c]); len(ids) > 0 {
			out[c] = ispEff{"override", ids}
			continue
		}
		if len(cfg.Global[c]) > 0 {
			if ids := s.testedBy(sid, cfg.Global[c]); len(ids) > 0 {
				out[c] = ispEff{"global", ids}
				continue
			}
			out[c] = ispEff{"fallback", s.autoISP(sid, c)}
			continue
		}
		out[c] = ispEff{"auto", s.autoISP(sid, c)}
	}
	return out
}

func (s *Server) autoISP(sid, code string) []string {
	ids := []string{}
	for _, t := range s.latencyTargets() {
		if t.DualParentID == "" && ispOf(t) == code && s.nq.Applies(t, sid) {
			ids = append(ids, t.ID)
		}
	}
	return ids
}

func (s *Server) ispTargetList() []map[string]any {
	out := []map[string]any{}
	for _, t := range s.latencyTargets() {
		code := ispOf(t)
		out = append(out, map[string]any{"id": t.ID, "name": t.Name, "host": t.Host, "testType": t.TestType, "isp": code,
			"ispLabel": ispLabels[code], "isDualCompanion": t.DualParentID != ""})
	}
	return out
}

func (s *Server) namesOf(ids []string) []string {
	out := []string{}
	for _, id := range ids {
		if t := s.nq.Target(id); t != nil {
			out = append(out, t.Name)
		}
	}
	return out
}

func (s *Server) nodeISPJSON(cfg *ispCfg, sid, name string) map[string]any {
	n := cfg.Nodes[sid]
	ov := cleanISP(n.Overrides)
	ro := map[string]any{"telecom": nil, "unicom": nil, "mobile": nil}
	for k, v := range n.RouteOverrides {
		ro[k] = v
	}
	hasOv := false
	for _, c := range ispCodes {
		ov[c] = s.testedBy(sid, ov[c]) // 锁定以后不再测这台的，实际已经不用它了，别还写着"已锁定"
		if len(ov[c]) > 0 {
			hasOv = true
		}
	}
	hasRo := false
	for _, v := range ro {
		if v != nil {
			hasRo = true
		}
	}
	eff := s.effectiveISP(cfg, sid)
	effJ, re := map[string]any{}, map[string]any{}
	for _, c := range ispCodes {
		re[c] = s.ispRoute(cfg, sid, c)
	}
	for _, c := range ispCodes {
		e := eff[c]
		effJ[c] = map[string]any{"source": e.source, "label": ispLabels[c], "targetIds": e.ids, "targetNames": s.namesOf(e.ids)}
	}
	gn := map[string]any{}
	for _, c := range ispCodes {
		gn[c] = s.namesOf(cfg.Global[c])
	}
	avail := slices.DeleteFunc(s.ispTargetList(), func(m map[string]any) bool { // 这台没在测的，选了也不会有数字
		t := s.nq.Target(fmtStr(m["id"]))
		return t == nil || !s.nq.Applies(t, sid)
	})
	return map[string]any{"sid": sid, "name": name, "hasOverride": hasOv, "hasRouteOverride": hasRo, "overrides": ov,
		"routeOverrides": ro, "routeEffective": re, "routePolicy": cfg.RoutePolicy, "routePresets": routePresets,
		"global": cfg.Global, "globalNames": gn, "effective": effJ, "availableTargets": avail}
}

func (s *Server) apiISPDisplay(w http.ResponseWriter, r *http.Request) {
	cfg := s.ispConfig()
	nodes := []map[string]any{}
	overridden, routeOv, fallback := 0, 0, 0
	for _, n := range s.nqNodes(true) {
		j := s.nodeISPJSON(&cfg, n.SID, n.Name)
		if j["hasOverride"] == true {
			overridden++
		}
		if j["hasRouteOverride"] == true {
			routeOv++
		}
		isFallback := false
		for _, e := range s.effectiveISP(&cfg, n.SID) {
			isFallback = isFallback || e.source == "fallback"
		}
		if isFallback {
			fallback++
		}
		nodes = append(nodes, map[string]any{"sid": n.SID, "name": n.Name, "hasOverride": j["hasOverride"],
			"hasRouteOverride": j["hasRouteOverride"], "hasFallback": isFallback, "overrides": j["overrides"],
			"routeOverrides": j["routeOverrides"], "routeEffective": j["routeEffective"], "effective": j["effective"]})
	}
	ok(w, map[string]any{"global": cfg.Global, "routePolicy": cfg.RoutePolicy, "targets": s.ispTargetList(),
		"summary": map[string]any{"totalNodes": len(nodes), "overriddenNodeCount": overridden, "routeOverriddenNodeCount": routeOv, "fallbackNodeCount": fallback},
		"nodes":   nodes})
}
