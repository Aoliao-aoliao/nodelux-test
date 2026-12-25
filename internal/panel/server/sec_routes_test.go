package server

// 权限矩阵：从路由表里取出全部接口，逐个用各种身份请求一遍。
//   - 没在 secOpen 里登记的接口，一律按「必须管理员登录」检查。新加的接口如果确实要对外，得在 secOpen 里写明原因，否则测试失败。
//   - 每个被拒绝的请求都要确认没有改动数据库和数据目录。
//   - 管理员的查看类请求（GET）不能改数据；个别确实要写的在 secGetWrites 里写明原因。

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"nodelux/internal/panel/store"
)

// secRule 一个不用管理员登录的接口。
type secRule struct {
	why  string
	gate bool   // 口令 / 私有模式下要先过口令（或有对应的分享链接）才能用
	anon []int  // 公开模式、没登录时应该返回的状态码
	url  string // 测试用的地址；不写就按路由自动填
	body string

	refuse bool           // 返回 200 时，内容里必须写明没成功
	writes string         // 允许写的表
	shows  *regexp.Regexp // 允许出现的内容
}

const secPage, secAsset, secLogin, secSelf, secData = "页面外壳，数据由接口另外取", "静态文件", "登录流程", "接口自己核对凭据", "访客数据"

var secOpen = map[string]secRule{
	// 静态文件
	"GET /_nlx/assets/":                    {why: secAsset, anon: []int{404}},
	"GET /_nlx/next/":                      {why: secAsset, anon: []int{404}},
	"GET /_nlx/sdk/":                       {why: secAsset, anon: []int{404}},
	"GET /bgsvg/":                          {why: secAsset, anon: []int{404}},
	"GET /img/":                            {why: secAsset, anon: []int{404}},
	"GET /globe/":                          {why: secAsset, anon: []int{404}},
	"GET /vendor/cap/":                     {why: secAsset, anon: []int{404}},
	"GET /favicon.ico":                     {why: secAsset, anon: []int{302}},
	"GET /manifest.json":                   {why: secAsset, anon: []int{200}},
	"GET /media/{name}":                    {why: "站长上传的公开素材", anon: []int{404}},
	"GET /theme-assets/{id}/{file...}":     {why: "主题自带的文件", anon: []int{404}},
	"GET /_t/{id}/{digest}/{file...}":      {why: "主题自带的文件", anon: []int{404}},
	"GET /_theme-sdk/v1.js":                {why: secAsset, anon: []int{200}},
	"GET /_theme-sdk/v1.d.ts":              {why: secAsset, anon: []int{200}},
	"GET /_plugin/{id}/{digest}/{rest...}": {why: "插件页面的文件，不放数据", anon: []int{404}},
	"GET /plugin-ui-sdk/v1/{file}":         {why: secAsset, anon: []int{200}, url: "/plugin-ui-sdk/v1/kit.css"},

	// 页面
	"GET /{$}":                           {why: secPage, gate: true, anon: []int{200}},
	"GET /{p}":                           {why: "随机登录入口；别的地址 404", gate: true, anon: []int{404}},
	"GET /stats/{sid}":                   {why: secPage, gate: true, anon: []int{302}},
	"GET /stats/{sid}/{$}":               {why: secPage, gate: true, anon: []int{200}},
	"GET /network-quality":               {why: secPage, gate: true, anon: []int{200}},
	"GET /service-status":                {why: secPage, gate: true, anon: []int{200}},
	"GET /service-status/services/{key}": {why: secPage, gate: true, anon: []int{200}},
	"GET /theme/orbit":                   {why: "没选 Orbit 大屏时访客打不开", gate: true, anon: []int{404}},
	"GET /access/passphrase":             {why: "输入站点口令的页面", anon: []int{200}},
	"GET /access/token":                  {why: "临时访问链接，凭令牌", anon: []int{403}},
	"GET /login":                         {why: secLogin, anon: []int{200}},
	"GET /admin":                         {why: "跳到后台首页", anon: []int{302}},
	"GET /admin/{$}":                     {why: "跳到后台首页", anon: []int{302}},
	"GET /admin/{page}":                  {why: "后台页面：没登录跳到登录页", anon: []int{302}},
	"GET /admin/{page}/{rest...}":        {why: "后台页面：没登录跳到登录页", anon: []int{302}, url: "/admin/servers/zz"},
	"GET /go/{sid}":                      {why: "「购买同款」跳转", gate: true, anon: []int{302, 404}},

	// 登录流程
	"POST /login":                 {why: secLogin, anon: []int{200}, body: `{"password":"wrong"}`, refuse: true, writes: "audit_logs"}, // 猜错密码要留记录
	"POST /login/first-code":      {why: secLogin, anon: []int{200}, body: `{"code":"wrong"}`, refuse: true},
	"POST /verify-2fa":            {why: secLogin, anon: []int{200}, body: `{"code":"000000"}`, refuse: true},
	"POST /verify-2fa/send":       {why: secLogin, anon: []int{200}, body: `{}`, refuse: true},
	"POST /verify-2fa/status":     {why: secLogin, anon: []int{200, 400, 401}, body: `{}`},
	"GET /status":                 {why: "只回答登录没有", anon: []int{200, 401}},
	"GET /me":                     {why: "只回答登录没有", anon: []int{200, 401}},
	"POST /api/auth/refresh":      {why: "只回答登录没有", anon: []int{401}},
	"POST /logout":                {why: "退出登录", anon: []int{200, 302}},
	"GET /logout":                 {why: "退出登录", anon: []int{302}},
	"POST /send-login-path":       {why: "把登录入口发到管理员自己的通知渠道，发没发都回同一句话", anon: []int{200}, body: `{}`},
	"GET /github/login":           {why: secLogin, anon: []int{200}, shows: regexp.MustCompile(`^zzleak-gh-client$`)}, // 授权地址里本来就要带 Client ID
	"GET /github/callback":        {why: secLogin, anon: []int{200}},                                                  // 只有一句「授权未完成」
	"GET /demo":                   {why: "演示站入口，没开演示时 404", gate: true, anon: []int{404}},
	"POST /api/captcha/cap/{act}": {why: "登录页的人机验证", anon: []int{200}, url: "/api/captcha/cap/challenge", body: `{}`},
	"POST /api/admin/v1/auth/passkey-login/options": {why: secLogin, anon: []int{200, 400, 403, 404, 409}, body: `{}`},
	"POST /api/admin/v1/auth/passkey-login/verify":  {why: secLogin, anon: []int{400, 401, 403, 404, 409}, body: `{}`},
	"POST /api/site-access/validate-passphrase":     {why: "输入站点口令", anon: []int{200, 401}, body: `{"passphrase":"wrong"}`},

	// 接口自己核对凭据（节点密钥、安装授权、MCP 令牌、专属地址）
	"POST /api/agent/register": {why: secSelf, anon: []int{403}, body: `{"registrationKey":"wrong"}`},
	"GET /api/agent/ws":        {why: secSelf, anon: []int{401}},
	"/api/inbound/{token}":     {why: secSelf, anon: []int{404}},
	"GET /mcp":                 {why: "只告诉客户端要用 POST", anon: []int{405}},
	"DELETE /mcp":              {why: "只告诉客户端要用 POST", anon: []int{405}},
	"POST /mcp":                {why: secSelf, anon: []int{401}, body: `{"jsonrpc":"2.0","id":1,"method":"tools/list"}`},
	"GET /mcp/{$}":             {why: "只告诉客户端要用 POST", anon: []int{405}},
	"DELETE /mcp/{$}":          {why: "只告诉客户端要用 POST", anon: []int{405}},
	"POST /mcp/{$}":            {why: secSelf, anon: []int{401}, body: `{"jsonrpc":"2.0","id":1,"method":"tools/list"}`},
	"GET /.well-known/oauth-protected-resource":         {why: "MCP 客户端找授权地址用", anon: []int{200}},
	"GET /.well-known/oauth-protected-resource/mcp":     {why: "MCP 客户端找授权地址用", anon: []int{200}},
	"GET /.well-known/oauth-protected-resource/mcp/{$}": {why: "MCP 客户端找授权地址用", anon: []int{200}},
	"GET /.well-known/oauth-authorization-server":       {why: "MCP 客户端找授权地址用", anon: []int{200}},
	"OPTIONS /oauth/register":                           {why: "跨域预检", anon: []int{204}},
	"OPTIONS /oauth/token":                              {why: "跨域预检", anon: []int{204}},
	"OPTIONS /oauth/revoke":                             {why: "跨域预检", anon: []int{204}},
	"POST /oauth/register":                              {why: "MCP 客户端登记自己，不给任何权限", anon: []int{400}, body: `{}`},
	"GET /oauth/authorize":                              {why: "授权页：要登录", anon: []int{400}},
	"POST /oauth/authorize":                             {why: "授权页：要登录", anon: []int{401}, body: `{}`},
	"POST /oauth/token":                                 {why: secSelf, anon: []int{400}, body: `{}`},
	"POST /oauth/revoke":                                {why: secSelf, anon: []int{200}, body: `{}`},
	"GET /secure-input/{id}":                            {why: "要登录", anon: []int{302}},
	"POST /secure-input/{id}":                           {why: "要登录", anon: []int{403}, body: `{}`},
	"GET /api/db/restore-status":                        {why: "恢复后会话会失效，凭这次恢复的随机编号查进度", anon: []int{200}},
	"GET /health":                                       {why: "健康检查", anon: []int{200}},

	// 安装脚本和安装包（公开的）
	"GET /nodelux/install.sh":                                  {why: "安装脚本", anon: []int{200}},
	"GET /nodelux/install-nodelux-agent.sh":                    {why: "安装脚本", anon: []int{200}},
	"GET /nodelux/install-nodelux-agent.ps1":                   {why: "安装脚本", anon: []int{200}},
	"GET /api/agent/download/script/install-nodelux-agent.sh":  {why: "安装脚本", anon: []int{200}},
	"GET /api/agent/download/script/install-nodelux-agent.ps1": {why: "安装脚本", anon: []int{200}},
	"GET /nodelux/agent/{file}":                                {why: "探针安装包", anon: []int{404}},
	"GET /nodelux/agent-latest":                                {why: "探针最新版本号", anon: []int{200, 404}},

	// 访客数据
	"GET /api/public/bootstrap":                  {why: "页面启动要用的站点设置", anon: []int{200}},
	"GET /api/version":                           {why: "版本号", anon: []int{200}},
	"/api/":                                      {why: "没有的接口统一 404", gate: true, anon: []int{404}, url: "/api/zz-none"},
	"GET /api/allnode_status":                    {why: secData, gate: true, anon: []int{200}},
	"GET /api/groups":                            {why: secData, gate: true, anon: []int{200}},
	"GET /api/servers/billing":                   {why: secData, gate: true, anon: []int{200}},
	"GET /api/exchange/cny":                      {why: "汇率", gate: true, anon: []int{200, 404, 424}}, // 424：汇率网站连不上
	"GET /api/exchange/cny/table":                {why: "汇率", gate: true, anon: []int{200, 424}},
	"GET /ws/stats":                              {why: secData, gate: true, anon: []int{426}},
	"GET /ws/stats/{sid}":                        {why: secData, gate: true, anon: []int{426}},
	"GET /stats/{sid}/latest":                    {why: secData, gate: true, anon: []int{200}},
	"GET /stats/{sid}/traffic":                   {why: secData, gate: true, anon: []int{200}},
	"GET /stats/{sid}/disk-history":              {why: secData, gate: true, anon: []int{200}},
	"GET /api/stats/{sid}/detail":                {why: secData, gate: true, anon: []int{200}},
	"GET /api/stats/{sid}/bandwidth/history":     {why: secData, gate: true, anon: []int{200}},
	"GET /api/stats/{sid}/chart-events":          {why: secData, gate: true, anon: []int{200}},
	"POST /api/stats/batch-traffic":              {why: secData, gate: true, anon: []int{200}, body: `{"serverIds":["` + secPub + `","` + secPriv + `","` + secOff + `"],"sids":["` + secPriv + `"]}`},
	"GET /api/monitor/targets":                   {why: secData, gate: true, anon: []int{200}},
	"GET /api/monitor/data":                      {why: secData, gate: true, anon: []int{200}, url: "/api/monitor/data?node_id=" + secPub},
	"GET /api/monitor/nodes":                     {why: secData, gate: true, anon: []int{200}},
	"POST /api/monitor/batch-network-summary":    {why: secData, gate: true, anon: []int{200}, body: `{"serverIds":["` + secPub + `","` + secPriv + `","` + secOff + `"],"isp":true,"ispTrend":true}`},
	"GET /api/network-quality/nodes-overview":    {why: secData, gate: true, anon: []int{200}},
	"GET /api/network-quality/target/{id}":       {why: secData, gate: true, anon: []int{200}, url: "/api/network-quality/target/{id}?sid={sid}"},
	"GET /api/service-status":                    {why: secData, gate: true, anon: []int{200}},
	"GET /api/service-status/services/{key}":     {why: secData, gate: true, anon: []int{200}},
	"GET /api/servers/{sid}/mtr/snapshots/board": {why: secData, gate: true, anon: []int{403}},
	"GET /api/servers/{sid}/ip-info":             {why: secData, gate: true, anon: []int{200, 424}},
	"GET /api/servers/{sid}/streaming-unlock":    {why: secData, gate: true, anon: []int{200}},
	"GET /api/wallpaper-proxy":                   {why: "站长设的壁纸", gate: true, anon: []int{400, 403, 404}},
}

