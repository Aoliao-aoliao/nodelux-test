package server

// 远程执行：脚本怎么送到节点、断线怎么算、输出怎么分段、写文件怎么备份。

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"golang.org/x/crypto/ssh"

	"nodelux/internal/protocol"
)

// needShell 要真的跑一段 sh 的测试只在 Linux 上做。
func needShell(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("只在 Linux 上测")
	}
}

func shRun(t *testing.T, stdin, name string, args ...string) (string, int) {
	t.Helper()
	c := exec.Command(name, args...)
	c.Stdin = strings.NewReader(stdin)
	var out bytes.Buffer
	c.Stdout, c.Stderr = &out, &out
	_ = c.Run()
	return out.String(), c.ProcessState.ExitCode()
}

// 经 SSH 执行的命令要能原样穿过 fish、csh 这类登录 shell；脚本没传完一行都不能执行；读标准输入的命令不能吃掉后面的脚本。
func TestSSHScriptCmd(t *testing.T) {
	cmd := sshScriptCmd("TAG:")
	if strings.ContainsAny(cmd, "\n\\") || strings.Count(cmd, "'") != 4 {
		t.Fatalf("命令里有登录 shell 处理不了的字符：%s", cmd)
	}
	needShell(t)
	out, code := shRun(t, protocol.ScriptInput("cat >/dev/null\nread x\necho after\nexit 3"), "sh", "-c", cmd)
	if out, _ = cutPG(out, "TAG:"); code != 3 || out != "after\n" {
		t.Fatalf("退出码 %d，输出 %q", code, out)
	}
	mark := filepath.Join(t.TempDir(), "ran")
	if _, code = shRun(t, "touch "+mark+"\necho half", "sh", "-c", cmd); code != 125 {
		t.Fatalf("没传完的脚本退出码是 %d", code)
	}
	if _, err := os.Stat(mark); err == nil {
		t.Fatal("没传完的脚本被执行了")
	}
}

// fakeSSH 本机临时起一个 SSH 服务端，收到要执行的命令就交给 h。
func fakeSSH(t *testing.T, h func(ch ssh.Channel, cmd string)) *ssh.Client {
	t.Helper()
	_, key, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	signer, err := ssh.NewSignerFromKey(key)
	if err != nil {
		t.Fatal(err)
	}
	conf := &ssh.ServerConfig{NoClientAuth: true}
	conf.AddHostKey(signer)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	go func() {
		conn, err := ln.Accept()
		if err != nil {
			return
		}
		_, chans, reqs, err := ssh.NewServerConn(conn, conf)
		if err != nil {
			return
		}
		go ssh.DiscardRequests(reqs)
		for nc := range chans {
			ch, rq, err := nc.Accept()
			if err != nil {
				return
			}
			go func() {
				for r := range rq {
					var m struct{ Command string }
					okE := r.Type == "exec" && ssh.Unmarshal(r.Payload, &m) == nil
					if r.WantReply {
						_ = r.Reply(okE, nil)
					}
					if okE {
						go h(ch, m.Command)
					}
				}
			}()
		}
	}()
	c, err := ssh.Dial("tcp", ln.Addr().String(), &ssh.ClientConfig{HostKeyCallback: ssh.InsecureIgnoreHostKey(), Timeout: 5 * time.Second})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { c.Close() })
	return c
}

// 退出码、输出、标准输入要对；命令结束但后台进程还占着输出时不能一直等；连接断了、超时了要如实报错。
func TestSSHExec(t *testing.T) {
	exit := func(ch ssh.Channel, code uint32) {
		_, _ = ch.SendRequest("exit-status", false, ssh.Marshal(struct{ Status uint32 }{code}))
	}
	c := fakeSSH(t, func(ch ssh.Channel, cmd string) {
		switch cmd {
		case "normal":
			in, _ := io.ReadAll(ch)
			_, _ = ch.Write(append([]byte("got:"), in...))
			_, _ = ch.Stderr().Write([]byte("warn"))
			exit(ch, 7)
			_ = ch.Close()
		case "background":
			_, _ = ch.Write([]byte("ok"))
			exit(ch, 0) // 通道不关：像 nohup 起的后台进程那样还占着输出
		case "lost":
			_ = ch.Close()
		}
	})
	run := func(cmd string, to time.Duration) (string, string, int, error) {
		ctx, cancel := context.WithTimeout(context.Background(), to)
		defer cancel()
		out, errOut := &capBuf{max: 100}, &capBuf{max: 100}
		code, err := sshExec(ctx, c, cmd, "in", out, errOut)
		return out.String(), errOut.String(), code, err
	}
	if out, errOut, code, err := run("normal", 5*time.Second); err != nil || code != 7 || out != "got:in" || errOut != "warn" {
		t.Fatalf("正常执行：%q %q %d %v", out, errOut, code, err)
	}
	if out, _, code, err := run("background", 20*time.Second); err != nil || code != 0 || out != "ok" {
		t.Fatalf("留了后台进程：%q %d %v", out, code, err)
	}
	if _, _, code, err := run("lost", 5*time.Second); !errors.Is(err, errSSHLost) || code == 0 {
		t.Fatalf("没有退出码不能算成功：%d %v", code, err)
	}
	if _, _, code, err := run("hang", 300*time.Millisecond); !errors.Is(err, context.DeadlineExceeded) || code == 0 {
		t.Fatalf("超时：%d %v", code, err)
	}
}

