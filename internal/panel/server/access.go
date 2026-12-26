package server

// 站点访问控制：公开 / 口令 / 严格私有；访客口令、临时访问令牌、单节点分享链接；后台会话管理。

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"errors"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
)

const (
	guestCookie = "nodelux_guest"
	shareCookie = "nodelux_share" // 每台节点一个：nodelux_share_<节点哈希>，打开另一台的分享链接不会顶掉前一台
	siteSID     = "__site__"
)

type accessConf struct {
	Mode       string `json:"mode"`       // public | passphrase | private
	Passphrase string `json:"passphrase"` // 加密保存
	Secret     string `json:"secret"`     // 访客 Cookie 签名密钥；改口令 / 一键收回时更换
	GuestTTL   int    `json:"guestTtl"`
	failed     bool   // 这次没读出设置，先按严格私有处理，不能存回去
}

var (
	accMu    sync.Mutex
	accCache *accessConf
)

func (s *Server) accessConf() accessConf {
	accMu.Lock()
	defer accMu.Unlock()
	if accCache == nil {
		c := accessConf{Mode: "public", GuestTTL: 86400}
		if found, err := s.store.GetSetting("access.control", &c); err != nil { // 读不出来时按严格私有处理，下次再读
			return accessConf{Mode: "private", GuestTTL: 86400, failed: !found}
		}
		if c.Secret == "" {
			c.Secret = randHex(32)
			_ = s.store.SetSetting("access.control", c)
		}
		accCache = &c
	}
	return *accCache
}

func (s *Server) saveAccess(c accessConf) error {
	if c.failed {
		return errors.New("访问设置暂时读不出来")
	}
	if c.Secret == "" {
		c.Secret = randHex(32)
	}
	accMu.Lock()
	defer accMu.Unlock()
	if err := s.store.SetSetting("access.control", c); err != nil {
		return err
	}
	accCache = &c
	return nil
}

func (s *Server) passphrase(c accessConf) string {
	if c.Passphrase == "" {
		return ""
	}
	p, err := s.unseal(c.Passphrase)
	if err != nil {
		return ""
	}
	return p
}

// ---------- 访客 Cookie：kind.exp.sig ----------

func signGuest(secret, kind string, exp int64) string {
	body := kind + "." + strconv.FormatInt(exp, 10)
	m := hmac.New(sha256.New, []byte(secret))
	m.Write([]byte(body))
	return body + "." + hex.EncodeToString(m.Sum(nil))
}

func (s *Server) setGuest(w http.ResponseWriter, r *http.Request, kind string, exp int64) {
	c := s.accessConf()
	http.SetCookie(w, &http.Cookie{Name: guestCookie, Value: signGuest(c.Secret, kind, exp), Path: "/",
		Expires: time.Unix(exp, 0), HttpOnly: true, Secure: cookieSecure(r), SameSite: http.SameSiteLaxMode})
}

// guestOK 访客 Cookie 是否有效："p" 口令登录（仅口令模式）；"t-<id>" 临时访问令牌（仍需生效中）。
// 严格私有模式只认登录的管理员。
func (s *Server) guestOK(r *http.Request, c accessConf) bool {
	ck, err := r.Cookie(guestCookie)
	if err != nil || c.Mode == "private" {
		return false
	}
	parts := strings.Split(ck.Value, ".")
	if len(parts) != 3 {
		return false
	}
	exp, _ := strconv.ParseInt(parts[1], 10, 64)
	if exp < time.Now().Unix() || subtle.ConstantTimeCompare([]byte(signGuest(c.Secret, parts[0], exp)), []byte(ck.Value)) != 1 {
		return false
	}
	if parts[0] == "p" {
		return c.Mode == "passphrase"
	}
	if id, okT := strings.CutPrefix(parts[0], "t-"); okT {
		t, err := s.shareByID(id)
		return err == nil && t.SID == siteSID && t.status() == "active"
	}
	return false
}

// ---------- 分享令牌 ----------

type shareToken struct {
	ID, SID, Token, Remark                      string
	CreatedAt, ExpiresAt, RevokedAt, LastAccess int64
	Count                                       int
}

func (t shareToken) status() string {
	switch {
	case t.RevokedAt > 0:
		return "revoked"
	case t.ExpiresAt <= time.Now().Unix():
		return "expired"
	}
	return "active"
}

const shareCols = `id,sid,token,remark,created_at,expires_at,revoked_at,last_access_at,access_count`

