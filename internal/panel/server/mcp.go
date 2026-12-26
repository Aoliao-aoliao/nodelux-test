package server

// 远程 MCP：让外部 AI 工具（Claude Code、Codex、claude.ai 等）查询和操作面板。
//   接入端点：POST /mcp（Streamable HTTP，JSON-RPC），浏览器 OAuth 授权（mcp_oauth.go）或 Bearer Token。
//   Token 在后台「安全访问 → 远程 MCP」生成（明文只显示一次，库里只存 SHA-256），闲置一段时间自动失效。
//   查看类工具在本文件；执行命令、读写文件、修改类工具、工具权限、调用记录、安全输入见 mcp_ops.go。

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"nodelux/internal/panel/hub"
)

const (
	settingMCP       = "mcp.settings"
	settingMCPTokens = "mcp.tokens"
	mcpTokenPrefix   = "nlx_mcp_"
	mcpMaxTokens     = 20
	mcpMaxBody       = 4 << 20 // 一次请求最多这么大：写文件最大 1MB，base64 后更大
)

type mcpSettings struct {
	Enabled                       bool            `json:"enabled"`
	ReadRatePerMinute             int             `json:"readRatePerMinute"`
	TerminalConcurrency           int             `json:"terminalConcurrency"`
	TerminalCredentialConcurrency int             `json:"terminalCredentialConcurrency"`
	TerminalQueue                 int             `json:"terminalQueue"`
	TerminalCredentialQueue       int             `json:"terminalCredentialQueue"`
	OutputReadBytes               int             `json:"outputReadBytes"`
	OutputReadBytesPerMinute      int             `json:"outputReadBytesPerMinute"`
	TerminalDefaultTimeoutMs      int             `json:"terminalDefaultTimeoutMs"`
	ArtifactTtlHours              int             `json:"artifactTtlHours"`
	IdleExpiryDays                int             `json:"idleExpiryDays"`
	ToolGroups                    map[string]bool `json:"toolGroups,omitempty"` // 全局默认工具权限（没写的按默认）
}

func (c *mcpSettings) clamp() {
	lim := func(v *int, lo, hi, def int) {
		if *v == 0 {
			*v = def
		}
		*v = max(lo, min(hi, *v))
	}
	lim(&c.ReadRatePerMinute, 1, 10000, 120)
	lim(&c.TerminalConcurrency, 1, 100, 12)
	lim(&c.TerminalCredentialConcurrency, 1, 100, 8)
	c.TerminalQueue = max(0, min(10000, c.TerminalQueue)) // 队列可以设成 0（不排队）
	c.TerminalCredentialQueue = max(0, min(10000, c.TerminalCredentialQueue))
	lim(&c.OutputReadBytes, 1024, 16777216, 262144)
	lim(&c.OutputReadBytesPerMinute, 1024, 1<<30, 16777216)
	lim(&c.TerminalDefaultTimeoutMs, 1000, 3600000, 600000)
	lim(&c.ArtifactTtlHours, 1, 168, 24)
	lim(&c.IdleExpiryDays, 1, 365, 30)
}

type mcpToken struct {
	ID         string          `json:"id"`
	Name       string          `json:"name"`
	Hash       string          `json:"hash"`
	Last4      string          `json:"last4"`
	CreatedAt  int64           `json:"createdAt"`
	LastUsedAt int64           `json:"lastUsedAt"`
	LastIP     string          `json:"lastIp"`
	ToolGroups map[string]bool `json:"toolGroups"` // 自定义权限；null = 用默认，空的 {} 是一项都不给，所以不能省略
}

func (t mcpToken) idleExpiresAt(days int) int64 {
	base := max(t.CreatedAt, t.LastUsedAt)
	return base + int64(days)*86400000
}

type mcpState struct {
	mu   sync.Mutex
	rate map[string][2]int64 // token id → [分钟, 次数]
}

func (s *Server) mcpSettings() mcpSettings {
	c := mcpSettings{TerminalQueue: 20, TerminalCredentialQueue: 10} // 没保存过时的默认队列
	_, _ = s.store.GetSetting(settingMCP, &c)
	c.clamp()
	return c
}

// mcpOff 远程 MCP 没启用时给出状态码和说明，启用了返回空的；数据库暂时读不到的，不能说成没启用。
func (s *Server) mcpOff() (code int, why string) {
	switch {
	case s.mcpSettings().Enabled:
		return 200, ""
	case s.store.ReadFailed(settingMCP):
		return 503, dbDownText
	}
	return 403, "远程 MCP 未启用"
}

func (s *Server) mcpTokens() []mcpToken {
	var ts []mcpToken
	_, _ = s.store.GetSetting(settingMCPTokens, &ts)
	return ts
}