// secGetWrites 管理员打开时允许写数据的 GET，以及原因。
var secGetWrites = map[string]string{
	"GET /logout":                           "退出登录：删掉自己的会话",
	"GET /api/admin/audit/export":           "导出要留审计记录",
	"GET /api/admin/v1/logs/support-bundle": "导出要留审计记录",
	"GET /api/admin/v1/ssh-scripts":         "第一次打开时放进自带的脚本",
}

// secSkipAdmin 不以管理员身份实际执行的接口，以及原因（权限照样检查）。
var secSkipAdmin = map[string]string{}

func TestSecRouteMatrix(t *testing.T) {
	e := newSecEnv(t, "public")
	all := secPatterns(t, e.s.apiMux.(*http.ServeMux))
	for p := range secOpen {
		if !slices.Contains(all, p) {
			t.Errorf("secOpen 里登记的 %s 已经不存在，删掉这一行", p)
		}
	}
	now := time.Now()
	guest := signGuest(e.s.accessConf().Secret, "p", now.Unix()+3600)
	temp := signGuest(e.s.accessConf().Secret, "t-"+e.ids["site"], now.Unix()+3600)
	gone := e.session("gone", time.Hour, false)
	mustDo(t, e.s.store.DeleteAllSessions())
	e.admin = e.session("zzsecret-admin-session", time.Hour, false)
	outsiders := []secWho{
		{"没登录", nil},
		{"口令访客", func(r *http.Request) { secCookie(r, guestCookie, guest) }},
		{"临时访问", func(r *http.Request) { secCookie(r, guestCookie, temp) }},
		{"分享链接", func(r *http.Request) { secCookie(r, shareCookieName(secPub), e.ids["shareToken"]) }},
		{"会话已撤销", func(r *http.Request) { secCookie(r, sessionCookie, gone.ID); r.Header.Set("X-CSRF-Token", gone.CSRF) }},
		{"会话已过期", func(r *http.Request) {
			secCookie(r, sessionCookie, "expired")
			r.Header.Set("X-CSRF-Token", "zzsecret-csrf-expired")
		}},
		{"库里的会话编号", func(r *http.Request) { // 备份里看到的是哈希，拿它当 Cookie 不能登录
			secCookie(r, sessionCookie, secHashed(e.s.store, e.admin))
		}},
		{"MCP 令牌", func(r *http.Request) { r.Header.Set("Authorization", "Bearer "+mcpTokenPrefix+"readonly") }},
		{"节点密钥", func(r *http.Request) { r.Header.Set("Authorization", "Bearer zzsecret-apikey-"+secPub) }},
	}
	forged := []secWho{
		{"没带 CSRF", func(r *http.Request) { r.Header.Del("X-CSRF-Token") }},
		{"CSRF 错", func(r *http.Request) { r.Header.Set("X-CSRF-Token", "wrong") }},
		{"别的网站发起", func(r *http.Request) { r.Header.Set("Origin", "https://evil.example") }},
		{"来源是 null", func(r *http.Request) { r.Header.Set("Origin", "null") }},
		{"只带别站 Referer", func(r *http.Request) { r.Header.Del("Origin"); r.Header.Set("Referer", "https://evil.example/x") }},
		{"域名前缀相同", func(r *http.Request) { r.Header.Set("Origin", "http://panel.example.evil.example") }},
	}
	nAdmin, nOpen, nReq := 0, 0, 0
	for _, p := range all {
		rule, open := secOpen[p]
		if open {
			nOpen++
			continue // 访客能用的接口在 TestSecGuest 里逐个检查
		}
		methods, path := secSplit(p)
		url := e.secURL(path)
		for _, m := range methods {
			nAdmin++
			var line []string
			check := func(who secWho, want int) {
				nReq++
				if who.name == "会话已过期" { // 过期的会话一被看到就会删掉，每次重新放一个
					e.exec(`DELETE FROM sessions WHERE csrf='zzsecret-csrf-expired'`)
					e.session("expired", -time.Hour, false)
				}
				before, files := e.dbChanges(), e.files()
				w := e.do(m, url, "{}", who.set)
				got := e.dbChanges() - before
				if who.name == "会话已过期" {
					got--
				}
				line = append(line, fmt.Sprintf("%s=%d", who.name, w.Code))
				if w.Code != want {
					t.Errorf("%s %s，%s：返回 %d，应该是 %d：%.200s", m, p, who.name, w.Code, want, w.Body)
				}
				if got > 0 {
					t.Errorf("%s %s，%s：请求被拒绝了，但数据库改动了 %d 行", m, p, who.name, got)
				}
				if d := secDiff(files, e.files()); len(d) > 0 {
					t.Errorf("%s %s，%s：请求被拒绝了，但数据目录里的文件变了：%v", m, p, who.name, d)
				}
				if x := secMarks(strings.ReplaceAll(w.Body.String(), e.admin.CSRF, ""), ""); len(x) > 0 {
					t.Errorf("%s %s，%s：拒绝的回复里带着内容 %v", m, p, who.name, x)
				}
			}
			for _, who := range outsiders {
				check(who, 401)
			}
			if m == "GET" {
				if w := e.do("HEAD", url, ""); w.Code != 401 {
					t.Errorf("HEAD %s 没登录返回 %d", p, w.Code)
				}
			} else {
				for _, f := range forged {
					check(secWho{f.name, func(r *http.Request) { e.asAdmin(r); f.set(r) }}, 403)
				}
			}
			t.Logf("%-6s %-70s %s", m, path, strings.Join(line, " "))
		}
		_ = rule
	}
	time.Sleep(200 * time.Millisecond)
	t.Logf("后台接口 %d 个，对外接口 %d 个，共发了 %d 个请求", nAdmin, nOpen, nReq)
}

