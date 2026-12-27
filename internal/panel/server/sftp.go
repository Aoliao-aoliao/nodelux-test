package server

import (
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/pkg/sftp"
	"golang.org/x/crypto/ssh"
)

// SFTP 文件管理。同一登录会话对同一节点复用连接，空闲 5 分钟断开。

const sftpMaxFile = 50 << 20

type sftpConn struct {
	ssh  *ssh.Client
	sftp *sftp.Client
	seen *atomic.Int64 // 最近一次从节点收到数据的时刻（整条连接），见 seenKey
	turn *sftpTurn     // 文件管理这一路上，排在最前面的请求等了多久；sshd 自己回的那句「在」不算，见 newSFTP
	hung atomic.Bool   // 节点在线、文件管理这一路一直没动静，被 watch 断开的：报错时不能说成断网
	once sync.Once     // close 只断一次：watch 和卡在这条连接上的操作都会来断
	used time.Time
	busy int // 正在进行的操作，大文件传输超过 5 分钟也不能断
}

// sftpFrames 在字节流里数 SFTP 的包：每个包开头 4 个字节写着后面还有多长。一次读写可能只过去半个包，也可能不止一个。
type sftpFrames struct {
	head [4]byte
	n    int    // 开头那 4 个字节过去几个了
	left uint32 // 这个包后面还差多少字节
}

// add 又过去了一段，回这一段里凑完整了几个包。
func (f *sftpFrames) add(b []byte) (full int) {
	for len(b) > 0 {
		if f.left > 0 {
			k := min(int64(len(b)), int64(f.left))
			f.left, b = f.left-uint32(k), b[k:]
		} else {
			k := copy(f.head[f.n:], b)
			f.n, b = f.n+k, b[k:]
			if f.n < len(f.head) {
				return
			}
			f.n, f.left = 0, binary.BigEndian.Uint32(f.head[:])
		}
		if f.left == 0 {
			full++
		}
	}
	return
}

// sftpTurn 数着文件管理这一路有几个请求还没等到回话，记下排在最前面的那个等了多久。
// 节点上管文件的程序按先后一个个做，每个请求回一个包：来了数据，就是前面的有了动静，排在最前面的从这一刻重新算起。
// 要数着才分得清「没有请求在等」和「后面的请求卡住了」：几个操作叠在一起时，常常是前一个的回话刚到、后一个就卡住了。
type sftpTurn struct {
	mu      sync.Mutex
	out, in sftpFrames
	n       int   // 还没等到回话的请求
	from    int64 // 排在最前面的那个从什么时候开始等
}

// sent 要发出去一段。先记再发：回话可能比「发完了」还早到。
// 记的是「发出去」不是「这次操作开始」：上传要先把文件从浏览器收完才发第一个请求，收文件的那段时间不能算成节点没回应。
func (q *sftpTurn) sent(b []byte) {
	q.mu.Lock()
	defer q.mu.Unlock()
	if k := q.out.add(b); k > 0 {
		if q.n == 0 {
			q.from = sinceEpoch()
		}
		q.n += k
	}
}

func (q *sftpTurn) got(b []byte) {
	q.mu.Lock()
	defer q.mu.Unlock()
	q.n, q.from = max(q.n-q.in.add(b), 0), sinceEpoch()
}

// waited 排在最前面的请求等了多久；没有在等的是 0。
func (q *sftpTurn) waited() time.Duration {
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.n == 0 {
		return 0
	}
	return time.Duration(sinceEpoch() - q.from)
}

type gotReader struct {
	io.Reader
	turn *sftpTurn
}

func (r gotReader) Read(b []byte) (int, error) {
	n, err := r.Reader.Read(b)
	if n > 0 {
		r.turn.got(b[:n])
	}
	return n, err
}

type putWriter struct {
	io.WriteCloser
	turn *sftpTurn
}

func (w putWriter) Write(b []byte) (int, error) {
	w.turn.sent(b)
	return w.WriteCloser.Write(b)
}