func mcpHash(tok string) string {
	h := sha256.Sum256([]byte(tok))
	return hex.EncodeToString(h[:])
}

func (s *Server) mcpView(r *http.Request) map[string]any {
	c := s.mcpSettings()
	now := time.Now().UnixMilli()
	tokens := []map[string]any{}
	for _, t := range s.mcpTokens() {
		exp := t.idleExpiresAt(c.IdleExpiryDays)
		if exp < now {
			continue
		}
		var used any
		if t.LastUsedAt > 0 {
			used = t.LastUsedAt
		}
		var tg any
		if t.ToolGroups != nil {
			tg = t.ToolGroups
		}
		tokens = append(tokens, map[string]any{"id": t.ID, "name": t.Name, "tokenLast4": t.Last4, "createdAt": t.CreatedAt,
			"lastUsedAt": used, "lastIp": t.LastIP, "idleExpiresAt": exp, "toolGroups": tg, "newNetwork": s.mcpNewNetwork("token:"+t.ID, t.LastIP)})
	}
	ep := origin(r) + "/mcp"
	return map[string]any{
		"settings": map[string]any{"enabled": c.Enabled, "readRatePerMinute": c.ReadRatePerMinute, "terminalConcurrency": c.TerminalConcurrency,
			"terminalCredentialConcurrency": c.TerminalCredentialConcurrency, "terminalQueue": c.TerminalQueue,
			"terminalCredentialQueue": c.TerminalCredentialQueue, "outputReadBytes": c.OutputReadBytes,
			"outputReadBytesPerMinute": c.OutputReadBytesPerMinute, "terminalDefaultTimeoutMs": c.TerminalDefaultTimeoutMs,
			"artifactTtlHours": c.ArtifactTtlHours, "idleExpiryDays": c.IdleExpiryDays,
			"toolGroups": s.mcpDefaultGroups(c), "credentialToolGroups": map[string]any{}},
		"toolGroups": s.mcpGroupRows(c),
		"endpoint":   ep,
		"bootstrap": map[string]any{"userPrompt": "请把 " + ep + " 作为 Streamable HTTP 类型的 MCP 服务器接入当前客户端，" +
			"按提示在浏览器登录面板后台并点「允许」（客户端不能拉起浏览器时，改用请求头 Authorization: Bearer <我给你的 MCP Token>）。" +
			"接好后调用 status 工具，真实返回面板数据后再告诉我接入完成。"},
		"tokens": tokens, "oauthGrants": s.oauthGrantsView(c),
	}
}

