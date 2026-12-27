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

// panelURL 探针连面板用的地址：以它自己报的为准；旧探针不报，用连接时的网址。
// 反向代理没把域名传过来时，看到的是面板本机的地址，算不知道。
func (a *agentConn) panelURL() string {
	if u, _ := a.panel.Load().(string); u != "" {
		return u
	}
	if a.origin != "" && !loopbackURL(a.origin) {
		return a.origin
	}
	return ""
}

// panelOf 节点真正连着的面板地址（被动模式是它下载升级包用的）：在线看这条连接，离线看上次连上时记下的；不知道返回空。
func (s *Server) panelOf(v *store.Server) string {
	if a := s.agent(v.SID); a != nil {
		if u := a.panelURL(); u != "" {
			return u
		}
	}
	var hi struct {
		Panel string `json:"panel"`
	}
	_ = json.Unmarshal(v.HostInfo, &hi)
	return hi.Panel
}

// wantPanel 设置里要它连的地址：单台填的 > 全局；都没设返回空。
func (s *Server) wantPanel(v *store.Server) string {
	if u := ownReport(v); u != "" && validHTTPURL(u) {
		return strings.TrimRight(u, "/")
	}
	return s.globalReport()
}

// needSwitch 节点要不要切到 target：和它真正连着的地址不一样，或者不知道它连着哪。从没连上过的不用切，装探针时直接用新地址。
func (s *Server) needSwitch(v *store.Server, target string) bool {
	if target == "" || v.AgentVersion == "" && s.agent(v.SID) == nil {
		return false
	}
	return s.panelOf(v) != target
}

type rollout struct {
	Target   string `json:"target"`
	Previous string `json:"previous"` // 切换前连着的地址，空 = 不知道
	Status   string `json:"status"`   // pending / failed
	Reason   string `json:"reason,omitempty"`
	At       int64  `json:"at"`
	Sent     bool   `json:"sent,omitempty"` // 下发过了
	// 单台设置里切换后 / 切换前填的地址，空 = 跟随全局；失败时按 PrevOwn 恢复，不把全局地址写死
	Own     *string `json:"own,omitempty"`
	PrevOwn *string `json:"prevOwn,omitempty"`
}

const settingRollout = "agents.report_rollout"

var rolloutMu sync.Mutex

func (s *Server) rollouts() map[string]*rollout {
	rolloutMu.Lock()
	defer rolloutMu.Unlock()
	m := map[string]*rollout{}
	if _, err := s.store.GetSetting(settingRollout, &m); err != nil {
		s.log.Warn("读取上报地址切换记录失败", "err", err)
	}
	return m
}

func (s *Server) rolloutOf(sid string) *rollout { return s.rollouts()[sid] }

func (s *Server) setRollout(sid string, x *rollout) error {
	rolloutMu.Lock()
	defer rolloutMu.Unlock()
	m := map[string]*rollout{}
	if _, err := s.store.GetSetting(settingRollout, &m); err != nil { // 读不出来就不写，免得把别的节点的记录冲掉
		s.log.Warn("读取上报地址切换记录失败", "sid", sid, "err", err)
		return err
	}
	if x == nil {
		if _, ok := m[sid]; !ok {
			return nil
		}
		delete(m, sid)
	} else {
		m[sid] = x
	}
	err := s.store.SetSetting(settingRollout, m)
	if err != nil {
		s.log.Warn("保存上报地址切换记录失败", "sid", sid, "err", err)
	}
	return err
}

const agentTooOldMsg = "这台节点的 Agent 版本太旧，请先升级 Agent 再改上报地址"

