package server

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/crypto/ssh"

	"nodelux/internal/panel/store"
)

// SSH 认证：服务器编辑页保存的密码/私钥用 AES-256-GCM 加密后入库，密钥在 data/ssh.key（0600）。
// 备份文件里只有密文；换机器恢复时需要把 ssh.key 一起带走，否则要重新填写认证。

var (
	sshKeyMu sync.Mutex
	sshAEAD  cipher.AEAD
)

func (s *Server) sshCipher() (cipher.AEAD, error) {
	sshKeyMu.Lock()
	defer sshKeyMu.Unlock()
	if sshAEAD != nil {
		return sshAEAD, nil
	}
	k, err := loadSSHKey(filepath.Join(s.cfg.DataDir, "ssh.key"))
	if err != nil {
		return nil, fmt.Errorf("读不了密钥文件 data/ssh.key：%w", err)
	}
	b, err := aes.NewCipher(k)
	if err != nil {
		return nil, err
	}
	sshAEAD, err = cipher.NewGCM(b)
	return sshAEAD, err
}

// loadSSHKey 读密钥，没有就生成。文件在、只是读不出来（权限、硬盘出错）时报错，不能生成新的盖掉它：
// 盖掉以后，存着的 SSH 密码、站点口令、外部消息地址就都解不开了。
func loadSSHKey(p string) ([]byte, error) {
	k, err := os.ReadFile(p)
	if err == nil && len(k) == 32 {
		return k, nil
	}
	if err == nil { // 内容不完整（多半是写的时候断电）：原件改名留着
		err = os.Rename(p, p+".bad")
	} else if errors.Is(err, os.ErrNotExist) {
		err = nil
	}
	if err != nil {
		return nil, err
	}
	k = make([]byte, 32)
	if _, err = rand.Read(k); err != nil {
		return nil, err
	}
	f, err := os.CreateTemp(filepath.Dir(p), ".ssh.key-*") // 写完整了再改名，不会留下半截的密钥
	if err != nil {
		return nil, err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(k)
	if err = errors.Join(err, f.Sync(), f.Close()); err != nil {
		return nil, err
	}
	return k, os.Rename(f.Name(), p)
}

func (s *Server) seal(plain string) (string, error) {
	if plain == "" {
		return "", nil
	}
	a, err := s.sshCipher()
	if err != nil {
		return "", err
	}
	nonce := make([]byte, a.NonceSize())
	_, _ = rand.Read(nonce)
	return "v1:" + base64.StdEncoding.EncodeToString(a.Seal(nonce, nonce, []byte(plain), nil)), nil
}

func (s *Server) unseal(enc string) (string, error) {
	if enc == "" {
		return "", nil
	}
	a, err := s.sshCipher()
	if err != nil {
		return "", err
	}
	b, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(enc, "v1:"))
	if err != nil || len(b) < a.NonceSize() {
		return "", errors.New("密文损坏")
	}
	p, err := a.Open(nil, b[:a.NonceSize()], b[a.NonceSize():], nil)
	if err != nil {
		return "", errors.New("无法解密（ssh.key 与数据库不匹配）")
	}
	return string(p), nil
}

// lockedSecrets 存着、但用现在的 data/ssh.key 解不开的有哪几类。换了服务器又没带上原来的 ssh.key，恢复备份后就会这样。
func (s *Server) lockedSecrets() ([]string, error) {
	locked := func(q string) (bool, error) {
		rows, err := s.store.DB.Query(q)
		if err != nil {
			return false, err
		}
		defer rows.Close()
		for rows.Next() {
			var enc string
			if err := rows.Scan(&enc); err != nil {
				return false, err
			}
			if _, err := s.unseal(enc); err != nil {
				return true, nil
			}
		}
		return false, rows.Err()
	}
	out := []string{}
	if c := s.accessConf(); c.Passphrase != "" && s.passphrase(c) == "" {
		out = append(out, "站点口令")
	}
	for _, x := range [][2]string{
		{"SSH 密码和私钥", `SELECT password FROM ssh_credentials UNION ALL SELECT private_key FROM ssh_credentials UNION ALL SELECT passphrase FROM ssh_credentials`},
		{"插件密钥", `SELECT enc FROM plugin_secrets`},
		{"接收入口的地址（原地址照常能用，要复制时再重新生成）", `SELECT token_enc FROM inbound_endpoints`},
	} {
		bad, err := locked(x[1])
		if err != nil {
			return out, err
		}
		if bad {
			out = append(out, x[0])
		}
	}
	return out, nil
}