func (s *Server) mcpRoutes(m *http.ServeMux, a func(string, http.HandlerFunc)) {
	st := &mcpState{rate: map[string][2]int64{}}
	tokMu := &mcpTokMu // 改 Token 列表时串行
	s.mcpInitDB()
	s.secureRoutes(m)

	a("GET /api/admin/v1/mcp", func(w http.ResponseWriter, r *http.Request) {
		v := s.mcpView(r)
		if s.store.ReadFailed(settingMCP, settingMCPTokens, settingMCPOAuth) { // 不能显示成没启用、一个授权都没有
			fail(w, 503, "DB_READ_FAILED", dbDownText)
			return
		}
		if sess := s.currentSession(r); sess == nil || sess.Demo { // 演示站的访客看不到站长自己的凭据
			v["tokens"], v["oauthGrants"] = []any{}, []any{}
		}
		ok(w, v)
	})
	a("PUT /api/admin/v1/mcp/settings", func(w http.ResponseWriter, r *http.Request) {
		var raw map[string]json.RawMessage
		if readJSON(r, &raw) != nil {
			fail(w, 400, "BAD_REQUEST", "请求格式错误")
			return
		}
		mcpSetMu.Lock() // 连着点几个开关时，后一次不能把前一次盖回去
		defer mcpSetMu.Unlock()
		c := s.mcpSettings()
		var tgPatch map[string]bool
		if x, okX := raw["toolGroups"]; okX {
			_ = json.Unmarshal(x, &tgPatch)
			delete(raw, "toolGroups")
		}
		wasOn, was := c.Enabled, s.mcpDefaultGroups(c)
		b, _ := json.Marshal(raw)
		if json.Unmarshal(b, &c) != nil {
			fail(w, 400, "BAD_REQUEST", "请求格式错误")
			return
		}
		c.clamp()
		if tgPatch != nil {
			if c.ToolGroups == nil {
				c.ToolGroups = map[string]bool{}
			}
			for k, v := range normGroups(tgPatch) {
				c.ToolGroups[k] = v
			}
		}
		if (!wasOn && c.Enabled || widerGroups(was, s.mcpDefaultGroups(c))) && s.needReauth(w, r) { // 启用、放宽权限前要再验证身份；关掉、收紧不用
			return
		}
		if err := s.store.SetSetting(settingMCP, c); err != nil {
			fail(w, 500, "INTERNAL", "保存失败", err)
			return
		}
		if wasOn && !c.Enabled { // 停用 MCP：所有外部客户端立即断开，正在跑的命令一起取消
			mcpCancelCred("")
		}
		s.audit(r, "mcp_settings", map[string]any{"enabled": c.Enabled, "toolGroups": tgPatch})
		okMsg(w, "已保存", map[string]any{"settings": s.mcpView(r)["settings"]})
	})
	a("POST /api/admin/v1/mcp/tokens", func(w http.ResponseWriter, r *http.Request) {
		if s.needReauth(w, r) {
			return
		}
		var b struct{ Name string }
		_ = readJSON(r, &b)
		b.Name = strings.TrimSpace(b.Name)
		if b.Name == "" || len([]rune(b.Name)) > 40 {
			fail(w, 400, "INVALID_NAME", "名称不能为空，最多 40 个字")
			return
		}
		tokMu.Lock()
		defer tokMu.Unlock()
		c := s.mcpSettings()
		now := time.Now().UnixMilli()
		var keep []mcpToken
		for _, t := range s.mcpTokens() {
			if t.idleExpiresAt(c.IdleExpiryDays) >= now {
				keep = append(keep, t)
			}
		}
		if len(keep) >= mcpMaxTokens {
			fail(w, 400, "TOO_MANY_TOKENS", "Token 最多 20 个，先撤销不用的")
			return
		}
		plain := mcpTokenPrefix + randHex(20)
		t := mcpToken{ID: randHex(8), Name: safeText(b.Name), Hash: mcpHash(plain), Last4: plain[len(plain)-4:], CreatedAt: now}
		keep = append(keep, t)
		if err := s.store.SetSetting(settingMCPTokens, keep); err != nil {
			fail(w, 500, "INTERNAL", "保存失败", err)
			return
		}
		s.audit(r, "mcp_token_create", map[string]any{"name": t.Name, "id": t.ID})
		s.securityEvent("mcpCredentialCreated", "新建了远程 MCP 凭据", "新建 MCP Token「"+t.Name+"」（来源 IP "+clientIP(r)+"）。不是你本人操作的话，请立即在「安全与访问 → 远程操作」撤销。")
		okMsg(w, "已生成", map[string]any{"id": t.ID, "name": t.Name, "token": plain})
	})
	a("DELETE /api/admin/v1/mcp/tokens/{id}", func(w http.ResponseWriter, r *http.Request) {
		tokMu.Lock()
		defer tokMu.Unlock()
		id := r.PathValue("id")
		ts := s.mcpTokens()
		out := ts[:0]
		found := false
		for _, t := range ts {
			if t.ID == id {
				found = true
				continue
			}
			out = append(out, t)
		}
		if !found {
			goneOrUnread(w, s.store.ReadFailed(settingMCPTokens), "Token 不存在")
			return
		}
		if err := s.store.SetSetting(settingMCPTokens, out); err != nil {
			fail(w, 500, "INTERNAL", "保存失败", err)
			return
		}
		n := mcpCancelCred("token:" + id)
		s.mcpDropNetworks("token:" + id)
		s.audit(r, "mcp_token_revoke", map[string]any{"id": id, "cancelledJobs": n})
		okMsg(w, "已撤销", nil)
	})
	a("PUT /api/admin/v1/mcp/credentials/{kind}/{id}/tool-groups", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			Mode       string          `json:"mode"`
			ToolGroups map[string]bool `json:"toolGroups"`
		}
		if readJSON(r, &b) != nil || (b.Mode != "default" && b.ToolGroups == nil) {
			fail(w, 400, "BAD_REQUEST", "请求格式错误")
			return
		}
		tg, err := s.mcpSetCredGroups(r.PathValue("kind"), r.PathValue("id"), b.Mode, b.ToolGroups, func() bool { return s.needReauth(w, r) })
		if errors.Is(err, errNotVerified) {
			return
		}
		if errors.Is(err, errNoCred) {
			goneOrUnread(w, s.store.ReadFailed(settingMCPTokens, settingMCPOAuth), err.Error())
			return
		}
		if err != nil {
			saveFailed(w, err)
			return
		}
		s.audit(r, "mcp_credential_tool_groups", map[string]any{"kind": r.PathValue("kind"), "id": r.PathValue("id"), "mode": b.Mode, "toolGroups": b.ToolGroups})
		var out any
		if tg != nil {
			out = tg
		}
		okMsg(w, "已保存", map[string]any{"toolGroups": out})
	})
	a("GET /api/admin/v1/mcp/{kind}/{id}/records", func(w http.ResponseWriter, r *http.Request) {
		cred := ""
		switch r.PathValue("kind") {
		case "tokens":
			cred = "token:" + r.PathValue("id")
		case "oauth-grants":
			cred = "oauth:" + r.PathValue("id")
		default:
			fail(w, 404, "NOT_FOUND", "授权不存在")
			return
		}
		lack := unread()
		list := s.mcpRecords(cred, r.URL.Query().Get("sid"), 20)
		if lacking(w, lack) {
			return
		}
		ok(w, map[string]any{"records": list})
	})

	// ---------- MCP 端点 ----------
	notPost := func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Allow", "POST")
		http.Error(w, "只支持 POST（Streamable HTTP，不提供 SSE 推送）", http.StatusMethodNotAllowed)
	}
	post := func(w http.ResponseWriter, r *http.Request) {
		if o := r.Header.Get("Origin"); o != "" && o != origin(r) { // 防 DNS 重绑定：浏览器跨站调用一律拒绝
			writeJSON(w, 403, rpcErr(nil, -32001, "Origin 不被允许"))
			return
		}
		c := s.mcpSettings()
		down := func() bool { // 数据库暂时读不到：说成令牌失效的话，客户端会丢掉授权
			bad := s.store.ReadFailed(settingMCP, settingMCPTokens, settingMCPOAuth)
			if bad {
				writeJSON(w, 503, rpcErr(nil, -32003, dbDownText))
			}
			return bad
		}
		if !c.Enabled {
			if down() {
				return
			}
			body, _ := io.ReadAll(io.LimitReader(r.Body, 1<<20)) // 还没核对令牌，不多读
			mcpRefuse(w, body, -32001, "远程 MCP 未启用：在面板后台「安全与访问 → 远程操作」开启")
			return
		}
		tok, okT := s.mcpAuth(r, c)
		if !okT {
			if down() {
				return
			}
			// 告诉客户端去哪里做浏览器授权（MCP 授权规范 / RFC 9728）
			w.Header().Set("WWW-Authenticate", `Bearer realm="nodelux-mcp", resource_metadata="`+origin(r)+`/.well-known/oauth-protected-resource"`)
			writeJSON(w, 401, rpcErr(nil, -32001, "MCP Token 无效或已失效"))
			return
		}
		mc := &mcpCaller{CredKey: credKeyOf(tok), Name: tok.Name, IP: clientIP(r), Origin: origin(r), Groups: s.mcpEffectiveGroups(tok, c)}
		s.mcpSeenNetwork(mc.CredKey, tok.Name, mc.IP)
		busy := !st.allow(tok.ID, c.ReadRatePerMinute)
		body, err := io.ReadAll(io.LimitReader(r.Body, mcpMaxBody+1))
		if err != nil {
			writeJSON(w, 400, rpcErr(nil, -32700, "读取请求失败"))
			return
		}
		if busy {
			mcpRefuse(w, body, -32002, fmt.Sprintf("请求太频繁：每分钟最多 %d 次，请 1 分钟后再试（上限在面板后台「远程 MCP → 限额与失效」里改）", c.ReadRatePerMinute))
			return
		}
		if len(body) > mcpMaxBody {
			writeJSON(w, 413, rpcErr(nil, -32600, "内容太大：一次最多发 4 MB，写文件最大 1 MB"))
			return
		}
		if !json.Valid(body) {
			writeJSON(w, 400, rpcErr(nil, -32700, "请求不是合法的 JSON"))
			return
		}
		body = bytes.TrimSpace(body)
		if body[0] == '[' { // 批量
			var reqs []json.RawMessage
			if json.Unmarshal(body, &reqs) != nil || len(reqs) == 0 || len(reqs) > 20 {
				writeJSON(w, 400, rpcErr(nil, -32600, "批量请求格式错误"))
				return
			}
			var outs []any
			for _, q := range reqs {
				if o := s.mcpHandle(r.Context(), q, mc); o != nil {
					outs = append(outs, o)
				}
			}
			if len(outs) == 0 {
				w.WriteHeader(http.StatusAccepted)
				return
			}
			writeJSON(w, 200, outs)
			return
		}
		o := s.mcpHandle(r.Context(), body, mc)
		if o == nil {
			w.WriteHeader(http.StatusAccepted)
			return
		}
		writeJSON(w, 200, o)
	}
	for _, p := range []string{"/mcp", "/mcp/{$}"} { // 填地址时末尾多写一个斜杠也认
		m.HandleFunc("GET "+p, notPost)
		m.HandleFunc("DELETE "+p, notPost)
		m.HandleFunc("POST "+p, post)
	}
}