// newSFTP 在一条 SSH 连接上开文件管理。和 sftp.NewClient 做的事一样，只多记一个 turn：
// 整条连接有没有数据（seen）分不出是文件数据还是 sshd 回的话，要分清「节点断网」和「节点在线、那一步操作卡住」得单看这一路。
func newSFTP(cli *ssh.Client, turn *sftpTurn) (*sftp.Client, error) {
	s, err := cli.NewSession()
	if err != nil {
		return nil, err
	}
	c, err := func() (*sftp.Client, error) {
		pw, err := s.StdinPipe()
		if err != nil {
			return nil, err
		}
		pr, err := s.StdoutPipe()
		if err != nil {
			return nil, err
		}
		pe, err := s.StderrPipe()
		if err != nil {
			return nil, err
		}
		if err := s.RequestSubsystem("sftp"); err != nil {
			return nil, err
		}
		go func() { _, _ = io.Copy(io.Discard, pe) }() // 不读走的话，节点往这里写多了会把整条连接堵住
		return sftp.NewClientPipe(gotReader{pr, turn}, putWriter{pw, turn})
	}()
	if err != nil {
		s.Close()
	}
	return c, err
}

// sftpOpen SSH 连上以后，打开文件管理最多等这么久。节点在线、文件管理却起不来的（登录用户的主目录在挂死的网络盘上、
// 登录时运行的脚本卡住），不限时就会一直等下去，每点一次还多占一条连接。
var sftpOpen = 20 * time.Second

// openSFTP 在连好的 SSH 上打开文件管理，最多等 sftpOpen；浏览器那头不等了（ctx 取消）也停。
// 到时限就把 SSH 断开：newSFTP 不管卡在哪一步都会马上出错返回，不会留下一个一直等着的协程（done 留了位置，没人收它也能交了结果结束）。
// 没打开时 SSH 已经在这里断开，调用的人不用再断。
func openSFTP(ctx context.Context, cli *ssh.Client, turn *sftpTurn) (*sftp.Client, error) {
	type opened struct {
		c   *sftp.Client
		err error
	}
	if ctx.Err() != nil { // 连的时候浏览器那头就不等了：不用开了
		cli.Close()
		return nil, errNodeOpen
	}
	done := make(chan opened, 1)
	go func() {
		c, err := newSFTP(cli, turn)
		done <- opened{c, err}
	}()
	t := time.NewTimer(sftpOpen)
	defer t.Stop()
	select {
	case o := <-done:
		if o.err != nil {
			cli.Close()
			return nil, errors.New("节点不支持 SFTP（sshd 未启用 sftp 子系统）")
		}
		return o.c, nil
	case <-t.C:
	case <-ctx.Done():
	}
	cli.Close()
	return nil, errNodeOpen
}

// close 先断 SSH 再关文件管理：反过来的话要等对方回话，节点断了网就得等到系统放弃（十几分钟）。
// 只断一次：同一条连接，watch、卡在上面的操作、退出登录都可能来断。
func (c *sftpConn) close() {
	c.once.Do(func() {
		c.ssh.Close()
		c.sftp.Close()
	})
}

// drop 断开这条连接，池子里放着的要是还是它就拿掉。认的是连接本身，不是名字：操作很晚才来断的时候，
// 那个名字下面可能已经是后来新连的一条，按名字断会把新的那条（和上面正在传的文件）断掉。
func (c *sftpConn) drop() {
	sftpMu.Lock()
	for k, x := range sftpPool {
		if x == c {
			delete(sftpPool, k)
		}
	}
	sftpMu.Unlock()
	c.close()
}

// hold 这条连接上多了（n 是 1）或少了（n 是 -1）一个正在进行的操作。记在连接自己身上，不按名字去池子里找：
// 操作做到一半连接被换掉的话，按名字会减到后来新连的那条头上，那条正传着文件也会被当成空着的。
func (c *sftpConn) hold(n int) {
	sftpMu.Lock()
	c.busy, c.used = max(c.busy+n, 0), time.Now()
	sftpMu.Unlock()
}

