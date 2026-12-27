package server

// 分享标签：把站点链接发到 Telegram、Discord 等聊天软件时，链接下面显示的卡片。
// 聊天软件只看页面源码里的标签，所以由服务器写进前台页面。站点名称和简介一直带着：Telegram 第一次读到的页面里没有，
// 会一直记着「这个网址没有卡片」，以后再设封面、再刷新都不显示。设了「分享封面」再加上大图。

import (
	"html"
	"net/http"
	"net/url"
	"strings"
)

const siteDesc = "服务器状态监控"

// shareCover 「分享封面」的完整地址；没设、或者不是网页图片的地址时返回空。
func (s *Server) shareCover(r *http.Request) string {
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
	return img.String()
}

// shareTags 前台页面 <head> 里的分享标签。page 是要加标签的页面：没设封面、主题自己又写了的，用主题的，不再加一份。
func (s *Server) shareTags(page string, r *http.Request) string {
	img := s.shareCover(r)
	if img == "" && strings.Contains(page, "og:title") {
		return ""
	}
	tags := [][3]string{
		{"property", "og:type", "website"},
		{"property", "og:title", s.site().Name},
		{"property", "og:description", siteDesc},
	}
	if img != "" {
		tags = append(tags, [3]string{"property", "og:image", img},
			[3]string{"name", "twitter:card", "summary_large_image"}) // 有这一行，Telegram 才显示大图
	}
	var b strings.Builder
	for _, t := range tags {
		v := strings.ReplaceAll(html.EscapeString(t[2]), "{", "&#123;") // 不能和模板里的 {{…}} 混在一起
		b.WriteString(`<meta ` + t[0] + `="` + t[1] + `" content="` + v + `" />`)
	}
	return b.String()
}

// withShareTags 把分享标签放在 <title> 前面：有的软件只读页面开头一小段。
func (s *Server) withShareTags(tpl string, r *http.Request) string {
	return strings.Replace(tpl, "<title>", s.shareTags(tpl, r)+"<title>", 1)
}
