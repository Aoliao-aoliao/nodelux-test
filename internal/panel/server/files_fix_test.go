package server

// 文件管理和保护副本：断网的节点不能拖住别的节点，点中哪个文件就动哪个，恢复前存的副本不会被挤掉。
// 还有节点页上的各种工具：没读到节点时不说成节点不存在。

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"encoding/binary"
	"encoding/json"
	"io"
	"net"
	"net/http/httptest"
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
	seen, turn := new(atomic.Int64), new(sftpTurn)
	cc, chans, reqs, err := ssh.NewClientConn(seenConn{raw, seen}, addr, &ssh.ClientConfig{HostKeyCallback: ssh.InsecureIgnoreHostKey(), Timeout: 5 * time.Second})
	mustDo(t, err)
	cli := ssh.NewClient(cc, chans, reqs)
	sc, err := newSFTP(cli, turn)
	mustDo(t, err)
	return &sftpConn{ssh: cli, sftp: sc, seen: seen, turn: turn, used: time.Now()}, offline
}

// asking 文件管理这一路还有几个请求没等到回话。
func asking(c *sftpConn) int {
	c.turn.mu.Lock()
	defer c.turn.mu.Unlock()
	return c.turn.n
}

// hangChan 模拟节点上管文件的那个程序卡死：收到带 nlx-hang 的请求（打开这个名字的目录）以后什么都不再处理、不再回话。
// SSH 连接本身还是通的，直接问 sshd 照样有回话。
// 带 nlx-slow 的请求是慢、不是卡死：等 slowStep 这么久才处理，这期间后来的请求都排在它后面（节点上管文件的程序一次只做一件事）。
type hangChan struct {
	ssh.Channel
	done chan struct{}
}

// slowStep 节点上慢的那一步要多久。用到它的测试把「断网」的时限设得比它短、「卡死」的时限设得比它长。
const slowStep = 1200 * time.Millisecond

func (c hangChan) Read(b []byte) (int, error) {
	n, err := c.Channel.Read(b)
	if bytes.Contains(b[:n], []byte("nlx-hang")) {
		<-c.done
		return 0, io.EOF
	}
	if bytes.Contains(b[:n], []byte("nlx-slow")) {
		time.Sleep(slowStep)
	}
	return n, err
}

// pooled 这条连接还在不在池子里。
func pooled(c *sftpConn) bool {
	sftpMu.Lock()
	defer sftpMu.Unlock()
	for _, x := range sftpPool {
		if x == c {
			return true
		}
	}
	return false
}

