// Package server 是主控的 HTTP 层：页面、接口、WebSocket。
// 前台、后台、主题、探针用到的接口都在 Handler 里登记。
package server

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net/http"
	"net/url"
	"nodelux/internal/panel/logs"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"nodelux/internal/panel/geo"
	"nodelux/internal/panel/hub"
	"nodelux/internal/panel/metrics"
	"nodelux/internal/panel/nq"
	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
	"nodelux/web"
)

const AppVersion = "0.1.12"

type Config struct {
	Listen  string
	DataDir string
}

type Server struct {
	lines    routeLines // 三网回程线路缓存
	plugOnce sync.Once
	plug     *plugMgr
	apiMux   http.Handler // 内部路由（不经过访问控制 / 域名分离），远程 MCP 的修改类工具经它调后台接口
	cfg      Config
	store    *store.Store
	hub      *hub.Hub
	geo      *geo.Geo
	log      *slog.Logger

	tplNext         string // 前台入口页（React 前端）
	tplAdmin        string
	bootPublic      map[string]any
	bootAdmin       map[string]any
	adminPages      map[string]adminPage
	assets          fs.FS
	themeSDKOnce    sync.Once
	themeSDKPath    string
	tplOrbit        string
	nqPers          json.RawMessage
	persDefaultsRaw []byte
	resp            respCache // 访客统计接口的短时缓存
	boards          boardCache
	wpMu            sync.Mutex
	wpCache         map[string]*wpEntry
	wpSweep         sync.Once
	wpAllow         map[string]bool
	wpAllowVer      int64 // wpAllow 是按哪一版个性化设置算的

	loginLimit limiter
	helloAt    sync.Map   // 每台探针上次报资料的时间
	authMu     sync.Mutex // 管理员账户“读取 → 校验 → 保存”串行，防止一次性验证码被同时用两次
	capLogin   *capStore
	tfMu       sync.Mutex
	tfPending  map[string]*pending2FA

	ticketMu sync.Mutex
	tickets  map[string]wsTicket

	pushMs  atomic.Int64
	metrics *metrics.Recorder
	nq      *nq.Engine

	agentsMu sync.Mutex
	agents   map[string]*agentConn
	runs     pendingRuns

	trafMu    sync.Mutex
	trafAt    time.Time
	trafCache map[string]metrics.Traffic

	logStore *logs.Store
	updates  updateChecker

	ntOnce  sync.Once
	ntf     *notifier
	seenURL atomic.Pointer[seenAddr] // 站长上一次打开后台用的地址，见 sawAdmin

	wsMu    sync.Mutex
	wsTotal int
	wsPerIP map[string]int
}

type adminPage struct {
	Title              string          `json:"title"`
	Page               string          `json:"page"`
	CurrentMenuID      any             `json:"currentMenuId"`
	CurrentMenuContext json.RawMessage `json:"currentMenuContext"`
}