func scanShare(sc interface{ Scan(...any) error }) (shareToken, error) {
	var t shareToken
	err := sc.Scan(&t.ID, &t.SID, &t.Token, &t.Remark, &t.CreatedAt, &t.ExpiresAt, &t.RevokedAt, &t.LastAccess, &t.Count)
	return t, err
}

func (s *Server) shareByID(id string) (shareToken, error) {
	return scanShare(s.store.DB.QueryRow(`SELECT `+shareCols+` FROM share_tokens WHERE id=?`, id))
}

func (s *Server) shareByToken(tok string) (shareToken, error) {
	return scanShare(s.store.DB.QueryRow(`SELECT `+shareCols+` FROM share_tokens WHERE token=?`, tok))
}

func maskIP(ip string) string {
	p := net.ParseIP(ip)
	if p == nil {
		return ""
	}
	if v4 := p.To4(); v4 != nil {
		return strconv.Itoa(int(v4[0])) + "." + strconv.Itoa(int(v4[1])) + ".*.*"
	}
	g := strings.Split(p.String(), ":")
	if len(g) > 2 {
		return g[0] + ":" + g[1] + ":*"
	}
	return "*"
}

func (s *Server) logShare(r *http.Request, t shareToken) {
	now := time.Now().Unix()
	_, _ = s.store.DB.Exec(`UPDATE share_tokens SET access_count=access_count+1, last_access_at=? WHERE id=?`, now, t.ID)
	_, _ = s.store.DB.Exec(`INSERT INTO share_access_logs(token_id,accessed_at,ip_masked,path,referer,ua) VALUES(?,?,?,?,?,?)`,
		t.ID, now, maskIP(clientIP(r)), truncate(r.URL.Path, 200), truncate(r.Referer(), 200), truncate(r.UserAgent(), 300))
	_, _ = s.store.DB.Exec(`DELETE FROM share_access_logs WHERE token_id=? AND id NOT IN (SELECT id FROM share_access_logs WHERE token_id=? ORDER BY id DESC LIMIT 500)`, t.ID, t.ID)
}

func (s *Server) shareURL(r *http.Request, t shareToken) string {
	base := origin(r)
	if c := s.splitConf(); c.Enabled && c.PublicDomain != "" { // 前后台分开域名时用前台的，不把后台地址发出去
		base = "https://" + c.PublicDomain
	}
	if t.SID == siteSID {
		return base + "/access/token?share_token=" + url.QueryEscape(t.Token)
	}
	return base + "/stats/" + url.PathEscape(t.SID) + "/?share_token=" + url.QueryEscape(t.Token)
}

func (s *Server) shareView(r *http.Request, t shareToken) map[string]any {
	ms := func(v int64) any {
		if v == 0 {
			return nil
		}
		return v * 1000
	}
	return map[string]any{"id": t.ID, "sid": t.SID, "tokenValue": t.Token, "shareUrl": s.shareURL(r, t), "remark": t.Remark,
		"createdAt": ms(t.CreatedAt), "expiresAt": ms(t.ExpiresAt), "revokedAt": ms(t.RevokedAt), "status": t.status(),
		"blocked": s.shareBlocked(t), "accessCount": t.Count, "lastAccessAt": ms(t.LastAccess)}
}

// shareBlocked 链接没过期也没撤销，但现在打不开的原因：disabled 节点停用着，private 严格私有；能打开时为空。
func (s *Server) shareBlocked(t shareToken) string {
	if t.status() != "active" {
		return ""
	}
	if t.SID != siteSID {
		v, err := s.store.Server(t.SID)
		if err != nil {
			s.log.Error("share link node", "err", err)
		} else if v.Status == 0 {
			return "disabled"
		}
	}
	if s.accessConf().Mode == "private" {
		return "private"
	}
	return ""
}

// detailSID 节点详情页和它的数据接口对应哪台节点；不是这类地址时为空。
func detailSID(p string) string {
	for _, pre := range []string{"/stats/", "/api/stats/", "/ws/stats/", "/api/servers/"} {
		rest, okP := strings.CutPrefix(p, pre)
		if !okP {
			continue
		}
		sid, more, _ := strings.Cut(rest, "/")
		if pre == "/api/servers/" && more == "" { // /api/servers/billing 这类不属于某一台
			return ""
		}
		return sid
	}
	return ""
}

func shareCookieName(sid string) string {
	h := sha256.Sum256([]byte("share:" + sid))
	return shareCookie + "_" + hex.EncodeToString(h[:6])
}

