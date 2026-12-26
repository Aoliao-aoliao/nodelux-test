package server

import (
	"bytes"
	"encoding/base64"
	"image/png"
	"net/http"
	"strings"
	"time"

	"github.com/pquerna/otp/totp"
)

// 动态码（TOTP）两步验证。
func (s *Server) twoFactorRoutes(a func(string, http.HandlerFunc)) {
	s.twoFactorChannelRoutes(a)

	a("GET /api/admin/2fa/status", func(w http.ResponseWriter, r *http.Request) {
		au := s.readAuth(w)
		if au == nil {
			return
		}
		n := len(au.BackupCodes)
		writeJSON(w, 200, map[string]any{"success": true, "status": map[string]any{"enabled": au.TOTPEnabled, "backupCodesCount": n, "hasBackupCodes": n > 0}})
	})

	a("POST /api/admin/2fa/generate", func(w http.ResponseWriter, r *http.Request) {
		if s.needReauth(w, r) {
			return
		}
		key, err := totp.Generate(totp.GenerateOpts{Issuer: s.site().Name, AccountName: "admin"})
		if err != nil {
			fail(w, 500, "INTERNAL", "生成动态码密钥失败", err)
			return
		}
		img, err := key.Image(240, 240)
		qr := ""
		if err == nil {
			var buf bytes.Buffer
			if png.Encode(&buf, img) == nil {
				qr = "data:image/png;base64," + base64.StdEncoding.EncodeToString(buf.Bytes())
			}
		}
		codes := make([]string, 8)
		for i := range codes {
			c := strings.ToUpper(randID(8))
			codes[i] = c[:4] + "-" + c[4:]
		}
		s.authMu.Lock()
		defer s.authMu.Unlock()
		au, err := s.adminAuth()
		if err == nil {
			au.TOTPPending = key.Secret()
			err = s.saveAdminAuth(au)
		}
		if saveFailed(w, err) {
			return
		}
		writeJSON(w, 200, map[string]any{"success": true, "secret": key.Secret(), "qrCode": qr, "qrCodeUrl": qr, "otpauthUrl": key.URL(), "backupCodes": codes})
	})

	a("POST /api/admin/2fa/enable", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Secret      string   `json:"secret"`
			Token       string   `json:"token"`
			BackupCodes []string `json:"backupCodes"`
		}
		_ = readJSON(r, &req)
		s.authMu.Lock()
		defer s.authMu.Unlock()
		au := s.readAuth(w)
		if au == nil {
			return
		}
		if au.TOTPPending == "" || req.Secret != au.TOTPPending {
			fail(w, 400, "SECRET_MISMATCH", "密钥已失效，请重新生成")
			return
		}
		if !totp.Validate(strings.TrimSpace(req.Token), req.Secret) {
			fail(w, 400, "INVALID_CODE", "验证码错误")
			return
		}
		au.TOTPSecret, au.TOTPPending, au.TOTPEnabled = req.Secret, "", true
		au.LastTOTPStep = time.Now().Unix() / 30 // 开启时用过的这个码不能再拿来登录（下一个码可以）
		au.BackupCodes = nil
		for _, c := range req.BackupCodes {
			c = strings.ToUpper(strings.ReplaceAll(strings.TrimSpace(c), "-", ""))
			if c != "" {
				au.BackupCodes = append(au.BackupCodes, hashPassword(c))
			}
		}
		if err := s.saveAdminAuth(au); err != nil {
			fail(w, 500, "INTERNAL", "保存失败", err)
			return
		}
		s.audit(r, "2fa_enabled", nil)
		s.securityEvent("twoFactorChange", "两步验证已开启", "后台已开启动态码 App 验证（来自 "+clientIP(r)+"）")
		okMsg(w, "已开启动态码 App", map[string]any{"enabled": true})
	})

	a("POST /api/admin/2fa/disable", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Token string `json:"token"`
		}
		_ = readJSON(r, &req)
		key := s.identityKey(r)
		if !s.loginLimit.take(key, loginMax) {
			fail(w, 429, "TOO_MANY_ATTEMPTS", "尝试次数过多，请 10 分钟后再试")
			return
		}
		s.authMu.Lock()
		defer s.authMu.Unlock()
		au := s.readAuth(w)
		if au == nil {
			return
		}
		if au.TOTPEnabled && !s.checkTOTP(au, strings.TrimSpace(req.Token)) && !useBackupCode(au, req.Token) { // 手机丢了可以用备用码关
			fail(w, 400, "INVALID_CODE", "验证码错误")
			return
		}
		s.loginLimit.reset(key)
		au.TOTPEnabled, au.TOTPSecret = false, ""
		if !au.anyTwoFA() {
			au.BackupCodes, au.Trusted, au.Preferred = nil, nil, ""
		}
		if err := s.saveAdminAuth(au); err != nil {
			fail(w, 500, "INTERNAL", "保存失败", err)
			return
		}
		s.audit(r, "2fa_disabled", nil)
		s.securityEvent("twoFactorChange", "两步验证已关闭", "后台已关闭动态码 App 验证（来自 "+clientIP(r)+"）")
		okMsg(w, "已关闭动态码 App", map[string]any{"enabled": false})
	})
}
