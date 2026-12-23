package main

// 运行脚本：面板下发的节点脚本 / AI / MCP 命令，在没配 SSH 的节点上经探针执行。
// 只在本机打开了"允许面板运行脚本"时执行；每次执行前重新读配置，节点上 nlxa exec off 立即生效。

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"runtime"
	"slices"
	"sync"
	"time"

	"nodelux/internal/agent/collector"
	"nodelux/internal/protocol"
)

func loadConfig(path string) (config, error) {
	var c config
	b, err := os.ReadFile(path)
	if err != nil {
		return c, err
	}
	if err := json.Unmarshal(b, &c); err != nil {
		return c, err
	}
	return c, nil
}

// saveConfig 原子写入（先写临时文件再改名），权限 600。
func saveConfig(path string, c config) error {
	out, _ := json.MarshalIndent(c, "", "  ")
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, out, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func setExecAllowed(on bool) error {
	c, err := loadConfig(cfgFile)
	if err != nil {
		return err
	}
	c.AllowExec = &on
	return saveConfig(cfgFile, c)
}

// helloNow 连上面板时的自我介绍：带上运行脚本开关、在节点上设过的自动升级。
func helloNow() protocol.Hello {
	h := collector.Hello(version)
	if c, err := loadConfig(cfgFile); err == nil {
		if runtime.GOOS == "linux" {
			on := c.execAllowed()
			h.AllowExec, h.Execs = &on, execIDs()
		}
		h.AutoUpgrade = c.AutoUpgrade
		h.Panel = c.Panel
		if c.NoPublicIP {
			h.IPv4, h.IPv6 = "", ""
			h.PublicIPOff = true
		}
	}
	return h
}

type doneExec struct {
	res protocol.ExecResult
	at  time.Time
}

var (
	execMu   sync.Mutex
	execRun  = map[string]context.CancelFunc{}
	execDone []doneExec               // 跑完了、面板还没确认收到的结果
	execWake = make(chan struct{}, 1) // 有新结果要送
	execSlot = make(chan struct{}, 8) // 同时最多跑 8 个
	execCtx  = context.Background()   // 进程的 ctx（run 里设置）：脚本不跟着某一条面板连接结束
)

// trackExec 登记一个脚本，返回可以被 cancelExec 取消的 ctx；跑完把结果交给 done，由 flushExec 送给面板。
func trackExec(ctx context.Context, id string) (context.Context, func(protocol.ExecResult)) {
	ctx, cancel := context.WithCancel(ctx)
	execMu.Lock()
	execRun[id] = cancel
	execMu.Unlock()
	return ctx, func(res protocol.ExecResult) {
		for { // 转成 JSON 后超过面板能收的大小会被断开连接，先截短
			if b, _ := json.Marshal(res); len(b) <= 3<<20 || res.Output == "" {
				break
			}
			res.Output, res.Truncated = res.Output[:len(res.Output)/2], true
		}
		execMu.Lock()
		delete(execRun, id)
		execDone = append(execDone, doneExec{res, time.Now()})
		if n := len(execDone) - 20; n > 0 {
			execDone = execDone[n:]
		}
		execMu.Unlock()
		cancel()
		select {
		case execWake <- struct{}{}:
		default:
		}
	}
}

// execIDs 正在跑的和结果还没送到的脚本，连上面板时报给它：不在名单里的，面板就知道结果拿不到了。
func execIDs() []string {
	var ids []string
	execMu.Lock()
	defer execMu.Unlock()
	for id := range execRun {
		ids = append(ids, id)
	}
	for _, d := range execDone {
		ids = append(ids, d.res.ID)
	}
	return ids
}

// ackExec 面板收到结果了，不用再送。
func ackExec(id string) {
	execMu.Lock()
	execDone = slices.DeleteFunc(execDone, func(d doneExec) bool { return d.res.ID == id })
	execMu.Unlock()
}

// flushExec 连着面板时把跑完的结果送出去，每条连接每份只送一次；断线没送到的，重连后再送（只留 10 分钟）。
func flushExec(ctx context.Context, send func(protocol.ExecResult) error) {
	sent := map[string]bool{}
	for {
		execMu.Lock()
		execDone = slices.DeleteFunc(execDone, func(d doneExec) bool { return time.Since(d.at) > 10*time.Minute })
		list := slices.Clone(execDone)
		execMu.Unlock()
		for _, d := range list {
			if sent[d.res.ID] {
				continue
			}
			if send(d.res) != nil {
				return
			}
			sent[d.res.ID] = true
		}
		select {
		case <-ctx.Done():
			return
		case <-execWake:
		case <-time.After(3 * time.Second): // 唤醒可能被刚断开的旧连接拿走
		}
	}
}

// waitExec 重启自己之前，等正在跑的脚本结束：直接重启会把它们打断。脚本最长 1 小时，到时间就不再等。
func waitExec() {
	for end := time.Now().Add(time.Hour); time.Now().Before(end); time.Sleep(time.Second) {
		execMu.Lock()
		n := len(execRun)
		execMu.Unlock()
		if n == 0 {
			return
		}
	}
}

func cancelExec(id string) {
	execMu.Lock()
	if c := execRun[id]; c != nil {
		c()
	}
	execMu.Unlock()
}

type capWriter struct {
	mu   sync.Mutex
	b    []byte
	max  int
	over bool
}

func (w *capWriter) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if room := w.max - len(w.b); room > 0 {
		if len(p) > room {
			w.b = append(w.b, p[:room]...)
			w.over = true
		} else {
			w.b = append(w.b, p...)
		}
	} else if len(p) > 0 {
		w.over = true
	}
	return len(p), nil
}

