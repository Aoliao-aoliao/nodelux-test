package server

import (
	"io"
	"net/http"
	"strings"
)

// wantsHTML 浏览器打开页面（不是接口请求）。
func wantsHTML(r *http.Request) bool {
	return (r.Method == http.MethodGet || r.Method == http.MethodHead) && strings.Contains(r.Header.Get("Accept"), "text/html")
}

const dbDownText = "数据库暂时连不上，请稍后再试"

// dbDown 数据库暂时连不上，不知道登录了没有、有没有这台节点：不能跳去登录页，也不能说不存在。
// 打开的是页面就告诉原因，过几秒自动再试；接口回 503，前端会保留现有内容、提示稍后重试。
func dbDown(w http.ResponseWriter, r *http.Request) {
	if !wantsHTML(r) {
		fail(w, http.StatusServiceUnavailable, "AUTH_UNAVAILABLE", dbDownText)
		return
	}
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusServiceUnavailable)
	_, _ = io.WriteString(w, `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="5"><title>数据库暂时连不上</title></head><body style="font:16px/1.8 sans-serif;text-align:center;margin-top:30vh">数据库暂时连不上，正在自动重试…</body></html>`)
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
