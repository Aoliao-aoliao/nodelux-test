package main

// nlxa：在节点上管理探针（查看状态、开关功能、重启、升级、卸载）。
//   安装脚本把 /usr/local/bin/nlxa 链接到探针程序；也可以 nodelux-agent nlxa ...
// 退出码：0 成功（已经是目标状态也算），1 失败，2 命令写错。不在终端里运行时不会停下来等输入。

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"

	"nodelux/internal/protocol"
)

const (
	dsaService = "nodelux-agent"
	dsaUnit    = "/etc/systemd/system/nodelux-agent.service"
	dsaLink    = "/usr/local/bin/nlxa"
	dsaLog     = "/var/log/nodelux-agent.log"
)

// passiveExecWarn 被动模式的连接不加密
const passiveExecWarn = "注意：被动模式的数据不加密。同时允许面板运行脚本时，线路上的人可能篡改命令，请只在内网或 VPN 里这样用"

func dsaConfigPath() string {
	if p := os.Getenv("NODELUX_AGENT_CONFIG"); p != "" {
		return p
	}
	return "/etc/nodelux/agent.json"
}

func onOff(b bool, on, off string) string {
	if b {
		return on
	}
	return off
}

type dsaStatus struct {
	Version         string `json:"version"`
	Panel           string `json:"panel"`
	Mode            string `json:"mode"` // active / passive
	Listen          int    `json:"listen"`
	AllowRemoteExec bool   `json:"allowRemoteExec"`
	AutoUpgrade     *bool  `json:"autoUpgrade"` // null = 跟随面板
	PublicIP        bool   `json:"publicIp"`
	Service         struct {
		Running bool   `json:"running"`
		Manager string `json:"manager"`
	} `json:"service"`
	Configured bool `json:"configured"`
}

func hasSystemd() bool {
	_, err := exec.LookPath("systemctl")
	return err == nil && fileExists(dsaUnit)
}

func fileExists(p string) bool { _, err := os.Stat(p); return err == nil }

// serviceHelper 安装脚本在 systemd 以外的系统（OpenWrt、OpenRC、群晖、Unraid、launchd、cron）写的服务管理脚本
func serviceHelper() string {
	p := filepath.Join(filepath.Dir(cfgFile), "service.sh")
	if fileExists(p) {
		return p
	}
	return ""
}

func runHelper(arg string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute) // 服务管理器卡住时不一直等
	defer cancel()
	cmd := exec.CommandContext(ctx, "sh", serviceHelper(), arg)
	cmd.WaitDelay = 5 * time.Second // 后台拉起的进程不该让我们一直等
	out, err := cmd.CombinedOutput()
	if errors.Is(err, exec.ErrWaitDelay) { // 命令成功了，只是留了后台进程
		err = nil
	}
	return out, err
}

// agentPIDs 命令行里带 match 的探针进程（翻 /proc，不靠 pgrep）。
func agentPIDs(match string) (out []int) {
	files, _ := filepath.Glob("/proc/[0-9]*/cmdline")
	for _, f := range files {
		b, _ := os.ReadFile(f)
		pid, _ := strconv.Atoi(filepath.Base(filepath.Dir(f)))
		if pid != os.Getpid() && strings.Contains(strings.ReplaceAll(string(b), "\x00", " "), match) {
			out = append(out, pid)
		}
	}
	return out
}

// killAgents 结束正在运行的探针；精简系统没有 pkill，就自己找出来结束。
func killAgents(match string) {
	if _, err := exec.LookPath("pkill"); err == nil {
		_ = exec.Command("pkill", "-f", match).Run()
		return
	}
	for _, sig := range []syscall.Signal{syscall.SIGTERM, syscall.SIGKILL} {
		for _, pid := range agentPIDs(match) {
			if p, err := os.FindProcess(pid); err == nil {
				_ = p.Signal(sig)
			}
		}
		for i := 0; i < 30 && len(agentPIDs(match)) > 0; i++ {
			time.Sleep(100 * time.Millisecond)
		}
	}
}

func serviceManager() string {
	if hasSystemd() {
		return "systemd"
	}
	if serviceHelper() != "" {
		if out, err := runHelper("manager"); err == nil && strings.TrimSpace(string(out)) != "" {
			return strings.TrimSpace(string(out))
		}
	}
	return "none"
}

