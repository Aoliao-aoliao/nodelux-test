package server

import (
	"log/slog"
	"net/http"
	"testing"

	"nodelux/internal/panel/logs"
)

// 设置中心保存：不认识的项直接报错；改一项不动别的；没存进去要说失败。
func TestSaveSettings(t *testing.T) {
	s := testServer(t)
	t.Cleanup(func() { logs.Level.Set(slog.LevelInfo) })
	set(t, s, "settings.misc", map[string]any{"debug": false, "perf_mode": "eco", "webssh_off": true, "agent_download_mode": "github"}) // 旧版本存的

	if r := do(s.saveSettings, "POST", "/admin/setting", `{"debug":true,"agent_link_enabled":false}`); r["_status"] != 400 || r["errorCode"] != "UNKNOWN_SETTING" {
		t.Errorf("不认识的设置项要报错：%v", r)
	}
	if s.misc().Debug {
		t.Error("报错时不该存进去一半")
	}
	if r := do(s.saveSettings, "POST", "/admin/setting", `{"debug":true}`); r["_status"] != 200 {
		t.Errorf("保存失败：%v", r)
	}
	if m := s.misc(); !m.Debug || m.PerfMode != "eco" || !m.WebSSHOff {
		t.Errorf("别的项被改动了：%+v", m)
	}
	if logs.Level.Level() != slog.LevelDebug {
		t.Error("调试模式没有生效")
	}

	m := http.NewServeMux()
	s.settingsCenterRoutes(func(p string, h http.HandlerFunc) { m.HandleFunc(p, h) })
	if r := do(m.ServeHTTP, "PUT", "/api/settings/performance-mode", `{"mode":"performance"}`); r["_status"] != 200 || s.pushMs.Load() != 1000 {
		t.Errorf("性能档位应该马上生效：%v %d", r, s.pushMs.Load())
	}
	if m := s.misc(); !m.Debug || m.PerfMode != "performance" || !m.WebSSHOff {
		t.Errorf("别的项被改动了：%+v", m)
	}

	// 存不进去（硬盘满、正在切换数据库）
	if err := s.store.DB.Close(); err != nil {
		t.Fatal(err)
	}
	for _, body := range []string{`{"debug":false}`, `{"site":{"name":"新名字"}}`, `{"database_backups_storage.webdav.username":"u"}`} {
		if r := do(s.saveSettings, "POST", "/admin/setting", body); r["_status"] != 500 || r["errorCode"] != "SAVE_FAILED" {
			t.Errorf("%s 没存进去要说失败：%v", body, r)
		}
	}
	if r := do(m.ServeHTTP, "PUT", "/api/settings/performance-mode", `{"mode":"eco"}`); r["_status"] != 500 || s.pushMs.Load() != 1000 {
		t.Errorf("没存进去要说失败：%v", r)
	}
}
