package server

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strings"

	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

// 设置中心：概览、通用设置保存、性能档位、数据库能力等。

type miscSettings struct {
	Debug          bool   `json:"debug"`
	LegacyFrontend bool   `json:"legacy_frontend"`
	AgentDownload  string `json:"agent_download_mode"`
	AgentURL       string `json:"neko_status_url"`
	PerfMode       string `json:"perf_mode"`
	WebSSHOff      bool   `json:"webssh_off"`
}

func (s *Server) misc() miscSettings {
	v := miscSettings{AgentDownload: "panel", PerfMode: "balanced"}
	_, _ = s.store.GetSetting("settings.misc", &v)
	return v
}

var perfModes = map[string]map[string]any{
	"eco":         {"name": "节能模式", "polling_interval": 10000, "websocket_interval": 5000},
	"balanced":    {"name": "平衡模式", "polling_interval": 3000, "websocket_interval": 2000},
	"performance": {"name": "高性能模式", "polling_interval": 1500, "websocket_interval": 1000},
}

func (s *Server) applyPerf() {
	if m, okk := perfModes[s.misc().PerfMode]; okk {
		s.pushMs = m["websocket_interval"].(int)
	}
}

func (s *Server) panelUpdateInfo() map[string]any {
	return map[string]any{"currentVersion": AppVersion, "currentChannel": "stable", "currentBaseVersion": AppVersion,
		"localCompat": map[string]any{"schemaVersion": store.SchemaVersion()}, "helperVersion": nil, "mode": "command",
		"canSwitchChannel": false, "demoMode": false, "command": "nlx update", "commandByChannel": nil,
		"running": false, "pending": false, "status": nil}
}

func (s *Server) settingsOverview() map[string]any {
	name, siteURL := s.site2()
	ms := s.misc()
	dav := s.webdavCfg()
	s.agentsMu.Lock()
	conn := len(s.agents)
	s.agentsMu.Unlock()
	return map[string]any{
		"site": map[string]any{"url": siteURL, "name": name}, "debug": ms.Debug, "legacy_frontend": ms.LegacyFrontend,
		"webssh_enabled": !ms.WebSSHOff, "neko_status_url": ms.AgentURL, "agent_download_mode": "panel",
		"agentLinkStatus": map[string]any{"enabled": true, "connected": conn},
		"webdav": map[string]any{"enabled": dav.Enabled, "baseUrl": dav.BaseURL, "username": dav.Username,
			"hasPassword": dav.Password != "", "rootPath": dav.RootPath},
		"panelUpdate": s.panelUpdateInfo(), "defaultTab": "tab-basic", "defaultAdvancedTab": "tab-database",
	}
}

func validHTTPURL(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Host != "" && u.User == nil
}

func cleanDavRoot(p string) (string, bool) {
	p = strings.ReplaceAll(strings.TrimSpace(p), "\\", "/")
	var parts []string
	for _, x := range strings.Split(p, "/") {
		if x == "" {
			continue
		}
		if x == "." || x == ".." || strings.ContainsRune(x, 0) {
			return "", false
		}
		parts = append(parts, x)
	}
	if len(parts) == 0 {
		return davDefaultRoot, true
	}
	return "/" + strings.Join(parts, "/"), true
}

