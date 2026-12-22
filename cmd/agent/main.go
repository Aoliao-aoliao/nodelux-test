// nodelux-agent 探针（作者：草丛）。
//
//	nodelux-agent register --panel https://panel --key <安装授权> [--config /etc/nodelux/agent.json]
//	nodelux-agent run [--config /etc/nodelux/agent.json]
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"math/rand/v2"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/coder/websocket"

	"nodelux/internal/agent/collector"
	"nodelux/internal/agent/prober"
	"nodelux/internal/agent/tasks"
	"nodelux/internal/protocol"
)

// version 可用 -ldflags "-X main.version=x.y.z" 覆盖（测试升级用）
var version string

func init() {
	if version == "" {
		version = protocol.Version
	}
}

// goarm 构建时用 -X main.goarm=6 标出 ARMv6 版本（runtime 里拿不到 GOARM）
var goarm string

type config struct {
	Panel  string `json:"panel"`
	SID    string `json:"sid"`
	APIKey string `json:"apiKey"`
	Listen int    `json:"listen,omitempty"` // 被动模式监听端口；0 = 主动模式（探针连面板）
	// AllowExec 允许面板在这台机器上运行脚本。只能在节点上打开（nlxa exec on / 安装时 NODELUX_ALLOW_EXEC=1）；
	// 没有这个字段一律当"不允许"（默认拒绝，宁可少用也不放开）。
	AllowExec   *bool `json:"allowExec,omitempty"`
	AutoUpgrade *bool `json:"autoUpgrade,omitempty"` // 在节点上用 nlxa 设过才有；没有 = 跟随面板设置
	NoPublicIP  bool  `json:"noPublicIp,omitempty"`  // nlxa public-ip off：不上报本机公网 IP
}

func (c config) execAllowed() bool { return c.AllowExec != nil && *c.AllowExec }

var cfgFile string // 当前配置文件路径（切换通信模式时改写）

func main() {
	if n := strings.TrimSuffix(filepath.Base(os.Args[0]), ".exe"); n == "nlxa" { // /usr/local/bin/nlxa 是指向探针的链接
		os.Exit(dsaMain(os.Args[1:]))
	}
	if len(os.Args) >= 2 && os.Args[1] == "nlxa" {
		os.Exit(dsaMain(os.Args[2:]))
	}
	if len(os.Args) < 2 {
		fmt.Println("用法: nodelux-agent register|run|version [参数]")
		os.Exit(2)
	}
	cmd := os.Args[1]
	fs := flag.NewFlagSet(cmd, flag.ExitOnError)
	cfgPath := fs.String("config", "/etc/nodelux/agent.json", "配置文件")
	panel := fs.String("panel", "", "面板地址")
	key := fs.String("key", "", "安装授权")
	listen := fs.Int("listen", 0, "被动模式监听端口（0 = 主动模式）")
	allowExec := fs.Bool("allow-exec", false, "允许面板在这台机器上运行脚本")
	simFile := fs.String("file", "", "simulate：演示节点清单（nodelux-panel demo-seed 生成）")
	_ = fs.Parse(os.Args[2:])
	cfgFile = *cfgPath

	switch cmd {
	case "version":
		fmt.Println(version)
	case "register":
		if *listen < 0 || *listen > 65535 {
			fmt.Fprintln(os.Stderr, "端口无效")
			os.Exit(1)
		}
		if err := register(*panel, *key, *cfgPath, *listen, *allowExec); err != nil {
			fmt.Fprintln(os.Stderr, "注册失败:", err)
			os.Exit(1)
		}
	case "run":
		run(*cfgPath)
	case "simulate": // 只给公开演示站用：按清单模拟多台节点上报
		simulate(*panel, *simFile)
	default:
		fmt.Fprintln(os.Stderr, "未知命令:", cmd)
		os.Exit(2)
	}
}

