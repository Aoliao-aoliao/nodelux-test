package server

// 经 SSH 在节点上执行命令和脚本：定时任务、节点脚本、MCP 命令、一键安装共用。

import (
	"context"
	"errors"
	"io"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/crypto/ssh"

	"nodelux/internal/protocol"
)

var (
	errSSHLost   = errors.New("SSH 连接中断，没拿到执行结果，可能只执行了一部分")
	errSSHNoExec = errors.New("节点的 SSH 服务没有接受执行命令的请求，没有执行")
	// errMaybeRunning 超时或取消了，但没能确认节点上的脚本已经停下
	errMaybeRunning = errors.New("没能确认已经停下，可能还在节点上运行")
)

// stopNote 接在"超时""已取消"后面，说明节点上的脚本停了没有。
func stopNote(err error) string {
	if errors.Is(err, errMaybeRunning) {
		return "，" + errMaybeRunning.Error()
	}
	return "，已停止运行"
}

// sshExec 在已有连接上执行一条命令，返回退出码；ctx 结束时返回 ctx.Err()。
// 命令自己结束就算结束，不等它留在后台的进程（Session.Wait 会一直等到它们也关掉输出）。
func sshExec(ctx context.Context, c *ssh.Client, cmd, stdin string, out, errOut io.Writer) (int, error) {
	type result struct {
		code int
		err  error
	}
	ended := make(chan result, 1)
	copied := make(chan struct{})
	var last atomic.Int64 // 最近一次收到输出的时间
	go func() {
		defer close(copied)
		ch, reqs, err := c.OpenChannel("session", nil)
		if err != nil {
			ended <- result{-1, errSSHNoExec}
			return
		}
		defer ch.Close()
		status := make(chan result, 1)
		go sshNotices(reqs, func(code int, err error) { status <- result{code, err} })
		if okE, err := ch.SendRequest("exec", true, ssh.Marshal(struct{ Command string }{cmd})); err != nil || !okE {
			ended <- result{-1, errSSHNoExec}
			return
		}
		stop := context.AfterFunc(ctx, func() {
			_, _ = ch.SendRequest("signal", false, ssh.Marshal(struct{ Signal string }{"KILL"}))
		})
		var wg sync.WaitGroup
		wg.Go(func() { _, _ = io.Copy(stampWriter{out, &last}, ch) })
		wg.Go(func() { _, _ = io.Copy(stampWriter{errOut, &last}, ch.Stderr()) })
		go func() {
			_, _ = io.WriteString(ch, stdin)
			_ = ch.CloseWrite()
		}()
		ended <- <-status
		stop()
		wg.Wait()
	}()
	var r result
	select {
	case r = <-ended:
	case <-ctx.Done():
		select {
		case r = <-ended: // 刚好同时结束，按真实结果算
		default:
			return -1, ctx.Err()
		}
	}
	// 把剩下的输出收完；3 秒没有新内容，说明是后台进程还占着输出，不再等
	for start := time.Now(); time.Since(start) < 30*time.Second; {
		select {
		case <-copied:
			return r.code, r.err
		case <-time.After(100 * time.Millisecond):
		}
		if time.Since(start) > 3*time.Second && time.Since(time.Unix(0, last.Load())) > 3*time.Second {
			break
		}
	}
	return r.code, r.err
}

type stampWriter struct {
	io.Writer
	last *atomic.Int64
}

func (w stampWriter) Write(p []byte) (int, error) {
	w.last.Store(time.Now().UnixNano())
	return w.Writer.Write(p)
}