// sshAuth 一次连接需要的全部信息。
type sshAuth struct {
	Host       string `json:"host"`
	Port       int    `json:"port"`
	Username   string `json:"username"`
	Password   string `json:"password"`
	PrivateKey string `json:"privateKey"`
	Passphrase string `json:"passphrase"`
}

func (a *sshAuth) hasSecret() bool { return a.Password != "" || a.PrivateKey != "" }
func (a *sshAuth) wipe()           { a.Password, a.PrivateKey, a.Passphrase = "", "", "" }
func (a *sshAuth) addr() string    { return net.JoinHostPort(a.Host, strconv.Itoa(a.Port)) }
func targetKey(host string, port int, user string) string {
	return strings.ToLower(strings.TrimSpace(host)) + "|" + strconv.Itoa(port) + "|" + strings.TrimSpace(user)
}

// sshTarget 服务器编辑页里的 SSH 地址（data.ssh），没填就用节点 IP、22、root。
func sshTarget(v *store.Server) sshAuth {
	m, _ := v.Data2("ssh")
	a := sshAuth{Port: 22, Username: "root"}
	a.Host, _ = m["host"].(string)
	if a.Host = strings.TrimSpace(a.Host); a.Host == "" {
		a.Host = nodeIP(v.Host, v.IPv6)
	}
	switch p := m["port"].(type) {
	case float64:
		a.Port = int(p)
	case int:
		a.Port = p
	case string:
		if n, err := strconv.Atoi(strings.TrimSpace(p)); err == nil {
			a.Port = n
		}
	}
	if a.Port < 1 || a.Port > 65535 {
		a.Port = 22
	}
	if u, _ := m["username"].(string); strings.TrimSpace(u) != "" {
		a.Username = strings.TrimSpace(u)
	}
	return a
}

type savedCred struct{ password, key, passphrase, target string }

// fits 存的密码是不是给这个地址用的。存的时候还没有主机地址、后来由探针上报补上的也算。
func (c savedCred) fits(t sshAuth) bool {
	return c.target == "" || c.target == targetKey(t.Host, t.Port, t.Username) || c.target == targetKey("", t.Port, t.Username)
}

func (s *Server) loadCred(sid string) (savedCred, bool) {
	var c savedCred
	err := s.store.DB.QueryRow(`SELECT password, private_key, passphrase, target FROM ssh_credentials WHERE sid=?`, sid).
		Scan(&c.password, &c.key, &c.passphrase, &c.target)
	return c, err == nil
}

// credState 编辑页显示用的"是否已保存"。
func (s *Server) credState(sid string) map[string]any {
	c, _ := s.loadCred(sid)
	st := "ok"
	if c.key != "" {
		if _, err := s.unseal(c.key); err != nil {
			st = "failed"
		}
	}
	return map[string]any{"hasSavedPassword": c.password != "", "hasSavedPrivateKey": c.key != "",
		"hasSavedPassphrase": c.passphrase != "", "privateKeyStatus": st}
}

// savedAuth 用保存的认证拼出完整连接信息。
func (s *Server) savedAuth(v *store.Server) (sshAuth, bool) {
	a := sshTarget(v)
	c, ok := s.loadCred(v.SID)
	if !ok {
		return a, false
	}
	var err1, err2, err3 error
	a.Password, err1 = s.unseal(c.password)
	a.PrivateKey, err2 = s.unseal(c.key)
	a.Passphrase, err3 = s.unseal(c.passphrase)
	if err1 != nil || err2 != nil || err3 != nil {
		a.wipe()
		return a, false
	}
	if !c.fits(a) { // 地址换了、又认不出是不是同一台，密码不发过去，见 retargetCred
		a.Password = ""
	}
	return a, a.hasSecret()
}

