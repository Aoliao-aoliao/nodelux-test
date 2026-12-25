package server

import (
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"
)

// 敏感操作（下载/恢复数据库等）前要再验证一次身份，验证后 10 分钟内有效。

const reauthTTL = 10 * time.Minute

var (
	reauthMu  sync.Mutex
	reauthMap = map[string]time.Time{} // 会话 ID → 到期时间
	sixDigits = regexp.MustCompile(`^\d{6}$`)
)

// reauthView 验证身份能用哪些方式。twoFactor 是开没开两步验证：只开了 Telegram 或邮件的，在这里用不上，但不能说成没开。
// 管理员资料没读出来时是 null：不知道开没开，页面不提。
func (s *Server) reauthView() map[string]any {
	m := []string{"password"}
	var two any
	if a, err := s.adminAuth(); err == nil {
		two = a.anyTwoFA()
		if a.TOTPEnabled {
			m = append(m, "code")
		}
	}
	if s.hasPasskeys() {
		m = append(m, "passkey")
	}
	return map[string]any{"methods": m, "twoFactor": two}
}

// reauthFresh 当前会话是否在有效期内验证过。
func (s *Server) reauthFresh(r *http.Request) (bool, time.Time) {
	sess := s.currentSession(r)
	if sess == nil {
		return false, time.Time{}
	}
	reauthMu.Lock()
	defer reauthMu.Unlock()
	now := time.Now()
	for k, t := range reauthMap {
		if now.After(t) {
			delete(reauthMap, k)
		}
	}
	t, ok := reauthMap[sess.ID]
	return ok && now.Before(t), t
}

// needReauth 没验证过就返回 REAUTH_REQUIRED，前端会弹验证框后重试。
func (s *Server) needReauth(w http.ResponseWriter, r *http.Request) bool {
	if ok, _ := s.reauthFresh(r); ok {
		return false
	}
	writeJSON(w, 403, map[string]any{"success": false, "errorCode": "REAUTH_REQUIRED", "message": "需要重新验证身份",
		"data": s.reauthView()})
	return true
}

// identityKey 再验证身份、改密码、关两步验证按登录会话限次：来源地址在有的环境里能伪造，按地址算的话换着假地址就能一直猜。
func (s *Server) identityKey(r *http.Request) string {
	if sess := s.currentSession(r); sess != nil {
		return "reauth:" + sess.ID
	}
	return "reauth:" + clientIP(r)
}

// verifyIdentity 用管理员密码、动态码或备用码验证身份，通过后 10 分钟内有效；没通过时返回状态码、错误码和说明（status 为 0 表示通过）。
func (s *Server) verifyIdentity(r *http.Request, input string) (exp time.Time, status int, code, msg string) {
	key := s.identityKey(r)
	if !s.loginLimit.take(key, loginMax) {
		return exp, 429, "TOO_MANY_ATTEMPTS", "尝试次数过多，请稍后再试"
	}
	s.authMu.Lock()
	defer s.authMu.Unlock()
	a, err := s.adminAuth()
	if err != nil {
		return exp, 500, "INTERNAL", "读取管理员信息失败"
	}
	secret := strings.TrimSpace(input)
	passed := secret != "" && a.PasswordHash != "" && checkPassword(input, a.PasswordHash)
	if !passed && a.TOTPEnabled && sixDigits.MatchString(secret) {
		passed = s.checkTOTP(a, secret)
	}
	if !passed && useBackupCode(a, secret) { // 备用码用过就作废，没存成不算通过
		passed = s.saveAdminAuth(a) == nil
	}
	sess := s.currentSession(r)
	if !passed || sess == nil {
		s.audit(r, "reauth_failed", nil)
		return exp, 400, "REAUTH_INVALID", "密码、动态码或备用码不正确"
	}
	s.loginLimit.reset(key)
	exp = time.Now().Add(reauthTTL)
	reauthMu.Lock()
	reauthMap[sess.ID] = exp
	reauthMu.Unlock()
	return exp, 0, "", ""
}

func (s *Server) reauthRoutes(a func(string, http.HandlerFunc)) {
	a("GET /api/admin/v1/auth/reauth", func(w http.ResponseWriter, r *http.Request) {
		fresh, exp := s.reauthFresh(r)
		var e any
		if fresh {
			e = exp.UTC().Format(time.RFC3339)
		}
		v := s.reauthView()
		v["fresh"], v["expiresAt"] = fresh, e
		ok(w, v)
	})
	a("POST /api/admin/v1/auth/reauth", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Secret string `json:"secret"`
		}
		_ = readJSON(r, &body)
		exp, status, code, msg := s.verifyIdentity(r, body.Secret)
		if status != 0 {
			fail(w, status, code, msg)
			return
		}
		ok(w, map[string]any{"fresh": true, "expiresAt": exp.UTC().Format(time.RFC3339)})
	})
	a("POST /api/admin/v1/auth/reauth/start", func(w http.ResponseWriter, r *http.Request) {
		fail(w, 400, "CHANNEL_UNAVAILABLE", "该验证方式未开启，请用密码或动态码")
	})
	a("POST /api/admin/v1/auth/reauth/status", func(w http.ResponseWriter, r *http.Request) {
		ok(w, map[string]any{"state": "expired"})
	})
}
