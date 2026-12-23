package server

import (
	"net/http/httptest"
	"testing"

	"nodelux/internal/panel/store"
)

// 没设过上报地址时，重装命令用节点现在连着的地址，不是打开后台用的地址。
func TestReportURLUsesLiveConnection(t *testing.T) {
	s := testServer(t)
	s.agents = map[string]*agentConn{}
	v := &store.Server{SID: "a", Name: "a", Status: 1, TrafficReset: 1, APIKey: "k"}
	r := httptest.NewRequest("GET", "http://panel.example.com/admin", nil)
	for _, c := range []struct{ origin, want string }{
		{"", "http://panel.example.com"}, // 不在线
		{"http://203.0.113.9:5555", "http://203.0.113.9:5555"},
		{"http://127.0.0.1:5555", "http://panel.example.com"}, // 反代没传域名，这个地址别的机器用不了
	} {
		s.agents["a"] = &agentConn{origin: c.origin}
		if got := s.reportURL(r, v); got != c.want {
			t.Errorf("连着 %q：得到 %q，应为 %q", c.origin, got, c.want)
		}
	}
	ac := &agentConn{origin: "http://panel.example.com"} // 反向代理没告诉面板外面是 https
	ac.panel.Store("https://panel.example.com")
	if s.agents["a"] = ac; s.panelOf(v) != "https://panel.example.com" {
		t.Errorf("应以探针自己报的地址为准：%q", s.panelOf(v))
	}
	delete(s.agents, "a")
	if v.HostInfo = []byte(`{"panel":"https://last.example.com"}`); s.panelOf(v) != "https://last.example.com" {
		t.Errorf("离线时应用上次连着的地址：%q", s.panelOf(v))
	}
}

func TestKeepWallpaper(t *testing.T) {
	w := map[string]any{"url": "/media/a.gif"}
	keepWallpaper(map[string]any{"wallpaper": w})
	if w["dayUrl"] != "" || w["nightUrl"] != "" {
		t.Errorf("只存了一张壁纸时，日间夜间图应留空：%v", w)
	}
	keepWallpaper(map[string]any{}) // 没存过壁纸
}