// 节点多久一点动静都没有算断网了。打开文件管理时先问一句，这么久里节点什么都没传过来就重新连，重新连也只等几秒；
// 之后隔一会儿问一句。
var sftpAsk, sftpRedial, sftpPing, sftpPingWait = 5 * time.Second, 6 * time.Second, 15 * time.Second, 30 * time.Second

// alive 问节点一句话。问了以后 wait 这么久里节点什么都没传过来，算断网。
// 看的是「有没有数据过来」，不是「这句话回了没有」：网慢、正在下载大文件时，回话排在已经要的那些数据后面（最多 2MB），
// 可能要等几十秒，这期间数据一直在来，不能当成断网把传到一半的文件掐掉。
func (c *sftpConn) alive(wait time.Duration) bool {
	asked := sinceEpoch()
	done := make(chan error, 1)
	go func() {
		_, err := c.sftp.Getwd()
		done <- err
	}()
	tick := time.NewTicker(min(max(wait/5, 10*time.Millisecond), time.Second))
	defer tick.Stop()
	for {
		select {
		case err := <-done:
			return err == nil
		case <-tick.C:
			last := asked
			if c.seen != nil {
				last = max(last, c.seen.Load())
			}
			if time.Duration(sinceEpoch()-last) > wait {
				return false
			}
		}
	}
}

// sftpHang 节点在线（直接问 sshd 有回话），文件管理这一路却这么久没动静：节点上那一步操作卡死了，常见的是目录在挂死的网络盘上。
// 比断网多等一会儿（硬盘刚唤醒、网络盘慢的，几十秒能回来）；又不能太久：前面有反向代理的，一个请求一般只等 60 秒。
// 从卡住的那一步轮到它算起（见 sftpTurn），不管前后还叠着几个操作，都是 40 秒出头就停，不会再多等出一次问话的间隔、拖到快 60 秒。
var sftpHang = 40 * time.Second

const (
	sftpFine = iota // 节点回话了
	sftpGone        // 整条连接一点动静都没有：节点断网了
	sftpHung        // 连接是通的，文件管理这一路一直没动静：节点上那一步操作卡住了
)

// check 问节点一句话，分清上面三种情况。和 alive 一样看的是「有没有数据过来」；整条连接快到 wait 都没动静时，
// 再直接问 sshd 一句（它自己回，不经过节点上管文件的那个程序），给它 ask 这么久：它也不回，是断网；
// 它回了，说明节点在线、只是那一步操作卡住了，这种多等一会儿，排在最前面的请求等到 hang 这么久才算卡死。
// 问的那句话也排在队里：前面有卡住的，等了多久从卡住的那个算，不从问话算（问话隔 15 秒才有一次，从它算会白白多等最多 15 秒）。
func (c *sftpConn) check(wait, ask, hang time.Duration) int {
	asked := sinceEpoch()
	done := make(chan error, 1)
	go func() {
		_, err := c.sftp.Getwd()
		done <- err
	}()
	tick := time.NewTicker(min(max(wait/5, 10*time.Millisecond), time.Second))
	defer tick.Stop()
	// pong 正在等 sshd 回的那一句，nil 是没在问
	var pong chan bool
	var pinged int64
	for {
		select {
		case err := <-done:
			if err == nil {
				return sftpFine
			}
			return sftpGone // 连接已经断了
		case ok := <-pong:
			pong = nil
			if !ok {
				return sftpGone
			}
			if c.turn.waited() >= hang {
				return sftpHung
			}
		case <-tick.C:
			now, last := sinceEpoch(), asked
			if c.seen != nil {
				last = max(last, c.seen.Load())
			}
			quiet := time.Duration(now - last) // 整条连接多久没动静
			switch {
			case c.turn == nil || c.ssh == nil: // 分不出是哪一路的数据：只看整条连接，和 alive 一样
				if quiet > wait {
					return sftpGone
				}
			case pong != nil:
				if time.Duration(now-pinged) >= ask && quiet >= wait {
					return sftpGone
				}
			case quiet >= wait-ask || c.turn.waited() >= hang:
				pong, pinged = make(chan bool, 1), now
				go func(ch chan bool) {
					_, _, err := c.ssh.SendRequest("keepalive@openssh.com", true, nil)
					ch <- err == nil
				}(pong)
			}
		}
	}
}

