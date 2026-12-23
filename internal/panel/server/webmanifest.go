package server

// 「添加到主屏幕」用的清单（/manifest.json）：名字和图标跟着站点设置走。
// 图标打不开，或者边长不到 144 像素，手机浏览器就认为这个网站不能添加，前台的提示也不会出来。

import (
	"bytes"
	"encoding/json"
	"fmt"
	"image/png"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

const (
	tabIcon      = "/_nlx/assets/favicon-CTPIvJ9--n2.png" // 自带的小图标（32 像素），只适合浏览器标签页
	homeIcon     = "/_nlx/assets/logo-DrLdE6jg-n2.png"    // 自带的大图标
	maskableIcon = "/img/icon-maskable-512.png"           // 铺满底色的大图标：安卓会裁成圆形、方形等样子
)

type manifestIcon struct {
	Src     string `json:"src"`
	Sizes   string `json:"sizes"`
	Type    string `json:"type"`
	Purpose string `json:"purpose"`
}

// homeScreenIcons 桌面图标：Logo 是素材库里的 PNG、WebP、SVG 并且够大就用它，否则用自带的（外站图片没法确认能不能用）。
func (s *Server) homeScreenIcons(logo string) []manifestIcon {
	if n, ok := strings.CutPrefix(logo, "/media/"); ok {
		n, _, _ = strings.Cut(n, "?")
		if validMediaName(n) {
			if b, err := os.ReadFile(filepath.Join(s.mediaDir(), n)); err == nil {
				if sizes, typ := iconSize(n, b); sizes != "" {
					return []manifestIcon{{logo, sizes, typ, "any"}}
				}
			}
		}
	}
	return []manifestIcon{{homeIcon, "512x512", "image/png", "any"}, {maskableIcon, "512x512", "image/png", "maskable"}}
}

// iconSize 能当桌面图标的图片返回尺寸和类型，不能就返回空。
func iconSize(name string, b []byte) (sizes, typ string) {
	w, h := 0, 0
	switch strings.ToLower(filepath.Ext(name)) {
	case ".svg":
		return "any", "image/svg+xml"
	case ".png":
		if c, err := png.DecodeConfig(bytes.NewReader(b)); err == nil {
			w, h, typ = c.Width, c.Height, "image/png"
		}
	case ".webp":
		w, h = webpSize(b)
		typ = "image/webp"
	}
	if min(w, h) < 144 {
		return "", ""
	}
	return fmt.Sprintf("%dx%d", w, h), typ
}

// webpSize 读 WebP 文件头里的宽高。
func webpSize(b []byte) (w, h int) {
	if len(b) < 30 || string(b[:4]) != "RIFF" || string(b[8:12]) != "WEBP" {
		return 0, 0
	}
	switch string(b[12:16]) {
	case "VP8X":
		return 1 + int(b[24]) + int(b[25])<<8 + int(b[26])<<16, 1 + int(b[27]) + int(b[28])<<8 + int(b[29])<<16
	case "VP8L":
		v := int(b[21]) | int(b[22])<<8 | int(b[23])<<16 | int(b[24])<<24
		return v&0x3fff + 1, v>>14&0x3fff + 1
	case "VP8 ":
		return (int(b[26]) | int(b[27])<<8) & 0x3fff, (int(b[28]) | int(b[29])<<8) & 0x3fff
	}
	return 0, 0
}

func (s *Server) webManifest(w http.ResponseWriter, _ *http.Request) {
	name := s.site().Name
	b, _ := json.Marshal(map[string]any{
		"id": "/", "name": name, "short_name": name, "description": "服务器状态监控", "lang": "zh-CN",
		"start_url": "/", "scope": "/", "display": "standalone", "background_color": "#000000", "theme_color": "#000000",
		"icons": s.homeScreenIcons(fmtStr(mm(s.personalization()["branding"])["logo"])),
	})
	w.Header().Set("Content-Type", "application/manifest+json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	_, _ = w.Write(b)
}
