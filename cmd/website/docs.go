package main

// 文档站：website serve --docs-listen :8094 --docs-url https://docs.你的域名
// VitePress 打包的静态站，干净地址 /quick-start → quick-start.html；页面、脚本、搜索索引里的默认链接启动时替换。

import (
	"bytes"
	"io/fs"
	"mime"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"strings"
	"time"

	"nodelux/web/docs"
)

type docsServer struct {
	files fs.FS
	text  map[string][]byte
	start time.Time
}

// docsReplacer 文档里的默认地址 → 自己的（先替换具体的，再替换官网根地址）
func docsReplacer(su, host, demo, docsURL string) *strings.Replacer {
	reps := []string{
		"https://www.cccw.xyz/install.sh", su + "/install.sh",
		"https://www.cccw.xyz/scripts/", su + "/scripts/",
		"https://github.com/Aoliao-aoliao/nodelux/releases/download/agent-latest/文件名", "https://面板地址/nodelux/agent/文件名",
		"nodelux-agent_linux_amd64", "nodelux-agent-linux-amd64",
		"nodelux-agent_linux_arm64", "nodelux-agent-linux-arm64",
		"systemctl restart nodelux-agent", "systemctl restart nodelux-agent",
		"rc-service nodelux-agent restart", "rc-service nodelux-agent restart",
		"/etc/init.d/nodelux-agent restart", "/etc/init.d/nodelux-agent restart",
		"curl -fsSL www.cccw.xyz | bash", "curl -fsSL " + host + " | bash",
	}
	add := func(from, to string) {
		if to = strings.TrimRight(strings.TrimSpace(to), "/"); to != "" {
			reps = append(reps, from, to)
		}
	}
	add("https://demo.cccw.xyz", demo)
	add("https://docs.cccw.xyz", docsURL)
	add("https://www.cccw.xyz", su)
	return strings.NewReplacer(reps...)
}

// 「能访问 www.cccw.xyz 和 ghcr.io」这类文字中间夹着 <code> 标签：整段换成官网地址
var docsHostRe = regexp.MustCompile(`www\.cccw\.xyz(</code>)?(\s*和\s*)(<code[^>]*>)?ghcr\.io`)

func newDocsServer(r *strings.Replacer, host string, start time.Time) *docsServer {
	sub, _ := fs.Sub(docs.Files, "files")
	d := &docsServer{files: sub, text: map[string][]byte{}, start: start}
	_ = fs.WalkDir(sub, ".", func(p string, e fs.DirEntry, err error) error {
		if err != nil || e.IsDir() {
			return err
		}
		switch path.Ext(p) {
		case ".html", ".js", ".css", ".svg":
			b, _ := fs.ReadFile(sub, p)
			t := docsHostRe.ReplaceAllString(string(b), host)
			t = strings.ReplaceAll(r.Replace(t), "www.cccw.xyz", host)
			if path.Ext(p) == ".html" && !strings.Contains(t, `rel="icon"`) { // 文档页补上网站小图标
				t = strings.Replace(t, "</head>", `<link rel="icon" type="image/svg+xml" href="/favicon.svg"></head>`, 1)
			}
			d.text[p] = []byte(t)
		}
		return nil
	})
	return d
}

func (d *docsServer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Referrer-Policy", "strict-origin-when-cross-origin")
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	p := r.URL.Path
	if p == "/health" {
		_, _ = w.Write([]byte("ok"))
		return
	}
	// /xxx.html → /xxx（VitePress 干净地址）
	if strings.HasSuffix(p, ".html") {
		t := path.Clean("/" + strings.ReplaceAll(strings.TrimSuffix(p, ".html"), "\\", "/")) // "//别的网站/x.html" 不能跳出去
		if t == "/index" {
			t = "/"
		}
		http.Redirect(w, r, (&url.URL{Path: t}).String(), http.StatusMovedPermanently) // 转义后再跳：浏览器会忽略制表符，"/<Tab>/别的网站" 等于 "//别的网站"
		return
	}
	name := strings.TrimPrefix(path.Clean(p), "/")
	if name == "" || name == "." {
		name = "index.html"
	}
	isPage := false
	if _, ok := d.text[name]; !ok && path.Ext(name) == "" {
		if _, ok := d.text[name+".html"]; ok {
			name, isPage = name+".html", true
		}
	} else if name == "index.html" {
		isPage = true
	}
	if b, ok := d.text[name]; ok {
		switch {
		case isPage:
			h.Set("Cache-Control", "no-cache")
			h.Set("X-Frame-Options", "SAMEORIGIN")
		case strings.HasPrefix(name, "assets/"):
			h.Set("Cache-Control", "public, max-age=31536000, immutable") // 文件名带哈希
		default:
			h.Set("Cache-Control", "public, max-age=86400")
		}
		if ct := mime.TypeByExtension(path.Ext(name)); ct != "" {
			h.Set("Content-Type", ct)
		}
		http.ServeContent(w, r, name, d.start, bytes.NewReader(b))
		return
	}
	f, err := d.files.Open(name)
	if err == nil {
		defer f.Close()
		if st, err := f.Stat(); err == nil && !st.IsDir() {
			if rs, ok := f.(interface {
				Read([]byte) (int, error)
				Seek(int64, int) (int64, error)
			}); ok {
				h.Set("Cache-Control", "public, max-age=604800")
				http.ServeContent(w, r, name, d.start, rs)
				return
			}
		}
	}
	d.notFound(w)
}

func (d *docsServer) notFound(w http.ResponseWriter) {
	if b, ok := d.text["404.html"]; ok {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusNotFound)
		_, _ = w.Write(b)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store") // 别让浏览器和 CDN 记住"找不到"，文件补上后马上能用
	w.WriteHeader(http.StatusNotFound)
	_, _ = w.Write([]byte(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>页面不存在 · Nodelux 文档</title>
<style>body{font-family:system-ui,-apple-system,"PingFang SC",sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;color:#2e2e2e}a{color:inherit}</style></head>
<body><div style="text-align:center"><h1 style="font-size:20px">页面不存在</h1><p><a href="/">返回文档首页</a></p></div></body></html>`))
}
