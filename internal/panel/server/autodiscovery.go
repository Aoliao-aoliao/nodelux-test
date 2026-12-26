package server

import (
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"

	"nodelux/internal/panel/store"
)

// 自动发现：用通用安装命令（不绑定节点的安装授权）装上的探针，注册后自动成为节点。
// 打开"需要审批"时，新节点先停用并进入待审核列表，批准后才开始上报；拒绝即删除。

type discoveryConfig struct {
	DefaultCommunicationMode string `json:"defaultCommunicationMode"`
	DefaultAgentPort         int    `json:"defaultAgentPort"`
	EnrollmentValidity       *int   `json:"enrollmentValidityMinutes"`
	ReportServerURL          string `json:"reportServerUrl"`
	DefaultGroup             string `json:"defaultGroup"`
	RequireApproval          bool   `json:"requireApproval"`
}

func (s *Server) discoveryConfig() discoveryConfig {
	thirty := 30
	c := discoveryConfig{DefaultCommunicationMode: "active", DefaultAgentPort: 9999, EnrollmentValidity: &thirty, DefaultGroup: "default"}
	_, _ = s.store.GetSetting("autodiscovery.config", &c)
	if _, okG := s.groupNames()[c.DefaultGroup]; !okG {
		c.DefaultGroup = "default"
	}
	return c
}

func (s *Server) discoveryConfigView(r *http.Request) map[string]any {
	c, def := s.discoveryConfig(), s.agentStrategy().ReportServer
	if def == "" {
		def = origin(r)
	}
	return map[string]any{"defaultCommunicationMode": c.DefaultCommunicationMode, "defaultAgentPort": c.DefaultAgentPort,
		"enrollmentValidityMinutes": c.EnrollmentValidity, "reportServerUrl": c.ReportServerURL, "defaultGroup": c.DefaultGroup,
		"requireApproval": c.RequireApproval, "currentEnrollmentGrantId": s.store.OpenEnrollment(time.Now().Unix()),
		"installScriptUrl": s.reportURL(r, &store.Server{}) + installScriptPath, "agent_download_mode": "panel", "defaultReportServer": def}
}

// markDiscovered 注册时调用：记下发现信息；需要审批则先停用。
func (s *Server) markDiscovered(v *store.Server, hostname, system, version, ip string) {
	state := "approved"
	if s.discoveryConfig().RequireApproval {
		state = "pending"
		v.Status = 0
	}
	v.SetData("discovery", map[string]any{"state": state, "discoveryTime": time.Now().UTC().Format(time.RFC3339),
		"hostname": safeText(hostname), "system": safeText(system), "version": safeText(version), "ip": ip})
}

// discoveryState 待审核的节点已经启用的，不再算待审核。
func discoveryState(v *store.Server) string {
	m, _ := v.Data2("discovery")
	st, _ := m["state"].(string)
	if st == "pending" && v.Status != 0 {
		return "approved"
	}
	return st
}

// approveDiscovered 把待审核记成已批准（审批、或在编辑页 / 列表直接启用），以后再停用也不会回到待审核里被「全部拒绝」删掉。返回是否改了。
func approveDiscovered(v *store.Server) bool {
	m, _ := v.Data2("discovery")
	if m["state"] != "pending" {
		return false
	}
	m["state"], m["approvedAt"] = "approved", time.Now().UTC().Format(time.RFC3339)
	v.SetData("discovery", m)
	return true
}

func (s *Server) noteApproved(r *http.Request, v *store.Server) {
	s.audit(r, "autodiscovery_approved", map[string]any{"sid": v.SID, "name": v.Name})
	s.nodeOnboard("serverApproved", v, "服务器已通过审批："+v.Name, "这台服务器已批准接入，开始正常监控")
}

const staleAfter = 24 * time.Hour