func TestCutPG(t *testing.T) {
	if out, pg := cutPG("欢迎\nT:123\nhi\n", "T:"); out != "欢迎\nhi\n" || pg != 123 {
		t.Fatalf("%q %d", out, pg)
	}
	if out, pg := cutPG("T:12", "T:"); out != "" || pg != 0 { // 号码没收全，绝不能拿去结束进程
		t.Fatalf("%q %d", out, pg)
	}
	if out, pg := cutPG("没有标记", "T:"); out != "没有标记" || pg != 0 {
		t.Fatalf("%q %d", out, pg)
	}
}

// 探针重连后：它报了编号的脚本接着等，没报的如实说没拿到结果；同一条连接的定时问候不影响刚下发的脚本。
func TestAgentExecSync(t *testing.T) {
	s := &Server{}
	old, now := &agentConn{}, &agentConn{}
	mk := func(id string) *execWaiter {
		x := &execWaiter{sid: "n1", conn: old, ch: make(chan protocol.ExecResult, 1)}
		execWait[id] = x
		return x
	}
	keep, lost := mk("keep"), mk("lost")
	other := &execWaiter{sid: "n2", conn: old, ch: make(chan protocol.ExecResult, 1)}
	execWait["other"] = other
	defer func() { execWait = map[string]*execWaiter{} }()
	s.agentExecSync("n1", protocol.Hello{}, old)
	if len(execWait) != 3 {
		t.Fatal("同一条连接上的问候把正在等的脚本丢了")
	}
	s.agentExecSync("n1", protocol.Hello{Execs: []string{"keep"}}, now)
	select {
	case r := <-lost.ch:
		if r.Error == "" || r.ExitCode == 0 {
			t.Fatalf("丢失的结果不能算成功：%+v", r)
		}
	default:
		t.Fatal("探针没报的脚本还在傻等")
	}
	if execWait["keep"] != keep || keep.conn != now || execWait["other"] != other || len(keep.ch) != 0 {
		t.Fatal("不该动的脚本被动了")
	}
}

// 输出按字节分段：不切断中文，二进制内容也能往下翻；收集时就丢掉的部分要说明。
func TestJobView(t *testing.T) {
	j := &mcpJob{Status: "done", Output: "中文中文", Lost: "后面的没保留"}
	v := j.view(7, 0)
	if v["output"] != "中文" || v["nextOffset"] != 6 || v["note"] != nil {
		t.Fatalf("第一段不对：%v", v)
	}
	if v = j.view(7, 6); v["output"] != "中文" || v["truncated"] != true || v["nextOffset"] != nil || v["note"] == nil {
		t.Fatalf("最后一段不对：%v", v)
	}
	j = &mcpJob{Status: "done", Output: strings.Repeat("\xff", 100)}
	if v = j.view(10, 0); v["nextOffset"] != 10 {
		t.Fatalf("二进制输出翻不了页：%v", v)
	}
}

func TestJobTrim(t *testing.T) {
	old := mcpJobs
	defer func() { mcpJobs = old }()
	big := strings.Repeat("x", 12<<20)
	mk := func(age time.Duration) *mcpJob { return &mcpJob{Output: big, Finished: time.Now().Add(-age)} }
	a, b, c := mk(3*time.Hour), mk(2*time.Hour), mk(0)
	mcpJobs = map[string]*mcpJob{"a": a, "b": b, "c": c}
	jobTrim(c)
	if a.Output != "" || a.Lost == "" || b.Output == "" || c.Output == "" {
		t.Fatal("应该只清掉最早的一条")
	}
}

