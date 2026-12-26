package server

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"net"
	"net/http"
	"net/url"
	"nodelux/internal/agentinstall"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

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
	out := &capBuf{max: max}
	rctx, cancel := context.WithTimeout(ctx, to)
	defer cancel()
	code, err := sshExec(rctx, c, cmd, stdin, out, out)
	return out.String(), code, err
}

func shQuote(s string) string { return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'" }

func cleanLog(log, secret string) string {
	log = ansiRe.ReplaceAllString(log, "")
	if secret != "" {
		log = strings.ReplaceAll(log, secret, "nlx_****")
	}
	return log
}

// reportURL 编辑页里显示的上报地址：节点单独设置 > 全局 > 现在连着的 > 打开后台的地址。
// 只用来显示和填表单：现在连着的是节点自己报的，装探针用哪个看 installURL，节点真正连着哪个看 panelOf。
func (s *Server) reportURL(r *http.Request, v *store.Server) string {
	if u := s.wantPanel(v); u != "" {
		return u
	}
	if a := s.agent(v.SID); a != nil {
		if u := a.panelURL(); u != "" && !loopbackURL(u) {
			return u
		}
	}
	return origin(r)
}

// installURL 安装、重装命令和 SSH 安装里的面板地址：节点单独设置 > 全局 > 打开后台的地址。
// 不用节点自己报的：脚本和程序从这个地址下载、用 root 运行，拿到一台节点密钥的人不能指定它。
func (s *Server) installURL(r *http.Request, v *store.Server) string {
	if u := s.wantPanel(v); u != "" {
		return u
	}
	o := origin(r)
	if h, https := panelHost(o); !https { // 反向代理没告诉面板外面是 https，节点却是用 https 连同一个域名的
		if nh, nhttps := panelHost(s.panelOf(v)); nhttps && h != "" && nh == h {
			return "https://" + h
		}
	}
	return o
}

// panelHost 面板地址里的域名和端口（默认端口去掉、统一小写），是不是 https；不是正常地址时为空。
func panelHost(u string) (host string, https bool) {
	p, err := url.Parse(u)
	if err != nil || p.Host == "" || p.User != nil || p.Scheme != "http" && p.Scheme != "https" {
		return "", false
	}
	https = p.Scheme == "https"
	return strings.TrimSuffix(strings.ToLower(p.Host), map[bool]string{true: ":443", false: ":80"}[https]), https
}

// installWhy 要不要先让站长确认地址再经 SSH 安装：没设过上报地址，节点上次连的又不是打开后台的这个地址。
// 直接用哪个都可能不对：节点报的不可信，打开后台用的（比如内网 IP）节点不一定访问得到。不用确认时返回空。
func (s *Server) installWhy(r *http.Request, v *store.Server) string {
	if s.wantPanel(v) != "" {
		return ""
	}
	last, o := s.panelOf(v), origin(r)
	h, _ := panelHost(o)
	if nh, _ := panelHost(last); last == "" || loopbackURL(last) || nh == h {
		return ""
	}
	return "这台节点上次连的是 " + truncate(last, 200) + "，和你现在打开后台的地址 " + o + " 不一样。先在编辑页的「上报地址」里填好正确的地址并保存，再试一次"
}

// installScriptPath 安装脚本的位置。命令里要拼在上报地址后面：节点能连的是那个地址，打开后台的地址（比如内网 IP）它不一定访问得到。
const installScriptPath = "/nodelux/install-nodelux-agent.sh"

func loopbackURL(u string) bool {
	p, err := url.Parse(u)
	if err != nil {
		return true
	}
	ip := net.ParseIP(p.Hostname())
	return p.Hostname() == "localhost" || ip != nil && ip.IsLoopback()
}

// globalReport 全局设好的上报地址：接入设置 > 全局策略；都没设返回空。
func (s *Server) globalReport() string {
	if u := s.discoveryConfig().ReportServerURL; u != "" {
		return u
	}
	return s.agentStrategy().ReportServer
}

// enrollURL 安装命令里的面板地址：重装某台节点用给它单独设的，新节点用全局默认。
func (s *Server) enrollURL(r *http.Request, sid string) string {
	v, err := s.store.Server(sid)
	if err != nil {
		v = &store.Server{}
	}
	return s.installURL(r, v)
}

func (s *Server) sshInstallRoutes(a func(string, http.HandlerFunc)) {
	type body struct {
		Override        map[string]any `json:"sshAuthOverride"`
		AllowRemoteExec bool           `json:"allowRemoteExec"`
	}
	a("POST /admin/servers/{sid}/probe-install-ssh", func(w http.ResponseWriter, r *http.Request) {
		v, err := s.store.Server(r.PathValue("sid"))
		if rowMissing(w, err, "服务器不存在") {
			return
		}
		var b body
		_ = readJSON(r, &b)
		au, okA := s.authFor(r, v, b.Override)
		defer au.wipe()
		if !okA {
			writeJSON(w, 200, sshFailed("SSH_CONFIG_MISSING", "该节点没有 SSH 认证，请先在编辑页保存，或输入一次性认证", "", false))
			return
		}
		if why := s.installWhy(r, v); why != "" {
			writeJSON(w, 200, sshFailed("REPORT_SERVER_UNCONFIRMED", why, "", false))
			return
		}
		cred, panel := au, s.installURL(r, v)
		s.remoteRun(w, v.SID, "安装 Agent", func() map[string]any {
			defer cred.wipe()
			gid := "default"
			if len(v.GroupIDs) > 0 {
				gid = v.GroupIDs[0]
			}
			e := store.Enrollment{ID: randID(12), Token: "nlx_" + randHex(20), TargetSID: v.SID, GroupID: gid,
				CreatedAt: time.Now().Unix(), ExpiresAt: time.Now().Add(10 * time.Minute).Unix()}
			if err := s.store.CreateEnrollment(e); err != nil {
				return sshFailed("INTERNAL", "生成安装授权失败", "", false)
			}
			args := shQuote(e.Token) + " " + shQuote(panel) + modeArgs(v)
			var env []string
			if b.AllowRemoteExec { // "允许面板在这台机器上运行脚本"：安装时一并打开
				env = append(env, "NODELUX_ALLOW_EXEC=1")
			}
			log, code, err := s.runScript(context.Background(), v, cred, args, 5*time.Minute, env...)
			log = cleanLog(log, e.Token)
			s.audit(r, "agent_install_ssh", map[string]any{"sid": v.SID, "exitCode": code, "ok": err == nil && code == 0, "allowExec": b.AllowRemoteExec})
			switch {
			case errors.Is(err, context.DeadlineExceeded):
				return sshFailed("SSH_TIMEOUT", "安装超时（5 分钟），脚本可能仍在节点上运行", log, true)
			case err != nil:
				return sshFailed("SSH_FAILED", err.Error(), log, errors.Is(err, errSSHLost))
			case code != 0:
				return sshFailed("INSTALL_FAILED", installErr("安装", code, log, cred.Username), log, false)
			}
			mode := "active"
			if passive, _, _ := apiInfo(v); passive {
				mode = "passive"
			}
			return map[string]any{"success": true, "status": 1, "code": 1, "message": "Agent 安装脚本已执行，正在等待节点上线",
				"msg": "Agent 安装脚本已执行", "log": log, "mode": map[string]any{"desiredMode": mode, "effectiveMode": mode}}
		})
	})
	s.remoteJobRoutes(a)
	a("POST /admin/servers/{sid}/remove", func(w http.ResponseWriter, r *http.Request) {
		v, err := s.store.Server(r.PathValue("sid"))
		if rowMissing(w, err, "服务器不存在") {
			return
		}
		var b body
		_ = readJSON(r, &b)
		au, okA := s.authFor(r, v, b.Override)
		defer au.wipe()
		if !okA {
			writeJSON(w, 200, sshFailed("SSH_CONFIG_MISSING", "该节点没有 SSH 认证；也可以在节点上执行：curl -fsSL "+shQuote(s.installURL(r, v)+installScriptPath)+" | bash -s -- uninstall", "", false))
			return
		}
		cred := au
		s.remoteRun(w, v.SID, "卸载 Agent", func() map[string]any {
			defer cred.wipe()
			log, code, err := s.runScript(context.Background(), v, cred, "uninstall", 2*time.Minute)
			log = cleanLog(log, "")
			s.audit(r, "agent_uninstall_ssh", map[string]any{"sid": v.SID, "exitCode": code, "ok": err == nil && code == 0})
			switch {
			case errors.Is(err, context.DeadlineExceeded):
				return sshFailed("SSH_TIMEOUT", "卸载超时，结果未知", log, true)
			case err != nil:
				return sshFailed("SSH_FAILED", err.Error(), log, errors.Is(err, errSSHLost))
			case code != 0:
				return sshFailed("UNINSTALL_FAILED", installErr("卸载", code, log, cred.Username), log, false)
			}
			s.hub.Kick(v.SID, "uninstalled")
			return map[string]any{"success": true, "status": 1, "code": 1, "message": "已卸载 Agent", "msg": "已卸载 Agent", "log": log}
		})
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
		if rowMissing(w, err, "服务器不存在") {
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
		if unrecorded(w, s.auditErr(r, "ssh_secret_revealed", map[string]any{"sid": v.SID, "field": b.Field}), "这次查看没能记进操作记录，所以没有显示") {
			return
		}
		s.securityEvent("sensitiveExport", "SSH 密码已被查看", "服务器「"+v.Name+"」保存的 SSH 密码或私钥口令已被管理员查看（来源 IP "+clientIP(r)+"）")
		ok(w, map[string]any{b.Field: val})
	})
}

// ---------- 定时任务：在节点上执行脚本 ----------

// runAgentScript 在节点上执行脚本（经探针，或用编辑页保存的认证登录），输出最多保留 64KB。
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
		err = goneErr(err, "节点已删除")
		return map[string]any{"message": err.Error()}, err
	}
	via, why := s.canRunScript(v)
	if via == "" {
		return map[string]any{"message": why}, errors.New(why)
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Duration(to)*time.Second+60*time.Second)
	defer cancel()
	var res protocol.ExecResult
	if via == "agent" {
		res, err = s.agentExec(ctx, v.SID, script, to, 64<<10)
	} else {
		au, okA := s.savedAuth(v)
		defer au.wipe()
		if !okA {
			return map[string]any{"message": "节点没有保存 SSH 认证"}, errors.New("节点没有保存 SSH 认证，请在服务器编辑页填写")
		}
		res, err = s.sshScript(ctx, v.SID, au, script, time.Duration(to)*time.Second, 64<<10)
	}
	ar := map[string]any{"output": ansiRe.ReplaceAllString(res.Output, ""), "truncated": res.Truncated, "via": via}
	msg := ""
	switch {
	case res.TimedOut:
		ar["timedOut"], msg = true, "脚本执行超时（"+strconv.Itoa(to)+" 秒）"+stopNote(err)
	case err != nil:
		msg = err.Error()
	default:
		ar["exitCode"] = res.ExitCode
		if res.ExitCode != 0 {
			msg = "脚本退出码 " + strconv.Itoa(res.ExitCode)
		}
	}
	if msg != "" {
		ar["message"] = msg
		return ar, errors.New(msg)
	}
	return ar, nil
}