func New(cfg Config, st *store.Store, h *hub.Hub, g *geo.Geo, m *metrics.Recorder, e *nq.Engine, log *slog.Logger) (*Server, error) {
	s := &Server{cfg: cfg, store: st, hub: h, geo: g, metrics: m, nq: e, log: log, agents: map[string]*agentConn{}, runs: pendingRuns{m: map[string]chan protocol.ProbeResult{}}, tfPending: map[string]*pending2FA{}, tickets: map[string]wsTicket{}}
	if m != nil {
		m.Split = s.trafficSplit
	}
	if e != nil {
		e.OnChange = func() { s.pushProbes("") }
	}
	read := func(p string) ([]byte, error) { return fs.ReadFile(web.Templates, "templates/"+p) }
	nb, err := fs.ReadFile(web.Dist, "dist/_nlx/next/index.html")
	if err != nil {
		return nil, fmt.Errorf("前台页面没有打包：%w", err)
	}
	s.tplNext = string(nb)
	ab, err := fs.ReadFile(web.Dist, "dist/_nlx/next/admin.html")
	if err != nil {
		return nil, fmt.Errorf("后台页面没有打包：%w", err)
	}
	s.tplAdmin = string(ab)
	for name, dst := range map[string]any{"public-bootstrap.json": &s.bootPublic, "admin-bootstrap.json": &s.bootAdmin, "admin-pages.json": &s.adminPages} {
		b, err := read(name)
		if err != nil {
			return nil, err
		}
		if err := json.Unmarshal(b, dst); err != nil {
			return nil, err
		}
	}
	ob, err := fs.ReadFile(web.Dist, "dist/_nlx/next/orbit.html")
	if err != nil {
		return nil, fmt.Errorf("Orbit 大屏页面没有打包：%w", err)
	}
	s.tplOrbit = string(ob)
	s.wpCache = map[string]*wpEntry{}
	b, err := read("nq-personalization.json")
	if err != nil {
		return nil, err
	}
	s.nqPers = json.RawMessage(b)
	if s.persDefaultsRaw, err = read("personalization-defaults.json"); err != nil {
		return nil, err
	}
	if !json.Valid(s.nqPers) {
		s.nqPers = json.RawMessage(`{}`)
	}
	sub, err := fs.Sub(web.Dist, "dist")
	if err != nil {
		return nil, err
	}
	s.assets = sub
	s.pushMs.Store(2000)
	s.applyPerf()
	s.applyDebug()
	s.loadSecurity()
	s.fixDualHosts()
	s.applyRetention() // 必须在各后台任务启动前：它们一启动就会按保留天数清理
	return s, nil
}

