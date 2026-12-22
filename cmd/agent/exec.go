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
			h.AllowExec = &on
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

var (
	execMu   sync.Mutex
	execRun  = map[string]context.CancelFunc{}
	execSlot = make(chan struct{}, 8) // 同时最多跑 8 个
)

// trackExec 登记一个脚本，返回可以被 cancelExec 取消的 ctx；跑完要调用 done。
func trackExec(ctx context.Context, id string) (context.Context, func()) {
	ctx, cancel := context.WithCancel(ctx)
	execMu.Lock()
	execRun[id] = cancel
	execMu.Unlock()
	return ctx, func() {
		execMu.Lock()
		delete(execRun, id)
		execMu.Unlock()
		cancel()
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
	if mx < 1024 || mx > 900<<10 { // 结果要经 WebSocket 送回面板（上限 4MB），留足余量
		mx = 64 << 10
	}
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
	cmd := exec.CommandContext(rctx, shell, "-s")
	prepCmd(cmd)
	out := &capWriter{max: mx}
	cmd.Stdout, cmd.Stderr = out, out
	cmd.Stdin = stringsReader(q.Script)
	cmd.Dir = "/root"
	if _, err := os.Stat(cmd.Dir); err != nil {
		cmd.Dir = "/"
	}
	cmd.WaitDelay = 3 * time.Second
	err = cmd.Run()
	out.mu.Lock()
	res.Output, res.Truncated = string(out.b), out.over
	out.mu.Unlock()
	var ee *exec.ExitError
	switch {
	case errors.Is(rctx.Err(), context.DeadlineExceeded):
		res.TimedOut, res.Error = true, "脚本执行超时"
	case errors.Is(rctx.Err(), context.Canceled):
		res.Error = "已取消"
	case errors.As(err, &ee):
		res.ExitCode = ee.ExitCode()
	case err != nil:
		res.Error = err.Error()
	default:
		res.ExitCode = 0
	}
	return res
}