// startRollout 填了上报地址、保存之后调用（v 是改好的节点，prevOwn 是改之前单台填的）：
// 要切换就记下任务，在线马上下发，离线等它连上；已经在用这个地址的不动。返回：是否需要切换、是否已下发。
func (s *Server) startRollout(v *store.Server, prevOwn string) (need, sent bool) {
	target, own, x := s.wantPanel(v), ownReport(v), s.rolloutOf(v.SID)
	pending := x != nil && x.Status == "pending"
	need = s.needSwitch(v, target)
	if pending && x.Sent && target != "" && x.Target != target { // 探针可能正在切到上一次填的地址：现在连着的虽然对，也要再说一次
		need = true
	}
	if !need {
		s.setRollout(v.SID, nil)
		return false, false
	}
	if pending && x.PrevOwn != nil { // 上一次还没切成：失败了恢复成更早的设置
		prevOwn = *x.PrevOwn
	}
	x = &rollout{Target: target, Previous: s.panelOf(v), Status: "pending", At: time.Now().Unix(), Own: &own, PrevOwn: &prevOwn}
	if sent = s.sendSwitch(v.SID, x); !x.Sent { // 离线：先记下
		s.setRollout(v.SID, x)
	}
	return true, sent
}

// sendSwitch 节点在线就下发切换，返回有没有发出去。先记下再发：连不上的结果可能马上就回来，后记会把它盖掉。
func (s *Server) sendSwitch(sid string, x *rollout) bool {
	ac := s.agent(sid)
	if ac == nil {
		return false
	}
	if !x.Sent {
		x.Sent = true
		s.setRollout(sid, x)
	}
	return ac.Send("panel", protocol.PanelSwitch{URL: x.Target}) == nil
}

// rolloutHello 探针连上时：已经在新地址就算完成，还在旧地址就再下发一次。
func (s *Server) rolloutHello(sid string, h protocol.Hello) {
	x := s.rolloutOf(sid)
	if x == nil || h.Panel == "" {
		return
	}
	if strings.TrimRight(h.Panel, "/") == x.Target {
		s.setRollout(sid, nil)
		s.restoreReport(sid, x.Own, x.Target)
		s.log.Info("节点已切换上报地址", "sid", sid)
	} else if x.Status == "pending" {
		s.sendSwitch(sid, x)
	}
}

func (s *Server) rolloutResult(sid string, raw json.RawMessage) {
	var res protocol.PanelSwitchResult
	if json.Unmarshal(raw, &res) != nil {
		return
	}
	protocol.Clean(&res)
	x := s.rolloutOf(sid)
	if res.OK { // 新地址连得上，已经写进探针的配置，马上用它重连。换到另一个面板的不会再回来，所以现在就算完成
		s.savePanel(sid, res.URL)
		if x != nil && x.Status == "pending" && x.Target == res.URL {
			s.setRollout(sid, nil)
			s.log.Info("节点已切换上报地址", "sid", sid)
		}
		return
	}
	if x == nil || x.Status != "pending" {
		return
	}
	if res.URL != x.Target { // 是上一次填的地址没切成：探针忙着试它时会忽略后来改的，隔一会儿再发一次
		time.AfterFunc(time.Second, func() {
			if y := s.rolloutOf(sid); y != nil && y.Status == "pending" {
				s.sendSwitch(sid, y)
			}
		})
		return
	}
	x.Status, x.Reason = "failed", cutUTF8(res.Error, 200)
	s.setRollout(sid, x)
	s.restoreReport(sid, x.PrevOwn, x.Previous)
	s.log.Warn("节点切换上报地址失败，保留原地址", "sid", sid, "err", x.Reason)
}

// savePanel 探针说已经改用 u：记下来，断开后也知道它用的是哪个地址。
func (s *Server) savePanel(sid, u string) {
	if a := s.agent(sid); a != nil {
		a.panel.Store(u)
	}
	v, err := s.store.Server(sid)
	if err != nil {
		return
	}
	hi := map[string]json.RawMessage{}
	if json.Unmarshal(v.HostInfo, &hi) != nil || hi == nil {
		hi = map[string]json.RawMessage{}
	}
	hi["panel"] = mustJSON(u)
	if err := s.store.SetAgentInfo(sid, v.AgentVersion, mustJSON(hi), "", ""); err != nil {
		s.log.Warn("保存节点用的上报地址失败", "sid", sid, "err", err)
	}
}