// watch 隔一会儿问节点一句。节点一点动静都没有（断网）就把连接断开，卡在这条连接上的操作马上报错，不用等到系统放弃（十几分钟）；
// 节点在线、那一步操作卡死了的，也断开（不断的话后面的操作全排在它后面），只是记下原因，报错时不说成断网。
// 断开时自己把它从池子里拿掉：没有哪个操作来报「连接断了」的时候（下载到一半的不报），下一次操作也不会拿到这条断了的。
// 连接断开后自己结束。
func (c *sftpConn) watch(every, wait, ask, hang time.Duration) {
	for {
		time.Sleep(every)
		switch c.check(wait, ask, hang) {
		case sftpGone:
			c.drop()
			return
		case sftpHung:
			c.hung.Store(true) // 先记下原因再断：卡在上面的操作一断开就会来看
			c.drop()
			return
		}
	}
}

var (
	errWebSSHOff = errors.New("网页终端与文件管理已在系统设置里关闭")
	errNoLogin   = errors.New("登录已过期")
	errNodeFull  = errors.New("节点的硬盘满了，没有传上去，节点上的文件没有变化")
	errNodeWrite = errors.New("写到一半失败了，没有传上去，节点上的文件没有变化。常见的是硬盘满了，或超过了账号能用的空间")
	// errNodeHung 排在卡住那一步后面的操作也会收到这一句，所以不说「这一步」「这个目录」；
	// 卡住的要是改动（上传、删除、改名），面板不等了，节点那边等网络盘恢复以后还可能做完，所以不说「已经停下」。
	errNodeHung = errors.New("节点在线，但节点上处理文件的程序等了很久都没有回应，面板已经不再等。常见的是正在访问的目录在挂死的网络盘（NFS、SMB）上，或者硬盘卡住了。如果这一步是上传、删除、改名这类改动，节点那边过后可能还会做完，恢复以后请刷新看一下")
	errNodeOpen = errors.New("节点连上了，但文件管理没能打开：等了很久节点都没有回应。常见的是登录用户的主目录在挂死的网络盘（NFS、SMB）上，或者登录时运行的脚本卡住了")
)

var (
	sftpMu   sync.Mutex
	sftpPool = map[string]*sftpConn{}
)

func init() {
	go func() {
		for range time.Tick(time.Minute) {
			closeSFTP(func(_ string, c *sftpConn) bool { return c.busy == 0 && time.Since(c.used) > 5*time.Minute })
		}
	}()
}

// closeSFTP 断开符合条件的连接。先从池子里拿出来、放开锁再断：断得慢也不会挡住别的节点的文件管理和退出登录。
func closeSFTP(match func(key string, c *sftpConn) bool) {
	var out []*sftpConn
	sftpMu.Lock()
	for k, c := range sftpPool {
		if match(k, c) {
			out = append(out, c)
			delete(sftpPool, k)
		}
	}
	sftpMu.Unlock()
	for _, c := range out {
		c.close()
	}
}

// dropSFTP 这个名字（会话 + 节点）下面的连接不要了：换了账号、清了临时认证。操作自己发现连接断了的不走这里，走 sftpConn.drop。
func dropSFTP(key string) { closeSFTP(func(k string, _ *sftpConn) bool { return k == key }) }

// dropSFTPNode 节点的连接方式改了：所有会话的文件管理都重新连。
func dropSFTPNode(sid string) {
	closeSFTP(func(k string, _ *sftpConn) bool { return strings.HasSuffix(k, "|"+sid) })
}