func serviceRunning() bool {
	if hasSystemd() {
		return exec.Command("systemctl", "is-active", "--quiet", dsaService).Run() == nil
	}
	if serviceHelper() != "" {
		_, err := runHelper("status")
		return err == nil
	}
	return exec.Command("pgrep", "-f", "nodelux-agent run").Run() == nil
}

func readStatus() dsaStatus {
	st := dsaStatus{Version: version, Mode: "active", PublicIP: true}
	if c, err := loadConfig(cfgFile); err == nil {
		st.Configured = true
		st.Panel, st.Listen = c.Panel, c.Listen
		if c.Listen > 0 {
			st.Mode = "passive"
		}
		st.AllowRemoteExec = runtime.GOOS == "linux" && c.execAllowed()
		st.AutoUpgrade = c.AutoUpgrade
		st.PublicIP = !c.NoPublicIP
	}
	st.Service.Manager = serviceManager()
	st.Service.Running = serviceRunning()
	return st
}

func (st dsaStatus) modeText() string {
	if st.Mode == "passive" {
		return fmt.Sprintf("被动模式（监听 %d 端口）", st.Listen)
	}
	return "主动模式"
}

func (st dsaStatus) autoText() string {
	if st.AutoUpgrade == nil {
		return "跟随面板"
	}
	return onOff(*st.AutoUpgrade, "开", "关")
}

func dsaHelp(w io.Writer) {
	fmt.Fprint(w, `nlxa：在节点上管理 Nodelux Agent
  nlxa                      打开菜单（在终端里）
  nlxa status [--json]      看运行状态、面板地址和各项开关
  sudo nlxa exec on|off     允许或禁止面板在这台机器上运行脚本
  sudo nlxa auto-upgrade on|off   打开或关闭自动升级（面板上的设置随之更新）
  sudo nlxa public-ip on|off      打开或关闭上报本机公网 IP
  sudo nlxa mode active             切回主动模式（探针连面板，不开端口）
  sudo nlxa mode passive <端口>     切到被动模式（探针监听端口等面板来连；先在后台把这台的通信模式改成被动）
  sudo nlxa restart         重启 Agent
  sudo nlxa upgrade         升级到面板上的最新版本
  sudo nlxa logs [-f]       看最近 200 行日志，-f 持续输出
  sudo nlxa uninstall --yes 卸载 Agent（删除程序、服务和配置）
  nlxa help                 看全部命令
退出码：0 成功（已经是目标状态也算），1 失败，2 命令写错
`)
}

func dsaMain(args []string) int {
	cfgFile = dsaConfigPath()
	if len(args) == 0 {
		if isTTY() {
			return dsaMenu()
		}
		return dsaPrintStatus(false)
	}
	cmd, rest := args[0], args[1:]
	switch cmd {
	case "help", "-h", "--help":
		dsaHelp(os.Stdout)
		return 0
	case "status":
		return dsaPrintStatus(len(rest) > 0 && rest[0] == "--json")
	case "exec", "auto-upgrade", "public-ip":
		if len(rest) != 1 || (rest[0] != "on" && rest[0] != "off") {
			fmt.Fprintf(os.Stderr, "用法：sudo nlxa %s on|off\n", cmd)
			return 2
		}
		return dsaToggle(cmd, rest[0] == "on")
	case "mode":
		if !needRoot() {
			return 1
		}
		return dsaMode(rest)
	case "restart":
		if !needRoot() {
			return 1
		}
		if err := restartService(); err != nil {
			fmt.Fprintln(os.Stderr, "重启失败：", err)
			return 1
		}
		fmt.Println("已重启 Agent")
		return 0
	case "logs":
		if !needRoot() {
			return 1
		}
		return dsaLogs(len(rest) > 0 && rest[0] == "-f")
	case "upgrade":
		if !needRoot() {
			return 1
		}
		return dsaUpgrade()
	case "uninstall":
		if !needRoot() {
			return 1
		}
		yes := len(rest) > 0 && rest[0] == "--yes"
		if !yes {
			if !isTTY() {
				fmt.Fprintln(os.Stderr, "卸载要确认：sudo nlxa uninstall --yes")
				return 2
			}
			fmt.Print("确定卸载 Agent？程序、服务和配置都会删除 [y/N]：")
			ans, _ := bufio.NewReader(os.Stdin).ReadString('\n')
			if a := strings.ToLower(strings.TrimSpace(ans)); a != "y" && a != "yes" {
				fmt.Println("已取消")
				return 0
			}
		}
		return dsaUninstall()
	default:
		fmt.Fprintln(os.Stderr, "未知命令：", cmd)
		dsaHelp(os.Stderr)
		return 2
	}
}

