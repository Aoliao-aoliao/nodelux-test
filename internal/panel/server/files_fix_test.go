package server

// 文件管理和保护副本：断网的节点不能拖住别的节点，点中哪个文件就动哪个，恢复前存的副本不会被挤掉。
// 还有节点页上的各种工具：没读到节点时不说成节点不存在。

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"encoding/json"
	"io"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/pkg/sftp"
	"golang.org/x/crypto/ssh"
)

// deafConn 模拟节点断网：stuck 关掉以后，对方发来的内容全当没收到，连接也不断开。
// slow 不是 0 时模拟网慢：节点发出去的内容每秒只放过去这么多字节。
type deafConn struct {
	net.Conn
	stuck, done chan struct{}
	slow        *atomic.Int64
}

func (c *deafConn) Write(b []byte) (int, error) {
	rate := c.slow.Load()
	if rate <= 0 {
		return c.Conn.Write(b)
	}
	step, sent := int(max(rate/50, 1)), 0 // 每 20 毫秒放过去一小段
	for sent < len(b) {
		n, err := c.Conn.Write(b[sent:min(sent+step, len(b))])
		sent += n
		if err != nil {
			return sent, err
		}
		time.Sleep(20 * time.Millisecond)
	}
	return sent, nil
}

func (c *deafConn) Read(b []byte) (int, error) {
	n, err := c.Conn.Read(b)
	select {
	case <-c.stuck:
		<-c.done
		return 0, io.EOF
	default:
		return n, err
	}
}

// sftpNode 临时起一个带文件管理的 SSH 服务端当节点，读写的就是本机文件；调 offline 以后它就像断了网。
func sftpNode(t *testing.T) (c *sftpConn, offline func()) {
	t.Helper()
	addr, offline, _ := sshNode(t)
	raw, err := net.DialTimeout("tcp", addr, 5*time.Second)
	mustDo(t, err)
	seen, got := new(atomic.Int64), new(atomic.Int64)
	cc, chans, reqs, err := ssh.NewClientConn(seenConn{raw, seen}, addr, &ssh.ClientConfig{HostKeyCallback: ssh.InsecureIgnoreHostKey(), Timeout: 5 * time.Second})
	mustDo(t, err)
	cli := ssh.NewClient(cc, chans, reqs)
	sc, err := newSFTP(cli, got)
	mustDo(t, err)
	return &sftpConn{ssh: cli, sftp: sc, seen: seen, got: got, used: time.Now()}, offline
}

// hangChan 模拟节点上管文件的那个程序卡死：收到带 nlx-hang 的请求（打开这个名字的目录）以后什么都不再处理、不再回话。
// SSH 连接本身还是通的，直接问 sshd 照样有回话。
type hangChan struct {
	ssh.Channel
	done chan struct{}
}

func (c hangChan) Read(b []byte) (int, error) {
	n, err := c.Channel.Read(b)
	if bytes.Contains(b[:n], []byte("nlx-hang")) {
		<-c.done
		return 0, io.EOF
	}
	return n, err
}

// sshNode 起那个当节点的 SSH 服务端，返回它的地址；slow(每秒字节数) 让它发出去的内容变慢，0 是不限。
func sshNode(t *testing.T) (addr string, offline func(), slow func(int)) {
	t.Helper()
	_, key, err := ed25519.GenerateKey(nil)
	mustDo(t, err)
	signer, err := ssh.NewSignerFromKey(key)
	mustDo(t, err)
	conf := &ssh.ServerConfig{NoClientAuth: true}
	conf.AddHostKey(signer)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	mustDo(t, err)
	stuck, done, rate := make(chan struct{}), make(chan struct{}), new(atomic.Int64)
	t.Cleanup(func() {
		ln.Close()
		close(done)
	})
	serve := func(raw net.Conn) {
		_, chans, reqs, err := ssh.NewServerConn(&deafConn{raw, stuck, done, rate}, conf)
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
					_ = r.Reply(r.Type == "subsystem", nil)
				}
			}()
			sv, err := sftp.NewServer(hangChan{ch, done})
			if err != nil {
				return
			}
			go func() {
				_ = sv.Serve()
				ch.Close()
			}()
		}
	}
	go func() {
		for {
			raw, err := ln.Accept()
			if err != nil {
				return
			}
			go serve(raw)
		}
	}()
	return ln.Addr().String(), func() { close(stuck) }, func(n int) { rate.Store(int64(n)) }
}