var errSSHPasswordRequired = errors.New("SSH 地址、端口或用户名改过了，请重新输入密码；不再用密码登录的话，先点「清除」")

// retargetCred 节点地址由探针上报自动更新时，已存的密码跟着换到新地址。
// 记住的主机指纹也带过去：换了地址还是同一台机器；报来的地址指到别的机器时，连接会提示指纹不一致，不会把密码发过去。
// 还没记过指纹的（面板从没连上过）认不出是不是同一台，存着密码就不跟着换，要重新输入。
func (s *Server) retargetCred(v *store.Server) {
	t := sshTarget(v)
	var fp string
	c, _ := s.loadCred(v.SID)
	if s.store.DB.QueryRow(`SELECT key FROM ssh_host_keys WHERE sid=? ORDER BY seen_at DESC LIMIT 1`, v.SID).Scan(&fp) == nil {
		_, _ = s.store.DB.Exec(`INSERT INTO ssh_host_keys(sid,addr,key,seen_at) VALUES(?,?,?,?) ON CONFLICT(sid,addr) DO NOTHING`, v.SID, t.addr(), fp, time.Now().Unix())
	} else if c.password != "" && !c.fits(t) {
		dropSFTPNode(v.SID)
		return
	}
	_, _ = s.store.DB.Exec(`UPDATE ssh_credentials SET target=? WHERE sid=?`, targetKey(t.Host, t.Port, t.Username), v.SID)
	dropSFTPNode(v.SID)
}

// credFromForm 编辑页保存时调用：新填的密码/私钥加密保存，留空保持不变；
// 地址/端口/用户名变了，旧密码不能自动发给新地址，要求重新输入。
// 这里只校验，返回的函数才写库（没有要写的为 nil）：别的项没通过时认证保持原样。
func (s *Server) credFromForm(v *store.Server, ssh map[string]any) (func() error, error) {
	str := func(k string) string { x, _ := ssh[k].(string); return x }
	pw, key, pp, src := str("password"), strings.TrimSpace(str("privateKey")), str("passphrase"), str("sshKeySourceSid")
	delete(ssh, "password")
	delete(ssh, "privateKey")
	delete(ssh, "passphrase")
	delete(ssh, "sshKeySourceSid")
	if pw == sentinelPw {
		pw = ""
	}
	if key == sentinelKey {
		key = ""
	}
	if pp == sentinelPw {
		pp = ""
	}
	if src != "" && src != v.SID { // 复用其他节点的私钥：服务端复制，不经过浏览器
		sv, err := s.store.Server(src)
		if err != nil {
			return nil, goneErr(err, "复用私钥的节点不存在")
		}
		sa, okA := s.savedAuth(sv)
		if !okA || sa.PrivateKey == "" {
			return nil, errors.New("所选节点没有可用的私钥")
		}
		key, pp = sa.PrivateKey, sa.Passphrase
		sa.wipe()
	}
	if key != "" {
		if err := checkKey(key, pp); err != nil {
			return nil, err
		}
	}
	// 只用于计算 target：表单里没带的项沿用节点现有的
	cur, _ := v.Data2("ssh")
	tmp := *v
	tmp.Data = nil
	tmp.SetData("ssh", joinMap(cur, ssh))
	t := sshTarget(&tmp)
	tk := targetKey(t.Host, t.Port, t.Username)
	old, had := s.loadCred(v.SID)
	if !had && pw == "" && key == "" {
		return nil, nil
	}
	encPw, encKey, encPP := old.password, old.key, old.passphrase
	noHost := old.target == targetKey("", t.Port, t.Username) // 存密码时还没有主机地址，后来由探针上报补上的，不算换了地址
	if had && encPw != "" && old.target != "" && old.target != tk && !noHost && pw == "" {
		return nil, errSSHPasswordRequired
	}
	var err error
	if pw != "" {
		if encPw, err = s.seal(pw); err != nil {
			return nil, err
		}
	}
	if key != "" {
		if encKey, err = s.seal(key); err != nil {
			return nil, err
		}
		if encPP, err = s.seal(pp); err != nil {
			return nil, err
		}
	} else if pp != "" && encKey != "" {
		if encPP, err = s.seal(pp); err != nil {
			return nil, err
		}
	}
	return func() error {
		if !had || old.target != tk || pw != "" || key != "" || pp != "" {
			defer dropSFTPNode(v.SID) // 文件管理按新的认证重新连
		}
		if encPw == "" && encKey == "" {
			_, err := s.store.DB.Exec(`DELETE FROM ssh_credentials WHERE sid=?`, v.SID)
			return err
		}
		_, err := s.store.DB.Exec(`INSERT INTO ssh_credentials(sid,password,private_key,passphrase,target,updated_at) VALUES(?,?,?,?,?,?)
		ON CONFLICT(sid) DO UPDATE SET password=excluded.password, private_key=excluded.private_key, passphrase=excluded.passphrase,
		target=excluded.target, updated_at=excluded.updated_at`, v.SID, encPw, encKey, encPP, tk, time.Now().Unix())
		return err
	}, nil
}