// secHashed 会话在库里存的编号。
func secHashed(st *store.Store, v store.Session) string {
	var id string
	_ = st.DB.QueryRow(`SELECT id FROM sessions WHERE csrf=?`, v.CSRF).Scan(&id)
	return id
}

// 管理员逐个打开全部查看类接口：不能报 5xx，不能改数据。
func TestSecAdminGet(t *testing.T) {
	e := newSecEnv(t, "public")
	for _, p := range secPatterns(t, e.s.apiMux.(*http.ServeMux)) {
		methods, path := secSplit(p)
		if !slices.Contains(methods, "GET") {
			continue
		}
		if why := secSkipAdmin[p]; why != "" {
			t.Logf("跳过 %s：%s", p, why)
			continue
		}
		url := e.secURL(path)
		if r := secOpen[p]; r.url != "" {
			url = r.url
		}
		n, sums, files := e.dbChanges(), e.tableSums(), e.files()
		w := e.do("GET", url, "", e.asAdmin)
		time.Sleep(2 * time.Millisecond)
		var wrote []string
		if e.dbChanges() != n {
			if wrote = secDiff(sums, e.tableSums()); len(wrote) == 0 {
				wrote = []string{"（写了，但内容没变）"}
			}
		}
		for _, f := range secDiff(files, e.files()) {
			wrote = append(wrote, "文件 "+f)
		}
		note := ""
		if len(wrote) > 0 {
			note = "写了 " + strings.Join(wrote, "、")
			if why := secGetWrites[p]; why != "" {
				note += "（" + why + "）"
			} else {
				t.Errorf("GET %s：查看类请求改了数据：%v", p, wrote)
			}
		}
		if w.Code == 500 {
			t.Errorf("GET %s：返回 %d：%.300s", url, w.Code, w.Body)
		}
		t.Logf("GET %-72s %d %s", path, w.Code, note)
		if p == "GET /logout" {
			e.admin = e.session("zzsecret-admin-session2", time.Hour, false)
		}
	}
}

