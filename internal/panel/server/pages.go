package server

import (
	"encoding/json"
	"html"
	"net/http"
	"net/http/httptest"
	"net/url"
	"regexp"
	"strings"
	"time"
)

func clone(m map[string]any) map[string]any {
	b, _ := json.Marshal(m)
	var out map[string]any
	_ = json.Unmarshal(b, &out)
	return out
}

func sub(m map[string]any, k string) map[string]any {
	v, _ := m[k].(map[string]any)
	if v == nil {
		v = map[string]any{}
		m[k] = v
	}
	return v
}

// jsonScript 用 Go 默认的 HTML 安全转义（< > & 变成 < 等），可以直接放进 <script>。
func jsonScript(id string, v any) string {
	b, _ := json.Marshal(v)
	return `<script type="application/json" id="` + id + `">` + string(b) + `</script>`
}

func (s *Server) render(w http.ResponseWriter, tpl, title string, boot any, pageData string) {
	s.renderStatus(w, http.StatusOK, tpl, title, boot, pageData)
}

var iconRe = regexp.MustCompile(`(?s)<!--ds:icon-->.*?<!--/ds:icon-->`)

// withIcon 换过 Logo 时，浏览器标签页和苹果手机的桌面图标跟着换。
func withIcon(tpl, logo string) string {
	if logo == "" || logo == tabIcon {
		return tpl
	}
	logo = html.EscapeString(logo)
	return iconRe.ReplaceAllLiteralString(tpl, `<link rel="icon" href="`+logo+`" /><link rel="apple-touch-icon" href="`+logo+`" />`)
}

// renderStatus 同 render，可指定状态码（404 页用）。
func (s *Server) renderStatus(w http.ResponseWriter, status int, tpl, title string, boot any, pageData string) {
	b, _ := json.Marshal(boot)
	tpl = withIcon(tpl, fmtStr(mm(mm(boot)["site"])["iconUrl"]))
	// 一次换完：站点名、节点名里正好带着这几个占位符时，不会被接着替换
	out := strings.NewReplacer("{{TITLE}}", html.EscapeString(title), "{{BOOTSTRAP}}", string(b), "{{PAGEDATA}}", pageData).Replace(tpl)
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_, _ = w.Write([]byte(out))
}

// sharedOnly 节点详情没对访客开放、或要口令才能进站时，访客凭分享链接能看的那台节点（没有就是空）；主题据此放行它的详情页。
func (s *Server) sharedOnly(r *http.Request) string {
	sid := firstNonEmpty(detailSID(r.URL.Path), r.URL.Query().Get("sid"))
	if s.guestVisible("nodeDetail") && s.accessOpen(r, s.accessConf()) || !s.sharedNode(r, sid) {
		return ""
	}
	return sid
}

// deniedPages 设为「仅管理员」、访客打不开的前台页面。
func (s *Server) deniedPages(admin bool) []string {
	out := []string{}
	for _, p := range []string{"network-quality", "service-status"} {
		if !admin && s.adminOnly("/"+p) {
			out = append(out, p)
		}
	}
	return out
}

// publicBootstrap 前台启动配置（#ds-bootstrap）。
func (s *Server) publicBootstrap(r *http.Request) map[string]any {
	b := clone(s.bootPublic)
	site := s.site()
	st := sub(b, "site")
	st["name"] = site.Name
	st["version"] = AppVersion
	// 开启大屏主题时，点左上角 Logo 打开大屏（前端据此显示"打开大屏"）
	sess := s.currentSession(r)
	if scr := s.screenTheme(); scr != "" && (sess != nil || !s.adminOnly("/theme/"+scr)) {
		sub(st, "navigation")["logoHref"] = "/theme/" + scr
	}
	s.applyBootHome(sub(b, "home"), st, sess != nil)
	s.applyBootStat(b, st, sess != nil)
	s.applyBootNav(st, sess != nil)
	cv, bq := s.curveConfig(), sub(b, "networkQuality")
	bq["maxCurves"], bq["tooltipLimit"], bq["curvePriority"], bq["defaultNodeScope"] = cv.MaxCurves, cv.TooltipLimit, cv.CurvePriority, cv.DefaultNodeScope
	sub(b, "serviceStatus")["siteName"] = site.Name
	sub(b, "serviceStatus")["standalone"] = s.statusPageSettings().Mode == "standalone"
	s.applyBootTheme(sub(b, "theme"))
	if css, on := s.customCSS(); css != "" && (on || sess != nil) { // 关着的也告诉管理员，外观菜单里才能再打开
		t := sub(b, "theme")
		t["customCss"], t["customCssOff"] = css, !on
	}
	viewer := map[string]any{"admin": sess != nil, "access": map[string]any{"kind": "public", "sid": nil},
		"csrfToken": "", "canLogin": !s.adminHidden(r)}
	if sess != nil {
		viewer["csrfToken"] = sess.CSRF
	} else if sid := s.sharedOnly(r); sid != "" {
		viewer["access"] = map[string]any{"kind": "share", "sid": sid}
	}
	b["viewer"] = viewer
	sub(b, "app")["deniedPages"] = s.deniedPages(sess != nil)
	b["preferences"] = s.bootstrapPrefs(sess != nil && !sess.Demo)
	if sess == nil && s.adminOnly("/network-quality") { // 访客拿不到三网明细，首页固定显示综合
		sub(mm(b["preferences"]), "site")["home.network"] = "aggregate"
	}
	pl := sub(b, "plugins")
	for k, v := range s.pluginFlags() {
		pl[k] = v
	}
	return b
}