// clearableOffline 「删除离线节点」能删的：启用中、离线满一天的（没上过线的从接入时间算起）。
// 停用的是有意停的，不算；面板刚启动、刚醒来时探针还没连回来，一台都不算。
func (s *Server) clearableOffline(v *store.Server, online bool, now time.Time) bool {
	if online || v.Status == 0 || s.settling(now) {
		return false
	}
	last := max(v.LastOnline, discoveredAt(v))
	return last > 0 && now.Unix()-last >= int64(staleAfter/time.Second)
}

func (s *Server) discoveryItem(v *store.Server, now time.Time) map[string]any {
	m, _ := v.Data2("discovery")
	str := func(k string) string { x, _ := m[k].(string); return x }
	snap := s.hub.Snapshot()
	l, has := snap[v.SID]
	online := has && l.Online(now)
	lastOnline := v.LastOnline
	if online {
		lastOnline = now.Unix()
	}
	system := str("system")
	ver := v.AgentVersion
	if ver == "" {
		ver = str("version")
	}
	gid := v.GroupIDs[0]
	ip := v.Host
	if ip == "" {
		ip = str("ip")
	}
	var lc any
	if lastOnline > 0 {
		lc = lastOnline
	}
	passive, port, _ := apiInfo(v)
	return map[string]any{"_id": v.SID, "id": v.SID, "sid": v.SID, "name": v.Name, "hostname": str("hostname"), "ip": ip,
		"system": system, "version": ver, "api_port": port, "communicationMode": map[bool]string{true: "passive", false: "active"}[passive],
		"group_id": gid, "group_name": s.groupNames()[gid], "status": v.Status, "clearable": s.clearableOffline(v, online, now),
		"data":            map[string]any{"discoveryTime": str("discoveryTime"), "system": system, "version": ver, "ssh": map[string]any{"host": ip}},
		"stat":            map[string]any{"offline": !online, "unknown": !has && v.LastOnline == 0},
		"last_check_time": lc, "last_online_time": lc}
}

func (s *Server) discoveryList(state string) []map[string]any {
	list, _ := s.store.Servers()
	now := time.Now()
	out := []map[string]any{}
	for _, v := range list {
		if discoveryState(v) == state {
			out = append(out, s.discoveryItem(v, now))
		}
	}
	return out
}

// noneDropped 一台都没删掉时的提示。平时说「节点都还在」；有哪一台是提交那一刻连接断开、说不准删没删掉的（见 store.Unsure），不能这么说。
func noneDropped(what string, errs []error) string {
	if slices.ContainsFunc(errs, store.Unsure) {
		return what
	}
	return what + "，节点都还在"
}

