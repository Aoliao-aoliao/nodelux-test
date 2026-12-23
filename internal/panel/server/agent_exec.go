package server

// "允许面板运行脚本"开关：
//   - 开关在节点上：nlxa exec on / 安装时 NODELUX_ALLOW_EXEC=1；面板只能"远程关闭"（节点下次联系面板时生效）或"经 SSH 打开"（用已保存的 SSH 替你执行 nlxa exec on）。
//   - 新装的节点默认关；0.3.3 之前装的探针升级后保持允许；更旧、没有开关的探针显示"允许（Agent 版本较旧）"。
//   - 允许时，节点脚本优先经探针执行（不需要 SSH）；探针不在线时用已保存的 SSH。

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"runtime"
	"slices"
	"strings"
	"sync"
	"time"

	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

const settingAgentExec = "agents.exec"
const settingAgentAutoUp = "agents.auto_upgrade"

type execInfo struct {
	State      string `json:"state"` // on / off（探针上报）
	PendingOff bool   `json:"pendingOff,omitempty"`
	At         int64  `json:"at"`
}

var (
	execInfoMu sync.Mutex
	execWaitMu sync.Mutex
	execWait   = map[string]*execWaiter{}
)

// execWaiter 一个经探针执行、正在等结果的脚本。
type execWaiter struct {
	sid       string
	conn      *agentConn // 从哪条连接发下去的；探针重连后换成新的
	ch        chan protocol.ExecResult
	cancelled time.Time // 取消时探针不在线：重新连上后再通知它停
}

func (s *Server) execInfos() map[string]*execInfo {
	m := map[string]*execInfo{}
	_, _ = s.store.GetSetting(settingAgentExec, &m)
	return m
}

func (s *Server) execInfo(sid string) execInfo {
	execInfoMu.Lock()
	defer execInfoMu.Unlock()
	if x := s.execInfos()[sid]; x != nil {
		return *x
	}
	return execInfo{}
}

func (s *Server) updateExecInfo(sid string, f func(x *execInfo)) (execInfo, error) {
	execInfoMu.Lock()
	defer execInfoMu.Unlock()
	m := s.execInfos()
	x := m[sid]
	if x == nil {
		x = &execInfo{}
		m[sid] = x
	}
	f(x)
	x.At = time.Now().Unix()
	return *x, s.store.SetSetting(settingAgentExec, m)
}

func (s *Server) dropExecInfo(sid string) {
	execInfoMu.Lock()
	defer execInfoMu.Unlock()
	m := s.execInfos()
	if _, ok := m[sid]; ok {
		delete(m, sid)
		_ = s.store.SetSetting(settingAgentExec, m)
	}
	up := map[string]bool{}
	_, _ = s.store.GetSetting(settingAgentAutoUp, &up)
	if _, ok := up[sid]; ok {
		delete(up, sid)
		_ = s.store.SetSetting(settingAgentAutoUp, up)
	}
}

// agentExecHello 探针连上时：记下开关状态；有待生效的关闭要求就下发。
func (s *Server) agentExecHello(sid string, h protocol.Hello, ac interface{ Send(string, any) error }) {
	if h.AutoUpgrade != nil {
		execInfoMu.Lock()
		m := map[string]bool{}
		_, _ = s.store.GetSetting(settingAgentAutoUp, &m)
		if cur, ok := m[sid]; !ok || cur != *h.AutoUpgrade {
			m[sid] = *h.AutoUpgrade
			_ = s.store.SetSetting(settingAgentAutoUp, m)
		}
		execInfoMu.Unlock()
	}
	if h.AllowExec == nil {
		return
	}
	on := *h.AllowExec
	x, _ := s.updateExecInfo(sid, func(x *execInfo) {
		x.State = map[bool]string{true: "on", false: "off"}[on]
		if !on {
			x.PendingOff = false
		}
	})
	if on && x.PendingOff {
		_ = ac.Send("exec_off", map[string]any{})
	}
}

func (s *Server) agentExecState(sid string, raw json.RawMessage) {
	var st protocol.ExecState
	if json.Unmarshal(raw, &st) != nil {
		return
	}
	s.updateExecInfo(sid, func(x *execInfo) {
		x.State = map[bool]string{true: "on", false: "off"}[st.AllowExec]
		if !st.AllowExec {
			x.PendingOff = false
		}
	})
}