// loginBootstrap 登录页不带自定义 CSS：样式写坏了也得能登录。
func (s *Server) loginBootstrap(r *http.Request) map[string]any {
	b := s.publicBootstrap(r)
	sub(b, "theme")["customCss"] = nil
	return b
}

// pageHome 首页：节点卡片由页面脚本根据内嵌快照生成。
func (s *Server) pageHome(w http.ResponseWriter, r *http.Request) {
	if s.themeTakeover(w, r, "home") { // 托管展示页、?nlx_theme=off 固定用官方页面
		return
	}
	s.pagePublic(w, r) // 前台页面
}

func (s *Server) pagePublic(w http.ResponseWriter, r *http.Request) {
	// 首屏数据直接放进页面（#ds-snapshot / #ds-page-data），页面不用再等接口
	pd := ""
	path := strings.TrimSuffix(r.URL.Path, "/")
	switch {
	case path == "":
		if f := s.buildFrame(s.currentSession(r) != nil, false); f != nil {
			pd = jsonScript("ds-snapshot", f)
		}
	case path == "/network-quality":
		rng := r.URL.Query().Get("range")
		if _, okR := specFor(rng, time.Now().Unix()); !okR {
			rng = "24h"
		}
		board := s.captureData(s.cached(s.apiNQOverview), r, "/api/network-quality/nodes-overview?view=board&timeRange="+rng)
		pd = jsonScript("ds-page-data", map[string]any{"path": r.URL.Path + qs(r), "page": "network-quality",
			"data": map[string]any{"range": rng, "board": board, "rangeDenied": false}})
	case path == "/access/passphrase":
		pd = jsonScript("ds-page-data", map[string]any{"path": r.URL.Path + qs(r), "data": map[string]any{"returnTo": safeReturn(r.URL.Query().Get("return"))}})
	case path == "/service-status":
		pd = jsonScript("ds-page-data", map[string]any{"path": r.URL.Path + qs(r), "page": "service-status",
			"data": s.captureData(s.cached(s.apiServiceStatus), r, "/api/service-status")})
	case strings.HasPrefix(path, "/stats/"):
		sid := strings.TrimPrefix(path, "/stats/")
		lack := unread()
		if v, okV := s.statVisible(r, sid); okV {
			node := s.statNode(v, s.currentSession(r) != nil)
			if !lack() { // 没读全的不放进页面，页面会自己再请求
				pd = jsonScript("ds-page-data", map[string]any{"path": r.URL.Path + qs(r), "data": map[string]any{"sid": sid, "node": node,
					"realtime": map[string]any{"pushIntervalMs": s.pushMs.Load(), "realtimeRangeKey": "10min", "realtimeWindowMs": 600000, "arrivalDriven": true}}})
			}
		}
	}
	s.render(w, s.publicTpl(w, r), s.site().Name, s.publicBootstrap(r), pd)
}