// dropServer 删除节点及它名下的所有数据（计划、快照、报告、分享链接等）。
// 提交那一刻连接断开、说不准删没删掉的，DeleteServer 自己会再删一遍：删成了才往下踢连接、停任务、清别的表。
// 再删也连不上数据库时才把「说不准」还回去——那时节点要是其实已经删掉，它的连接和任务要等探针重连或面板重启才清。
func (s *Server) dropServer(sid string) error {
	if err := s.store.DeleteServer(sid); err != nil {
		return err
	}
	s.hub.Kick(sid, "deleted")
	s.stopNodeTasks(sid)
	s.dropExecInfo(sid)
	s.dropNodeMute(sid)
	s.setRollout(sid, nil)
	s.setPassiveListen(sid, 0)
	s.pluginNodeRemoved(sid)
	s.dropNodeIP(sid)
	for _, q := range []string{
		`DELETE FROM ssh_credentials WHERE sid=?`,
		`DELETE FROM ssh_host_keys WHERE sid=?`,
		`DELETE FROM agent_tasks WHERE sid=?`,
		`DELETE FROM unlock_reports WHERE sid=?`,
		`DELETE FROM mtr_snapshots WHERE sid=?`,
		`DELETE FROM mtr_changes WHERE sid=?`,
		`DELETE FROM share_access_logs WHERE token_id IN (SELECT id FROM share_tokens WHERE sid=?)`,
		`DELETE FROM share_tokens WHERE sid=?`,
	} {
		_, _ = s.store.DB.Exec(q, sid)
	}
	mtrMu.Lock()
	s.saveMTRSchedules(sid, nil)
	pols, changed := s.mtrPolicies(), false
	for _, p := range pols {
		same := func(x string) bool { return x == sid }
		n := len(p.Scope.SIDs) + len(p.Scope.ExcludeSIDs)
		p.Scope.SIDs, p.Scope.ExcludeSIDs = slices.DeleteFunc(p.Scope.SIDs, same), slices.DeleteFunc(p.Scope.ExcludeSIDs, same)
		changed = changed || n != len(p.Scope.SIDs)+len(p.Scope.ExcludeSIDs)
	}
	if changed {
		_ = s.saveMTRPolicies(pols)
	}
	mtrMu.Unlock()
	_ = s.store.DeleteSetting("mtr.default." + sid)
	_ = s.nq.DropKV("ipinfo." + sid)
	done := editing("nq.isp")
	if cfg := s.ispConfig(); cfg.Nodes != nil {
		if _, has := cfg.Nodes[sid]; has {
			delete(cfg.Nodes, sid)
			_ = s.nq.SetKV("isp", cfg)
		}
	}
	done()
	unlockMu.Lock()
	if b := s.unlockBlacklist(); b[sid] {
		delete(b, sid)
		_ = s.store.SetSetting("unlock.blacklist", b)
	}
	if p := s.unlockPlans(); p[sid] != nil {
		delete(p, sid)
		_ = s.store.SetSetting("unlock.plans", p)
	}
	unlockMu.Unlock()
	done = editing("nq.nodePref")
	if m := s.netPrefs(); m[sid].TargetID != "" {
		delete(m, sid)
		_ = s.nq.SetKV("nodePref", m)
	}
	done()
	s.metrics.Forget(sid)
	s.nq.ForgetNode(sid)
	return nil
}