// restoreReport 切换有结果后写回单台设置；own 为 nil 是旧版本留下的记录，按实际地址写。
func (s *Server) restoreReport(sid string, own *string, u string) error {
	if own != nil {
		u = *own
	}
	v, err := s.store.Server(sid)
	if err != nil || ownReport(v) == u {
		return err
	}
	if _, msg := s.applyAgentConf(v, map[string]any{"reportServer": u}); msg != "" {
		return nil
	}
	return s.store.SaveServer(v)
}

// rolloutRow 服务器列表里「还没切到新地址」的节点：switching 切换中，offline 离线待切，failed 没切成；没有要切的返回 nil。
func (s *Server) rolloutRow(v *store.Server, x *rollout) map[string]any {
	online := s.agent(v.SID) != nil
	if x == nil || v.AgentVersion == "" && !online {
		return nil
	}
	st, why := x.Status, x.Reason
	if st == "pending" {
		if st = "switching"; !online {
			st = "offline"
		} else if !hasFeature(v, protocol.FeaturePanelSwitch) {
			why = "Agent 版本太旧，升级后自动切换"
		}
	}
	return map[string]any{"status": st, "target": x.Target, "current": s.panelOf(v), "reason": why}
}

// agentConfView 编辑页的探针参数与运行状态。
func (s *Server) agentConfView(r *http.Request, v *store.Server) map[string]any {
	cur := s.reportURL(r, v)
	desired, effective, port := s.modeView(v)
	// configured 单台填的，空 = 跟随全局；wanted 设置里要它连的，空 = 都没设；connected 真正连着的，空 = 不知道
	rs := map[string]any{"configured": ownReport(v), "current": cur, "wanted": s.wantPanel(v), "connected": s.panelOf(v)}
	if x := s.rolloutOf(v.SID); x != nil {
		if x.Status == "pending" {
			rs["current"] = x.Previous
		}
		rs["rollout"] = map[string]any{"status": x.Status, "targetReportServer": x.Target, "previousReportServer": x.Previous, "reason": s.rolloutRow(v, x)["reason"]}
	}
	upNote, upBad := s.autoUpNote(v)
	return map[string]any{"reportInterval": s.reportSec(v), "autoUpgradeEnabled": s.nodeAutoUpgrade(v.SID), "autoUpgradeByNode": autoUpLocked(v), "autoUpgradeNote": map[string]any{"text": upNote, "bad": upBad},
		"desiredMode": desired, "effectiveMode": effective, "reportEnabled": desired == "active", "taskPollEnabled": desired == "active",
		"reportServer": cur, "defaultReportServer": s.reportURL(r, &store.Server{}), "port": port,
		"application": s.appView(v), "passiveError": nilIfEmpty(s.passiveWhy(v)), "hasNlxa": hasNlxa(v),
		"runtimeStatus": map[string]any{"reportServer": rs, "controlPlane": map[string]any{"connected": s.agent(v.SID) != nil}}}
}

