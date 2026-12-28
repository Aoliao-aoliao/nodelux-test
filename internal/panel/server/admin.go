package server

import (
	"cmp"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/netip"
	"slices"
	"strings"
	"time"

	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

// rowMissing 读一条记录没读到：没有这条的说 gone，其余是数据库暂时读不到，不能说成没有。返回 true 表示已经回过页面了。
func rowMissing(w http.ResponseWriter, err error, gone string) bool {
	switch {
	case err == nil:
		return false
	case errors.Is(err, store.ErrNotFound):
		fail(w, 404, "NOT_FOUND", gone)
	default:
		fail(w, 503, "DB_READ_FAILED", dbDownText)
	}
	return true
}

// goneErr 同上，给不直接回页面的地方用。
func goneErr(err error, gone string) error {
	if errors.Is(err, store.ErrNotFound) {
		return errors.New(gone)
	}
	return errUnread
}

func (s *Server) adminRoutes(m *http.ServeMux) {
	a := func(pattern string, h http.HandlerFunc) { m.Handle(pattern, s.requireAdmin(h)) }

	a("GET /api/admin/v1/auth/ws-ticket", func(w http.ResponseWriter, r *http.Request) {
		sess := s.currentSession(r)
		if sess == nil { // 登录了才进得来，这里读不到是数据库刚断开
			dbDown(w, r)
			return
		}
		ok(w, map[string]any{"ticket": s.issueTicket(sess.ID)})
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
			fail(w, 500, "INTERNAL", "暂停提醒失败", err)
			return
		}
		okMsg(w, "已暂停提醒 7 天", map[string]any{"snoozedUntil": until})
	})
	a("GET /api/admin/v1/auth/password-context", func(w http.ResponseWriter, r *http.Request) {
		lack := unread()
		au, _ := s.adminAuth()
		force := au != nil && (au.ForceChange || au.PasswordHash == "")
		v := map[string]any{"forceChange": force, "skipCurrentPassword": force, "passkeyAvailable": s.hasPasskeys(), "preferPasskey": s.hasPasskeys(),
			"mcpCredentials": len(s.mcpTokens()) + len(s.oauthLoad().Grants)}
		if !lacking(w, lack) { // 不能说成没有通行密钥
			ok(w, v)
		}
	})
	s.twoFactorRoutes(a)
	s.adminExtraRoutes(a)
	s.stubRoutes(m, a)
	s.nqAdminRoutes(a)
	s.mtrStubRoutes(a)

	// 服务器
	a("GET /api/admin/v1/servers/add-context", func(w http.ResponseWriter, r *http.Request) {
		lack := unread()
		if v := s.addContext(r); !lacking(w, lack) { // 不能显示成没有分组、没有商家
			ok(w, v)
		}
	})
	a("GET /api/admin/v1/servers/overview", func(w http.ResponseWriter, r *http.Request) {
		lack := unread()
		v := map[string]any{"servers": s.adminServerList(), "groups": s.groupList(true)}
		if !lacking(w, lack) { // 不能显示成一台节点都没有
			ok(w, v)
		}
	})
	a("GET /api/admin/v1/servers/{sid}/detail", s.apiServerDetail)
	// 首页节点"…"菜单：复制 IP 地址
	a("GET /api/admin/v1/servers/{sid}/address", func(w http.ResponseWriter, r *http.Request) {
		v, err := s.store.Server(r.PathValue("sid"))
		if rowMissing(w, err, "节点不存在") {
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
		if rowMissing(w, err, "服务器不存在") {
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
			if rowMissing(w, err, "服务器不存在") {
				return
			}
			prevOwn := ownReport(v)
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
			_, msg := s.applyAgentConf(v, b)
			if msg != "" {
				fail(w, 400, "INVALID_VALUE", msg)
				return
			}
			if dm != "" {
				if msg := s.modeBlocked(v, isPassive(v), dm == "passive"); msg != "" {
					fail(w, 409, "MODE_SWITCH_BLOCKED", msg)
					return
				}
				setAPIMode(v, dm == "active", port)
			}
			if goneOrFailed(w, s.store.SaveServer(v), "服务器不存在") {
				return
			}
			if err := s.saveAutoUpgrade(v.SID, b); err != nil {
				fail(w, 500, "INTERNAL", "自动升级开关保存失败", err)
				return
			}
			if dm != "" {
				s.audit(r, "agent_mode_change", map[string]any{"sid": v.SID, "mode": dm, "port": port})
				go s.syncMode(v.SID)
			}
			if _, has := b["reportServer"].(string); has {
				s.startRollout(v, prevOwn)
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
	a("DELETE /api/admin/v1/node-enrollments/{id}", s.apiEnrollRevoke)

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
	o, def, st := origin(r), s.reportURL(r, &store.Server{}), s.agentStrategy()
	return map[string]any{
		"trafficTimeZone": "Etc/GMT-8", "groups": s.groupList(true), "merchants": s.merchantRows(),
		"pageDefaultReportServer": def, "installScriptUrl": def + installScriptPath,
		"defaultReportInterval": st.ReportInterval, "defaultAutoUpgrade": st.AutoUpgradeEnabled, // 新节点没改这两项就跟随全局
		"installContext": map[string]any{
			"setting": map[string]any{
				"site":                map[string]any{"url": o},
				"autodiscovery":       s.discoveryConfigView(r),
				"agent_download_mode": "panel",
			},
			"groups": s.groupList(false), "pageDefaultReportServer": def,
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
	rolls, global := s.rollouts(), s.globalReport()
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
		t := sshTarget(v)
		report := ownReport(v)
		if report == "" {
			report = global
		}
		out = append(out, map[string]any{
			"sid": v.SID, "name": v.Name, "host": v.Host, "ipv6": v.IPv6, "countryCode": v.LocationCode, "countryName": countryZh[v.LocationCode],
			"platformInfo": strings.TrimSpace(hi.Platform + " " + hi.PlatformVersion), "port": t.Port, "username": t.Username,
			"protocolBadge": nodeBadge(v), "status": v.Status, "top": v.Top, "expire_time": v.ExpireTime,
			"overLimitFrozen": false, "isOnline": online, "lastReportTime": last, "tags": v.Tags,
			"group_id": v.GroupIDs[0], "group_ids": v.GroupIDs, "group_names": names,
			"merchant_id": mid, "merchant_name": mname, "merchant_admin_url": murl,
			"apiMode": !isPassive(v), "agentMode": modeName(v), "agentVersion": ver, "installProfile": map[string]any{"platform": v.Platform},
			"sshAuthState": s.credState(v.SID), "reportServer": report, "reportSwitch": s.rolloutRow(v, rolls[v.SID]),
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
	servers, err := s.store.Servers()
	if err != nil { // 不能说成 0 台
		fail(w, 503, "DB_READ_FAILED", dbDownText)
		return
	}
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
	// 不限台数（前端把 9999 当作不限）
	usage := map[string]any{"percentage": 0, "remaining": 0, "over": 0, "warningLevel": "normal"}
	ok(w, map[string]any{"total": len(servers), "active": active, "private": private, "disabled": disabled, "abnormal": s.alertingNodes(), "frozen": 0,
		"limit": 9999, "canAddMore": true,
		"canEdit": true, "canDelete": true, "usage": usage})
}

func (s *Server) apiServerDetail(w http.ResponseWriter, r *http.Request) {
	lack := unread()
	v, err := s.store.Server(r.PathValue("sid"))
	if rowMissing(w, err, "服务器不存在") {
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
	// 自动认到的 IPv6、系统只记在列里，data 里没有：不带给编辑页的话，照着保存就冲掉了
	if v.IPv6 != "" {
		data["ssh"] = mergeMap(data["ssh"], map[string]any{"ipv6": v.IPv6})
	}
	if v.Platform != "" {
		data["installProfile"] = mergeMap(data["installProfile"], map[string]any{"platform": v.Platform})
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
	d, cred := s.addContext(r), s.credState(v.SID)
	_, ddns := s.plugins().running("nodelux-ddns")
	if lacking(w, lack) { // 分组、商家、SSH 认证缺了的编辑页不能给：照着保存会把原来的冲掉
		return
	}
	ok(w, map[string]any{
		"ddnsPluginActive": ddns != nil, "trafficTimeZone": "Etc/GMT-8",
		"credentialPresence":   mergeMap(cred, map[string]any{"hasAgentKey": v.APIKey != ""}),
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
	RenewDay     int            `json:"renew_day"` // 点「顺延」改的到期时间：原来是几号

	TrafficDirection *string `json:"traffic_direction"`
	TrafficAlert     *int64  `json:"traffic_alert_percent"`
	TrafficCalib     *int64  `json:"traffic_calibration_value"`

	MerchantID json.RawMessage `json:"merchant_id"`

	sshErr           error
	confErr, hostErr string
	pickErr          string         // 选的分组、商家已经不在了
	agentConf        map[string]any // 表单里的探针参数
	saveCred         func() error   // 写入校验过的 SSH 认证；其他项都通过后再调用
}

func (s *Server) applyForm(v *store.Server, f *serverForm) {
	old := *v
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
			} else if !slices.Contains(v.GroupIDs, id) { // 节点原来就挂着的失效分组，直接去掉
				f.pickErr = "所选分组已被删除，请刷新页面后重新选择"
			}
		}
		if len(ids) == 0 {
			ids = []string{"default"}
		}
		v.GroupIDs = ids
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
	defer func() {
		if !s.applyMerchant(v, f.MerchantID) {
			f.pickErr = "所选商家已被删除，请刷新页面后重新选择"
		}
		if f.pickErr != "" {
			f.confErr, f.sshErr = f.pickErr, nil
		}
	}()
	defer s.applyTraffic(v, f)
	defer func() {
		if !s.moveBaseline(&old, v) {
			f.confErr = dbDownText
		}
	}()
	defer keepRenewDay(v, old.ExpireTime, f.RenewDay)
	if f.Data != nil {
		// SSH 密码 / 私钥加密存到 ssh_credentials，不进 data
		if ssh, okS := f.Data["ssh"].(map[string]any); okS {
			if x, okH := ssh["host"]; okH { // 清空时传的是 null
				h, _ := x.(string)
				if h = strings.TrimSpace(h); h != v.Host && !validHost(h) {
					f.hostErr = "主机地址只填 IP 或域名，不要带 http://、端口和路径"
				}
				v.Host, ssh["host"] = h, h
			}
			if h, okH := ssh["ipv6"].(string); okH {
				h = strings.TrimSpace(h)
				if autoIPv6(joinMap(apiData(v), mm(f.Data["api"]))) { // 开着自动更新：留空不算清空，刚打开开关的也不用等地址再变一次，都用探针报上来的
					if p, _ := s.nodePublicIP(v.SID); h == "" || p.V6 != "" && h == v.IPv6 && !autoIPv6(apiData(v)) {
						h = p.V6
					}
				}
				if h != v.IPv6 && !validHost(h) {
					f.hostErr = "IPv6 地址格式不正确"
				}
				v.IPv6, ssh["ipv6"] = h, h
			}
			f.saveCred, f.sshErr = s.credFromForm(v, ssh)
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
		if conf, okO := (v.Data2("agentConfig")); okO {
			f.Data["agentConfig"] = conf
		}
		if api, okP := f.Data["api"].(map[string]any); okP {
			if h, _ := api["host"].(string); strings.TrimSpace(h) != apiData(v)["host"] && !validHost(strings.TrimSpace(h)) {
				f.hostErr = "Agent API 地址只填 IP 或域名，不要带 http:// 和路径"
			}
		}
		noDays := noCustomDays(mm(f.Data["billing"])) && !noCustomDays(v.Billing()) // 以前就这样存着的，不影响改别的
		v.Data = mustJSON(f.Data)
		if okA {
			f.agentConf = ac
			_, f.confErr = s.applyAgentConf(v, ac)
		}
		if msg := s.takeAPIKey(v); msg != "" {
			f.confErr = msg
		}
		if noDays {
			f.confErr = customDaysMsg
		}
		if f.hostErr != "" {
			f.confErr, f.sshErr = f.hostErr, nil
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
	lack := unread()
	s.applyForm(v, &f)
	if lacking(w, lack) { // 不能说成分组、商家已被删除
		return
	}
	if f.sshErr != nil {
		failSSH(w, f.sshErr)
		return
	}
	if f.confErr != "" {
		fail(w, 400, "INVALID_VALUE", f.confErr)
		return
	}
	if err := s.store.SaveServer(v); err != nil {
		fail(w, 500, "INTERNAL", "保存失败", err)
		return
	}
	if err := f.saveRest(s, v); err != nil { // 认证没存上：节点也不留，重新提交不会多出一台
		_ = s.dropServer(v.SID)
		fail(w, 500, "INTERNAL", "保存失败："+whyText(err), err)
		return
	}
	defer s.pushProbes(v.SID)
	s.audit(r, "server_added", map[string]any{"sid": v.SID, "server": v.Name})
	okMsg(w, "已添加服务器", map[string]any{"sid": v.SID, "serverId": v.SID})
}

// saveRest 节点保存成功后，写入不在节点表里的两项：SSH 认证、自动升级开关。
func (f *serverForm) saveRest(s *Server, v *store.Server) error {
	if f.saveCred != nil {
		if err := f.saveCred(); err != nil {
			return errors.New("SSH 认证写入失败")
		}
	}
	if err := s.saveAutoUpgrade(v.SID, f.agentConf); err != nil {
		return errors.New("自动升级开关写入失败")
	}
	return nil
}

func (s *Server) apiServerEdit(w http.ResponseWriter, r *http.Request) {
	lack := unread()
	v, err := s.store.Server(r.PathValue("sid"))
	if rowMissing(w, err, "服务器不存在") {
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
	f.Data = mergeFormData(v, f.Data)
	wasPassive, wasOn, oldKey, prevOwn := isPassive(v), v.Status != 0, v.APIKey, ownReport(v)
	s.applyForm(v, &f)
	if lacking(w, lack) { // 不能说成分组、商家已被删除；没读到用量就存，校准会算错
		return
	}
	if f.sshErr != nil {
		failSSH(w, f.sshErr)
		return
	}
	if f.confErr != "" {
		fail(w, 400, "INVALID_VALUE", f.confErr)
		return
	}
	_, urlSet := f.agentConf["reportServer"].(string) // 动过上报地址框才会带上；填的和原来一样也要核对节点有没有真的连着它
	if urlSet && s.needSwitch(v, s.wantPanel(v)) && s.agent(v.SID) != nil && !hasFeature(v, protocol.FeaturePanelSwitch) {
		fail(w, 409, "AGENT_TOO_OLD", agentTooOldMsg)
		return
	}
	if msg := s.modeBlocked(v, wasPassive, isPassive(v)); msg != "" {
		fail(w, 409, "MODE_SWITCH_BLOCKED", msg)
		return
	}
	approved := (wasOn || v.Status != 0) && approveDiscovered(v)
	defer s.pushProbes(v.SID)
	if goneOrFailed(w, s.store.SaveServer(v), "服务器不存在") {
		return
	}
	if approved && !wasOn { // 待审核的节点在这里直接启用，等于批准
		s.noteApproved(r, v)
	}
	restErr := f.saveRest(s, v)
	s.audit(r, "server_updated", map[string]any{"sid": v.SID, "server": v.Name})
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
	if urlSet {
		if need, sent := s.startRollout(v, prevOwn); sent {
			res["pendingNotice"] = "已下发上报地址切换，等待节点确认"
		} else if need {
			res["reportServerWaitingForNode"] = map[string]any{"nextReportServer": s.wantPanel(v)}
		}
	}
	if restErr != nil {
		fail(w, 500, "INTERNAL", "节点设置已保存，但"+restErr.Error()+"，请再保存一次", restErr)
		return
	}
	writeJSON(w, 200, res)
}

// 自动续期维护的账单字段：编辑页带回来的是打开页面时的旧值，不能写回去
var renewStateKeys = []string{"status", "nextDecisionAt", "lastFailureReason", "renewDay", "lastRenewedAt"}

// mergeFormData 把表单提交的 data 并进节点现有的 data，没提交的部分保留；没提交 data 时返回 nil。
func mergeFormData(v *store.Server, data map[string]any) map[string]any {
	if data == nil {
		return nil
	}
	old := map[string]any{}
	_ = json.Unmarshal(v.Data, &old)
	delete(old, "agentConfig") // 只有这次提交了探针参数才处理；已存的由 applyForm 保留
	// 自动认到的主机、IPv6、系统只写在列里，data 里还是空的、旧的：只改别的项时，不能拿它盖回去
	if m, has := old["ssh"].(map[string]any); has {
		for k, now := range map[string]string{"host": v.Host, "ipv6": v.IPv6} {
			if x, _ := m[k].(string); x == "" && now != "" {
				m[k] = now
			}
		}
	}
	if m, has := old["installProfile"].(map[string]any); has && v.Platform != "" {
		m["platform"] = v.Platform
	}
	for k, val := range data {
		m, isMap := val.(map[string]any)
		switch {
		case k == "api" && isMap: // 重置密钥等操作只带其中几项，逐项合并
			val = mergeMap(old[k], m)
		case k == "billing" && isMap:
			cur := v.Billing()
			for _, rk := range renewStateKeys {
				if x, has := cur[rk]; has {
					m[rk] = x
				} else {
					delete(m, rk)
				}
			}
			recheckRenew(cur, m)
		}
		old[k] = val
	}
	return old
}

// apiServerDeleteStats 删除前统计关联数据。
func (s *Server) apiServerDeleteStats(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("sid")
	if _, err := s.store.Server(sid); rowMissing(w, err, "服务器不存在") {
		return
	}
	impact := []map[string]any{}
	for _, t := range impactTables {
		n := 0
		for _, table := range t.tables {
			var c int
			if err := s.store.DB.QueryRow(`SELECT COUNT(*) FROM `+table+` WHERE sid=?`, sid).Scan(&c); err != nil && !noTable(err) { // 不能说成没有数据会跟着删掉
				fail(w, 503, "DB_READ_FAILED", dbDownText)
				return
			}
			n += c
		}
		if n > 0 {
			impact = append(impact, map[string]any{"key": t.tables[0], "label": t.label, "count": n})
		}
	}
	ok(w, map[string]any{"impact": impact})
}

// impactTables 删除确认框里统计的关联数据：dropServer 会一起删掉的。
var impactTables = []struct {
	label  string
	tables []string
}{
	{"监控历史（CPU、内存、硬盘等）", []string{"metrics_m", "metrics_h", "disk_h"}},
	{"流量记录", []string{"traffic_hourly"}},
	{"重启记录", []string{"node_events"}},
	{"网络监控历史", []string{"nq_m", "nq_5m", "nq_h", "nq_d"}},
	{"诊断任务", []string{"agent_tasks"}},
	{"解锁检测报告", []string{"unlock_reports"}},
	{"路由快照", []string{"mtr_snapshots", "mtr_changes"}},
	{"分享链接", []string{"share_tokens"}},
	{"SSH 认证", []string{"ssh_credentials"}},
}

func (s *Server) apiServerDelete(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("sid")
	v, err := s.store.Server(sid)
	if rowMissing(w, err, "服务器不存在") {
		return
	}
	var req struct {
		Retain bool `json:"retainBillingHistory"`
	}
	_ = readJSON(r, &req)
	if req.Retain {
		err = s.dropKeepingBill(v)
	} else {
		err = s.dropServer(sid)
	}
	if err != nil {
		fail(w, 500, "INTERNAL", "删除失败，节点还在："+whyText(err), err)
		return
	}
	s.audit(r, "server_deleted", map[string]any{"sid": sid, "server": v.Name, "retainHistory": req.Retain})
	okMsg(w, "已删除", map[string]any{"sid": sid})
}

// ---------- 安装授权 ----------

func (s *Server) apiEnrollCreate(w http.ResponseWriter, r *http.Request) {
	var req struct {
		TargetSID       string `json:"targetSid"`
		GroupID         string `json:"groupId"`
		ValidityMinutes *int   `json:"validityMinutes"`
		Replace         bool   `json:"replace"` // 重新生成：以前的一键安装命令作废
		Mode            string `json:"communicationMode"`
		AgentPort       int    `json:"agentPort"`
	}
	_ = readJSON(r, &req)
	lack := unread()
	mode, port := "active", 9999 // 主动模式用不到端口
	if req.TargetSID != "" {     // 重装已有节点：沿用它的通信模式和端口
		t, err := s.store.Server(req.TargetSID)
		if rowMissing(w, err, "服务器不存在") {
			return
		}
		if p, pt, _ := apiInfo(t); p {
			mode, port = "passive", pt
		}
	} else {
		c := s.discoveryConfig()
		if req.Mode != "active" && req.Mode != "passive" {
			req.Mode = c.DefaultCommunicationMode
		}
		if req.Mode == "passive" {
			if mode, port = "passive", c.DefaultAgentPort; req.AgentPort >= 1 && req.AgentPort <= 65535 {
				port = req.AgentPort
			}
		}
	}
	mins := 30
	if req.ValidityMinutes != nil {
		mins = *req.ValidityMinutes
	}
	now := time.Now()
	e := store.Enrollment{ID: randID(12), Token: "nlx_" + randHex(20), TargetSID: req.TargetSID, GroupID: req.GroupID, CreatedAt: now.Unix()}
	groups := s.groupNames()
	if _, okG := groups[e.GroupID]; !okG {
		e.GroupID = "default"
	}
	if lacking(w, lack) { // 分组、默认的通信方式没读到，生成出来的命令和选的不一样
		return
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
		fail(w, 500, "INTERNAL", "生成安装授权失败", err)
		return
	}
	if req.Replace && e.TargetSID == "" {
		_ = s.store.DropOpenEnrollments(e.ID)
	}
	ok(w, map[string]any{"id": e.ID, "token": e.Token, "panelUrl": s.enrollURL(r, req.TargetSID), "communicationMode": mode, "agentPort": port,
		"validityMinutes": validity, "permanent": mins <= 0, "expiresAt": expires, "groupName": groups[e.GroupID]})
}

// apiEnrollRevoke 撤销安装授权。一键接入的页面上只看得到最近一条，以前复制过、还没过期的命令一起作废。
func (s *Server) apiEnrollRevoke(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	e, err := s.store.EnrollmentByID(id)
	if err != nil && !errors.Is(err, store.ErrNotFound) { // 不知道是哪种授权，只删这一条的话，以前复制过的命令还能用
		fail(w, 503, "DB_READ_FAILED", dbDownText)
		return
	}
	if err == nil && e.TargetSID == "" {
		err = s.store.DropOpenEnrollments("")
	} else {
		err = s.store.DeleteEnrollment(id)
	}
	if err != nil {
		fail(w, 500, "INTERNAL", "撤销安装授权失败", err)
		return
	}
	okMsg(w, "已撤销", map[string]any{})
}

func (s *Server) enrollUsable(e *store.Enrollment) bool {
	return e != nil && (e.ExpiresAt == 0 || time.Now().Unix() < e.ExpiresAt)
}

func (s *Server) apiEnrollGet(w http.ResponseWriter, r *http.Request) {
	e, err := s.store.EnrollmentByID(r.PathValue("id"))
	if rowMissing(w, err, "安装授权不存在") {
		return
	}
	ok(w, map[string]any{"id": e.ID, "usable": s.enrollUsable(e), "permanent": e.ExpiresAt == 0})
}

// apiEnrollNodes 返回用这条授权接入的节点；state=online 时前台显示"已连接"。
func (s *Server) apiEnrollNodes(w http.ResponseWriter, r *http.Request) {
	lack := unread()
	e, err := s.store.EnrollmentByID(r.PathValue("id"))
	if err != nil {
		if !lacking(w, lack) { // 没读到的话，不能说成授权已失效
			ok(w, map[string]any{"nodes": []any{}, "grant": map[string]any{"usable": false}})
		}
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
		l, okL := snap[sid]
		state, hint := s.joinState(v, okL && l.Online(now))
		nodes = append(nodes, map[string]any{"sid": sid, "name": v.Name, "state": state, "hint": hint})
	}
	if lacking(w, lack) {
		return
	}
	ok(w, map[string]any{"nodes": nodes, "grant": map[string]any{"id": e.ID, "usable": s.enrollUsable(e)}})
}

// joinState 用安装命令接入的节点到了哪一步：online 在线，pending 等审核，disabled 停用着（面板不接它的连接），
// registered 注册了还没连上（hint 是排查方向）。
func (s *Server) joinState(v *store.Server, online bool) (state, hint string) {
	switch {
	case online:
		return "online", ""
	case discoveryState(v) == "pending":
		return "pending", ""
	case v.Status == 0:
		return "disabled", ""
	case isPassive(v):
		return "registered", cmp.Or(s.passiveWhy(v), "被动模式要面板去连节点，检查端口有没有放行")
	}
	hint = "面板用了反向代理的，检查有没有转发 WebSocket（Upgrade 和 Connection 两个请求头）"
	if hasNlxa(v) {
		hint += "；没用的，到节点上运行 sudo nlxa logs 看原因"
	}
	return "registered", hint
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

// calibDate 本期有手动校准时为校准时间，否则为本期起点。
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
