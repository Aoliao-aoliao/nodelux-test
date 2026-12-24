package server

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"

	"nodelux/internal/panel/logs"
	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

// 设置中心：概览、通用设置保存、性能档位、数据库能力等。

type miscSettings struct {
	Debug     bool   `json:"debug"`
	PerfMode  string `json:"perf_mode"`
	WebSSHOff bool   `json:"webssh_off"`
}

func (s *Server) misc() miscSettings {
	v := miscSettings{PerfMode: "balanced"}
	_, _ = s.store.GetSetting("settings.misc", &v)
	return v
}

var miscMu sync.Mutex // settings.misc「读-改-写」

// setMisc 改其中几项并保存；原来的读不出来就不存，免得把别的项改回默认。
func (s *Server) setMisc(f func(*miscSettings)) error {
	miscMu.Lock()
	defer miscMu.Unlock()
	v := miscSettings{PerfMode: "balanced"}
	if _, err := s.store.GetSetting("settings.misc", &v); err != nil {
		return err
	}
	f(&v)
	return s.store.SetSetting("settings.misc", v)
}

// 只管页面多久推送一次；探针多久上报在「节点管理」里设。
var perfModes = map[string]map[string]any{
	"eco":         {"name": "节能模式", "websocket_interval": 5000},
	"balanced":    {"name": "平衡模式", "websocket_interval": 2000},
	"performance": {"name": "高性能模式", "websocket_interval": 1000},
}

func (s *Server) applyPerf() {
	if m, okk := perfModes[s.misc().PerfMode]; okk {
		s.pushMs.Store(int64(m["websocket_interval"].(int)))
	}
}

// applyDebug 「调试模式」打开时，运行日志连调试内容也记。
func (s *Server) applyDebug() {
	l := slog.LevelInfo
	if s.misc().Debug {
		l = slog.LevelDebug
	}
	logs.Level.Set(l)
}

// releaseChannel 按版本号看是哪个通道：带 - 的（0.2.0-dev.1）是开发版，和发布时的规则一致。
func releaseChannel(v string) string {
	if strings.Contains(v, "-") {
		return "dev"
	}
	return "stable"
}

func (s *Server) panelUpdateInfo() map[string]any {
	base, _, _ := strings.Cut(AppVersion, "-")
	return map[string]any{"currentVersion": AppVersion, "currentChannel": releaseChannel(AppVersion), "currentBaseVersion": base,
		"localCompat": map[string]any{"schemaVersion": store.SchemaVersion()}, "helperVersion": nil, "mode": "command",
		"canSwitchChannel": false, "demoMode": false, "command": "nlx update", "commandByChannel": nil,
		"autoBackup": !s.store.IsPG(), // 换版本后第一次启动会先备份；PostgreSQL 不会，见 BackupBeforeUpgrade
		"running":    false, "pending": false, "status": nil}
}

