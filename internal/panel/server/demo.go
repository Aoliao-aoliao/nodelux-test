package server

// 演示模式（公开演示站用）：环境变量 NODELUX_DEMO=1 开启。
//   - 访客打开 /demo 一键进入后台，或在登录页输入演示密码（NODELUX_DEMO_PASSWORD，默认 demo）。
//   - 演示会话只读：所有修改请求拒绝；终端、文件、命令执行、备份下载、导出等危险入口一律关闭。
//   - 返回给演示会话的数据里，密钥、令牌、密码、安装命令一律打码，防止有人冒充演示节点。
//   - 真正的管理员密码照常可用，进去是完整权限（用来维护演示站）。

import (
	"bytes"
	"encoding/json"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
)

func demoEnabled() bool { v := os.Getenv("NODELUX_DEMO"); return v == "1" || v == "true" }

func demoPassword() string {
	if p := os.Getenv("NODELUX_DEMO_PASSWORD"); p != "" {
		return p
	}
	return "demo"
}

const demoMsg = "演示环境为只读模式，修改不会保存。想完整体验请自行安装（免费，不限节点数）。"
const demoHideMsg = "演示环境不开放这项内容。想完整体验请自行安装（免费，不限节点数）。"

// 演示会话也能用的写请求：登录、退出、刷新登录状态、公开页面的偏好设置
var demoAllowWrite = map[string]bool{
	"/login": true, "/logout": true, "/api/auth/refresh": true,
	"/api/monitor/batch-network-summary": true, // 只读查询，用 POST 传节点列表
}

// 演示会话禁止访问的入口（路径里含有这些片段）
var demoDenyParts = []string{
	"/download", "/backup", "/restore", "/export", "/ws-ticket", "/webssh", "/terminal", "/sftp", "/files",
	"/v1/mcp/", "/scheduled-tasks/runs/", "/scheduled-tasks/jobs/", // MCP 调用记录、节点脚本的输出
	"/agent-exec", "/exec", "/ssh-cred", "/ssh-key", "/ssh-script", "/scripts", "/db/", "/database-backups",
	"/2fa", "/passkey", "/login-path", "/password", "/reauth", "/security", "/github/bind",
	"/audit/", "/v1/logs", // 里面有其他访客和管理员的 IP
	"/webhook/config/", "/inbound/endpoints/", // 编辑用的详情：完整的推送地址、请求头和接收地址，拿到就能用。列表里没有这些
}

var demoPages = map[string]bool{}

func demoDenied(r *http.Request) bool {
	p := strings.ToLower(r.URL.Path)
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		return !demoAllowWrite[p] && !strings.HasPrefix(p, "/login/")
	}
	if strings.EqualFold(r.Header.Get("Upgrade"), "websocket") && p != "/ws/stats" && !strings.HasPrefix(p, "/ws/stats/") {
		return true
	}
	// 网页自身的脚本、样式、图片不拦（文件名里可能带 terminal/sftp 等字样）
	if strings.HasPrefix(p, "/_nlx/") {
		return false
	}
	// 后台页面本身（HTML）可以打开，页面里调用的危险接口再单独拦
	if seg := strings.Split(strings.TrimPrefix(p, "/admin/"), "/"); strings.HasPrefix(p, "/admin/") && demoPages[seg[0]] {
		return false
	}
	for _, d := range demoDenyParts {
		if strings.Contains(p, d) {
			return true
		}
	}
	return false
}

