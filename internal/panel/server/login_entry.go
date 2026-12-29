package server

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base32"
	"encoding/hex"
	"net/http"
	"regexp"
	"strings"
	"time"

	"nodelux/internal/panel/store"
)

// 动态登录入口：开启后 /login 只显示"访问受限"页，真正的登录表单只在随机/自定义路径下出现；
// 登录接口本身也要求先经过这个入口（浏览器拿到入口凭证 Cookie），光藏页面挡不住直接请求接口。

type LoginEntry struct {
	Enabled bool   `json:"enabled"`
	Path    string `json:"path"`
	Changed int64  `json:"changed"`
	Secret  string `json:"secret"`
}

const entryCookie = "nlx_entry"

var entryPathRe = regexp.MustCompile(`^/[A-Za-z0-9_-]{4,49}$`)

var entryReserved = map[string]bool{"login": true, "admin": true, "api": true, "stats": true, "assets": true, "js": true, "img": true,
	"theme": true, "network-quality": true, "service-status": true, "status": true, "nodelux": true, "ws": true, "bgsvg": true,
	"_nlx": true, "manifest.json": true, "favicon.ico": true, "verify-2fa": true, "send-login-path": true, "access": true, "github": true,
	"health": true, "logout": true, "demo": true, "globe": true, "go": true, "mcp": true, "media": true, "oauth": true, "vendor": true,
	"secure-input": true, "theme-assets": true, "plugin-ui-sdk": true, "_plugin": true, "_t": true, "_theme-sdk": true}

func GetLoginEntry(st *store.Store) LoginEntry {
	var e LoginEntry
	_, _ = st.GetSetting("login_entry", &e)
	return e
}

func saveLoginEntry(st *store.Store, e LoginEntry) error {
	if e.Secret == "" {
		b := make([]byte, 32)
		_, _ = rand.Read(b)
		e.Secret = hex.EncodeToString(b)
	}
	e.Changed = time.Now().Unix()
	return st.SetSetting("login_entry", e)
}

func randomEntryPath() string {
	b := make([]byte, 10)
	_, _ = rand.Read(b)
	return "/" + strings.ToLower(strings.TrimRight(base32.StdEncoding.EncodeToString(b), "="))
}

// SetLoginEntry 命令行与后台共用：enabled=false 关闭；path 为空则随机生成。
func SetLoginEntry(st *store.Store, enabled bool, path string) (LoginEntry, error) {
	e := GetLoginEntry(st)
	e.Enabled = enabled
	if enabled {
		if path == "" {
			path = randomEntryPath()
		}
		if err := validEntryPath(path); err != "" {
			return e, errString(err)
		}
		e.Path = path
	}
	return e, saveLoginEntry(st, e)
}

type errString string

func (e errString) Error() string { return string(e) }

func validEntryPath(p string) string {
	if !entryPathRe.MatchString(p) {
		return "路径需以 / 开头，5–50 个字符，仅限字母、数字、- 与 _"
	}
	if entryReserved[strings.ToLower(strings.TrimPrefix(p, "/"))] {
		return "该路径已被系统占用，请换一个"
	}
	return ""
}

func entryToken(e LoginEntry) string {
	m := hmac.New(sha256.New, []byte(e.Secret))
	m.Write([]byte(e.Path))
	return hex.EncodeToString(m.Sum(nil))
}

// entryOK 动态入口关闭时总是通过；开启时要求带着当前入口签发的 Cookie。
func (s *Server) entryOK(r *http.Request) bool {
	e := GetLoginEntry(s.store)
	if !e.Enabled || e.Path == "" {
		return true
	}
	c, err := r.Cookie(entryCookie)
	return err == nil && hmac.Equal([]byte(c.Value), []byte(entryToken(e)))
}