func (s *Server) settingsOverview() map[string]any {
	name, siteURL := s.site2()
	ms := s.misc()
	dav := s.webdavCfg()
	s.agentsMu.Lock()
	conn := len(s.agents)
	s.agentsMu.Unlock()
	return map[string]any{
		"site": map[string]any{"url": siteURL, "name": name}, "debug": ms.Debug, "webssh_enabled": !ms.WebSSHOff,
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

// sameServer 两个网址是不是同一台服务器（主机和端口都一样）。
func sameServer(a, b string) bool {
	x, err1 := url.Parse(a)
	y, err2 := url.Parse(b)
	return err1 == nil && err2 == nil && strings.EqualFold(x.Host, y.Host)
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

var settingKeys = map[string]bool{"site": true, "debug": true, "webssh_enabled": true,
	"public_files_url_prefix": true, "public_files_rate_limit.enabled": true, "public_files_rate_limit.per_minute": true,
	davKey + "enabled": true, davKey + "base_url": true, davKey + "username": true, davKey + "password": true, davKey + "root_path": true}

const davKey = "database_backups_storage.webdav."

// saveSettings 处理 POST /admin/setting：不认识的键直接报错，不能提示「已保存」却没作用。
func (s *Server) saveSettings(w http.ResponseWriter, r *http.Request) {
	var body map[string]json.RawMessage
	if err := readJSON(r, &body); err != nil {
		legacyFail(w, 400, "INVALID_BODY", "参数不正确")
		return
	}
	for k := range body {
		if !settingKeys[k] {
			legacyFail(w, 400, "UNKNOWN_SETTING", "没有这个设置项："+k)
			return
		}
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
	saved := func(k string, err error) bool { // 没存进去就直接告诉用户
		if err != nil {
			s.log.Error("保存设置失败", "key", k, "err", err, "source", "system")
			legacyFail(w, 500, "SAVE_FAILED", "保存失败："+whyText(err))
		}
		return err == nil
	}
	save := func(k string, v any) bool { return saved(k, s.store.SetSetting(k, v)) }
	changed := []string{}
	davErr := ""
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
			if !save("site", st) {
				return
			}
			changed = append(changed, "site.name")
		}
		if u, has := site["url"]; has {
			u = strings.TrimRight(strings.TrimSpace(u), "/")
			if u != "" && !validHTTPURL(u) {
				legacyFail(w, 400, "INVALID_URL", "站点网址需以 http:// 或 https:// 开头")
				return
			}
			if !save("site.url", u) {
				return
			}
			changed = append(changed, "site.url")
		}
	}
	if v, okk := bln("debug"); okk {
		if !saved("settings.misc", s.setMisc(func(m *miscSettings) { m.Debug = v })) {
			return
		}
		s.applyDebug()
		changed = append(changed, "debug")
	}
	if v, okk := bln("webssh_enabled"); okk {
		if !saved("settings.misc", s.setMisc(func(m *miscSettings) { m.WebSSHOff = !v })) {
			return
		}
		if !v {
			s.dropSessionSecretsExcept("") // 文件管理的连接也断开
		}
		changed = append(changed, "webssh_enabled")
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
	// WebDAV
	const dp = davKey
	for k := range body {
		if strings.HasPrefix(k, dp) { // 存完要连一下对方试试，只有动了 WebDAV 的才排队，别的设置不用跟着等
			defer editing("backup.webdav")()
			break
		}
	}
	dav := s.webdavCfg()
	oldDav, davChanged, davOn := dav, false, false // davOn：这次动了开关或地址
	if v, okk := bln(dp + "enabled"); okk {
		dav.Enabled, davChanged, davOn = v, true, true
	}
	if v, okk := str(dp + "base_url"); okk {
		v = strings.TrimRight(v, "/")
		if v != "" && !validHTTPURL(v) {
			legacyFail(w, 400, "INVALID_URL", "WebDAV 地址需以 http:// 或 https:// 开头，且不能包含用户名密码")
			return
		}
		dav.BaseURL, davChanged, davOn = v, true, true
	}
	if v, okk := str(dp + "username"); okk {
		dav.Username, davChanged = v, true
	}
	newPass := false
	if raw, okk := body[dp+"password"]; okk {
		var p string
		_ = json.Unmarshal(raw, &p)
		if p != "" {
			dav.Password, davChanged, newPass = p, true, true
		}
	}
	if dav.BaseURL != "" && dav.Password != "" && !newPass && !sameServer(dav.BaseURL, oldDav.BaseURL) { // 不然保存的密码会发到新地址去
		legacyFail(w, 400, "PASSWORD_REQUIRED", "更换 WebDAV 服务器后，请重新填写密码")
		return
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
		if davOn && dav.Enabled && dav.BaseURL == "" {
			legacyFail(w, 400, "INVALID_URL", "启用 WebDAV 需要填写地址")
			return
		}
		// 备份里有密码和密钥：换一个地方存，和下载备份一样要再验证身份
		if dav.BaseURL != "" && (!sameServer(dav.BaseURL, oldDav.BaseURL) || dav.Username != oldDav.Username) && s.needReauth(w, r) {
			return
		}
		if !dav.samePlace(oldDav) && !saved("backup.webdav_synced", s.forgetSynced()) {
			return
		}
		if !save("backup.webdav", dav) {
			return
		}
		if dav.on() {
			if err := webdavCheck(dav); err != nil {
				davErr = err.Error()
			}
		}
		s.setDavError(davErr)
		changed = append(changed, "webdav")
	}
	if len(changed) > 0 {
		s.audit(r, "settings_updated", map[string]any{"keys": changed})
	}
	legacyOK(w, map[string]any{"message": "已保存", "changed": changed, "webdavError": davErr})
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
		if err := s.setMisc(func(m *miscSettings) { m.PerfMode = body.Mode }); err != nil {
			legacyFail(w, 500, "SAVE_FAILED", "保存失败："+whyText(err))
			return
		}
		s.applyPerf()
		legacyOK(w, map[string]any{"message": "已切换性能档位", "mode": body.Mode, "config": perfModes[body.Mode], "modes": perfModes})
	})
	a("GET /admin/settings/agent-releases", func(w http.ResponseWriter, r *http.Request) {
		legacyOK(w, map[string]any{"releases": []any{map[string]any{"version": protocol.Version, "tag": "v" + protocol.Version}},
			"latestVersion": protocol.Version, "latestTag": "v" + protocol.Version, "latestUrl": "/nodelux/agent", "defaultUrl": "/nodelux/agent"})
	})
	a("GET /api/admin/panel-update", func(w http.ResponseWriter, r *http.Request) { legacyOK(w, s.panelUpdateInfo()) })
	a("POST /api/admin/panel-update", func(w http.ResponseWriter, r *http.Request) {
		legacyFail(w, 400, "UPDATE_BY_COMMAND", "请在服务器上执行更新命令")
	})
	a("GET /api/version/check-update", s.apiCheckUpdate)
	s.dbSwitchRoutes(a)
}