// nodeAutoUpgrade 节点上用 nlxa 设过自动升级就以节点为准，否则跟随全局策略。
func (s *Server) nodeAutoUpgrade(sid string) bool {
	m := map[string]bool{}
	_, _ = s.store.GetSetting(settingAgentAutoUp, &m)
	if v, ok := m[sid]; ok {
		return v
	}
	return s.agentStrategy().AutoUpgradeEnabled
}

func nodeOS(v *store.Server) string {
	goos, _ := hostOSArch(v)
	if goos == "" && v.Platform == "windows" {
		return "windows"
	}
	return goos
}

func (s *Server) hasSavedSSH(sid string) bool {
	st := s.credState(sid)
	return st["hasSavedPassword"] == true || st["hasSavedPrivateKey"] == true
}

// execStateOf on / off / legacy / unsupported / unknown
func (s *Server) execStateOf(v *store.Server) (string, execInfo) {
	x := s.execInfo(v.SID)
	if o := nodeOS(v); o != "" && o != "linux" {
		return "unsupported", x
	}
	if x.State != "" && hasFeature(v, protocol.FeatureExec) {
		return x.State, x
	}
	if hasFeature(v, protocol.FeatureExec) {
		return "unknown", x
	}
	if v.AgentVersion != "" {
		if execOff(v) { // 旧版探针：沿用以前面板上的关闭标记
			return "off", x
		}
		return "legacy", x
	}
	return "unknown", x
}

func execOff(v *store.Server) bool { return v.DataString("execOff") == "1" }

func (s *Server) execState(v *store.Server) map[string]any {
	state, x := s.execStateOf(v)
	hasSSH := s.hasSavedSSH(v.SID)
	transport := "ssh"
	if s.agent(v.SID) != nil && hasFeature(v, protocol.FeatureExec) {
		transport = "agent"
	}
	cmd := ""
	if state == "off" {
		cmd = "sudo nlxa exec on"
	}
	return map[string]any{"sid": v.SID, "state": state, "pendingOff": x.PendingOff && (state == "on" || state == "unknown"), "canUseSsh": state == "off" && hasSSH,
		"hasSsh": hasSSH, "openCommand": cmd, "transport": transport}
}

// canRunScript 节点脚本能不能在这台机器上跑，以及走哪条路。
func (s *Server) canRunScript(v *store.Server) (via string, reason string) {
	state, _ := s.execStateOf(v)
	online := s.agent(v.SID) != nil && hasFeature(v, protocol.FeatureExec)
	hasSSH := s.hasSavedSSH(v.SID)
	switch state {
	case "unsupported":
		return "", "只有 Linux 节点能运行节点脚本"
	case "off":
		return "", "未允许运行脚本"
	case "unknown":
		return "", "还没收到这台机器的上报"
	case "legacy":
		if hasSSH {
			return "ssh", ""
		}
		return "", "Agent 版本较旧，需先升级 Agent 或保存 SSH 认证"
	}
	if online {
		return "agent", ""
	}
	if hasSSH {
		return "ssh", ""
	}
	return "", "节点不在线"
}

// scriptNodes 定时任务可选的节点。
func (s *Server) scriptNodes() []map[string]any {
	list, _ := s.store.Servers()
	out := []map[string]any{}
	for _, v := range list {
		if o := nodeOS(v); v.Platform == "windows" || (o != "" && o != "linux") {
			continue
		}
		via, reason := s.canRunScript(v)
		var r any
		if via == "" {
			r = reason
		}
		state, _ := s.execStateOf(v)
		cmd := ""
		if state == "off" { // 别的原因（离线、版本旧）运行这条命令没用
			cmd = "sudo nlxa exec on"
		}
		out = append(out, map[string]any{"sid": v.SID, "name": v.Name, "execDisabled": via == "", "reason": r,
			"openGuide": map[string]any{"canUseSsh": state == "off" && s.hasSavedSSH(v.SID), "command": cmd}})
	}
	return out
}