// sharedNode 访客凭有效的分享链接可以看这台节点。严格私有模式下分享链接一律无效。
func (s *Server) sharedNode(r *http.Request, sid string) bool {
	if sid == "" || sid == siteSID || s.accessConf().Mode == "private" {
		return false
	}
	if l, ok := r.Context().Value(sharedKey{}).([]string); ok { // 已经查过，见 cached
		return slices.Contains(l, sid)
	}
	toks := []string{r.URL.Query().Get("share_token")}
	for _, n := range []string{shareCookieName(sid), shareCookie} {
		if ck, err := r.Cookie(n); err == nil {
			toks = append(toks, ck.Value)
		}
	}
	for _, tok := range toks {
		if tok == "" {
			continue
		}
		if t, err := s.shareByToken(tok); err == nil && t.SID == sid && t.status() == "active" {
			return true
		}
	}
	return false
}

type sharedKey struct{}

// sharedSIDs 这次请求凭有效的分享链接能看的节点，按编号排好；数据库读不到时返回错误。
func (s *Server) sharedSIDs(r *http.Request) ([]string, error) {
	out := []string{}
	if s.accessConf().Mode == "private" {
		return out, nil
	}
	type cand struct{ name, tok string } // name 为空是地址里带的
	var cs []cand
	if tok := r.URL.Query().Get("share_token"); tok != "" {
		cs = append(cs, cand{"", tok})
	}
	for _, ck := range r.Cookies() {
		if (ck.Name == shareCookie || strings.HasPrefix(ck.Name, shareCookie+"_")) && ck.Value != "" && len(cs) < 20 {
			cs = append(cs, cand{ck.Name, ck.Value})
		}
	}
	for _, c := range cs {
		t, err := s.shareByToken(c.tok)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return nil, err
		}
		if t.SID != siteSID && t.status() == "active" && (c.name == "" || c.name == shareCookie || c.name == shareCookieName(t.SID)) {
			out = append(out, t.SID)
		}
	}
	slices.Sort(out)
	return slices.Compact(out), nil
}

// hasShare 带着至少一个有效的分享链接。
func (s *Server) hasShare(r *http.Request) bool {
	n := 0
	for _, ck := range r.Cookies() {
		if ck.Name != shareCookie && !strings.HasPrefix(ck.Name, shareCookie+"_") {
			continue
		}
		if n++; n > 20 {
			break
		}
		if t, err := s.shareByToken(ck.Value); err == nil && s.sharedNode(r, t.SID) {
			return true
		}
	}
	return false
}

// shareAllows 单节点分享：只放行该节点详情页和它自己的数据接口。
func (s *Server) shareAllows(r *http.Request) bool {
	p := r.URL.Path
	if sid := detailSID(p); sid != "" {
		return s.sharedNode(r, sid)
	}
	switch {
	case p == "/api/monitor/data" || p == "/api/monitor/targets":
		return s.sharedNode(r, r.URL.Query().Get("node_id"))
	case p == "/api/monitor/batch-network-summary": // 接口里再按节点筛一遍
		return s.hasShare(r)
	case strings.HasPrefix(p, "/api/exchange/") || p == "/api/wallpaper-proxy":
		return s.hasShare(r)
	}
	return false
}

// ---------- 入口拦截 ----------

var gateOpen = []string{"/admin", "/api/admin/", "/login", "/logout", "/verify-2fa", "/send-login-path", "/status", "/health",
	"/me", "/api/inbound/", "/_plugin/", "/plugin-ui-sdk/", "/api/db/restore-status",
	"/api/agent/", "/nodelux/", "/_nlx/", "/img/", "/bgsvg/", "/favicon.ico", "/manifest.json",
	"/access/", "/api/site-access/", "/media/", "/api/public/bootstrap", "/api/version",
	"/api/auth/refresh", "/api/captcha/", "/vendor/", "/github/", "/mcp", "/theme-assets/", "/_t/", "/_theme-sdk/", "/globe/", "/oauth/",
	"/secure-input/", // 页面自己会要求登录
	"/.well-known/oauth-protected-resource", "/.well-known/oauth-authorization-server"}

func isPagePath(p string) bool {
	if p == "/" || p == "/network-quality" || p == "/theme/orbit" || strings.HasPrefix(p, "/service-status") || strings.HasPrefix(p, "/go/") {
		return true
	}
	if rest, okS := strings.CutPrefix(p, "/stats/"); okS {
		rest = strings.TrimSuffix(rest, "/")
		return rest != "" && !strings.Contains(rest, "/")
	}
	return false
}

