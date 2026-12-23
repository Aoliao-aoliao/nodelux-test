package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/coder/websocket"
	"golang.org/x/crypto/ssh"

	"nodelux/internal/panel/store"
)

// 网页终端：浏览器 ⇄ 面板（WebSocket）⇄ 节点（SSH）。面板只转发，不落盘任何终端内容。

const sshEstablished = "*** SSH CONNECTION ESTABLISHED ***"

var tmuxNameRe = regexp.MustCompile(`^[A-Za-z0-9_.-]{1,64}$`)

func (s *Server) websshRoutes(a func(string, http.HandlerFunc)) {
	const base = "/api/admin/v1/ai/webssh"
	off := func(w http.ResponseWriter) bool {
		if s.misc().WebSSHOff {
			fail(w, 403, "WEBSSH_DISABLED", errWebSSHOff.Error())
			return true
		}
		return false
	}
	srv := func(w http.ResponseWriter, r *http.Request, sid string) *store.Server {
		v, err := s.store.Server(sid)
		if err != nil {
			fail(w, 404, "NOT_FOUND", "节点不存在")
			return nil
		}
		return v
	}
	a("GET "+base+"/servers/{sid}/ssh-hints", func(w http.ResponseWriter, r *http.Request) {
		v := srv(w, r, r.PathValue("sid"))
		if v == nil {
			return
		}
		t := sshTarget(v)
		st := s.credState(v.SID)
		sug := "password"
		if st["hasSavedPrivateKey"] == true {
			sug = "privateKey"
		}
		ok(w, map[string]any{"host": t.Host, "port": t.Port, "username": t.Username, "suggestedAuth": sug,
			"hasCredential": st["hasSavedPassword"] == true || st["hasSavedPrivateKey"] == true})
	})
	a("POST "+base+"/servers/{sid}/session-ssh", func(w http.ResponseWriter, r *http.Request) {
		v := srv(w, r, r.PathValue("sid"))
		if v == nil {
			return
		}
		var b struct {
			SSH    sshAuth `json:"ssh"`
			TTLSec int     `json:"ttlSec"`
		}
		_ = readJSON(r, &b)
		au := b.SSH
		au.Host, au.Username = strings.TrimSpace(au.Host), strings.TrimSpace(au.Username)
		if au.Port == 0 {
			au.Port = 22
		}
		if au.Host == "" || au.Username == "" || au.Port < 1 || au.Port > 65535 {
			fail(w, 400, "BAD_REQUEST", "填写主机、端口和用户名")
			return
		}
		au.PrivateKey = strings.TrimSpace(au.PrivateKey)
		if !au.hasSecret() {
			fail(w, 400, "BAD_REQUEST", "填写密码或私钥")
			return
		}
		if au.PrivateKey != "" {
			if err := checkKey(au.PrivateKey, au.Passphrase); err != nil {
				fail(w, 400, "SSH_KEY_INVALID", err.Error())
				return
			}
		}
		k := sessCredKey(r, s, v.SID)
		if k == "" {
			fail(w, 401, "UNAUTHORIZED", "登录已过期")
			return
		}
		exp := time.Now().Add(30 * time.Minute)
		sessCredMu.Lock()
		if old := sessCreds[k]; old != nil {
			old.auth.wipe()
		}
		sessCreds[k] = &sessionCred{auth: au, exp: exp}
		sessCredMu.Unlock()
		dropSFTP(k) // 换了账号，文件管理也要重新连
		ok(w, map[string]any{"expiresAt": exp.UTC().Format(time.RFC3339)})
	})
	a("DELETE "+base+"/servers/{sid}/session-ssh", func(w http.ResponseWriter, r *http.Request) {
		k := sessCredKey(r, s, r.PathValue("sid"))
		sessCredMu.Lock()
		if old := sessCreds[k]; old != nil {
			old.auth.wipe()
			delete(sessCreds, k)
		}
		sessCredMu.Unlock()
		dropSFTP(k)
		okMsg(w, "已清除临时配置", nil)
	})
	a("POST "+base+"/execute", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			SID       string `json:"sid"`
			Command   string `json:"command"`
			TimeoutMs int    `json:"timeoutMs"`
		}
		_ = readJSON(r, &b)
		v := srv(w, r, b.SID)
		if v == nil {
			return
		}
		if off(w) {
			return
		}
		if strings.TrimSpace(b.Command) == "" || len(b.Command) > 64<<10 {
			fail(w, 400, "BAD_REQUEST", "命令为空或过长")
			return
		}
		to := time.Duration(min(max(b.TimeoutMs, 1000), 300000)) * time.Millisecond
		out, errOut, code, err := s.execOn(r, v, b.Command, to)
		s.audit(r, "webssh_execute", map[string]any{"sid": v.SID, "command": cutUTF8(b.Command, 200), "exitCode": code})
		if err != nil {
			s.execFail(w, err, out, errOut)
			return
		}
		ok(w, map[string]any{"stdout": out, "stderr": errOut, "exitCode": code})
	})
	a("POST "+base+"/servers/{sid}/tmux/install", func(w http.ResponseWriter, r *http.Request) {
		if off(w) {
			return
		}
		v := srv(w, r, r.PathValue("sid"))
		if v == nil {
			return
		}
		out, errOut, code, err := s.execOn(r, v, tmuxInstallScript, 5*time.Minute)
		if err != nil {
			s.execFail(w, err, out, errOut)
			return
		}
		if code != 0 {
			reason := strings.TrimSpace(lastLine(out))
			if !strings.HasPrefix(reason, "TMUX_") {
				reason = "TMUX_INSTALL_FAILED"
			}
			writeJSON(w, 200, map[string]any{"success": false, "errorCode": reason, "message": "tmux 安装失败",
				"data": map[string]any{"stdout": cutUTF8(out, 4000), "stderr": cutUTF8(errOut, 4000)}})
			return
		}
		s.audit(r, "webssh_tmux_install", map[string]any{"sid": v.SID})
		ok(w, map[string]any{"bin": strings.TrimSpace(lastLine(out))})
	})
	a("GET "+base+"/servers/{sid}/ws", wsHost(s.websshWS))
}

