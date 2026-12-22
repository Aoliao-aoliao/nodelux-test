package server

// 远程 MCP 的浏览器 OAuth 授权（claude.ai 自定义连接器等客户端用）：
//   客户端读 /.well-known/oauth-protected-resource、/.well-known/oauth-authorization-server
//   → /oauth/register 自动注册（RFC 7591，公开客户端，不发密钥）
//   → 浏览器打开 /oauth/authorize：管理员登录后台后看到授权页，点"允许"
//   → /oauth/token 用授权码换令牌（强制 PKCE S256）；访问令牌 1 小时，刷新令牌每次使用都换新
//   → 带 Authorization: Bearer 调 /mcp（权限和 MCP Token 一样，按「工具权限」开放）
// 后台「安全设置 → 远程 MCP → 已授权客户端」可随时撤销；连续 N 天（MCP 设置里的闲置天数）没用自动失效。

import (
	"crypto/sha256"
	"crypto/subtle"
	"fmt"
	"html"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

const (
	settingMCPOAuth = "mcp.oauth"
	oauthAccessTTL  = time.Hour
	oauthCodeTTL    = 5 * time.Minute
	oauthAccessPre  = mcpTokenPrefix + "oa_"
	oauthRefreshPre = "nlx_mcr_"
)

type oauthClient struct {
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	RedirectURIs []string `json:"redirectUris"`
	CreatedAt    int64    `json:"createdAt"`
}

type oauthGrant struct {
	ID          string `json:"id"`
	ClientID    string `json:"clientId"`
	ClientName  string `json:"clientName"`
	AccessHash  string `json:"accessHash"`
	AccessExp   int64  `json:"accessExp"`
	RefreshHash string `json:"refreshHash"`
	CreatedAt   int64  `json:"createdAt"`
	LastUsedAt  int64  `json:"lastUsedAt"`
	LastIP      string `json:"lastIp"`
	ToolGroups  map[string]bool `json:"toolGroups,omitempty"`  // 自定义权限；没有 = 用默认
	PrevRefresh []string        `json:"prevRefresh,omitempty"` // 轮换掉的旧刷新令牌哈希：再出现就是凭证被重复使用
}

func (g oauthGrant) idleExpiresAt(days int) int64 {
	return max(g.CreatedAt, g.LastUsedAt) + int64(days)*86400000
}

type oauthData struct {
	Clients []oauthClient `json:"clients"`
	Grants  []oauthGrant  `json:"grants"`
}

type oauthCode struct {
	clientID, redirect, challenge string
	exp                           time.Time
}

var (
	oauthMu    sync.Mutex // 读改写 oauthData 串行
	oauthCodes = map[string]oauthCode{}
	oauthRegs  = map[string][]time.Time{} // IP → 最近注册时间（限流）
)

func (s *Server) oauthLoad() oauthData {
	var d oauthData
	_, _ = s.store.GetSetting(settingMCPOAuth, &d)
	return d
}

func (s *Server) oauthSave(d oauthData) error { return s.store.SetSetting(settingMCPOAuth, d) }

func (d oauthData) client(id string) (oauthClient, bool) {
	for _, c := range d.Clients {
		if c.ID == id {
			return c, true
		}
	}
	return oauthClient{}, false
}

// validRedirect 回调地址：https，或本机 http（桌面客户端）；不能带 #
func validRedirect(u string) bool {
	if len(u) > 500 || strings.ContainsAny(u, "#\r\n ") {
		return false
	}
	p, err := url.Parse(u)
	if err != nil || p.Host == "" {
		return false
	}
	switch p.Scheme {
	case "https":
		return true
	case "http":
		h := p.Hostname()
		return h == "localhost" || h == "127.0.0.1" || h == "::1"
	}
	return false
}

func oauthErr(w http.ResponseWriter, status int, code, desc string) {
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, status, map[string]any{"error": code, "error_description": desc})
}

func corsOpen(w http.ResponseWriter) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization, MCP-Protocol-Version")
	w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
}