func needRoot() bool {
	if runtime.GOOS != "windows" && os.Geteuid() != 0 {
		fmt.Fprintln(os.Stderr, "需要 root 权限：在命令前加 sudo，或切到 root 再执行")
		return false
	}
	return true
}

func dsaPrintStatus(asJSON bool) int {
	st := readStatus()
	if asJSON {
		b, _ := json.MarshalIndent(st, "", "  ")
		fmt.Println(string(b))
		return 0
	}
	if !st.Configured {
		if _, err := os.ReadFile(cfgFile); os.IsPermission(err) {
			fmt.Println("没有权限读取探针的配置，请加 sudo：sudo nlxa status")
			return 1
		}
		fmt.Println("这台机器还没注册到面板（找不到 " + cfgFile + "）")
		return 1
	}
	fmt.Printf("运行状态：%s\n接入方式：%s\n面板地址：%s\n版本：%s\n允许面板运行脚本：%s\n自动升级：%s\n上报公网 IP：%s\n",
		onOff(st.Service.Running, "运行中", "未运行"), st.modeText(), st.Panel, version,
		onOff(st.AllowRemoteExec, "允许", "不允许"), st.autoText(), onOff(st.PublicIP, "开", "关"))
	return 0
}

func restartService() error {
	if c := os.Getenv("NODELUX_DSA_RESTART_CMD"); c != "" { // 测试 / 非标准安装：自定义重启方式
		cmd := exec.Command("sh", "-c", c)
		cmd.WaitDelay = 5 * time.Second // 重启命令放到后台的进程不该让我们一直等
		if out, err := cmd.CombinedOutput(); err != nil && !errors.Is(err, exec.ErrWaitDelay) {
			return fmt.Errorf("%v %s", err, strings.TrimSpace(string(out)))
		}
		return nil
	}
	if hasSystemd() {
		_ = exec.Command("systemctl", "reset-failed", dsaService).Run() // 短时间内重启太多次，systemd 会拒绝启动；先清零
		if out, err := exec.Command("systemctl", "restart", dsaService).CombinedOutput(); err != nil {
			return fmt.Errorf("%v %s", err, strings.TrimSpace(string(out)))
		}
		return nil
	}
	if serviceHelper() != "" {
		if _, err := exec.LookPath("pkill"); err != nil && serviceManager() == "cron" {
			killAgents("nodelux-agent run --config " + filepath.Dir(cfgFile) + "/") // 以前装的 service.sh 只会用 pkill 停，没有它时重启会多出一个探针
		}
		if out, err := runHelper("restart"); err != nil {
			return fmt.Errorf("%v %s", err, strings.TrimSpace(string(out)))
		}
		return nil
	}
	return errors.New("没有找到服务管理方式，请手动重启 nodelux-agent")
}

func dsaToggle(what string, on bool) int {
	if !needRoot() {
		return 1
	}
	c, err := loadConfig(cfgFile)
	if err != nil {
		fmt.Fprintln(os.Stderr, "读取配置失败：", err)
		return 1
	}
	var same bool
	var msg string
	switch what {
	case "exec":
		if runtime.GOOS != "linux" {
			fmt.Fprintln(os.Stderr, "只有 Linux 节点支持面板运行脚本")
			return 1
		}
		same = c.execAllowed() == on && c.AllowExec != nil
		c.AllowExec = &on
		msg = onOff(on, "已允许面板在这台机器上运行脚本", "已禁止面板在这台机器上运行脚本")
	case "auto-upgrade":
		same = c.AutoUpgrade != nil && *c.AutoUpgrade == on
		c.AutoUpgrade = &on
		msg = onOff(on, "已打开自动升级", "已关闭自动升级")
	case "public-ip":
		same = c.NoPublicIP == !on
		c.NoPublicIP = !on
		msg = onOff(on, "已打开上报公网 IP", "已关闭上报公网 IP，面板上的公网 IP 将显示为未知")
	}
	if same {
		fmt.Println(msg + "（原本就是这样，未改动）")
		return 0
	}
	if what == "exec" && on && c.Listen > 0 {
		fmt.Println(passiveExecWarn)
	}
	if err := saveConfig(cfgFile, c); err != nil {
		fmt.Fprintln(os.Stderr, "保存配置失败：", err)
		return 1
	}
	if err := restartService(); err != nil {
		fmt.Println(msg + "，但 Agent 没能自动重启：" + err.Error())
		return 1
	}
	fmt.Println(msg + "，Agent 已重启")
	return 0
}

