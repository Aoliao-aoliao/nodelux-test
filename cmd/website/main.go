// website 官网：首页 / 全部功能两页，加上文档站。（没有客户端 App，/client 跳回首页）
//
//	website serve --listen :8092 --site-url https://你的域名 [--demo-url ...] [--docs-url ...] [--docs-listen :8094]
//
// 页面里默认的链接（演示站、文档、官网自身）按参数替换；参数留空就保持原样。
// 安装脚本和安装包都在 GitHub 上，这里不存。以前的下载地址照样能用，会转到 GitHub，包括 curl -fsSL 你的域名 | bash
package main

import (
	"bytes"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"os"
	"path"
	"regexp"
	"strings"
	"time"

	"nodelux/web/site"
)

func env(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

type server struct {
	files fs.FS
	text  map[string][]byte // 替换过链接的 html / js / svg
	start time.Time
}

const (
	rawURL = "https://raw.githubusercontent.com/Aoliao-aoliao/nodelux/main" // 脚本
	hubURL = "https://github.com/Aoliao-aoliao/nodelux"                     // 安装包
)

// 以前由官网发的脚本，在 GitHub 上的位置
var moved = map[string]string{
	"/install.sh":                        "/install.sh",
	"/install-native.sh":                 "/install-native.sh",
	"/scripts/reset-password.sh":         "/scripts/reset-password.sh",
	"/scripts/install-nodelux-agent.sh":  "/internal/agentinstall/install.sh",
	"/scripts/install-nodelux-agent.ps1": "/internal/agentinstall/install.ps1",
}

// 安装包只认 /releases/版本号/文件名，别的写法一律不跳
var releaseRe = regexp.MustCompile(`^/releases/([0-9][0-9A-Za-z.-]*)/([0-9A-Za-z][0-9A-Za-z._-]*)$`)

// onGitHub 以前的下载地址现在在 GitHub 的哪里；不是下载地址时返回空。
func onGitHub(p string) string {
	if to, ok := moved[p]; ok {
		return rawURL + to
	}
	if m := releaseRe.FindStringSubmatch(p); m != nil {
		return hubURL + "/releases/download/v" + m[1] + "/" + m[2]
	}
	return ""
}

func main() {
	if len(os.Args) < 2 || os.Args[1] != "serve" {
		fmt.Fprintln(os.Stderr, "用法：website serve --listen :8092 --site-url URL [--demo-url URL] [--docs-url URL]")
		os.Exit(2)
	}
	fl := flag.NewFlagSet("serve", flag.ExitOnError)
	listen := fl.String("listen", env("SITE_LISTEN", ":8092"), "监听地址")
	siteURL := fl.String("site-url", env("SITE_URL", ""), "官网自身地址（页面里的链接、分享图用）")
	_ = fl.String("client-url", "", "已不用，留着兼容老启动参数")
	_ = fl.String("releases", "", "已不用（安装包在 GitHub 上），留着兼容老启动参数")
	demoURL := fl.String("demo-url", env("SITE_DEMO_URL", ""), "演示站地址")
	docsURL := fl.String("docs-url", env("SITE_DOCS_URL", ""), "文档地址")
	docsListen := fl.String("docs-listen", env("SITE_DOCS_LISTEN", ""), "文档站监听地址（如 :8094，留空不开）")
	_ = fl.Parse(os.Args[2:])
	if *siteURL == "" {
		log.Fatal("必须填 --site-url（官网自己的地址，页面里的链接要用）")
	}
	clean := func(s string) string { return strings.TrimRight(strings.TrimSpace(s), "/") }
	su := clean(*siteURL)
	sub, _ := fs.Sub(site.Files, "files")
	s := &server{files: sub, text: map[string][]byte{}, start: time.Now()}

	var reps []string
	add := func(from, to string) {
		if to = clean(to); to != "" {
			reps = append(reps, from, to)
		}
	}
	add("https://demo.cccw.xyz", *demoURL)
	add("https://docs.cccw.xyz", *docsURL)
	add("https://www.cccw.xyz", su) // 放最后：canonical、og 图片等
	r := strings.NewReplacer(reps...)
	_ = fs.WalkDir(sub, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		switch path.Ext(p) {
		case ".html", ".js", ".svg", ".css":
			b, _ := fs.ReadFile(sub, p)
			s.text[p] = []byte(r.Replace(string(b)))
		}
		return nil
	})
	if *docsListen != "" {
		ds := newDocsServer(docsReplacer(su, *demoURL, *docsURL), s.start)
		dsrv := &http.Server{Addr: *docsListen, Handler: ds, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 2 * time.Minute}
		go func() {
			log.Printf("文档站已启动：%s", *docsListen)
			log.Fatal(dsrv.ListenAndServe())
		}()
	}
	srv := &http.Server{Addr: *listen, Handler: s, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 2 * time.Minute}
	log.Printf("官网已启动：%s（站点地址 %s）", *listen, su)
	log.Fatal(srv.ListenAndServe())
}

