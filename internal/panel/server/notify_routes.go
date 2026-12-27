package server

import (
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"nodelux/internal/panel/store"
)

// ---------- 规则存储 ----------

func (s *Server) loadRules() []map[string]any {
	out, _ := s.readRules()
	return out
}

func (s *Server) readRules() ([]map[string]any, error) {
	rows, err := s.store.DB.Query(`SELECT body FROM notify_rules ORDER BY created_at, id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var b string
		if rows.Scan(&b) != nil {
			continue
		}
		var m map[string]any
		if json.Unmarshal([]byte(b), &m) == nil {
			out = append(out, m)
		}
	}
	return out, rows.Err()
}

func (s *Server) saveRule(r map[string]any) error {
	b, _ := json.Marshal(r)
	_, err := s.store.DB.Exec(`INSERT INTO notify_rules(id,body,created_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body`,
		r["id"], string(b), int64(fnum(r["created_at"], float64(time.Now().Unix()))))
	s.rulesChanged()
	return err
}

// updateRule 改已有的规则；这时已经被删掉的不再存回去。
func (s *Server) updateRule(r map[string]any) error {
	b, _ := json.Marshal(r)
	res, err := s.store.DB.Exec(`UPDATE notify_rules SET body=? WHERE id=?`, string(b), r["id"])
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err == nil && n == 0 {
		return store.ErrNotFound
	}
	s.rulesChanged()
	return nil
}

func (s *Server) findRule(id string) (map[string]any, error) {
	list, err := s.readRules()
	for _, r := range list {
		if fmt.Sprint(r["id"]) == id {
			return r, nil
		}
	}
	return nil, err
}

// ruleFor 同上，给接口用：没找到时已经回了页面，返回 nil。
func (s *Server) ruleFor(w http.ResponseWriter, r *http.Request) map[string]any {
	rule, err := s.findRule(r.PathValue("id"))
	if rule == nil {
		goneOrUnread(w, err != nil, "规则不存在")
	}
	return rule
}

func newRule(name, typ, sourceID string, scope, signal, cond, sup, act map[string]any, enabled bool) map[string]any {
	now := time.Now().Unix()
	src := any(nil)
	srcType := any(nil)
	if sourceID != "" {
		src, srcType = sourceID, "system"
	}
	return map[string]any{"id": newUUID(), "name": name, "enabled": enabled, "type": typ, "source_type": srcType, "source_id": src,
		"scope_json": scope, "signal_json": signal, "condition_json": cond, "suppression_json": sup, "actions_json": act,
		"version": 1, "created_at": now, "updated_at": now, "deleted_at": nil, "lockedParams": map[string]any{}}
}

func defActions() map[string]any {
	return map[string]any{"channelMode": "default", "channels": []any{}, "webhook": map[string]any{"mode": "all"}}
}

// ensureBuiltinRules 首次启动时建好内置规则（已有的不动）。
func (s *Server) ensureBuiltinRules() {
	have := map[string]bool{}
	rules, err := s.readRules()
	if err != nil { // 没读出来就先不补：当成没有会再建一套，之后每条通知都发两遍
		return
	}
	for _, r := range rules {
		if id, ok := r["source_id"].(string); ok {
			have[id] = true
		}
	}
	all := map[string]any{"mode": "all", "excludeSids": []any{}}
	b := func(k string) map[string]any { return map[string]any{"builtin": k} }
	defs := []map[string]any{
		newRule("服务异常", "builtin", "service-status:builtin", map[string]any{"mode": "all", "excludeTargetIds": []any{}}, b("service-status"),
			map[string]any{"events": map[string]any{"httpAvailability": true}, "params": map[string]any{"failureMinutes": 5}}, map[string]any{}, defActions(), true),
		newRule("掉线与恢复", "builtin", "node-status:builtin", all, b("node-status"),
			map[string]any{"events": map[string]any{"serverOffline": true}, "params": map[string]any{"offlineDelaySec": 120, "offlineDelayActiveSec": 120}}, map[string]any{}, defActions(), true),
		newRule("登录与安全", "builtin", "security:builtin", all, b("security"),
			map[string]any{"events": map[string]any{"loginSuccess": false, "loginFailure": true, "accountLocked": true, "loginPathChange": true, "twoFactorChange": true,
				"sensitiveExport": true, "mcpCredentialCreated": true, "mcpTokenNewNetwork": true, "mcpCredentialReplayed": true},
				"params": map[string]any{"loginFailureDebounceWindow": 300000, "loginFailureDebounceThreshold": 3}}, map[string]any{}, defActions(), true),
		newRule("新服务器接入", "builtin", "node-onboarding:builtin", all, b("node-onboarding"),
			map[string]any{"events": map[string]any{"newServerDiscovered": true, "serverApproved": true}, "params": map[string]any{}}, map[string]any{}, defActions(), true),
		newRule("状态汇总", "builtin", "status-summary:builtin", all, b("status-summary"),
			map[string]any{"events": map[string]any{"statusSummary": true}, "params": map[string]any{"times": []any{"09:00"}}}, map[string]any{}, defActions(), false),
		newRule("接收消息", "builtin", "inbound-webhook:builtin", all, b("inbound-webhook"),
			map[string]any{"events": map[string]any{"inboundMessage": true}, "params": map[string]any{}}, map[string]any{}, defActions(), true),
		newRule("心跳超时", "builtin", "inbound-heartbeat:builtin", all, b("inbound-heartbeat"),
			map[string]any{"events": map[string]any{"heartbeatMissed": true}, "params": map[string]any{}}, map[string]any{}, defActions(), true),
		newRule("线路变更", "builtin", "route-policy:builtin", all, b("route-policy"),
			map[string]any{"events": map[string]any{"routeChange": true}, "params": map[string]any{}}, map[string]any{}, defActions(), true),
		newRule("系统提醒", "builtin", "system-notice:builtin", all, b("system-notice"),
			map[string]any{"events": map[string]any{"storageCapacity": true, "storageGrowth": true, "backupFailed": true, "hostAddressChange": true, "pluginStatus": true},
				"params": map[string]any{"warningThresholdMb": 500, "growthWarningMbPerDay": 50}}, map[string]any{}, defActions(), true),
		newRule("流量提醒", "traffic-threshold", "traffic:builtin", all, map[string]any{"metric": "traffic.ratio", "period": "billing", "thresholdSource": "server"},
			map[string]any{"thresholds": []any{80}, "forecast": true, "notifyPeriodReset": true}, map[string]any{}, defActions(), true),
		newRule("续费提醒", "server-renewal", "renewal:builtin", all, map[string]any{"metric": "renewal.event"},
			map[string]any{"events": []any{"reminder"}, "reminderDays": []any{7, 3, 1}, "graceIntervalHours": 24}, map[string]any{"cooldownSec": 0, "dedupSec": 3600}, defActions(), true),
	}
	for i, d := range defs {
		if !have[d["source_id"].(string)] {
			d["created_at"] = int64(fnum(d["created_at"], 0)) - int64(len(defs)-i) // 保持内置规则排在前面
			_ = s.saveRule(d)
		}
	}
}

func ruleView(r map[string]any) map[string]any {
	out := joinMap(r, map[string]any{"effectiveCondition": r["condition_json"]})
	if out["lockedParams"] == nil {
		out["lockedParams"] = map[string]any{}
	}
	return out
}

var ruleTypes = []string{"stats", "traffic-threshold", "service-status", "monitor", "mtr-route-change", "server-renewal"}

// ---------- 路由 ----------

func (s *Server) notifyRoutes(m *http.ServeMux) {
	a := func(p string, h http.HandlerFunc) { m.Handle(p, s.requireAdmin(h)) }
	const base = "/api/admin/v1/notification"
	// 读一项设置给页面看。没读出来时不能给默认值：页面会显示成没配置过，照着再存一次，原来的就没了
	conf := func(path, key string, view func() any) {
		a("GET "+base+path, func(w http.ResponseWriter, r *http.Request) {
			v := view()
			if s.store.ReadFailed(key) {
				fail(w, 503, "DB_READ_FAILED", dbDownText)
				return
			}
			ok(w, v)
		})
	}

	// 规则
	a("GET "+base+"/alert-rules", func(w http.ResponseWriter, r *http.Request) {
		lack := unread()
		list, err := s.readRules()
		if err != nil {
			fail(w, 503, "DB_READ_FAILED", dbDownText)
			return
		}
		off, _ := strconv.Atoi(r.URL.Query().Get("offset"))
		lim, _ := strconv.Atoi(r.URL.Query().Get("limit"))
		if lim <= 0 || lim > 500 {
			lim = 200
		}
		firing, _ := s.firingCounts()
		servers, _ := s.store.Servers()
		out := []any{}
		for i, x := range list {
			if i >= off && len(out) < lim {
				v := ruleView(x)
				v["runtime"] = map[string]any{"firing": firing[fmt.Sprint(x["id"])]}
				if l := s.monitorLink(x, servers); l != nil {
					v["monitorLink"] = l
				}
				out = append(out, v)
			}
		}
		if lacking(w, lack) { // 节点、检测计划没读出来，会说成「范围里没有服务器」
			return
		}
		okMsg(w, "获取规则列表成功", out)
	})
	a("GET "+base+"/alert-rules/message-catalog", func(w http.ResponseWriter, r *http.Request) {
		name, u := s.site2()
		out := messageCatalog()
		out["sourceSite"], out["dynamicBuiltinRules"] = map[string]any{"name": name, "url": u}, s.pluginRuleCatalog()
		ok(w, out)
	})
	a("POST "+base+"/alert-rules", func(w http.ResponseWriter, r *http.Request) {
		var req map[string]any
		if readJSON(r, &req) != nil {
			fail(w, 400, "BAD_REQUEST", "请求格式错误")
			return
		}
		typ := fmt.Sprint(req["type"])
		if !slices.Contains(ruleTypes, typ) {
			fail(w, 400, "INVALID_TYPE", "不支持的规则类型")
			return
		}
		rule := newRule("", typ, "", mm(req["scope"]), mm(req["signal"]), mm(req["condition"]), mm(req["suppression"]), mm(req["actions"]), req["enabled"] != false)
		if msg := applyRuleBody(rule, req); msg != "" {
			fail(w, 400, "INVALID_RULE", msg)
			return
		}
		if err := s.saveRule(rule); err != nil {
			fail(w, 500, "INTERNAL", "创建规则失败", err)
			return
		}
		okMsg(w, "规则已创建", ruleView(rule))
	})
	a("PUT "+base+"/alert-rules/{id}", func(w http.ResponseWriter, r *http.Request) {
		rule := s.ruleFor(w, r)
		if rule == nil {
			return
		}
		var req map[string]any
		if readJSON(r, &req) != nil {
			fail(w, 400, "BAD_REQUEST", "请求格式错误")
			return
		}
		before := ruleCore(rule)
		for k, dst := range map[string]string{"scope": "scope_json", "signal": "signal_json", "condition": "condition_json", "suppression": "suppression_json", "actions": "actions_json"} {
			if v, ok := req[k].(map[string]any); ok {
				old := mm(rule[dst])
				if k == "scope" { // 范围整体换掉，不然改之前选的分组、服务器还会留着
					old = map[string]any{}
				}
				merged := joinMap(old, v)
				for kk, vv := range v { // 前端用 null 表示删除该项
					if vv == nil {
						delete(merged, kk)
					}
				}
				rule[dst] = merged
			}
		}
		if rule["type"] == "builtin" {
			if c, ok := req["condition"].(map[string]any); ok { // 内置规则的事件开关与参数整体替换为前端提交的值
				cur := mm(rule["condition_json"])
				cur["events"] = joinMap(mm(cur["events"]), mm(c["events"]))
				cur["params"] = joinMap(mm(cur["params"]), mm(c["params"]))
				rule["condition_json"] = cur
			}
		}
		if msg := applyRuleBody(rule, req); msg != "" {
			fail(w, 400, "INVALID_RULE", msg)
			return
		}
		rule["version"] = fnum(rule["version"], 1) + 1
		rule["updated_at"] = time.Now().Unix()
		if goneOrFailed(w, s.updateRule(rule), "规则不存在") {
			return
		}
		if ruleCore(rule) != before { // 只改名字、渠道时不重来，免得正在告警的又通知一遍
			s.resetRuleState(fmt.Sprint(rule["id"]))
		}
		okMsg(w, "规则已保存", ruleView(rule))
	})
	a("DELETE "+base+"/alert-rules/{id}", func(w http.ResponseWriter, r *http.Request) {
		rule := s.ruleFor(w, r)
		if rule == nil {
			return
		}
		if rule["source_id"] != nil {
			fail(w, 400, "BUILTIN_RULE", "内置规则不能删除，可以停用")
			return
		}
		if _, err := s.store.DB.Exec(`DELETE FROM notify_rules WHERE id=?`, rule["id"]); saveFailed(w, err) {
			return
		}
		s.rulesChanged()
		s.resetRuleState(fmt.Sprint(rule["id"]))
		okMsg(w, "规则已删除", nil)
	})
	for _, act := range []string{"enable", "disable"} {
		on := act == "enable"
		a("POST "+base+"/alert-rules/{id}/actions/"+act, func(w http.ResponseWriter, r *http.Request) {
			rule := s.ruleFor(w, r)
			if rule == nil {
				return
			}
			rule["enabled"], rule["updated_at"] = on, time.Now().Unix()
			if goneOrFailed(w, s.updateRule(rule), "规则不存在") {
				return
			}
			if !on {
				s.resetRuleState(fmt.Sprint(rule["id"]))
			}
			okMsg(w, map[bool]string{true: "规则已启用", false: "规则已停用"}[on], ruleView(rule))
		})
	}
	a("POST "+base+"/alert-rules/{id}/actions/test", func(w http.ResponseWriter, r *http.Request) {
		rule := s.ruleFor(w, r)
		if rule == nil {
			return
		}
		var req struct {
			SID   string `json:"sid"`
			Stage string `json:"stage"`
		}
		_ = readJSON(r, &req)
		id := s.emit(rule, s.testEvent(rule, req.SID, req.Stage))
		if why := s.testSkipped(id); why != "" {
			fail(w, 409, "NOT_SENT", "没有发出去："+why)
			return
		}
		okMsg(w, "测试通知已发送", map[string]any{"eventId": id})
	})
	a("POST "+base+"/alert-rules/{id}/actions/preview", func(w http.ResponseWriter, r *http.Request) {
		rule := s.ruleFor(w, r)
		if rule == nil {
			return
		}
		var req struct {
			SID string `json:"sid"`
		}
		_ = readJSON(r, &req)
		lack := unread()
		out := s.previewRule(rule, req.SID, time.Now())
		if lacking(w, lack) { // 节点没读出来，会说成「规则范围里没有服务器」
			return
		}
		okMsg(w, "", out)
	})
	a("GET "+base+"/alert-rules/{id}/runtime-targets", func(w http.ResponseWriter, r *http.Request) {
		okMsg(w, "", s.runtimeTargets(r.PathValue("id")))
	})

	// 通知设置（默认渠道、免打扰、来源行）
	conf("/policy", keyPolicy, func() any { return s.policy() })
	a("POST "+base+"/policy", func(w http.ResponseWriter, r *http.Request) {
		var sent json.RawMessage
		err := readJSON(r, &sent) // 先收完再排队：这个人网络卡住时，别人照样能保存
		defer editing(keyPolicy)()
		p := s.policy()
		if err != nil || len(sent) > 0 && json.Unmarshal(sent, &p) != nil {
			fail(w, 400, "BAD_REQUEST", "请求格式错误")
			return
		}
		chs := []string{}
		for _, c := range p.DefaultChannels {
			if slices.Contains(notifyChannels, c) && !slices.Contains(chs, c) {
				chs = append(chs, c)
			}
		}
		p.DefaultChannels = chs
		if !slices.Contains([]string{"name", "none", "name_url"}, p.SourceDisplay) {
			p.SourceDisplay = "name_url"
		}
		if _, ok1 := parseHM(p.DoNotDisturb.Start); !ok1 && p.DoNotDisturb.Enabled {
			fail(w, 400, "INVALID_TIME", "免打扰时间格式需为 HH:MM")
			return
		}
		if _, ok2 := parseHM(p.DoNotDisturb.End); !ok2 && p.DoNotDisturb.Enabled {
			fail(w, 400, "INVALID_TIME", "免打扰时间格式需为 HH:MM")
			return
		}
		if d := p.DoNotDisturb; d.Enabled && d.Start == d.End {
			fail(w, 400, "INVALID_TIME", "免打扰的开始和结束时间不能相同")
			return
		}
		if err := s.store.SetSetting(keyPolicy, p); err != nil {
			fail(w, 500, "INTERNAL", "保存失败", err)
			return
		}
		okMsg(w, "通知设置已保存", p)
	})

	// Telegram
	conf("/telegram/config", keyTG, func() any {
		c := s.tgConf()
		return map[string]any{"enabled": c.Enabled, "hasToken": c.Token != "", "chatIds": nonNil(c.ChatIDs), "webhook": c.Webhook, "baseApiUrl": c.BaseAPIURL}
	})
	a("POST "+base+"/telegram/config", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Enabled    bool     `json:"enabled"`
			Token      string   `json:"token"`
			KeepToken  bool     `json:"keepToken"`
			ChatIDs    []string `json:"chatIds"`
			Webhook    bool     `json:"webhook"`
			BaseAPIURL string   `json:"baseApiUrl"`
		}
		if readJSON(r, &req) != nil {
			fail(w, 400, "BAD_REQUEST", "请求格式错误")
			return
		}
		defer editing(keyTG)()
		c := s.tgConf()
		base := strings.TrimRight(strings.TrimSpace(req.BaseAPIURL), "/")
		if base == "https://api.telegram.org" {
			base = ""
		}
		if base != "" {
			if u, err := url.Parse(base); err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" || u.User != nil {
				fail(w, 400, "INVALID_URL", "API 基础地址无效")
				return
			}
		}
		if base != c.BaseAPIURL && strings.TrimSpace(req.Token) == "" && c.Token != "" {
			fail(w, 400, "TOKEN_REQUIRED", "更改 API 基础地址后，请重新填写 Bot Token")
			return
		}
		if t := strings.TrimSpace(req.Token); t != "" {
			if strings.ContainsAny(t, "/?# \r\n") {
				fail(w, 400, "INVALID_TOKEN", "Bot Token 格式无效")
				return
			}
			c.Token = t
		} else if !req.KeepToken {
			c.Token = ""
		}
		ids := []string{}
		for _, id := range splitItems(req.ChatIDs) {
			if !chatIDForm.MatchString(id) {
				fail(w, 400, "INVALID_CHAT_ID", "Chat ID 应为数字（群以 - 开头）或 @频道名："+id)
				return
			}
			if !slices.Contains(ids, id) {
				ids = append(ids, id)
			}
		}
		if len(ids) > 20 {
			fail(w, 400, "TOO_MANY", "最多填 20 个 Chat ID")
			return
		}
		c.Enabled, c.ChatIDs, c.Webhook, c.BaseAPIURL = req.Enabled, ids, req.Webhook, base
		if err := s.store.SetSetting(keyTG, c); err != nil {
			fail(w, 500, "INTERNAL", "保存失败", err)
			return
		}
		out := map[string]any{"enabled": c.Enabled, "hasToken": c.Token != "", "chatIds": ids, "webhook": c.Webhook, "baseApiUrl": c.BaseAPIURL}
		if msg := s.codeChannelWarning("telegram"); msg != "" {
			out["warning"] = msg
		}
		ok(w, out)
	})
	a("POST "+base+"/telegram/actions/test", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			ChatIDs []string `json:"chatIds"`
		}
		_ = readJSON(r, &req)
		c := s.tgConf()
		if c.Token == "" {
			fail(w, 400, "NOT_CONFIGURED", "请先填写 Bot Token")
			return
		}
		ids := req.ChatIDs
		if len(ids) == 0 {
			ids = c.ChatIDs
		}
		if len(ids) == 0 {
			fail(w, 400, "NO_RECIPIENTS", "请先填写 Chat ID")
			return
		}
		site, u := s.site2()
		msg := outMsg{Icon: "🔔", Title: "测试通知", Body: "这是一条来自 " + site + " 的测试消息", At: time.Now(), Site: site, SiteURL: u}
		for _, id := range ids {
			if err := s.sendTelegram(c, id, s.tgMessage(msg, s.policy().SourceDisplay, isPrivateChat(id))); err != nil {
				fail(w, 424, "SEND_FAILED", "发送到 "+id+" 失败："+classify(err).text)
				return
			}
		}
		okMsg(w, "测试通知已发送", nil)
	})

	// 邮件
	emailView := func(c emailConfig) map[string]any {
		return map[string]any{"enabled": c.Enabled, "host": c.Host, "port": c.Port, "secure": c.Secure, "auth_user": c.AuthUser, "has_pass": c.AuthPass != "",
			"from_name": c.FromName, "from_address": c.FromAddress, "default_to": nonNil(c.DefaultTo), "default_cc": nonNil(c.DefaultCC),
			"default_bcc": nonNil(c.DefaultBCC), "rate_limit_per_min": c.RatePerMin}
	}
	conf("/email/config", keyEmail, func() any { return emailView(s.emailConf()) })
	a("POST "+base+"/email/config", func(w http.ResponseWriter, r *http.Request) {
		var req emailConfig
		if readJSON(r, &req) != nil {
			fail(w, 400, "BAD_REQUEST", "请求格式错误")
			return
		}
		defer editing(keyEmail)()
		old := s.emailConf()
		req.Host = strings.TrimSpace(req.Host)
		if req.AuthPass == "" && req.AuthUser != "" && old.AuthPass != "" { // 留空表示不修改密码
			if req.AuthUser != old.AuthUser { // 密码是跟着账号的：不能拿旧的去登录，也不能悄悄清空
				fail(w, 400, "PASSWORD_REQUIRED", "更换用户名后，请重新填写密码")
				return
			}
			if req.Host != "" && !strings.EqualFold(req.Host, old.Host) {
				fail(w, 400, "PASSWORD_REQUIRED", "更换 SMTP 服务器后，请重新填写密码")
				return
			}
			req.AuthPass = old.AuthPass
		}
		req.DefaultTo, req.DefaultCC, req.DefaultBCC = splitItems(req.DefaultTo), splitItems(req.DefaultCC), splitItems(req.DefaultBCC)
		if strings.ContainsAny(req.Host, "/ \r\n") {
			fail(w, 400, "INVALID_HOST", "SMTP 服务器地址无效")
			return
		}
		if req.Port < 0 || req.Port > 65535 {
			fail(w, 400, "INVALID_PORT", "端口范围 1–65535")
			return
		}
		if req.FromAddress != "" && !validEmail(req.FromAddress) {
			fail(w, 400, "INVALID_EMAIL", "发件人邮箱格式无效")
			return
		}
		for _, l := range [][]string{req.DefaultTo, req.DefaultCC, req.DefaultBCC} {
			for _, x := range l {
				if !validEmail(x) {
					fail(w, 400, "INVALID_EMAIL", "邮箱格式无效："+x)
					return
				}
			}
		}
		if strings.ContainsAny(req.FromName, "\r\n") {
			fail(w, 400, "INVALID_NAME", "发件人名称无效")
			return
		}
		if req.RatePerMin <= 0 {
			req.RatePerMin = 60
		}
		if err := s.store.SetSetting(keyEmail, req); err != nil {
			fail(w, 500, "INTERNAL", "保存失败", err)
			return
		}
		out := emailView(req)
		if msg := s.codeChannelWarning("email"); msg != "" {
			out["warning"] = msg
		}
		ok(w, out)
	})
	a("POST "+base+"/email/test", func(w http.ResponseWriter, r *http.Request) {
		c := s.emailConf()
		site, _ := s.site2()
		refused, err := mailOut(c, c.DefaultTo, "["+site+"] 测试邮件", "这是一封来自 "+site+" 的测试邮件。")
		if err != nil {
			fail(w, 424, "SEND_FAILED", "发送失败："+classify(err).text)
			return
		}
		if refused != "" {
			fail(w, 424, "SEND_FAILED", "其他人已发送，有收件人没收到："+refused)
			return
		}
		okMsg(w, "测试邮件已发送", nil)
	})

	// Webhook
	conf("/webhook/configs", keyWebhooks, func() any {
		out := []any{}
		for _, h := range s.webhooks() {
			out = append(out, map[string]any{"id": h.ID, "name": h.Name, "enabled": h.Enabled, "masked_url": maskURL(h.URL), "method": h.Method,
				"created_at": h.CreatedAt, "updated_at": h.UpdatedAt})
		}
		return out
	})
	a("GET "+base+"/webhook/config/{id}", func(w http.ResponseWriter, r *http.Request) {
		for _, h := range s.webhooks() {
			if h.ID == r.PathValue("id") {
				ok(w, h)
				return
			}
		}
		goneOrUnread(w, s.store.ReadFailed(keyWebhooks), "Webhook 不存在")
	})
	a("POST "+base+"/webhook/config", func(w http.ResponseWriter, r *http.Request) {
		var req webhookConfig
		if readJSON(r, &req) != nil {
			fail(w, 400, "BAD_REQUEST", "请求格式错误")
			return
		}
		if msg := checkWebhook(&req); msg != "" {
			fail(w, 400, "INVALID_WEBHOOK", msg)
			return
		}
		defer editing(keyWebhooks)()
		list := s.webhooks()
		now := time.Now().Unix()
		found := false
		for i := range list {
			if req.ID != "" && list[i].ID == req.ID {
				req.CreatedAt, req.UpdatedAt = list[i].CreatedAt, now
				list[i], found = req, true
			}
		}
		if !found {
			if len(list) >= 20 {
				fail(w, 400, "TOO_MANY", "最多 20 个 Webhook")
				return
			}
			req.ID, req.CreatedAt, req.UpdatedAt = newUUID(), now, now
			list = append(list, req)
		}
		if err := s.store.SetSetting(keyWebhooks, list); err != nil {
			fail(w, 500, "INTERNAL", "保存失败", err)
			return
		}
		s.audit(r, "notification_webhook_config_upserted", map[string]any{"name": req.Name})
		okMsg(w, "Webhook 已保存", req)
	})
	a("DELETE "+base+"/webhook/config/{id}", func(w http.ResponseWriter, r *http.Request) {
		defer editing(keyWebhooks)()
		list := s.webhooks()
		out := list[:0]
		for _, h := range list {
			if h.ID != r.PathValue("id") {
				out = append(out, h)
			}
		}
		if err := s.store.SetSetting(keyWebhooks, out); err != nil {
			fail(w, 500, "INTERNAL", "删除失败", err)
			return
		}
		s.audit(r, "notification_webhook_config_deleted", nil)
		okMsg(w, "Webhook 已删除", nil)
	})
	a("POST "+base+"/webhook/test", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			webhookConfig
			WebhookID string         `json:"webhook_id"`
			TestData  map[string]any `json:"test_data"`
		}
		if readJSON(r, &req) != nil {
			fail(w, 400, "BAD_REQUEST", "请求格式错误")
			return
		}
		h := req.webhookConfig
		if req.WebhookID != "" {
			found := false
			for _, x := range s.webhooks() {
				if x.ID == req.WebhookID {
					h, found = x, true
				}
			}
			if !found {
				goneOrUnread(w, s.store.ReadFailed(keyWebhooks), "Webhook 不存在")
				return
			}
		} else if msg := checkWebhook(&h); msg != "" {
			fail(w, 400, "INVALID_WEBHOOK", msg)
			return
		}
		site, u := s.site2()
		vars := webhookVars(outMsg{Title: "测试通知", Body: "这是一条来自 " + site + " 的测试消息", Type: "test", At: time.Now(), Site: site, SiteURL: u})
		for k, v := range req.TestData {
			if sv, ok := v.(string); ok {
				vars[k] = sv
			}
		}
		code, err := s.sendWebhook(h, vars)
		if err != nil {
			fail(w, 424, "SEND_FAILED", "测试失败："+classify(err).text)
			return
		}
		okMsg(w, "测试成功", map[string]any{"status": code})
	})

	// 接收入口（外部系统推消息进来）
	s.inboundRoutes(a, base)

	// 日志记录方式
	conf("/logs/mode", keyLogMode, func() any { return s.logModes() })
	a("POST "+base+"/logs/mode", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Channel string `json:"channel"`
			Mode    string `json:"mode"`
			TTL     int64  `json:"ttlSeconds"`
		}
		_ = readJSON(r, &req)
		if req.TTL < 60 || req.TTL > 3600 {
			req.TTL = 1800
		}
		until := s.logFullUntil()
		for _, ch := range []string{"email", "webhook"} {
			if req.Channel != "all" && req.Channel != ch {
				continue
			}
			delete(until, ch)
			if req.Mode == "full" {
				until[ch] = time.Now().Unix() + req.TTL
			}
		}
		if err := s.store.SetSetting(keyLogMode, until); err != nil {
			fail(w, 500, "INTERNAL", "保存失败", err)
			return
		}
		s.audit(r, "notification_logs_mode_updated", map[string]any{"mode": req.Mode})
		ok(w, s.logModes())
	})

	// 单台节点的通知静默
	muteGet := func() map[string]map[string]any {
		m := map[string]map[string]any{}
		_, _ = s.store.GetSetting(keyNodeMute, &m)
		return m
	}
	applyMute := func(m map[string]map[string]any, sid string, req map[string]any) map[string]any {
		switch {
		case req["clear_mute"] == true:
			delete(m, sid)
			return map[string]any{"mute_until": 0, "muteForever": false}
		case req["muteForever"] == true:
			m[sid] = map[string]any{"mute_until": 0, "muteForever": true}
		default:
			mins := fnum(req["mute_minutes"], 0)
			if mins <= 0 || mins > 525600 {
				return nil
			}
			m[sid] = map[string]any{"mute_until": time.Now().Unix() + int64(mins*60), "muteForever": false}
		}
		return m[sid]
	}
	a("GET "+base+"/nodes/settings", func(w http.ResponseWriter, r *http.Request) {
		all := muteGet()
		nodes := map[string]any{}
		want := strings.Split(r.URL.Query().Get("sids"), ",")
		for sid, c := range all {
			if r.URL.Query().Get("sids") == "" || slices.Contains(want, sid) {
				nodes[sid] = c
			}
		}
		if s.store.ReadFailed(keyNodeMute) { // 不能显示成都没有静默
			fail(w, 503, "DB_READ_FAILED", dbDownText)
			return
		}
		okMsg(w, "获取节点静默成功", map[string]any{"key": "notification_node_overrides_v1", "version": 1, "updated_at": time.Now().Unix(), "nodes": nodes})
	})
	a("PUT "+base+"/nodes/{sid}/settings", func(w http.ResponseWriter, r *http.Request) {
		if _, err := s.store.Server(r.PathValue("sid")); err != nil {
			goneOrUnread(w, !errors.Is(err, store.ErrNotFound), "服务器不存在")
			return
		}
		var req map[string]any
		_ = readJSON(r, &req)
		nodeMuteMu.Lock()
		defer nodeMuteMu.Unlock()
		m := muteGet()
		c := applyMute(m, r.PathValue("sid"), req)
		if c == nil {
			fail(w, 400, "INVALID_MINUTES", "静默分钟数需在 1–525600 之间")
			return
		}
		if err := s.store.SetSetting(keyNodeMute, m); err != nil {
			fail(w, 500, "INTERNAL", "保存失败", err)
			return
		}
		okMsg(w, "已更新静默设置", map[string]any{"config": c})
	})
	a("POST "+base+"/nodes/settings/batch", func(w http.ResponseWriter, r *http.Request) {
		var req map[string]any
		_ = readJSON(r, &req)
		sids := uniqIDs(append(strs(mm(req["targets"])["sids"]), strs(req["sids"])...), 1000)
		patch := req
		if p, okP := req["patch"].(map[string]any); okP {
			patch = p
		}
		if len(sids) == 0 {
			fail(w, 400, "BAD_REQUEST", "请选择节点")
			return
		}
		if applyMute(map[string]map[string]any{}, "", patch) == nil {
			fail(w, 400, "INVALID_MINUTES", "静默分钟数需在 1–525600 之间")
			return
		}
		down := false
		sids = slices.DeleteFunc(sids, func(sid string) bool {
			_, err := s.store.Server(sid)
			down = down || err != nil && !errors.Is(err, store.ErrNotFound)
			return err != nil
		})
		if down || len(sids) == 0 {
			goneOrUnread(w, down, "选中的节点都不存在，请刷新列表")
			return
		}
		nodeMuteMu.Lock()
		defer nodeMuteMu.Unlock()
		m := muteGet()
		n := 0
		for _, sid := range sids {
			if applyMute(m, sid, patch) != nil {
				n++
			}
		}
		if err := s.store.SetSetting(keyNodeMute, m); err != nil {
			fail(w, 500, "INTERNAL", "保存失败", err)
			return
		}
		okMsg(w, fmt.Sprintf("已更新 %d 个节点的通知静默", n), map[string]any{"total": n, "message": fmt.Sprintf("已更新 %d 个节点的通知静默", n)})
	})

	// 通知规则页需要的服务器列表
	a("GET /admin/notification/servers", func(w http.ResponseWriter, r *http.Request) {
		servers, err := s.store.Servers()
		if err != nil {
			legacyFail(w, 503, "DB_READ_FAILED", dbDownText)
			return
		}
		out := []any{}
		for _, v := range servers {
			out = append(out, map[string]any{"sid": v.SID, "name": v.Name, "group_ids": v.GroupIDs, "group_id": firstOr(v.GroupIDs, "default"),
				"traffic_limit": v.TrafficLimit, "expire_time": nullInt(v.ExpireTime), "status": v.Status})
		}
		legacyOK(w, out)
	})

	s.notifyRecordRoutes(a)
}

var nodeMuteMu sync.Mutex // 改单台静默（keyNodeMute）时持有

// dropNodeMute 节点删除后去掉它的静默。
func (s *Server) dropNodeMute(sid string) {
	nodeMuteMu.Lock()
	defer nodeMuteMu.Unlock()
	m := map[string]map[string]any{}
	_, _ = s.store.GetSetting(keyNodeMute, &m)
	if _, has := m[sid]; has {
		delete(m, sid)
		_ = s.store.SetSetting(keyNodeMute, m)
	}
}

func nonNil(a []string) []string {
	if a == nil {
		return []string{}
	}
	return a
}

func firstOr(a []string, d string) string {
	if len(a) > 0 {
		return a[0]
	}
	return d
}

func nullInt(v int64) any {
	if v <= 0 {
		return nil
	}
	return v
}

func checkWebhook(h *webhookConfig) string {
	h.Name = strings.TrimSpace(h.Name)
	if h.Name == "" {
		h.Name = "Webhook"
	}
	if utf8.RuneCountInString(h.Name) > 100 {
		return "名称不超过 100 字符"
	}
	u, err := url.Parse(strings.TrimSpace(h.URL))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil {
		return "Webhook 地址需为 http(s) 地址"
	}
	h.URL = u.String()
	if h.Method != "PUT" {
		h.Method = "POST"
	}
	if h.Timeout < 1000 || h.Timeout > 120000 {
		h.Timeout = 10000
	}
	if h.RetryCount < 0 || h.RetryCount > 10 {
		return "重试次数范围 1–10"
	}
	if len(h.BodyTemplate) > 20000 {
		return "消息体模板过长"
	}
	if len(h.Headers) > 30 {
		return "请求头过多"
	}
	for k, v := range h.Headers {
		if strings.ContainsAny(k+v, "\r\n") || k == "" {
			return "请求头格式无效"
		}
	}
	return ""
}

// applyRuleBody 把名称、启用状态写进规则并做校验。
func applyRuleBody(rule, req map[string]any) string {
	if n, ok := req["name"].(string); ok && strings.TrimSpace(n) != "" {
		rule["name"] = strings.TrimSpace(n)
	}
	name := fmt.Sprint(rule["name"])
	if strings.TrimSpace(name) == "" || rule["name"] == nil {
		return "请填写规则名称"
	}
	if utf8.RuneCountInString(name) > 100 {
		return "规则名称不超过 100 字符"
	}
	if e, ok := req["enabled"].(bool); ok {
		rule["enabled"] = e
	}
	act := mm(rule["actions_json"])
	if act["channelMode"] != "only" && act["channelMode"] != "add" {
		act["channelMode"] = "default"
	}
	if msg := checkMessage(act); msg != "" {
		return msg
	}
	rule["actions_json"] = act
	cond := mm(rule["condition_json"])
	ths := nums(cond["thresholds"]) // 从小到大
	for _, t := range ths {
		if t < 0 || t > 1e7 {
			return "阈值超出范围"
		}
	}
	metric := fmt.Sprint(mm(rule["signal_json"])["metric"])
	if rule["type"] != "stats" || metric == "combo" {
		return ""
	}
	if len(ths) == 0 {
		return "请填写告警阈值"
	}
	return checkRecover(metric, cond, ths[0])
}

// checkRecover 单独填了恢复线的，看填得对不对，line 是最低的告警线。比告警线高的话，还在超标就算恢复，会反复通知。
func checkRecover(metric string, cond map[string]any, line float64) string {
	v := cond["recoveryBelow"]
	if metric == "bandwidth" {
		v = cond["recoveryMbps"]
	}
	if v == nil {
		return ""
	}
	switch rec := fnum(v, math.NaN()); {
	case math.IsNaN(rec) || rec < 0:
		return "恢复线要填数字，不能小于 0"
	case rec == 0 && metric != "bandwidth": // 不会有比 0 还低的，永远不算恢复
		return "恢复线要大于 0"
	case rec > line:
		return "恢复线不能比告警线（" + fmtNum(line) + metricUnit[metric] + "）高"
	}
	return ""
}

func (s *Server) resetRuleState(id string) {
	n := s.nt()
	n.mu.Lock()
	for k := range n.state {
		if strings.HasPrefix(k, id+"|") {
			delete(n.state, k)
			n.dirty = true
		}
	}
	n.mu.Unlock()
}

// alertObject 告警状态的键对应的对象：节点、「节点 → 目标」或服务的名称。
func (s *Server) alertObject(key string) (sid, name string) {
	node := func(id string) string {
		if v, err := s.store.Server(id); err == nil {
			return v.Name
		}
		return id
	}
	target := func(id string) string {
		if s.nq != nil {
			if t := s.nq.Target(id); t != nil {
				return t.Name
			}
		}
		return id
	}
	kind, rest, _ := strings.Cut(key, ":")
	switch kind {
	case "monitor":
		tid, sid, _ := strings.Cut(rest, ":")
		return sid, node(sid) + " → " + target(tid)
	case "target":
		return "", target(rest)
	}
	sid, disk, _ := strings.Cut(strings.TrimPrefix(key, "sid:"), ":disk:")
	if disk != "" {
		return sid, node(sid) + "（" + disk + "）"
	}
	return sid, node(sid)
}

// runtimeTargets 规则当前仍在告警的节点。
func (s *Server) runtimeTargets(ruleID string) []any {
	rule, _ := s.findRule(ruleID)
	n := s.nt()
	n.mu.Lock()
	type kv struct {
		key string
		st  alertState
	}
	var list []kv
	for k, st := range n.state {
		if strings.HasPrefix(k, ruleID+"|") && st.Firing {
			list = append(list, kv{strings.TrimPrefix(k, ruleID+"|"), *st})
		}
	}
	n.mu.Unlock()
	sort.Slice(list, func(i, j int) bool { return list[i].key < list[j].key })
	metric := fmt.Sprint(mm(rule["signal_json"])["metric"])
	out := []any{}
	for _, x := range list {
		sid, name := s.alertObject(x.key)
		out = append(out, map[string]any{"sid": sid, "name": name, "targetKey": x.key, "since": x.st.FiredAt,
			"indicators": []any{alertIndicator(rule, metric, x.key, x.st)}})
	}
	return out
}

// alertIndicator 「正在告警」弹窗里的当前值。
func alertIndicator(rule map[string]any, metric, key string, st alertState) map[string]any {
	since := func(t int64) string { return fmtDur(max(0, time.Now().Unix()-t)) }
	switch {
	case strings.HasPrefix(key, "monitor:"):
		if st.Value < 0 {
			return map[string]any{"label": "延迟", "text": "无响应"}
		}
		return map[string]any{"label": "延迟", "text": fmtNum(math.Round(st.Value)) + "ms"}
	case strings.HasPrefix(key, "target:"):
		return map[string]any{"label": "已连续失败", "text": since(st.FiredAt)}
	case builtinKey(rule) == "node-status":
		return map[string]any{"label": "已离线", "text": since(cmp.Or(st.Since, st.FiredAt))}
	case metric == "combo":
		return map[string]any{"label": "组合条件", "text": "已持续 " + since(st.FiredAt)}
	case rule["type"] == "traffic-threshold":
		return map[string]any{"label": "已用流量", "currentValue": math.Round(st.Value*10) / 10, "unit": "%", "threshold": st.Level}
	}
	lbl := metricLabel[metric]
	if lbl == "" {
		lbl = "当前值"
	}
	return map[string]any{"label": lbl, "currentValue": math.Round(st.Value*10) / 10, "unit": strings.TrimSpace(metricUnit[metric]), "threshold": st.Level}
}