// saveCredFromForm 校验通过就直接写库。
func (s *Server) saveCredFromForm(v *store.Server, ssh map[string]any) error {
	save, err := s.credFromForm(v, ssh)
	if err != nil || save == nil {
		return err
	}
	return save()
}

const (
	sentinelPw  = "••••"
	sentinelKey = "••••••••[已隐藏私钥内容]••••••••"
)

func checkKey(key, pass string) error {
	var err error
	if pass != "" {
		_, err = ssh.ParsePrivateKeyWithPassphrase([]byte(key), []byte(pass))
	} else {
		_, err = ssh.ParsePrivateKey([]byte(key))
	}
	var pm *ssh.PassphraseMissingError
	switch {
	case err == nil:
		return nil
	case errors.As(err, &pm):
		return errors.New("私钥已加密，请填写私钥口令")
	case strings.Contains(err.Error(), "decryption"), strings.Contains(err.Error(), "password"):
		return errors.New("私钥口令不正确")
	}
	return errors.New("私钥格式无法识别（支持 RSA / ED25519 / ECDSA / PKCS8）")
}

// ---------- 一次性认证（终端"连接设置"或本地保险箱，30 分钟有效，只在内存） ----------

type sessionCred struct {
	auth sshAuth
	exp  time.Time
}

var (
	sessCredMu sync.Mutex
	sessCreds  = map[string]*sessionCred{}
)

func sessCredKey(r *http.Request, s *Server, sid string) string {
	if ss := s.currentSession(r); ss != nil {
		return ss.ID + "|" + sid
	}
	return ""
}

func (s *Server) sessionAuth(r *http.Request, sid string) (sshAuth, bool) {
	k := sessCredKey(r, s, sid)
	sessCredMu.Lock()
	defer sessCredMu.Unlock()
	now := time.Now()
	for key, c := range sessCreds {
		if now.After(c.exp) {
			c.auth.wipe()
			delete(sessCreds, key)
		}
	}
	c, ok := sessCreds[k]
	if !ok {
		return sshAuth{}, false
	}
	return c.auth, true
}

// resolveAuth 优先用一次性认证，其次是编辑页保存的认证。
func (s *Server) resolveAuth(r *http.Request, v *store.Server) (sshAuth, string, bool) {
	if a, ok := s.sessionAuth(r, v.SID); ok {
		return a, "session", true
	}
	if a, ok := s.savedAuth(v); ok {
		return a, "server", true
	}
	return sshTarget(v), "", false
}

// ---------- 建立连接 ----------

var errHostKeyChanged = errors.New("服务器 SSH 指纹与上次记录不一致，为防止中间人攻击已拒绝连接；确认服务器重装过后，在编辑页点「测试 SSH 连接」，再点「信任新指纹」")