// saveSettings 处理 POST /admin/setting：只认识的键才保存。
func (s *Server) saveSettings(w http.ResponseWriter, r *http.Request) {
	var body map[string]json.RawMessage
	if err := readJSON(r, &body); err != nil {
		legacyFail(w, 400, "INVALID_BODY", "参数不正确")
		return
	}
	str := func(k string) (string, bool) {
		v, okk := body[k]
		if !okk {
			return "", false
		}
		var x string
		_ = json.Unmarshal(v, &x)
		return strings.TrimSpace(x), true
	}
	bln := func(k string) (bool, bool) {
		v, okk := body[k]
		if !okk {
			return false, false
		}
		var x bool
		_ = json.Unmarshal(v, &x)
		return x, true
	}
	changed := []string{}
	if raw, okk := body["site"]; okk {
		var site map[string]string
		_ = json.Unmarshal(raw, &site)
		if n, has := site["name"]; has {
			n = strings.TrimSpace(n)
			if n == "" || len([]rune(n)) > 64 || badNameChars(n) {
				legacyFail(w, 400, "INVALID_NAME", "站点名称需为 1–64 个字，且不能含 < > \" ' ` 等符号")
				return
			}
			st := s.site()
			st.Name = n
			_ = s.store.SetSetting("site", st)
			changed = append(changed, "site.name")
		}
		if u, has := site["url"]; has {
			u = strings.TrimRight(strings.TrimSpace(u), "/")
			if u != "" && !validHTTPURL(u) {
				legacyFail(w, 400, "INVALID_URL", "站点网址需以 http:// 或 https:// 开头")
				return
			}
			_ = s.store.SetSetting("site.url", u)
			changed = append(changed, "site.url")
		}
	}
	ms := s.misc()
	msChanged := false
	if v, okk := bln("debug"); okk {
		ms.Debug, msChanged = v, true
	}
	if v, okk := bln("legacy_frontend"); okk {
		ms.LegacyFrontend, msChanged = v, true
	}
	if v, okk := bln("webssh_enabled"); okk {
		ms.WebSSHOff, msChanged = !v, true
		if !v {
			s.dropSessionSecretsExcept("") // 文件管理的连接也断开
		}
		changed = append(changed, "webssh_enabled")
	}
	if v, okk := str("agent_download_mode"); okk {
		if v != "smart" && v != "github" && v != "panel" {
			legacyFail(w, 400, "INVALID_MODE", "下载来源不正确")
			return
		}
		ms.AgentDownload, msChanged = v, true
	}
	if v, okk := str("neko_status_url"); okk {
		if v != "" && !validHTTPURL(v) {
			legacyFail(w, 400, "INVALID_URL", "下载地址需以 http:// 或 https:// 开头")
			return
		}
		ms.AgentURL, msChanged = v, true
	}
	mb := map[string]any{}
	for _, k := range []string{"public_files_url_prefix", "public_files_rate_limit.enabled", "public_files_rate_limit.per_minute"} {
		if v, okk := body[k]; okk {
			var x any
			_ = json.Unmarshal(v, &x)
			mb[k] = x
		}
	}
	if len(mb) > 0 {
		if msg := s.saveMediaSettings(mb); msg != "" {
			legacyFail(w, 400, "INVALID_VALUE", msg)
			return
		}
		changed = append(changed, "public_files")
	}
	if msChanged {
		_ = s.store.SetSetting("settings.misc", ms)
		changed = append(changed, "misc")
	}
	// WebDAV
	const dp = "database_backups_storage.webdav."
	dav := s.webdavCfg()
	davChanged := false
	if v, okk := bln(dp + "enabled"); okk {
		dav.Enabled, davChanged = v, true
	}
	if v, okk := str(dp + "base_url"); okk {
		v = strings.TrimRight(v, "/")
		if v != "" && !validHTTPURL(v) {
			legacyFail(w, 400, "INVALID_URL", "WebDAV 地址需以 http:// 或 https:// 开头，且不能包含用户名密码")
			return
		}
		dav.BaseURL, davChanged = v, true
	}
	if v, okk := str(dp + "username"); okk {
		dav.Username, davChanged = v, true
	}
	if raw, okk := body[dp+"password"]; okk {
		var p string
		_ = json.Unmarshal(raw, &p)
		if p != "" {
			dav.Password, davChanged = p, true
		}
	}
	if v, okk := str(dp + "root_path"); okk {
		root, good := cleanDavRoot(v)
		if !good {
			legacyFail(w, 400, "INVALID_PATH", "WebDAV 远程根目录非法")
			return
		}
		dav.RootPath, davChanged = root, true
	}
	if davChanged {
		if dav.Enabled && dav.BaseURL == "" {
			legacyFail(w, 400, "INVALID_URL", "启用 WebDAV 需要填写地址")
			return
		}
		_ = s.store.SetSetting("backup.webdav", dav)
		s.setDavError("")
		changed = append(changed, "webdav")
	}
	if len(changed) > 0 {
		s.audit(r, "settings_updated", map[string]any{"keys": changed})
	}
	legacyOK(w, map[string]any{"message": "已保存", "changed": changed})
}