// captureData 调用一个接口处理函数，取它返回的 data（用于把首屏数据放进页面）。失败时返回 nil，页面会自己再请求。
func (s *Server) captureData(h http.HandlerFunc, r *http.Request, target string) any {
	req := httptest.NewRequest(http.MethodGet, target, nil).WithContext(r.Context())
	req.Header = r.Header.Clone()
	req.RemoteAddr = r.RemoteAddr
	rec := httptest.NewRecorder()
	h(rec, req)
	if rec.Code != http.StatusOK {
		return nil
	}
	var out struct {
		Success bool `json:"success"`
		Data    any  `json:"data"`
	}
	if json.Unmarshal(rec.Body.Bytes(), &out) != nil || !out.Success {
		return nil
	}
	return out.Data
}

func (s *Server) pageLogin(w http.ResponseWriter, r *http.Request) {
	if s.currentSession(r) != nil {
		http.Redirect(w, r, "/admin/dashboard", http.StatusFound)
		return
	}
	if e := GetLoginEntry(s.store); e.Enabled && e.Path != "" {
		// 开了动态入口：/login 只显示「访问受限」，可一键把入口发到通知渠道
		lv := s.loginView()
		lv["mode"] = "hint"
		lv["message"] = "使用正确的管理员登录入口访问系统。忘记入口时，点击下方按钮获取。"
		if r.URL.Query().Get("redirect") != "" { // 从授权页、安全输入这类链接跳过来的，登录后不会自动跳回去
			lv["message"] = "使用正确的管理员登录入口访问系统，登录后请重新打开刚才的链接。忘记入口时，点击下方按钮获取。"
		}
		lv["showSendButton"] = true
		lv["showGitHubButton"] = false
		lv["firstLoginCommand"], lv["firstLoginGuide"], lv["forgotPassword"], lv["degradedMessage"] = nil, nil, nil, nil
		pd := jsonScript("ds-page-data", map[string]any{"path": r.URL.Path + qs(r), "page": "login", "data": lv})
		s.render(w, s.publicTpl(w, r), s.site().Name, s.loginBootstrap(r), pd)
		return
	}
	s.serveLoginPage(w, r)
}

// serveLoginPage 真正的登录表单（/login 或动态入口路径）。
func (s *Server) serveLoginPage(w http.ResponseWriter, r *http.Request) {
	if s.currentSession(r) != nil {
		http.Redirect(w, r, "/admin/dashboard", http.StatusFound)
		return
	}
	lv := s.loginView()
	lv["degradedMessage"] = nil
	pd := jsonScript("ds-page-data", map[string]any{"path": r.URL.Path + qs(r), "page": "login", "data": lv})
	s.render(w, s.publicTpl(w, r), s.site().Name, s.loginBootstrap(r), pd)
}

func qs(r *http.Request) string {
	if r.URL.RawQuery == "" {
		return ""
	}
	return "?" + r.URL.RawQuery
}

// pageAdmin 后台页面：未登录跳登录页；已登录注入后台启动配置和页面首屏数据。
func (s *Server) pageAdmin(w http.ResponseWriter, r *http.Request) {
	sess, err := s.session(r)
	if err != nil {
		dbDown(w, r)
		return
	}
	if sess == nil {
		http.Redirect(w, r, "/login?redirect="+url.QueryEscape(r.URL.Path+qs(r)), http.StatusFound)
		return
	}
	lack := unread()
	name := r.PathValue("page")
	meta, okPage := s.adminPages[name]
	if !okPage {
		meta = adminPage{Title: "页面不存在", Page: name}
	}
	b := clone(s.bootAdmin)
	th := sub(b, "theme")
	s.applyBootTheme(th) // 后台也按个性化的明暗、壁纸、毛玻璃、配色显示
	css, cssOn := s.customCSS()
	th["publicCustomCssAvailable"], th["publicCustomCssEnabled"] = css != "", css != "" && cssOn
	site := s.site()
	st := sub(b, "site")
	st["name"] = site.Name
	st["version"] = AppVersion
	logo := fmtStr(mm(s.personalization()["branding"])["logo"])
	st["logoUrl"], st["iconUrl"] = logo, logo
	b["viewer"] = map[string]any{"admin": true, "csrfToken": sess.CSRF, "demoMode": sess.Demo}
	pl := sub(b, "plugins")
	for k, v := range s.pluginFlags() {
		pl[k] = v
	}
	adm := sub(b, "admin")
	adm["menu"] = s.adminMenu()
	adm["currentMenuId"] = meta.CurrentMenuID
	if len(meta.CurrentMenuContext) > 0 {
		adm["currentMenuContext"] = meta.CurrentMenuContext
	} else {
		adm["currentMenuContext"] = nil
	}
	adm["websshEnabled"] = !s.misc().WebSSHOff

	page := meta.Page
	if page == "" {
		page = name
	}
	var data any
	switch name {
	case "dashboard":
		data = s.dashboardPageData(r)
	case "servers":
		data = s.serversPageData(r)
	case "plugins":
		if rest := r.PathValue("rest"); rest != "" {
			if data = s.pluginPageData(rest); data != nil {
				page = "plugin-page" // 插件自己的页面。写成 plugins 的话，刷新或直接打开网址时会当成插件列表来显示，报错打不开
			}
		}
	case "change-password":
		a, _ := s.adminAuth()
		force := a != nil && (a.ForceChange || a.PasswordHash == "")
		data = map[string]any{"forceChange": force, "skipCurrentPassword": force, "passkeyAvailable": s.hasPasskeys(), "preferPasskey": s.hasPasskeys(),
			"mcpCredentials": len(s.mcpTokens()) + len(s.oauthLoad().Grants)}
	}
	if lack() { // 没读到节点、设置，不能显示成 0 台、默认值
		dbDown(w, r)
		return
	}
	pd := jsonScript("ds-page-data", map[string]any{"path": r.URL.Path, "page": page, "data": data})
	s.render(w, s.adminTpl(w, r), meta.Title+" - "+site.Name, b, pd)
}