// seenKey 调用的人在 ctx 里放一个 *atomic.Int64，dialSSH 就把最近一次从节点收到数据的时刻记在里面（从 sshEpoch 算起的纳秒）。
// 文件管理靠它分清「节点断网了」和「网慢，数据还在来」。
type seenKey struct{}

var sshEpoch = time.Now()

func sinceEpoch() int64 { return int64(time.Since(sshEpoch)) }

type seenConn struct {
	net.Conn
	at *atomic.Int64
}

func (c seenConn) Read(b []byte) (int, error) {
	n, err := c.Conn.Read(b)
	if n > 0 {
		c.at.Store(sinceEpoch())
	}
	return n, err
}

// dialSSH 连接节点。主机指纹第一次见到时记录，之后不一致就拒绝。
func (s *Server) dialSSH(ctx context.Context, sid string, a sshAuth) (*ssh.Client, error) {
	var methods []ssh.AuthMethod
	if a.PrivateKey != "" {
		var sg ssh.Signer
		var err error
		if a.Passphrase != "" {
			sg, err = ssh.ParsePrivateKeyWithPassphrase([]byte(a.PrivateKey), []byte(a.Passphrase))
		} else {
			sg, err = ssh.ParsePrivateKey([]byte(a.PrivateKey))
		}
		if err != nil {
			return nil, checkKey(a.PrivateKey, a.Passphrase)
		}
		methods = append(methods, ssh.PublicKeys(sg))
	}
	if a.Password != "" {
		pw := a.Password
		methods = append(methods, ssh.Password(pw), ssh.KeyboardInteractive(func(_, _ string, qs []string, _ []bool) ([]string, error) {
			ans := make([]string, len(qs))
			for i := range ans {
				ans[i] = pw
			}
			return ans, nil
		}))
	}
	if len(methods) == 0 {
		return nil, errNoSSHCred
	}
	if a.Host == "" {
		return nil, errors.New("没有可用的 SSH 地址")
	}
	addr := a.addr()
	cfg := &ssh.ClientConfig{User: a.Username, Auth: methods, Timeout: 10 * time.Second,
		HostKeyCallback: func(_ string, _ net.Addr, key ssh.PublicKey) error {
			fp := ssh.FingerprintSHA256(key)
			var known string
			err := s.store.DB.QueryRow(`SELECT key FROM ssh_host_keys WHERE sid=? AND addr=?`, sid, addr).Scan(&known)
			if err == nil && known != fp {
				return errHostKeyChanged
			}
			if err != nil && !errors.Is(err, sql.ErrNoRows) { // 读库出错不能当成第一次连接
				return errors.New("读取已保存的 SSH 指纹失败，请重试")
			}
			if err != nil && !strings.HasPrefix(sid, "test:") {
				_, _ = s.store.DB.Exec(`INSERT OR REPLACE INTO ssh_host_keys(sid,addr,key,seen_at) VALUES(?,?,?,?)`, sid, addr, fp, time.Now().Unix())
			}
			return nil
		}}
	d := net.Dialer{Timeout: 10 * time.Second}
	conn, err := d.DialContext(ctx, "tcp", addr)
	if err != nil {
		return nil, fmt.Errorf("无法连接 %s：%s", addr, shortNetErr(err))
	}
	if at, ok := ctx.Value(seenKey{}).(*atomic.Int64); ok {
		conn = seenConn{conn, at}
	}
	_ = conn.SetDeadline(time.Now().Add(20 * time.Second)) // 对方连上后不回应时，握手不会一直卡住
	c, chans, reqs, err := ssh.NewClientConn(conn, addr, cfg)
	_ = conn.SetDeadline(time.Time{})
	if err != nil {
		conn.Close()
		if errors.Is(err, errHostKeyChanged) || strings.Contains(err.Error(), errHostKeyChanged.Error()) {
			return nil, errHostKeyChanged
		}
		if strings.Contains(err.Error(), "unable to authenticate") {
			return nil, errors.New("SSH 认证失败：用户名、密码或私钥不正确")
		}
		return nil, fmt.Errorf("SSH 握手失败：%s", shortNetErr(err))
	}
	return ssh.NewClient(c, chans, reqs), nil
}

