package server

// 前后台域名分离：启用后，后台（登录页、管理接口、MCP、AI 分析等）只能从"后台域名"打开；
// 前台域名和其他地址（包括用 IP 直接访问）访问这些路径一律 404，前台页面也不再显示登录入口。
//   - 登录 Cookie 本来就只对访问的那个域名有效，前台域名拿不到后台会话。
//   - 防锁死：启用前必须正在用后台域名访问后台；用 SSH 隧道从本机（127.0.0.1 / localhost）直连仍可进后台；
//     `nodelux-panel reset-admin` 会关闭分离。

import (
	"context"
	"net"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"sync/atomic"
	"time"
)

const settingDomainSplit = "security.domain_split"

type domainSplit struct {
	Enabled        bool   `json:"enabled"`
	PublicDomain   string `json:"publicDomain"`
	AdminDomain    string `json:"adminDomain"`
	OriginHostPort string `json:"originHostPort"`
	HostOnly       bool   `json:"hostOnly"` // 启用时反代传来的 Host 就是后台域名：之后只认 Host
}

type splitCached struct {
	c  domainSplit
	at time.Time
}

var (
	splitCache atomic.Pointer[splitCached] // 缓存 3 秒：命令行 reset-admin 改了设置，运行中的面板很快就能看到
	domainRe   = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+(:[0-9]{1,5})?$`)
	originRe   = regexp.MustCompile(`^[a-z0-9.\-\[\]:]+:[0-9]{1,5}$`)
)

// adminPaths 分离后只允许在后台域名访问的路径前缀
var adminPaths = []string{"/admin", "/api/admin/", "/login", "/logout", "/verify-2fa", "/send-login-path", "/api/analytics/",
	"/github/", "/mcp", "/api/captcha/", "/api/storage/", "/api/settings/", "/api/system/", "/demo", "/oauth/",
	"/secure-input/",
	"/.well-known/oauth-authorization-server", "/.well-known/oauth-protected-resource"}

func (s *Server) splitConf() domainSplit {
	if x := splitCache.Load(); x != nil && time.Since(x.at) < 3*time.Second {
		return x.c
	}
	var c domainSplit
	if _, err := s.store.GetSetting(settingDomainSplit, &c); err != nil {
		if x := splitCache.Load(); x != nil {
			return x.c // 数据库暂时读不到：按原来的，不能当成没开
		}
		return c
	}
	splitCache.Store(&splitCached{c, time.Now()})
	return c
}

func (s *Server) saveSplit(c domainSplit) error {
	if err := s.store.SetSetting(settingDomainSplit, c); err != nil {
		return err
	}
	splitCache.Store(&splitCached{c, time.Now()})
	return nil
}

// sameHost 访问的 Host 是否就是配置的域名（配置没写端口时忽略端口）
func sameHost(reqH, conf string) bool {
	reqH, conf = strings.ToLower(reqH), strings.ToLower(conf)
	if conf == "" {
		return false
	}
	if !strings.Contains(conf, ":") {
		if h, _, err := net.SplitHostPort(reqH); err == nil {
			reqH = h
		}
	}
	return reqH == conf
}

func isAdminPath(p string) bool {
	for _, a := range adminPaths {
		if p == a || strings.HasPrefix(p, a) && (strings.HasSuffix(a, "/") || strings.HasPrefix(p[len(a):], "/") || strings.HasPrefix(p[len(a):], "-")) {
			return true
		}
	}
	return false
}

// localDirect 通过 SSH 隧道等方式从本机直接访问（不经过反向代理）
func localDirect(r *http.Request) bool {
	ip := net.ParseIP(remoteHost(r))
	if ip == nil || !ip.IsLoopback() || r.Header.Get("X-Real-IP") != "" || r.Header.Get("X-Forwarded-For") != "" {
		return false
	}
	h := r.Host
	if x, _, err := net.SplitHostPort(h); err == nil {
		h = x
	}
	return h == "127.0.0.1" || h == "localhost" || h == "::1"
}

// adminHidden 这次请求所在的域名是否看不到后台
func (s *Server) adminHidden(r *http.Request) bool {
	c := s.splitConf()
	if !c.Enabled || c.AdminDomain == "" || localDirect(r) {
		return false
	}
	if c.HostOnly {
		return !sameHost(r.Host, c.AdminDomain)
	}
	// 有的反代会改写 Host，用 X-Forwarded-Host 传原来的域名；但这个头访客自己也能写，Host 明明是前台域名时不能信
	return sameHost(r.Host, c.PublicDomain) || !sameHost(reqHost(r), c.AdminDomain)
}

func (s *Server) splitGate(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.adminHidden(r) {
			p := r.URL.Path
			hide := isAdminPath(p)
			if !hide {
				if e := GetLoginEntry(s.store); e.Enabled && e.Path != "" && p == e.Path {
					hide = true
				}
			}
			if hide {
				http.NotFound(w, r)
				return
			}
		}
		h.ServeHTTP(w, r)
	})
}

func cleanDomain(v string) string {
	v = strings.ToLower(strings.TrimSpace(v))
	v = strings.TrimPrefix(strings.TrimPrefix(v, "https://"), "http://")
	return strings.TrimSuffix(v, "/")
}

// containerMarks 容器里才有的文件（Docker、Podman）。
var containerMarks = []string{"/.dockerenv", "/run/.containerenv"}

// defaultOrigin 反向代理要转发到的面板地址。容器里看不到映射到宿主机的是哪个端口，用安装脚本的默认值。
func (s *Server) defaultOrigin() string {
	if slices.ContainsFunc(containerMarks, fileExists) {
		return "127.0.0.1:5555"
	}
	port := "8080"
	if _, p, err := net.SplitHostPort(s.cfg.Listen); err == nil && p != "" {
		port = p
	}
	return "127.0.0.1:" + port
}

func (s *Server) splitView(c domainSplit) map[string]any {
	if c.OriginHostPort == "" {
		c.OriginHostPort = s.defaultOrigin()
	}
	mode, st := "兼容单域名", "未启用"
	if c.Enabled {
		mode, st = "分离模式", "已启用"
	}
	return map[string]any{"config": c, "mode": mode, "enabled": c.Enabled, "statusText": st}
}

type splitCheck struct {
	Name    string `json:"name"`
	Passed  bool   `json:"passed"`
	Message string `json:"message"`
}

func (s *Server) splitChecks(r *http.Request, c domainSplit) []splitCheck {
	var out []splitCheck
	add := func(name string, ok bool, good, bad string) {
		m := bad
		if ok {
			m = good
		}
		out = append(out, splitCheck{name, ok, m})
	}
	fOK, bOK := domainRe.MatchString(c.PublicDomain), domainRe.MatchString(c.AdminDomain)
	add("域名格式", fOK && bOK && c.PublicDomain != c.AdminDomain, "前台、后台域名格式正确",
		"请填写两个不同的域名（例如 status.example.com、admin.example.com），不要带路径")
	host := reqHost(r)
	add("当前从后台域名访问", sameHost(host, c.AdminDomain), "正在用后台域名访问后台",
		"当前访问地址是 "+host+"：请先用后台域名打开后台再启用，否则启用后会进不了后台")
	add("HTTPS", isHTTPS(r), "后台已通过 HTTPS 访问", "后台没有通过 HTTPS 访问：请先给后台域名配好 HTTPS（反向代理要传 X-Forwarded-Proto）")
	for _, d := range []struct{ name, host string }{{"前台域名解析", c.PublicDomain}, {"后台域名解析", c.AdminDomain}} {
		h := d.host
		if x, _, err := net.SplitHostPort(h); err == nil {
			h = x
		}
		ctx, cancel := context.WithTimeout(r.Context(), 4*time.Second)
		ips, err := net.DefaultResolver.LookupHost(ctx, h)
		cancel()
		add(d.name, err == nil && len(ips) > 0, h+" 能正常解析", h+" 解析失败：请先在 DNS 里添加记录")
	}
	return out
}

func (s *Server) splitSnippets(c domainSplit) map[string]any {
	o := c.OriginHostPort
	if o == "" {
		o = s.defaultOrigin()
	}
	re := `^/(admin|api/admin|login|logout|verify-2fa|send-login-path|api/analytics|github|mcp|api/captcha|api/storage|api/settings|api/system|demo|oauth|secure-input|\.well-known/oauth-)`
	proxy := `    location / {
        proxy_pass http://` + o + `;
        proxy_http_version 1.1;
        proxy_set_header Host $http_host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_buffering off;
        proxy_read_timeout 3600s;
        client_max_body_size 128m;
    }
`
	block := "    # 前台域名不提供后台（面板自身也会拦，这里再拦一层）\n    location ~ " + re + " { return 404; }\n"
	wrap := func(domain, body string) string {
		return "server {\n    listen 80;\n    server_name " + domain + ";\n    return 301 https://$host$request_uri;\n}\n\nserver {\n    listen 443 ssl http2;\n    server_name " + domain + ";\n    # ssl_certificate     /path/to/fullchain.pem;\n    # ssl_certificate_key /path/to/privkey.pem;\n\n" + body + "}\n"
	}
	caddyAdmin := "/admin* /api/admin/* /login* /logout* /verify-2fa* /send-login-path* /api/analytics/* /github/* /mcp* /api/captcha/* /api/storage/* /api/settings/* /api/system/* /demo* /oauth/* /secure-input/* /.well-known/oauth-*"
	caddy := c.PublicDomain + " {\n    @admin path " + caddyAdmin + "\n    respond @admin 404\n    reverse_proxy " + o + "\n}\n\n" +
		c.AdminDomain + " {\n    reverse_proxy " + o + "\n}\n"
	return map[string]any{
		"panelFrontendNginx":  "# 宝塔 / 1Panel：粘贴到前台站点（" + c.PublicDomain + "）的配置文件 server 块里\n" + block + proxy,
		"panelBackendNginx":   "# 宝塔 / 1Panel：粘贴到后台站点（" + c.AdminDomain + "）的配置文件 server 块里\n" + proxy,
		"nativeFrontendNginx": wrap(c.PublicDomain, block+proxy),
		"nativeBackendNginx":  wrap(c.AdminDomain, proxy),
		"caddyfile":           caddy,
	}
}

func (s *Server) domainSplitRoutes(a func(string, http.HandlerFunc)) {
	a("GET /api/admin/security/domain-split", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, map[string]any{"success": true, "data": s.splitView(s.splitConf())})
	})
	a("POST /api/admin/security/domain-split/{action}", func(w http.ResponseWriter, r *http.Request) {
		act := r.PathValue("action")
		var b struct {
			FrontendDomain string `json:"frontendDomain"`
			BackendDomain  string `json:"backendDomain"`
			SourceOrigin   string `json:"sourceOrigin"`
		}
		_ = readJSON(r, &b)
		defer editing(settingDomainSplit)()
		cur := s.splitConf()
		c := cur
		if act != "disable" {
			c.PublicDomain, c.AdminDomain = cleanDomain(b.FrontendDomain), cleanDomain(b.BackendDomain)
			c.OriginHostPort = strings.TrimSpace(b.SourceOrigin)
			if c.OriginHostPort == "" {
				c.OriginHostPort = s.defaultOrigin()
			}
			if !originRe.MatchString(strings.ToLower(c.OriginHostPort)) {
				writeJSON(w, 200, map[string]any{"success": false, "message": "源站地址要写成 地址:端口，例如 127.0.0.1:8080"})
				return
			}
		}
		reply := func(okR bool, msg string, conf domainSplit, extra map[string]any) {
			d := s.splitView(conf)
			for k, v := range extra {
				d[k] = v
			}
			if !okR {
				msg = explain(200, msg)
			}
			writeJSON(w, 200, map[string]any{"success": okR, "message": msg, "data": d})
		}
		switch act {
		case "save":
			if (c.PublicDomain != "" && !domainRe.MatchString(c.PublicDomain)) || (c.AdminDomain != "" && !domainRe.MatchString(c.AdminDomain)) {
				reply(false, "域名格式不对：只填域名，例如 status.example.com", cur, nil)
				return
			}
			if c.Enabled && (c.PublicDomain != cur.PublicDomain || c.AdminDomain != cur.AdminDomain) {
				// 已启用时改域名，要按启用的标准再检查一遍
				if ch := s.splitChecks(r, c); !allPassed(ch) {
					reply(false, "分离已启用，修改域名前需通过预检", cur, map[string]any{"checks": ch})
					return
				}
			}
			c.HostOnly = c.Enabled && sameHost(r.Host, c.AdminDomain)
			if err := s.saveSplit(c); err != nil {
				reply(false, saveText("保存失败", err), cur, nil)
				return
			}
			s.audit(r, "domain_split_save", map[string]any{"public": c.PublicDomain, "admin": c.AdminDomain})
			reply(true, "已保存", c, nil)
		case "precheck":
			ch := s.splitChecks(r, c)
			msg := "预检通过，可以启用"
			if !allPassed(ch) {
				msg = "预检未通过，请按提示处理"
			}
			reply(allPassed(ch), msg, cur, map[string]any{"checks": ch})
		case "enable":
			ch := s.splitChecks(r, c)
			if !allPassed(ch) {
				reply(false, "预检未通过，没有启用", cur, map[string]any{"checks": ch})
				return
			}
			c.Enabled, c.HostOnly = true, sameHost(r.Host, c.AdminDomain)
			if err := s.saveSplit(c); err != nil {
				reply(false, saveText("保存失败", err), cur, nil)
				return
			}
			s.audit(r, "domain_split_enable", map[string]any{"public": c.PublicDomain, "admin": c.AdminDomain})
			reply(true, "已启用：以后只能从 "+c.AdminDomain+" 进入后台", c, map[string]any{"checks": ch})
		case "disable":
			c.Enabled = false
			if err := s.saveSplit(c); err != nil {
				reply(false, saveText("保存失败", err), cur, nil)
				return
			}
			s.audit(r, "domain_split_disable", nil)
			reply(true, "已关闭分离，恢复单域名", c, nil)
		case "snippets":
			if !domainRe.MatchString(c.PublicDomain) || !domainRe.MatchString(c.AdminDomain) {
				reply(false, "先填好前台和后台域名", cur, nil)
				return
			}
			reply(true, "已生成反代配置片段", cur, s.splitSnippets(c))
		default:
			writeJSON(w, 404, map[string]any{"success": false, "message": "未知操作"})
		}
	})
}

func allPassed(ch []splitCheck) bool {
	for _, c := range ch {
		if !c.Passed {
			return false
		}
	}
	return true
}