func (s *Server) agentConfRoutes(a func(string, http.HandlerFunc)) {
	load := func(w http.ResponseWriter, r *http.Request) (*store.Server, string) {
		v, err := s.store.Server(r.PathValue("sid"))
		if rowMissing(w, err, "服务器不存在") {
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
			online := s.agent(v.SID) != nil
			ok(w, map[string]any{"changed": s.needSwitch(v, u), "currentReportServer": s.panelOf(v), "waitingForNode": !online,
				"runtime": map[string]any{"controlPlane": map[string]any{"connected": online}}})
		}
	})
	a("POST /api/admin/servers/{sid}/report-server-rollout/commit", func(w http.ResponseWriter, r *http.Request) {
		v, u := load(w, r)
		if v == nil {
			return
		}
		prevOwn := ownReport(v)
		if _, msg := s.applyAgentConf(v, map[string]any{"reportServer": u}); msg != "" {
			fail(w, 400, "INVALID_URL", msg)
			return
		}
		if goneOrFailed(w, s.store.SaveServer(v), "服务器不存在") {
			return
		}
		need, sent := s.startRollout(v, prevOwn)
		s.audit(r, "agent_report_server_change", map[string]any{"sid": v.SID})
		out := s.agentConfView(r, v)
		out["delivered"], out["waitingForNode"] = sent || !need, need && !sent
		ok(w, out)
	})
	// 不切了：还没切成的恢复原来的设置，没切成的（早就恢复过了）只是不再提示
	a("POST /api/admin/servers/{sid}/report-server-rollout/cancel", func(w http.ResponseWriter, r *http.Request) {
		sid := r.PathValue("sid")
		if x := s.rolloutOf(sid); x != nil {
			if x.Status == "pending" && goneOrFailed(w, s.restoreReport(sid, x.PrevOwn, x.Previous), "服务器不存在") {
				return
			}
			if saveFailed(w, s.setRollout(sid, nil)) {
				return
			}
			s.audit(r, "agent_report_server_change", map[string]any{"sid": sid, "cancel": true})
		}
		v, err := s.store.Server(sid)
		if rowMissing(w, err, "服务器不存在") {
			return
		}
		okMsg(w, "已取消切换", s.agentConfView(r, v))
	})
	a("POST /admin/servers/{sid}/rotate-api-key", func(w http.ResponseWriter, r *http.Request) {
		if _, err := s.store.Server(r.PathValue("sid")); rowMissing(w, err, "服务器不存在") {
			return
		}
		legacyOK(w, map[string]any{"apiKey": randHex(24)}) // 只生成，保存节点时才换上
	})
}

// ---------- 公网 IP 变化时改写地址 ----------

// autoIPv6 「自动更新 IPv6」开着没有（api 是 data.api）；没设过的算开着。
func autoIPv6(api map[string]any) bool { return api["autoUpdateIpv6OnReport"] != false }

// syncHostIP 按节点上的两个开关，把新的公网地址写进 SSH 主机和 IPv6；主机填的是域名就不动。
// moved6：这次报的 IPv6 和上次不一样。没变过的话，面板里写着别的就是站长自己填的，也不动。
func (s *Server) syncHostIP(sid, v4, v6 string, moved6 bool) {
	v, err := s.store.Server(sid)
	if err != nil {
		return
	}
	a, _ := v.Data2("api")
	ssh, _ := v.Data2("ssh")
	var now []string // 改成了哪个
	if ip := net.ParseIP(v.Host); a["autoUpdateHostOnReport"] == true && v4 != "" && v4 != v.Host && (v.Host == "" || ip != nil && ip.To4() != nil) {
		v.Host, ssh["host"], now = v4, v4, append(now, v4)
	}
	if autoIPv6(a) && v6 != "" && v6 != v.IPv6 && (v.IPv6 == "" || moved6 && net.ParseIP(v.IPv6) != nil) {
		v.IPv6, ssh["ipv6"], now = v6, v6, append(now, v6)
	}
	if len(now) == 0 {
		return
	}
	v.SetData("ssh", ssh)
	if s.store.SaveServer(v) == nil {
		s.retargetCred(v)
		s.log.Info("公网 IP 变化，已更新节点地址", "sid", sid)
		// 一台十分钟最多提醒三次：被人控制了来回换地址的，不能把别的告警挤到后面
		if r := s.systemRule("hostAddressChange"); r != nil && inScope(mm(r["scope_json"]), v) && s.loginLimit.take("addr:"+sid, 3) {
			s.emit(r, nEvent{TargetKey: "sid:" + sid, SID: sid, Phase: "notice", Category: "other", Node: v.Name, Type: "hostAddressChange",
				Title: v.Name + "：主机地址已自动更新", Body: "公网 IP 变化，已改为 " + strings.Join(now, " / ")})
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