func register(panel, key, path string, listen int, allowExec bool) error {
	panel = strings.TrimRight(strings.TrimSpace(panel), "/")
	if panel == "" || key == "" {
		return errors.New("需要 --panel 和 --key")
	}
	// 重装时沿用原来的运行脚本开关（只会保持或打开，不会被重装悄悄打开）
	if old, err := loadConfig(path); err == nil && old.execAllowed() {
		allowExec = true
	}
	// 先确认配置写得进去：注册会换新密钥，换了却存不下来，原来的探针也连不上了
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	err := os.WriteFile(path+".tmp", make([]byte, 4096), 0o600)
	os.Remove(path + ".tmp")
	if err != nil {
		return fmt.Errorf("配置写不进去，磁盘空间不足或目录只读：%w", err)
	}
	h := collector.Hello(version)
	h.AllowExec = &allowExec
	if old, err := loadConfig(path); err == nil && old.NoPublicIP { // 设过不上报公网 IP 的，重装注册时也不带
		h.IPv4, h.IPv6, h.PublicIPOff = "", "", true
	}
	body, _ := json.Marshal(map[string]any{"registrationKey": key, "hello": h, "listen": listen})
	cl := &http.Client{Timeout: 20 * time.Second}
	resp, err := cl.Post(panel+"/api/agent/register", "application/json", bytes.NewReader(body))
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	var out struct {
		Success bool   `json:"success"`
		Message string `json:"message"`
		Data    struct {
			SID    string `json:"sid"`
			APIKey string `json:"apiKey"`
			Name   string `json:"name"`
		} `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return fmt.Errorf("面板返回异常（HTTP %d）", resp.StatusCode)
	}
	if !out.Success {
		return errors.New(out.Message)
	}
	nc := config{Panel: panel, SID: out.Data.SID, APIKey: out.Data.APIKey, Listen: listen, AllowExec: &allowExec}
	if old, err := loadConfig(path); err == nil {
		nc.AutoUpgrade, nc.NoPublicIP = old.AutoUpgrade, old.NoPublicIP
	}
	if err := saveConfig(path, nc); err != nil {
		return err
	}
	fmt.Printf("已注册为节点「%s」(%s)\n", out.Data.Name, out.Data.SID)
	if allowExec {
		fmt.Println("已允许面板在这台机器上运行脚本（关闭：sudo nlxa exec off）")
	}
	if listen > 0 {
		fmt.Printf("被动模式：探针监听 %d 端口，请在防火墙放行（建议只放行面板的 IP）\n", listen)
	}
	return nil
}

func run(path string) {
	log := slog.New(slog.NewTextHandler(os.Stderr, nil))
	b, err := os.ReadFile(path)
	if err != nil {
		log.Error("读取配置失败，请先 register", "err", err)
		os.Exit(1)
	}
	var cfg config
	if err := json.Unmarshal(b, &cfg); err != nil || cfg.APIKey == "" {
		log.Error("配置无效", "path", path)
		os.Exit(1)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	execCtx = ctx

	col := collector.New()
	go func() { // Unraid：在线升级后把新程序写回 U 盘
		if exe, err := os.Executable(); err == nil {
			if err := syncUnraid(exe, unraidBin); err != nil {
				log.Warn("新版探针没能写回 U 盘，重启 Unraid 后会变回旧版", "err", err)
			}
		}
	}()
	if cfg.Listen > 0 {
		runPassive(ctx, cfg, col, log)
		return
	}
	wsURL := "ws" + strings.TrimPrefix(cfg.Panel, "http") + "/api/agent/ws"
	backoff := time.Second
	for ctx.Err() == nil {
		start := time.Now()
		err := session(ctx, wsURL, cfg.APIKey, cfg.Panel, col, log)
		if ctx.Err() != nil {
			return
		}
		if time.Since(start) > time.Minute {
			backoff = time.Second // 连得够久说明网络正常，重置退避
		}
		wait := backoff/2 + time.Duration(rand.Int64N(int64(backoff)))
		log.Warn("连接断开，稍后重连", "err", err, "wait", wait.Round(time.Millisecond))
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
		backoff = min(backoff*2, 60*time.Second)
	}
}

func session(ctx context.Context, url, key, panel string, col *collector.Collector, log *slog.Logger) error {
	dctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	c, _, err := websocket.Dial(dctx, url, &websocket.DialOptions{HTTPHeader: http.Header{"Authorization": {"Bearer " + key}}})
	cancel()
	if err != nil {
		return err
	}
	log.Info("已连接面板")
	return serve(ctx, c, panel, col, log)
}

var switching atomic.Bool

// switchPanel 用新地址和现有密钥连一次面板，确认可用后写进配置。
func switchPanel(ctx context.Context, u string) error {
	u = strings.TrimRight(strings.TrimSpace(u), "/")
	if !strings.HasPrefix(u, "http://") && !strings.HasPrefix(u, "https://") {
		return errors.New("地址无效")
	}
	cfg, err := loadConfig(cfgFile)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	c, resp, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(u, "http")+"/api/agent/ws?check=1", &websocket.DialOptions{
		HTTPHeader: http.Header{"Authorization": {"Bearer " + cfg.APIKey}},
		HTTPClient: &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}})
	if err != nil {
		if resp != nil && resp.StatusCode != http.StatusSwitchingProtocols {
			return fmt.Errorf("新地址返回 HTTP %d", resp.StatusCode)
		}
		return errors.New("连不上新地址")
	}
	defer c.CloseNow()
	if _, msg, err := c.Read(ctx); err != nil || string(msg) != "ok" {
		return errors.New("新地址不是可用的面板")
	}
	cfg.Panel = u
	return saveConfig(cfgFile, cfg)
}

// resultBox 断线时没送出去的检测结果，重新连上后补发。只留 10 分钟内的最近 20 份。
type resultBox struct {
	mu    sync.Mutex
	items []protocol.AgentTaskResult
	at    []time.Time
}

var outbox resultBox

func (b *resultBox) put(r protocol.AgentTaskResult) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.items, b.at = append(b.items, r), append(b.at, time.Now())
	if n := len(b.items) - 20; n > 0 {
		b.items, b.at = b.items[n:], b.at[n:]
	}
}

func (b *resultBox) take() (r protocol.AgentTaskResult, ok bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	for len(b.items) > 0 {
		r, at := b.items[0], b.at[0]
		b.items, b.at = b.items[1:], b.at[1:]
		if time.Since(at) < 10*time.Minute {
			return r, true
		}
	}
	return r, false
}

// flush 连着面板时，每隔几秒看看有没有要补发的。
func (b *resultBox) flush(ctx context.Context, send func(protocol.AgentTaskResult) error) {
	for {
		for {
			r, ok := b.take()
			if !ok {
				break
			}
			if send(r) != nil {
				b.put(r)
				return
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(3 * time.Second):
		}
	}
}

// panelSilence 面板对每个 ping 都会回 pong（30 秒一次）；这么久没收到任何消息就当断线，主动重连
const panelSilence = 100 * time.Second

// serve 一条已建立的连接上的完整会话；主动模式（探针连面板）和被动模式（面板连探针）共用。
func serve(ctx context.Context, c *websocket.Conn, panel string, col *collector.Collector, log *slog.Logger) error {
	defer c.CloseNow()
	c.SetReadLimit(4 << 20) // 面板下发的脚本 / 文件内容可能较大（默认只有 32KB）

	var seq uint64
	var sendMu sync.Mutex // 探测结果在别的协程上报，写连接要加锁
	send := func(t string, d any) error {
		sendMu.Lock()
		defer sendMu.Unlock()
		seq++
		raw, _ := json.Marshal(d)
		b, _ := json.Marshal(protocol.Envelope{T: t, Seq: seq, TS: time.Now().UnixMilli(), D: raw})
		wctx, wc := context.WithTimeout(ctx, 10*time.Second)
		defer wc()
		return c.Write(wctx, websocket.MessageText, b)
	}
	if err := send("hello", helloNow()); err != nil {
		return err
	}

	var lastRecv atomic.Int64
	lastRecv.Store(time.Now().UnixNano())
	interval := make(chan int, 1)
	errc := make(chan error, 1)
	pctx, pcancel := context.WithCancel(ctx)
	defer pcancel()
	pr := prober.New(func(rep protocol.ProbeReport) {
		if err := send("probe", rep); err != nil {
			log.Warn("上报探测结果失败", "err", err)
		}
	})
	go pr.Run(pctx)
	go outbox.flush(pctx, func(res protocol.AgentTaskResult) error { return send("task_result", res) })
	go flushExec(pctx, func(res protocol.ExecResult) error { return send("exec_result", res) })
	go func() { // 读主控下发的消息
		for {
			_, msg, err := c.Read(ctx)
			if err != nil {
				errc <- err
				return
			}
			lastRecv.Store(time.Now().UnixNano())
			var env protocol.Envelope
			if json.Unmarshal(msg, &env) != nil {
				continue
			}
			switch env.T {
			case "config":
				var cf protocol.Config
				if json.Unmarshal(env.D, &cf) == nil {
					col.SetDevices(cf.Devices)
					if cf.IntervalMs >= 1000 {
						select { // 还没生效的旧间隔丢掉，只留最新的
						case <-interval:
						default:
						}
						interval <- cf.IntervalMs
					}
				}
			case "probes": // 网络质量探测任务
				var pc protocol.ProbeConfig
				if json.Unmarshal(env.D, &pc) == nil {
					pr.SetConfig(pc)
				}
			case "task": // 一次性任务：MTR / 流媒体检测
				var t protocol.AgentTask
				if json.Unmarshal(env.D, &t) == nil {
					go func() { // 用进程的 ctx（被动模式的 ctx 跟着连接结束）：断线时检测继续跑完，重连后补发
						if res := tasks.Run(execCtx, t); send("task_result", res) != nil {
							outbox.put(res)
						}
					}()
				}
			case "task_cancel": // 后台取消手动诊断
				var c struct {
					ID string `json:"id"`
				}
				if json.Unmarshal(env.D, &c) == nil {
					tasks.Cancel(c.ID)
				}
			case "upgrade": // 面板下发升级
				var u protocol.Upgrade
				if json.Unmarshal(env.D, &u) == nil {
					go func() {
						exe, err := upgradeSelf(pctx, panel, u, log)
						res := protocol.UpgradeResult{ReqID: u.ReqID, From: version, To: u.Version, OK: err == nil}
						if err != nil {
							res.Error = err.Error()
							log.Warn("升级失败", "err", err)
						}
						_ = send("upgrade_result", res)
						if err == nil {
							log.Info("升级完成，重启探针", "to", u.Version)
							waitExec()
							time.Sleep(500 * time.Millisecond)
							c.Close(websocket.StatusNormalClosure, "upgrade")
							restartSelf(exe)
						}
					}()
				}
			case "mode": // 面板要求切换通信模式：改写配置后重启自己
				var m protocol.ModeSwitch
				if json.Unmarshal(env.D, &m) == nil {
					// 被动模式要开监听端口：面板只能让探针切回主动，切被动必须在本机 sudo nlxa mode passive <端口>
					if m.Mode != "active" {
						log.Warn("拒绝面板远程切到被动模式（只能在本机用 nlxa mode passive 打开）", "port", m.Port)
						continue
					}
					if err := switchMode(m); err != nil {
						log.Warn("切换通信模式失败", "err", err)
						continue
					}
					log.Info("切换通信模式，重启探针", "mode", m.Mode, "port", m.Port)
					go func() {
						waitExec()
						time.Sleep(300 * time.Millisecond)
						_ = c.CloseNow() // 不等对方回应，直接重启（优雅关闭在被动连接上可能卡住）
						if exe, err := os.Executable(); err == nil {
							restartSelf(exe)
						}
						os.Exit(0)
					}()
				}
			case "panel": // 面板换了地址：先用新地址连一遍，连得上才改配置并重启自己
				var q protocol.PanelSwitch
				if json.Unmarshal(env.D, &q) == nil && !switching.Swap(true) {
					go func() {
						defer switching.Store(false)
						err := switchPanel(pctx, q.URL)
						res := protocol.PanelSwitchResult{URL: q.URL, OK: err == nil}
						if err != nil {
							res.Error = err.Error()
							log.Warn("新的面板地址不可用，保留原地址", "err", err)
						}
						_ = send("panel_result", res)
						if err == nil {
							log.Info("切换面板地址，重启探针", "panel", q.URL)
							waitExec()
							time.Sleep(300 * time.Millisecond)
							_ = c.CloseNow()
							if exe, err := os.Executable(); err == nil {
								restartSelf(exe)
							}
							os.Exit(0)
						}
					}()
				}
			case "exec": // 面板下发脚本：只在本机允许运行脚本时执行
				var q protocol.ExecReq
				if json.Unmarshal(env.D, &q) == nil {
					ectx, done := trackExec(execCtx, q.ID) // 先登记再排队：排队中也能取消；断线不影响，重连后补报结果
					go func() { done(runExec(ectx, q)) }()
				}
			case "exec_ack": // 面板收到结果了
				var q struct {
					ID string `json:"id"`
				}
				if json.Unmarshal(env.D, &q) == nil {
					ackExec(q.ID)
				}
			case "exec_cancel":
				var q struct {
					ID string `json:"id"`
				}
				if json.Unmarshal(env.D, &q) == nil {
					cancelExec(q.ID)
				}
			case "exec_off": // 面板要求关闭运行脚本（面板只能关，不能开）
				if err := setExecAllowed(false); err != nil {
					log.Warn("关闭运行脚本失败", "err", err)
					continue
				}
				log.Info("面板要求关闭运行脚本，已关闭")
				_ = send("exec_state", protocol.ExecState{AllowExec: false})
			case "probe_run": // 后台"立即测试"
				var run protocol.ProbeRun
				if json.Unmarshal(env.D, &run) == nil {
					go func() {
						cnt := max(run.Count, 1)
						res := prober.Run(pctx, run.Task, protocol.ProbeConfig{Count: cnt, TimeoutSec: 5, GapMs: 200})
						_ = send("probe_run_result", protocol.ProbeRunResult{ReqID: run.ReqID, Result: res})
					}()
				}
			}
		}
	}()

	tick := time.NewTicker(2 * time.Second)
	defer tick.Stop()
	ping := time.NewTicker(30 * time.Second)
	defer ping.Stop()
	ipCheck := time.NewTicker(5 * time.Minute) // 出口地址变了或满 1 小时：重发 hello，面板据此更新公网地址（DDNS 用）
	defer ipCheck.Stop()
	lastHello := time.Now()
	lastV4, lastV6 := collector.OutboundIPs()
	for {
		select {
		case <-ctx.Done():
			c.Close(websocket.StatusNormalClosure, "")
			return ctx.Err()
		case err := <-errc:
			return err
		case ms := <-interval:
			tick.Reset(time.Duration(ms) * time.Millisecond)
		case <-ping.C:
			if time.Since(time.Unix(0, lastRecv.Load())) > panelSilence {
				return errors.New("面板长时间没有回应")
			}
			if err := send("ping", nil); err != nil {
				return err
			}
		case <-ipCheck.C:
			v4, v6 := collector.OutboundIPs()
			if v4 != lastV4 || v6 != lastV6 || time.Since(lastHello) >= time.Hour {
				lastV4, lastV6, lastHello = v4, v6, time.Now()
				if err := send("hello", helloNow()); err != nil {
					return err
				}
			}
		case <-tick.C:
			if err := send("stat", col.Collect()); err != nil {
				return err
			}
		}
	}
}