// requireEntry 包住登录相关接口。已经登录的管理员不用再走入口（后台的「测试 GitHub 登录」也用这些接口）；演示站人人都算登录过，不放行。
func (s *Server) requireEntry(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !s.entryOK(r) && (demoEnabled() || s.currentSession(r) == nil) {
			legacyFail(w, 403, "LOGIN_ENTRY_REQUIRED", "请使用正确的管理员登录入口")
			return
		}
		h(w, r)
	}
}

// pageEntry 处理 /{p}：命中当前登录入口时下发入口凭证并显示登录页，否则 404。
func (s *Server) pageEntry(w http.ResponseWriter, r *http.Request) {
	e := GetLoginEntry(s.store)
	if s.store.ReadFailed("login_entry") { // 数据库暂时读不到，不知道这是不是登录入口：不能说页面不存在
		dbDown(w, r)
		return
	}
	if !e.Enabled || e.Path == "" || r.URL.Path != e.Path {
		s.notFound(w, r)
		return
	}
	http.SetCookie(w, &http.Cookie{Name: entryCookie, Value: entryToken(e), Path: "/", MaxAge: 1800,
		HttpOnly: true, Secure: cookieSecure(r), SameSite: http.SameSiteStrictMode})
	s.serveLoginPage(w, r)
}

func (s *Server) loginEntryRoutes(m *http.ServeMux) {
	m.HandleFunc("GET /{p}", s.pageEntry)
	m.HandleFunc("POST /send-login-path", func(w http.ResponseWriter, r *http.Request) {
		// 把登录入口发到已配置的 Telegram 私聊 / 邮件，全站 10 分钟内只发一次。
		sess := s.currentSession(r)
		admin := sess != nil && !sess.Demo
		why := s.sendLoginPath(admin, clientIP(r))
		if why == "" {
			s.audit(r, "send_login_path", nil)
		}
		switch {
		case !admin: // 没登录的人回复固定，不透露有没有配渠道、有没有发
			legacyOK(w, "如果已配置通知渠道，登录入口已发送；也可在服务器执行 nlx login 查看")
		case why != "":
			legacyFail(w, 400, "LOGIN_PATH_NOT_SENT", why)
		default:
			legacyOK(w, "登录入口已发送，请查看 Telegram 私聊或邮箱")
		}
	})
	a := func(pattern string, h http.HandlerFunc) { m.Handle(pattern, s.requireAdmin(h)) }
	status := func(w http.ResponseWriter, e LoginEntry) {
		p := "/login"
		if e.Enabled && e.Path != "" {
			p = e.Path
		}
		var changed any
		if e.Changed > 0 {
			changed = e.Changed * 1000
		}
		ok(w, map[string]any{"currentPath": p, "stats": map[string]any{"randomizeEnabled": e.Enabled, "lastChanged": changed}})
	}
	a("GET /admin/login-path", func(w http.ResponseWriter, r *http.Request) { status(w, GetLoginEntry(s.store)) })
	a("GET /admin/login-path/config", func(w http.ResponseWriter, r *http.Request) {
		ok(w, map[string]any{"allowRandomize": GetLoginEntry(s.store).Enabled})
	})
	a("POST /admin/login-path/config", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			AllowRandomize bool `json:"allowRandomize"`
		}
		if readJSON(r, &body) != nil {
			fail(w, 400, "BAD_REQUEST", "参数错误")
			return
		}
		cur := GetLoginEntry(s.store)
		if body.AllowRandomize {
			if !cur.Enabled {
				if !s.switchEntry(w, r, cur.Path) {
					return
				}
				s.audit(r, "login_path_changed", map[string]any{"method": "enabled"})
				s.securityEvent("loginPathChange", "动态登录入口已开启", "后台登录地址不再是 /login（来自 "+clientIP(r)+"）")
			}
			ok(w, map[string]any{"allowRandomize": true})
			return
		}
		e, err := SetLoginEntry(s.store, false, "")
		if err != nil {
			fail(w, 500, "INTERNAL", "保存失败", err)
			return
		}
		s.issueEntryCookie(w, r, e)
		s.log.Info("login entry", "enabled", e.Enabled)
		if cur.Enabled {
			s.audit(r, "login_path_changed", map[string]any{"method": "disabled"})
			s.securityEvent("loginPathChange", "动态登录入口已关闭", "后台登录地址恢复为 /login（来自 "+clientIP(r)+"）")
		}
		ok(w, map[string]any{"allowRandomize": e.Enabled})
	})
	a("POST /admin/login-path", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			NewPath string `json:"newPath"`
			Reason  string `json:"reason"`
		}
		if readJSON(r, &body) != nil {
			fail(w, 400, "BAD_REQUEST", "参数错误")
			return
		}
		if cur := GetLoginEntry(s.store); !cur.Enabled {
			if body.Reason == "disabled" { // 关闭动态入口的第二步：已经是固定的 /login 了
				status(w, cur)
				return
			}
			fail(w, 400, "ENTRY_DISABLED", "请先启用动态登录入口")
			return
		}
		if !s.switchEntry(w, r, strings.TrimSpace(body.NewPath)) {
			return
		}
		s.audit(r, "login_path_changed", map[string]any{"method": "manual"})
		s.securityEvent("loginPathChange", "后台登录入口已修改", "登录入口已被管理员修改（来自 "+clientIP(r)+"）")
		status(w, GetLoginEntry(s.store))
	})
	a("POST /admin/login-path/change", func(w http.ResponseWriter, r *http.Request) {
		if !GetLoginEntry(s.store).Enabled {
			fail(w, 400, "ENTRY_DISABLED", "请先启用动态登录入口")
			return
		}
		if !s.switchEntry(w, r, "") {
			return
		}
		s.audit(r, "login_path_changed", map[string]any{"method": "random"})
		s.securityEvent("loginPathChange", "后台登录入口已变更", "登录入口已被随机更换（来自 "+clientIP(r)+"）")
		ok(w, "登录入口已变更为 "+GetLoginEntry(s.store).Path)
	})
}

