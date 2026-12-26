package server

// 偏好：
//   home.sort       首页排序：站点默认（个性化 viewSettings.defaultSort）/ 管理员账号 / 本设备
//   home.network    首页网络读数（aggregate 综合 / isp 三网）：站点默认（viewSettings.defaultNetwork）/ 本设备
//   home.ispRoute   首页三网显示线路：站点设置（viewSettings.showIspRoutes），缺省开
//   admin.onboarding 新手引导进度：管理员账号
// 站点层随 #ds-bootstrap 的 preferences.site 下发给所有人（新版首页、主题 SDK 读它）；
// 账号层只给管理员（preferences.account），用 PUT /api/preferences/{key} 保存。本设备层在浏览器里，主控不管。

import (
	"encoding/json"
	"net/http"
	"time"
)

const (
	settingAccountPrefs = "preferences.account"
	prefMaxBytes        = 4096
)

var prefAccountKeys = map[string]bool{"home.sort": true, "admin.onboarding": true}

// homeSortTypes 首页排序方式（与个性化 homeSortOptions 一致）
func (s *Server) homeSortTypes() map[string]bool {
	out := map[string]bool{}
	if opts, ok := s.persMeta()["homeSortOptions"].([]any); ok {
		for _, o := range opts {
			if m, ok := o.(map[string]any); ok {
				if t, _ := m["type"].(string); t != "" {
					out[t] = true
				}
			}
		}
	}
	return out
}

// normalizePref 按登记表整理一个值；不合法返回 nil
func (s *Server) normalizePref(key string, v any) any {
	var out any
	switch key {
	case "home.sort":
		m, ok := v.(map[string]any)
		if !ok {
			return nil
		}
		t, _ := m["type"].(string)
		d, _ := m["direction"].(string)
		if !s.homeSortTypes()[t] || (d != "asc" && d != "desc") {
			return nil
		}
		out = map[string]any{"type": t, "direction": d}
	case "home.network":
		if x, _ := v.(string); x == "aggregate" || x == "isp" {
			out = x
		}
	case "home.ispRoute":
		if x, ok := v.(bool); ok {
			out = x
		}
	case "admin.onboarding":
		m, ok := v.(map[string]any)
		if !ok {
			return nil
		}
		st, _ := m["status"].(string)
		if st != "active" && st != "dismissed" && st != "completed_dismissed" {
			return nil
		}
		cel, okC := m["mainlineCelebrated"].(bool)
		ms, _ := m["milestones"].(map[string]any)
		nq, okN := ms["viewedNetworkQuality"].(bool)
		if !okC || !okN {
			return nil
		}
		o := map[string]any{"status": st, "mainlineCelebrated": cel, "milestones": map[string]any{"viewedNetworkQuality": nq}}
		for _, k := range []string{"pausedUntil", "dismissedAt"} {
			switch t := m[k].(type) {
			case nil:
				o[k] = nil
			case string:
				if _, err := time.Parse(time.RFC3339, t); err != nil {
					return nil
				}
				o[k] = t
			default:
				return nil
			}
		}
		out = o
	default:
		return nil
	}
	if b, err := json.Marshal(out); err != nil || len(b) > prefMaxBytes {
		return nil
	}
	return out
}

// sitePrefs 站点层偏好（从个性化 viewSettings 取，不合法的不下发）
func (s *Server) sitePrefs() map[string]any {
	out := map[string]any{}
	vs, _ := s.personalization()["viewSettings"].(map[string]any)
	for key, field := range map[string]string{"home.sort": "defaultSort", "home.network": "defaultNetwork", "home.ispRoute": "showIspRoutes"} {
		if v := s.normalizePref(key, vs[field]); v != nil {
			out[key] = v
		}
	}
	return out
}

type accountPref struct {
	Value     any   `json:"value"`
	UpdatedAt int64 `json:"updatedAt"`
}

func (s *Server) accountPrefs() map[string]accountPref {
	m := map[string]accountPref{}
	_, _ = s.store.GetSetting(settingAccountPrefs, &m)
	return m
}

// bootstrapPrefs #ds-bootstrap 里的 preferences：访客只有站点层
func (s *Server) bootstrapPrefs(admin bool) map[string]any {
	out := map[string]any{"site": s.sitePrefs(), "account": nil}
	if admin {
		acc := map[string]any{}
		for k, v := range s.accountPrefs() {
			if prefAccountKeys[k] && s.normalizePref(k, v.Value) != nil {
				acc[k] = v
			}
		}
		if !s.store.ReadFailed(settingAccountPrefs) { // 没读出来时留空（null）：说成「没存过」的话，浏览器会把本机的旧排序存上来，盖掉账号里的
			out["account"] = acc
		}
	}
	return out
}

func (s *Server) preferenceRoutes(m *http.ServeMux) {
	a := func(p string, h http.HandlerFunc) { m.Handle(p, s.requireAdmin(h)) }
	a("GET /api/preferences", func(w http.ResponseWriter, r *http.Request) {
		ok(w, s.bootstrapPrefs(true))
	})
	a("PUT /api/preferences/{key}", func(w http.ResponseWriter, r *http.Request) {
		key := r.PathValue("key")
		if !prefAccountKeys[key] {
			fail(w, 404, "PREFERENCE_NOT_FOUND", "没有这个偏好项，或它不能存到账号")
			return
		}
		var b struct {
			Value any `json:"value"`
		}
		if readJSON(r, &b) != nil {
			fail(w, 400, "BAD_REQUEST", "请求格式错误")
			return
		}
		v := s.normalizePref(key, b.Value)
		if v == nil {
			fail(w, 400, "PREFERENCE_INVALID", "偏好值不合法")
			return
		}
		persMu.Lock()
		all := s.accountPrefs()
		all[key] = accountPref{Value: v, UpdatedAt: time.Now().UnixMilli()}
		err := s.store.SetSetting(settingAccountPrefs, all)
		persMu.Unlock()
		if err != nil {
			fail(w, 500, "INTERNAL", "保存失败", err)
			return
		}
		ok(w, map[string]any{"key": key, "value": v, "updatedAt": all[key].UpdatedAt})
	})
	a("DELETE /api/preferences/{key}", func(w http.ResponseWriter, r *http.Request) {
		key := r.PathValue("key")
		if !prefAccountKeys[key] {
			fail(w, 404, "PREFERENCE_NOT_FOUND", "没有这个偏好项，或它不能存到账号")
			return
		}
		persMu.Lock()
		all := s.accountPrefs()
		delete(all, key)
		err := s.store.SetSetting(settingAccountPrefs, all)
		persMu.Unlock()
		if err != nil {
			fail(w, 500, "INTERNAL", "保存失败", err)
			return
		}
		ok(w, map[string]any{"key": key})
	})
}
