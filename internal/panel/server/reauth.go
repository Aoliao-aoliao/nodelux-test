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

func (s *Server) reauthMethods() []string {
	m := []string{"password"}
	if a, err := s.adminAuth(); err == nil && a.TOTPEnabled {
		m = append(m, "code")
	}
	if s.hasPasskeys() {
		m = append(m, "passkey")
	}
	return m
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
		"data": map[string]any{"methods": s.reauthMethods()}})
	return true
}

func (s *Server) reauthRoutes(a func(string, http.HandlerFunc)) {
	a("GET /api/admin/v1/auth/reauth", func(w http.ResponseWriter, r *http.Request) {
		fresh, exp := s.reauthFresh(r)
		var e any
		if fresh {
			e = exp.UTC().Format(time.RFC3339)
		}
		ok(w, map[string]any{"fresh": fresh, "methods": s.reauthMethods(), "expiresAt": e})
	})
	a("POST /api/admin/v1/auth/reauth", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Secret string `json:"secret"`
		}
		_ = readJSON(r, &body)
		key := "reauth:" + clientIP(r)
		if !s.loginLimit.take(key, loginMax) {
			fail(w, 429, "TOO_MANY_ATTEMPTS", "尝试次数过多，请稍后再试")
			return
		}
		s.authMu.Lock()
		defer s.authMu.Unlock()
		a, err := s.adminAuth()
		if err != nil {
			fail(w, 500, "INTERNAL", "读取管理员信息失败")
			return
		}
		secret := strings.TrimSpace(body.Secret)
		passed := secret != "" && a.PasswordHash != "" && checkPassword(body.Secret, a.PasswordHash)
		if !passed && a.TOTPEnabled && sixDigits.MatchString(secret) {
			passed = s.checkTOTP(a, secret)
		}
		if !passed {
			s.audit(r, "reauth_failed", nil)
			fail(w, 400, "REAUTH_INVALID", "密码或动态码不正确")
			return
		}
		s.loginLimit.reset(key)
		sess := s.currentSession(r)
		exp := time.Now().Add(reauthTTL)
		reauthMu.Lock()
		reauthMap[sess.ID] = exp
		reauthMu.Unlock()
		ok(w, map[string]any{"fresh": true, "expiresAt": exp.UTC().Format(time.RFC3339)})
	})
	a("POST /api/admin/v1/auth/reauth/start", func(w http.ResponseWriter, r *http.Request) {
		fail(w, 400, "CHANNEL_UNAVAILABLE", "该验证方式未开启，请用密码或动态码")
	})
	a("POST /api/admin/v1/auth/reauth/status", func(w http.ResponseWriter, r *http.Request) {
		ok(w, map[string]any{"state": "expired"})
	})
}
