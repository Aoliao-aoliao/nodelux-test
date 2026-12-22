package server

import (
	"slices"
	"maps"
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"nodelux/internal/agentinstall"
	"regexp"
	"strconv"
	"strings"
	"time"

	"golang.org/x/crypto/ssh"

	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

// SSH 一键安装 / 卸载探针：面板用 SSH 登录节点，把安装脚本从标准输入喂给 bash 执行。
// 安装用一次性、绑定该节点、10 分钟有效的安装授权；日志里的授权会被打码。

var ansiRe = regexp.MustCompile(`\x1b\[[0-9;]*[A-Za-z]`)

// authFor 本次操作用的认证：请求里带了一次性认证就用它，否则用已保存的 / 会话里的。
func (s *Server) authFor(r *http.Request, v *store.Server, override map[string]any) (sshAuth, bool) {
	if len(override) > 0 {
		a := sshTarget(v)
		a.Password, _ = override["password"].(string)
		a.PrivateKey, _ = override["privateKey"].(string)
		a.Passphrase, _ = override["passphrase"].(string)
		a.PrivateKey = strings.TrimSpace(a.PrivateKey)
		if a.Password == sentinelPw || a.PrivateKey == sentinelKey { // 占位符：用已保存的
			if sa, okS := s.savedAuth(v); okS {
				if a.Password == sentinelPw {
					a.Password = sa.Password
				}
				if a.PrivateKey == sentinelKey {
					a.PrivateKey, a.Passphrase = sa.PrivateKey, sa.Passphrase
				}
				sa.wipe()
			}
		}
		if a.Password == sentinelPw {
			a.Password = ""
		}
		if a.PrivateKey == sentinelKey {
			a.PrivateKey = ""
		}
		return a, a.hasSecret()
	}
	a, _, okA := s.resolveAuth(r, v)
	return a, okA
}

// runScript 通过 SSH 执行探针安装脚本；非 root 用户用 sudo -n。env 是放在 bash 前的环境变量（如 NODELUX_ALLOW_EXEC=1）。
func (s *Server) runScript(ctx context.Context, v *store.Server, a sshAuth, args string, to time.Duration, env ...string) (string, int, error) {
	cmd := "bash -s -- " + args
	if len(env) > 0 {
		cmd = "env " + strings.Join(env, " ") + " " + cmd
	}
	if a.Username != "root" {
		cmd = "sudo -n " + cmd
	}
	return s.sshRun(ctx, v, a, cmd, agentinstall.Script, to, 256<<10)
}

// sshRun 在节点上执行一条命令（stdin 可选），输出最多保留 max 字节；超时返回 context.DeadlineExceeded。
func (s *Server) sshRun(ctx context.Context, v *store.Server, a sshAuth, cmd, stdin string, to time.Duration, max int) (string, int, error) {
	c, err := s.dialSSH(ctx, v.SID, a)
	if err != nil {
		return "", -1, err
	}
	defer c.Close()
	sess, err := c.NewSession()
	if err != nil {
		return "", -1, err
	}
	defer sess.Close()
	var out capBuf
	out.max = max
	sess.Stdout, sess.Stderr = &out, &out
	if stdin != "" {
		sess.Stdin = strings.NewReader(stdin)
	}
	done := make(chan error, 1)
	go func() { done <- sess.Run(cmd) }()
	rctx, cancel := context.WithTimeout(ctx, to)
	defer cancel()
	select {
	case <-rctx.Done():
		_ = sess.Signal(ssh.SIGKILL)
		return out.String(), -1, context.DeadlineExceeded
	case err = <-done:
	}
	var ee *ssh.ExitError
	if errors.As(err, &ee) {
		return out.String(), ee.ExitStatus(), nil
	}
	if err != nil {
		return out.String(), -1, err
	}
	return out.String(), 0, nil
}

func shQuote(s string) string { return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'" }

func cleanLog(log, secret string) string {
	log = ansiRe.ReplaceAllString(log, "")
	if secret != "" {
		log = strings.ReplaceAll(log, secret, "nlx_****")
	}
	return log
}

// reportURL 探针连接面板用的地址：节点单独设置 > 接入设置 > 当前访问地址。
func (s *Server) reportURL(r *http.Request, v *store.Server) string {
	if u, _ := nodeAgentConf(v)["reportServer"].(string); u != "" && validHTTPURL(u) {
		return strings.TrimRight(u, "/")
	}
	if u := s.globalReport(); u != "" {
		return u
	}
	return origin(r)
}

// globalReport 全局设好的上报地址：接入设置 > 全局策略；都没设返回空。
func (s *Server) globalReport() string {
	if u := s.discoveryConfig().ReportServerURL; u != "" {
		return u
	}
	return s.agentStrategy().ReportServer
}

// enrollURL 安装命令里的面板地址：重装某台节点用它自己的上报地址，新节点用全局默认。
func (s *Server) enrollURL(r *http.Request, sid string) string {
	v, err := s.store.Server(sid)
	if err != nil {
		v = &store.Server{}
	}
	return s.reportURL(r, v)
}

func (s *Server) sshInstallRoutes(a func(string, http.HandlerFunc)) {
	type body struct {
		Override        map[string]any `json:"sshAuthOverride"`
		AllowRemoteExec bool           `json:"allowRemoteExec"`
	}
	sshFail := func(w http.ResponseWriter, code, msg, log string, unknown bool) {
		writeJSON(w, 200, map[string]any{"success": false, "status": 0, "code": 0, "errorCode": code, "message": msg, "msg": msg,
			"log": log, "resultUnknown": unknown})
	}
	a("POST /admin/servers/{sid}/probe-install-ssh", func(w http.ResponseWriter, r *http.Request) {
		v, err := s.store.Server(r.PathValue("sid"))
		if err != nil {
			fail(w, 404, "NOT_FOUND", "服务器不存在")
			return
		}
		var b body
		_ = readJSON(r, &b)
		au, okA := s.authFor(r, v, b.Override)
		defer au.wipe()
		if !okA {
			sshFail(w, "SSH_CONFIG_MISSING", "该节点没有 SSH 认证，请先在编辑页保存，或输入一次性认证", "", false)
			return
		}
		e := store.Enrollment{ID: randID(12), Token: "nlx_" + randHex(20), TargetSID: v.SID, GroupID: v.GroupIDs[0],
			CreatedAt: time.Now().Unix(), ExpiresAt: time.Now().Add(10 * time.Minute).Unix()}
		if err := s.store.CreateEnrollment(e); err != nil {
			sshFail(w, "INTERNAL", "生成安装授权失败", "", false)
			return
		}
		panel := s.reportURL(r, v)
		args := shQuote(e.Token) + " " + shQuote(panel) + modeArgs(v)
		var env []string
		if b.AllowRemoteExec { // "允许面板在这台机器上运行脚本"：安装时一并打开
			env = append(env, "NODELUX_ALLOW_EXEC=1")
		}
		log, code, err := s.runScript(r.Context(), v, au, args, 5*time.Minute, env...)
		log = cleanLog(log, e.Token)
		s.audit(r, "agent_install_ssh", map[string]any{"sid": v.SID, "exitCode": code, "ok": err == nil && code == 0, "allowExec": b.AllowRemoteExec})
		switch {
		case errors.Is(err, context.DeadlineExceeded):
			sshFail(w, "SSH_TIMEOUT", "安装超时（5 分钟），脚本可能仍在节点上运行", log, true)
		case err != nil:
			sshFail(w, "SSH_FAILED", err.Error(), log, false)
		case code != 0:
			msg := "安装脚本执行失败（退出码 " + strconv.Itoa(code) + "）"
			if strings.Contains(log, "sudo") && au.Username != "root" {
				msg += "：当前 SSH 用户不是 root，且没有免密 sudo"
			}
			sshFail(w, "INSTALL_FAILED", msg, log, false)
		default:
			writeJSON(w, 200, map[string]any{"success": true, "status": 1, "code": 1, "message": "Agent 安装脚本已执行，正在等待节点上线",
				"msg": "Agent 安装脚本已执行", "log": log, "mode": map[string]any{"desiredMode": "active", "effectiveMode": "active"}})
		}
	})
	a("POST /admin/servers/{sid}/remove", func(w http.ResponseWriter, r *http.Request) {
		v, err := s.store.Server(r.PathValue("sid"))
		if err != nil {
			fail(w, 404, "NOT_FOUND", "服务器不存在")
			return
		}
		var b body
		_ = readJSON(r, &b)
		au, okA := s.authFor(r, v, b.Override)
		defer au.wipe()
		if !okA {
			sshFail(w, "SSH_CONFIG_MISSING", "该节点没有 SSH 认证；也可以在节点上执行：curl -fsSL "+origin(r)+"/nodelux/install.sh | bash -s -- uninstall", "", false)
			return
		}
		log, code, err := s.runScript(r.Context(), v, au, "uninstall", 2*time.Minute)
		log = cleanLog(log, "")
		s.audit(r, "agent_uninstall_ssh", map[string]any{"sid": v.SID, "exitCode": code, "ok": err == nil && code == 0})
		switch {
		case errors.Is(err, context.DeadlineExceeded):
			sshFail(w, "SSH_TIMEOUT", "卸载超时，结果未知", log, true)
		case err != nil:
			sshFail(w, "SSH_FAILED", err.Error(), log, false)
		case code != 0:
			sshFail(w, "UNINSTALL_FAILED", "卸载脚本执行失败（退出码 "+strconv.Itoa(code)+"）", log, false)
		default:
			s.hub.Kick(v.SID, "uninstalled")
			writeJSON(w, 200, map[string]any{"success": true, "status": 1, "code": 1, "message": "已卸载 Agent", "msg": "已卸载 Agent", "log": log})
		}
	})
	// 编辑页"显示已保存密码"：需要重新验证身份
	a("POST /admin/servers/{sid}/reveal-secret", func(w http.ResponseWriter, r *http.Request) {
		if s.needReauth(w, r) {
			return
		}
		var b struct {
			Field string `json:"field"`
		}
		_ = readJSON(r, &b)
		v, err := s.store.Server(r.PathValue("sid"))
		if err != nil {
			fail(w, 404, "NOT_FOUND", "服务器不存在")
			return
		}
		sa, _ := s.savedAuth(v)
		defer sa.wipe()
		var val string
		switch b.Field {
		case "password":
			val = sa.Password
		case "passphrase":
			val = sa.Passphrase
		default:
			fail(w, 400, "BAD_FIELD", "只能查看密码或私钥口令")
			return
		}
		s.audit(r, "ssh_secret_revealed", map[string]any{"sid": v.SID, "field": b.Field})
		s.securityEvent("sensitiveExport", "SSH 密码已被查看", "服务器「"+v.Name+"」保存的 SSH 密码或私钥口令已被管理员查看（来源 IP "+clientIP(r)+"）")
		ok(w, map[string]any{b.Field: val})
	})
}

// ---------- 定时任务：在节点上执行脚本 ----------

// runAgentScript 用编辑页保存的认证登录节点，把脚本交给 bash 执行，输出最多保留 64KB。
func (s *Server) runAgentScript(p map[string]any) (map[string]any, error) {
	sid, _ := p["sid"].(string)
	script, _ := p["script"].(string)
	to := 120
	switch x := p["timeoutSec"].(type) {
	case float64:
		to = int(x)
	case int:
		to = x
	}
	v, err := s.store.Server(sid)
	if err != nil {
		return map[string]any{"message": "节点已删除"}, errors.New("节点已删除")
	}
	via, why := s.canRunScript(v)
	switch via {
	case "":
		return map[string]any{"message": why}, errors.New(why)
	case "agent":
		ctx, cancel := context.WithTimeout(context.Background(), time.Duration(to)*time.Second+60*time.Second)
		defer cancel()
		res, err := s.agentExec(ctx, v.SID, script, to, 64<<10)
		ar := map[string]any{"output": ansiRe.ReplaceAllString(res.Output, ""), "truncated": res.Truncated, "via": "agent"}
		switch {
		case err != nil:
			ar["message"] = err.Error()
			return ar, err
		case res.TimedOut:
			ar["timedOut"], ar["message"] = true, "脚本执行超时（"+strconv.Itoa(to)+" 秒）"
			return ar, errors.New(ar["message"].(string))
		case res.Error != "":
			ar["message"] = res.Error
			return ar, errors.New(res.Error)
		}
		ar["exitCode"] = res.ExitCode
		if res.ExitCode != 0 {
			ar["message"] = "脚本退出码 " + strconv.Itoa(res.ExitCode)
			return ar, errors.New(ar["message"].(string))
		}
		return ar, nil
	}
	au, okA := s.savedAuth(v)
	defer au.wipe()
	if !okA {
		return map[string]any{"message": "节点没有保存 SSH 认证"}, errors.New("节点没有保存 SSH 认证，请在服务器编辑页填写")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Duration(to)*time.Second+20*time.Second)
	defer cancel()
	c, err := s.dialSSH(ctx, v.SID, au)
	if err != nil {
		return map[string]any{"message": err.Error()}, err
	}
	defer c.Close()
	sess, err := c.NewSession()
	if err != nil {
		return map[string]any{"message": "打开会话失败"}, err
	}
	defer sess.Close()
	var out capBuf
	out.max = 64 << 10
	sess.Stdout, sess.Stderr = &out, &out
	sess.Stdin = strings.NewReader(script)
	done := make(chan error, 1)
	go func() { done <- sess.Run("bash -s") }()
	rctx, rcancel := context.WithTimeout(ctx, time.Duration(to)*time.Second)
	defer rcancel()
	ar := map[string]any{}
	select {
	case <-rctx.Done():
		_ = sess.Signal(ssh.SIGKILL)
		ar["timedOut"], ar["output"], ar["truncated"] = true, ansiRe.ReplaceAllString(out.String(), ""), len(out.b) >= out.max
		ar["message"] = "脚本执行超时（" + strconv.Itoa(to) + " 秒）"
		return ar, errors.New(ar["message"].(string))
	case err = <-done:
	}
	code := 0
	var ee *ssh.ExitError
	if errors.As(err, &ee) {
		code, err = ee.ExitStatus(), nil
	}
	ar["output"], ar["truncated"], ar["exitCode"] = ansiRe.ReplaceAllString(out.String(), ""), len(out.b) >= out.max, code
	if err != nil {
		ar["message"] = err.Error()
		return ar, err
	}
	if code != 0 {
		ar["message"] = "脚本退出码 " + strconv.Itoa(code)
		return ar, errors.New(ar["message"].(string))
	}
	return ar, nil
}

// ---------- 主动模式全局策略 ----------
// 我们的探针只有"主动模式"（探针连面板）；被动模式（面板连探针 9999 端口）不提供。

type agentStrategy struct {
	ReportServer       string `json:"reportServer"`
	ReportInterval     int    `json:"reportInterval"`
	TaskPollInterval   int    `json:"taskPollInterval"`
	TaskPollMaxBatch   int    `json:"taskPollMaxBatch"`
	AutoUpgradeEnabled bool   `json:"autoUpgradeEnabled"`
}

func (s *Server) agentStrategy() agentStrategy {
	st := agentStrategy{ReportInterval: 2, TaskPollInterval: 5, TaskPollMaxBatch: 20}
	_, _ = s.store.GetSetting("agents.strategy", &st)
	return st
}

func (s *Server) strategyRoutes(a func(string, http.HandlerFunc)) {
	view := func(r *http.Request) map[string]any {
		st := s.agentStrategy()
		rs := st.ReportServer
		if rs == "" {
			rs = origin(r)
		}
		return map[string]any{"reportServer": rs, "reportInterval": st.ReportInterval, "taskPollInterval": st.TaskPollInterval,
			"taskPollMaxBatch": st.TaskPollMaxBatch, "autoUpgradeEnabled": st.AutoUpgradeEnabled}
	}
	a("GET /api/admin/servers/active-probes/strategy", func(w http.ResponseWriter, r *http.Request) { okMsg(w, "ok", view(r)) })
	a("POST /api/admin/servers/active-probes/strategy", func(w http.ResponseWriter, r *http.Request) {
		var b map[string]any
		_ = readJSON(r, &b)
		st := s.agentStrategy()
		if v, okV := b["reportServer"].(string); okV {
			v = strings.TrimRight(strings.TrimSpace(v), "/")
			if v != "" && !validHTTPURL(v) {
				fail(w, 400, "INVALID_URL", "上报地址需为完整的 http:// 或 https:// 地址")
				return
			}
			if v == origin(r) {
				v = ""
			}
			st.ReportServer = v
		}
		num := func(k string, lo, hi int, dst *int) bool {
			x, has := b[k]
			if !has {
				return true
			}
			f, okF := x.(float64)
			if !okF {
				if s2, okS := x.(string); okS {
					n, err := strconv.Atoi(strings.TrimSpace(s2))
					f, okF = float64(n), err == nil
				}
			}
			if !okF || f < float64(lo) || f > float64(hi) || f != float64(int(f)) {
				return false
			}
			*dst = int(f)
			return true
		}
		if !num("reportInterval", 1, 60, &st.ReportInterval) || !num("taskPollInterval", 1, 300, &st.TaskPollInterval) ||
			!num("taskPollMaxBatch", 1, 100, &st.TaskPollMaxBatch) {
			fail(w, 400, "INVALID_VALUE", "数值超出范围")
			return
		}
		if v, okV := b["autoUpgradeEnabled"].(bool); okV {
			st.AutoUpgradeEnabled = v
		}
		if err := s.store.SetSetting("agents.strategy", st); err != nil {
			fail(w, 500, "INTERNAL", "保存失败")
			return
		}
		s.agentsMu.Lock()
		sids := slices.Collect(maps.Keys(s.agents))
		s.agentsMu.Unlock()
		for _, sid := range sids {
			go s.pushAgentConfig(sid) // 新的上报间隔马上下发
		}
		s.audit(r, "agent_strategy_updated", map[string]any{"reportServer": st.ReportServer, "autoUpgrade": st.AutoUpgradeEnabled})
		okMsg(w, "已保存全局策略", view(r))
	})
	a("POST /api/admin/servers/{sid}/mode-switch/preflight", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			TargetMode  string `json:"targetMode"` // 后台实际发的字段
			DesiredMode string `json:"desiredMode"`
			Mode        string `json:"mode"`
			Port        int    `json:"port"`
		}
		_ = readJSON(r, &b)
		m := b.TargetMode
		if m == "" {
			m = b.DesiredMode
		}
		if m == "" {
			m = b.Mode
		}
		v, err := s.store.Server(r.PathValue("sid"))
		if err != nil {
			fail(w, 404, "NOT_FOUND", "服务器不存在")
			return
		}
		passive := m == "passive"
		online := s.agent(v.SID) != nil
		_, port, host := apiInfo(v)
		checks := []any{}
		errs := []string{}
		add := func(key, label string, okC bool, msg string) {
			checks = append(checks, map[string]any{"key": key, "ok": okC, "label": label, "message": msg})
			if !okC {
				errs = append(errs, msg)
			}
		}
		if online {
			add("control_plane", "探针连接", true, map[bool]string{true: "探针在线", false: "探针在线，切换后会自动改配置并重启"}[passive])
		} else {
			add("control_plane", "探针连接", true, "探针当前不在线：设置先保存，等探针下次连上时自动切换")
		}
		sup := s.agentSupportsPassive(v)
		if online || v.AgentVersion != "" {
			msg := "探针版本支持切换"
			if !sup {
				msg = "探针版本过旧，请先升级 Agent 到 " + protocol.Version + " 或以上"
			}
			add("agent_version", "探针版本", sup, msg)
		}
		if passive && b.Port >= 1 && b.Port <= 65535 {
			port = b.Port
		}
		if passive {
			add("local_switch", "在节点上切换", true, fmt.Sprintf("为了安全，面板不能远程让探针开端口。保存后请登录这台服务器运行：sudo nlxa mode passive %d", port))
			add("address", "连接地址", host != "", map[bool]string{true: "面板将连接 " + net.JoinHostPort(strings.Trim(host, "[]"), strconv.Itoa(port)),
				false: "节点没有 IP 地址，请先填写节点 IP 或 Agent API 地址"}[host != ""])
			add("firewall", "端口放行", true, fmt.Sprintf("请在节点防火墙放行 %d 端口（建议只放行面板的 IP）", port))
		} else {
			add("report", "上报地址", true, "探针将主动连接 "+s.reportURL(r, v))
		}
		if len(errs) > 0 {
			writeJSON(w, 200, map[string]any{"success": false, "message": errs[0], "data": map[string]any{"ok": false, "checks": checks, "errors": errs}})
			return
		}
		okMsg(w, "预检通过", map[string]any{"ok": true, "checks": checks, "errors": []any{}})
	})
}