func (s *Server) sftpClient(r *http.Request, sid string) (*sftpConn, error) {
	if s.misc().WebSSHOff {
		return nil, errWebSSHOff
	}
	v, err := s.store.Server(sid)
	if err != nil {
		return nil, goneErr(err, "节点不存在")
	}
	key := sessCredKey(r, s, sid)
	if key == "" { // 登录会话没了就没有名字：拿空名字去池子里找，所有节点会共用同一条连接，操作会落到别的节点上
		return nil, errNoLogin
	}
	wait := 20 * time.Second
	sftpMu.Lock()
	if c := sftpPool[key]; c != nil {
		c.used = time.Now()
		busy := c.busy > 0
		sftpMu.Unlock()
		// 正传着文件的不问：回话排在数据后面，要等到前面的数据传完，白白拖住这次操作；断没断由 watch 看着
		if busy || c.alive(sftpAsk) {
			return c, nil
		}
		c.drop()
		wait = sftpRedial // 刚问过没回话，多半是断网了
	} else {
		sftpMu.Unlock()
	}
	au, _, okA := s.resolveAuth(r, v)
	defer au.wipe()
	if !okA {
		return nil, errNoSSHCred
	}
	seen, turn := new(atomic.Int64), new(sftpTurn)
	ctx, cancel := context.WithTimeout(context.WithValue(r.Context(), seenKey{}, seen), wait)
	defer cancel()
	cli, err := s.dialSSH(ctx, v.SID, au)
	if err != nil {
		return nil, err
	}
	sc, err := openSFTP(r.Context(), cli, turn)
	if err != nil {
		return nil, err
	}
	c := &sftpConn{ssh: cli, sftp: sc, seen: seen, turn: turn, used: time.Now()}
	sftpMu.Lock()
	old := sftpPool[key]
	if old == nil {
		sftpPool[key] = c
	}
	sftpMu.Unlock()
	if old != nil { // 同时来了两个请求，都去连了：留先连好的那条
		c.close()
		return old, nil
	}
	go c.watch(sftpPing, sftpPingWait, sftpAsk, sftpHang)
	return c, nil
}

// cleanRemote 不去掉首尾的空格和换行：文件名里可以有，去掉就成了另一个文件。
func cleanRemote(p string) string { return path.Clean("/" + p) }

func fileView(p string, fi fs.FileInfo) map[string]any {
	m := map[string]any{"name": fi.Name(), "path": p, "isDirectory": fi.IsDir(), "size": fi.Size(),
		"mode": fi.Mode().String(), "mtime": fi.ModTime().UnixMilli(), "uid": nil, "gid": nil,
		"isSymlink": fi.Mode()&fs.ModeSymlink != 0}
	if st, ok := fi.Sys().(*sftp.FileStat); ok {
		m["uid"], m["gid"] = st.UID, st.GID
	}
	return m
}

func sftpErr(err error) (int, string, string) {
	switch {
	case errors.Is(err, errNoSSHCred):
		return 400, "SSH_CONFIG_MISSING", "该节点还没有 SSH 认证"
	case errors.Is(err, errWebSSHOff):
		return 403, "WEBSSH_DISABLED", err.Error()
	case errors.Is(err, errNoLogin):
		return 401, "UNAUTHORIZED", err.Error()
	case errors.Is(err, errUnread):
		return 503, "DB_READ_FAILED", dbDownText
	case errors.Is(err, fs.ErrNotExist):
		return 404, "NOT_FOUND", "文件或目录不存在"
	case errors.Is(err, fs.ErrPermission):
		return 403, "PERMISSION_DENIED", "没有权限"
	case errors.Is(err, fs.ErrExist):
		return 409, "ALREADY_EXISTS", "同名文件已存在"
	case errors.Is(err, errNodeFull), errors.Is(err, errNodeWrite):
		return 400, "SFTP_FAILED", err.Error()
	case errors.Is(err, errNodeHung), errors.Is(err, errNodeOpen):
		return 424, "SFTP_FAILED", err.Error()
	case errors.Is(err, sftp.ErrSSHFxConnectionLost), errors.Is(err, io.EOF):
		return 424, "SFTP_FAILED", "和节点的连接断了，节点可能断网了，稍后再试"
	}
	var se *sftp.StatusError
	if errors.As(err, &se) {
		switch se.FxCode() {
		case sftp.ErrSSHFxNoSuchFile:
			return 404, "NOT_FOUND", "文件或目录不存在"
		case sftp.ErrSSHFxPermissionDenied:
			return 403, "PERMISSION_DENIED", "没有权限"
		case sftp.ErrSSHFxFailure:
			return 400, "SFTP_FAILED", "操作失败，节点没有说明原因。常见的是同名的已经存在、目录里还有东西、硬盘满了或只能读不能写"
		}
	}
	return 424, "SFTP_FAILED", err.Error()
}