func (s *Server) Handler() http.Handler {
	m := http.NewServeMux()

	// 静态资源
	static := noList(http.FileServerFS(s.assets))
	m.Handle("GET /_nlx/assets/", cacheForever(static))
	m.Handle("GET /_nlx/next/", cacheForever(static))
	m.Handle("GET /_nlx/sdk/", cacheForever(static))
	m.Handle("GET /bgsvg/", cacheDay(static))
	m.Handle("GET /img/", cacheDay(static))
	m.Handle("GET /globe/", cacheDay(static))
	m.HandleFunc("GET /manifest.json", s.webManifest)
	m.HandleFunc("GET /theme/orbit", s.pageOrbit)
	m.HandleFunc("GET /network-quality", func(w http.ResponseWriter, r *http.Request) {
		if !s.themeTakeover(w, r, "network-quality") {
			s.pagePublic(w, r)
		}
	})
	m.HandleFunc("GET /stats/{sid}", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/stats/"+url.PathEscape(r.PathValue("sid"))+"/"+qs(r), http.StatusFound) // 转义：编号里的 ../ 和反斜杠不能拼出外站地址
	})
	m.HandleFunc("GET /stats/{sid}/{$}", func(w http.ResponseWriter, r *http.Request) {
		_, err := s.visibleNode(r, r.PathValue("sid"))
		if err == nil && s.themeTakeover(w, r, "node") {
			return
		}
		if err != nil && !errors.Is(err, store.ErrNotFound) {
			dbDown(w, r)
			return
		}
		if err != nil {
			// 节点不存在或不公开：访客去登录页，已登录给 404 页
			if s.currentSession(r) == nil {
				http.Redirect(w, r, "/login", http.StatusFound)
				return
			}
			s.notFound(w, r)
			return
		}
		s.pagePublic(w, r)
	})
	m.HandleFunc("GET /service-status", func(w http.ResponseWriter, r *http.Request) {
		if s.themeTakeover(w, r, "service-status") {
			return
		}
		s.pagePublic(w, r)
	})
	m.HandleFunc("GET /service-status/services/{key}", func(w http.ResponseWriter, r *http.Request) {
		if s.themeTakeover(w, r, "service-status") {
			return
		}
		s.pagePublic(w, r)
	})
	m.HandleFunc("GET /favicon.ico", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-cache")
		http.Redirect(w, r, tabIcon, http.StatusFound) // 临时跳转：图标以后再换名，浏览器也能跟上
	})

	// 前台页面
	m.HandleFunc("GET /{$}", s.pageHome)
	m.HandleFunc("GET /login", s.pageLogin)
	m.HandleFunc("GET /admin", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/admin/dashboard", http.StatusFound)
	})
	m.HandleFunc("GET /admin/{$}", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/admin/dashboard", http.StatusFound)
	})
	m.HandleFunc("GET /admin/{page}", s.pageAdmin)
	m.HandleFunc("GET /admin/{page}/{rest...}", s.pageAdmin)

	// 登录
	m.HandleFunc("POST /login", s.requireEntry(s.handleLogin))
	m.HandleFunc("POST /login/first-code", s.requireEntry(s.handleFirstCode))
	m.HandleFunc("POST /verify-2fa", s.requireEntry(s.handleVerify2FA))
	s.verify2FAChannelRoutes(m)
	s.loginEntryRoutes(m)
	s.groupMerchantRoutes(m)
	s.tagRoutes(m)
	s.serverActionRoutes(m)
	s.billingRoutes(m)
	s.trafficRoutes(m)
	s.notifyRoutes(m)
	s.billingReportRoutes(m)
	adm := func(p string, h http.HandlerFunc) { m.Handle(p, s.requireAdmin(h)) }
	s.auditRoutes(adm)
	s.logRoutes(adm)
	s.reauthRoutes(adm)
	s.backupRoutes(adm)
	s.restoreRoutes(adm, m)
	s.storageRoutes(adm)
	s.schedRoutes(adm)
	s.settingsCenterRoutes(adm)
	s.streamingRoutes(adm, m)
	s.mtrRoutes(adm, m)
	s.sshCredRoutes(adm)
	s.websshRoutes(adm)
	s.sftpRoutes(adm)
	s.scriptRoutes(adm)
	s.domainSplitRoutes(adm)
	s.passkeyRoutes(m, adm)
	s.oauthRoutes(m, adm)
	s.autodiscoveryRoutes(adm)
	s.sshInstallRoutes(adm)
	s.strategyRoutes(adm)
	s.execRoutes(adm)
	s.upgradeRoutes(adm)
	s.mtrPolicyRoutes(adm)
	s.diagRoutes(adm)
	s.accessRoutes(m, adm)
	s.mediaRoutes(m, adm)
	s.securityExtraRoutes(adm)
	s.captchaRoutes(m, adm)
	s.githubRoutes(m, adm)
	s.mcpRoutes(m, adm)
	s.analyticsRoutes(adm)
	s.pluginThemeRoutes(m, adm)
	adm("GET /api/admin/v1/servers/{sid}/manual-diagnosis/tasks/{task}", s.apiDiagTask)
	m.HandleFunc("GET /status", whole(s.handleStatus))
	m.HandleFunc("GET /me", whole(s.handleStatus)) // 后台页从浏览器缓存恢复时，用它确认还在登录
	// 前端收到 401 后用它确认登录是否还有效：有效 200，失效 401（随后跳去登录页）
	m.HandleFunc("POST /api/auth/refresh", func(w http.ResponseWriter, r *http.Request) {
		sess, err := s.session(r)
		if err != nil {
			dbDown(w, r)
			return
		}
		if sess == nil {
			fail(w, 401, "AUTH_EXPIRED", "登录已过期，请重新登录")
			return
		}
		ok(w, map[string]any{"refreshed": true})
	})
	m.HandleFunc("POST /logout", s.handleLogout)
	m.HandleFunc("GET /logout", s.handleLogout)
	m.Handle("POST /admin/change-password", s.requireAdmin(http.HandlerFunc(s.handleChangePassword)))

	// 公开接口
	m.HandleFunc("GET /api/public/bootstrap", whole(s.apiPublicBootstrap))
	m.HandleFunc("GET /api/allnode_status", s.apiAllNodeStatus)
	m.HandleFunc("GET /api/groups", s.apiGroups)
	m.HandleFunc("GET /api/servers/billing", s.apiServersBilling)
	m.HandleFunc("GET /api/version", s.apiVersion)
	m.HandleFunc("/api/inbound/{token}", s.handleInbound) // 接收外部消息 / 心跳上报（凭专属地址）
	m.HandleFunc("GET /ws/stats", wsHost(s.wsStats))
	m.HandleFunc("GET /ws/stats/{sid}", wsHost(s.wsStatsNode))

	// 后台接口
	s.adminRoutes(m)

	// 探针
	m.HandleFunc("POST /api/agent/register", s.agentRegister)
	m.HandleFunc("GET /api/agent/ws", s.agentWS)
	m.HandleFunc("GET /nodelux/install.sh", s.installScript) // 旧地址，保留
	m.HandleFunc("GET /nodelux/install-nodelux-agent.sh", s.installScript)
	m.HandleFunc("GET /nodelux/install-nodelux-agent.ps1", s.installScriptPS)
	// 特殊网络（经反代安装）：后台生成的命令从这里取脚本
	m.HandleFunc("GET /api/agent/download/script/install-nodelux-agent.sh", s.installScript)
	m.HandleFunc("GET /api/agent/download/script/install-nodelux-agent.ps1", s.installScriptPS)
	m.HandleFunc("GET /nodelux/agent/{file}", s.agentDownload)
	m.HandleFunc("GET /nodelux/agent-latest", s.agentLatest)

	// 其余 /api/ 统一返回 JSON 格式的 404
	m.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		if s.currentSession(r) != nil { // 只记录已登录时的请求：后台页面用错了接口，日志里能看到
			slog.Warn("后台请求了未实现的接口", "method", r.Method, "path", cutUTF8(r.URL.Path, 200))
		}
		fail(w, 404, "NOT_FOUND", "接口不存在")
	})

	s.demoRoutes(m)
	s.preferenceRoutes(m)
	s.apiMux = m
	return s.securityHeaders(s.demoGate(s.splitGate(s.accessGate(s.pageNotFound(m)))))
}