// ---------- 主动模式全局策略 ----------
// 只管主动模式（探针连面板）的节点；被动模式（面板连探针）在 passive_mode.go。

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
			"taskPollMaxBatch": st.TaskPollMaxBatch, "autoUpgradeEnabled": st.AutoUpgradeEnabled,
			"enrollReportServer": s.discoveryConfig().ReportServerURL} // 接入设置里填了的话，这里的上报地址用不上
	}
	a("GET /api/admin/servers/active-probes/strategy", func(w http.ResponseWriter, r *http.Request) { okMsg(w, "ok", view(r)) })
	a("POST /api/admin/servers/active-probes/strategy", func(w http.ResponseWriter, r *http.Request) {
		var b map[string]any
		_ = readJSON(r, &b)
		defer editing("agents.strategy")()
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
			fail(w, 500, "INTERNAL", "保存失败", err)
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
		if rowMissing(w, err, "服务器不存在") {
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
			add("control_plane", "探针连接", true, map[bool]string{true: "探针当前不在线：设置先保存，要到那台机器上切换后才会连上", false: "探针当前不在线：设置先保存，等探针下次连上时自动切换"}[passive])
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
			how := fmt.Sprintf("保存后请登录这台服务器运行：sudo nlxa mode passive %d（用普通账号装的没有这条命令，复制安装命令重新运行一次）", port)
			if !hasNlxa(v) {
				how = "保存后复制安装命令，到那台机器重新运行一次"
			}
			add("local_switch", "在节点上切换", true, "为了安全，面板不能远程让探针开端口。"+how)
			add("address", "连接地址", host != "", map[bool]string{true: "面板将连接 " + net.JoinHostPort(strings.Trim(host, "[]"), strconv.Itoa(port)),
				false: "节点没有 IP 地址，请先填写节点 IP 或 Agent API 地址"}[host != ""])
			add("firewall", "端口放行", true, fmt.Sprintf("请在节点防火墙放行 %d 端口（建议只放行面板的 IP）", port))
		} else {
			u := s.panelOf(v) // 切成主动后连的是节点本机配置里的地址
			if u == "" {
				u = s.reportURL(r, v)
			}
			add("report", "上报地址", true, "探针将主动连接 "+u)
		}
		if len(errs) > 0 {
			writeJSON(w, 200, map[string]any{"success": false, "message": errs[0], "data": map[string]any{"ok": false, "checks": checks, "errors": errs}})
			return
		}
		okMsg(w, "预检通过", map[string]any{"ok": true, "checks": checks, "errors": []any{}})
	})
}
