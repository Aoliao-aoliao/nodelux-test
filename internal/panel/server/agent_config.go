package server

import (
	"encoding/json"
	"net"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"

	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

// 单台节点的探针参数（data.agentConfig）：上报间隔、上报地址；没设的跟随全局策略。
// 改上报地址：在线节点先自己连一遍新地址，连得上才切换并回报；连不上保留原地址。

const maxReportSec = 60

func nodeAgentConf(v *store.Server) map[string]any {
	c, _ := v.Data2("agentConfig")
	return c
}

// reportSec 这台节点的上报间隔（秒）。
func (s *Server) reportSec(v *store.Server) int {
	if f, ok := bnum(nodeAgentConf(v), "reportInterval"); ok && f >= 1 && f <= maxReportSec {
		return int(f)
	}
	return min(max(s.agentStrategy().ReportInterval, 1), maxReportSec)
}

// ownReport 单台自己设的上报地址；空 = 跟随全局。
func ownReport(v *store.Server) string {
	u, _ := nodeAgentConf(v)["reportServer"].(string)
	return u
}

// applyAgentConf 把表单 / 批量编辑里的探针参数写进 v；urlChanged = 上报地址改过（清空也算，改回跟随全局）。
// 自动升级开关不在 v 里，节点保存成功后再调用 saveAutoUpgrade。
func (s *Server) applyAgentConf(v *store.Server, p map[string]any) (urlChanged bool, errMsg string) {
	c := nodeAgentConf(v)
	if f, ok := num(p["reportInterval"]); ok {
		if f < 1 || f > maxReportSec {
			return false, "上报间隔需在 1 到 60 秒之间"
		}
		if int(f) == s.agentStrategy().ReportInterval {
			delete(c, "reportInterval") // 和全局一样就继续跟随全局
		} else {
			c["reportInterval"] = int(f)
		}
	}
	if u, ok := p["reportServer"].(string); ok {
		u = strings.TrimRight(strings.TrimSpace(u), "/")
		if u != "" && !validHTTPURL(u) {
			return false, "上报地址需为完整的 http:// 或 https:// 地址"
		}
		if u != "" && u == s.globalReport() {
			u = "" // 和全局一样就继续跟随全局
		}
		if ownReport(v) != u {
			c["reportServer"], urlChanged = u, true
			if u == "" {
				delete(c, "reportServer")
			}
		}
	}
	if b, ok := p["autoUpgradeEnabled"].(bool); ok && b != s.nodeAutoUpgrade(v.SID) && autoUpLocked(v) {
		return false, autoUpLockedMsg
	}
	if len(c) == 0 {
		v.SetData("agentConfig", nil)
	} else {
		v.SetData("agentConfig", c)
	}
	return urlChanged, ""
}

const autoUpLockedMsg = "这台节点在本机用 nlxa 设过自动升级，请到节点上运行 sudo nlxa auto-upgrade on 或 off 修改"

// autoUpLocked 节点上用 nlxa 设过自动升级：以节点为准，面板改了也会被改回去。
func autoUpLocked(v *store.Server) bool {
	var hi struct {
		AutoUpgrade *bool `json:"autoUpgrade"`
	}
	_ = json.Unmarshal(v.HostInfo, &hi)
	return hi.AutoUpgrade != nil
}

// saveAutoUpgrade 保存表单里的单台自动升级开关。
func (s *Server) saveAutoUpgrade(sid string, p map[string]any) error {
	b, ok := p["autoUpgradeEnabled"].(bool)
	if !ok || b == s.nodeAutoUpgrade(sid) {
		return nil
	}
	execInfoMu.Lock()
	defer execInfoMu.Unlock()
	m := map[string]bool{}
	_, _ = s.store.GetSetting(settingAgentAutoUp, &m)
	m[sid] = b
	return s.store.SetSetting(settingAgentAutoUp, m)
}

var apiKeyRe = regexp.MustCompile(`^[A-Za-z0-9_-]{16,128}$`)

// takeAPIKey 表单里带了新的通信密钥就换上；密钥不留在 data 里。
func (s *Server) takeAPIKey(v *store.Server) string {
	a, ok := v.Data2("api")
	if !ok {
		return ""
	}
	k, _ := a["key"].(string)
	if _, has := a["key"]; has {
		delete(a, "key")
		v.SetData("api", a)
	}
	k = strings.TrimSpace(k)
	if k == "" || k == v.APIKey || strings.ContainsAny(k, "*•") {
		return ""
	}
	if !apiKeyRe.MatchString(k) {
		return "通信密钥需为 16 到 128 位字母、数字、下划线或短横线"
	}
	if o, err := s.store.ServerByKey(k); err == nil && o.SID != v.SID {
		return "通信密钥已被其他节点使用"
	}
	v.APIKey = k
	return ""
}

// ---------- 切换上报地址 ----------

type rollout struct {
	Target   string `json:"target"`
	Previous string `json:"previous"`
	Status   string `json:"status"` // pending / failed
	Reason   string `json:"reason,omitempty"`
	At       int64  `json:"at"`
	// 单台设置里切换后 / 切换前填的地址，空 = 跟随全局；失败时按 PrevOwn 恢复，不把全局地址写死
	Own     *string `json:"own,omitempty"`
	PrevOwn *string `json:"prevOwn,omitempty"`
}

const settingRollout = "agents.report_rollout"

var rolloutMu sync.Mutex

func (s *Server) rolloutOf(sid string) *rollout {
	rolloutMu.Lock()
	defer rolloutMu.Unlock()
	m := map[string]*rollout{}
	_, _ = s.store.GetSetting(settingRollout, &m)
	return m[sid]
}

func (s *Server) setRollout(sid string, x *rollout) {
	rolloutMu.Lock()
	defer rolloutMu.Unlock()
	m := map[string]*rollout{}
	_, _ = s.store.GetSetting(settingRollout, &m)
	if x == nil {
		if _, ok := m[sid]; !ok {
			return
		}
		delete(m, sid)
	} else {
		m[sid] = x
	}
	_ = s.store.SetSetting(settingRollout, m)
}

const agentTooOldMsg = "这台节点的 Agent 版本太旧，请先升级 Agent 再改上报地址"

// startRollout 单台上报地址改过之后调用（v 是改好的节点，previous / prevOwn 是改之前的）：实际地址变了就记下切换任务，节点在线马上下发。
// 返回：是否需要切换、是否已下发。
func (s *Server) startRollout(v *store.Server, target, previous, prevOwn string) (need, sent bool) {
	own := ownReport(v)
	x := s.rolloutOf(v.SID)
	if target == previous { // 比如清空后跟随的全局也是这个地址
		if x != nil {
			x.Own = &own
			s.setRollout(v.SID, x)
		}
		return false, false
	}
	if x != nil && x.Status == "pending" { // 上一次还没切成：探针仍在更早的地址上
		previous = x.Previous
		if x.PrevOwn != nil {
			prevOwn = *x.PrevOwn
		}
	}
	s.setRollout(v.SID, &rollout{Target: target, Previous: previous, Status: "pending", At: time.Now().Unix(), Own: &own, PrevOwn: &prevOwn})
	if ac := s.agent(v.SID); ac != nil {
		sent = ac.Send("panel", protocol.PanelSwitch{URL: target}) == nil
	}
	return true, sent
}

// rolloutHello 探针连上时：已经在新地址就算完成，还在旧地址就再下发一次。
func (s *Server) rolloutHello(sid string, h protocol.Hello, ac *agentConn) {
	x := s.rolloutOf(sid)
	if x == nil || h.Panel == "" {
		return
	}
	if strings.TrimRight(h.Panel, "/") == x.Target {
		s.setRollout(sid, nil)
		s.restoreReport(sid, x.Own, x.Target)
		s.log.Info("节点已切换上报地址", "sid", sid)
	} else if x.Status == "pending" {
		_ = ac.Send("panel", protocol.PanelSwitch{URL: x.Target})
	}
}

func (s *Server) rolloutResult(sid string, raw json.RawMessage) {
	var res protocol.PanelSwitchResult
	x := s.rolloutOf(sid)
	if json.Unmarshal(raw, &res) != nil || res.OK || x == nil || x.Status != "pending" || res.URL != x.Target {
		return
	}
	x.Status, x.Reason = "failed", cutUTF8(res.Error, 200)
	s.setRollout(sid, x)
	s.restoreReport(sid, x.PrevOwn, x.Previous)
	s.log.Warn("节点切换上报地址失败，保留原地址", "sid", sid, "err", x.Reason)
}

// restoreReport 切换有结果后写回单台设置；own 为 nil 是旧版本留下的记录，按实际地址写。
func (s *Server) restoreReport(sid string, own *string, u string) {
	if own != nil {
		u = *own
	}
	v, err := s.store.Server(sid)
	if err != nil || ownReport(v) == u {
		return
	}
	if _, msg := s.applyAgentConf(v, map[string]any{"reportServer": u}); msg == "" {
		_ = s.store.SaveServer(v)
	}
}

// agentConfView 编辑页的探针参数与运行状态。
func (s *Server) agentConfView(r *http.Request, v *store.Server) map[string]any {
	cur := s.reportURL(r, v)
	desired, effective, port := s.modeView(v)
	rs := map[string]any{"configured": ownReport(v), "current": cur} // configured 为空 = 跟随全局
	if x := s.rolloutOf(v.SID); x != nil {
		rs["current"] = x.Previous
		rs["rollout"] = map[string]any{"status": x.Status, "targetReportServer": x.Target, "previousReportServer": x.Previous, "reason": x.Reason}
	}
	return map[string]any{"reportInterval": s.reportSec(v), "autoUpgradeEnabled": s.nodeAutoUpgrade(v.SID), "autoUpgradeByNode": autoUpLocked(v),
		"desiredMode": desired, "effectiveMode": effective, "reportEnabled": desired == "active", "taskPollEnabled": desired == "active",
		"reportServer": cur, "defaultReportServer": s.reportURL(r, &store.Server{}), "port": port, "passiveError": nilIfEmpty(passiveLastErr(v.SID)),
		"runtimeStatus": map[string]any{"reportServer": rs, "controlPlane": map[string]any{"connected": s.agent(v.SID) != nil}}}
}

func (s *Server) agentConfRoutes(a func(string, http.HandlerFunc)) {
	load := func(w http.ResponseWriter, r *http.Request) (*store.Server, string) {
		v, err := s.store.Server(r.PathValue("sid"))
		if err != nil {
			fail(w, 404, "NOT_FOUND", "服务器不存在")
			return nil, ""
		}
		var b struct {
			URL string `json:"reportServer"`
		}
		_ = readJSON(r, &b)
		u := strings.TrimRight(strings.TrimSpace(b.URL), "/")
		if !validHTTPURL(u) {
			fail(w, 400, "INVALID_URL", "上报地址需为完整的 http:// 或 https:// 地址")
			return nil, ""
		}
		if s.agent(v.SID) != nil && !hasFeature(v, protocol.FeaturePanelSwitch) {
			fail(w, 409, "AGENT_TOO_OLD", agentTooOldMsg)
			return nil, ""
		}
		return v, u
	}
	a("POST /api/admin/servers/{sid}/report-server-rollout/preflight", func(w http.ResponseWriter, r *http.Request) {
		if v, u := load(w, r); v != nil {
			cur, online := s.reportURL(r, v), s.agent(v.SID) != nil
			ok(w, map[string]any{"changed": u != cur, "currentReportServer": cur, "waitingForNode": !online,
				"runtime": map[string]any{"controlPlane": map[string]any{"connected": online}}})
		}
	})
	a("POST /api/admin/servers/{sid}/report-server-rollout/commit", func(w http.ResponseWriter, r *http.Request) {
		v, u := load(w, r)
		if v == nil {
			return
		}
		prev, prevOwn := s.reportURL(r, v), ownReport(v)
		if _, msg := s.applyAgentConf(v, map[string]any{"reportServer": u}); msg != "" {
			fail(w, 400, "INVALID_URL", msg)
			return
		}
		if err := s.store.SaveServer(v); err != nil {
			fail(w, 500, "INTERNAL", "保存失败")
			return
		}
		need, sent := s.startRollout(v, s.reportURL(r, v), prev, prevOwn)
		s.audit(r, "agent_report_server_change", map[string]any{"sid": v.SID})
		out := s.agentConfView(r, v)
		out["delivered"], out["waitingForNode"] = sent || !need, need && !sent
		ok(w, out)
	})
	a("POST /admin/servers/{sid}/rotate-api-key", func(w http.ResponseWriter, r *http.Request) {
		if _, err := s.store.Server(r.PathValue("sid")); err != nil {
			fail(w, 404, "NOT_FOUND", "服务器不存在")
			return
		}
		legacyOK(w, map[string]any{"apiKey": randHex(24)}) // 只生成，保存节点时才换上
	})
}

// ---------- 公网 IP 变化时改写地址 ----------

// syncHostIP 按节点上的两个开关，把新的公网地址写进 SSH 主机和 IPv6；主机填的是域名就不动。
func (s *Server) syncHostIP(sid, v4, v6 string) {
	v, err := s.store.Server(sid)
	if err != nil {
		return
	}
	a, _ := v.Data2("api")
	ssh, _ := v.Data2("ssh")
	changed := false
	if ip := net.ParseIP(v.Host); a["autoUpdateHostOnReport"] == true && v4 != "" && v4 != v.Host && (v.Host == "" || ip != nil && ip.To4() != nil) {
		v.Host, ssh["host"], changed = v4, v4, true
	}
	if a["autoUpdateIpv6OnReport"] != false && v6 != "" && v6 != v.IPv6 && (v.IPv6 == "" || net.ParseIP(v.IPv6) != nil) {
		v.IPv6, ssh["ipv6"], changed = v6, v6, true
	}
	if !changed {
		return
	}
	v.SetData("ssh", ssh)
	if s.store.SaveServer(v) == nil {
		s.retargetCred(v)
		s.log.Info("公网 IP 变化，已更新节点地址", "sid", sid)
		if r := s.systemRule("hostAddressChange"); r != nil && inScope(mm(r["scope_json"]), v) {
			s.emit(r, nEvent{TargetKey: "sid:" + sid, SID: sid, Phase: "notice", Category: "other", Node: v.Name, Type: "hostAddressChange",
				Title: v.Name + "：主机地址已自动更新", Body: "公网 IP 变化，已改为 " + strings.Trim(v.Host+" / "+v.IPv6, " /")})
		}
	}
}

// geoIPs 识别地区用的地址，填了出口 IP 就以它为准。
func geoIPs(v *store.Server) []string {
	ssh, _ := v.Data2("ssh")
	if l, _ := ssh["landed_ip"].(string); net.ParseIP(strings.TrimSpace(l)) != nil {
		return []string{strings.TrimSpace(l), v.Host, v.IPv6}
	}
	return []string{v.Host, v.IPv6}
}
