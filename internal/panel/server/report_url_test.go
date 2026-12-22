package server

import (
	"net/http/httptest"
	"testing"

	"nodelux/internal/panel/store"
)

// 没设过上报地址时，节点的"原地址"是它现在连着的地址，不是打开后台用的地址：否则换新域名时不会通知节点切换。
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
}

func TestKeepWallpaper(t *testing.T) {
	w := map[string]any{"url": "/media/a.gif"}
	keepWallpaper(map[string]any{"wallpaper": w})
	if w["dayUrl"] != "" || w["nightUrl"] != "" {
		t.Errorf("只存了一张壁纸时，日间夜间图应留空：%v", w)
	}
	keepWallpaper(map[string]any{}) // 没存过壁纸
}