// 网很慢、正在下载大文件：问的那句话排在文件数据后面，很久才有回话，但数据一直在来，不能当成断网把连接断开。
func TestSlowSFTPNotCut(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("用的是本机的目录，Windows 的路径写法不一样")
	}
	addr, _, slow := sshNode(t)
	host, port, err := net.SplitHostPort(addr)
	mustDo(t, err)
	pn, err := strconv.Atoi(port)
	mustDo(t, err)
	// 走面板真正用的那条路去连，「最近收到数据的时刻」才是它自己记的
	e, seen, got := newSecEnv(t, "public"), new(atomic.Int64), new(atomic.Int64)
	cli, err := e.s.dialSSH(context.WithValue(context.Background(), seenKey{}, seen), "test:slow", sshAuth{Host: host, Port: pn, Username: "root", Password: "x"})
	mustDo(t, err)
	sc, err := newSFTP(cli, got)
	mustDo(t, err)
	c := &sftpConn{ssh: cli, sftp: sc, seen: seen, got: got, used: time.Now()}
	defer c.close()
	before := seen.Load()
	if before == 0 {
		t.Fatal("连上了，却没记下收到过数据")
	}
	time.Sleep(5 * time.Millisecond)
	if _, err := sc.Getwd(); err != nil || seen.Load() <= before || got.Load() <= before {
		t.Fatalf("节点回了话，收到数据的时刻却没更新：%v", err)
	}

	const size = 600 << 10
	p := filepath.Join(t.TempDir(), "big")
	mustDo(t, os.WriteFile(p, make([]byte, size), 0o600))
	slow(200 << 10) // 每秒 200KB：这个文件要传 3 秒左右
	// 文件数据一直在来：既不是断网，也不是卡住
	go c.watch(50*time.Millisecond, time.Second, 200*time.Millisecond, 2*time.Second)
	f, err := sc.Open(p)
	mustDo(t, err)
	defer f.Close()
	t0 := time.Now()
	asked := make(chan time.Duration, 1)
	go func() { // 传到一半时自己也问一句，量一量回话要等多久
		time.Sleep(300 * time.Millisecond)
		t1 := time.Now()
		_, _ = sc.Getwd()
		asked <- time.Since(t1).Round(time.Millisecond)
	}()
	n, err := io.Copy(io.Discard, f)
	took := time.Since(t0).Round(time.Millisecond)
	if err != nil || n != size {
		t.Fatalf("网慢时下载被打断了：传了 %d / %d，用了 %v，%v", n, size, took, err)
	}
	if took < 2*time.Second {
		t.Fatalf("这段网没有慢下来（只用了 %v），等于没测", took)
	}
	// 回话确实被文件数据挡在后面，等得比 watch 肯等的 1 秒还久：只看「这句话回了没有」的话，这里就会被当成断网
	if d := <-asked; d < time.Second {
		t.Fatalf("传到一半问的那句话 %v 就回了，没有被数据挡住，等于没测", d)
	}
	slow(0)
	if _, err := sc.ReadDir(filepath.Dir(p)); err != nil {
		t.Errorf("传完以后连接被断开了：%v", err)
	}
}

func poolSFTP(key string, c *sftpConn) {
	sftpMu.Lock()
	sftpPool[key] = c
	sftpMu.Unlock()
}

// useSFTP 让管理员在公开节点上的文件管理用这个连接。
func (e *secEnv) useSFTP(c *sftpConn) {
	key := secHashed(e.s.store, e.admin) + "|" + secPub
	poolSFTP(key, c)
	e.t.Cleanup(func() { dropSFTP(key) })
}

