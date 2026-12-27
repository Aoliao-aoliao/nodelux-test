package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// 分享标签：没设封面时只带站点名称和简介；设了再加大图，地址补成完整的。前台各页都有，后台页面不带
func TestShareTags(t *testing.T) {
	s := persServer(t)
	s.tplNext = "<head><title>{{TITLE}}</title><script>{{BOOTSTRAP}}</script></head>{{PAGEDATA}}"
	get := func(h http.HandlerFunc, path string) string {
		r := httptest.NewRequest("GET", path, nil)
		r.Host = "a.example.com"
		r.Header.Set("Accept", "text/html")
		w := httptest.NewRecorder()
		h(w, r)
		return w.Body.String()
	}
	cover := func(v string) string {
		setPersonalization(t, s, map[string]any{"branding": map[string]any{"cover": v}})
		return get(s.pagePublic, "/")
	}
	plain := `<meta property="og:type" content="website" /><meta property="og:title" content="Nodelux" /><meta property="og:description" content="服务器状态监控" />`
	for _, v := range []string{"", "  ", "javascript:alert(1)", "data:image/png;base64,AA", "ftp://a/b.png", "https://"} {
		if out := cover(v); !strings.HasPrefix(out, `<head>`+plain+`<title>`) || strings.Contains(out, "og:image") || strings.Contains(out, "twitter:") {
			t.Errorf("封面 %q 不能用：该只带站点名称和简介：%.400s", v, out)
		}
	}
	own, r := `<meta property="og:title" content="主题自己写的">`, httptest.NewRequest("GET", "/", nil)
	if out := s.shareTags("<head><title>T</title>", r); out != plain {
		t.Errorf("主题没写分享标签：该带上站点名称和简介：%s", out)
	}
	if out := s.shareTags(own, r); out != "" {
		t.Errorf("主题自己写了分享标签，又没设封面：不该再加一份：%s", out)
	}
	if out := cover("https://img.example.com/c.png?v=1&w=2"); !strings.Contains(s.shareTags(own, r), "og:image") || !strings.Contains(out, `<meta property="og:image" content="https://img.example.com/c.png?v=1&amp;w=2" />`) {
		t.Errorf("外站图片：%.400s", out)
	}
	if out := cover(`/media/a"><script>{{BOOTSTRAP}}.png`); strings.Contains(out, `"><script>&#123;`) || strings.Count(out, "<script>") != 1 || strings.Contains(out, "{{") {
		t.Errorf("特殊字符没处理好：%.500s", out)
	}
	mustDo(t, s.store.SetSetting("site", SiteSettings{Name: `草地 "A" {{X}}`}))
	want := `<meta property="og:image" content="http://a.example.com/media/cover.jpg" /><meta name="twitter:card" content="summary_large_image" /><title>`
	if out := cover("/media/cover.jpg"); !strings.Contains(out, want) || !strings.Contains(out, `<meta property="og:title" content="草地 &#34;A&#34; &#123;&#123;X}}" />`) {
		t.Errorf("首页：%.700s", out)
	}
	for name, out := range map[string]string{"网络质量": get(s.pagePublic, "/network-quality"), "口令页": get(s.pagePublic, "/access/passphrase"),
		"登录页": get(s.pageLogin, "/login"), "不存在的页面": get(s.notFound, "/nope")} {
		if !strings.Contains(out, want) {
			t.Errorf("%s没有分享标签：%.500s", name, out)
		}
	}
	if s.tplAdmin = s.tplNext; strings.Contains(s.adminTpl(nil, httptest.NewRequest("GET", "/admin/dashboard", nil)), "og:") {
		t.Error("后台页面不该带分享标签")
	}
}