func (st *mcpState) allow(id string, perMin int) bool {
	st.mu.Lock()
	defer st.mu.Unlock()
	minute := time.Now().Unix() / 60
	v := st.rate[id]
	if v[0] != minute {
		v = [2]int64{minute, 0}
	}
	if v[1] >= int64(perMin) {
		return false
	}
	v[1]++
	st.rate[id] = v
	return true
}

// mcpAuth 校验 Bearer Token；顺带记录最近使用时间（每分钟最多写一次库）
func (s *Server) mcpAuth(r *http.Request, c mcpSettings) (mcpToken, bool) {
	scheme, plain, _ := strings.Cut(r.Header.Get("Authorization"), " ")
	plain = strings.TrimSpace(plain)
	if !strings.EqualFold(scheme, "Bearer") || !strings.HasPrefix(plain, mcpTokenPrefix) || len(plain) > 100 {
		return mcpToken{}, false
	}
	if strings.HasPrefix(plain, oauthAccessPre) { // 浏览器授权（OAuth）发的令牌
		return s.oauthAuth(r, plain, c)
	}
	hash := mcpHash(plain)
	mcpTokMu.Lock()
	defer mcpTokMu.Unlock()
	ts := s.mcpTokens()
	now := time.Now().UnixMilli()
	for i, t := range ts {
		if subtle.ConstantTimeCompare([]byte(t.Hash), []byte(hash)) != 1 {
			continue
		}
		if t.idleExpiresAt(c.IdleExpiryDays) < now {
			return mcpToken{}, false
		}
		ip := clientIP(r)
		if now-t.LastUsedAt > 60000 || t.LastIP != ip {
			ts[i].LastUsedAt, ts[i].LastIP = now, ip
			_ = s.store.SetSetting(settingMCPTokens, ts)
		}
		return t, true
	}
	return mcpToken{}, false
}