var errNoSSHCred = errors.New("没有可用的 SSH 认证")

func shortNetErr(err error) string {
	m := err.Error()
	switch {
	case strings.Contains(m, "refused"):
		return "连接被拒绝（端口未开放）"
	case strings.Contains(m, "timeout"), strings.Contains(m, "i/o timeout"):
		return "连接超时"
	case strings.Contains(m, "no such host"):
		return "域名无法解析"
	}
	if len(m) > 160 {
		m = m[:160]
	}
	return m
}

// runSSH 执行一条非交互命令，返回 stdout/stderr/退出码（输出各最多 1MB）。
func runSSH(ctx context.Context, c *ssh.Client, cmd string) (string, string, int, error) {
	out, errb := &capBuf{max: 1 << 20}, &capBuf{max: 1 << 20}
	code, err := sshExec(ctx, c, cmd, "", out, errb)
	return out.String(), errb.String(), code, err
}

type capBuf struct {
	mu   sync.Mutex // 标准输出和错误输出是两个协程同时在写
	b    []byte
	max  int
	over bool
}

func (c *capBuf) Write(p []byte) (int, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	keep := p[:min(len(p), max(c.max-len(c.b), 0))]
	c.b = append(c.b, keep...)
	c.over = c.over || len(keep) < len(p)
	return len(p), nil
}

func (c *capBuf) String() string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return string(c.b)
}

// truncated 输出超过上限、后面的被丢掉了
func (c *capBuf) truncated() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.over
}

// ---------- 编辑页用到的接口 ----------

