// website 官网：首页 / 价格两页 + 一键安装脚本 + 安装包下载。（暂无客户端 App，/client 跳回首页）
//
//	website serve --listen :8092 --site-url https://你的域名 [--demo-url ...] [--docs-url ...] [--docs-listen :8094] --releases DIR
//
// 页面里默认的链接（客户中心、演示站、文档、官网自身、安装命令）按参数替换；参数留空就保持原样。
// 根路径用 curl / wget 访问时返回安装脚本：curl -fsSL 你的域名 | bash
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
	"path/filepath"
	"strings"
	"time"

	"nodelux/internal/agentinstall"
	"nodelux/web/site"
)

func env(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

type server struct {
	files    fs.FS
	text     map[string][]byte // 替换过链接的 html / js / svg
	install  []byte
	native   []byte
	rescue   []byte // 救援脚本 /scripts/reset-password.sh
	releases string
	start    time.Time
}

func main() {
	if len(os.Args) < 2 || os.Args[1] != "serve" {
		fmt.Fprintln(os.Stderr, "用法：website serve --listen :8092 --site-url URL [--demo-url URL] [--docs-url URL] --releases DIR")
		os.Exit(2)
	}
	fl := flag.NewFlagSet("serve", flag.ExitOnError)
	listen := fl.String("listen", env("SITE_LISTEN", ":8092"), "监听地址")
	siteURL := fl.String("site-url", env("SITE_URL", ""), "官网自身地址（安装命令、下载地址用）")
	_ = fl.String("client-url", "", "已不用（全部免费后没有客户中心），留着兼容老启动参数")
	demoURL := fl.String("demo-url", env("SITE_DEMO_URL", ""), "演示站地址")
	docsURL := fl.String("docs-url", env("SITE_DOCS_URL", ""), "文档地址")
	docsListen := fl.String("docs-listen", env("SITE_DOCS_LISTEN", ""), "文档站监听地址（如 :8094，留空不开）")
	releases := fl.String("releases", env("SITE_RELEASES", "./releases"), "安装包目录（manifest.json + 版本号/文件）")
	_ = fl.Parse(os.Args[2:])
	if *siteURL == "" {
		log.Fatal("必须填 --site-url（安装脚本要从这里下载安装包）")
	}
	clean := func(s string) string { return strings.TrimRight(strings.TrimSpace(s), "/") }
	su := clean(*siteURL)
	sub, _ := fs.Sub(site.Files, "files")
	s := &server{files: sub, text: map[string][]byte{}, releases: *releases, start: time.Now()}

	// 安装命令里显示的地址：https 的省掉协议（curl 默认先试 http 会被跳转，这里省掉协议）；http 的写全
	host := su
	if strings.HasPrefix(su, "https://") {
		host = strings.TrimPrefix(su, "https://")
	}
	var reps []string
	add := func(from, to string) {
		if to = clean(to); to != "" {
			reps = append(reps, from, to)
		}
	}
	reps = append(reps, "curl -fsSL www.cccw.xyz | bash", "curl -fsSL "+host+" | bash")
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
	s.install = []byte(strings.NewReplacer("__SITE_HOST__", host, "__SITE__", su).Replace(site.Install))
	s.rescue = []byte(strings.NewReplacer("__SITE_HOST__", host, "__SITE__", su).Replace(site.ResetPassword))
	s.native = []byte(strings.NewReplacer("__SITE_HOST__", host, "__SITE__", su).Replace(site.InstallNative))

	if *docsListen != "" {
		ds := newDocsServer(docsReplacer(su, host, *demoURL, *docsURL), host, s.start)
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
	switch {
	case p == "/health":
		_, _ = w.Write([]byte("ok"))
		return
	case p == "/client" || p == "/client.html": // 客户端页：暂无 App，跳回首页
		http.Redirect(w, r, "/", http.StatusFound)
		return
	case p == "/install.sh" || (p == "/" && isCLI(r.UserAgent())):
		h.Set("Content-Type", "text/x-shellscript; charset=utf-8")
		h.Set("Cache-Control", "no-cache")
		http.ServeContent(w, r, "install.sh", s.start, bytes.NewReader(s.install))
		return
	case p == "/install-native.sh":
		h.Set("Content-Type", "text/x-shellscript; charset=utf-8")
		h.Set("Cache-Control", "no-cache")
		http.ServeContent(w, r, "install-native.sh", s.start, bytes.NewReader(s.native))
		return
	case p == "/scripts/reset-password.sh":
		h.Set("Content-Type", "text/x-shellscript; charset=utf-8")
		h.Set("Cache-Control", "no-cache")
		http.ServeContent(w, r, "reset-password.sh", s.start, bytes.NewReader(s.rescue))
		return
	case p == "/scripts/install-nodelux-agent.sh": // 探针安装脚本（和面板 /nodelux/install.sh 相同，参数里带面板地址）
		h.Set("Content-Type", "text/x-shellscript; charset=utf-8")
		h.Set("Cache-Control", "no-cache")
		http.ServeContent(w, r, "install-nodelux-agent.sh", s.start, strings.NewReader(agentinstall.Script))
		return
	case p == "/scripts/install-nodelux-agent.ps1": // Windows 探针安装脚本
		h.Set("Content-Type", "text/plain; charset=utf-8")
		h.Set("Cache-Control", "no-cache")
		http.ServeContent(w, r, "install-nodelux-agent.ps1", s.start, strings.NewReader(agentinstall.PowerShell))
		return
	case strings.HasPrefix(p, "/releases/"):
		s.release(w, r)
		return
	}
	// 全部免费后没有价格页：老链接跳到「全部功能」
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

// release 安装包下载：只给文件，不列目录，不允许跳出目录。
func (s *server) release(w http.ResponseWriter, r *http.Request) {
	rel := strings.TrimPrefix(path.Clean(r.URL.Path), "/releases/")
	if rel == "" || strings.Contains(rel, "..") || strings.HasPrefix(rel, ".") {
		s.notFound(w)
		return
	}
	fp := filepath.Join(s.releases, filepath.FromSlash(rel))
	st, err := os.Stat(fp)
	if err != nil || st.IsDir() {
		s.notFound(w)
		return
	}
	f, err := os.Open(fp)
	if err != nil {
		s.notFound(w)
		return
	}
	defer f.Close()
	// 每次都向源站核对（CDN 不长期缓存）：同一个版本号重新打包时，安装包和校验值不会对不上
	w.Header().Set("Cache-Control", "no-cache")
	http.ServeContent(w, r, st.Name(), st.ModTime(), f)
}