// agentExec 经探针执行脚本并等结果。超时返回 context.DeadlineExceeded、取消返回 context.Canceled；
// 没能确认脚本已经停下的，错误里再带上 errMaybeRunning。
func (s *Server) agentExec(ctx context.Context, sid, script string, timeoutSec, maxOut int) (protocol.ExecResult, error) {
	none := protocol.ExecResult{ExitCode: -1}
	a := s.agent(sid)
	if a == nil {
		return none, errors.New("节点不在线")
	}
	q := protocol.ExecReq{ID: randHex(10), Script: script, TimeoutSec: timeoutSec, MaxOutput: min(maxOut, protocol.MaxExecOutput)}
	x := &execWaiter{sid: sid, conn: a, ch: make(chan protocol.ExecResult, 1)}
	execWaitMu.Lock()
	execWait[q.ID] = x
	execWaitMu.Unlock()
	drop := func() { execWaitMu.Lock(); delete(execWait, q.ID); execWaitMu.Unlock() }
	if s.agent(sid) != a || a.Send("exec", q) != nil {
		drop()
		return none, errors.New("节点的连接刚断开，脚本没有发下去，请稍后重试")
	}
	done := func(r protocol.ExecResult) (protocol.ExecResult, error) {
		switch {
		case r.TimedOut:
			return r, context.DeadlineExceeded
		case r.Denied || r.Error != "":
			return r, errors.New(firstNonEmpty(r.Error, "这台机器没有允许面板运行脚本"))
		}
		return r, nil
	}
	select {
	case r := <-x.ch:
		return done(r)
	case <-ctx.Done():
	case <-time.After(time.Duration(timeoutSec)*time.Second + 45*time.Second):
		drop()
		return none, errors.New("没等到节点返回结果（节点可能已断开），脚本可能还在运行")
	}
	execWaitMu.Lock()
	x.cancelled = time.Now()
	execWaitMu.Unlock()
	if a = s.agent(sid); a != nil && a.Send("exec_cancel", map[string]any{"id": q.ID}) == nil {
		select { // 探针停掉脚本后会把结果送回来
		case r := <-x.ch:
			if r.Error == "" && !r.TimedOut { // 取消之前就已经跑完了
				return r, nil
			}
			return r, ctx.Err()
		case <-time.After(8 * time.Second):
		}
	}
	return none, errors.Join(ctx.Err(), errMaybeRunning)
}

func (s *Server) agentExecResult(sid string, raw json.RawMessage, ac *agentConn) {
	var r protocol.ExecResult
	if json.Unmarshal(raw, &r) != nil {
		return
	}
	_ = ac.Send("exec_ack", map[string]any{"id": r.ID}) // 探针收到后就不再补送
	r.Error = cutUTF8(r.Error, 1000)
	if len(r.Output) > protocol.MaxExecOutput {
		r.Output, r.Truncated = cutUTF8(r.Output, protocol.MaxExecOutput), true
	}
	execWaitMu.Lock()
	defer execWaitMu.Unlock()
	if x := execWait[r.ID]; x != nil && x.sid == sid {
		delete(execWait, r.ID)
		x.ch <- r
	}
}

// agentExecSync 探针重新连上时核对还在等结果的脚本：它报了编号的接着等（已取消的通知它停），没报的说明结果拿不到了。
func (s *Server) agentExecSync(sid string, h protocol.Hello, ac *agentConn) {
	var stop []string
	execWaitMu.Lock()
	for id, x := range execWait {
		switch {
		case !x.cancelled.IsZero() && time.Since(x.cancelled) > 2*time.Hour:
			delete(execWait, id)
		case x.sid != sid || x.conn == ac:
		case !slices.Contains(h.Execs, id):
			delete(execWait, id)
			x.ch <- protocol.ExecResult{ID: id, ExitCode: -1, Error: "探针断线或重启过，没拿到结果：脚本可能没执行，也可能只执行了一部分"}
		case !x.cancelled.IsZero():
			stop = append(stop, id)
			x.conn = ac
		default:
			x.conn = ac
		}
	}
	execWaitMu.Unlock()
	for _, id := range stop {
		_ = ac.Send("exec_cancel", map[string]any{"id": id})
	}
}

