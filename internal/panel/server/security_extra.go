package server

// 安全访问页的其余设置：登录方式、HTTPS 与安全响应头、CSP 白名单、前后台分离域名、SSH 密文状态。

import (
	"crypto/sha256"
	"encoding/base64"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync/atomic"
)

type httpSec struct {
	HSTS          bool `json:"hsts"`
	ForceHTTPS    bool `json:"forceHttps"`
	SecureCookies bool `json:"secureCookies"`
}

type cspConf struct {
	Enabled bool     `json:"enabled"`
	Domains []string `json:"domains"`
}

var (
	httpSecCur atomic.Pointer[httpSec]
	cspExtra   atomic.Pointer[string]
)

const baseCSP = "default-src 'self';style-src 'self' 'unsafe-inline'%s;script-src 'self' 'unsafe-inline' 'unsafe-eval' https://challenges.cloudflare.com https://static.cloudflareinsights.com%s;img-src 'self' data: blob: https:;connect-src 'self' wss: ws: https:;font-src 'self' https:;object-src 'none';media-src 'self' blob:%s;worker-src 'self' blob:;frame-src 'self' https://challenges.cloudflare.com%s"

// cookieSecure 登录类 Cookie 要不要加 Secure：HTTPS 访问时加；开了「强制 Secure Cookie」时总是加
// （反向代理没有转发协议头时，面板看不出外面是 HTTPS）。
func cookieSecure(r *http.Request) bool {
	h := httpSecCur.Load()
	return h != nil && h.SecureCookies || isHTTPS(r)
}

func (s *Server) loadSecurity() {
	h := httpSec{}
	_, _ = s.store.GetSetting("security.http", &h)
	httpSecCur.Store(&h)
	c := cspConf{}
	_, _ = s.store.GetSetting("security.csp", &c)
	applyCSP(c)
}

func applyCSP(c cspConf) {
	extra := ""
	if c.Enabled && len(c.Domains) > 0 {
		extra = " " + strings.Join(c.Domains, " ")
	}
	cspExtra.Store(&extra)
}

func cspHeader() string {
	e := ""
	if p := cspExtra.Load(); p != nil {
		e = *p
	}
	return strings.NewReplacer("%s", e).Replace(baseCSP)
}

// cspDomainRe 允许 https://host、*.host、host[:port]。
var cspDomainRe = regexp.MustCompile(`^(https?://)?(\*\.)?([a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}(:\d{1,5})?$`)