// switchEntry 启用新的登录入口（path 为空则随机生成）。先把新地址发出去，至少一处发成功才生效，免得管理员把自己锁在外面。
func (s *Server) switchEntry(w http.ResponseWriter, r *http.Request, path string) bool {
	if path == "" {
		path = randomEntryPath()
	}
	if msg := validEntryPath(path); msg != "" {
		fail(w, 400, "INVALID_PATH", msg)
		return false
	}
	if !s.loginPathReady() {
		fail(w, 400, "NOTIFICATION_UNAVAILABLE", "请先在「通知管理」配好 Telegram 私聊或邮件：新入口要先发给你才会生效")
		return false
	}
	if s.pushLoginPath(origin(r), path, clientIP(r)) == 0 {
		fail(w, 424, "NOTIFICATION_FAILED", "新入口没能发到 Telegram 或邮件，登录入口保持不变，请先到「通知管理」点「发送测试」检查")
		return false
	}
	e, err := SetLoginEntry(s.store, true, path)
	if err != nil {
		fail(w, 500, "INTERNAL", "保存失败", err)
		return false
	}
	s.issueEntryCookie(w, r, e)
	s.log.Info("login entry", "enabled", true)
	return true
}

// issueEntryCookie 管理员改了入口后，给当前浏览器换发新凭证，下次登录不用再找入口。
func (s *Server) issueEntryCookie(w http.ResponseWriter, r *http.Request, e LoginEntry) {
	if !e.Enabled {
		http.SetCookie(w, &http.Cookie{Name: entryCookie, Value: "", Path: "/", MaxAge: -1})
		return
	}
	http.SetCookie(w, &http.Cookie{Name: entryCookie, Value: entryToken(e), Path: "/", MaxAge: 1800,
		HttpOnly: true, Secure: cookieSecure(r), SameSite: http.SameSiteStrictMode})
}