// ---------- JSON-RPC ----------

func rpcErr(id any, code int, msg string) map[string]any {
	return map[string]any{"jsonrpc": "2.0", "id": id, "error": map[string]any{"code": code, "message": msg}}
}

func rpcOK(id any, res any) map[string]any {
	return map[string]any{"jsonrpc": "2.0", "id": id, "result": res}
}

// mcpRefuse 现在不让用（没启用、太频繁）：每条请求都带上编号和原因，按 200 发回去。
// 只回 403 / 429 的话，有的客户端一直等到超时，有的说成令牌不对，都看不到原因。
func mcpRefuse(w http.ResponseWriter, body []byte, code int, msg string) {
	var reqs []json.RawMessage
	batch := json.Unmarshal(body, &reqs) == nil
	if !batch {
		if !json.Valid(body) {
			writeJSON(w, 400, rpcErr(nil, code, msg))
			return
		}
		reqs = []json.RawMessage{body}
	}
	var outs []any
	for _, raw := range reqs[:min(len(reqs), 20)] {
		var q struct {
			ID     json.RawMessage `json:"id"`
			Method string          `json:"method"`
		}
		if json.Unmarshal(raw, &q) != nil || q.Method == "" || len(q.ID) == 0 || string(q.ID) == "null" {
			continue // 通知，不用回
		}
		if q.Method == "tools/call" { // 写成工具的结果，模型才看得到
			outs = append(outs, rpcOK(q.ID, mcpFail(msg)))
		} else {
			outs = append(outs, rpcErr(q.ID, code, msg))
		}
	}
	switch {
	case len(outs) == 0:
		w.WriteHeader(http.StatusAccepted)
	case batch:
		writeJSON(w, 200, outs)
	default:
		writeJSON(w, 200, outs[0])
	}
}

// mcpFail 工具没做成：原因写在文字里
func mcpFail(msg string) map[string]any {
	return map[string]any{"content": []any{map[string]any{"type": "text", "text": msg}}, "isError": true}
}

// mcpResult 工具结果：文字部分给模型看；结构化部分按协议只能是对象，插件返回列表、一句话或空值时不带，不然客户端会整条拒收。
func mcpResult(res any) map[string]any {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false) // 命令和文件里的 < > & 原样给模型看，不写成 \u003c
	if err := enc.Encode(res); err != nil {
		return mcpFail("结果没法转成 JSON：" + err.Error())
	}
	b := bytes.TrimSpace(buf.Bytes())
	out := map[string]any{"content": []any{map[string]any{"type": "text", "text": string(b)}}, "isError": false}
	if b[0] == '{' {
		out["structuredContent"] = json.RawMessage(b)
	}
	return out
}

// 支持的协议版本，新的在前；客户端要的不在里面时回最新的
var mcpVersions = []string{"2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"}

