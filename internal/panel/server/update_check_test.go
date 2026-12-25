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

// fakeReleases 假的 GitHub：page 是「最新版」网址跳到的地方（空的就是打不开），latest、list 是接口返回的内容（空的就是用不了）。
type fakeReleases struct{ page, latest, list atomic.Value }

func (f *fakeReleases) set(page, latest, list string) {
	f.page.Store(page)
	f.latest.Store(latest)
	f.list.Store(list)
}

func newFakeReleases(t *testing.T) (*fakeReleases, *atomic.Int32) {
	f, hits := &fakeReleases{}, &atomic.Int32{}
	f.set("", "", "")
	gh := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		if q := r.URL.RawQuery; r.Header.Get("User-Agent") != "Nodelux" || q != "" && (r.URL.Path != "/api/releases" || q != "per_page=1") {
			t.Errorf("请求里带了多余信息：%s %s", r.URL, r.Header.Get("User-Agent"))
		}
		var b string
		switch r.URL.Path {
		case "/old/releases/latest":
			if b = f.page.Load().(string); b != "" {
				w.Header().Set("Location", b)
				w.WriteHeader(302)
				return
			}
		case "/old/releases": // 一个正式版都没有时跳到这里
			b = "<html>"
		case "/api/releases/latest":
			b = f.latest.Load().(string)
		case "/api/releases":
			b = f.list.Load().(string)
		default:
			t.Errorf("不该打开 %s", r.URL)
		}
		if b == "" {
			w.WriteHeader(502)
			return
		}
		_, _ = w.Write([]byte(b))
	}))
	page, api := releasePage, releaseAPI
	releasePage, releaseAPI = gh.URL+"/old/releases", gh.URL+"/api/releases"
	t.Cleanup(func() { releasePage, releaseAPI = page, api; gh.Close() })
	return f, hits
}

func TestCheckUpdate(t *testing.T) {
	gh, hits := newFakeReleases(t)
	const tag = "/old/releases/tag/"
	for _, c := range []struct {
		name, page, latest, stable string
		asked                      int32 // 问了 GitHub 几次
	}{
		{"看网页跳到哪个版本，不用接口", tag + "v9.1.0", `{"tag_name":"v9.9.9"}`, "9.1.0", 1},
		{"网页打不开时用接口", "", `{"tag_name":"v9.0.1"}`, "9.0.1", 2},
		{"一个正式版都没有", "/old/releases", "", "", 3},
		{"接口返回的是网页", "", `<html>`, "", 2},
		{"网址里的版本号夹带内容不采用", tag + "v1;rm%20-rf", "", "", 1},
		{"接口里的版本号夹带内容不采用", "", `{"tag_name":"v1;rm -rf"}`, "", 2},
		{"连不上", "", "", "", 2},
	} {
		gh.set(c.page, c.latest, `[{"tag_name":"v9.2.0-dev.1"}]`)
		hits.Store(0)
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
		if !out.Success || out.CurrentVersion != AppVersion || get(out.LatestStable) != c.stable || get(out.LatestDev) != "" || get(out.NewVersion) != c.stable || out.Channels["stable"].Version != c.stable {
			t.Errorf("%s：%s", c.name, w.Body)
		}
		n := hits.Load()
		if n != c.asked {
			t.Errorf("%s：问了 GitHub %d 次，应该是 %d 次", c.name, n, c.asked)
		}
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
	// 仓库改过名：先跳到新名字，再跳到版本
	gh.set(tag+"v9.3.0", "", "")
	moved := httptest.NewServer(http.RedirectHandler(releasePage+"/latest", 301))
	defer moved.Close()
	page := releasePage
	releasePage = moved.URL
	if v, err := fetchReleaseVersions(t.Context(), false); v.Stable != "9.3.0" {
		t.Errorf("仓库改名后查不到：%+v %v", v, err)
	}
	releasePage = page
	// 页面取消请求不能把「失败」记进缓存
	gh.set(tag+"v9.1.0", "", "")
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	var u updateChecker
	u.latest(ctx)
	if v := u.latest(context.Background()); v.Stable != "9.1.0" {
		t.Errorf("取消后没有重查：%+v", v)
	}
}

// 开发版面板还要查最新发布的一个，包括预发布；查不到不影响正式版。
func TestCheckUpdateDev(t *testing.T) {
	gh, _ := newFakeReleases(t)
	for _, c := range []struct{ name, list, dev string }{
		{"查到了", `[{"tag_name":"v9.2.0-dev.1"}]`, "9.2.0-dev.1"},
		{"内容不对", `[{"tag_name":"<img src=x>"}]`, ""},
		{"一个都没有", `[]`, ""},
		{"接口用不了", "", ""},
	} {
		gh.set("/old/releases/tag/v9.1.0", "", c.list)
		if v, err := fetchReleaseVersions(t.Context(), true); err != nil || v.Stable != "9.1.0" || v.Dev != c.dev {
			t.Errorf("%s：%+v %v", c.name, v, err)
		}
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