// 管理员向全部修改类接口发残缺、类型不对的内容：只能报错，不能崩溃、不能 5xx。
func TestSecAdminBadBody(t *testing.T) {
	if testing.Short() {
		t.Skip()
	}
	bodies := []string{``, `{}`, `[]`, `null`, `"x"`, `{"id":{"a":1},"name":[1],"sids":"x","enabled":"x","data":[],"settings":[],"items":{}}`,
		`{"sid":"` + secPub + `","sids":["` + secPub + `",null,1],"ids":[null],"name":null,"data":{"ssh":[],"billing":"x","api":1},"enabled":null}`, `{"a":`, strings.Repeat("[", 20000)}
	for i, body := range bodies {
		t.Run(fmt.Sprint(i), func(t *testing.T) {
			e := newSecEnv(t, "public")
			for _, p := range secPatterns(t, e.s.apiMux.(*http.ServeMux)) {
				methods, path := secSplit(p)
				url := e.secURL(path)
				if r := secOpen[p]; r.url != "" {
					url = r.url
				}
				for _, m := range methods {
					if m == "GET" || m == "OPTIONS" || secSkipAdmin[p] != "" || p == "POST /logout" {
						continue
					}
					w := e.do(m, url, body, e.asAdmin)
					if w.Code == 500 {
						t.Errorf("%s %s 发 %.60q：返回 %d：%.300s", m, p, body, w.Code, w.Body)
					}
					if w.Code == 401 && !strings.Contains(p, "login") && !strings.Contains(p, "/mcp") && secOpen[p].why == "" { // 上一个请求把会话清掉了（一键收回、改密码等）
						e.admin = e.session("zzsecret-admin-"+randHex(4), time.Hour, false)
					}
				}
			}
		})
	}
}