func (s *Server) accessGate(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := r.URL.Path
		for _, o := range gateOpen {
			if p == o || strings.HasPrefix(p, o) && (strings.HasSuffix(o, "/") || strings.HasPrefix(p, o+"/") || strings.HasPrefix(p, o+"?")) {
				h.ServeHTTP(w, r)
				return
			}
		}
		if e := GetLoginEntry(s.store); e.Enabled && e.Path != "" && p == e.Path {
			h.ServeHTTP(w, r)
			return
		}
		c := s.accessConf()
		// 分享链接：带 share_token 进入节点详情页时记下 Cookie
		if tok := r.URL.Query().Get("share_token"); tok != "" && strings.HasPrefix(p, "/stats/") {
			if t, err := s.shareByToken(tok); err == nil && t.SID == detailSID(p) && s.sharedNode(r, t.SID) {
				http.SetCookie(w, &http.Cookie{Name: shareCookieName(t.SID), Value: t.Token, Path: "/", Expires: time.Unix(t.ExpiresAt, 0),
					HttpOnly: true, Secure: cookieSecure(r), SameSite: http.SameSiteLaxMode})
				s.logShare(r, t)
				h.ServeHTTP(w, r)
				return
			}
		}
		unsure := func() bool { // 数据库暂时读不到，不知道登录了没有：不能当成没权限
			_, err := s.session(r)
			if err != nil {
				dbDown(w, r)
			}
			return err != nil
		}
		if s.adminOnly(p) && s.currentSession(r) == nil && (s.accessOpen(r, c) || s.shareAllows(r)) { // 分享链接也看不到仅管理员的内容
			if unsure() {
				return
			}
			if isPagePath(p) && r.Method == http.MethodGet {
				http.Redirect(w, r, "/", http.StatusFound)
			} else {
				fail(w, 403, "NAV_ADMIN_ONLY", "这项内容只对管理员开放")
			}
			return
		}
		if s.mayView(r, c) {
			h.ServeHTTP(w, r)
			return
		}
		if unsure() {
			return
		}
		s.deny(w, r, c)
	})
}

// mayView 按现在的访问设置能不能看这个地址（进站检查、实时连接的复查共用）。
func (s *Server) mayView(r *http.Request, c accessConf) bool {
	return s.accessOpen(r, c) && !s.detailHidden(r.URL.Path) || s.currentSession(r) != nil || s.shareAllows(r)
}

// detailHidden 公开 / 口令模式下，个性化里关闭了"访客查看节点详情"时，节点详情只能凭分享链接看。
func (s *Server) detailHidden(p string) bool {
	return detailSID(p) != "" && !s.guestVisible("nodeDetail")
}

// accessOpen 访客已经能进站（公开模式，或已通过口令）。
func (s *Server) accessOpen(r *http.Request, c accessConf) bool {
	return c.Mode == "public" || s.guestOK(r, c)
}

// adminOnly 个性化里设为「仅管理员」的页面和它们的数据接口。
func (s *Server) adminOnly(p string) bool {
	page, tab := "", "" // 前台页面 / 节点详情里的标签
	switch {
	case p == "/network-quality" || p == "/api/network-quality/overview" || p == "/api/network-quality/nodes-overview" || strings.HasPrefix(p, "/api/network-quality/target/"):
		page = "network-quality"
	case strings.HasPrefix(p, "/service-status") || strings.HasPrefix(p, "/api/service-status"):
		page = "service-status"
	case p == "/theme/orbit":
		page = "showcase"
	case p == "/api/monitor/data" || p == "/api/monitor/targets":
		tab = "network-quality"
	case !strings.HasPrefix(p, "/api/servers/"):
		return false
	case strings.HasSuffix(p, "/mtr/snapshots/board"):
		tab = "mtr-monitor"
	case strings.HasSuffix(p, "/ip-info") || strings.HasSuffix(p, "/streaming-unlock"):
		tab = "ip-info"
	default:
		return false
	}
	if tab != "" {
		return nodeTabMode(s.personalization(), tab) == "admin"
	}
	return mm(mm(mm(s.personalization()["navigation"])["public"])["items"])[page] == "admin"
}

// nodeTabMode 节点详情的标签给谁看：all 所有人 / admin 仅管理员 / hidden 不显示入口（直链仍可看）。
func nodeTabMode(p map[string]any, id string) string {
	if m, _ := mm(mm(mm(p["navigation"])["node"])["items"])[id].(string); m != "" {
		return m
	}
	if id == "mtr-monitor" {
		return "admin"
	}
	return "all"
}