// writeFail 文件写到一半失败：节点只回一句「失败」，看一眼硬盘还剩多少才知道是不是满了。要在删掉没传完的文件之前看。
func writeFail(c *sftp.Client, dir string, err error) error {
	var se *sftp.StatusError
	if !errors.As(err, &se) || se.FxCode() != sftp.ErrSSHFxFailure {
		return err
	}
	if v, e := c.StatVFS(dir); e == nil && v.Bavail*v.Frsize < 1<<20 {
		return errNodeFull
	}
	return errNodeWrite
}

// 系统关键目录：不允许整个删除或改名，避免误操作把节点弄坏
var protectedDirs = map[string]bool{"/": true, "/bin": true, "/boot": true, "/dev": true, "/etc": true, "/home": true, "/lib": true,
	"/lib64": true, "/opt": true, "/proc": true, "/root": true, "/run": true, "/sbin": true, "/srv": true, "/sys": true, "/tmp": true,
	"/usr": true, "/var": true, "/usr/bin": true, "/usr/lib": true, "/usr/local": true, "/var/lib": true}

func (s *Server) sftpRoutes(a func(string, http.HandlerFunc)) {
	const base = "/api/admin/v1/sftp/servers/{sid}/"
	with := func(h func(w http.ResponseWriter, r *http.Request, c *sftp.Client) error) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			c, err := s.sftpClient(r, r.PathValue("sid"))
			if err != nil {
				code, ec, msg := sftpErr(err)
				fail(w, code, ec, msg)
				return
			}
			c.hold(1)
			defer c.hold(-1)
			if err := h(w, r, c.sftp); err != nil {
				if errors.Is(err, sftp.ErrSSHFxConnectionLost) || errors.Is(err, io.EOF) {
					c.drop()
					if c.hung.Load() { // 不是断网：节点在线，是那一步操作在节点上卡死了才断开的
						err = errNodeHung
					}
				}
				code, ec, msg := sftpErr(err)
				fail(w, code, ec, msg)
			}
		}
	}
	body := func(r *http.Request, v any) error {
		b, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
		if err != nil {
			return err
		}
		return json.Unmarshal(b, v)
	}
	a("GET "+base+"list", with(func(w http.ResponseWriter, r *http.Request, c *sftp.Client) error {
		p := r.URL.Query().Get("path")
		if p == "" {
			if wd, err := c.Getwd(); err == nil {
				p = wd
			}
		}
		p = cleanRemote(p)
		list, err := c.ReadDir(p)
		if err != nil {
			return err
		}
		items := make([]map[string]any, 0, len(list))
		for _, fi := range list {
			fp := path.Join(p, fi.Name())
			m := fileView(fp, fi)
			if fi.Mode()&fs.ModeSymlink != 0 { // 链接指向目录时按目录显示，方便进入
				if t, err := c.Stat(fp); err == nil && t.IsDir() {
					m["isDirectory"] = true
				}
			}
			items = append(items, m)
			if len(items) >= 5000 {
				break
			}
		}
		ok(w, map[string]any{"path": p, "items": items, "truncated": len(list) > 5000})
		return nil
	}))
	a("GET "+base+"stat", with(func(w http.ResponseWriter, r *http.Request, c *sftp.Client) error {
		p := cleanRemote(r.URL.Query().Get("path"))
		fi, err := c.Stat(p)
		if err != nil {
			return err
		}
		ok(w, fileView(p, fi))
		return nil
	}))
	a("POST "+base+"mkdir", with(func(w http.ResponseWriter, r *http.Request, c *sftp.Client) error {
		var b struct {
			Path string `json:"path"`
		}
		_ = body(r, &b)
		p := cleanRemote(b.Path)
		if err := c.Mkdir(p); err != nil {
			return err
		}
		s.audit(r, "sftp_mkdir", map[string]any{"sid": r.PathValue("sid"), "path": p})
		okMsg(w, "已创建", map[string]any{"path": p})
		return nil
	}))
	a("POST "+base+"rename", with(func(w http.ResponseWriter, r *http.Request, c *sftp.Client) error {
		var b struct {
			OldPath string `json:"oldPath"`
			NewPath string `json:"newPath"`
		}
		_ = body(r, &b)
		op, np := cleanRemote(b.OldPath), cleanRemote(b.NewPath)
		if protectedDirs[op] {
			fail(w, 400, "PROTECTED_PATH", "系统目录不能改名")
			return nil
		}
		if _, err := c.Lstat(np); err == nil {
			return fs.ErrExist
		}
		if err := c.Rename(op, np); err != nil {
			return err
		}
		s.audit(r, "sftp_rename", map[string]any{"sid": r.PathValue("sid"), "from": op, "to": np})
		okMsg(w, "已重命名", map[string]any{"path": np})
		return nil
	}))
	a("DELETE "+base+"delete", with(func(w http.ResponseWriter, r *http.Request, c *sftp.Client) error {
		var b struct {
			Path        string `json:"path"`
			IsDirectory bool   `json:"isDirectory"`
			Recursive   bool   `json:"recursive"` // 连同目录里的内容一起删
		}
		_ = body(r, &b)
		p := cleanRemote(b.Path)
		if protectedDirs[p] {
			fail(w, 400, "PROTECTED_PATH", "系统目录不能删除")
			return nil
		}
		fi, err := c.Lstat(p)
		if err != nil {
			return err
		}
		switch {
		case !fi.IsDir():
			err = c.Remove(p)
		case b.Recursive:
			err = c.RemoveAll(p)
		default: // 没说连内容一起删，就只删空目录
			if list, e := c.ReadDir(p); e == nil && len(list) > 0 {
				fail(w, 409, "DIR_NOT_EMPTY", fmt.Sprintf("「%s」里还有 %d 个项目，勾选「连同里面的内容一起删除」才能删", path.Base(p), len(list)))
				return nil
			}
			err = c.RemoveDirectory(p)
		}
		if err != nil {
			return err
		}
		s.audit(r, "sftp_delete", map[string]any{"sid": r.PathValue("sid"), "path": p, "dir": fi.IsDir(), "recursive": fi.IsDir() && b.Recursive})
		okMsg(w, "已删除", nil)
		return nil
	}))
	a("POST "+base+"upload", with(func(w http.ResponseWriter, r *http.Request, c *sftp.Client) error {
		var b struct {
			Path      string `json:"path"`
			Content   string `json:"content"`
			Overwrite bool   `json:"overwrite"`
		}
		raw, err := io.ReadAll(io.LimitReader(r.Body, sftpMaxFile*4/3+4096))
		if err != nil {
			return err
		}
		if json.Unmarshal(raw, &b) != nil {
			fail(w, 400, "BAD_REQUEST", "请求格式错误")
			return nil
		}
		data, err := base64.StdEncoding.DecodeString(b.Content)
		if err != nil {
			fail(w, 400, "BAD_REQUEST", "文件内容编码错误")
			return nil
		}
		if len(data) > sftpMaxFile {
			fail(w, 413, "FILE_TOO_LARGE", "文件过大（单个文件最大 50MB）")
			return nil
		}
		p := cleanRemote(b.Path)
		old, _ := c.Stat(p)
		if old != nil {
			if old.IsDir() {
				fail(w, 409, "ALREADY_EXISTS", "已有同名目录")
				return nil
			}
			if !b.Overwrite {
				fail(w, 409, "ALREADY_EXISTS", "同名文件已存在")
				return nil
			}
			if real, err := c.RealPath(p); err == nil { // 软链接：改它指向的文件，不把链接换成普通文件
				p = real
			}
		}
		tmp := p + ".nlx-upload-" + strconv.FormatInt(time.Now().UnixNano(), 36)
		f, err := c.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_TRUNC)
		if err != nil {
			return err
		}
		if old != nil { // 原文件可能只有属主能看：写完、改好权限之前先不让别人看到
			_ = f.Chmod(0o600)
		}
		if _, err = f.Write(data); err != nil {
			f.Close()
		} else {
			err = f.Close()
		}
		if err != nil {
			err = writeFail(c, path.Dir(tmp), err)
			_ = c.Remove(tmp)
			return err
		}
		if old != nil { // 覆盖时保留原来的权限和属主
			if st, okS := old.Sys().(*sftp.FileStat); okS {
				_ = c.Chown(tmp, int(st.UID), int(st.GID))
			}
			_ = c.Chmod(tmp, old.Mode())
		}
		if err := putInPlace(c, tmp, p, old != nil); err != nil {
			return err
		}
		s.audit(r, "sftp_upload", map[string]any{"sid": r.PathValue("sid"), "path": p, "size": len(data)})
		okMsg(w, "已上传", map[string]any{"path": p, "size": len(data)})
		return nil
	}))
	a("GET "+base+"download", with(func(w http.ResponseWriter, r *http.Request, c *sftp.Client) error {
		p := cleanRemote(r.URL.Query().Get("path"))
		fi, err := c.Stat(p)
		if err != nil {
			return err
		}
		if fi.IsDir() {
			fail(w, 400, "IS_DIRECTORY", "目录不能直接下载")
			return nil
		}
		if fi.Size() > 512<<20 {
			fail(w, 413, "FILE_TOO_LARGE", "文件超过 512MB，请用 scp 下载")
			return nil
		}
		f, err := c.Open(p)
		if err != nil {
			return err
		}
		defer f.Close()
		s.audit(r, "sftp_download", map[string]any{"sid": r.PathValue("sid"), "path": p, "size": fi.Size()})
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Disposition", "attachment; filename*=UTF-8''"+urlPathEscape(fi.Name()))
		w.Header().Set("Content-Length", strconv.FormatInt(fi.Size(), 10))
		w.Header().Set("X-Content-Type-Options", "nosniff")
		_, _ = io.Copy(w, f)
		return nil
	}))
}

func urlPathEscape(s string) string {
	const hex = "0123456789ABCDEF"
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		ch := s[i]
		if ch >= 'a' && ch <= 'z' || ch >= 'A' && ch <= 'Z' || ch >= '0' && ch <= '9' || strings.IndexByte("-._~", ch) >= 0 {
			b.WriteByte(ch)
		} else {
			b.WriteByte('%')
			b.WriteByte(hex[ch>>4])
			b.WriteByte(hex[ch&15])
		}
	}
	return b.String()
}

// putInPlace 把传好的临时文件换到正式位置。服务器不支持直接覆盖时先把旧文件挪开，放不上就挪回来，不会两份都丢。
func putInPlace(c *sftp.Client, tmp, p string, exists bool) error {
	err := c.PosixRename(tmp, p)
	if err == nil {
		return nil
	}
	bak := tmp + ".old"
	if exists {
		if err := c.Rename(p, bak); err != nil {
			_ = c.Remove(tmp)
			return err
		}
	}
	if err = c.Rename(tmp, p); err != nil {
		if exists {
			_ = c.Rename(bak, p)
		}
		_ = c.Remove(tmp)
		return err
	}
	if exists {
		_ = c.Remove(bak)
	}
	return nil
}