const tmuxInstallScript = `set -e
if command -v tmux >/dev/null 2>&1; then command -v tmux; exit 0; fi
SUDO=""
if [ "$(id -u)" != 0 ]; then
  if ! command -v sudo >/dev/null 2>&1; then echo TMUX_SUDO_MISSING; exit 2; fi
  sudo -n true 2>/dev/null || { echo TMUX_SUDO_REQUIRED; exit 2; }
  SUDO="sudo -n"
fi
if command -v apt-get >/dev/null 2>&1; then $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y tmux >/dev/null 2>&1 || { $SUDO apt-get update -y >/dev/null 2>&1; $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y tmux >/dev/null; }
elif command -v dnf >/dev/null 2>&1; then $SUDO dnf install -y tmux >/dev/null
elif command -v yum >/dev/null 2>&1; then $SUDO yum install -y tmux >/dev/null
elif command -v apk >/dev/null 2>&1; then $SUDO apk add tmux >/dev/null
elif command -v opkg >/dev/null 2>&1; then $SUDO opkg install tmux >/dev/null
else echo TMUX_PKG_MANAGER_MISSING; exit 2; fi
command -v tmux || { echo TMUX_INSTALL_FAILED; exit 2; }`

func lastLine(s string) string {
	s = strings.TrimRight(s, "\n")
	if i := strings.LastIndexByte(s, '\n'); i >= 0 {
		return s[i+1:]
	}
	return s
}

func cutUTF8(s string, n int) string { // 按字节截断，不切断中文
	if len(s) <= n {
		return s
	}
	for n > 0 && !utf8.RuneStart(s[n]) {
		n--
	}
	return s[:n] + "…"
}

// execOn 用当前可用的认证连上节点执行一条命令。
func (s *Server) execOn(r *http.Request, v *store.Server, cmd string, to time.Duration) (string, string, int, error) {
	au, _, okA := s.resolveAuth(r, v)
	defer au.wipe()
	if !okA {
		return "", "", -1, errNoSSHCred
	}
	ctx, cancel := context.WithTimeout(r.Context(), to+15*time.Second)
	defer cancel()
	c, err := s.dialSSH(ctx, v.SID, au)
	if err != nil {
		return "", "", -1, err
	}
	defer c.Close()
	rctx, rcancel := context.WithTimeout(ctx, to)
	defer rcancel()
	return runSSH(rctx, c, cmd)
}

