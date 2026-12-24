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
	var latest, list atomic.Value
	var hits atomic.Int32
	gh := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		v := &latest
		if r.URL.Path != "/latest" {
			v = &list
		}
		if q := r.URL.RawQuery; r.Header.Get("User-Agent") != "Nodelux" || q != "" && (v == &latest || q != "per_page=1") {
			t.Errorf("请求里带了多余信息：%s %s", r.URL, r.Header.Get("User-Agent"))
		}
		b := v.Load().(string)
		if b == "" {
			w.WriteHeader(502)
			return
		}
		_, _ = w.Write([]byte(b))
	}))
	defer gh.Close()
	old := releaseAPI
	releaseAPI = gh.URL
	defer func() { releaseAPI = old }()

	for _, c := range []struct{ name, latest, list, stable, dev string }{
		{"正式版和开发版", `{"tag_name":"v9.1.0"}`, `[{"tag_name":"v9.2.0-dev.1"}]`, "9.1.0", "9.2.0-dev.1"},
		{"只查到正式版", `{"tag_name":"v9.0.1"}`, "", "9.0.1", ""},
		{"开发版内容不对", `{"tag_name":"v9.0.1"}`, `[{"tag_name":"<img src=x>"}]`, "9.0.1", ""},
		{"还没发布过", "", `[]`, "", ""},
		{"返回的是网页", `<html>`, `<html>`, "", ""},
		{"版本号夹带内容不采用", `{"tag_name":"v1;rm -rf"}`, `[{"tag_name":"v9.0.1"}]`, "", ""},
		{"连不上", "", "", "", ""},
	} {
		latest.Store(c.latest)
		list.Store(c.list)
		s := &Server{}
		w := httptest.NewRecorder()
		s.apiCheckUpdate(w, httptest.NewRequest("GET", "/", nil))
		var out struct {
			Success                 bool
			CurrentVersion          string
			LatestStable, LatestDev *string
			NewVersion              *string
			Channels                map[string]struct{ Version string }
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
		if !out.Success || out.CurrentVersion != AppVersion || get(out.LatestStable) != c.stable || get(out.LatestDev) != c.dev || get(out.NewVersion) != c.stable || out.Channels["stable"].Version != c.stable {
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
	latest.Store(`{"tag_name":"v9.1.0"}`)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	var u updateChecker
	u.latest(ctx)
	if v := u.latest(context.Background()); v.Stable != "9.1.0" {
		t.Errorf("取消后没有重查：%+v", v)
	}
}

func TestNewerVersion(t *testing.T) {
	for _, c := range []struct{ cur, stable, dev, want string }{
		{"0.1.3", "0.1.4", "", "0.1.4"},
		{"0.1.9", "0.1.10", "0.1.10", "0.1.10"},
		{"0.1.3", "0.1.3", "0.1.4-dev.1", ""}, // 正式版不提示预发布
		{"0.1.4", "0.1.3", "0.1.3", ""},
		{"0.2.0-dev.1", "0.1.3", "0.2.0-dev.2", "0.2.0-dev.2"},
		{"0.2.0-dev.1", "0.2.0", "0.2.0", "0.2.0"},
		{"0.2.0-dev.1", "0.1.9", "0.1.9", ""},
		{"0.1.3", "", "", ""},
	} {
		if got := newerVersion(c.cur, releaseVersions{c.stable, c.dev}); got != c.want {
			t.Errorf("现在 %s，正式版 %q，最新发布 %q：得到 %q，应该是 %q", c.cur, c.stable, c.dev, got, c.want)
		}
	}
}