func (s *Server) sshCredRoutes(a func(string, http.HandlerFunc)) {
	a("GET /api/admin/v1/servers/ssh-key-sources", func(w http.ResponseWriter, r *http.Request) {
		ex, q := r.URL.Query().Get("excludeSid"), strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
		rows, err := s.store.DB.Query(`SELECT sid FROM ssh_credentials WHERE private_key != ''`)
		var sids []string
		if err == nil {
			for rows.Next() {
				var x string
				if rows.Scan(&x) == nil {
					sids = append(sids, x)
				}
			}
			rows.Close()
		}
		items := []map[string]any{}
		for _, sid := range sids {
			if sid == ex {
				continue
			}
			v, err := s.store.Server(sid)
			if err != nil || (q != "" && !strings.Contains(strings.ToLower(v.Name), q)) {
				continue
			}
			items = append(items, map[string]any{"sid": v.SID, "name": v.Name})
		}
		ok(w, map[string]any{"items": items})
	})
	// 服务器重装过，指纹变了：忘掉旧指纹，下次连接时重新记录
	a("DELETE /api/admin/v1/servers/{sid}/ssh-host-key", func(w http.ResponseWriter, r *http.Request) {
		if s.needReauth(w, r) {
			return
		}
		sid := r.PathValue("sid")
		if _, err := s.store.DB.Exec(`DELETE FROM ssh_host_keys WHERE sid=?`, sid); err != nil {
			fail(w, 500, "INTERNAL", "保存失败", err)
			return
		}
		s.audit(r, "ssh_host_key_reset", map[string]any{"sid": sid})
		okMsg(w, "已清除旧指纹，下次连接时会记录新的", nil)
	})
	a("DELETE /api/admin/v1/servers/{sid}/ssh-credentials", func(w http.ResponseWriter, r *http.Request) {
		sid := r.PathValue("sid")
		_, err1 := s.store.DB.Exec(`DELETE FROM ssh_credentials WHERE sid=?`, sid)
		_, err2 := s.store.DB.Exec(`DELETE FROM ssh_host_keys WHERE sid=?`, sid)
		if saveFailed(w, errors.Join(err1, err2)) {
			return
		}
		dropSFTPNode(sid)
		s.audit(r, "ssh_credentials_cleared", map[string]any{"sid": sid})
		okMsg(w, "已清除服务器保存的 SSH 认证", nil)
	})
	// 导出明文认证（给浏览器本地保险箱用），需要重新验证身份
	a("POST /api/admin/v1/servers/{sid}/ssh-credentials/actions/export", func(w http.ResponseWriter, r *http.Request) {
		if s.needReauth(w, r) {
			return
		}
		v, err := s.store.Server(r.PathValue("sid"))
		if rowMissing(w, err, "节点不存在") {
			return
		}
		a, okA := s.savedAuth(v)
		if !okA {
			fail(w, 404, "SSH_CONFIG_MISSING", "该节点没有保存 SSH 认证")
			return
		}
		defer a.wipe()
		if unrecorded(w, s.auditErr(r, "ssh_credentials_exported", map[string]any{"sid": v.SID}), "这次导出没能记进操作记录，所以没有导出") {
			return
		}
		s.securityEvent("sensitiveExport", "SSH 认证已被导出", "服务器「"+v.Name+"」保存的 SSH 认证已被管理员导出（来源 IP "+clientIP(r)+"）")
		ok(w, map[string]any{"auth": map[string]any{"password": a.Password, "privateKey": a.PrivateKey, "passphrase": a.Passphrase}})
	})
	a("POST /admin/test-ssh", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			sshAuth
			ServerID string `json:"serverId"`
			KeyFrom  string `json:"sshKeySourceSid"` // 复用这台节点已存的私钥
		}
		_ = readJSON(r, &b)
		if b.Port == 0 {
			b.Port = 22
		}
		b.Host, b.Username = strings.TrimSpace(b.Host), strings.TrimSpace(b.Username)
		if b.Host == "" || b.Username == "" {
			legacyFail(w, 400, "BAD_REQUEST", "填写主机地址和用户名后测试连接")
			return
		}
		sid := "test:" + b.Host
		if b.ServerID != "" { // 占位符 = 用已保存的认证
			if v, err := s.store.Server(b.ServerID); err == nil {
				sid = v.SID
				if sa, okA := s.savedAuth(v); okA {
					if b.Password == sentinelPw {
						if targetKey(b.Host, b.Port, b.Username) != targetKey(sa.Host, sa.Port, sa.Username) { // 不能把已存的密码发给别的地址
							sa.wipe()
							legacyFail(w, 400, "SSH_PASSWORD_REQUIRED", "地址、端口或用户名和已保存的不一样，请重新输入密码再测试")
							return
						}
						b.Password = sa.Password
					}
					if b.PrivateKey == sentinelKey {
						b.PrivateKey = sa.PrivateKey
					}
					if b.Passphrase == sentinelPw {
						b.Passphrase = sa.Passphrase
					}
					sa.wipe()
				}
			}
		}
		if b.KeyFrom != "" && !b.hasSecret() { // 只借私钥，不借那台节点的密码
			if v, err := s.store.Server(b.KeyFrom); err == nil {
				sa, _ := s.savedAuth(v)
				b.PrivateKey, b.Passphrase = sa.PrivateKey, sa.Passphrase
				sa.wipe()
			}
			if b.PrivateKey == "" {
				legacyFail(w, 400, "SSH_CONFIG_MISSING", "所选节点没有可用的私钥")
				return
			}
		}
		if b.Password == sentinelPw || b.PrivateKey == sentinelKey {
			legacyFail(w, 400, "SSH_CONFIG_MISSING", "没有已保存的认证，请重新输入")
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
		defer cancel()
		c, err := s.dialSSH(ctx, sid, b.sshAuth)
		b.sshAuth.wipe()
		if errors.Is(err, errHostKeyChanged) {
			legacyFail(w, 409, "SSH_HOST_KEY_CHANGED", err.Error())
			return
		}
		if err != nil {
			legacyFail(w, 400, "SSH_TEST_FAILED", err.Error())
			return
		}
		defer c.Close()
		out, _, _, _ := runSSH(ctx, c, "uname -sr 2>/dev/null; whoami")
		legacyOK(w, "连接成功："+strings.Join(strings.Fields(out), " "))
	})
}