func (s *Server) execFail(w http.ResponseWriter, err error, out, errOut string) {
	switch {
	case errors.Is(err, errNoSSHCred):
		fail(w, 400, "SSH_CONFIG_MISSING", "该节点还没有 SSH 认证，请在服务器编辑页保存，或在终端「连接设置」中填写")
	case errors.Is(err, context.DeadlineExceeded):
		writeJSON(w, 200, map[string]any{"success": false, "errorCode": "SSH_TIMEOUT", "message": "命令执行超时，可能还在服务器上运行",
			"data": map[string]any{"stdout": out, "stderr": errOut, "exitCode": nil}})
	default:
		fail(w, 424, "SSH_FAILED", err.Error())
	}
}

// ---------- WebSocket 终端 ----------

// wsHost 实时连接只接受本站页面发起的。反代没保留 Host 时按 X-Forwarded-Host 认，和普通接口一样。
func wsHost(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if sameOrigin(r) {
			r.Host = reqHost(r)
		}
		h(w, r)
	}
}

func (s *Server) websshWS(w http.ResponseWriter, r *http.Request) {
	v, err := s.store.Server(r.PathValue("sid"))
	if err != nil {
		http.NotFound(w, r)
		return
	}
	c, err := websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: []string{r.Host}})
	if err != nil {
		return
	}
	c.SetReadLimit(1 << 20)
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	sendJSON := func(m map[string]any) {
		b, _ := json.Marshal(m)
		_ = c.Write(ctx, websocket.MessageText, b)
	}
	closeWith := func(code websocket.StatusCode, msg string) { _ = c.Close(code, msg) }

	if s.misc().WebSSHOff {
		sendJSON(map[string]any{"error": "WEBSSH_DISABLED", "errorCode": "WEBSSH_DISABLED", "message": "网页终端已关闭，可在「安全与访问 → 远程操作」开启"})
		closeWith(websocket.StatusPolicyViolation, "disabled")
		return
	}
	au, src, okA := s.resolveAuth(r, v)
	if !okA {
		sendJSON(map[string]any{"error": "SSH_CONFIG_MISSING", "errorCode": "SSH_CONFIG_MISSING", "message": "需要 SSH 配置"})
		closeWith(websocket.StatusPolicyViolation, "ssh config missing")
		return
	}
	_ = c.Write(ctx, websocket.MessageText, []byte("正在连接 "+au.Username+"@"+au.addr()+" …\r\n"))
	dctx, dcancel := context.WithTimeout(ctx, 20*time.Second)
	cli, err := s.dialSSH(dctx, v.SID, au)
	dcancel()
	au.wipe()
	if err != nil {
		_ = c.Write(ctx, websocket.MessageText, []byte("\x1b[31m连接失败："+err.Error()+"\x1b[0m\r\n"))
		closeWith(websocket.StatusPolicyViolation, "ssh failed") // 1008：前端不会自动重连
		return
	}
	defer cli.Close()

	cols, _ := strconv.Atoi(r.URL.Query().Get("cols"))
	rows, _ := strconv.Atoi(r.URL.Query().Get("rows"))
	cols, rows = min(max(cols, 20), 500), min(max(rows, 5), 300)

	mode, tmuxOK := "direct", true
	tmuxName := r.URL.Query().Get("tmuxSession")
	if tmuxName != "" && tmuxNameRe.MatchString(tmuxName) {
		tctx, tc := context.WithTimeout(ctx, 8*time.Second)
		out, _, code, _ := runSSH(tctx, cli, "command -v tmux")
		tc()
		if code == 0 && strings.TrimSpace(out) != "" {
			mode = "tmux"
		} else {
			tmuxOK = false
		}
	}

	sess, err := cli.NewSession()
	if err != nil {
		_ = c.Write(ctx, websocket.MessageText, []byte("\x1b[31m打开会话失败\x1b[0m\r\n"))
		closeWith(websocket.StatusInternalError, "session")
		return
	}
	defer sess.Close()
	modes := ssh.TerminalModes{ssh.ECHO: 1, ssh.TTY_OP_ISPEED: 14400, ssh.TTY_OP_OSPEED: 14400}
	if err := sess.RequestPty("xterm-256color", rows, cols, modes); err != nil {
		closeWith(websocket.StatusInternalError, "pty")
		return
	}
	stdin, _ := sess.StdinPipe()
	stdout, _ := sess.StdoutPipe()
	sess.Stderr = sess.Stdout
	_ = sess.Setenv("LANG", "C.UTF-8")
	if mode == "tmux" {
		err = sess.Start("tmux new-session -A -s " + tmuxName)
	} else {
		err = sess.Shell()
	}
	if err != nil {
		closeWith(websocket.StatusInternalError, "shell")
		return
	}
	s.audit(r, "webssh_connect", map[string]any{"sid": v.SID, "mode": mode, "authSource": src})
	sendJSON(map[string]any{"type": "WEBSSH_MODE", "mode": mode, "tmuxAvailable": tmuxOK, "authSource": src})
	_ = c.Write(ctx, websocket.MessageText, []byte(sshEstablished+"\r\n"))

	// 踢下线、改密码、一键收回、退出登录、关闭网页终端后，已经打开的终端也要断开
	go func() {
		t := time.NewTicker(3 * time.Second)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				if sess, err := s.session(r); (sess != nil || err != nil) && !s.misc().WebSSHOff { // 数据库暂时读不到，不算登录失效
					continue
				}
				_ = c.Write(ctx, websocket.MessageText, []byte("\r\n\x1b[31m登录已失效或网页终端已关闭，连接断开\x1b[0m\r\n"))
				closeWith(websocket.StatusPolicyViolation, "revoked")
				cancel()
				return
			}
		}
	}()

	// 节点 → 浏览器：文本帧必须是完整的 UTF-8，半个字符留到下一次
	outDone := make(chan struct{})
	go func() {
		defer close(outDone)
		buf := make([]byte, 32<<10)
		var carry []byte
		for {
			n, err := stdout.Read(buf)
			if n > 0 {
				data := append(carry, buf[:n]...)
				cut := len(data)
				for i := 1; i <= 3 && i <= len(data); i++ {
					b := data[len(data)-i]
					if utf8.RuneStart(b) {
						if !utf8.FullRune(data[len(data)-i:]) {
							cut = len(data) - i
						}
						break
					}
				}
				carry = append([]byte(nil), data[cut:]...)
				out := strings.ToValidUTF8(string(data[:cut]), "�")
				if out != "" && c.Write(ctx, websocket.MessageText, []byte(out)) != nil {
					cancel()
					return
				}
			}
			if err != nil {
				return
			}
		}
	}()
	go func() {
		<-outDone // 剩下的输出先发完
		err := sess.Wait()
		var exit *ssh.ExitError
		if err == nil || errors.As(err, &exit) { // 输入了 exit：先正常关闭再取消，不然浏览器当成断线，会自动重连又登录一次
			closeWith(websocket.StatusNormalClosure, "bye")
		} else {
			closeWith(websocket.StatusInternalError, "ssh lost")
		}
		cancel()
	}()

	// 浏览器 → 节点
	for {
		typ, data, err := c.Read(ctx)
		if err != nil {
			break
		}
		if typ == websocket.MessageText && len(data) > 0 && data[0] == '{' {
			var m struct {
				Type string `json:"type"`
				Cols int    `json:"cols"`
				Rows int    `json:"rows"`
			}
			if json.Unmarshal(data, &m) == nil {
				if m.Type == "ping" {
					sendJSON(map[string]any{"type": "pong"})
					continue
				}
				if m.Type == "" && m.Cols > 0 && m.Rows > 0 {
					_ = sess.WindowChange(min(m.Rows, 300), min(m.Cols, 500))
					continue
				}
			}
		}
		if _, err := stdin.Write(data); err != nil {
			break
		}
	}
	closeWith(websocket.StatusNormalClosure, "bye")
}
