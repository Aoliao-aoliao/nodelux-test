// nodelux-panel 主控程序。
//
//	nodelux-panel serve        启动面板（默认）
//	nodelux-panel login        生成首次登录码（30 分钟有效）
//	nodelux-panel reset-admin  清空管理员密码、两步验证、通行密钥和 GitHub 绑定，回到首次登录
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	stdlog "log"
	"log/slog"
	"net/http"
	"nodelux/internal/panel/logs"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"runtime/debug"
	"strings"
	"syscall"
	"time"
	_ "time/tzdata" // 精简镜像里没有时区库，编进程序（TZ=Asia/Shanghai 才生效）

	"nodelux/internal/panel/geo"
	"nodelux/internal/panel/hub"
	"nodelux/internal/panel/metrics"
	"nodelux/internal/panel/nq"
	"nodelux/internal/panel/server"
	"nodelux/internal/panel/store"
)

func env(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

// defaultDataDir 默认用程序所在目录下的 data（跟随软链接找到真实位置），
// 这样在任何目录执行 nodelux-panel login 都读写同一个数据库。
func defaultDataDir() string {
	exe, err := os.Executable()
	if err != nil {
		return "./data"
	}
	if real, err := filepath.EvalSymlinks(exe); err == nil {
		exe = real
	}
	return filepath.Join(filepath.Dir(exe), "data")
}

var errDataInUse = errors.New("数据目录正被另一个面板使用")

func main() {
	cmd := "serve"
	args := os.Args[1:]
	if len(args) > 0 && args[0] != "" && args[0][0] != '-' {
		cmd, args = args[0], args[1:]
	}
	fs := flag.NewFlagSet(cmd, flag.ExitOnError)
	listen := fs.String("listen", env("NODELUX_LISTEN", ":8080"), "监听地址")
	dataDir := fs.String("data", env("NODELUX_DATA", defaultDataDir()), "数据目录")
	_ = fs.Parse(args)

	logStore := logs.New(*dataDir)
	log := slog.New(logs.NewHandler(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: &logs.Level}), logStore))
	slog.SetDefault(log)        // 公用函数里记的（比如数据库的原始报错）也要能在「运行日志」里看到
	stdlog.SetOutput(os.Stderr) // 网页服务自己的零碎提示照旧只写到容器日志，免得被乱请求刷屏
	stdlog.SetFlags(stdlog.LstdFlags)
	if os.Getenv("GOMEMLIMIT") == "" {
		debug.SetMemoryLimit(softMemory(machineMemory("/")))
	}
	// 后台"恢复数据库"后会重启进程，在打开数据库前换上新库
	var rollback func(why string) error
	if cmd == "serve" {
		lock, lerr := lockData(*dataDir, 20*time.Second)
		if lerr != nil {
			fmt.Fprintf(os.Stderr, "另一个面板正在用这个数据目录（%s），这个没有启动。请先停掉另一个；想同时开两个，给它们各用一个数据目录\n", *dataDir)
			os.Exit(1)
		}
		defer runtime.KeepAlive(lock) // 文件一关锁就放开了，要留到退出
		// 要在恢复和备份之前看：不知道该用哪个库时，每重启一次都会给旧的 SQLite 多存一份副本
		if cerr := store.CheckDBConfig(*dataDir); cerr != nil {
			fmt.Fprintln(os.Stderr, "打开数据库失败:", cerr)
			os.Exit(1)
		}
		rid, rb, rerr := server.ApplyPendingRestore(*dataDir)
		if rerr != nil {
			log.Error("数据库恢复失败，继续使用原数据库", "err", rerr, "source", "system")
		} else if rid != "" {
			log.Info("已换上恢复的数据库", "restoreId", rid, "source", "system")
		}
		rollback = rb
		berr := server.BackupBeforeUpgrade(*dataDir, log)
		if berr != nil && rollback != nil {
			log.Error("恢复来的数据库没能先留一份副本，换回原数据库", "err", berr, "source", "system")
			if rerr := rollback("没能给恢复来的数据库留一份副本（常见原因是硬盘空间不够）"); rerr == nil {
				rollback = nil
				berr = server.BackupBeforeUpgrade(*dataDir, log)
			}
		}
		if berr != nil {
			fmt.Fprintln(os.Stderr, "升级前的数据库备份没有完成，面板没有启动，数据没有改动（常见原因是硬盘空间不够）:", berr)
			os.Exit(1)
		}
	}
	st, err := store.Open(*dataDir)
	restored := err == nil && rollback != nil
	if err != nil && rollback != nil {
		log.Error("恢复的数据库无法打开，换回原数据库", "err", err, "source", "system")
		if rerr := rollback("新数据库无法打开"); rerr == nil {
			st, err = store.Open(*dataDir)
		}
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "打开数据库失败:", err)
		if why := store.WhyNot(err); why != "" {
			fmt.Fprintln(os.Stderr, why)
		}
		os.Exit(1)
	}
	if cmd == "serve" {
		if merr := server.MarkAppVersion(st); merr != nil {
			log.Warn("记录面板版本失败", "err", merr, "source", "system")
		}
	}
	if cmd == "serve" && st.IsPG() {
		if rid, rerr := server.ApplyPendingRestorePG(st); rerr != nil {
			log.Error("数据库恢复失败，继续使用原数据库", "err", rerr, "source", "system")
		} else if rid != "" {
			log.Info("已把备份导入 PostgreSQL", "restoreId", rid, "source", "system")
			restored = true
		}
	}
	if restored {
		_ = st.DeleteAllSessions() // 备份里的登录会话不能跟着复活，恢复后重新登录
	}

	captchaOn := cmd != "serve" && server.CaptchaOn(st)
	captchaNote := func() { // 救援时顺带关掉的，原来开着才说
		if captchaOn && !server.CaptchaOn(st) {
			fmt.Println("登录时的人机验证也关掉了，登录后可以在「安全与访问」里重新打开")
		}
	}
	switch cmd {
	case "login":
		if server.HasPassword(st) { // 设过密码以后，登录页不收登录码
			fmt.Printf("已经设过管理员密码，打开 %s 用密码登录。\n忘记密码：一键安装的执行 nlx reset-password；自己用 Docker 部署的，先在容器里执行 reset-admin，再执行 login 取登录码。\n", loginPath(st))
			return
		}
		code, err := server.NewFirstLoginCode(st)
		if err != nil {
			fmt.Fprintln(os.Stderr, "生成登录码失败:", err)
			os.Exit(1)
		}
		fmt.Printf("首次登录码：%s（30 分钟内有效）\n打开 %s 输入登录码，然后设置管理员密码。\n", code, loginPath(st))
		return
	case "reset-admin":
		if err := server.ResetAdmin(st); err != nil {
			fmt.Fprintln(os.Stderr, "重置失败:", err)
			os.Exit(1)
		}
		fmt.Println("已清空管理员密码、两步验证和通行密钥，解除了 GitHub 绑定。执行 nlx login 获取登录码重新登录。")
		captchaNote()
		return
	case "demo-seed":
		// 演示站模拟节点：建 / 更新 15 台演示节点，把模拟上报清单（含通信密钥）打到标准输出。
		// nodelux-panel demo-seed --data <目录> [replace] > sim.json；带 replace 会删掉其余节点。
		nodes, err := server.DemoSeed(st, fs.Arg(0) == "replace")
		if err != nil {
			fmt.Fprintln(os.Stderr, "生成演示节点失败:", err)
			os.Exit(1)
		}
		b, _ := json.MarshalIndent(nodes, "", "  ")
		fmt.Println(string(b))
		fmt.Fprintf(os.Stderr, "已生成 %d 台演示节点\n", len(nodes))
		return
	case "rescue":
		// nodelux-panel rescue status | set-password | login-path-off | disable-2fa | https-off（救援脚本调用）
		switch fs.Arg(0) {
		case "status":
			fmt.Print(server.RescueStatus(st))
		case "set-password":
			// 新密码从标准输入读第一行（空行 = 生成临时密码）
			in, _ := bufio.NewReader(io.LimitReader(os.Stdin, 4096)).ReadString('\n')
			in = strings.TrimRight(in, "\r\n")
			pw, err := server.RescueSetPassword(st, in)
			if err != nil {
				fmt.Fprintln(os.Stderr, "重置失败:", err)
				os.Exit(1)
			}
			if in == "" {
				fmt.Printf("已重置管理员密码，临时密码：%s（登录后须修改），密码登录已启用\n", pw)
			} else {
				fmt.Println("已重置管理员密码，密码登录已启用")
			}
			captchaNote()
		case "login-path-off":
			split, err := server.RescueLoginPathOff(st)
			if err != nil {
				fmt.Fprintln(os.Stderr, "恢复失败:", err)
				os.Exit(1)
			}
			fmt.Println("已关闭随机入口，登录地址恢复为 /login，密码登录已启用")
			if split {
				fmt.Println("前后台域名分离也关掉了，几秒后用前台域名或 IP 都能打开后台")
			}
			captchaNote()
		case "disable-2fa":
			if err := server.RescueDisable2FA(st); err != nil {
				fmt.Fprintln(os.Stderr, "关闭失败:", err)
				os.Exit(1)
			}
			fmt.Println("已关闭全部两步验证，清空已记住的浏览器，备用码全部作废")
			captchaNote()
		case "https-off":
			if err := server.RescueHTTPSOff(st); err != nil {
				fmt.Fprintln(os.Stderr, "关闭失败:", err)
				os.Exit(1)
			}
			fmt.Println("已关闭强制 HTTPS 和强制 Secure Cookie，几秒后可以用 http 地址打开后台")
		default:
			fmt.Fprintln(os.Stderr, "用法：nodelux-panel rescue status|set-password|login-path-off|disable-2fa|https-off")
			os.Exit(2)
		}
		return
	case "login-path":
		// nodelux-panel login-path            查看当前登录入口
		// nodelux-panel login-path random     开启并随机生成新入口
		// nodelux-panel login-path off        关闭动态入口（恢复 /login）
		sub := fs.Arg(0)
		switch sub {
		case "random", "on":
			e, err := server.SetLoginEntry(st, true, "")
			if err != nil {
				fmt.Fprintln(os.Stderr, "设置失败:", err)
				os.Exit(1)
			}
			fmt.Println("已开启动态登录入口：", e.Path)
		case "off":
			if _, err := server.SetLoginEntry(st, false, ""); err != nil {
				fmt.Fprintln(os.Stderr, "设置失败:", err)
				os.Exit(1)
			}
			fmt.Println("已关闭动态登录入口，登录地址恢复为 /login")
		case "":
			if e := server.GetLoginEntry(st); e.Enabled && e.Path != "" {
				fmt.Println("当前登录入口：", e.Path)
			} else {
				fmt.Println("未开启动态登录入口，登录地址为 /login")
			}
		default:
			fmt.Fprintln(os.Stderr, "用法：nodelux-panel login-path [random|off]")
			os.Exit(2)
		}
		return
	case "serve":
	default:
		fmt.Fprintln(os.Stderr, "未知命令:", cmd, "（可用：serve / login / login-path / reset-admin / rescue）")
		os.Exit(2)
	}

	server.SweepLeftovers(*dataDir)
	undoRestore := func() { // 刚恢复的库让面板起不来：换回原数据库，重新拉起后照常用
		if rollback != nil {
			st.DB.Close()
			_ = rollback("面板用新数据库启动不了")
		}
	}
	h := hub.New()
	g := geo.New(*dataDir, log)
	rec, err := metrics.New(st.DB, log)
	if err != nil {
		log.Error("metrics", "err", err)
		undoRestore()
		os.Exit(1)
	}
	eng, err := nq.New(st.DB, log)
	if err != nil {
		log.Error("nq", "err", err)
		undoRestore()
		os.Exit(1)
	}
	srv, err := server.New(server.Config{Listen: *listen, DataDir: *dataDir}, st, h, g, rec, eng, log)
	if err != nil {
		fmt.Fprintln(os.Stderr, "初始化失败:", err)
		os.Exit(1)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	srv.SetLogs(logStore)
	go server.KeepRunning(ctx, log, "实时推送", srv.RunPusher)
	go server.KeepRunning(ctx, log, "通知", srv.RunNotifier)
	go server.KeepRunning(ctx, log, "被动节点", srv.RunPassive) // 被动模式节点：面板去连探针
	go server.KeepRunning(ctx, log, "网络质量总览", srv.RunBoards)
	go server.KeepRunning(ctx, log, "存储", srv.RunStorage)
	go server.KeepRunning(ctx, log, "定时任务", srv.RunScheduler)
	go server.KeepRunning(ctx, log, "流媒体检测", srv.RunUnlockScheduler)
	go server.KeepRunning(ctx, log, "路由监控", srv.RunMTRScheduler)
	plugins := make(chan struct{})
	go func() {
		defer close(plugins)
		server.KeepRunning(ctx, log, "插件", srv.RunPlugins) // 第三方插件：每个插件一个 Node 进程
	}()
	go logStore.Run(ctx.Done())
	go g.Run(ctx.Done())
	go rec.Run(ctx.Done())
	go eng.Run(ctx.Done())

	hs := &http.Server{Addr: *listen, Handler: srv.Handler(), ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout: 120 * time.Second, MaxHeaderBytes: 64 << 10}
	go func() {
		<-ctx.Done()
		sc, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = hs.Shutdown(sc)
	}()
	log.Info("Nodelux panel started", "listen", *listen, "data", *dataDir, "version", server.AppVersion)
	if err := hs.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Error("listen", "err", err)
		if errors.Is(err, syscall.EADDRINUSE) {
			fmt.Fprintf(os.Stderr, "端口被别的程序占用了，面板没有启动：%s\n", *listen)
		}
		os.Exit(1)
	}
	select { // 等插件收完尾再退出
	case <-plugins:
	case <-time.After(8 * time.Second):
	}
}

// loginPath 现在的登录地址：开了动态登录入口时，/login 打不开
func loginPath(st *store.Store) string {
	if e := server.GetLoginEntry(st); e.Enabled && e.Path != "" {
		return e.Path
	}
	return "/login"
}
