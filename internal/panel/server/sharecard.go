package server

// 「分享封面」：把站点链接发到 Telegram、Discord 等聊天软件时显示的大图。
// 聊天软件只看页面源码里的标签，所以由服务器写进前台页面；没设封面就什么都不加。

import (
	"html"
	"net/http"
	"net/url"
	"strings"
)

const siteDesc = "服务器状态监控"

// shareTags 前台页面 <head> 里的分享标签；没设封面时返回空。
func (s *Server) shareTags(r *http.Request) string {
	cover := strings.TrimSpace(fmtStr(mm(s.personalization()["branding"])["cover"]))
	if cover == "" {
		return ""
	}
	base, err := url.Parse(origin(r))
	if err != nil {
		return ""
	}
	img, err := base.Parse(cover) // 素材库里的图是 /media/…，聊天软件要完整地址
	if err != nil || img.Host == "" || img.Scheme != "https" && img.Scheme != "http" {
		return ""
	}
	var b strings.Builder
	for _, t := range [][3]string{
		{"property", "og:type", "website"},
		{"property", "og:title", s.site().Name},
		{"property", "og:description", siteDesc},
		{"property", "og:image", img.String()},
		{"name", "twitter:card", "summary_large_image"}, // 有这一行，Telegram 才显示大图
	} {
		v := strings.ReplaceAll(html.EscapeString(t[2]), "{", "&#123;") // 不能和模板里的 {{…}} 混在一起
		b.WriteString(`<meta ` + t[0] + `="` + t[1] + `" content="` + v + `" />`)
	}
	return b.String()
}

// withShareTags 把分享标签放在 <title> 前面：有的软件只读页面开头一小段。
func (s *Server) withShareTags(tpl string, r *http.Request) string {
	return strings.Replace(tpl, "<title>", s.shareTags(r)+"<title>", 1)
}
