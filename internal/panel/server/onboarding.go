package server

// 新手引导（控制台顶部的「开始使用」卡片和「可选配置」清单）：
//   GET  /api/admin/v1/onboarding                 当前阶段：hidden / mainline（接入第一台）/ celebrate（第一台已上线）/ checklist（可选配置）
//   POST /api/admin/v1/onboarding {action}  restart/start 开启，dismiss 跳过，pause 暂停 24 小时，celebrate 看过庆祝，complete 完成，viewNetworkQuality 看过网络质量
// 进度存在账号偏好 admin.onboarding 里（前端自己写 dismissed / mainlineCelebrated / 已看网络质量 等），这里只读它并算出各项完成情况。

import (
	"net/http"
	"time"
)

func (s *Server) onboardingPref() map[string]any {
	if p, okP := s.accountPrefs()["admin.onboarding"]; okP {
		if m, _ := s.normalizePref("admin.onboarding", p.Value).(map[string]any); m != nil {
			return m
		}
	}
	return nil
}

// prefTime 偏好里的时间（RFC3339 字符串），转成 Unix 秒；没有或不合法返回 0
func prefTime(v any) int64 {
	if str, okS := v.(string); okS {
		if t, err := time.Parse(time.RFC3339, str); err == nil {
			return t.Unix()
		}
	}
	return 0
}

func (s *Server) onboardingState() map[string]any {
	hidden := func(reason string) map[string]any {
		return map[string]any{"phase": "hidden", "reason": reason, "servers": nil, "firstOnlineNode": nil, "items": nil,
			"pendingCount": 0, "suppress": map[string]any{"twoFactorReminder": false}}
	}
	if demoEnabled() {
		return hidden("demo")
	}
	servers, _ := s.store.Servers()
	snap := s.hub.Snapshot()
	now := time.Now()
	total, online := 0, 0
	var first map[string]any
	hasBilling := false
	for _, v := range servers {
		if v.ExpireTime > 0 {
			hasBilling = true
		}
		if _, okP := bnum(v.Billing(), "price"); okP {
			hasBilling = true
		}
		if v.Status == 0 {
			continue
		}
		total++
		if l, okL := snap[v.SID]; okL && l.Online(now) {
			online++
			if first == nil {
				first = map[string]any{"sid": v.SID, "name": v.Name}
			}
		}
	}
	pref := s.onboardingPref()
	if pref == nil {
		if len(servers) > 0 { // 已经在用的实例不主动弹引导，可在设置里手动开启
			return hidden("existingInstance")
		}
		pref = map[string]any{"status": "active", "mainlineCelebrated": false, "milestones": map[string]any{"viewedNetworkQuality": false}}
	}
	switch pref["status"] {
	case "dismissed":
		return hidden("dismissed")
	case "completed_dismissed":
		return hidden("completed")
	}
	if until := prefTime(pref["pausedUntil"]); until > now.Unix() {
		return hidden("paused")
	}
	out := hidden("")
	out["servers"] = map[string]any{"total": total, "online": online}
	if online == 0 {
		out["phase"] = "mainline"
		return out
	}
	au, _ := s.adminAuth()
	notifyOK := false
	for _, ch := range []string{"telegram", "email", "webhook"} {
		if okC, _ := s.channelReady(ch); okC {
			notifyOK = true
		}
	}
	tfMethod := "totp"
	if okT, _ := s.channelReady("telegram"); okT {
		tfMethod = "telegram"
	}
	ms, _ := pref["milestones"].(map[string]any)
	viewedNQ, _ := ms["viewedNetworkQuality"].(bool)
	items := map[string]any{
		"billing":        map[string]any{"done": hasBilling},
		"notification":   map[string]any{"done": notifyOK},
		"backup":         map[string]any{"done": s.autoBackupOn()},
		"twoFactor":      map[string]any{"done": au.anyTwoFA(), "preferredMethod": tfMethod},
		"networkQuality": map[string]any{"done": viewedNQ},
	}
	pending := 0
	for _, k := range []string{"billing", "notification", "backup", "twoFactor", "networkQuality"} {
		if d, _ := items[k].(map[string]any)["done"].(bool); !d {
			pending++
		}
	}
	out["items"], out["pendingCount"] = items, pending
	if cel, _ := pref["mainlineCelebrated"].(bool); !cel {
		out["phase"], out["firstOnlineNode"] = "celebrate", first
		return out
	}
	out["phase"] = "checklist"
	return out
}

func (s *Server) onboardingRoutes(a func(string, http.HandlerFunc)) {
	a("GET /api/admin/v1/onboarding", func(w http.ResponseWriter, r *http.Request) {
		okMsg(w, "", s.onboardingState())
	})
	a("POST /api/admin/v1/onboarding", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			Action string `json:"action"`
		}
		okAct := map[string]bool{"restart": true, "start": true, "dismiss": true, "pause": true, "celebrate": true, "complete": true, "viewNetworkQuality": true}
		if readJSON(r, &b) != nil || !okAct[b.Action] {
			fail(w, 400, "BAD_REQUEST", "不支持的操作")
			return
		}
		if demoEnabled() {
			fail(w, 403, "DEMO_READONLY", "演示环境不能修改")
			return
		}
		cur := s.onboardingPref()
		nv := map[string]any{"status": "active", "mainlineCelebrated": false, "milestones": map[string]any{"viewedNetworkQuality": false}, "pausedUntil": nil, "dismissedAt": nil}
		if cur != nil {
			for k, v := range cur {
				nv[k] = v
			}
		}
		now := time.Now().UTC()
		msg := "已更新"
		switch b.Action {
		case "restart", "start":
			nv["status"], nv["pausedUntil"], nv["dismissedAt"] = "active", nil, nil
			msg = "已重新开启新手引导"
		case "dismiss":
			nv["status"], nv["dismissedAt"] = "dismissed", now.Format(time.RFC3339)
			msg = "已关闭新手指引"
		case "pause":
			nv["pausedUntil"] = now.Add(24 * time.Hour).Format(time.RFC3339)
			msg = "已暂停指引"
		case "celebrate":
			nv["mainlineCelebrated"] = true
		case "complete":
			nv["status"], nv["dismissedAt"] = "completed_dismissed", now.Format(time.RFC3339)
		case "viewNetworkQuality":
			ms, _ := nv["milestones"].(map[string]any)
			m2 := map[string]any{}
			for k, v := range ms {
				m2[k] = v
			}
			m2["viewedNetworkQuality"] = true
			nv["milestones"] = m2
		}
		persMu.Lock()
		all := s.accountPrefs()
		all["admin.onboarding"] = accountPref{Value: s.normalizePref("admin.onboarding", nv), UpdatedAt: time.Now().UnixMilli()}
		err := s.store.SetSetting(settingAccountPrefs, all)
		persMu.Unlock()
		if err != nil {
			fail(w, 500, "INTERNAL", "保存失败", err)
			return
		}
		okMsg(w, msg, s.onboardingState())
	})
}
