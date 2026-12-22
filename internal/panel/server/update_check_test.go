package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

func TestCheckUpdate(t *testing.T) {
	var site, gh atomic.Value
	var hits atomic.Int32
	h := func(v *atomic.Value) *httptest.Server {
		return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			hits.Add(1)
			if r.URL.RawQuery != "" || r.Header.Get("User-Agent") != "Nodelux" {
				t.Errorf("请求里带了多余信息：%s %s", r.URL, r.Header.Get("User-Agent"))
			}
			b := v.Load().(string)
			if b == "" {
				w.WriteHeader(502)
				return
			}
			_, _ = w.Write([]byte(b))
		}))
	}
	a, b := h(&site), h(&gh)
	defer a.Close()
	defer b.Close()
	om, og := releaseManifestURL, releaseGitHubURL
	releaseManifestURL, releaseGitHubURL = a.URL, b.URL
	defer func() { releaseManifestURL, releaseGitHubURL = om, og }()

	for _, c := range []struct{ name, site, gh, stable, dev string }{
		{"官网", `{"stable":"9.1.0","dev":"9.2.0-dev.1"}`, "", "9.1.0", "9.2.0-dev.1"},
		{"官网挂了用 GitHub", "", `{"tag_name":"v9.0.1"}`, "9.0.1", ""},
		{"官网内容不对用 GitHub", `<html>`, `{"tag_name":"v9.0.1"}`, "9.0.1", ""},
		{"版本号夹带内容不采用", `{"stable":"<img src=x>"}`, `{"tag_name":"v1;rm -rf"}`, "", ""},
		{"都连不上", "", "", "", ""},
	} {
		site.Store(c.site)
		gh.Store(c.gh)
		s := &Server{}
		w := httptest.NewRecorder()
		s.apiCheckUpdate(w, httptest.NewRequest("GET", "/", nil))
		var out struct {
			Success                   bool
			CurrentVersion            string
			LatestStable, LatestDev   *string
			Channels                  map[string]struct{ Version string }
		}
		if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		get := func(p *string) string {
			if p == nil {
				return ""
			}
			return *p
		}
		if !out.Success || out.CurrentVersion != AppVersion || get(out.LatestStable) != c.stable || get(out.LatestDev) != c.dev || out.Channels["stable"].Version != c.stable {
			t.Errorf("%s：%s", c.name, w.Body)
		}
		n := hits.Load()
		s.updates.latest(context.Background())
		if hits.Load() != n {
			t.Errorf("%s：第二次没有用缓存", c.name)
		}
		s.updates.until = time.Time{}
		s.updates.latest(context.Background())
		if hits.Load() == n {
			t.Errorf("%s：缓存过期后没有重查", c.name)
		}
	}
	// 页面取消请求不能把「失败」记进缓存
	site.Store(`{"stable":"9.1.0"}`)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	var u updateChecker
	u.latest(ctx)
	if v := u.latest(context.Background()); v.Stable != "9.1.0" {
		t.Errorf("取消后没有重查：%+v", v)
	}
}
