package server

import (
	"crypto/tls"
	"io"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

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

// 装探针用的地址：设置过的 > 打开后台的，不听节点自己报的；两边对不上时 SSH 安装先让站长确认。
func TestInstallURL(t *testing.T) {
	s := testServer(t)
	s.agents = map[string]*agentConn{}
	for _, c := range []struct{ name, open, node, own, want, why string }{
		{"没连过", "http://panel.example.com", "", "", "http://panel.example.com", ""},
		{"同一个地址", "https://panel.example.com", "https://panel.example.com", "", "https://panel.example.com", ""},
		{"反代没告诉面板外面是 https", "http://panel.example.com", "https://PANEL.example.com:443", "", "https://panel.example.com", ""},
		{"节点报成 http，不降级", "https://panel.example.com", "http://panel.example.com", "", "https://panel.example.com", ""},
		{"节点报了别的地址", "https://panel.example.com", "https://evil.example", "", "https://panel.example.com", "evil.example"},
		{"地址里夹带命令", "https://panel.example.com", "https://panel.example.com;id", "", "https://panel.example.com", ";id"},
		{"同一台机器上的探针", "https://panel.example.com", "http://127.0.0.1:8080", "", "https://panel.example.com", ""},
		{"设置过的为准", "http://192.168.1.2:8080", "https://evil.example", "https://real.example", "https://real.example", ""},
	} {
		v := &store.Server{SID: "a", Name: "a", Status: 1}
		if c.own != "" {
			if _, msg := s.applyAgentConf(v, map[string]any{"reportServer": c.own}); msg != "" {
				t.Fatal(msg)
			}
		}
		ac := &agentConn{}
		ac.panel.Store(c.node)
		s.agents["a"] = ac
		r := httptest.NewRequest("GET", c.open+"/admin", nil)
		if strings.HasPrefix(c.open, "https://") {
			r.TLS = &tls.ConnectionState{}
		}
		if got := s.installURL(r, v); got != c.want {
			t.Errorf("%s：%q，应该是 %q", c.name, got, c.want)
		}
		if why := s.installWhy(r, v); (why == "") != (c.why == "") || !strings.Contains(why, c.why) {
			t.Errorf("%s：%q", c.name, why)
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

// 一张壁纸下载得很慢时，别的壁纸不用等它。
func TestWallpaperSlowDownload(t *testing.T) {
	s := testServer(t)
	s.cfg.DataDir, s.wpCache = t.TempDir(), map[string]*wpEntry{}
	old := filepath.Join(s.cfg.DataDir, "cache", "wallpaper", "w-old")
	mustDo(t, os.MkdirAll(filepath.Dir(old), 0o700))
	mustDo(t, os.WriteFile(old, nil, 0o600))
	pr, pw := io.Pipe()
	done := make(chan *wpEntry, 1)
	go func() {
		e, _ := s.keepWallpaper("https://slow.example.com/a.png", "image/png", pr)
		done <- e
	}()
	if _, err := pw.Write([]byte("abc")); err != nil { // 写得进去，说明已经在下载了
		t.Fatal(err)
	}
	other := make(chan *wpEntry, 1)
	go func() {
		e, _ := s.keepWallpaper("https://fast.example.com/b.png", "image/png", strings.NewReader("xyz"))
		other <- e
	}()
	select {
	case e := <-other:
		if b, err := os.ReadFile(e.file); err != nil || string(b) != "xyz" {
			t.Errorf("另一张内容不对：%q %v", b, err)
		}
	case <-time.After(10 * time.Second):
		t.Error("另一张在等慢的那张下完")
	}
	_ = pw.Close()
	if e := <-done; e == nil {
		t.Error("慢的那张没存下来")
	} else if b, err := os.ReadFile(e.file); err != nil || string(b) != "abc" {
		t.Errorf("慢的那张内容不对：%q %v", b, err)
	}
	if _, err := os.Stat(old); !os.IsNotExist(err) {
		t.Error("上次留下的应该清掉")
	}
}