func (s *Server) securityExtraRoutes(a func(string, http.HandlerFunc)) {

	httpView := func() map[string]any {
		h := httpSecCur.Load()
		return map[string]any{"enableHelmet": true, "enableHSTS": h.HSTS, "forceHTTPS": h.ForceHTTPS, "hstsMaxAge": 31536000,
			"forceSecureCookies": h.SecureCookies, "forceSecureCookiesSource": "db"}
	}
	a("GET /api/admin/security/http-settings", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, map[string]any{"success": true, "data": httpView()})
	})
	a("POST /api/admin/security/http-settings", func(w http.ResponseWriter, r *http.Request) {
		var b map[string]any
		_ = readJSON(r, &b)
		h := *httpSecCur.Load()
		if v, okV := b["enableHelmet"].(bool); okV && !v {
			fail(w, 400, "HELMET_REQUIRED", "安全响应头始终开启，不能关闭")
			return
		}
		set := func(k string, dst *bool) {
			if v, okV := b[k].(bool); okV {
				*dst = v
			}
		}
		set("enableHSTS", &h.HSTS)
		set("forceHTTPS", &h.ForceHTTPS)
		set("forceSecureCookies", &h.SecureCookies)
		if (h.HSTS || h.ForceHTTPS || h.SecureCookies) && !isHTTPS(r) {
			fail(w, 400, "HTTPS_REQUIRED", "当前不是通过 HTTPS 访问后台，开启后会无法登录。请先配置好 HTTPS 再开启")
			return
		}
		if err := s.store.SetSetting("security.http", h); err != nil {
			fail(w, 500, "SAVE_FAILED", "保存失败")
			return
		}
		httpSecCur.Store(&h)
		s.audit(r, "http_security_updated", map[string]any{"hsts": h.HSTS, "forceHttps": h.ForceHTTPS, "secureCookies": h.SecureCookies})
		okMsg(w, "HTTP 安全设置已保存", httpView())
	})

	a("GET /api/admin/security/csp-domains", func(w http.ResponseWriter, r *http.Request) {
		c := cspConf{Domains: []string{}}
		_, _ = s.store.GetSetting("security.csp", &c)
		if c.Domains == nil {
			c.Domains = []string{}
		}
		writeJSON(w, 200, map[string]any{"success": true, "data": map[string]any{"enabled": c.Enabled, "domains": c.Domains, "source": "db"}})
	})
	a("POST /api/admin/security/csp-domains", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			Enabled bool
			Domains []string
		}
		_ = readJSON(r, &b)
		if len(b.Domains) > 50 {
			fail(w, 400, "TOO_MANY", "最多 50 个域名")
			return
		}
		out := []string{}
		seen := map[string]bool{}
		for _, d := range b.Domains {
			d = strings.TrimRight(strings.TrimSpace(d), "/")
			if d == "" || seen[d] {
				continue
			}
			if !cspDomainRe.MatchString(d) {
				fail(w, 400, "INVALID_DOMAIN", "域名格式不正确："+safeText(d))
				return
			}
			seen[d] = true
			out = append(out, d)
		}
		c := cspConf{Enabled: b.Enabled, Domains: out}
		if err := s.store.SetSetting("security.csp", c); err != nil {
			fail(w, 500, "SAVE_FAILED", "保存失败")
			return
		}
		applyCSP(c)
		s.audit(r, "csp_domains_updated", map[string]any{"enabled": c.Enabled, "count": len(out)})
		writeJSON(w, 200, map[string]any{"success": true, "message": "CSP 白名单已保存", "data": map[string]any{"enabled": c.Enabled, "domains": out, "source": "db"}})
	})

	sshStats := func() map[string]any {
		rows, err := s.store.DB.Query(`SELECT password,private_key,passphrase FROM ssh_credentials`)
		stable, broken, keyBroken, total := 0, 0, 0, 0
		if err == nil {
			type rec struct{ pw, key, pp string }
			var list []rec
			for rows.Next() {
				var x rec
				if rows.Scan(&x.pw, &x.key, &x.pp) == nil {
					list = append(list, x)
				}
			}
			rows.Close()
			for _, x := range list {
				if x.pw == "" && x.key == "" && x.pp == "" {
					continue
				}
				total++
				bad := false
				for _, v := range []string{x.pw, x.pp} {
					if v != "" {
						if _, e := s.unseal(v); e != nil {
							bad = true
						}
					}
				}
				if x.key != "" {
					if _, e := s.unseal(x.key); e != nil {
						keyBroken++
						continue
					}
				}
				if bad {
					broken++
				} else {
					stable++
				}
			}
		}
		st := map[string]any{"stable": stable, "legacy": 0, "plain": 0, "broken": broken}
		return map[string]any{"withoutUndecryptablePrivateKey": st, "stable": stable, "legacy": 0, "plain": 0, "broken": broken,
			"dataParseError": 0, "privateKey": map[string]any{"broken": keyBroken}, "withSsh": total, "changed": 0, "errors": 0}
	}
	a("GET /api/admin/security/ssh-encryption/status", func(w http.ResponseWriter, r *http.Request) {
		host, _ := os.Hostname()
		src, fp := "none", ""
		if _, err := s.sshCipher(); err == nil {
			if k, err := os.ReadFile(filepath.Join(s.cfg.DataDir, "ssh.key")); err == nil {
				h := sha256.Sum256(k)
				src, fp = "file", "SHA256:"+base64.RawStdEncoding.EncodeToString(h[:])[:16]
			}
		}
		ok(w, map[string]any{"stats": sshStats(), "oldHostnamesApplied": []any{}, "hostname": host, "keySource": src,
			"keyFingerprint": fp, "algorithm": "AES-256-GCM", "keyFile": "data/ssh.key"})
	})
	rot := func(w http.ResponseWriter, r *http.Request) {
		okMsg(w, "SSH 密码和私钥已统一用 AES-256-GCM 加密，无需轮转", map[string]any{"stats": sshStats(), "items": []any{}})
	}
	a("POST /api/admin/security/ssh-encryption/preview", rot)
	a("POST /api/admin/security/ssh-encryption/rotate", rot)
}

// applyHTTPSec 安全响应头之外的 HSTS 和强制 HTTPS。返回 true 表示已重定向。
func applyHTTPSec(w http.ResponseWriter, r *http.Request) bool {
	h := httpSecCur.Load()
	if h == nil {
		return false
	}
	https := isHTTPS(r)
	if h.HSTS && https {
		w.Header().Set("Strict-Transport-Security", "max-age=31536000")
	}
	if h.ForceHTTPS && !https && !strings.HasPrefix(r.URL.Path, "/api/agent/") && r.URL.Path != "/health" &&
		!strings.HasPrefix(r.URL.Path, "/nodelux/") && (r.Method == http.MethodGet || r.Method == http.MethodHead) {
		http.Redirect(w, r, "https://"+reqHost(r)+r.URL.RequestURI(), http.StatusMovedPermanently)
		return true
	}
	return false
}