// 覆盖前备份：只留这个文件自己最近 3 份，不碰名字相近的文件的备份；追加不备份。
func TestFileScriptWrite(t *testing.T) {
	needShell(t)
	dir := t.TempDir()
	t.Setenv("HOME", dir)
	bd := filepath.Join(dir, ".nodelux", "file-backups")
	if err := os.MkdirAll(bd, 0o700); err != nil {
		t.Fatal(err)
	}
	p := filepath.Join(dir, "a_b.conf")
	key := strings.ReplaceAll(strings.ReplaceAll(p, "_", "%5F"), "/", "_")
	for _, n := range []string{key + ".20200101000001", key + ".20200101000002", key + ".20200101000003", key + ".bak.20200101000001"} {
		if err := os.WriteFile(filepath.Join(bd, n), []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(p, []byte("old"), 0o600); err != nil {
		t.Fatal(err)
	}
	old := time.Now().AddDate(-10, 0, 0) // 原文件的修改时间很早：新备份不能因此被当成最旧的删掉
	if err := os.Chtimes(p, old, old); err != nil {
		t.Fatal(err)
	}
	enc := func(s string) string { return base64.StdEncoding.EncodeToString([]byte(s)) }
	out, code := shRun(t, "", "sh", "-c", fileScriptWrite(p, enc("new"), false))
	bk, okB := scanMarker(out, "NLX_BACKUP:")
	if b, _ := os.ReadFile(bk); code != 0 || !okB || string(b) != "old" {
		t.Fatalf("没有备份原文件：%d %s", code, out)
	}
	if b, _ := os.ReadFile(p); string(b) != "new" {
		t.Fatalf("内容不对：%s", b)
	}
	es, _ := os.ReadDir(bd)
	if len(es) != 4 { // 自己的 3 份 + 别人的 1 份
		t.Fatalf("备份清理不对：%v", es)
	}
	if _, err := os.Stat(filepath.Join(bd, key+".bak.20200101000001")); err != nil {
		t.Fatal("误删了别的文件的备份")
	}
	if out, _ = shRun(t, "", "sh", "-c", fileScriptWrite(p, enc("+tail"), true)); strings.Contains(out, "NLX_BACKUP") {
		t.Fatalf("追加不该备份：%s", out)
	}
	if b, _ := os.ReadFile(p); string(b) != "new+tail" {
		t.Fatalf("追加不对：%s", b)
	}
}

// 安装、卸载、升级在后台执行：没完成先给编号且不能算成功；重复点接着等同一次；不同操作不能同时做。
func TestRemoteRun(t *testing.T) {
	s := testServer(t)
	defer func() { remoteJobs = map[string]*remoteJob{} }()
	gate, runs, body := make(chan struct{}), 0, make(chan string, 1)
	f := func() map[string]any { runs++; <-gate; return map[string]any{"success": true} }
	call := func(kind string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		s.remoteRun(w, "n1", kind, f)
		return w
	}
	go func() { body <- call("安装 Agent").Body.String() }()
	var j *remoteJob
	for j == nil {
		time.Sleep(time.Millisecond)
		remoteMu.Lock()
		for _, x := range remoteJobs {
			j = x
		}
		remoteMu.Unlock()
	}
	if w := call("卸载 Agent"); w.Code != 409 {
		t.Fatalf("正在安装时不该能卸载：%d %s", w.Code, w.Body)
	}
	w := httptest.NewRecorder()
	j.reply(w, time.Millisecond)
	if b := w.Body.String(); !strings.Contains(b, `"pending":true`) || !strings.Contains(b, j.id) || strings.Contains(b, `"success":true`) {
		t.Fatalf("没完成时的回复不对：%s", b)
	}
	time.AfterFunc(50*time.Millisecond, func() { close(gate) })
	b2 := call("安装 Agent").Body.String()
	if b1 := <-body; !strings.Contains(b1, `"success":true`) || b1 != b2 || runs != 1 {
		t.Fatalf("重复点应该等同一次：%d 次 %s %s", runs, b1, b2)
	}
}

func TestInstallErr(t *testing.T) {
	for _, c := range []struct {
		log, user string
		want      string
	}{
		{"-ash: bash: not found", "root", "没有 bash"},
		{"sh: 1: bash: not found", "root", "没有 bash"},
		{"env: can't execute 'bash': No such file or directory", "root", "没有 bash"},
		{"sudo: bash: command not found", "ops", "没有 bash"},
		{"bash: line 12: curl: command not found", "root", "退出码 9）"},
		{"sudo: a password is required", "ops", "没有免密 sudo"},
	} {
		if got := installErr("安装", 9, c.log, c.user); !strings.Contains(got, c.want) {
			t.Errorf("%q → %q", c.log, got)
		}
	}
}

// 反代没保留 Host 时，按它传来的原域名认本站页面；别的网站发起的仍然拒绝。
func TestWSOrigin(t *testing.T) {
	h := wsHost(func(w http.ResponseWriter, r *http.Request) {
		_, _ = websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: []string{r.Host}})
	})
	for from, want := range map[string]int{
		"https://panel.example.com": 501, // 来源检查通过了；测试里的连接不能真的升级成 WebSocket
		"http://127.0.0.1:8080":     501,
		"https://evil.example":      403,
	} {
		r := httptest.NewRequest("GET", "/", nil)
		r.RemoteAddr, r.Host = "127.0.0.1:5000", "127.0.0.1:8080"
		for k, v := range map[string]string{"X-Forwarded-Host": "panel.example.com", "Origin": from, "Connection": "Upgrade", "Upgrade": "websocket",
			"Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": base64.StdEncoding.EncodeToString(make([]byte, 16))} {
			r.Header.Set(k, v)
		}
		w := httptest.NewRecorder()
		h(w, r)
		if w.Code != want {
			t.Errorf("%s 发起的连接：%d，应该是 %d", from, w.Code, want)
		}
	}
}