// demoGate 包在最外层：只对演示会话生效。
func (s *Server) demoGate(h http.Handler) http.Handler {
	if !demoEnabled() {
		return h
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sess, err := s.session(r)
		if err != nil && !strings.HasPrefix(r.URL.Path, "/_nlx/") { // 数据库暂时读不到，不知道是不是演示访客：不能当成站长放行
			dbDown(w, r)
			return
		}
		if sess == nil || !sess.Demo {
			h.ServeHTTP(w, r)
			return
		}
		if demoDenied(r) {
			msg := demoMsg
			if r.Method == http.MethodGet {
				msg = demoHideMsg
			}
			writeJSON(w, 403, map[string]any{"success": false, "code": "DEMO_READONLY", "errorCode": "DEMO_READONLY",
				"saveError": "DEMO_SAVE_DISABLED", "message": msg, "error": msg})
			return
		}
		p := r.URL.Path
		if !strings.HasPrefix(p, "/api/") && !strings.HasPrefix(p, "/admin") && !strings.HasPrefix(p, "/stats") {
			h.ServeHTTP(w, r)
			return
		}
		rec := &demoRec{ResponseWriter: w, code: 200}
		h.ServeHTTP(rec, r)
		body := rec.buf.Bytes()
		if strings.Contains(w.Header().Get("Content-Type"), "json") {
			body = demoRedactJSON(body)
			if strings.Contains(p, "/notification") || strings.Contains(p, "/mcp") { // 登录提醒、调用记录里有别人的 IP
				body = []byte(hideIPs(string(body)))
			}
		} else if strings.Contains(w.Header().Get("Content-Type"), "html") {
			body = demoRedactText(body)
		}
		w.Header().Del("Content-Length")
		w.Header().Set("Content-Length", strconv.Itoa(len(body)))
		w.WriteHeader(rec.code)
		_, _ = w.Write(body)
	})
}

type demoRec struct {
	http.ResponseWriter
	buf  bytes.Buffer
	code int
}

func (d *demoRec) WriteHeader(c int)           { d.code = c }
func (d *demoRec) Write(b []byte) (int, error) { return d.buf.Write(b) }
func (d *demoRec) Flush()                      {}

const demoMask = "••••••（演示环境已隐藏）"

// 字段名（去掉 _ - 后小写）命中这些就打码
var demoSecretKey = regexp.MustCompile(`(apikey|secret|password|passwd|passphrase|privatekey|bottoken|webhook|credential|installkey|enrollkey|accesskey|authkey|smtppass|^token$|token$|^key$|cookie|tokenvalue|installcommand|installcmd|command$|signature|^script$)`)

// 值里出现安装脚本、密钥参数的也打码
var demoSecretVal = regexp.MustCompile(`(?i)(/nodelux/install\.sh|bash -s --|--key[= ]|api_key=|token=)`)

func demoRedactJSON(b []byte) []byte {
	var v any
	if json.Unmarshal(b, &v) != nil {
		return demoRedactText(b)
	}
	v = demoWalk(v, "")
	out, err := json.Marshal(v)
	if err != nil {
		return b
	}
	return out
}

func demoWalk(v any, key string) any {
	k := strings.ToLower(strings.NewReplacer("_", "", "-", "").Replace(key))
	switch t := v.(type) {
	case map[string]any:
		for kk, vv := range t {
			t[kk] = demoWalk(vv, kk)
		}
		return t
	case []any:
		for i := range t {
			t[i] = demoWalk(t[i], key)
		}
		return t
	case string:
		if t == "" {
			return t
		}
		if k == "csrftoken" { // 页面要用；演示会话本来就不能写
			return t
		}
		if (k != "" && demoSecretKey.MatchString(k)) || demoSecretVal.MatchString(t) {
			return demoMask
		}
	}
	return v
}

// demoRedactText HTML 页面里内嵌的启动数据：把明显的密钥参数打码。
var demoTextSecret = regexp.MustCompile(`(?i)("(?:api_?key|apiKey|secret|password|token|tokenValue|installCommand)"\s*:\s*")[^"]+(")`)

func demoRedactText(b []byte) []byte {
	return demoTextSecret.ReplaceAll(b, []byte("${1}"+demoMask+"${2}"))
}

// demoAllow 每个来源 10 分钟最多进 30 次演示后台：每进一次都要存一个登录会话，一直刷会把数据库撑大。
func (s *Server) demoAllow(ip string) bool { return s.loginLimit.take("demo:"+ip, 30) }

// demoRoutes /demo：一键进入演示后台。
func (s *Server) demoRoutes(m *http.ServeMux) {
	for k := range s.adminPages {
		demoPages[strings.ToLower(k)] = true
	}
	m.HandleFunc("GET /demo", func(w http.ResponseWriter, r *http.Request) {
		if !demoEnabled() {
			http.NotFound(w, r)
			return
		}
		if !s.demoAllow(clientIP(r)) {
			http.Error(w, "请求太频繁，请稍后再试", http.StatusTooManyRequests)
			return
		}
		if err := s.startSession(w, r, false, true); err != nil {
			http.Error(w, "创建会话失败", http.StatusInternalServerError)
			return
		}
		http.Redirect(w, r, "/admin", http.StatusFound)
	})
}