// mcpKnownArgs 只留这个工具认识的参数：多出来的会被当成写错挡下，后面的就测不到了。
func mcpKnownArgs(name string, args map[string]any) map[string]any {
	props, _ := mcpToolSchema[name]["properties"].(map[string]any)
	out := map[string]any{}
	for k, v := range args {
		if props[k] != nil {
			out[k] = v
		}
	}
	return out
}

// 远程 MCP：只读令牌调不了任何会改东西的工具；闲置过期、撤销、停用后的令牌都不能用。
func TestSecMCP(t *testing.T) {
	e := newSecEnv(t, "private") // 私有模式下 MCP 照样只认令牌
	call := func(tok, method string, params any) (int, map[string]any) {
		b, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": 1, "method": method, "params": params})
		w := e.do("POST", "/mcp", string(b), func(r *http.Request) {
			if tok != "" {
				r.Header.Set("Authorization", "Bearer "+tok)
			}
		})
		var out map[string]any
		_ = json.Unmarshal(w.Body.Bytes(), &out)
		return w.Code, out
	}
	ro := mcpTokenPrefix + "readonly"
	for name, tok := range map[string]string{"没带": "", "瞎编的": mcpTokenPrefix + "nope", "闲置过期": mcpTokenPrefix + "idle", "节点密钥": "zzsecret-apikey-" + secPub,
		"会话编号": e.admin.ID, "库里的哈希": mcpHash(ro)} {
		if code, _ := call(tok, "tools/list", nil); code != 401 {
			t.Errorf("令牌%s：返回 %d，应该是 401", name, code)
		}
	}
	// 只带登录 Cookie 不算（浏览器里的页面不能借管理员身份调用）
	if w := e.do("POST", "/mcp", `{"jsonrpc":"2.0","id":1,"method":"tools/list"}`, e.asAdmin); w.Code != 401 {
		t.Errorf("只带登录 Cookie 调 MCP：%d", w.Code)
	}
	if w := e.do("POST", "/mcp", `{"jsonrpc":"2.0","id":1,"method":"tools/list"}`, func(r *http.Request) {
		r.Header.Set("Authorization", "Bearer "+ro)
		r.Header.Set("Origin", "https://evil.example")
	}); w.Code != 403 {
		t.Errorf("别的网站的页面调 MCP：%d，应该是 403", w.Code)
	}
	code, out := call(ro, "tools/list", nil)
	if code != 200 {
		t.Fatalf("只读令牌列工具：%d %v", code, out)
	}
	listed := map[string]bool{}
	for _, x := range mm(out["result"])["tools"].([]any) {
		listed[fmt.Sprint(mm(x)["name"])] = true
	}
	args := map[string]any{"sid": secPub, "sids": []string{secPub}, "command": "id", "path": "/etc/passwd", "content": "x", "id": "1", "enabled": true,
		"name": "x", "type": "mtr", "target": "example.com", "period": "1m", "purpose": "x", "kind": "secret", "jobId": "x", "taskId": "x"}
	for name, g := range mcpToolGroup {
		if listed[name] != (g == "view") {
			t.Errorf("只读令牌的工具清单里 %s（%s）：%v", name, g, listed[name])
		}
		rec := count(t, e.s, `SELECT count(*) FROM mcp_records`)
		n := e.dbChanges()
		_, out := call(ro, "tools/call", map[string]any{"name": name, "arguments": mcpKnownArgs(name, args)})
		res := mm(out["result"])
		text := fmt.Sprint(res["content"])
		if g == "view" {
			if x := secMarks(text, "zzsecret"); len(x) > 0 {
				t.Errorf("查看类工具 %s 的结果里有密钥 %v", name, x)
			}
			if e.dbChanges() != n {
				t.Errorf("查看类工具 %s 改了数据库", name)
			}
			t.Logf("工具 %-22s %-12s 只读令牌可用", name, g)
			continue
		}
		if res["isError"] != true || !strings.Contains(text, "已拦截") {
			t.Errorf("只读令牌调 %s（%s）没有被拦下：%.200s", name, g, text)
		}
		if count(t, e.s, `SELECT count(*) FROM mcp_records`) != rec+1 {
			t.Errorf("被拦下的 %s 没有留记录", name)
		}
		t.Logf("工具 %-22s %-12s 只读令牌被拦下", name, g)
	}
	// 停用、撤销立即生效
	e.set(settingMCP, map[string]any{"enabled": false})
	for _, m := range []string{"initialize", "tools/list", "ping"} {
		if _, out := call(ro, m, nil); out["result"] != nil || !strings.Contains(fmt.Sprint(out["error"]), "未启用") {
			t.Errorf("停用 MCP 后 %s：%v", m, out)
		}
	}
	if _, out := call(ro, "tools/call", map[string]any{"name": "status"}); mm(out["result"])["isError"] != true || !strings.Contains(fmt.Sprint(out), "未启用") {
		t.Errorf("停用 MCP 后还能调工具：%v", out)
	}
	e.set(settingMCP, map[string]any{"enabled": true})
	e.set(settingMCPTokens, []mcpToken{})
	if code, _ := call(ro, "tools/list", nil); code != 401 {
		t.Errorf("撤销后：%d", code)
	}
}