// pageOrbit Orbit 值守大屏：三维地球 + 核心指标 + 异常清单。
func (s *Server) pageOrbit(w http.ResponseWriter, r *http.Request) {
	admin := s.currentSession(r) != nil
	if s.screenTheme() != "orbit" && !admin { // 没启用时只有管理员能打开（后台「预览」）
		s.notFound(w, r)
		return
	}
	site := s.site()
	frame := s.buildFrame(admin, false)
	if frame == nil {
		dbDown(w, r)
		return
	}
	stats, _ := json.Marshal(frame["data"])
	settings, _ := json.Marshal(s.orbitSettings(r))
	rep := strings.NewReplacer(
		"{{INITIAL_STATS}}", strings.ReplaceAll(string(stats), "</", `<\/`),
		"{{THEME_SETTINGS}}", string(settings),
		"{{TITLE}}", html.EscapeString(site.Name+" - Orbit"),
		"{{SITE_NAME}}", html.EscapeString(site.Name),
	)
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	_, _ = rep.WriteString(w, s.withShareTags(withIcon(s.tplOrbit, fmtStr(mm(s.personalization()["branding"])["logo"])), r))
}

var orbitColorRe = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

// orbitSettings Orbit 大屏设置：后台个性化「大屏主题 · 设置」里的球体材质、强调色，以及站点的导航、网速单位、Logo
func (s *Server) orbitSettings(r *http.Request) map[string]any {
	material, accent := "night", "#ff2a3d"
	ts, _ := s.personalization()["themeSettings"].(map[string]any)
	th, _ := ts["themes"].(map[string]any)
	ob, _ := th["orbit"].(map[string]any)
	st, _ := ob["settings"].(map[string]any)
	if g, _ := st["globe"].(map[string]any); g != nil {
		if m, _ := g["material"].(string); m == "matte" || m == "glass" || m == "night" || m == "obsidian" {
			material = m
		}
	}
	if a, _ := st["appearance"].(map[string]any); a != nil {
		if c, _ := a["accentColor"].(string); orbitColorRe.MatchString(c) {
			accent = c
		}
	}
	b := s.publicBootstrap(r)
	site, viewer := sub(b, "site"), sub(b, "viewer")
	return map[string]any{"globe": map[string]any{"material": material}, "appearance": map[string]any{"accentColor": accent},
		"site": map[string]any{"nav": sub(site, "navigation")["items"], "logoUrl": site["logoUrl"], "speedUnit": sub(b, "home")["speedUnit"],
			"admin": viewer["admin"], "canLogin": viewer["canLogin"], "nodeDetail": viewer["admin"] == true || s.guestVisible("nodeDetail")}}
}

// publicTpl 前台入口页（React 前端）。
func (s *Server) publicTpl(_ http.ResponseWriter, r *http.Request) string {
	return s.withShareTags(s.tplNext, r)
}

// adminTpl 后台入口页（React 前端）。
func (s *Server) adminTpl(_ http.ResponseWriter, _ *http.Request) string {
	return s.tplAdmin
}