// noList 不列出静态目录的文件清单。
func noList(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/") {
			http.NotFound(w, r)
			return
		}
		h.ServeHTTP(w, r)
	})
}

func cacheForever(h http.Handler) http.Handler {
	return cacheOK(h, "public, max-age=31536000, immutable")
}

func cacheDay(h http.Handler) http.Handler {
	return cacheOK(h, "public, max-age=86400")
}

// cacheOK 只给成功的响应加缓存头；找不到的文件回 no-store，免得浏览器和 CDN 把 404 记住。
func cacheOK(h http.Handler, cc string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h.ServeHTTP(&cacheWriter{ResponseWriter: w, cc: cc}, r)
	})
}

type cacheWriter struct {
	http.ResponseWriter
	cc   string
	done bool
}

func (c *cacheWriter) WriteHeader(code int) {
	if !c.done {
		c.done = true
		if code == http.StatusOK || code == http.StatusNotModified || code == http.StatusPartialContent {
			c.Header().Set("Cache-Control", c.cc)
		} else {
			c.Header().Set("Cache-Control", "no-store")
		}
	}
	c.ResponseWriter.WriteHeader(code)
}

func (c *cacheWriter) Write(b []byte) (int, error) {
	if !c.done {
		c.WriteHeader(http.StatusOK)
	}
	return c.ResponseWriter.Write(b)
}

func (c *cacheWriter) Unwrap() http.ResponseWriter { return c.ResponseWriter }

func (s *Server) securityHeaders(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.refreshHTTPSec()
		hd := w.Header()
		hd.Set("X-Content-Type-Options", "nosniff")
		hd.Set("Referrer-Policy", "no-referrer")
		hd.Set("X-Frame-Options", "SAMEORIGIN")
		hd.Set("Content-Security-Policy", cspHeader())
		if applyHTTPSec(w, r) {
			return
		}
		h.ServeHTTP(w, r)
	})
}