func (s *Server) execRoutes(a func(string, http.HandlerFunc)) {
	a("GET /admin/servers/{sid}/agent-exec", func(w http.ResponseWriter, r *http.Request) {
		v, err := s.store.Server(r.PathValue("sid"))
		if err != nil {
			legacyFail(w, 404, "NOT_FOUND", "服务器不存在")
			return
		}
		legacyOK(w, s.execState(v))
	})
	a("POST /admin/servers/{sid}/agent-exec/{action}", func(w http.ResponseWriter, r *http.Request) {
		v, err := s.store.Server(r.PathValue("sid"))
		if err != nil {
			legacyFail(w, 404, "NOT_FOUND", "服务器不存在")
			return
		}
		state, _ := s.execStateOf(v)
		act := r.PathValue("action")
		msg := ""
		switch act {
		case "disable":
			switch state {
			case "legacy":
				legacyFail(w, 400, "AGENT_TOO_OLD", "旧版 Agent 不受这个开关管，升级 Agent 后才能远程关闭")
				return
			case "off":
				msg = "这台机器本来就不允许运行脚本"
			case "unsupported":
				legacyFail(w, 400, "UNSUPPORTED", "只有 Linux 节点支持面板运行脚本")
				return
			default:
				if _, err := s.updateExecInfo(v.SID, func(x *execInfo) { x.PendingOff = true }); err != nil {
					legacyFail(w, 500, "SAVE_FAILED", "保存失败")
					return
				}
				if ac := s.agent(v.SID); ac != nil && hasFeature(v, protocol.FeatureExec) {
					_ = ac.Send("exec_off", map[string]any{})
				}
				msg = "已发出关闭要求，节点下次联系面板时生效"
			}
		case "cancel":
			if _, err := s.updateExecInfo(v.SID, func(x *execInfo) { x.PendingOff = false }); err != nil {
				legacyFail(w, 500, "SAVE_FAILED", "保存失败")
				return
			}
			msg = "已取消关闭要求"
		case "open-ssh":
			if state != "off" {
				msg = "这台机器已经允许运行脚本"
				break
			}
			if m, err := s.execOpenSSH(r.Context(), v); err != nil {
				legacyFail(w, 400, "OPEN_FAILED", err.Error())
				s.audit(r, "agent_exec_open_ssh", map[string]any{"sid": v.SID, "ok": false})
				return
			} else {
				msg = m
			}
			if execOff(v) { // 清掉旧的面板侧关闭标记
				v.SetData("execOff", nil)
				_ = s.store.SaveServer(v)
			}
		default:
			legacyFail(w, 400, "INVALID_ACTION", "操作无效")
			return
		}
		s.audit(r, "agent_exec_"+strings.ReplaceAll(act, "-", "_"), map[string]any{"sid": v.SID})
		writeJSON(w, 200, map[string]any{"status": 1, "code": 1, "success": true, "message": msg, "msg": msg, "data": s.execState(v)})
	})
}

// execOpenSSH 用已保存的 SSH 在节点上执行 nlxa exec on（不会替你输入 sudo 密码）。
func (s *Server) execOpenSSH(ctx context.Context, v *store.Server) (string, error) {
	au, okA := s.savedAuth(v)
	defer au.wipe()
	if !okA {
		return "", errors.New("这台机器没有保存 SSH 认证，面板做不到这一步：请登录节点执行 sudo nlxa exec on")
	}
	if !hasFeature(v, protocol.FeatureExec) && v.AgentVersion != "" {
		return "", errors.New("Agent 版本较旧，没有 nlxa 命令：请先升级 Agent")
	}
	cmd := `sh -c 'PATH=$PATH:/usr/local/bin; exec nlxa exec on'`
	if au.Username != "root" { // CentOS、RHEL 上 sudo 的 PATH 里没有 /usr/local/bin，写完整路径
		cmd = "sudo -n /usr/local/bin/nlxa exec on"
	}
	cctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	out, code, err := s.sshRun(cctx, v, au, cmd, "", 45*time.Second, 16<<10)
	if err != nil {
		return "", errors.New("SSH 连接失败：" + err.Error())
	}
	low := strings.ToLower(out)
	switch {
	case code == 0:
		return "已打开：面板可以在这台机器上运行脚本", nil
	case strings.Contains(low, "password is required") || strings.Contains(low, "a terminal is required"):
		return "", errors.New("SSH 账号执行 sudo 需要密码，面板不会替你输入：请登录那台机器，手动执行 sudo nlxa exec on")
	case code == 127 || strings.Contains(low, "not found"):
		return "", errors.New("Agent 版本较旧，没有 nlxa 命令：请先升级 Agent")
	default:
		return "", errors.New("执行 nlxa exec on 失败：" + strings.TrimSpace(cutUTF8(ansiRe.ReplaceAllString(out, ""), 300)))
	}
}

// agentLatest 给节点上的 nlxa upgrade 用：面板自带的最新探针版本和哈希。
func (s *Server) agentLatest(w http.ResponseWriter, r *http.Request) {
	goos, arch := r.URL.Query().Get("os"), r.URL.Query().Get("arch")
	if goos == "" {
		goos, arch = runtime.GOOS, runtime.GOARCH
	}
	file, sum, err := s.agentBin(goos, arch)
	if err != nil {
		writeJSON(w, 404, map[string]any{"error": err.Error()})
		return
	}
	writeJSON(w, 200, map[string]any{"version": protocol.Version, "file": file, "sha256": sum})
}