// scriptDir 脚本在哪个目录里跑：默认 /root；进不去（用普通账号装的）就用当前账号的主目录，再不行用 /。
func scriptDir(root string) string {
	for _, d := range []string{root, os.Getenv("HOME")} {
		if d == "" {
			continue
		}
		if _, err := os.Stat(d + "/."); err == nil { // 带上 /. 才看得出能不能进去，只看目录本身在不在不够
			return d
		}
	}
	return "/"
}

func runExec(ctx context.Context, q protocol.ExecReq) protocol.ExecResult {
	res := protocol.ExecResult{ID: q.ID, ExitCode: -1}
	if runtime.GOOS != "linux" {
		res.Denied, res.Error = true, "只有 Linux 节点支持面板运行脚本"
		return res
	}
	c, err := loadConfig(cfgFile)
	if err != nil || !c.execAllowed() {
		res.Denied, res.Error = true, "这台机器没有允许面板运行脚本（在节点上执行 sudo nlxa exec on 打开）"
		return res
	}
	if q.ID == "" || q.Script == "" || len(q.Script) > 3<<20 {
		res.Error = "脚本参数无效"
		return res
	}
	to := q.TimeoutSec
	if to < 1 || to > 3600 {
		to = 120
	}
	mx := q.MaxOutput
	if mx < 1024 {
		mx = 64 << 10
	}
	mx = min(mx, protocol.MaxExecOutput)
	select {
	case execSlot <- struct{}{}:
		defer func() { <-execSlot }()
	case <-ctx.Done():
		res.Error = "已取消"
		return res
	case <-time.After(30 * time.Second):
		res.Error = "节点上同时运行的脚本太多，请稍后再试"
		return res
	}
	rctx, cancel := context.WithTimeout(ctx, time.Duration(to)*time.Second)
	defer cancel()

	shell := "bash"
	if _, err := exec.LookPath("bash"); err != nil {
		shell = "sh"
	}
	cmd := exec.CommandContext(rctx, shell, "-c", protocol.ScriptRunner, shell)
	prepCmd(cmd)
	out := &capWriter{max: mx}
	cmd.Stdout, cmd.Stderr = out, out
	cmd.Stdin = stringsReader(protocol.ScriptInput(q.Script))
	cmd.Dir = scriptDir("/root")
	if os.Getenv("HOME") == "" { // systemd 拉起的服务没有 HOME，脚本里的 $HOME 会变成空的
		cmd.Env = append(os.Environ(), "HOME="+cmd.Dir)
	}
	cmd.WaitDelay = 3 * time.Second
	err = cmd.Run()
	out.mu.Lock()
	res.Output, res.Truncated = string(out.b), out.over
	out.mu.Unlock()
	var ee *exec.ExitError
	switch {
	case cmd.ProcessState != nil && cmd.ProcessState.Exited(): // 脚本自己结束的；留了后台进程占着输出也不算失败
		res.ExitCode = cmd.ProcessState.ExitCode()
	case errors.Is(rctx.Err(), context.DeadlineExceeded):
		res.TimedOut, res.Error = true, "脚本执行超时"
	case errors.Is(rctx.Err(), context.Canceled):
		res.Error = "已取消"
	case errors.As(err, &ee):
		res.Error = "脚本被中途结束（" + ee.Error() + "）"
	case err != nil:
		res.Error = err.Error()
	default:
		res.ExitCode = 0
	}
	return res
}