// mcpHandle 处理一条消息；通知（没有 id）返回 nil
func (s *Server) mcpHandle(ctx context.Context, raw json.RawMessage, mc *mcpCaller) any {
	var q struct {
		JSONRPC string          `json:"jsonrpc"`
		ID      json.RawMessage `json:"id"`
		Method  string          `json:"method"`
		Params  json.RawMessage `json:"params"`
	}
	if json.Unmarshal(raw, &q) != nil || q.JSONRPC != "2.0" {
		return rpcErr(nil, -32600, "不是合法的 JSON-RPC 2.0 请求")
	}
	if len(q.ID) == 0 || string(q.ID) == "null" {
		return nil // 通知（notifications/initialized 等）或客户端回复，不需要应答
	}
	id := q.ID // 原样还回去：转成数字再写回来，很大的编号会变样，客户端就对不上了
	switch q.Method {
	case "initialize":
		var p struct {
			ProtocolVersion string `json:"protocolVersion"`
		}
		_ = json.Unmarshal(q.Params, &p)
		v := mcpVersions[0]
		for _, x := range mcpVersions {
			if x == p.ProtocolVersion {
				v = x
			}
		}
		return rpcOK(id, map[string]any{
			"protocolVersion": v,
			"capabilities":    map[string]any{"tools": map[string]any{"listChanged": false}},
			"serverInfo":      map[string]any{"name": "nodelux", "title": "Nodelux 服务器监控面板", "version": AppVersion},
			"instructions": "这是 Nodelux 服务器监控面板。先调用 status 看总体情况，再用 servers 列出节点、server 查看单台详情、alerts 查看最近的告警。" +
				"有权限时可以 run_command 在节点上执行命令（超过 30 秒转后台，用 command_output 凭 jobId 查询，不要重复提交）、读写文件（覆盖前自动备份）、修改节点和告警等。" +
				"需要密码时用 secure_input 让管理员在浏览器里填写，不要让管理员把密码发在对话里。字节类数值单位是字节，网速单位是字节/秒，时间是 Unix 毫秒。",
		})
	case "ping":
		return rpcOK(id, map[string]any{})
	case "tools/list":
		return rpcOK(id, map[string]any{"tools": s.mcpVisibleTools(mc.Groups)})
	case "tools/call":
		var p struct {
			Name      string         `json:"name"`
			Arguments map[string]any `json:"arguments"`
		}
		if json.Unmarshal(q.Params, &p) != nil {
			return rpcErr(id, -32602, "参数格式错误")
		}
		res, err := s.mcpCallOp(ctx, mc, p.Name, p.Arguments)
		if err == errUnknownTool {
			return rpcErr(id, -32602, "没有这个工具："+p.Name)
		}
		if err != nil {
			return rpcOK(id, mcpFail(err.Error()))
		}
		return rpcOK(id, mcpResult(res))
	case "resources/list":
		return rpcOK(id, map[string]any{"resources": []any{}})
	case "prompts/list":
		return rpcOK(id, map[string]any{"prompts": []any{}})
	}
	return rpcErr(id, -32601, "不支持的方法："+q.Method)
}

type mcpError string

func (e mcpError) Error() string { return string(e) }

const errUnknownTool = mcpError("unknown tool")

func mcpToolDefs() []any {
	ro := map[string]any{"readOnlyHint": true, "openWorldHint": false}
	obj := func(props map[string]any, req ...string) map[string]any {
		o := map[string]any{"type": "object", "properties": props, "additionalProperties": false}
		if len(req) > 0 {
			o["required"] = req
		}
		return o
	}
	return []any{
		map[string]any{"name": "status", "title": "面板总览", "annotations": ro,
			"description": "面板总体情况：节点总数、在线 / 离线数量、最近 24 小时告警数、面板版本。",
			"inputSchema": obj(map[string]any{})},
		map[string]any{"name": "servers", "title": "节点列表", "annotations": ro,
			"description": "列出节点及当前 CPU、内存、硬盘占用、网速、负载、本月流量和到期天数。可按在线状态、分组名、关键字筛选。",
			"inputSchema": obj(map[string]any{
				"status":  map[string]any{"type": "string", "enum": []string{"all", "online", "offline"}, "description": "默认 all"},
				"group":   map[string]any{"type": "string", "description": "分组名（完全匹配）"},
				"keyword": map[string]any{"type": "string", "description": "按节点名称或标签模糊匹配"},
			})},
		map[string]any{"name": "server", "title": "节点详情", "annotations": ro,
			"description": "单台节点的详细信息：系统、CPU 型号、内存 / 交换、各硬盘、网络累计和连接数、流量周期、诊断信息（负载状态、占用最高的进程等）。",
			"inputSchema": obj(map[string]any{"sid": map[string]any{"type": "string", "description": "节点 ID（servers 返回的 sid）"}}, "sid")},
		map[string]any{"name": "alerts", "title": "告警记录", "annotations": ro,
			"description": "最近的告警 / 通知事件（离线、恢复、资源超限、流量、到期等），按时间倒序。",
			"inputSchema": obj(map[string]any{
				"hours": map[string]any{"type": "integer", "minimum": 1, "maximum": 720, "description": "最近多少小时，默认 24"},
				"limit": map[string]any{"type": "integer", "minimum": 1, "maximum": 200, "description": "最多返回多少条，默认 50"},
			})},
		map[string]any{"name": "groups", "title": "分组", "annotations": ro,
			"description": "节点分组及每组的节点数、在线数。",
			"inputSchema": obj(map[string]any{})},
	}
}