// oauthAuth /mcp 用：校验 OAuth 访问令牌
func (s *Server) oauthAuth(r *http.Request, plain string, c mcpSettings) (mcpToken, bool) {
	if !strings.HasPrefix(plain, oauthAccessPre) {
		return mcpToken{}, false
	}
	hash := mcpHash(plain)
	now := time.Now().UnixMilli()
	oauthMu.Lock()
	defer oauthMu.Unlock()
	d := s.oauthLoad()
	for i, g := range d.Grants {
		if subtle.ConstantTimeCompare([]byte(g.AccessHash), []byte(hash)) != 1 {
			continue
		}
		if g.AccessExp < now || g.idleExpiresAt(c.IdleExpiryDays) < now {
			return mcpToken{}, false
		}
		ip := clientIP(r)
		if now-g.LastUsedAt > 60000 || g.LastIP != ip {
			d.Grants[i].LastUsedAt, d.Grants[i].LastIP = now, ip
			_ = s.oauthSave(d)
		}
		return mcpToken{ID: "oauth:" + g.ID, Name: g.ClientName, ToolGroups: g.ToolGroups}, true
	}
	return mcpToken{}, false
}

func (s *Server) oauthGrantsView(c mcpSettings) []any {
	now := time.Now().UnixMilli()
	out := []any{}
	for _, g := range s.oauthLoad().Grants {
		exp := g.idleExpiresAt(c.IdleExpiryDays)
		if exp < now {
			continue
		}
		var used any
		if g.LastUsedAt > 0 {
			used = g.LastUsedAt
		}
		var tg any
		if g.ToolGroups != nil {
			tg = g.ToolGroups
		}
		out = append(out, map[string]any{"id": g.ID, "clientId": g.ClientID, "clientName": g.ClientName, "createdAt": g.CreatedAt,
			"lastUsedAt": used, "lastIp": g.LastIP, "idleExpiresAt": exp, "toolGroups": tg, "newNetwork": s.mcpNewNetwork("oauth:"+g.ID, g.LastIP)})
	}
	return out
}

// newGrantTokens 生成一对新令牌（只存哈希）
func newGrantTokens() (access, refresh string) {
	return oauthAccessPre + randHex(32), oauthRefreshPre + randHex(32)
}

