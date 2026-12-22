package server

import (
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"time"

	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

func (s *Server) adminRoutes(m *http.ServeMux) {
	a := func(pattern string, h http.HandlerFunc) { m.Handle(pattern, s.requireAdmin(h)) }

	a("GET /api/admin/v1/auth/ws-ticket", func(w http.ResponseWriter, r *http.Request) {
		ok(w, map[string]any{"ticket": s.issueTicket()})
	})
	a("GET /api/admin/v1/auth/second-factor/reminder", func(w http.ResponseWriter, r *http.Request) {
		au, _ := s.adminAuth()
		var until int64
		_, _ = s.store.GetSetting("2fa_reminder_snooze", &until)
		show := au != nil && !au.anyTwoFA() && time.Now().Unix() >= until
		okMsg(w, "ok", map[string]any{"show": show, "telegramAvailable": s.tgPrivateReady()})
	})
	// 暂停两步验证提醒 7 天
	a("POST /api/admin/v1/auth/second-factor/reminder/actions/snooze", func(w http.ResponseWriter, r *http.Request) {
		until := time.Now().Add(7 * 24 * time.Hour).Unix()
		if err := s.store.SetSetting("2fa_reminder_snooze", until); err != nil {
			fail(w, 500, "INTERNAL", "暂停提醒失败")
			return
		}
		okMsg(w, "已暂停提醒 7 天", map[string]any{"snoozedUntil": until})
	})
	a("GET /api/admin/v1/auth/password-context", func(w http.ResponseWriter, r *http.Request) {
		au, _ := s.adminAuth()
		force := au != nil && (au.ForceChange || au.PasswordHash == "")
		ok(w, map[string]any{"forceChange": force, "skipCurrentPassword": force, "passkeyAvailable": s.hasPasskeys(), "preferPasskey": s.hasPasskeys()})
	})
	s.twoFactorRoutes(a)
	s.adminExtraRoutes(a)
	s.stubRoutes(m, a)
	s.nqAdminRoutes(a)
	s.mtrStubRoutes(a)

	// 服务器
	a("GET /api/admin/v1/servers/add-context", func(w http.ResponseWriter, r *http.Request) { ok(w, s.addContext(r)) })
	a("GET /api/admin/v1/servers/overview", func(w http.ResponseWriter, r *http.Request) {
		ok(w, map[string]any{"servers": s.adminServerList(), "groups": s.groupList(true)})
	})
	a("GET /api/admin/v1/servers/{sid}/detail", s.apiServerDetail)
	// 首页节点"…"菜单：复制 IP 地址
	a("GET /api/admin/v1/servers/{sid}/address", func(w http.ResponseWriter, r *http.Request) {
		v, err := s.store.Server(r.PathValue("sid"))
		if err != nil {
			fail(w, 404, "NOT_FOUND", "节点不存在")
			return
		}
		ipv4 := ""
		if ip := net.ParseIP(v.Host); ip != nil && ip.To4() != nil {
			ipv4 = v.Host
		}
		okMsg(w, "ok", map[string]any{"host": "", "port": 22, "username": "", "ipv4": ipv4, "ipv6": v.IPv6})
	})
	a("POST /admin/servers/add", s.apiServerAdd)
	a("POST /admin/servers/{sid}/edit", s.apiServerEdit)
	a("POST /admin/servers/{sid}/stats", s.apiServerDeleteStats)
	a("POST /admin/servers/{sid}/del", s.apiServerDelete)
	a("GET /api/admin/servers/{sid}/agent-config", func(w http.ResponseWriter, r *http.Request) {
		v, err := s.store.Server(r.PathValue("sid"))
		if err != nil {
			fail(w, 404, "NOT_FOUND", "服务器不存在")
			return
		}
		ok(w, s.agentConfView(r, v))
	})
	s.agentConfRoutes(a) // agent_config.go
	for _, meth := range []string{"POST", "PUT", "PATCH"} {
		a(meth+" /api/admin/servers/{sid}/agent-config", func(w http.ResponseWriter, r *http.Request) {
			var b map[string]any
			_ = readJSON(r, &b)
			v, err := s.store.Server(r.PathValue("sid"))
			if err != nil {
				fail(w, 404, "NOT_FOUND", "服务器不存在")
				return
			}
			prev := s.reportURL(r, v)
			dm, _ := b["desiredMode"].(string)
			if dm != "" && dm != "active" && dm != "passive" {
				fail(w, 400, "INVALID_MODE", "通信模式无效")
				return
			}
			_, port, _ := apiInfo(v)
			if p, okP := b["port"].(float64); okP {
				if p < 1 || p > 65535 || p != float64(int(p)) {
					fail(w, 400, "INVALID_PORT", "端口需为 1 到 65535 之间的整数")
					return
				}
				port = int(p)
			}
			if dm != "" {
				if msg := s.modeBlocked(v, isPassive(v), dm == "passive"); msg != "" {
					fail(w, 409, "MODE_SWITCH_BLOCKED", msg)
					return
				}
				setAPIMode(v, dm == "active", port)
				if err := s.store.SaveServer(v); err != nil {
					fail(w, 500, "INTERNAL", "保存失败")
					return
				}
				s.audit(r, "agent_mode_change", map[string]any{"sid": v.SID, "mode": dm, "port": port})
				go s.syncMode(v.SID)
			}
			newURL, msg := s.applyAgentConf(v, b)
			if msg != "" {
				fail(w, 400, "INVALID_VALUE", msg)
				return
			}
			if err := s.store.SaveServer(v); err != nil {
				fail(w, 500, "INTERNAL", "保存失败")
				return
			}
			if newURL != "" {
				s.startRollout(v.SID, newURL, prev)
			}
			s.pushAgentConfig(v.SID)
			okMsg(w, "已保存", s.agentConfView(r, v))
		})
	}
	a("GET /api/admin/nodes/stats", s.apiNodeStats)

	// 安装授权（一条命令接入）
	a("POST /api/admin/v1/node-enrollments", s.apiEnrollCreate)
	a("GET /api/admin/v1/node-enrollments/{id}", s.apiEnrollGet)
	a("GET /api/admin/v1/node-enrollments/{id}/nodes", s.apiEnrollNodes)
	a("DELETE /api/admin/v1/node-enrollments/{id}", func(w http.ResponseWriter, r *http.Request) {
		_ = s.store.DeleteEnrollment(r.PathValue("id"))
		okMsg(w, "已撤销", map[string]any{})
	})

	// 控制台
	s.onboardingRoutes(a)                                             // onboarding.go
	s.orphanRoutes(a)                                                 // orphans.go
	a("GET /api/admin/v1/dashboard/cost", s.apiDashboardCost)         // dashboard_cost.go
	a("GET /api/admin/v1/dashboard/timeline", s.apiDashboardTimeline) // insights.go
}

// ---------- 数据组装 ----------

func (s *Server) groupList(camel bool) []map[string]any {
	gs, _ := s.store.Groups()
	out := make([]map[string]any, 0, len(gs))
	for _, g := range gs {
		if camel {
			out = append(out, map[string]any{"id": g.ID, "name": g.Name, "top": g.Top, "isDefault": g.IsDefault})
		} else {
			out = append(out, map[string]any{"id": g.ID, "name": g.Name})
		}
	}
	return out
}

func (s *Server) addContext(r *http.Request) map[string]any {
	o := origin(r)
	return map[string]any{
		"trafficTimeZone": "Etc/GMT-8", "groups": s.groupList(true), "merchants": s.merchantRows(),
		"pageDefaultReportServer": o, "installScriptUrl": o + "/nodelux/install-nodelux-agent.sh",
		"installContext": map[string]any{
			"setting": map[string]any{
				"site":                map[string]any{"url": o},
				"autodiscovery":       s.discoveryConfigView(r),
				"agent_download_mode": "panel",
			},
			"groups": s.groupList(false), "pageDefaultReportServer": o,
		},
	}
}

type hostInfo struct {
	Platform        string `json:"platform"`
	PlatformVersion string `json:"platformVersion"`
	Hostname        string `json:"hostname"`
	OS              string `json:"os"`
}

func (s *Server) adminServerList() []map[string]any {
	servers, _ := s.store.Servers()
	groups := s.groupNames()
	snap := s.hub.Snapshot()
	now := time.Now()
	mm := s.merchantMap()
	out := make([]map[string]any, 0, len(servers))
	for _, v := range servers {
		mid, mname, murl := merchantFields(v, mm)
		var hi hostInfo
		_ = json.Unmarshal(v.HostInfo, &hi)
		names := []string{}
		for _, id := range v.GroupIDs {
			if n, okG := groups[id]; okG {
				names = append(names, n)
			}
		}
		l := snap[v.SID]
		online := l.Online(now)
		last := v.LastOnline * 1000
		if online {
			last = l.UpdatedAt
		}
		var ver any
		if v.AgentVersion != "" {
			ver = v.AgentVersion
		}
		out = append(out, map[string]any{
			"sid": v.SID, "name": v.Name, "host": v.Host, "ipv6": v.IPv6, "countryCode": v.LocationCode, "countryName": countryZh[v.LocationCode],
			"platformInfo": strings.TrimSpace(hi.Platform + " " + hi.PlatformVersion), "port": 22, "username": "",
			"protocolBadge": protocolBadge(v.Host, v.IPv6), "status": v.Status, "top": v.Top, "expire_time": v.ExpireTime,
			"overLimitFrozen": false, "isOnline": online, "lastReportTime": last, "tags": v.Tags,
			"group_id": v.GroupIDs[0], "group_ids": v.GroupIDs, "group_names": names,
			"merchant_id": mid, "merchant_name": mname, "merchant_admin_url": murl,
			"apiMode": !isPassive(v), "agentMode": modeName(v), "agentVersion": ver, "installProfile": map[string]any{"platform": v.Platform},
			"sshAuthState": s.credState(v.SID),
		})
	}
	return out
}

func (s *Server) serversPageData(r *http.Request) map[string]any {
	d := s.addContext(r)
	d["servers"] = s.adminServerList()
	d["defaultGroupName"] = "默认分组"
	return d
}

func (s *Server) dashboardPageData(r *http.Request) map[string]any {
	servers, _ := s.store.Servers()
	snap := s.hub.Snapshot()
	now := time.Now()
	total, enabled, online := len(servers), 0, 0
	for _, v := range servers {
		if v.Status != 0 {
			enabled++
			if l, okL := snap[v.SID]; okL && l.Online(now) {
				online++
			}
		}
	}
	return map[string]any{
		"pulse":            map[string]any{"total": total, "enabled": enabled, "online": online, "offline": enabled - online, "abnormal": s.alertingNodes(), "statsPending": false},
		"installContext":   nil,
		"onboardingBanner": nil,
		"snapshot":         nil,
	}
}

func (s *Server) apiNodeStats(w http.ResponseWriter, r *http.Request) {
	servers, _ := s.store.Servers()
	var active, private, disabled int
	for _, v := range servers {
		switch v.Status {
		case 1:
			active++
		case 2:
			private++
		default:
			disabled++
		}
	}
	// 全部免费：不限台数（前端把 9999 当作不限）
	usage := map[string]any{"percentage": 0, "remaining": 0, "over": 0, "warningLevel": "normal"}
	ok(w, map[string]any{"total": len(servers), "active": active, "private": private, "disabled": disabled, "abnormal": s.alertingNodes(), "frozen": 0,
		"limit": 9999, "planName": "免费版", "planId": "free", "canAddMore": true,
		"canEdit": true, "canDelete": true, "usage": usage})
}

func (s *Server) apiServerDetail(w http.ResponseWriter, r *http.Request) {
	v, err := s.store.Server(r.PathValue("sid"))
	if err != nil {
		fail(w, 404, "NOT_FOUND", "服务器不存在")
		return
	}
	var data map[string]any
	_ = json.Unmarshal(v.Data, &data)
	if data == nil {
		data = map[string]any{}
	}
	data["tags"] = v.Tags
	if t := sshTarget(v); t.Host != "" { // 编辑页 SSH 主机留空时，用节点地址补上
		data["ssh"] = mergeMap(data["ssh"], map[string]any{"host": t.Host, "port": t.Port, "username": t.Username})
	}
	_, apiPort, _ := apiInfo(v)
	data["api"] = mergeMap(data["api"], map[string]any{"mode": !isPassive(v), "port": apiPort})
	if v.LocationCode != "" {
		data["location"] = mergeMap(data["location"], map[string]any{"code": v.LocationCode})
	}
	online := false
	if l, okL := s.hub.Snapshot()[v.SID]; okL {
		online = l.Online(time.Now())
	}
	ver, verDisp := any(nil), "未检测"
	if v.AgentVersion != "" {
		ver, verDisp = v.AgentVersion, v.AgentVersion
	}
	srv := map[string]any{
		"sid": v.SID, "name": v.Name, "top": v.Top, "status": v.Status, "expire_time": v.ExpireTime, "group_id": v.GroupIDs[0],
		"traffic_limit": v.TrafficLimit, "traffic_reset_day": v.TrafficReset, "traffic_alert_percent": v.TrafficAlertPercent(),
		"traffic_last_reset": lastReset(v), "traffic_calibration_date": calibDate(v), "traffic_calibration_value": calibOffset(v),
		"traffic_direction": v.TrafficDirection(), "last_online": v.LastOnline, "display_index": 0, "disabled": boolInt(v.Status == 0),
		"deleted_at": nil, "merchant_id": nullID(v.MerchantID(), s.merchantMap()), "aff_click_total": v.AffClicks(), "data": data, "group_ids": v.GroupIDs,
		"runtime": map[string]any{"agentVersion": ver, "agentVersionDisplay": verDisp, "versionSeenAt": nil, "versionSeenAtDisplay": "",
			"versionSource": nil, "versionSourceDisplay": "", "agentModeDisplay": modeName(v), "linkPull": isPassive(v), "isOnline": online},
	}
	d := s.addContext(r)
	ok(w, map[string]any{
		"ddnsPluginActive": false, "trafficTimeZone": "Etc/GMT-8",
		"credentialPresence":   mergeMap(s.credState(v.SID), map[string]any{"hasAgentKey": v.APIKey != ""}),
		"sshCredentialWarning": nil, "overLimitFrozen": false, "server": srv,
		"groups": d["groups"], "merchants": s.merchantRows(), "pageDefaultReportServer": d["pageDefaultReportServer"], "installScriptUrl": d["installScriptUrl"],
	})
}

func boolInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

func mergeMap(old any, add map[string]any) map[string]any {
	m, _ := old.(map[string]any)
	if m == nil {
		m = map[string]any{}
	}
	for k, v := range add {
		m[k] = v
	}
	return m
}

// serverForm 是后台添加/编辑表单提交的内容（常用字段单独取出，其余放进 data 原样保存）。
type serverForm struct {
	Name         string         `json:"name"`
	Status       *int           `json:"status"`
	Top          *int64         `json:"top"`
	GroupIDs     []string       `json:"group_ids"`
	Data         map[string]any `json:"data"`
	TrafficLimit *int64         `json:"traffic_limit"`
	TrafficReset *int           `json:"traffic_reset_day"`
	ExpireTime   *int64         `json:"expire_time"`

	TrafficDirection *string `json:"traffic_direction"`
	TrafficAlert     *int64  `json:"traffic_alert_percent"`
	TrafficCalib     *int64  `json:"traffic_calibration_value"`

	MerchantID json.RawMessage `json:"merchant_id"`

	sshErr           error
	confErr, hostErr string
	newURL           string // 改过的上报地址
}

func (s *Server) applyForm(v *store.Server, f *serverForm) {
	if n := strings.TrimSpace(f.Name); n != "" {
		v.Name = n
	}
	if f.Status != nil && *f.Status >= 0 && *f.Status <= 2 {
		v.Status = *f.Status
	}
	if f.Top != nil {
		v.Top = *f.Top
	}
	if len(f.GroupIDs) > 0 {
		known := s.groupNames()
		var ids []string
		for _, id := range f.GroupIDs {
			if _, okG := known[id]; okG {
				ids = append(ids, id)
			}
		}
		if len(ids) > 0 {
			v.GroupIDs = ids
		}
	}
	if f.TrafficLimit != nil && *f.TrafficLimit >= 0 {
		v.TrafficLimit = *f.TrafficLimit
	}
	if f.TrafficReset != nil {
		v.TrafficReset = min(max(*f.TrafficReset, 1), 31)
	}
	if f.ExpireTime != nil && *f.ExpireTime >= 0 {
		v.ExpireTime = *f.ExpireTime
	}
	defer s.applyMerchant(v, f.MerchantID)
	defer s.applyTraffic(v, f)
	if f.Data != nil {
		// SSH 密码 / 私钥加密存到 ssh_credentials，不进 data
		if ssh, okS := f.Data["ssh"].(map[string]any); okS {
			if h, okH := ssh["host"].(string); okH {
				if h = strings.TrimSpace(h); h != v.Host && !validHost(h) {
					f.hostErr = "主机地址只填 IP 或域名，不要带 http://、端口和路径"
				}
				v.Host = h
			}
			if h, okH := ssh["ipv6"].(string); okH {
				if h = strings.TrimSpace(h); h != v.IPv6 && !validHost(h) {
					f.hostErr = "IPv6 地址格式不正确"
				}
				v.IPv6 = h
			}
			if f.hostErr != "" { // 地址不对就不会保存节点，密码也先别动
				for _, k := range []string{"password", "privateKey", "passphrase", "sshKeySourceSid"} {
					delete(ssh, k)
				}
			} else if err := s.saveCredFromForm(v, ssh); err != nil {
				f.sshErr = err
			}
		}
		if loc, okL := f.Data["location"].(map[string]any); okL {
			if manual, _ := loc["manual"].(bool); manual {
				code, _ := loc["code"].(string)
				v.LocationCode = strings.ToUpper(strings.TrimSpace(code))
			} else {
				if c := s.locate(geoIPs(&store.Server{Host: v.Host, IPv6: v.IPv6, Data: mustJSON(f.Data)})...); c != "" { // 自动：按 IP 重新识别；识别不到就保留原来的地区
					v.LocationCode = c
				}
			}
		}
		if n, okN := f.Data["notes"].(string); okN {
			v.Notes = n
		}
		if ip, okI := f.Data["installProfile"].(map[string]any); okI {
			if p, _ := ip["platform"].(string); p == "windows" || p == "unix" {
				v.Platform = p
			}
		}
		ac, okA := f.Data["agentConfig"].(map[string]any) // 表单只带改过的项，和已存的合并
		delete(f.Data, "agentConfig")
		if old, okO := (v.Data2("agentConfig")); okO {
			f.Data["agentConfig"] = old
		}
		if api, okP := f.Data["api"].(map[string]any); okP {
			if h, _ := api["host"].(string); strings.TrimSpace(h) != apiData(v)["host"] && !validHost(strings.TrimSpace(h)) {
				f.hostErr = "Agent API 地址只填 IP 或域名，不要带 http:// 和路径"
			}
		}
		v.Data = mustJSON(f.Data)
		if okA {
			f.newURL, f.confErr = s.applyAgentConf(v, ac)
		}
		if msg := s.takeAPIKey(v); msg != "" {
			f.confErr = msg
		}
		if f.hostErr != "" {
			f.confErr = f.hostErr
		}
	}
}

func failSSH(w http.ResponseWriter, err error) {
	code := "SSH_CREDENTIAL_INVALID"
	if errors.Is(err, errSSHPasswordRequired) {
		code = "SSH_PASSWORD_REQUIRED" // 编辑页会自动跳到密码框
	}
	fail(w, 400, code, err.Error())
}

// validHost 空、IP 或域名；带协议、路径、空格的都不算。
func validHost(h string) bool {
	if h == "" || net.ParseIP(strings.Trim(h, "[]")) != nil {
		return true
	}
	if a, err := netip.ParseAddr(strings.Trim(h, "[]")); err == nil && a.IsValid() {
		return true
	}
	return len(h) <= 253 && !strings.ContainsAny(h, "/\\:?#@%\"'<>[] \t\r\n")
}

func mustJSON(v any) json.RawMessage { b, _ := json.Marshal(v); return b }

func (s *Server) apiServerAdd(w http.ResponseWriter, r *http.Request) {
	var f serverForm
	if err := readJSON(r, &f); err != nil {
		fail(w, 400, "BAD_REQUEST", "请求格式错误")
		return
	}
	if badNameChars(f.Name) {
		fail(w, 400, "INVALID_NAME", badNameMsg)
		return
	}
	if strings.TrimSpace(f.Name) == "" {
		fail(w, 400, "NAME_REQUIRED", "填写服务器名称")
		return
	}
	v := &store.Server{SID: randID(10), Status: 1, TrafficReset: 1, Platform: "unix", APIKey: randHex(24)}
	s.applyForm(v, &f)
	if f.sshErr != nil {
		failSSH(w, f.sshErr)
		return
	}
	if f.confErr != "" {
		fail(w, 400, "INVALID_VALUE", f.confErr)
		return
	}
	defer s.pushProbes(v.SID)
	if err := s.store.SaveServer(v); err != nil {
		fail(w, 500, "INTERNAL", "保存失败")
		return
	}
	okMsg(w, "已添加服务器", map[string]any{"sid": v.SID, "serverId": v.SID})
}

func (s *Server) apiServerEdit(w http.ResponseWriter, r *http.Request) {
	v, err := s.store.Server(r.PathValue("sid"))
	if err != nil {
		fail(w, 404, "NOT_FOUND", "服务器不存在")
		return
	}
	var f serverForm
	if err := readJSON(r, &f); err != nil {
		fail(w, 400, "BAD_REQUEST", "请求格式错误")
		return
	}
	if badNameChars(f.Name) {
		fail(w, 400, "INVALID_NAME", badNameMsg)
		return
	}
	// data 字段做合并，保留未提交的部分
	if f.Data != nil {
		var old map[string]any
		_ = json.Unmarshal(v.Data, &old)
		for k, val := range f.Data {
			if old == nil {
				old = map[string]any{}
			}
			old[k] = val
		}
		f.Data = old
	}
	wasPassive, oldKey, prevURL := isPassive(v), v.APIKey, s.reportURL(r, v)
	s.applyForm(v, &f)
	if f.sshErr != nil {
		failSSH(w, f.sshErr)
		return
	}
	if f.confErr != "" {
		fail(w, 400, "INVALID_VALUE", f.confErr)
		return
	}
	online := s.agent(v.SID) != nil
	if f.newURL != "" && online && !hasFeature(v, protocol.FeaturePanelSwitch) {
		fail(w, 409, "AGENT_TOO_OLD", agentTooOldMsg)
		return
	}
	if msg := s.modeBlocked(v, wasPassive, isPassive(v)); msg != "" {
		fail(w, 409, "MODE_SWITCH_BLOCKED", msg)
		return
	}
	defer s.pushProbes(v.SID)
	if err := s.store.SaveServer(v); err != nil {
		fail(w, 500, "INTERNAL", "保存失败")
		return
	}
	s.pushAgentConfig(v.SID)
	if v.Status == 0 {
		s.hub.Kick(v.SID, "disabled")
	} else if v.APIKey != oldKey {
		s.audit(r, "agent_key_rotated", map[string]any{"sid": v.SID})
		s.hub.Kick(v.SID, "rekey") // 旧密钥马上失效
	}
	go s.syncMode(v.SID)       // 改了通信模式 / 端口：通知探针
	s.pluginNodeUpdated(v.SID) // 名称、地址、到期时间等可能变了
	res := map[string]any{"success": true, "status": 1, "code": 1, "message": "已保存", "msg": "已保存", "data": map[string]any{"sid": v.SID}}
	if f.newURL != "" {
		if s.startRollout(v.SID, f.newURL, prevURL) {
			res["pendingNotice"] = "已下发上报地址切换，等待节点确认"
		} else {
			res["reportServerWaitingForNode"] = map[string]any{"nextReportServer": f.newURL}
		}
	}
	writeJSON(w, 200, res)
}

// apiServerDeleteStats 删除前统计关联数据。
func (s *Server) apiServerDeleteStats(w http.ResponseWriter, r *http.Request) {
	if _, err := s.store.Server(r.PathValue("sid")); err != nil {
		fail(w, 404, "NOT_FOUND", "服务器不存在")
		return
	}
	ok(w, map[string]any{"impact": []map[string]any{{"key": "server", "label": "节点配置", "count": 1}}})
}

func (s *Server) apiServerDelete(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("sid")
	v, err := s.store.Server(sid)
	if err != nil {
		fail(w, 404, "NOT_FOUND", "服务器不存在")
		return
	}
	var req struct {
		Retain bool `json:"retainBillingHistory"`
	}
	_ = readJSON(r, &req)
	if req.Retain {
		s.keepBillingHistory(v)
	}
	if err := s.dropServer(sid); err != nil {
		fail(w, 500, "INTERNAL", "删除失败")
		return
	}
	okMsg(w, "已删除", map[string]any{"sid": sid})
}

// ---------- 安装授权 ----------

func (s *Server) apiEnrollCreate(w http.ResponseWriter, r *http.Request) {
	var req struct {
		TargetSID       string `json:"targetSid"`
		GroupID         string `json:"groupId"`
		ValidityMinutes *int   `json:"validityMinutes"`
		AgentPort       int    `json:"agentPort"`
	}
	_ = readJSON(r, &req)
	if req.TargetSID != "" {
		if _, err := s.store.Server(req.TargetSID); err != nil {
			fail(w, 404, "NOT_FOUND", "服务器不存在")
			return
		}
	}
	mins := 30
	if req.ValidityMinutes != nil {
		mins = *req.ValidityMinutes
	}
	now := time.Now()
	e := store.Enrollment{ID: randID(12), Token: "nlx_" + randHex(20), TargetSID: req.TargetSID, GroupID: req.GroupID, CreatedAt: now.Unix()}
	if e.GroupID == "" {
		e.GroupID = "default"
	}
	var expires any
	var validity any = mins
	if mins > 0 {
		e.ExpiresAt = now.Add(time.Duration(mins) * time.Minute).Unix()
		expires = time.Unix(e.ExpiresAt, 0).UTC().Format(time.RFC3339)
	} else {
		validity = nil
	}
	if err := s.store.CreateEnrollment(e); err != nil {
		fail(w, 500, "INTERNAL", "生成安装授权失败")
		return
	}
	ok(w, map[string]any{"id": e.ID, "token": e.Token, "panelUrl": s.enrollURL(r, req.TargetSID), "communicationMode": "active", "agentPort": 9999,
		"validityMinutes": validity, "permanent": mins <= 0, "expiresAt": expires, "groupName": s.groupNames()[e.GroupID]})
}

func (s *Server) enrollUsable(e *store.Enrollment) bool {
	return e != nil && (e.ExpiresAt == 0 || time.Now().Unix() < e.ExpiresAt)
}

func (s *Server) apiEnrollGet(w http.ResponseWriter, r *http.Request) {
	e, err := s.store.EnrollmentByID(r.PathValue("id"))
	if err != nil {
		fail(w, 404, "NOT_FOUND", "安装授权不存在")
		return
	}
	ok(w, map[string]any{"id": e.ID, "usable": s.enrollUsable(e), "permanent": e.ExpiresAt == 0})
}

// apiEnrollNodes 返回用这条授权接入的节点；state=online 时前台显示"已连接"。
func (s *Server) apiEnrollNodes(w http.ResponseWriter, r *http.Request) {
	e, err := s.store.EnrollmentByID(r.PathValue("id"))
	if err != nil {
		ok(w, map[string]any{"nodes": []any{}, "grant": map[string]any{"usable": false}})
		return
	}
	sids, _ := s.store.EnrollmentNodes(e.ID)
	snap := s.hub.Snapshot()
	now := time.Now()
	nodes := []map[string]any{}
	for _, sid := range sids {
		v, err := s.store.Server(sid)
		if err != nil {
			continue
		}
		state := "pending"
		if l, okL := snap[sid]; okL && l.Online(now) {
			state = "online"
		}
		nodes = append(nodes, map[string]any{"sid": sid, "name": v.Name, "state": state})
	}
	ok(w, map[string]any{"nodes": nodes, "grant": map[string]any{"id": e.ID, "usable": s.enrollUsable(e)}})
}

// applyTraffic 流量方向、提醒比例、手动校准（data 原样保存之后再写，避免被覆盖）。
func (s *Server) applyTraffic(v *store.Server, f *serverForm) {
	if f.TrafficDirection != nil && *f.TrafficDirection != v.TrafficDirection() {
		switch *f.TrafficDirection {
		case "both", "in", "out", "max":
			now := time.Now()
			_, date, _ := v.Calibration()
			used := s.trafficUsed(v, now)
			v.SetData("traffic_direction", *f.TrafficDirection)
			if date > 0 && date >= trafficStart(v, now).Unix() { // 本期校准过：已用量接着当前数字，往后按新方向累加
				v.SetData("traffic_calibration_value", used)
				v.SetData("traffic_calibration_date", now.Unix())
				v.SetData("traffic_calibration_base", s.trafficRaw(v, now))
			}
		}
	}
	if f.TrafficAlert != nil && *f.TrafficAlert > 0 && *f.TrafficAlert <= 100 {
		v.SetData("traffic_alert_percent", *f.TrafficAlert)
	}
	if f.TrafficCalib != nil && *f.TrafficCalib >= 0 {
		cur := s.trafficUsed(v, time.Now())
		diff := *f.TrafficCalib - cur
		if diff < 0 {
			diff = -diff
		}
		if diff > 1<<20 {
			raw := s.trafficRaw(v, time.Now())
			v.SetData("traffic_calibration_value", *f.TrafficCalib)
			v.SetData("traffic_calibration_kind", "manual")
			v.SetData("traffic_calibration_date", time.Now().Unix())
			v.SetData("traffic_calibration_base", raw)
		}
	}
}

func lastReset(v *store.Server) int64 {
	ps := trafficStart(v, time.Now())
	return ps.Unix()
}

// calibDate 本期有手动校准时为校准时间，否则为本期起点（与演示站一致）。
func calibDate(v *store.Server) int64 {
	ps := trafficStart(v, time.Now())
	if _, d, _ := v.Calibration(); d >= ps.Unix() {
		return d
	}
	return ps.Unix()
}

// calibOffset 本期手动校准带来的增减量（未校准或只是重置基线时为 0）。
func calibOffset(v *store.Server) int64 {
	ps := trafficStart(v, time.Now())
	val, d, base := v.Calibration()
	if d <= 0 || d < ps.Unix() || v.DataString("traffic_calibration_kind") == "reset" {
		return 0
	}
	return val - base
}

func nullID(id int64, mm map[int64]store.Merchant) any {
	if _, okM := mm[id]; okM {
		return id
	}
	return nil
}