func isCLI(ua string) bool {
	ua = strings.ToLower(ua)
	return ua == "" || strings.HasPrefix(ua, "curl/") || strings.HasPrefix(ua, "wget/") || strings.HasPrefix(ua, "fetch")
}

var pages = map[string]string{"/": "index.html", "/features": "features.html"}

func (s *server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Referrer-Policy", "strict-origin-when-cross-origin")
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	p := r.URL.Path
	if p == "/" && isCLI(r.UserAgent()) { // curl -fsSL 你的域名 | bash
		p = "/install.sh"
	}
	if to := onGitHub(p); to != "" {
		h.Set("Cache-Control", "no-cache")
		http.Redirect(w, r, to, http.StatusFound)
		return
	}
	switch {
	case p == "/health":
		_, _ = w.Write([]byte("ok"))
		return
	case p == "/client" || p == "/client.html": // 客户端页：没有 App，跳回首页
		http.Redirect(w, r, "/", http.StatusFound)
		return
	}
	// 没有价格页：老链接跳到「全部功能」
	if p == "/pricing" || p == "/pricing/" || p == "/pricing.html" {
		http.Redirect(w, r, "/features", http.StatusMovedPermanently)
		return
	}
	// /features/ 和 /features.html 统一跳到 /features
	if strings.HasSuffix(p, ".html") || (len(p) > 1 && strings.HasSuffix(p, "/")) {
		t := strings.TrimSuffix(strings.TrimSuffix(p, ".html"), "/")
		if t == "/index" || t == "" {
			t = "/"
		}
		if _, ok := pages[t]; ok {
			http.Redirect(w, r, t, http.StatusMovedPermanently)
			return
		}
	}
	name, isPage := pages[p]
	if !isPage {
		name = strings.TrimPrefix(path.Clean(p), "/")
	}
	if b, ok := s.text[name]; ok {
		if isPage {
			h.Set("Cache-Control", "no-cache")
			h.Set("X-Frame-Options", "SAMEORIGIN")
		} else {
			h.Set("Cache-Control", "public, max-age=86400")
		}
		if ct := mime.TypeByExtension(path.Ext(name)); ct != "" {
			h.Set("Content-Type", ct)
		}
		http.ServeContent(w, r, name, s.start, bytes.NewReader(b))
		return
	}
	f, err := s.files.Open(name)
	if err != nil || name == "." {
		s.notFound(w)
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || st.IsDir() {
		s.notFound(w)
		return
	}
	h.Set("Cache-Control", "public, max-age=604800")
	if rs, ok := f.(interface {
		Read([]byte) (int, error)
		Seek(int64, int) (int64, error)
	}); ok {
		http.ServeContent(w, r, name, s.start, rs) // 支持 Range，视频能拖动
		return
	}
	s.notFound(w)
}

func (s *server) notFound(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store") // 别让浏览器和 CDN 记住"找不到"，文件补上后马上能用
	w.WriteHeader(http.StatusNotFound)
	_, _ = w.Write([]byte(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>页面不存在 · Nodelux</title>
<style>body{font-family:system-ui,-apple-system,"PingFang SC",sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;color:#2e2e2e}a{color:inherit}</style></head>
<body><div style="text-align:center"><h1 style="font-size:20px">页面不存在</h1><p><a href="/">返回首页</a></p></div></body></html>`))
}
