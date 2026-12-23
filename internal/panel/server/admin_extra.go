package server

import (
	"net/http"
	"time"
)

// 控制台、服务器管理、安全访问等页面用到的辅助接口；没有数据时返回结构正确的空状态。
func (s *Server) adminExtraRoutes(a func(string, http.HandlerFunc)) {
	// 控制台
	a("GET /api/admin/v1/dashboard/trends", s.apiDashboardTrends) // dashboard_trends.go
	s.dashboardRoutes(a)                                          // 疑似闲置、硬盘预测（dashboard_idle.go）
	a("GET /api/admin/v1/dashboard/versions", s.apiAgentVersions)

	// 服务器管理
	a("GET /api/admin/servers/active-probes/status", s.apiActiveProbeStatus)

	// 安全访问
	a("GET /api/admin/security/stats", s.apiSecurityStats)
	a("GET /api/admin/v1/security/context", func(w http.ResponseWriter, r *http.Request) {
		ap := mm(s.personalization()["assetPreview"])
		ok(w, map[string]any{"websshEnabled": !s.misc().WebSSHOff, "loginNotice": s.loginNotice(),
			"guestVisible": map[string]any{"nodeDetail": s.guestVisible("nodeDetail"), "tags": s.guestVisible("tags"),
				"assetAmount": s.guestVisible("assetAmount"), "purchasePremium": s.guestVisible("purchasePremium"),
				"assetPreviewOn": ap["enabled"] == true}}) // 资产预览关着时，金额对谁都不显示
	})
}

// loginNotice 登录通知现在的状态：勾了哪几种、有没有渠道能收到（群和频道收不到安全通知，不算）。
func (s *Server) loginNotice() map[string]any {
	out := map[string]any{"loginSuccess": false, "loginFailure": false, "accountLocked": false, "reachable": false}
	for _, r := range s.rulesCached() {
		if builtinKey(r) != "security" || !ruleEnabled(r) {
			continue
		}
		ev := mm(mm(r["condition_json"])["events"])
		for _, k := range []string{"loginSuccess", "loginFailure", "accountLocked"} {
			out[k] = ev[k] == true
		}
		for _, ch := range s.ruleChannels(r) {
			okC, _ := s.channelReady(ch)
			if okC && (ch != "telegram" || s.tgPrivateReady()) {
				out["reachable"] = true
			}
		}
		break
	}
	return out
}

func (s *Server) apiAgentVersions(w http.ResponseWriter, r *http.Request) {
	servers, _ := s.store.Servers()
	counts := map[string]int{}
	unknown := 0
	for _, v := range servers {
		if v.AgentVersion == "" {
			unknown++
		} else {
			counts[v.AgentVersion]++
		}
	}
	buckets := []map[string]any{}
	for ver, n := range counts {
		buckets = append(buckets, map[string]any{"version": ver, "count": n})
	}
	state := "ready"
	if len(buckets) == 0 {
		state = "empty"
	}
	okMsg(w, "", map[string]any{"buckets": buckets, "unknownCount": unknown, "state": state,
		"versionSource": map[string]any{"active_poll": 0, "active_report": len(servers) - unknown, "passive_stat": 0, "heartbeat_only": 0}})
}

func (s *Server) apiActiveProbeStatus(w http.ResponseWriter, r *http.Request) {
	list := s.adminServerList()
	snap := s.hub.Snapshot()
	now := time.Now()
	out := make([]map[string]any, 0, len(list))
	for _, v := range list {
		if v["apiMode"] != true || v["status"] == 0 { // 只列启用中的主动模式节点
			continue
		}
		// 探针用长连接收任务，连接活跃就等于"刚轮询过"
		var poll any
		if l, okL := snap[v["sid"].(string)]; okL && l.Online(now) {
			poll = l.UpdatedAt
		}
		// 地区：按节点的国家代码显示中文名（没识别出来才是「未知地区」）
		region := "未知地区"
		if cc, _ := v["countryCode"].(string); cc != "" {
			region = cc
			if nm := countryZh[cc]; nm != "" {
				region = nm
			}
		}
		out = append(out, map[string]any{"sid": v["sid"], "name": v["name"], "region": region, "group_id": v["group_id"],
			"group_ids": v["group_ids"], "online": v["isOnline"], "lastReportTime": v["lastReportTime"], "agentVersion": v["agentVersion"],
			"lastPollAt": poll, "versionSeenAt": nil, "versionSource": "active_report", "queueCount": 0, "queueByType": map[string]any{}})
	}
	okMsg(w, "ok", map[string]any{"servers": out})
}

func (s *Server) apiSecurityStats(w http.ResponseWriter, r *http.Request) {
	au := s.readAuth(w)
	if au == nil {
		return
	}
	tfa, backup := au.anyTwoFA(), len(au.BackupCodes) > 0
	https := isHTTPS(r)
	items := []map[string]any{
		{"name": "管理员使用 argon2id 哈希", "max": 10, "ok": true},
		{"name": "管理员启用2FA", "max": 8, "ok": tfa},
		{"name": "存在有效备份码", "max": 6, "ok": backup},
		{"name": "使用 HTTPS 访问", "max": 6, "ok": https},
		{"name": "Cookie SameSite为Lax/Strict", "max": 4, "ok": true},
		{"name": "后台写操作校验 CSRF", "max": 6, "ok": true},
		{"name": "登录失败限速", "max": 6, "ok": true},
	}
	score, total := 0, 0
	for _, it := range items {
		m := it["max"].(int)
		total += m
		p := 0
		if it["ok"].(bool) {
			p = m
		}
		it["points"] = p
		score += p
	}
	issues := []string{}
	if !tfa {
		issues = append(issues, "管理员未开启两步验证")
	}
	if !https {
		issues = append(issues, "当前未使用 HTTPS 访问")
	}
	today, failed, logins, locked := s.loginCounts()
	writeJSON(w, 200, map[string]any{"totalLogins": logins, "failedAttempts": failed, "lockedAccounts": locked, "todayLogins": today,
		"securityScore": score * 100 / total, "breakdown": items, "issues": issues, "hints": []any{}, "timestamp": time.Now().UnixMilli()})
}