func (s *Server) oauthRoutes(m *http.ServeMux, a func(string, http.HandlerFunc)) {
	meta := func(w http.ResponseWriter, v map[string]any) {
		corsOpen(w)
		w.Header().Set("Cache-Control", "public, max-age=300")
		writeJSON(w, 200, v)
	}
	prm := func(w http.ResponseWriter, r *http.Request) {
		o := origin(r)
		meta(w, map[string]any{"resource": o + "/mcp", "authorization_servers": []string{o}, "bearer_methods_supported": []string{"header"},
			"scopes_supported": []string{"mcp"}, "resource_name": s.site().Name + " 远程 MCP"})
	}
	m.HandleFunc("GET /.well-known/oauth-protected-resource", prm)
	m.HandleFunc("GET /.well-known/oauth-protected-resource/mcp", prm)
	m.HandleFunc("GET /.well-known/oauth-authorization-server", func(w http.ResponseWriter, r *http.Request) {
		o := origin(r)
		meta(w, map[string]any{"issuer": o, "authorization_endpoint": o + "/oauth/authorize", "token_endpoint": o + "/oauth/token",
			"registration_endpoint": o + "/oauth/register", "revocation_endpoint": o + "/oauth/revoke",
			"response_types_supported": []string{"code"}, "grant_types_supported": []string{"authorization_code", "refresh_token"},
			"code_challenge_methods_supported": []string{"S256"}, "token_endpoint_auth_methods_supported": []string{"none"},
			"revocation_endpoint_auth_methods_supported": []string{"none"}, "scopes_supported": []string{"mcp"}})
	})
	for _, p := range []string{"/oauth/register", "/oauth/token", "/oauth/revoke"} {
		m.HandleFunc("OPTIONS "+p, func(w http.ResponseWriter, r *http.Request) { corsOpen(w); w.WriteHeader(204) })
	}

	// 客户端注册
	m.HandleFunc("POST /oauth/register", func(w http.ResponseWriter, r *http.Request) {
		corsOpen(w)
		if !s.mcpSettings().Enabled {
			oauthErr(w, 403, "access_denied", "远程 MCP 未启用")
			return
		}
		ip := clientIP(r)
		oauthMu.Lock()
		now := time.Now()
		var recent []time.Time
		for _, t := range oauthRegs[ip] {
			if now.Sub(t) < time.Hour {
				recent = append(recent, t)
			}
		}
		if len(recent) >= 10 {
			oauthMu.Unlock()
			oauthErr(w, 429, "slow_down", "注册太频繁，请稍后再试")
			return
		}
		oauthRegs[ip] = append(recent, now)
		if len(oauthRegs) > 5000 {
			oauthRegs = map[string][]time.Time{}
		}
		oauthMu.Unlock()
		var b struct {
			RedirectURIs []string `json:"redirect_uris"`
			ClientName   string   `json:"client_name"`
			AuthMethod   string   `json:"token_endpoint_auth_method"`
		}
		if readJSON(r, &b) != nil || len(b.RedirectURIs) == 0 || len(b.RedirectURIs) > 5 {
			oauthErr(w, 400, "invalid_redirect_uri", "需要 1～5 个回调地址")
			return
		}
		for _, u := range b.RedirectURIs {
			if !validRedirect(u) {
				oauthErr(w, 400, "invalid_redirect_uri", "回调地址必须是 https（本机客户端可用 http://localhost）")
				return
			}
		}
		if b.AuthMethod != "" && b.AuthMethod != "none" {
			oauthErr(w, 400, "invalid_client_metadata", "只支持公开客户端（token_endpoint_auth_method=none）")
			return
		}
		name := strings.TrimSpace(safeText(b.ClientName))
		if name == "" {
			name = "未命名客户端"
		}
		if utf8.RuneCountInString(name) > 60 {
			name = string([]rune(name)[:60])
		}
		c := oauthClient{ID: "nlxc_" + randHex(16), Name: name, RedirectURIs: b.RedirectURIs, CreatedAt: now.UnixMilli()}
		oauthMu.Lock()
		d := s.oauthLoad()
		d.Clients = append(d.Clients, c)
		if len(d.Clients) > 50 { // 只留最近的；有授权的保留
			used := map[string]bool{}
			for _, g := range d.Grants {
				used[g.ClientID] = true
			}
			var keep []oauthClient
			drop := len(d.Clients) - 50
			for _, x := range d.Clients {
				if drop > 0 && !used[x.ID] && x.ID != c.ID {
					drop--
					continue
				}
				keep = append(keep, x)
			}
			d.Clients = keep
		}
		err := s.oauthSave(d)
		oauthMu.Unlock()
		if err != nil {
			oauthErr(w, 500, "server_error", "保存失败")
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		writeJSON(w, 201, map[string]any{"client_id": c.ID, "client_name": c.Name, "redirect_uris": c.RedirectURIs,
			"token_endpoint_auth_method": "none", "grant_types": []string{"authorization_code", "refresh_token"},
			"response_types": []string{"code"}, "client_id_issued_at": now.Unix()})
	})

	// 授权页
	type authzReq struct {
		client                             oauthClient
		redirect, state, challenge, method string
	}
	parseAuthz := func(get func(string) string) (authzReq, string) {
		var q authzReq
		c, okC := s.oauthLoad().client(get("client_id"))
		if !okC {
			return q, "客户端不存在或已失效，请在客户端里重新连接"
		}
		q.client = c
		q.redirect = get("redirect_uri")
		match := false
		for _, u := range c.RedirectURIs {
			if u == q.redirect {
				match = true
			}
		}
		if !match {
			return q, "回调地址和注册时不一致"
		}
		q.state, q.challenge, q.method = get("state"), get("code_challenge"), get("code_challenge_method")
		if len(q.state) > 500 {
			return q, "state 太长"
		}
		return q, ""
	}
	redirectWith := func(w http.ResponseWriter, r *http.Request, q authzReq, vals url.Values) {
		if q.state != "" {
			vals.Set("state", q.state)
		}
		vals.Set("iss", origin(r))
		sep := "?"
		if strings.Contains(q.redirect, "?") {
			sep = "&"
		}
		http.Redirect(w, r, q.redirect+sep+vals.Encode(), http.StatusFound)
	}
	page := func(w http.ResponseWriter, status int, body string) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "same-origin") // 全站是 no-referrer，那样提交表单时浏览器发 Origin: null，会被当成跨站
		w.WriteHeader(status)
		fmt.Fprintf(w, `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MCP 授权 - %s</title>
<style>body{font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;background:#0b0d12;color:#e5e7eb;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0}
.c{background:#151922;border:1px solid #262c3a;border-radius:14px;padding:28px;max-width:440px;width:calc(100%% - 40px)}h1{font-size:19px;margin:0 0 14px}p,li{font-size:14px;line-height:1.7;color:#aab1c0}
.n{color:#fff;font-weight:600}.h{font-family:monospace;color:#8fb4ff;word-break:break-all}ul{padding-left:18px}.b{display:flex;gap:10px;margin-top:20px}
button{flex:1;padding:10px;border-radius:8px;border:1px solid #333b4d;background:#1d2330;color:#e5e7eb;font-size:14px;cursor:pointer}button.p{background:#2563eb;border-color:#2563eb;color:#fff}</style></head><body><div class="c">%s</div></body></html>`,
			html.EscapeString(s.site().Name), body)
	}
	m.HandleFunc("GET /oauth/authorize", func(w http.ResponseWriter, r *http.Request) {
		if !s.mcpSettings().Enabled {
			page(w, 403, `<h1>远程 MCP 未启用</h1><p>请先在面板后台「安全设置 → 远程 MCP」开启。</p>`)
			return
		}
		qv := r.URL.Query()
		q, msg := parseAuthz(qv.Get)
		if msg != "" { // 客户端或回调地址不可信：不跳转，直接显示错误
			page(w, 400, `<h1>无法授权</h1><p>`+html.EscapeString(msg)+`</p>`)
			return
		}
		if qv.Get("response_type") != "code" {
			redirectWith(w, r, q, url.Values{"error": {"unsupported_response_type"}})
			return
		}
		if q.method != "S256" || len(q.challenge) < 43 || len(q.challenge) > 128 {
			redirectWith(w, r, q, url.Values{"error": {"invalid_request"}, "error_description": {"需要 PKCE（S256）"}})
			return
		}
		sess := s.currentSession(r)
		if sess == nil {
			http.Redirect(w, r, "/login?redirect="+url.QueryEscape(r.URL.RequestURI()), http.StatusFound)
			return
		}
		if sess.Demo {
			page(w, 403, `<h1>演示账号不能授权</h1>`)
			return
		}
		ru, _ := url.Parse(q.redirect)
		hidden := ""
		for _, k := range []string{"client_id", "redirect_uri", "state", "code_challenge", "code_challenge_method"} {
			hidden += `<input type="hidden" name="` + k + `" value="` + html.EscapeString(qv.Get(k)) + `">`
		}
		page(w, 200, `<h1>授权访问 `+html.EscapeString(s.site().Name)+`</h1>
<p><span class="n">`+html.EscapeString(q.client.Name)+`</span> 请求通过远程 MCP 访问这个面板。</p>
<p>授权后它可以（具体范围以「安全访问 → 远程 MCP → 工具权限」为准）：</p><ul><li>查看服务器状态、资源占用、流量、告警记录与分组</li><li>执行命令、读写服务器文件</li><li>修改节点、分组、告警、定时任务、账单与插件（删除节点默认关闭）</li></ul><p><b>授权凭据具备管理员能力，请只连接可信设备。</b>需要密码时 AI 会给你一个「安全输入」链接，密码不会经过 AI。</p>
<p>授权结果会发回：<span class="h">`+html.EscapeString(ru.Scheme+"://"+ru.Host)+`</span></p>
<p>可随时在后台「安全设置 → 远程 MCP → 已授权客户端」撤销。</p>
<form method="post" action="/oauth/authorize">`+hidden+`<input type="hidden" name="csrf" value="`+sess.CSRF+`">
<div class="b"><button type="submit" name="decision" value="deny">拒绝</button><button class="p" type="submit" name="decision" value="allow">允许</button></div></form>`)
	})
	m.HandleFunc("POST /oauth/authorize", func(w http.ResponseWriter, r *http.Request) {
		sess := s.currentSession(r)
		if sess == nil || sess.Demo {
			page(w, 401, `<h1>请先登录后台</h1>`)
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
		if r.ParseForm() != nil || subtle.ConstantTimeCompare([]byte(r.PostForm.Get("csrf")), []byte(sess.CSRF)) != 1 || !sameOrigin(r) {
			page(w, 403, `<h1>请求无效</h1><p>页面已过期，请回到客户端重新发起连接。</p>`)
			return
		}
		if !s.mcpSettings().Enabled {
			page(w, 403, `<h1>远程 MCP 未启用</h1>`)
			return
		}
		q, msg := parseAuthz(r.PostForm.Get)
		if msg != "" {
			page(w, 400, `<h1>无法授权</h1><p>`+html.EscapeString(msg)+`</p>`)
			return
		}
		if q.method != "S256" || len(q.challenge) < 43 || len(q.challenge) > 128 {
			redirectWith(w, r, q, url.Values{"error": {"invalid_request"}})
			return
		}
		if r.PostForm.Get("decision") != "allow" {
			s.audit(r, "mcp_oauth_denied", map[string]any{"client": q.client.Name})
			redirectWith(w, r, q, url.Values{"error": {"access_denied"}})
			return
		}
		code := randHex(32)
		oauthMu.Lock()
		now := time.Now()
		for k, v := range oauthCodes {
			if now.After(v.exp) {
				delete(oauthCodes, k)
			}
		}
		oauthCodes[mcpHash(code)] = oauthCode{clientID: q.client.ID, redirect: q.redirect, challenge: q.challenge, exp: now.Add(oauthCodeTTL)}
		oauthMu.Unlock()
		s.audit(r, "mcp_oauth_grant", map[string]any{"client": q.client.Name})
		redirectWith(w, r, q, url.Values{"code": {code}})
	})

	// 换令牌
	m.HandleFunc("POST /oauth/token", func(w http.ResponseWriter, r *http.Request) {
		corsOpen(w)
		r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
		if r.ParseForm() != nil {
			oauthErr(w, 400, "invalid_request", "请求格式错误")
			return
		}
		c := s.mcpSettings()
		if !c.Enabled {
			oauthErr(w, 400, "invalid_grant", "远程 MCP 未启用")
			return
		}
		f := r.PostForm.Get
		clientID := f("client_id")
		now := time.Now()
		issue := func(g oauthGrant) {
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("Pragma", "no-cache")
			acc, ref := newGrantTokens()
			if g.RefreshHash != "" {
				g.PrevRefresh = append(g.PrevRefresh, g.RefreshHash)
				if len(g.PrevRefresh) > 10 {
					g.PrevRefresh = g.PrevRefresh[len(g.PrevRefresh)-10:]
				}
			}
			g.AccessHash, g.RefreshHash, g.AccessExp = mcpHash(acc), mcpHash(ref), now.Add(oauthAccessTTL).UnixMilli()
			g.LastUsedAt, g.LastIP = now.UnixMilli(), clientIP(r)
			d := s.oauthLoad()
			found := false
			for i := range d.Grants {
				if d.Grants[i].ID == g.ID {
					d.Grants[i], found = g, true
				}
			}
			if !found {
				go s.securityEvent("mcpCredentialCreated", "新的远程 MCP 客户端已授权", "「"+g.ClientName+"」经浏览器授权接入了远程 MCP（来源 IP "+clientIP(r)+"）。不是你本人操作的话，请立即在「安全访问 → 远程 MCP」撤销。")
				d.Grants = append(d.Grants, g)
				if len(d.Grants) > 30 {
					d.Grants = d.Grants[len(d.Grants)-30:]
				}
			}
			if s.oauthSave(d) != nil {
				oauthErr(w, 500, "server_error", "保存失败")
				return
			}
			writeJSON(w, 200, map[string]any{"access_token": acc, "token_type": "Bearer", "expires_in": int(oauthAccessTTL.Seconds()),
				"refresh_token": ref, "scope": "mcp"})
		}
		switch f("grant_type") {
		case "authorization_code":
			h := mcpHash(f("code"))
			oauthMu.Lock()
			defer oauthMu.Unlock()
			cd, okC := oauthCodes[h]
			delete(oauthCodes, h) // 授权码只能用一次
			if !okC || now.After(cd.exp) || cd.clientID != clientID || cd.redirect != f("redirect_uri") {
				oauthErr(w, 400, "invalid_grant", "授权码无效、已使用或已过期")
				return
			}
			v := f("code_verifier")
			sum := sha256.Sum256([]byte(v))
			if len(v) < 43 || len(v) > 128 || b64u.EncodeToString(sum[:]) != cd.challenge {
				oauthErr(w, 400, "invalid_grant", "PKCE 校验失败")
				return
			}
			cl, okL := s.oauthLoad().client(clientID)
			if !okL {
				oauthErr(w, 400, "invalid_client", "客户端不存在")
				return
			}
			issue(oauthGrant{ID: randHex(10), ClientID: cl.ID, ClientName: cl.Name, CreatedAt: now.UnixMilli()})
		case "refresh_token":
			h := mcpHash(f("refresh_token"))
			oauthMu.Lock()
			defer oauthMu.Unlock()
			d := s.oauthLoad()
			for _, g := range d.Grants {
				if subtle.ConstantTimeCompare([]byte(g.RefreshHash), []byte(h)) == 1 && g.ClientID == clientID {
					if g.idleExpiresAt(c.IdleExpiryDays) < now.UnixMilli() {
						break
					}
					issue(g) // 刷新令牌轮换：旧的立即作废
					return
				}
			}
			// 用了已经轮换掉的旧刷新令牌：说明令牌可能被盗用，作废整个授权
			for i, g := range d.Grants {
				for _, old := range g.PrevRefresh {
					if subtle.ConstantTimeCompare([]byte(old), []byte(h)) == 1 {
						d.Grants = append(d.Grants[:i], d.Grants[i+1:]...)
						_ = s.oauthSave(d)
						mcpCancelCred("oauth:" + g.ID)
						s.audit(r, "mcp_credential_replayed", map[string]any{"client": g.ClientName, "ip": clientIP(r)})
						go s.securityEvent("mcpCredentialReplayed", "远程 MCP 凭证被重复使用，已自动作废", "「"+g.ClientName+"」的刷新令牌被重复使用（来源 IP "+clientIP(r)+"），可能已泄露，面板已作废这个授权。需要的话请在客户端重新授权。")
						oauthErr(w, 400, "invalid_grant", "刷新令牌已被使用过，授权已作废，请重新授权")
						return
					}
				}
			}
			oauthErr(w, 400, "invalid_grant", "刷新令牌无效或已失效，请重新授权")
		default:
			oauthErr(w, 400, "unsupported_grant_type", "只支持 authorization_code 和 refresh_token")
		}
	})
	m.HandleFunc("POST /oauth/revoke", func(w http.ResponseWriter, r *http.Request) {
		corsOpen(w)
		r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
		_ = r.ParseForm()
		h := mcpHash(r.PostForm.Get("token"))
		oauthMu.Lock()
		d := s.oauthLoad()
		var keep []oauthGrant
		for _, g := range d.Grants {
			if g.AccessHash != h && g.RefreshHash != h {
				keep = append(keep, g)
			}
		}
		if len(keep) != len(d.Grants) {
			d.Grants = keep
			_ = s.oauthSave(d)
		}
		oauthMu.Unlock()
		w.WriteHeader(200) // RFC 7009：无论令牌是否存在都回 200
	})

	// 后台撤销
	a("DELETE /api/admin/v1/mcp/oauth-grants/{id}", func(w http.ResponseWriter, r *http.Request) {
		oauthMu.Lock()
		d := s.oauthLoad()
		var keep []oauthGrant
		name := ""
		for _, g := range d.Grants {
			if g.ID == r.PathValue("id") {
				name = g.ClientName
				continue
			}
			keep = append(keep, g)
		}
		if len(keep) == len(d.Grants) {
			oauthMu.Unlock()
			fail(w, 404, "NOT_FOUND", "授权不存在")
			return
		}
		d.Grants = keep
		err := s.oauthSave(d)
		oauthMu.Unlock()
		if err != nil {
			fail(w, 500, "INTERNAL", "保存失败")
			return
		}
		n := mcpCancelCred("oauth:" + r.PathValue("id"))
		s.mcpDropNetworks("oauth:" + r.PathValue("id"))
		s.audit(r, "mcp_oauth_revoke", map[string]any{"client": name, "cancelledJobs": n})
		okMsg(w, "已撤销", nil)
	})
}