// requireAdmin 后台接口：要登录；写操作还要校验 CSRF。
func (s *Server) requireAdmin(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store") // 管理员的数据（导出的文件也算）不让浏览器和 CDN 留一份；要缓存的接口自己再改
		sess, err := s.session(r)
		if err != nil {
			fail(w, 503, "AUTH_UNAVAILABLE", dbDownText)
			return
		}
		if sess == nil {
			fail(w, 401, "AUTH_REQUIRED", "未授权")
			return
		}
		if (r.Method == http.MethodGet || r.Method == http.MethodHead) && r.Header.Get("Upgrade") == "" {
			w = &readGuard{ResponseWriter: w, lack: unread()}
		}
		if mcpCallerOf(r) != nil { // 远程 MCP 工具在面板内部发起的调用：凭据已在 /mcp 校验过
			defer s.resp.clear()
			h.ServeHTTP(w, r)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			if !sameOrigin(r) || subtle.ConstantTimeCompare([]byte(r.Header.Get("X-CSRF-Token")), []byte(sess.CSRF)) != 1 {
				writeJSON(w, 403, map[string]any{"success": false, "errorCode": "CSRF_TOKEN_INVALID",
					"message": "CSRF token validation failed", "csrfToken": sess.CSRF})
				return
			}
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			defer s.resp.clear()
			if !sess.Demo {
				s.sawAdmin(r)
			}
		}
		h.ServeHTTP(w, r)
	})
}

// readGuard 后台的查看类接口：数据都是先读齐再回的，开始回的时候发现有没读出来的，就改成说没读到。
// 不然设置页会显示成默认值，再点保存就把原来的盖掉了；列表会显示成一条都没有。
type readGuard struct {
	http.ResponseWriter
	lack        func() bool
	begun, lost bool // 开始回了；已经改成了没读到，后面的内容不要
}

func (g *readGuard) WriteHeader(code int) {
	if g.lost {
		return
	}
	if h := g.Header(); !g.begun && code < 300 && strings.HasPrefix(h.Get("Content-Type"), "application/json") && g.lack() {
		g.lost = true
		h.Del("Content-Disposition")
		h.Del("Content-Length")
		fail(g.ResponseWriter, 503, "DB_READ_FAILED", dbDownText)
		return
	}
	g.begun = true
	g.ResponseWriter.WriteHeader(code)
}

func (g *readGuard) Write(b []byte) (int, error) {
	if !g.begun && !g.lost {
		g.WriteHeader(http.StatusOK)
	}
	if g.lost {
		return len(b), nil
	}
	return g.ResponseWriter.Write(b)
}

func (g *readGuard) Unwrap() http.ResponseWriter { return g.ResponseWriter }

// whole 不用登录也能打开的查看类接口，同上：少了数据就说没读到，不能显示成流量 0、没有数据、没登录。
func whole(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) { h(&readGuard{ResponseWriter: w, lack: unread()}, r) }
}

// ---------- 设置 ----------

type SiteSettings struct {
	Name string `json:"name"`
}

// screenTheme 已启用的值守大屏主题：个性化「大屏主题」里打开 Orbit 才算（themeSettings.themes.orbit.enabled），
// 返回 "orbit"；没开返回 ""。
func (s *Server) screenTheme() string {
	ts, _ := s.personalization()["themeSettings"].(map[string]any)
	th, _ := ts["themes"].(map[string]any)
	ob, _ := th["orbit"].(map[string]any)
	if on, _ := ob["enabled"].(bool); on {
		return "orbit"
	}
	return ""
}

func (s *Server) site() SiteSettings {
	v := SiteSettings{Name: "Nodelux"}
	_, _ = s.store.GetSetting("site", &v)
	if strings.TrimSpace(v.Name) == "" {
		v.Name = "Nodelux"
	}
	return v
}