func (e *secEnv) sftp(method, act string, body map[string]any) (int, string) {
	e.t.Helper()
	b, _ := json.Marshal(body)
	w := e.do(method, "/api/admin/v1/sftp/servers/"+secPub+"/"+act, string(b), e.asAdmin)
	return w.Code, w.Body.String()
}

// 节点断了网：断开它的文件管理不能一直等，不然别的节点的文件管理、退出登录、改密码全跟着卡住。
func TestDropOfflineSFTP(t *testing.T) {
	s := &Server{}
	for name, drop := range map[string]func(){
		"换了账号":   func() { dropSFTP("x|a") },
		"改了连接方式": func() { dropSFTPNode("a") },
		"退出登录":   func() { s.dropSessionSecrets("x|") },
		"改了密码":   func() { s.dropSessionSecretsExcept("y|") },
	} {
		c, offline := sftpNode(t)
		if _, err := c.sftp.Getwd(); err != nil {
			t.Fatal(err)
		}
		poolSFTP("x|a", c)
		offline()
		done := make(chan struct{})
		go func() {
			defer close(done)
			drop()
		}()
		select {
		case <-done:
		case <-time.After(10 * time.Second):
			t.Fatalf("%s：断开时卡住了", name)
		}
		sftpMu.Lock()
		if sftpPool["x|a"] != nil {
			t.Errorf("%s：连接没有断开", name)
		}
		sftpMu.Unlock()
	}
}

// 节点断了网：打开它的文件管理、正在进行的操作，几秒就该报错，不能等到系统放弃（十几分钟）。
func TestOfflineSFTPFast(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("用的是本机的目录，Windows 的路径写法不一样")
	}
	defer func(a, r, p, w time.Duration) { sftpAsk, sftpRedial, sftpPing, sftpPingWait = a, r, p, w }(sftpAsk, sftpRedial, sftpPing, sftpPingWait)
	sftpAsk, sftpRedial, sftpPing, sftpPingWait = 500*time.Millisecond, time.Second, 100*time.Millisecond, 500*time.Millisecond
	e := newSecEnv(t, "public")
	dir := t.TempDir()
	list := func() (int, string, time.Duration) {
		t0 := time.Now()
		code, body := e.sftp("GET", "list?path="+dir, nil)
		return code, body, time.Since(t0)
	}
	c, offline := sftpNode(t)
	e.useSFTP(c)
	if code, body, _ := list(); code != 200 {
		t.Fatalf("节点在线时打不开：%d %s", code, body)
	}
	offline()
	// 问一句没回话（半秒），再重新连一次（这里存的 SSH 地址连不上，等 1 秒）：加起来两秒左右就该报错
	if code, body, took := list(); code == 200 || took > 5*time.Second {
		t.Errorf("节点断网后打开文件管理：等了 %v，回的是 %d %s", took.Round(time.Millisecond), code, body)
	}
	sftpMu.Lock()
	for _, x := range sftpPool {
		if x == c {
			t.Error("断了的连接还留着")
		}
	}
	sftpMu.Unlock()

	// 操作到一半断网：隔一会儿问一句的那边发现没回话，把连接断开，操作马上报错
	c, offline = sftpNode(t)
	go c.watch(sftpPing, sftpPingWait, sftpAsk, time.Minute)
	if _, err := c.sftp.ReadDir(dir); err != nil {
		t.Fatal(err)
	}
	offline()
	done := make(chan error, 1)
	go func() {
		_, err := c.sftp.ReadDir(dir)
		done <- err
	}()
	select {
	case err := <-done:
		if code, _, msg := sftpErr(err); err == nil || code != 424 || !strings.Contains(msg, "连接断了") || c.hung.Load() {
			t.Errorf("操作到一半断网，回的是 %d %q（%v），当成卡住了 %v", code, msg, err, c.hung.Load())
		}
	case <-time.After(10 * time.Second):
		t.Fatal("操作到一半断网：一直卡着")
	}

	// 节点好好的：问了很多句也不会把连接断开
	c, _ = sftpNode(t)
	go c.watch(20*time.Millisecond, 2*time.Second, 200*time.Millisecond, 400*time.Millisecond)
	time.Sleep(300 * time.Millisecond)
	if _, err := c.sftp.ReadDir(dir); err != nil {
		t.Errorf("节点在线，连接却被断开了：%v", err)
	}
	c.close()
}