func dsaLogs(follow bool) int {
	if _, err := exec.LookPath("journalctl"); err == nil && hasSystemd() {
		a := []string{"-u", dsaService, "-n", "200", "--no-pager"}
		if follow {
			a = append(a, "-f")
		}
		c := exec.Command("journalctl", a...)
		c.Stdout, c.Stderr = os.Stdout, os.Stderr
		if c.Run() != nil {
			return 1
		}
		return 0
	}
	if !fileExists(dsaLog) {
		fmt.Fprintln(os.Stderr, "没有日志文件："+dsaLog)
		return 1
	}
	a := []string{"-n", "200", dsaLog}
	if follow {
		a = append([]string{"-f"}, a...)
	}
	c := exec.Command("tail", a...)
	c.Stdout, c.Stderr = os.Stdout, os.Stderr
	if c.Run() != nil {
		return 1
	}
	return 0
}

// dsaUpgrade 从面板取最新版本信息，下载、核对哈希后替换并重启。
func dsaUpgrade() int {
	c, err := loadConfig(cfgFile)
	if err != nil || c.Panel == "" {
		fmt.Fprintln(os.Stderr, "读取配置失败，找不到面板地址")
		return 1
	}
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Minute)
	defer cancel()
	url := fmt.Sprintf("%s/nodelux/agent-latest?os=%s&arch=%s", strings.TrimRight(c.Panel, "/"), runtime.GOOS, runtime.GOARCH)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		fmt.Fprintln(os.Stderr, "面板地址不正确：", err)
		return 1
	}
	resp, err := (&http.Client{Timeout: 20 * time.Second}).Do(req)
	if err != nil {
		fmt.Fprintln(os.Stderr, "连不上面板：", err)
		return 1
	}
	var lt struct {
		Version, File, SHA256 string
	}
	err = json.NewDecoder(io.LimitReader(resp.Body, 64<<10)).Decode(&lt)
	resp.Body.Close()
	if err != nil || resp.StatusCode != 200 || lt.Version == "" {
		fmt.Fprintln(os.Stderr, "面板没有提供这台机器的安装包，或面板版本较旧")
		return 1
	}
	if cmpVersion(lt.Version, version) <= 0 {
		fmt.Printf("已是最新版本（%s）\n", version)
		return 0
	}
	fmt.Printf("升级 %s → %s ...\n", version, lt.Version)
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	if _, err := upgradeSelf(ctx, c.Panel, protocol.Upgrade{ReqID: "nlxa", Version: lt.Version, File: lt.File, SHA256: lt.SHA256}, log); err != nil {
		fmt.Fprintln(os.Stderr, "升级失败，当前版本保持不动：", err)
		return 1
	}
	if err := restartService(); err != nil {
		fmt.Println("已升级到 " + lt.Version + "，但没能自动重启：" + err.Error())
		return 1
	}
	fmt.Println("已升级到 " + lt.Version + "，Agent 已重启")
	return 0
}

func cmpVersion(a, b string) int {
	pa, pb := strings.Split(a, "."), strings.Split(b, ".")
	for i := 0; i < 3; i++ {
		var x, y int
		if i < len(pa) {
			fmt.Sscan(pa[i], &x)
		}
		if i < len(pb) {
			fmt.Sscan(pb[i], &y)
		}
		if x != y {
			if x < y {
				return -1
			}
			return 1
		}
	}
	return 0
}

func dsaUninstall() int {
	if serviceHelper() != "" {
		_, _ = runHelper("remove")
	}
	if hasSystemd() {
		_ = exec.Command("systemctl", "disable", "--now", dsaService).Run()
		_ = os.Remove(dsaUnit)
		_ = exec.Command("systemctl", "daemon-reload").Run()
	} else {
		killAgents("nodelux-agent run")
	}
	bins := []string{"/usr/local/bin/nodelux-agent"}
	if exe, err := os.Executable(); err == nil {
		if real, err := filepath.EvalSymlinks(exe); err == nil {
			bins = append(bins, real)
		}
	}
	for _, b := range bins {
		for _, suf := range []string{"", ".old", ".new"} { // .old 是在线升级留下的旧版本
			_ = os.Remove(b + suf)
		}
	}
	_ = os.Remove(dsaLog)
	_ = os.Remove(dsaLink)
	if t, _ := os.Readlink("/usr/bin/nlxa"); t == "/usr/local/bin/nodelux-agent" { // OpenWrt 的 PATH 里没有 /usr/local/bin，安装时多链了一份
		_ = os.Remove("/usr/bin/nlxa")
	}
	dir := filepath.Dir(cfgFile)
	if real, err := filepath.EvalSymlinks(dir); err == nil && real != dir { // Unraid：/etc/nodelux 链到 U 盘上的目录
		_ = os.RemoveAll(real)
	}
	_ = os.RemoveAll(dir)
	fmt.Println("已卸载 Agent")
	return 0
}