func (s *Server) deny(w http.ResponseWriter, r *http.Request, c accessConf) {
	p := r.URL.Path
	if s.accessOpen(r, c) { // 已经能进站（口令也输对了），只因节点详情对访客关闭
		if isPagePath(p) && r.Method == http.MethodGet {
			http.Redirect(w, r, "/", http.StatusFound)
			return
		}
		fail(w, 403, "GUEST_DETAIL_HIDDEN", "节点详情不对访客开放")
		return
	}
	if isPagePath(p) && r.Method == http.MethodGet {
		if c.Mode == "passphrase" {
			q := r.URL.Query()
			q.Del("share_token")
			ret := p
			if e := q.Encode(); e != "" {
				ret += "?" + e
			}
			http.Redirect(w, r, "/access/passphrase?return="+url.QueryEscape(ret), http.StatusFound)
			return
		}
		http.Redirect(w, r, "/login", http.StatusFound)
		return
	}
	if c.Mode == "passphrase" {
		fail(w, 401, "PASSPHRASE_REQUIRED", "需要输入站点口令")
		return
	}
	fail(w, 403, "PRIVATE_MODE", "站点已设为私有，请登录后访问")
}

func safeReturn(v string) string {
	if !strings.HasPrefix(v, "/") || strings.HasPrefix(v, "//") || strings.Contains(v, "\\") || // 浏览器把反斜杠当斜杠
		strings.ContainsFunc(v, unicode.IsControl) || // 浏览器会忽略制表符、换行，"/<Tab>/x.com" 等于 "//x.com"
		strings.HasPrefix(v, "/access/") {
		return "/"
	}
	return v
}

// ---------- 路由 ----------