// 节点在线，只是那一步操作在节点上卡死了（目录在挂死的网络盘上）：比断网多等一会儿再停；
// 停下时说的是「节点在线、这一步没回应」，不能说成断网。
func TestHungSFTPSaysSo(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("用的是本机的目录，Windows 的路径写法不一样")
	}
	e := newSecEnv(t, "public")
	dir := t.TempDir()
	c, _ := sftpNode(t)
	e.useSFTP(c)
	const wait, hang = 400 * time.Millisecond, 1500 * time.Millisecond // 断网：这么久没动静就断；节点在线：等到 hang
	go c.watch(50*time.Millisecond, wait, 100*time.Millisecond, hang)
	if code, body := e.sftp("GET", "list?path="+dir, nil); code != 200 {
		t.Fatalf("节点在线时打不开：%d %s", code, body)
	}
	time.Sleep(2 * wait) // 好好的时候，过了「断网」的时限也不会被断开
	if code, body := e.sftp("GET", "list?path="+dir, nil); code != 200 || c.hung.Load() {
		t.Fatalf("节点好好的，连接却被断开了：%d %s", code, body)
	}
	t0 := time.Now()
	code, body := e.sftp("GET", "list?path="+dir+"/nlx-hang", nil)
	took := time.Since(t0).Round(time.Millisecond)
	if code != 424 || !strings.Contains(body, "节点在线") || strings.Contains(body, "断网") {
		t.Errorf("节点上那一步卡死了，回的是 %d %s", code, body)
	}
	if took < hang-300*time.Millisecond || took > 10*time.Second {
		t.Errorf("节点在线、那一步卡住：等了 %v 就停了（断网是 %v，节点在线应该等到 %v 左右）", took, wait, hang)
	}
	if !c.hung.Load() {
		t.Error("没有记下是卡住了才断开的")
	}
	sftpMu.Lock()
	for _, x := range sftpPool {
		if x == c {
			t.Error("卡死的连接还留着，后面的操作会全排在它后面")
		}
	}
	sftpMu.Unlock()
}

// 名字前后带空格、换行的是另一个文件：删的、改名的都得是点中的那个。
func TestSFTPExactName(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Windows 的文件名末尾不能有空格")
	}
	e := newSecEnv(t, "public")
	c, _ := sftpNode(t)
	e.useSFTP(c)
	dir := t.TempDir()
	for _, n := range []string{"a", " a", "a ", "a\n"} {
		mustDo(t, os.WriteFile(filepath.Join(dir, n), []byte("x"), 0o600))
	}
	if c, b := e.sftp("DELETE", "delete", map[string]any{"path": dir + "/a\n"}); c != 200 {
		t.Fatalf("删除：%d %s", c, b)
	}
	if c, b := e.sftp("POST", "rename", map[string]any{"oldPath": dir + "/a ", "newPath": dir + "/b "}); c != 200 {
		t.Fatalf("改名：%d %s", c, b)
	}
	ents, err := os.ReadDir(dir)
	mustDo(t, err)
	var got []string
	for _, x := range ents {
		got = append(got, x.Name())
	}
	slices.Sort(got)
	if want := []string{" a", "a", "b "}; !slices.Equal(got, want) {
		t.Errorf("剩下的文件 %q，应该是 %q", got, want)
	}
	if got := cleanRemote(""); got != "/" {
		t.Errorf("空路径应该是根目录：%q", got)
	}
	if got := cleanRemote("../../etc/./x"); got != "/etc/x" {
		t.Errorf("不能跳出根目录：%q", got)
	}
}