func dsaMenu() int {
	in := bufio.NewReader(os.Stdin)
	for {
		st := readStatus()
		fmt.Printf("\nNodelux Agent · %s · %s · 面板 %s · agent-v%s\n", onOff(st.Service.Running, "运行中", "未运行"),
			onOff(st.Mode == "passive", "被动模式", "主动模式"), st.Panel, version)
		fmt.Printf(" 1. 查看状态和最近日志\n 2. %s面板在这台机器上运行脚本（当前：%s）\n 3. %s自动升级（当前：%s）\n 4. 重启 Agent\n 5. 升级到最新版\n 6. 卸载 Agent\n 0. 退出\n选择 [0-6]：",
			onOff(st.AllowRemoteExec, "禁止", "允许"), onOff(st.AllowRemoteExec, "允许", "不允许"),
			onOff(st.AutoUpgrade != nil && *st.AutoUpgrade, "关闭", "打开"), st.autoText())
		line, err := in.ReadString('\n')
		if err != nil {
			return 0
		}
		switch strings.TrimSpace(line) {
		case "0", "q", "":
			return 0
		case "1":
			dsaPrintStatus(false)
			if os.Geteuid() == 0 {
				fmt.Println("---- 最近日志 ----")
				dsaLogsTail(30)
			}
		case "2":
			dsaToggle("exec", !st.AllowRemoteExec)
		case "3":
			dsaToggle("auto-upgrade", !(st.AutoUpgrade != nil && *st.AutoUpgrade))
		case "4":
			dsaMain([]string{"restart"})
		case "5":
			dsaMain([]string{"upgrade"})
		case "6":
			if dsaMain([]string{"uninstall"}) == 0 && !fileExists(cfgFile) {
				return 0
			}
		default:
			fmt.Println("请输入 0–6")
		}
	}
}

func dsaLogsTail(n int) {
	if hasSystemd() {
		c := exec.Command("journalctl", "-u", dsaService, "-n", fmt.Sprint(n), "--no-pager")
		c.Stdout, c.Stderr = os.Stdout, os.Stderr
		_ = c.Run()
		return
	}
	if fileExists(dsaLog) {
		c := exec.Command("tail", "-n", fmt.Sprint(n), dsaLog)
		c.Stdout = os.Stdout
		_ = c.Run()
	}
}

// dsaMode 在节点本机切换通信模式。被动模式会开监听端口，所以只能在这里打开（面板只能让探针切回主动）。
func dsaMode(rest []string) int {
	var m protocol.ModeSwitch
	switch {
	case len(rest) == 1 && rest[0] == "active":
		m.Mode = "active"
	case len(rest) == 2 && rest[0] == "passive":
		p, err := strconv.Atoi(rest[1])
		if err != nil || p < 1 || p > 65535 {
			fmt.Fprintln(os.Stderr, "端口要是 1～65535 的数字")
			return 2
		}
		if c, err := loadConfig(cfgFile); err == nil && c.execAllowed() {
			fmt.Println(passiveExecWarn)
		}
		m.Mode, m.Port = "passive", p
	default:
		fmt.Fprintln(os.Stderr, "用法：sudo nlxa mode active | sudo nlxa mode passive <端口>")
		return 2
	}
	if err := switchMode(m); err != nil {
		fmt.Fprintln(os.Stderr, "切换失败：", err)
		return 1
	}
	msg := "已切回主动模式"
	if m.Mode == "passive" {
		msg = fmt.Sprintf("已切到被动模式，监听 %d 端口（请在防火墙只放行面板的 IP）", m.Port)
	}
	code := 0
	if err := restartService(); err != nil {
		msg, code = msg+"，但 Agent 没能自动重启："+err.Error(), 1
	} else {
		msg += "，Agent 已重启"
	}
	fmt.Println(msg)
	if m.Mode == "passive" {
		fmt.Printf("后台的通信模式也要改成被动、端口填 %d，面板才会来连；没改的话这台会一直离线\n", m.Port)
	}
	return code
}