func (s *Server) autodiscoveryRoutes(a func(string, http.HandlerFunc)) {
	a("GET /api/admin/autodiscovery/config", func(w http.ResponseWriter, r *http.Request) {
		lack := unread()
		if v := s.discoveryConfigView(r); !lacking(w, lack) { // 没读到的是默认值，不能说成设的就是这样
			ok(w, v)
		}
	})
	a("POST /api/admin/autodiscovery/config", func(w http.ResponseWriter, r *http.Request) {
		var b map[string]any
		_ = readJSON(r, &b)
		lack := unread()
		defer editing("autodiscovery.config")()
		c := s.discoveryConfig()
		if v, okV := b["defaultCommunicationMode"].(string); okV {
			if v != "active" && v != "passive" {
				fail(w, 400, "INVALID_MODE", "通讯方式无效")
				return
			}
			c.DefaultCommunicationMode = v
		}
		if v, okV := b["defaultAgentPort"].(float64); okV {
			if v < 1 || v > 65535 || v != float64(int(v)) {
				fail(w, 400, "INVALID_PORT", "API 端口需为 1 到 65535 之间的整数")
				return
			}
			c.DefaultAgentPort = int(v)
		}
		if raw, has := b["enrollmentValidityMinutes"]; has {
			if raw == nil {
				c.EnrollmentValidity = nil
			} else if v, okV := raw.(float64); okV && v >= 1 && v <= 525600 {
				n := int(v)
				c.EnrollmentValidity = &n
			} else {
				fail(w, 400, "INVALID_VALIDITY", "授权有效期需为正整数分钟，或选择永久")
				return
			}
		}
		if v, okV := b["reportServerUrl"].(string); okV {
			v = strings.TrimRight(strings.TrimSpace(v), "/")
			if v != "" && !validHTTPURL(v) {
				fail(w, 400, "INVALID_URL", "上报地址需为完整的 http:// 或 https:// 地址")
				return
			}
			c.ReportServerURL = v
		}
		if v, okV := b["defaultGroup"].(string); okV {
			if _, okG := s.groupNames()[v]; !okG {
				if !lacking(w, lack) {
					fail(w, 400, "INVALID_GROUP", "分组不存在")
				}
				return
			}
			c.DefaultGroup = v
		}
		if v, okV := b["requireApproval"].(bool); okV {
			c.RequireApproval = v
		}
		if err := s.store.SetSetting("autodiscovery.config", c); err != nil {
			fail(w, 500, "INTERNAL", "保存失败", err)
			return
		}
		s.audit(r, "autodiscovery_config_updated", map[string]any{"requireApproval": c.RequireApproval, "defaultGroup": c.DefaultGroup})
		okMsg(w, "接入设置已保存", s.discoveryConfigView(r))
	})
	list := func(state string) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			lack := unread()
			if v := s.discoveryList(state); !lacking(w, lack) { // 不能显示成没有待审核的节点
				ok(w, v)
			}
		}
	}
	a("GET /admin/autodiscovery/pending", list("pending"))
	a("GET /admin/autodiscovery/discovered", list("approved"))
	one := func(state string) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			v, err := s.store.Server(r.PathValue("sid"))
			if err == nil && discoveryState(v) != state {
				err = store.ErrNotFound
			}
			if rowMissing(w, err, "节点不存在") {
				return
			}
			ok(w, s.discoveryItem(v, time.Now()))
		}
	}
	a("GET /admin/autodiscovery/pending/{sid}", one("pending"))
	a("GET /admin/autodiscovery/server/{sid}", one("approved"))
	a("POST /admin/autodiscovery/approve/{sid}", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			Name    string `json:"name"`
			GroupID string `json:"group_id"`
			Group2  string `json:"groupId"`
		}
		_ = readJSON(r, &b)
		lack := unread()
		v, err := s.store.Server(r.PathValue("sid"))
		if err == nil && discoveryState(v) != "pending" {
			err = store.ErrNotFound
		}
		if rowMissing(w, err, "待审核节点不存在") {
			return
		}
		if n := strings.TrimSpace(b.Name); n != "" {
			if badNameChars(n) {
				fail(w, 400, "INVALID_NAME", badNameMsg)
				return
			}
			v.Name = n
		}
		g := b.GroupID
		if g == "" {
			g = b.Group2
		}
		if g != "" {
			if _, okG := s.groupNames()[g]; !okG {
				if !lacking(w, lack) {
					fail(w, 400, "INVALID_GROUP", "分组不存在")
				}
				return
			}
			v.GroupIDs = []string{g}
		}
		approveDiscovered(v)
		v.Status = 1
		if goneOrFailed(w, s.store.SaveServer(v), "待审核节点不存在") {
			return
		}
		s.pushProbes(v.SID)
		s.noteApproved(r, v)
		okMsg(w, "已批准，探针会在一分钟内开始上报", map[string]any{"sid": v.SID})
	})
	a("POST /admin/autodiscovery/reject/{sid}", func(w http.ResponseWriter, r *http.Request) {
		v, err := s.store.Server(r.PathValue("sid"))
		if err == nil && discoveryState(v) != "pending" {
			err = store.ErrNotFound
		}
		if rowMissing(w, err, "待审核节点不存在") {
			return
		}
		if err := s.dropServer(v.SID); err != nil {
			fail(w, 500, "INTERNAL", "移除失败", err)
			return
		}
		s.audit(r, "autodiscovery_rejected", map[string]any{"sid": v.SID, "name": v.Name})
		okMsg(w, "已拒绝并移除", nil)
	})
	a("POST /admin/autodiscovery/delete/{sid}", func(w http.ResponseWriter, r *http.Request) {
		v, err := s.store.Server(r.PathValue("sid"))
		if err == nil && discoveryState(v) == "" {
			err = store.ErrNotFound
		}
		if rowMissing(w, err, "节点不存在") {
			return
		}
		if err := s.dropKeepingBill(v); err != nil {
			fail(w, 500, "INTERNAL", "删除失败，节点还在："+whyText(err), err)
			return
		}
		s.audit(r, "autodiscovery_deleted", map[string]any{"sid": v.SID, "name": v.Name})
		okMsg(w, "已删除", nil)
	})
	// 批量删除只动确认框里列出的那些（sids）；没带就按当前列表
	listed := func(w http.ResponseWriter, r *http.Request) func(sid string) bool {
		var b struct {
			SIDs *[]string `json:"sids"`
		}
		if readJSON(r, &b) != nil { // 名单读不出来就什么都不删
			fail(w, 400, "BAD_REQUEST", "请求格式错误")
			return nil
		}
		return func(sid string) bool { return b.SIDs == nil || slices.Contains(*b.SIDs, sid) }
	}
	a("POST /admin/autodiscovery/clear-all-pending", func(w http.ResponseWriter, r *http.Request) {
		in := listed(w, r)
		if in == nil {
			return
		}
		list, err := s.store.Servers()
		if err != nil {
			fail(w, 503, "DB_READ_FAILED", dbDownText)
			return
		}
		n, left := 0, 0
		var errs []error
		for _, v := range list {
			if discoveryState(v) != "pending" || !in(v.SID) {
				continue
			}
			if err := s.dropServer(v.SID); err == nil {
				n++
			} else {
				left++
				errs = append(errs, err)
			}
		}
		if n == 0 && left > 0 {
			fail(w, 500, "DELETE_FAILED", noneDropped("拒绝失败", errs), errs...)
			return
		}
		s.audit(r, "autodiscovery_clear_pending", map[string]any{"count": n})
		msg := "已拒绝全部待审核节点"
		if left > 0 {
			msg = fmt.Sprintf("已拒绝 %d 台，%d 台没有删掉，请再试一次", n, left)
		}
		writeJSON(w, 200, map[string]any{"success": true, "count": n, "failedCount": left, "message": msg})
	})
	a("POST /admin/autodiscovery/clear-offline-discovered", func(w http.ResponseWriter, r *http.Request) {
		in := listed(w, r)
		if in == nil {
			return
		}
		list, err := s.store.Servers()
		if err != nil {
			fail(w, 503, "DB_READ_FAILED", dbDownText)
			return
		}
		snap := s.hub.Snapshot()
		now := time.Now()
		n, kept, left := 0, 0, 0
		var errs []error
		for _, v := range list {
			if discoveryState(v) != "approved" || !in(v.SID) {
				continue
			}
			l, has := snap[v.SID]
			online := has && l.Online(now)
			if online {
				continue
			}
			if !s.clearableOffline(v, online, now) {
				kept++
				continue
			}
			if err := s.dropKeepingBill(v); err == nil {
				n++
			} else {
				left++
				errs = append(errs, err)
			}
		}
		if n == 0 && left > 0 {
			fail(w, 500, "DELETE_FAILED", noneDropped("删除失败", errs), errs...)
			return
		}
		s.audit(r, "autodiscovery_clear_offline", map[string]any{"count": n})
		msg := "已删除离线节点"
		if kept > 0 {
			msg = "已删除离线满 24 小时的节点；停用的和离线不到 24 小时的已保留"
		}
		if left > 0 {
			msg = fmt.Sprintf("已删除 %d 台，%d 台没有删掉，请再试一次", n, left)
		}
		writeJSON(w, 200, map[string]any{"success": true, "count": n, "notDeletedCount": kept, "failedCount": left, "message": msg})
	})
}

func discoveredAt(v *store.Server) int64 {
	m, _ := v.Data2("discovery")
	t, _ := m["discoveryTime"].(string)
	if p, err := time.Parse(time.RFC3339, t); err == nil {
		return p.Unix()
	}
	return 0
}
