package main

import (
	"net/http/httptest"
	"testing"
	"testing/fstest"
	"time"
)

// 以前从官网下载的地址都转到 GitHub 上对应的文件；别的写法一律 404，也不能借它跳到别的网站。
func TestMovedToGitHub(t *testing.T) {
	home := []byte("首页")
	s := &server{files: fstest.MapFS{"index.html": {Data: home}}, text: map[string][]byte{"index.html": home}, start: time.Now()}
	get := func(method, p, ua string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, "/", nil)
		r.URL.Path = p
		r.Header.Set("User-Agent", ua)
		w := httptest.NewRecorder()
		s.ServeHTTP(w, r)
		return w
	}
	const browser = "Mozilla/5.0"
	const raw, hub = "https://raw.githubusercontent.com/Aoliao-aoliao/nodelux/main", "https://github.com/Aoliao-aoliao/nodelux"
	check := func(method, p, ua, want string) {
		t.Helper()
		w := get(method, p, ua)
		if got := w.Header().Get("Location"); w.Code != 302 || got != want || w.Header().Get("Cache-Control") != "no-cache" {
			t.Errorf("%s %q（%s）→ %d %q，应该转到 %q", method, p, ua, w.Code, got, want)
		}
	}
	for _, ua := range []string{"curl/7.29.0", "Wget/1.21", "fetch", ""} {
		check("GET", "/", ua, raw+"/install.sh")
	}
	for p, want := range map[string]string{
		"/install.sh":                                                   raw + "/install.sh",
		"/install-native.sh":                                            raw + "/install-native.sh",
		"/scripts/reset-password.sh":                                    raw + "/scripts/reset-password.sh",
		"/scripts/install-nodelux-agent.sh":                             raw + "/internal/agentinstall/install.sh",
		"/scripts/install-nodelux-agent.ps1":                            raw + "/internal/agentinstall/install.ps1",
		"/releases/0.1.3/nodelux-0.1.3-linux-amd64.tar.gz":              hub + "/releases/download/v0.1.3/nodelux-0.1.3-linux-amd64.tar.gz",
		"/releases/0.1.3/nodelux-image-0.1.3-linux-arm64.tar.gz.sha256": hub + "/releases/download/v0.1.3/nodelux-image-0.1.3-linux-arm64.tar.gz.sha256",
		"/releases/0.1.4-rc.1/nodelux-agent-windows-amd64.exe":          hub + "/releases/download/v0.1.4-rc.1/nodelux-agent-windows-amd64.exe",
	} {
		check("GET", p, browser, want)
		check("HEAD", p, "curl/8.0", want)
	}
	if w := get("GET", "/", browser); w.Code != 200 || w.Body.String() != "首页" {
		t.Errorf("浏览器打开首页：%d %s", w.Code, w.Body)
	}
	for _, p := range []string{
		"/releases", "/releases/", "/releases/manifest.json", "/releases/0.1.3", "/releases/0.1.3/", "/releases/0.1.3/a/b",
		"/releases/0.1.3/..", "/releases/0.1.3/.env", "/releases/../../etc/passwd", "/releases/0.1.3/../../x", "/releases//evil.example/x",
		"/releases/evil.example/x", "/releases/0.1.3@evil.example/x", "/releases/0.1.3/@evil.example", "/releases/0.1.3/x y", "/releases/0.1.3/x?y", "/releases/0.1.3/x#y",
		"/releases/0.1.3/x%2f..", "/releases/0.1.3/x\\y", "/releases/0.1.3/x\n", "/releases/0.1.3/安装包", "//evil.example/install.sh", "/install.sh/", "/x/install.sh", "/scripts/", "/scripts/other.sh",
	} {
		if w := get("GET", p, browser); w.Code != 404 || w.Header().Get("Location") != "" {
			t.Errorf("%q → %d %q，应该是 404", p, w.Code, w.Header().Get("Location"))
		}
	}
	if w := get("POST", "/install.sh", "curl/8.0"); w.Code != 405 {
		t.Errorf("POST → %d，应该是 405", w.Code)
	}
}