// stuckSSH 起一个能登录的 SSH 服务端当节点，返回它的地址。open 是 false：开文件管理的请求收到了也不理
// （等于登录用户的主目录在挂死的网络盘上，那一步在节点上卡住了）；是 true：接了，但说没有这项服务（sshd 没启用 sftp）。
func stuckSSH(t *testing.T, open bool) (host string, port int) {
	t.Helper()
	_, key, err := ed25519.GenerateKey(nil)
	mustDo(t, err)
	signer, err := ssh.NewSignerFromKey(key)
	mustDo(t, err)
	conf := &ssh.ServerConfig{NoClientAuth: true}
	conf.AddHostKey(signer)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	mustDo(t, err)
	t.Cleanup(func() { ln.Close() })
	serve := func(raw net.Conn) {
		_, chans, reqs, err := ssh.NewServerConn(raw, conf)
		if err != nil {
			return
		}
		go ssh.DiscardRequests(reqs)
		for nc := range chans {
			if !open {
				continue
			}
			_, rq, err := nc.Accept()
			if err != nil {
				return
			}
			go func() {
				for r := range rq {
					_ = r.Reply(false, nil)
				}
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
	h, p, err := net.SplitHostPort(ln.Addr().String())
	mustDo(t, err)
	port, err = strconv.Atoi(p)
	mustDo(t, err)
	return h, port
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
	e, seen, turn := newSecEnv(t, "public"), new(atomic.Int64), new(sftpTurn)
	cli, err := e.s.dialSSH(context.WithValue(context.Background(), seenKey{}, seen), "test:slow", sshAuth{Host: host, Port: pn, Username: "root", Password: "x"})
	mustDo(t, err)
	sc, err := newSFTP(cli, turn)
	mustDo(t, err)
	c := &sftpConn{ssh: cli, sftp: sc, seen: seen, turn: turn, used: time.Now()}
	defer c.close()
	before := seen.Load()
	if before == 0 {
		t.Fatal("连上了，却没记下收到过数据")
	}
	time.Sleep(5 * time.Millisecond)
	if _, err := sc.Getwd(); err != nil || seen.Load() <= before || asking(c) != 0 {
		t.Fatalf("节点回了话，收到数据的时刻却没更新，或者还记着有 %d 个请求在等：%v", asking(c), err)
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
	// 几十个请求叠着发、回话切成一小段一小段地来，数到最后不多不少（watch 隔一会儿问一句，正问着的时候是 1，所以要等一下）
	for t0 := time.Now(); asking(c) != 0; time.Sleep(time.Millisecond) {
		if time.Since(t0) > 5*time.Second {
			t.Fatalf("都回完了，还记着有 %d 个请求在等", asking(c))
		}
	}
}

// 数请求和回话：一次读写可能只过去半个包，也可能不止一个，怎么切数出来都一样；
// 前一个的回话到了，排在最前面的换成后一个，等了多久从这一刻算。
func TestSFTPTurn(t *testing.T) {
	pack := func(sizes ...int) (b []byte) {
		for _, n := range sizes {
			b = append(binary.BigEndian.AppendUint32(b, uint32(n)), make([]byte, n)...)
		}
		return
	}
	all := pack(5, 1, 300, 70000)
	for _, step := range []int{1, 3, 4, 7, 1000, len(all)} {
		q := new(sftpTurn)
		for b := range slices.Chunk(all, step) {
			q.sent(b)
		}
		if q.n != 4 {
			t.Errorf("每次 %d 个字节：发了 4 个，数出来 %d 个", step, q.n)
		}
		for b := range slices.Chunk(all, step) {
			q.got(b)
		}
		if q.n != 0 || q.waited() != 0 {
			t.Errorf("每次 %d 个字节：都回了，还记着 %d 个在等，等了 %v", step, q.n, q.waited())
		}
	}

	const gap = 50 * time.Millisecond
	q := new(sftpTurn)
	q.sent(pack(10, 20))
	time.Sleep(gap)
	if d := q.waited(); d < gap {
		t.Errorf("等了 %v，记成 %v", gap, d)
	}
	t0 := time.Now()
	q.got(pack(10))
	time.Sleep(time.Millisecond)
	if d := q.waited(); q.n != 1 || d == 0 || d > time.Since(t0) {
		t.Errorf("前一个回了、后一个还在等：记着 %d 个，等了 %v", q.n, d)
	}
	q.got(pack(20)[:9]) // 回话才来了一半
	if q.n != 1 {
		t.Errorf("回话还没来全，就记成 %d 个在等", q.n)
	}
	q.got(pack(20)[9:])
	if q.n != 0 || q.waited() != 0 {
		t.Errorf("都回了，还记着 %d 个在等", q.n)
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

	// 操作到一半断网：隔一会儿问一句的那边发现没回话，把连接断开，操作马上报错；
	// 池子里的那条它自己拿掉，不等哪个操作来报（下载到一半的不会报），下一次操作才不会拿到这条断了的
	c, offline = sftpNode(t)
	poolSFTP("y|b", c)
	t.Cleanup(func() { dropSFTP("y|b") })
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
	if pooled(c) {
		t.Error("断了的连接还留在池子里，下一次操作会拿到它")
	}

	// 节点好好的，只是有一步慢，比「断网」的时限还久：问的话排在它后面一直没有回话，直接问 sshd 有回话，就不能断开。
	// 节点回得快的话，问的每一句都在看时限之前就回了，什么都测不到，所以要让它慢。
	const gone = 800 * time.Millisecond
	mustDo(t, os.Mkdir(filepath.Join(dir, "nlx-slow"), 0o700))
	c, _ = sftpNode(t)
	go c.watch(20*time.Millisecond, gone, 500*time.Millisecond, 30*time.Second) // sshd 那句回话给足半秒，慢的机器也不会当成断网
	t0 := time.Now()
	_, err := c.sftp.ReadDir(dir + "/nlx-slow")
	if took := time.Since(t0); err != nil {
		t.Fatalf("节点在线、只是有一步慢，等了 %v 连接却被断开了：%v", took.Round(time.Millisecond), err)
	} else if took < slowStep {
		t.Fatalf("那一步 %v 就回了，没有慢过「断网」的时限 %v，等于没测", took.Round(time.Millisecond), gone)
	}
	if _, err := c.sftp.ReadDir(dir); err != nil || c.hung.Load() {
		t.Errorf("慢的那一步做完以后连接被断开了：%v，当成卡住了 %v", err, c.hung.Load())
	}
	c.close()
}

// 节点在线，只是那一步操作在节点上卡死了（目录在挂死的网络盘上）：比断网多等一会儿再停；
// 停下时说的是「节点在线、没有回应」，不能说成断网；排在它后面的操作也是这句话。只是慢、没卡死的，照常做完。
func TestHungSFTPSaysSo(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("用的是本机的目录，Windows 的路径写法不一样")
	}
	e := newSecEnv(t, "public")
	dir := t.TempDir()
	mustDo(t, os.Mkdir(filepath.Join(dir, "nlx-slow"), 0o700))
	// 断网：wait 这么久没动静就断；节点在线：从卡住的那一步发出去算起，等到 hang。sshd 那句回话给足半秒（ask），慢的机器也不会当成断网
	const wait, ask, hang = 800 * time.Millisecond, 500 * time.Millisecond, 1700 * time.Millisecond
	list := func(p string) (int, string, time.Duration) {
		t0 := time.Now()
		code, body := e.sftp("GET", "list?path="+p, nil)
		return code, body, time.Since(t0)
	}

	// 有一步慢，比「断网」的时限久、没到「卡死」的时限：照常做完，连接留着接着用。
	// 节点回得快的话，问的每一句都在看时限之前就回了，过多久都不会断，测不出什么，所以要让它慢。
	c, _ := sftpNode(t)
	e.useSFTP(c)
	go c.watch(50*time.Millisecond, wait, ask, 30*time.Second)
	if code, body, _ := list(dir); code != 200 {
		t.Fatalf("节点在线时打不开：%d %s", code, body)
	}
	code, body, took := list(dir + "/nlx-slow")
	if code != 200 || c.hung.Load() || !pooled(c) {
		t.Fatalf("节点在线、只是有一步慢，连接却被断开了：%d %s", code, body)
	}
	if took < slowStep {
		t.Fatalf("那一步 %v 就回了，没有慢过「断网」的时限 %v，等于没测", took.Round(time.Millisecond), wait)
	}
	if code, body, _ := list(dir); code != 200 {
		t.Fatalf("慢的那一步做完以后打不开了：%d %s", code, body)
	}
	c.drop()

	// 有一步卡死了，后面又来一个操作：它不另外连，排在卡住的那一步后面，两个一起停
	c, _ = sftpNode(t)
	e.useSFTP(c)
	go c.watch(50*time.Millisecond, wait, ask, hang)
	if code, body, _ := list(dir); code != 200 {
		t.Fatalf("节点在线时打不开：%d %s", code, body)
	}
	type reply struct {
		code int
		body string
		took time.Duration
	}
	first := make(chan reply, 1)
	go func() {
		code, body, took := list(dir + "/nlx-hang")
		first <- reply{code, body, took}
	}()
	for t0 := time.Now(); ; time.Sleep(10 * time.Millisecond) { // 等第一个操作占上这条连接
		sftpMu.Lock()
		busy := c.busy
		sftpMu.Unlock()
		if busy > 0 {
			break
		}
		if time.Since(t0) > 5*time.Second {
			t.Fatal("卡住的那个操作一直没开始")
		}
	}
	time.Sleep(200 * time.Millisecond) // 它的请求发到节点上了，再来第二个
	code, body, _ = list(dir)
	stuck := <-first
	for name, r := range map[string]reply{"卡住的那一步": stuck, "排在它后面的操作": {code, body, 0}} {
		if r.code != 424 || !strings.Contains(r.body, "节点在线") || strings.Contains(r.body, "断网") {
			t.Errorf("%s：节点上有一步卡死了，回的是 %d %s", name, r.code, r.body)
		}
	}
	// 等到了 hang 才停，不是按「断网」的时限 wait 停的（两个差着 0.9 秒，下限留 0.1 秒的余量）；上限放得很宽，慢的机器也不会误报
	if stuck.took < hang-100*time.Millisecond || stuck.took > 10*time.Second {
		t.Errorf("节点在线、那一步卡住：等了 %v 就停了（断网是 %v，节点在线应该等到 %v 左右）", stuck.took.Round(time.Millisecond), wait, hang)
	}
	if !c.hung.Load() {
		t.Error("没有记下是卡住了才断开的")
	}
	if pooled(c) {
		t.Error("卡死的连接还留在池子里，后面的操作会全排在它后面")
	}
}

// 卡住的那一步从轮到它那一刻算起，不从问话算起：问话隔一阵才有一次，从问话算会多等出一整个间隔。
// 前面还叠着别的操作、那个的回话刚到的也一样：不能因为来过数据，就当成没有请求在等。
func TestHungCountsFromStep(t *testing.T) {
	const early, hang = 2 * time.Second, 2300 * time.Millisecond
	for name, stacked := range map[string]bool{"只有这一个操作": false, "前面还有一个操作": true} {
		c, _ := sftpNode(t)
		defer c.close()
		sent := func(n int) { // 等到有 n 个请求发出去了、还没等到回话
			t.Helper()
			for t0 := time.Now(); asking(c) < n; time.Sleep(time.Millisecond) {
				if time.Since(t0) > 5*time.Second {
					t.Fatalf("%s：第 %d 个请求一直没发出去", name, n)
				}
			}
		}
		front := make(chan struct{})
		if stacked { // 一个请求就做完的一步，慢一点才回；这期间卡住的那一步已经排在它后面了
			go func() {
				_, _ = c.sftp.Stat("/nlx-slow")
				close(front)
			}()
			sent(1)
		} else {
			close(front)
		}
		t0, done := time.Now(), make(chan error, 1)
		go func() {
			_, err := c.sftp.ReadDir("/nlx-hang")
			done <- err
		}()
		if stacked {
			sent(2)
		} else {
			sent(1)
		}
		<-front
		if stacked { // 前一个的回话到了，轮到卡住的那一步
			t0 = time.Now()
		}
		time.Sleep(early) // 那一步已经卡了这么久，才轮到问话
		t1 := time.Now()
		res := c.check(2*time.Second, time.Second, hang)
		whole, after := time.Since(t0), time.Since(t1)
		if res != sftpHung {
			t.Fatalf("%s：节点在线、那一步卡死了，问出来的却是 %d", name, res)
		}
		if whole < hang-100*time.Millisecond { // 轮到它的那一刻，这边要晚一点点才知道
			t.Errorf("%s：那一步才卡了 %v 就当成卡死了，应该等够 %v", name, whole.Round(time.Millisecond), hang)
		}
		// 从那一步算：问了以后再等 hang-early（0.3 秒）出头就够了。从问话算：问了以后要再等满 hang。中间留了一秒多给慢的机器
		if after > hang-700*time.Millisecond {
			t.Errorf("%s：问了以后又等了 %v 才当成卡死：是从问话算起的，不是从卡住的那一步", name, after.Round(time.Millisecond))
		}
		c.close()
		select {
		case <-done:
		case <-time.After(10 * time.Second):
			t.Fatalf("%s：连接断开以后，卡在上面的操作还卡着", name)
		}
	}
}

// 认连接本身，不认名字：操作很晚才来断、才来减数的时候，那个名字下面已经是后来新连的一条，不能动它。
func TestSFTPByConn(t *testing.T) {
	old, _ := sftpNode(t)
	cur, _ := sftpNode(t)
	poolSFTP("x|a", cur)
	t.Cleanup(func() { dropSFTP("x|a") })
	busy := func(c *sftpConn) int {
		sftpMu.Lock()
		defer sftpMu.Unlock()
		return c.busy
	}
	cur.hold(1) // 新的那条上正传着文件
	old.hold(1)
	old.hold(-1)
	old.drop()
	if n := busy(cur); n != 1 || !pooled(cur) {
		t.Fatalf("旧连接上的操作做完、断开，动了后来新连的那条：正在进行的操作 %d 个，还在池子里 %v", n, pooled(cur))
	}
	if _, err := cur.sftp.Getwd(); err != nil {
		t.Errorf("后来新连的那条被断开了：%v", err)
	}
	if _, err := old.sftp.Getwd(); err == nil {
		t.Error("旧连接没有断开")
	}
	cur.hold(-1)
	cur.drop()
	cur.drop() // 再断一次也没事：watch 和卡在上面的操作都会来断
	if pooled(cur) || busy(cur) != 0 {
		t.Error("断开以后还留在池子里")
	}
}

// SSH 连上了，文件管理却打不开（登录用户的主目录在挂死的网络盘上、登录时运行的脚本卡住）：不能一直等，到时限就照实说；
// 节点真的没有这项服务的，还是原来那句话。登录会话没了的，不拿空名字去池子里找（不然所有节点共用一条连接）。
func TestSFTPOpenStuck(t *testing.T) {
	defer func(d time.Duration) { sftpOpen = d }(sftpOpen)
	sftpOpen = 700 * time.Millisecond
	e := newSecEnv(t, "public")
	key := secHashed(e.s.store, e.admin) + "|" + secPub
	use := func(host string, port int) { // 让管理员在公开节点上的文件管理去连这个地址
		sessCredMu.Lock()
		sessCreds[key] = &sessionCred{auth: sshAuth{Host: host, Port: port, Username: "root", Password: "x"}, exp: time.Now().Add(time.Minute)}
		sessCredMu.Unlock()
	}
	t.Cleanup(func() {
		sessCredMu.Lock()
		delete(sessCreds, key)
		sessCredMu.Unlock()
		dropSFTP(key)
	})
	inPool := func(k string) bool {
		sftpMu.Lock()
		defer sftpMu.Unlock()
		return sftpPool[k] != nil
	}

	use(stuckSSH(t, false))
	t0 := time.Now()
	code, body := e.sftp("GET", "list?path=/", nil)
	took := time.Since(t0)
	if code != 424 || !strings.Contains(body, "文件管理没能打开") {
		t.Errorf("文件管理一直打不开，回的是 %d %s", code, body)
	}
	// 等够了时限才报（不是别的原因马上失败）；上限比这个请求自己的 8 秒短，说明是时限到了、不是请求被取消
	if took < sftpOpen || took > 5*time.Second {
		t.Errorf("文件管理一直打不开：等了 %v 才报，时限是 %v", took.Round(time.Millisecond), sftpOpen)
	}
	if inPool(key) {
		t.Error("没打开的连接进了池子")
	}

	use(stuckSSH(t, true))
	if code, body := e.sftp("GET", "list?path=/", nil); code == 200 || !strings.Contains(body, "不支持 SFTP") || inPool(key) {
		t.Errorf("节点没有文件管理这项服务，回的是 %d %s", code, body)
	}

	// 登录会话没了（过期了、在别处退出了）
	c, err := e.s.sftpClient(httptest.NewRequest("GET", "/", nil), secPub)
	if err == nil {
		c.drop()
		t.Fatal("没有登录会话也拿到了连接")
	}
	if code, ec, msg := sftpErr(err); code != 401 || ec != "UNAUTHORIZED" || msg != "登录已过期" {
		t.Errorf("没有登录会话，回的是 %d %s %s", code, ec, msg)
	}
	if inPool("") {
		t.Error("没有登录会话的连接进了池子，所有节点会共用它")
	}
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