func (s *Server) settingsCenterRoutes(a func(string, http.HandlerFunc)) {
	a("GET /api/admin/settings/overview", func(w http.ResponseWriter, r *http.Request) { ok(w, s.settingsOverview()) })
	a("POST /admin/setting", s.saveSettings)
	a("GET /api/settings/performance-mode", func(w http.ResponseWriter, r *http.Request) {
		mode := s.misc().PerfMode
		legacyOK(w, map[string]any{"message": "获取性能模式成功", "mode": mode, "config": perfModes[mode], "modes": perfModes})
	})
	a("PUT /api/settings/performance-mode", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Mode string `json:"mode"`
		}
		_ = readJSON(r, &body)
		if _, okk := perfModes[body.Mode]; !okk {
			legacyFail(w, 400, "INVALID_MODE", "性能档位不正确")
			return
		}
		ms := s.misc()
		ms.PerfMode = body.Mode
		_ = s.store.SetSetting("settings.misc", ms)
		s.applyPerf()
		legacyOK(w, map[string]any{"message": "已切换性能档位", "mode": body.Mode, "config": perfModes[body.Mode], "modes": perfModes})
	})
	a("GET /admin/settings/agent-releases", func(w http.ResponseWriter, r *http.Request) {
		legacyOK(w, map[string]any{"releases": []any{map[string]any{"version": protocol.Version, "tag": "v" + protocol.Version}},
			"latestVersion": protocol.Version, "latestTag": "v" + protocol.Version, "latestUrl": "/nodelux/agent", "defaultUrl": "/nodelux/agent"})
	})
	a("GET /admin/advanced-settings/ip-location", func(w http.ResponseWriter, r *http.Request) {
		v := map[string]any{"useCustomKey": false, "geoPolicy": "weighted-majority", "geoPrimaryProvider": "auto"}
		_, _ = s.store.GetSetting("settings.ip_location", &v)
		delete(v, "ipdataApiKey")
		delete(v, "proxycheckApiKey")
		legacyOK(w, v)
	})
	a("POST /admin/advanced-settings/ip-location", func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = readJSON(r, &body)
		v := map[string]any{"useCustomKey": false, "geoPolicy": "weighted-majority", "geoPrimaryProvider": "auto"}
		_, _ = s.store.GetSetting("settings.ip_location", &v)
		for _, k := range []string{"useCustomKey", "geoPolicy", "geoPrimaryProvider"} {
			if x, okk := body[k]; okk {
				v[k] = x
			}
		}
		for _, k := range []string{"ipdataApiKey", "proxycheckApiKey"} {
			if x, okk := body[k].(string); okk {
				v[k] = strings.TrimSpace(x)
				v["has"+strings.ToUpper(k[:1])+k[1:]] = strings.TrimSpace(x) != ""
			}
		}
		_ = s.store.SetSetting("settings.ip_location", v)
		legacyOK(w, map[string]any{"message": "已保存"})
	})
	a("GET /api/admin/panel-update", func(w http.ResponseWriter, r *http.Request) { legacyOK(w, s.panelUpdateInfo()) })
	a("POST /api/admin/panel-update", func(w http.ResponseWriter, r *http.Request) {
		legacyFail(w, 400, "UPDATE_BY_COMMAND", "请在服务器上执行更新命令")
	})
	a("GET /api/version/check-update", s.apiCheckUpdate)
	s.dbSwitchRoutes(a)
}