func (s *Server) accessRoutes(m *http.ServeMux, a func(string, http.HandlerFunc)) {
	m.HandleFunc("GET /access/passphrase", func(w http.ResponseWriter, r *http.Request) {
		if s.currentSession(r) != nil { // 访客总能打开口令页；已登录直接回去
			http.Redirect(w, r, safeReturn(r.URL.Query().Get("return")), http.StatusFound)
			return
		}
		s.pagePublic(w, r)
	})
	m.HandleFunc("GET /access/token", func(w http.ResponseWriter, r *http.Request) {
		t, err := s.shareByToken(r.URL.Query().Get("share_token"))
		if err != nil || t.SID != siteSID || t.status() != "active" {
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
			w.WriteHeader(403)
			_, _ = w.Write([]byte("访问链接无效、已过期或已被撤销"))
			return
		}
		c := s.accessConf()
		if c.Mode == "private" {
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
			w.WriteHeader(403)
			_, _ = w.Write([]byte("站点现在是严格私有模式，只有管理员登录后才能查看"))
			return
		}
		exp := time.Now().Unix() + int64(c.GuestTTL)
		if t.ExpiresAt < exp {
			exp = t.ExpiresAt
		}
		s.setGuest(w, r, "t-"+t.ID, exp)
		s.logShare(r, t)
		http.Redirect(w, r, "/", http.StatusFound)
	})
	m.HandleFunc("POST /api/site-access/validate-passphrase", func(w http.ResponseWriter, r *http.Request) {
		ip := "pass:" + clientIP(r)
		if !s.loginLimit.take(ip, loginMax) {
			fail(w, 429, "TOO_MANY_ATTEMPTS", "尝试次数过多，请 10 分钟后再试")
			return
		}
		var b struct{ Passphrase, ReturnTo string }
		_ = readJSON(r, &b)
		c := s.accessConf()
		want := s.passphrase(c)
		if c.Mode == "passphrase" && want == "" { // 换过 data/ssh.key，存着的口令解不开
			s.loginLimit.refund(ip)
			fail(w, 409, "PASSPHRASE_UNREADABLE", "站点口令读不出来，请联系管理员重新设置")
			return
		}
		if c.Mode != "passphrase" {
			s.loginLimit.refund(ip)
			ok(w, map[string]any{"returnTo": safeReturn(b.ReturnTo)})
			return
		}
		shared := s.spoofable(r, clientIP(r)) // 转发头里的来源地址能伪造，换着假地址猜口令的，全站合计限次
		if shared && !s.loginLimit.take(passFwd, fwdMax) {
			s.loginLimit.refund(ip)
			fail(w, 429, "TOO_MANY_ATTEMPTS", "尝试次数过多，请 10 分钟后再试")
			return
		}
		if subtle.ConstantTimeCompare([]byte(strings.TrimSpace(b.Passphrase)), []byte(want)) != 1 {
			fail(w, 401, "PASSPHRASE_INVALID", "口令错误")
			return
		}
		if shared {
			s.loginLimit.refund(passFwd)
		}
		s.loginLimit.reset(ip)
		s.setGuest(w, r, "p", time.Now().Unix()+int64(c.GuestTTL))
		ok(w, map[string]any{"returnTo": safeReturn(b.ReturnTo)})
	})

	view := func() map[string]any {
		c := s.accessConf()
		p := s.passphrase(c)
		return map[string]any{"mode": c.Mode, "guestSessionTtlSec": c.GuestTTL, "hasPassphrase": p != "", "currentPassphrase": p,
			"passphraseUnreadable": p == "" && c.Passphrase != ""}
	}
	a("GET /api/admin/v1/access-control", func(w http.ResponseWriter, r *http.Request) { ok(w, view()) })
	a("POST /api/admin/v1/access-control/mode", func(w http.ResponseWriter, r *http.Request) {
		var b struct{ Mode string }
		_ = readJSON(r, &b)
		defer editing("access.control")()
		c := s.accessConf()
		switch b.Mode {
		case "public", "private":
		case "passphrase":
			if s.passphrase(c) == "" {
				fail(w, 400, "PASSPHRASE_NOT_SET", "请先设置站点口令")
				return
			}
		default:
			fail(w, 400, "INVALID_MODE", "访问模式无效")
			return
		}
		old := c.Mode
		c.Mode = b.Mode
		if err := s.saveAccess(c); err != nil {
			fail(w, 500, "SAVE_FAILED", "保存失败", err)
			return
		}
		s.audit(r, "access_mode_changed", map[string]any{"from": old, "to": b.Mode})
		okMsg(w, "已保存", view())
	})
	a("POST /api/admin/v1/access-control/passphrase", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			Passphrase string
			Enable     bool // 同时切到口令模式
		}
		_ = readJSON(r, &b)
		p := strings.TrimSpace(b.Passphrase)
		if n := len([]rune(p)); n < 4 || n > 64 {
			fail(w, 400, "INVALID_PASSPHRASE", "口令需为 4–64 个字符")
			return
		}
		sealed, err := s.seal(p)
		if err != nil {
			fail(w, 500, "SAVE_FAILED", "保存失败", err)
			return
		}
		defer editing("access.control")()
		c := s.accessConf()
		old := c.Mode
		c.Passphrase, c.Secret = sealed, randHex(32) // 换口令后，旧口令登录的访客需重新输入
		if b.Enable {
			c.Mode = "passphrase"
		}
		if err := s.saveAccess(c); err != nil {
			fail(w, 500, "SAVE_FAILED", "保存失败", err)
			return
		}
		s.audit(r, "access_passphrase_changed", nil)
		if c.Mode != old {
			s.audit(r, "access_mode_changed", map[string]any{"from": old, "to": c.Mode})
		}
		okMsg(w, "站点口令已保存", view())
	})
	a("DELETE /api/admin/v1/access-control/passphrase", func(w http.ResponseWriter, r *http.Request) {
		defer editing("access.control")()
		c := s.accessConf()
		if c.Mode == "passphrase" {
			fail(w, 400, "PASSPHRASE_IN_USE", "当前是口令模式，请先切换访问模式再清除口令")
			return
		}
		c.Passphrase, c.Secret = "", randHex(32)
		if err := s.saveAccess(c); err != nil {
			fail(w, 500, "SAVE_FAILED", "保存失败", err)
			return
		}
		s.audit(r, "access_passphrase_cleared", nil)
		okMsg(w, "站点口令已清除", view())
	})
	a("POST /api/admin/v1/access-control/tokens", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			ExpiresInSec int
			Remark       string
		}
		_ = readJSON(r, &b)
		t, msg := s.createShare(siteSID, b.ExpiresInSec, b.Remark)
		if msg != "" {
			fail(w, 400, "INVALID_REQUEST", msg)
			return
		}
		s.audit(r, "site_token_created", map[string]any{"id": t.ID, "expiresAt": t.ExpiresAt})
		okMsg(w, "临时访问令牌已生成", s.shareView(r, t))
	})

	// 分享链接
	a("GET /api/admin/v1/stats-share-tokens", func(w http.ResponseWriter, r *http.Request) {
		st := r.URL.Query().Get("status")
		rows, err := s.store.DB.Query(`SELECT ` + shareCols + ` FROM share_tokens ORDER BY created_at DESC LIMIT 500`)
		if err != nil {
			fail(w, 500, "DB_ERROR", "读取失败", err)
			return
		}
		var list []shareToken
		for rows.Next() {
			if t, err := scanShare(rows); err == nil && (st == "" || st == "all" || t.status() == st) {
				list = append(list, t)
			}
		}
		rows.Close()
		items := []map[string]any{}
		for _, t := range list {
			items = append(items, s.shareView(r, t))
		}
		ok(w, map[string]any{"items": items, "total": len(items), "page": 1, "pageSize": len(items)})
	})
	a("POST /api/admin/v1/stats-share-tokens", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			SID          string
			ExpiresInSec int
			Remark       string
		}
		_ = readJSON(r, &b)
		if _, err := s.store.Server(b.SID); err != nil || b.SID == siteSID {
			fail(w, 400, "INVALID_SID", "选择要分享的节点")
			return
		}
		t, msg := s.createShare(b.SID, b.ExpiresInSec, b.Remark)
		if msg != "" {
			fail(w, 400, "INVALID_REQUEST", msg)
			return
		}
		s.audit(r, "share_link_created", map[string]any{"id": t.ID, "sid": t.SID, "expiresAt": t.ExpiresAt})
		okMsg(w, "分享链接已创建", s.shareView(r, t))
	})
	a("POST /api/admin/v1/stats-share-tokens/{id}/actions/revoke", func(w http.ResponseWriter, r *http.Request) {
		t, err := s.shareByID(r.PathValue("id"))
		if err != nil {
			goneOrUnread(w, !errors.Is(err, sql.ErrNoRows), "分享链接不存在")
			return
		}
		if t.RevokedAt == 0 {
			t.RevokedAt = time.Now().Unix()
			if _, err := s.store.DB.Exec(`UPDATE share_tokens SET revoked_at=? WHERE id=?`, t.RevokedAt, t.ID); saveFailed(w, err) {
				return
			}
			s.audit(r, "share_link_revoked", map[string]any{"id": t.ID, "sid": t.SID})
		}
		okMsg(w, "已撤销", s.shareView(r, t))
	})
	a("GET /api/admin/v1/stats-share-tokens/{id}/access-logs", func(w http.ResponseWriter, r *http.Request) {
		rows, err := s.store.DB.Query(`SELECT id,accessed_at,ip_masked,path,referer,ua FROM share_access_logs WHERE token_id=? ORDER BY id DESC LIMIT 100`, r.PathValue("id"))
		if err != nil {
			fail(w, 500, "DB_ERROR", "读取失败", err)
			return
		}
		defer rows.Close()
		items := []map[string]any{}
		for rows.Next() {
			var id, at int64
			var ip, p, ref, ua string
			if rows.Scan(&id, &at, &ip, &p, &ref, &ua) == nil {
				items = append(items, map[string]any{"id": id, "accessedAt": at * 1000, "ipMasked": ip, "path": p, "referer": ref, "userAgent": ua, "ua": ua})
			}
		}
		ok(w, map[string]any{"items": items, "total": len(items)})
	})

	// 后台会话
	sessHash := func(id string) string { h := sha256.Sum256([]byte("sess:" + id)); return hex.EncodeToString(h[:12]) }
	a("GET /api/admin/v1/security/sessions", func(w http.ResponseWriter, r *http.Request) {
		cur := s.currentSession(r)
		list, err := s.store.ListSessions()
		if lacking(w, func() bool { return err != nil }) {
			return
		}
		out := []map[string]any{}
		for _, v := range list {
			out = append(out, map[string]any{"sessionId": sessHash(v.ID), "ip": v.IP, "userAgent": v.UA, "createdAt": v.CreatedAt * 1000,
				"expiresAt": v.ExpiresAt * 1000, "current": cur != nil && cur.ID == v.ID, "remembered": v.ExpiresAt-v.CreatedAt > 2*86400})
		}
		var cid any
		if cur != nil {
			cid = sessHash(cur.ID)
		}
		ok(w, map[string]any{"sessions": out, "currentSessionId": cid})
	})
	a("POST /api/admin/v1/security/sessions/{id}/revoke", func(w http.ResponseWriter, r *http.Request) {
		cur := s.currentSession(r)
		list, err := s.store.ListSessions()
		if lacking(w, func() bool { return err != nil }) {
			return
		}
		for _, v := range list {
			if sessHash(v.ID) == r.PathValue("id") {
				if saveFailed(w, s.store.DeleteSession(v.ID)) {
					return
				}
				s.dropSessionSecrets(v.ID + "|")
				self := cur != nil && cur.ID == v.ID
				s.audit(r, "session_revoked", map[string]any{"ip": v.IP, "self": self})
				okMsg(w, "已踢出该会话", map[string]any{"currentRevoked": self})
				return
			}
		}
		fail(w, 404, "NOT_FOUND", "会话不存在或已失效")
	})
	choices := []map[string]any{
		{"key": "sessions", "label": "后台登录会话", "note": "其他浏览器和设备上的后台登录", "checked": true},
		{"key": "guest", "label": "访客口令登录", "note": "已输入站点口令的访客需要重新输入", "checked": true},
		{"key": "shareLinks", "label": "分享链接与临时访问令牌", "note": "所有生效中的链接立即作废", "checked": true},
		{"key": "sshSessions", "label": "临时 SSH 认证", "note": "终端里临时填写的 SSH 密码 / 私钥，以及打开的文件管理连接", "checked": true},
		{"key": "mcp", "label": "远程 MCP", "note": "所有 MCP Token 和浏览器授权立即作废，正在执行的命令一起取消", "checked": true},
	}
	a("GET /api/admin/v1/security/revoke-all", func(w http.ResponseWriter, r *http.Request) { ok(w, map[string]any{"choices": choices}) })
	a("POST /api/admin/v1/security/revoke-all", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			Items       []string
			KeepCurrent bool
		}
		_ = readJSON(r, &b)
		cur := s.currentSession(r)
		kept := true
		res := []map[string]any{}
		for _, ch := range choices {
			k := ch["key"].(string)
			want := false
			for _, x := range b.Items {
				want = want || x == k
			}
			if !want {
				continue
			}
			okI := true
			switch k {
			case "sessions":
				list, err := s.store.ListSessions()
				okI = err == nil
				for _, v := range list {
					if b.KeepCurrent && cur != nil && v.ID == cur.ID {
						continue
					}
					okI = s.store.DeleteSession(v.ID) == nil && okI
					s.dropSessionSecrets(v.ID + "|")
				}
				if !b.KeepCurrent {
					kept = false
					clearSessionCookie(w, r)
				}
			case "guest":
				unlock := editing("access.control")
				c := s.accessConf()
				c.Secret = randHex(32)
				okI = s.saveAccess(c) == nil
				unlock()
			case "shareLinks":
				_, err := s.store.DB.Exec(`UPDATE share_tokens SET revoked_at=? WHERE revoked_at=0`, time.Now().Unix())
				okI = err == nil
			case "mcp":
				okI = s.mcpRevokeAll()
			case "sshSessions":
				keep := ""
				if b.KeepCurrent && cur != nil {
					keep = cur.ID + "|"
				}
				s.dropSessionSecretsExcept(keep)
			}
			res = append(res, map[string]any{"key": k, "label": ch["label"], "ok": okI})
		}
		s.audit(r, "revoke_all", map[string]any{"items": b.Items, "keepCurrent": b.KeepCurrent})
		okMsg(w, "已收回所选权限", map[string]any{"items": res, "kept": kept})
	})
}