func argStr(a map[string]any, k string) string {
	v, _ := a[k].(string)
	return strings.TrimSpace(v)
}

func argInt(a map[string]any, k string, def, lo, hi int) int {
	v, okV := a[k].(float64)
	if !okV {
		return def
	}
	return max(lo, min(hi, int(v)))
}

func pct(v float64) float64 { return float64(int(v*10+0.5)) / 10 }

// mcpRow 节点的精简信息
func mcpRow(v map[string]any, sid string, live *hub.Live, now time.Time) map[string]any {
	d, _ := v["data"].(map[string]any)
	row := map[string]any{"sid": sid, "name": v["name"], "online": live.Online(now), "group": v["group_name"],
		"tags": d["tags"], "location": d["location"], "expireDays": v["days_until_expiry"]}
	if lo, okL := v["last_online"].(int64); okL && lo > 0 {
		row["lastOnline"] = lo * 1000
	}
	if names := groupsOf(v); len(names) > 1 { // group 只是排第一的那个
		row["groups"] = names
	}
	if ts, okT := v["traffic_stats"].(map[string]any); okT {
		row["traffic"] = map[string]any{"used": ts["used"], "limit": ts["limit"], "ratioPct": ts["ratio"], "status": ts["status"], "nextReset": ts["next_reset"]}
	}
	if live.Online(now) {
		st := live.Stat
		row["cpuPct"] = pct(st.CPU.Multi * 100)
		row["memPct"] = pct(st.Mem.Virtual.UsedPercent)
		if st.DiskSummary != nil {
			row["diskPct"] = pct(st.DiskSummary.UsedPercent)
		}
		row["load"] = st.Load
		row["netInBps"], row["netOutBps"] = st.Net.Delta.In, st.Net.Delta.Out
		row["uptimeSec"] = st.Host.Uptime
		row["os"] = strings.TrimSpace(st.Host.Platform + " " + st.Host.PlatformVersion)
	}
	return row
}

// groupsOf 节点所在的全部分组名；没分组的算在默认分组里
func groupsOf(v map[string]any) []string {
	out := []string{}
	gl, _ := v["groups"].([]map[string]any)
	for _, g := range gl {
		n, _ := g["name"].(string)
		out = append(out, n)
	}
	if n, _ := v["group_name"].(string); len(out) == 0 && n != "" {
		out = append(out, n)
	}
	return out
}

func (s *Server) mcpNodes() ([]map[string]any, map[string]*hub.Live, []string, error) {
	f := s.buildFrame(true, false)
	if f == nil { // 数据库暂时读不到：不能说成一台节点都没有
		return nil, nil, nil, mcpError(dbDownText)
	}
	data, _ := f["data"].(map[string]any)
	order, _ := f["order"].([]string)
	snap := s.hub.Snapshot()
	lives := map[string]*hub.Live{}
	var views []map[string]any
	for _, sid := range order {
		v, _ := data[sid].(map[string]any)
		if v == nil {
			continue
		}
		views = append(views, v)
		if l, okL := snap[sid]; okL {
			lives[sid] = &l
		}
	}
	return views, lives, order, nil
}