// 恢复几次旧版本的备份，每次启动都会再存一份升级前的：恢复前存的那份最新的数据不能被挤掉。
func TestTrimProtection(t *testing.T) {
	dir := t.TempDir()
	at := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	put := func(kinds ...string) {
		for _, k := range kinds {
			at = at.Add(time.Hour)
			p := filepath.Join(dir, "pre-"+k+"-"+stamp(at)+".db.gz")
			mustDo(t, os.WriteFile(p, nil, 0o600))
			mustDo(t, os.Chtimes(p, at, at))
		}
		trimProtection(dir)
	}
	left := func() (out string) {
		for _, f := range listFiles(dir, protectNameRe) {
			out += strings.Split(f.Name, "-")[1] + " "
		}
		return strings.TrimSpace(out)
	}
	put("restore", "upgrade", "upgrade", "upgrade", "upgrade")
	if got := left(); got != "upgrade upgrade upgrade restore" {
		t.Errorf("连着恢复几次旧备份后（新的在前）：%s", got)
	}
	put("restore", "switch-database", "restore")
	if got := left(); got != "restore switch restore upgrade upgrade upgrade" {
		t.Errorf("操作前的也只留 3 份：%s", got)
	}
}

// 节点页上的工具（终端、文件管理、标签、账单、升级、卸载）：数据库没读到要说没读到，不能说成节点不存在；
// 定时脚本的记录里也不能写「节点已删除」。真的没有的，照旧说没有。
func TestNodeToolsDBDown(t *testing.T) {
	e := newSecEnv(t, "public")
	const old, api, v1 = "/admin/servers/" + secPub, "/api/admin/servers/" + secPub, "/api/admin/v1/"
	ask := func(u string) (int, string) {
		method, url, _ := strings.Cut(u, " ")
		w := e.do(method, url, "", e.asAdmin)
		return w.Code, w.Body.String()
	}
	for table, urls := range map[string][]string{
		"servers": {
			"GET " + old + "/agent-exec", "POST " + old + "/agent-exec/disable", "POST " + old + "/rotate-api-key",
			"POST " + old + "/probe-install-ssh", "POST " + old + "/remove", "POST " + old + "/probe-upgrade",
			"POST " + api + "/report-server-rollout/preflight", "POST " + api + "/report-server-rollout/cancel", "POST " + api + "/mode-switch/preflight",
			"GET " + api + "/billing-summary", "GET " + api + "/billing-adjustments", "POST " + api + "/billing-adjustments", "POST " + api + "/renew",
			"GET /api/servers/" + secPub + "/tags", "GET " + v1 + "ai/webssh/servers/" + secPub + "/ssh-hints", "GET " + v1 + "sftp/servers/" + secPub + "/list",
		},
		"share_tokens": {"POST " + v1 + "stats-share-tokens/" + e.ids["share"] + "/actions/revoke"},
		"ssh_scripts":  {"POST /admin/ssh_scripts/get"},
	} {
		withoutTable(t, e.s, table, func() {
			for _, u := range urls {
				if code, body := ask(u); code != 503 || !strings.Contains(body, dbDownText) {
					t.Errorf("%s 没读到时 %s：%d %s", table, u, code, body)
				}
			}
		})
	}
	script := func(sid string) string {
		_, err := e.s.runAgentScript(map[string]any{"sid": sid, "script": "id"})
		if err == nil {
			return "执行了"
		}
		return err.Error()
	}
	withoutTable(t, e.s, "servers", func() {
		if got := script(secPub); got != dbDownText {
			t.Errorf("没读到节点时的定时脚本：%s", got)
		}
	})
	if got := script("gone"); got != "节点已删除" {
		t.Errorf("节点真的删了，定时脚本：%s", got)
	}
	for _, u := range []string{"GET /admin/servers/gone/agent-exec", "GET /api/admin/servers/gone/billing-summary",
		"POST " + v1 + "stats-share-tokens/gone/actions/revoke", "POST /admin/ssh_scripts/get"} {
		if code, body := ask(u); code != 404 {
			t.Errorf("真的没有的，%s：%d %s", u, code, body)
		}
	}
}
