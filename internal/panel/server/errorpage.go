package server

import (
	"net/http"
	"strings"
)

// wantsHTML 浏览器打开页面（不是接口请求）。
func wantsHTML(r *http.Request) bool {
	return (r.Method == http.MethodGet || r.Method == http.MethodHead) && strings.Contains(r.Header.Get("Accept"), "text/html")
}

// notFound 页面请求给前台的「页面不存在」（状态码 404），其余给 JSON。
func (s *Server) notFound(w http.ResponseWriter, r *http.Request) {
	if !wantsHTML(r) {
		fail(w, 404, "NOT_FOUND", "接口不存在")
		return
	}
	if r.Method == http.MethodHead {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(http.StatusNotFound)
		return
	}
	s.renderStatus(w, http.StatusNotFound, s.publicTpl(w, r), "页面不存在 - "+s.site().Name, s.publicBootstrap(r), "")
}

// pageNotFound 路由表里没有的地址走 notFound。
func (s *Server) pageNotFound(m *http.ServeMux) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if _, p := m.Handler(r); p == "" {
			s.notFound(w, r)
			return
		}
		m.ServeHTTP(w, r)
	})
}