func (s *Server) mcpCall(name string, a map[string]any) (any, error) {
	if a == nil {
		a = map[string]any{}
	}
	now, lack := time.Now(), unread()
	switch name {
	case "status":
		views, lives, order, err := s.mcpNodes()
		if err != nil {
			return nil, err
		}
		on := 0
		for i := range views {
			if lives[order[i]].Online(now) {
				on++
			}
		}
		alerts := len(s.eventsSince(now.Add(-24 * time.Hour).Unix()))
		if lack() { // 没读到告警记录：不能说成一条告警都没有
			return nil, mcpError(dbDownText)
		}
		return map[string]any{"panel": s.site().Name, "version": AppVersion, "nodes": len(views), "online": on, "offline": len(views) - on,
			"alerts24h": alerts, "now": now.UnixMilli()}, nil
	case "servers":
		views, lives, order, err := s.mcpNodes()
		if err != nil {
			return nil, err
		}
		want := argStr(a, "status")
		group := safeText(argStr(a, "group")) // 节点数据里的分组名，尖括号、引号已经换成全角
		kw := strings.ToLower(argStr(a, "keyword"))
		rows := []map[string]any{}
		for i, v := range views {
			row := mcpRow(v, order[i], lives[order[i]], now)
			on := row["online"].(bool)
			if (want == "online" && !on) || (want == "offline" && on) {
				continue
			}
			if group != "" && !slices.Contains(groupsOf(v), group) { // 一台节点可以在好几个分组里
				continue
			}
			if kw != "" {
				tb, _ := json.Marshal(row["tags"])
				if name, _ := row["name"].(string); !strings.Contains(strings.ToLower(name), kw) && !strings.Contains(strings.ToLower(string(tb)), kw) {
					continue
				}
			}
			rows = append(rows, row)
		}
		return map[string]any{"count": len(rows), "servers": rows}, nil
	case "server":
		sid := argStr(a, "sid")
		views, lives, order, err := s.mcpNodes()
		if err != nil {
			return nil, err
		}
		for i, v := range views {
			if order[i] != sid {
				continue
			}
			l := lives[sid]
			row := mcpRow(v, sid, l, now)
			row["trafficDetail"] = v["traffic_stats"]
			if l.Online(now) {
				st := l.Stat
				row["cpu"] = map[string]any{"model": st.CPU.Model, "cores": st.CPU.Cores, "logical": st.CPU.CoresLogical, "usagePct": pct(st.CPU.Multi * 100)}
				row["memory"] = map[string]any{"total": st.Mem.Virtual.Total, "used": st.Mem.Virtual.Used, "available": st.Mem.Virtual.Available,
					"swapTotal": st.Mem.Swap.Total, "swapUsed": st.Mem.Swap.Used}
				row["disks"] = st.DisksDisplay
				row["diskSummary"] = st.DiskSummary
				row["network"] = map[string]any{"totalIn": st.Net.Total.In, "totalOut": st.Net.Total.Out, "inBps": st.Net.Delta.In, "outBps": st.Net.Delta.Out,
					"tcp": st.Net.Connections.TCPTotal, "tcpEstablished": st.Net.Connections.TCPEstablished}
				row["host"] = map[string]any{"hostname": st.Host.Hostname, "os": st.Host.OS, "platform": st.Host.Platform, "platformVersion": st.Host.PlatformVersion,
					"kernel": st.Host.KernelVersion, "arch": st.Host.KernelArch, "virtualization": st.Host.VirtualizationSystem, "procs": st.Host.Procs, "bootTime": st.Host.BootTime}
				row["agentVersion"] = st.Version
				if st.Diagnostics != nil {
					row["diagnostics"] = st.Diagnostics
				}
				row["sampledAt"] = l.UpdatedAt
			}
			return row, nil
		}
		return nil, mcpError("找不到节点 " + sid + "，先用 servers 工具查看节点 ID")
	case "alerts":
		hours := argInt(a, "hours", 24, 1, 720)
		limit := argInt(a, "limit", 50, 1, 200)
		evs := s.eventsSince(now.Add(-time.Duration(hours) * time.Hour).Unix())
		if lack() {
			return nil, mcpError(dbDownText)
		}
		sort.SliceStable(evs, func(i, j int) bool { return evs[i].At > evs[j].At })
		out := []map[string]any{}
		for _, e := range evs {
			if len(out) >= limit {
				break
			}
			out = append(out, map[string]any{"at": e.At * 1000, "title": e.Title, "detail": e.Body, "severity": e.Severity, "category": e.Category,
				"phase": e.Phase, "node": e.Node, "mount": e.Mount})
		}
		return map[string]any{"hours": hours, "total": len(evs), "events": out}, nil
	case "groups":
		views, lives, order, err := s.mcpNodes()
		if err != nil {
			return nil, err
		}
		gs, err := s.store.Groups()
		if err != nil {
			return nil, mcpError(dbDownText)
		}
		type cnt struct{ n, on int }
		c := map[string]*cnt{}
		for i, v := range views {
			gl, _ := v["groups"].([]map[string]any)
			for _, g := range gl {
				id, _ := g["id"].(string)
				if c[id] == nil {
					c[id] = &cnt{}
				}
				c[id].n++
				if lives[order[i]].Online(now) {
					c[id].on++
				}
			}
		}
		out := []map[string]any{}
		for _, g := range gs {
			x := c[g.ID]
			if x == nil {
				x = &cnt{}
			}
			out = append(out, map[string]any{"id": g.ID, "name": g.Name, "nodes": x.n, "online": x.on})
		}
		return map[string]any{"groups": out}, nil
	}
	return nil, errUnknownTool
}
