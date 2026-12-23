package main

import (
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// 旧地址 /xxx.html 跳到 /xxx：不管前面写成什么样，都不能跳到别的网站。
func TestDocsRedirect(t *testing.T) {
	d := newDocsServer(strings.NewReplacer(), "example.com", time.Now())
	for p, want := range map[string]string{
		"/quick-start.html": "/quick-start", "/index.html": "/", "//evil.example/x.html": "/evil.example/x", "/\\evil.example/x.html": "/evil.example/x",
		"/\t/evil.example/x.html": "/%09/evil.example/x", "/a?b.html": "/a%3Fb",
	} {
		r := httptest.NewRequest("GET", "/", nil)
		r.URL.Path = p
		w := httptest.NewRecorder()
		d.ServeHTTP(w, r)
		if got := w.Header().Get("Location"); w.Code != 301 || got != want {
			t.Errorf("%q → %d %q，应该跳到 %q", p, w.Code, got, want)
		}
	}
}