// sshNotices 处理节点发来的通知，命令结束时（退出码，或被信号结束）调用一次 end；连接断开、什么都没收到也会调用。
func sshNotices(reqs <-chan *ssh.Request, end func(code int, err error)) {
	var once sync.Once
	for rq := range reqs {
		var code struct{ Status uint32 }
		var sig struct {
			Signal     string
			CoreDumped bool
			Error      string
			Lang       string
		}
		switch {
		case rq.Type == "exit-status" && ssh.Unmarshal(rq.Payload, &code) == nil:
			once.Do(func() { end(int(code.Status), nil) })
		case rq.Type == "exit-signal" && ssh.Unmarshal(rq.Payload, &sig) == nil:
			once.Do(func() { end(-1, errors.New("执行中途被结束（信号 "+cutUTF8(safeText(sig.Signal), 20)+"）")) })
		}
		if rq.WantReply {
			_ = rq.Reply(false, nil)
		}
	}
	once.Do(func() { end(-1, errSSHLost) })
}

// sshScriptCmd 远程执行的命令：先报出自己的进程组（超时、取消时按它结束脚本），再用 bash（没有就用 sh）执行标准输入送来的脚本。
// 节点的登录 shell 可能是 fish、csh：整条命令不能有换行和反斜杠，单引号只用来包住两个参数。
func sshScriptCmd(tag string) string {
	return `sh -c '{ read -r a b c p g r </proc/$$/stat && { [ "$g" = "$$" ] || [ "$g" = "$p" ]; } && echo "` + tag + `$g"; } 2>/dev/null; ` +
		`if command -v bash >/dev/null 2>&1; then exec bash -c "$1" bash; fi; exec sh -c "$1" sh' sh '` + protocol.ScriptRunner + `'`
}

// cutPG 从输出里取出进程组号那一行，返回剩下的输出。
func cutPG(out, tag string) (string, int) {
	i := strings.Index(out, tag)
	if i < 0 {
		return out, 0
	}
	num, rest, okN := strings.Cut(out[i+len(tag):], "\n")
	if !okN { // 这一行还没收全，号码不能用
		return out[:i], 0
	}
	pg, _ := strconv.Atoi(num)
	return out[:i] + rest, pg
}

// sshKill 结束脚本的整个进程组，确认没有残留才返回 true。只发 SSH 信号不可靠：旧版 OpenSSH 不支持，root 登录时也会被忽略。
func sshKill(c *ssh.Client, pg int) bool {
	if pg <= 1 {
		return false
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	code, err := sshExec(ctx, c, strings.ReplaceAll(`sh -c 'left() { for f in /proc/[0-9]*/stat; do read -r s <$f || continue; set -- ${s##*") "}; `+
		`[ "$3" = PGID ] && [ "$1" != Z ] && return 0; done; return 1; }; `+
		`kill -s KILL -- -PGID; sleep 1; left || exit 0; sudo -n sh -c "kill -s KILL -- -PGID"; sleep 1; left && exit 1; exit 0'`, "PGID", strconv.Itoa(pg)), "", io.Discard, io.Discard)
	return err == nil && code == 0
}

// sshScript 登录节点执行一段脚本。超时返回 context.DeadlineExceeded、取消返回 context.Canceled，都会先结束节点上的脚本；
// 没能确认停下的，错误里再带上 errMaybeRunning。
func (s *Server) sshScript(ctx context.Context, sid string, a sshAuth, script string, to time.Duration, max int) (protocol.ExecResult, error) {
	res := protocol.ExecResult{ExitCode: -1}
	c, err := s.dialSSH(ctx, sid, a)
	if err != nil {
		return res, err
	}
	defer c.Close()
	tag := "NLX_PG_" + randHex(6) + ":"
	out := &capBuf{max: max + 64}
	rctx, cancel := context.WithTimeout(ctx, to)
	defer cancel()
	res.ExitCode, err = sshExec(rctx, c, sshScriptCmd(tag), protocol.ScriptInput(script), out, out)
	if rctx.Err() != nil && errors.Is(err, rctx.Err()) {
		res.TimedOut = errors.Is(err, context.DeadlineExceeded)
		if _, pg := cutPG(out.String(), tag); !sshKill(c, pg) {
			err = errors.Join(err, errMaybeRunning)
		}
	}
	res.Output, _ = cutPG(out.String(), tag)
	res.Truncated = out.truncated()
	return res, err
}