// 演示站的只读会话：一处都不能改，也看不到密钥和令牌。
// 演示后台里看不到能用的分享码；演示访客不算登录过的站长。
func TestSecDemoShare(t *testing.T) {
	e := newSecEnv(t, "public")
	link, _ := e.s.createShare(secPub, 3600, "")
	b := string(demoRedactJSON(mustJSON(e.s.shareView(httptest.NewRequest("GET", "/", nil), link))))
	if link.Token == "" || strings.Contains(b, link.Token) {
		t.Errorf("分享码没打码：%s", b)
	}
	e.exec(`DELETE FROM sessions`)
	r := httptest.NewRequest("GET", "/", nil)
	e.session("demo-only", time.Hour, true)
	if !e.s.spoofable(r, "203.0.113.9") {
		t.Error("只进过演示后台的地址，不能跳过全站的密码次数限制")
	}
	e.session("real", time.Hour, false)
	if e.s.spoofable(r, "203.0.113.9") {
		t.Error("站长登录过的地址不受全站次数限制")
	}
}

func TestSecDemo(t *testing.T) {
	t.Setenv("NODELUX_DEMO", "1")
	e := newSecEnv(t, "public")
	d := e.session("demo-session", time.Hour, true)
	demo := func(r *http.Request) {
		secCookie(r, sessionCookie, d.ID)
		r.Header.Set("X-CSRF-Token", d.CSRF)
		r.Header.Set("Origin", "http://panel.example")
	}
	for _, p := range secPatterns(t, e.s.apiMux.(*http.ServeMux)) {
		methods, path := secSplit(p)
		url := e.secURL(path)
		rule := secOpen[p]
		if rule.url != "" {
			url = e.secURL(rule.url)
		}
		for _, m := range methods {
			if p == "POST /logout" || p == "GET /logout" || m == "OPTIONS" {
				continue
			}
			body := ""
			if m != "GET" {
				body = firstNonEmpty(rule.body, "{}")
			}
			n, sums, files := e.dbChanges(), e.tableSums(), e.files()
			w := e.do(m, url, body, demo)
			if e.dbChanges() != n && rule.why == "" {
				t.Errorf("演示会话 %s %s 改了数据库：%v", m, p, secDiff(sums, e.tableSums()))
			}
			if x := secDiff(files, e.files()); len(x) > 0 {
				t.Errorf("演示会话 %s %s 改了文件：%v", m, p, x)
			}
			if m != "GET" && rule.why == "" && w.Code != 403 {
				t.Errorf("演示会话 %s %s：返回 %d，应该拒绝", m, p, w.Code)
			}
			if x := secMarks(strings.ReplaceAll(w.Body.String(), d.CSRF, ""), "zzsecret"); len(x) > 0 {
				t.Errorf("演示会话 %s %s 看到了密钥 %v", m, p, x)
			}
			t.Logf("%-6s %-72s %d", m, path, w.Code)
		}
	}
}
