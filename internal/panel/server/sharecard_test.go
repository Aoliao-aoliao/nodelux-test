package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// 「分享封面」：没设时页面里什么都不加；设了就写进前台各页，地址补成完整的，后台页面不带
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
	for _, v := range []string{"", "  ", "javascript:alert(1)", "data:image/png;base64,AA", "ftp://a/b.png", "https://"} {
		if out := cover(v); strings.Contains(out, "og:") || strings.Contains(out, "twitter:") || !strings.HasPrefix(out, "<head><title>") {
			t.Errorf("封面 %q 不该写进页面：%.200s", v, out)
		}
	}
	if out := cover("https://img.example.com/c.png?v=1&w=2"); !strings.Contains(out, `<meta property="og:image" content="https://img.example.com/c.png?v=1&amp;w=2" />`) {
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