func (s *Server) createShare(sid string, sec int, remark string) (shareToken, string) {
	if sec < 300 || sec > 30*86400 {
		return shareToken{}, "有效期范围 5 分钟至 30 天"
	}
	remark = strings.TrimSpace(remark)
	if len([]rune(remark)) > 120 {
		return shareToken{}, "备注不超过 120 个字"
	}
	now := time.Now().Unix()
	t := shareToken{ID: randHex(8), SID: sid, Token: randHex(24), Remark: remark, CreatedAt: now, ExpiresAt: now + int64(sec)}
	if _, err := s.store.DB.Exec(`INSERT INTO share_tokens(id,sid,token,remark,created_at,expires_at) VALUES(?,?,?,?,?,?)`,
		t.ID, t.SID, t.Token, t.Remark, t.CreatedAt, t.ExpiresAt); err != nil {
		return shareToken{}, saveText("保存失败", err)
	}
	return t, ""
}

// dropSessionSecrets 清掉某个会话（前缀 "会话ID|"）的临时 SSH 认证和文件管理连接。
func (s *Server) dropSessionSecrets(prefix string) {
	sessCredMu.Lock()
	for k, c := range sessCreds {
		if strings.HasPrefix(k, prefix) {
			c.auth.wipe()
			delete(sessCreds, k)
		}
	}
	sessCredMu.Unlock()
	closeSFTP(func(k string, _ *sftpConn) bool { return strings.HasPrefix(k, prefix) })
}

// dropSessionSecretsExcept 清掉全部，keep 前缀（当前会话）除外；keep 为空即全部清掉。
func (s *Server) dropSessionSecretsExcept(keep string) {
	sessCredMu.Lock()
	for k, c := range sessCreds {
		if keep == "" || !strings.HasPrefix(k, keep) {
			c.auth.wipe()
			delete(sessCreds, k)
		}
	}
	sessCredMu.Unlock()
	closeSFTP(func(k string, _ *sftpConn) bool { return keep == "" || !strings.HasPrefix(k, keep) })
}
