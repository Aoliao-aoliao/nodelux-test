package server

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"math"
	"net"
	"net/http"
	"nodelux/internal/agentinstall"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"

	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

// ---------- 注册：安装脚本用安装授权换取节点密钥 ----------

func (s *Server) agentRegister(w http.ResponseWriter, r *http.Request) {
	var req struct {
		RegistrationKey string          `json:"registrationKey"`
		Hello           protocol.Hello  `json:"hello"`
		Listen          int             `json:"listen"` // 被动模式监听端口（0 = 主动）
		Raw             json.RawMessage `json:"-"`
	}
	if err := readJSON(r, &req); err != nil {
		fail(w, 400, "BAD_REQUEST", "请求格式错误")
		return
	}
	req.Hello.Clean()
	limKey := "agent:" + clientIP(r)
	if !s.loginLimit.take(limKey, loginMax) {
		fail(w, 429, "TOO_MANY_ATTEMPTS", "尝试次数过多")
		return
	}
	lack := unread()
	e, err := s.store.EnrollmentByToken(strings.TrimSpace(req.RegistrationKey))
	if err != nil && !errors.Is(err, store.ErrNotFound) { // 没读到，授权不一定有问题，也不算试错一次
		s.loginLimit.refund(limKey)
		fail(w, 503, "DB_READ_FAILED", dbDownText)
		return
	}
	if err != nil || (e.ExpiresAt > 0 && time.Now().Unix() > e.ExpiresAt) {
		fail(w, 403, "ENROLLMENT_INVALID", "安装授权无效或已过期，请在后台重新复制安装命令")
		return
	}
	s.loginLimit.refund(limKey)
	srcIP := clientIP(r)
	if req.Hello.PublicIPOff { // 节点设了不上报公网 IP：来源地址也不记
		req.Hello.IPv4, req.Hello.IPv6, srcIP = "", "", ""
	}
	if _, okG := s.groupNames()[e.GroupID]; !okG { // 生成授权后分组被删了
		e.GroupID = "default"
	}
	var v *store.Server
	isNew := false
	if e.TargetSID != "" {
		v, err = s.store.Server(e.TargetSID)
		if rowMissing(w, err, "目标服务器已被删除") {
			return
		}
	} else if old := s.reinstalled(req.Hello, clientIP(r)); old != nil {
		v = old // 同一台机器重装：沿用原节点，不重复添加
	} else {
		name := safeText(strings.TrimSpace(req.Hello.Hostname)) // 主机名由探针上报，不可信
		if name == "" {
			name = "新节点"
		}
		v = &store.Server{SID: randID(10), Name: name, Status: 1, TrafficReset: 1, Platform: "unix", GroupIDs: []string{e.GroupID}}
		isNew = true
		if req.Hello.OS == "windows" {
			v.Platform = "windows"
		}
		s.markDiscovered(v, req.Hello.Hostname, strings.TrimSpace(req.Hello.Platform+" "+req.Hello.PlatformVersion), req.Hello.Version, srcIP)
		if g := s.discoveryConfig().DefaultGroup; e.GroupID == "default" && g != "" {
			v.GroupIDs = []string{g}
		}
	}
	if lacking(w, lack) { // 分组、要不要审核、是不是重装没读到：接着装会分错组、绕过审核，或者多出一台节点
		return
	}
	if e.TargetSID != "" { // 给这台单独生成的只能用一次：命令行里看得到它，同一台机器上的别人不能再拿去顶替
		once, err := s.store.UseEnrollment(e.ID, time.Now().Unix())
		if err != nil {
			fail(w, 503, "DB_READ_FAILED", dbDownText)
			return
		}
		if !once {
			fail(w, 403, "ENROLLMENT_INVALID", "安装授权无效或已过期，请在后台重新复制安装命令")
			return
		}
	}
	// 每次注册都换新密钥，旧探针自动失效
	v.APIKey = randHex(24)
	if req.Listen > 0 && req.Listen <= 65535 { // 用被动模式安装：面板去连探针
		setAPIMode(v, false, req.Listen)
	} else {
		setAPIMode(v, true, 0)
	}
	if v.Host == "" {
		v.Host = req.Hello.IPv4
	}
	if v.Host == "" { // 云服务器内网地址时，用面板看到的来源地址
		if ip := net.ParseIP(srcIP); ip != nil && ip.To4() != nil && !ip.IsPrivate() && !ip.IsLoopback() {
			v.Host = ip.String()
		}
	}
	if v.IPv6 == "" && autoIPv6(apiData(v)) { // 关了「自动更新 IPv6」又清空的，重装也不补回来
		v.IPv6 = req.Hello.IPv6
	}
	if v.LocationCode == "" {
		v.LocationCode = s.locate(v.Host, req.Hello.IPv4, clientIP(r))
	}
	if goneOrFailed(w, s.store.SaveServer(v), "目标服务器已被删除") {
		if e.TargetSID != "" {
			_ = s.store.ReopenEnrollment(e)
		}
		return
	}
	if mid := machineKey(req.Hello.MachineID); mid != "" {
		_ = s.store.SetMachineID(v.SID, mid)
	}
	_ = s.store.AddEnrollmentNode(e.ID, v.SID)
	if isNew {
		s.nodeDiscovered(v)
	}
	s.hub.Kick(v.SID, "re-registered")
	s.log.Info("agent registered", "sid", v.SID, "name", v.Name, "ip", clientIP(r))
	ok(w, map[string]any{"sid": v.SID, "apiKey": v.APIKey, "name": v.Name})
}

// ---------- 上报长连接 ----------

type agentConn struct {
	c    protocol.Conn
	once sync.Once
	wmu  sync.Mutex
	seq  uint64

	intervalMs atomic.Int64 // 已下发的上报间隔
	ip         string       // 对端地址
	origin     string       // 探针连面板用的网址（主动模式）
	panel      atomic.Value // 探针自己报的面板地址（string），见 panelURL
	hostname   atomic.Value // 探针报上来的主机名（string）
}

// Send 给探针发一条消息（多处并发调用，写连接要加锁）。
func (a *agentConn) Send(t string, d any) error {
	raw, err := json.Marshal(d)
	if err != nil {
		return err
	}
	a.wmu.Lock()
	defer a.wmu.Unlock()
	a.seq++
	b, _ := json.Marshal(protocol.Envelope{T: t, Seq: a.seq, TS: time.Now().UnixMilli(), D: raw})
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return a.c.Write(ctx, websocket.MessageText, b)
}

func (a *agentConn) Kick(reason string) {
	a.once.Do(func() { a.c.Close(websocket.StatusPolicyViolation, reason) })
}

func bearer(r *http.Request) string {
	h := r.Header.Get("Authorization")
	if strings.HasPrefix(h, "Bearer ") {
		return strings.TrimSpace(h[7:])
	}
	return ""
}

func (s *Server) agentWS(w http.ResponseWriter, r *http.Request) {
	v, err := s.store.ServerByKey(bearer(r))
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		fail(w, 503, "DB_READ_FAILED", dbDownText)
		return
	}
	if err != nil {
		fail(w, 401, "AGENT_KEY_INVALID", "节点密钥无效")
		return
	}
	if v.Status == 0 {
		fail(w, 403, "SERVER_DISABLED", "节点已停用")
		return
	}
	if r.URL.Query().Get("check") == "1" { // 探针切换上报地址前的连通检查：不建立会话
		if c, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true}); err == nil {
			ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
			defer cancel()
			_ = c.Write(ctx, websocket.MessageText, []byte("ok"))
			_ = c.Close(websocket.StatusNormalClosure, "")
		}
		return
	}
	if v.LocationCode == "" { // 老节点补定位
		if code := s.locate(append(geoIPs(v), clientIP(r))...); code != "" {
			v.LocationCode = code
			_ = s.store.SaveServer(v)
		}
	}
	c, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
	if err != nil {
		return
	}
	s.agentSession(r.Context(), c, v, clientIP(r), origin(r), "active", 0)
}

// saveHello 记下探针连上时报的版本和机器资料。
func (s *Server) saveHello(sid string, h protocol.Hello, hostInfo json.RawMessage) {
	v6 := h.IPv6
	if v, err := s.store.Server(sid); err == nil {
		if !autoIPv6(apiData(v)) { // 关了「自动更新 IPv6」：清空以后就一直空着，不再补回来
			v6 = ""
		}
		if h.OS == "windows" && v.Platform != "windows" { // 以前在编辑页点一次保存就会变成 Linux，连上时改回来
			v.Platform = "windows"
			_ = s.store.SaveServer(v)
		}
	}
	_ = s.store.SetAgentInfo(sid, h.Version, hostInfo, h.IPv4, v6)
}

// sameDiskPercent 分区列表和合计的占用百分比也按 df 的算法（已用 ÷ 已用加可用），和告警、历史图一样；探针这两处没扣掉系统预留的。
func sameDiskPercent(st *protocol.Stat) {
	for i := range st.DisksDisplay {
		if d := &st.DisksDisplay[i]; i < len(st.Disks) && st.Disks[i].Mount == d.Mount && st.Disks[i].Percent > 0 {
			d.Percent = st.Disks[i].Percent
			d.IsAlert = d.Percent >= 90
		}
	}
	fix := func(used, free, total uint64, pct *float64) {
		if used > 0 && (free > 0 || used >= total/10*9) { // 没报可用空间的不动
			*pct = math.Round(float64(used)/(float64(used)+float64(free))*10000) / 100
		}
	}
	if d := st.DiskSummary; d != nil {
		fix(d.Used, d.Free, d.Total, &d.UsedPercent)
	}
	if d := st.Disk; d != nil {
		fix(d.Used, d.Free, d.Total, &d.UsedPercent)
	}
}

// agentSession 一条探针连接上的完整会话。mode：active = 探针连面板，passive = 面板连探针（port 为探针监听端口）。
func (s *Server) agentSession(ctx context.Context, c protocol.Conn, v *store.Server, ip, from, mode string, port int) {
	c.SetReadLimit(4 << 20)
	ac := &agentConn{c: c, ip: ip, origin: from}
	sid := v.SID
	if old := s.agent(sid); old != nil && mode == "passive" {
		old.Kick("replaced") // 被动连接建立时，顶掉残留的旧连接
	}
	s.hub.AgentConnected(sid, ac)
	s.setAgent(sid, ac)
	s.setEffMode(sid, mode, port)
	s.log.Info("agent online", "sid", sid, "ip", ip, "mode", mode)
	var lastTouch, lastStat time.Time
	defer func() {
		s.hub.AgentDisconnected(sid, ac)
		if s.dropAgent(sid, ac) { // 已经被新连接顶替时，新连接的数据不能动
			s.metrics.Disconnect(sid)
		}
		if !lastStat.IsZero() { // 连上了、还没发来数据就断开的，不算上线过；断电的要等一会儿才发现断开，按最后一次收到数据算
			_ = s.store.TouchServer(sid, lastStat.Unix())
		}
		s.clearEffMode(sid, ac)
		ac.Kick("bye")
		s.log.Info("agent offline", "sid", sid)
	}()

	lack := unread()
	cf, pc := s.agentConfigFor(sid, ac), s.probeConfigFor(sid)
	if lack() { // 没读到这台的设置：发默认的过去，指定的统计网卡、要测的线路都会丢。断开，让它过几秒重连再取
		return
	}
	if err := ac.Send("config", cf); err != nil {
		return
	}
	if err := ac.Send("probes", pc); err != nil {
		return
	}

	oldNoV6 := false
	for {
		rctx, cancel := context.WithTimeout(ctx, 90*time.Second) // 90 秒没有任何消息就断开
		_, msg, err := c.Read(rctx)
		cancel()
		if err != nil {
			return
		}
		var env protocol.Envelope
		if json.Unmarshal(msg, &env) != nil {
			continue
		}
		switch env.T {
		case "hello":
			if t, ok := s.helloAt.Load(sid); ok {
				time.Sleep(time.Until(t.(time.Time).Add(time.Second))) // 正常的几分钟才报一次；被人控制了连着刷的，断开重连也一样，一秒只处理一条
			}
			s.helloAt.Store(sid, time.Now())
			var h protocol.Hello
			if json.Unmarshal(env.D, &h) == nil {
				h.Clean()
				ac.hostname.Store(h.Hostname)
				ac.panel.Store(strings.TrimRight(h.Panel, "/"))
				oldNoV6 = !verGE(h.Version, "0.3.7") && h.IPv6 == ""
				hi, _ := json.Marshal(map[string]any{"platform": h.Platform, "platformVersion": h.PlatformVersion, "hostname": h.Hostname,
					"os": h.OS, "arch": h.Arch, "features": h.Features, "kernel": h.Kernel, "virtualization": h.Virtualization, "cpuModel": h.CPUModel, "cpuCores": h.CPUCores,
					"autoUpgrade": h.AutoUpgrade,  // 节点上用 nlxa 设过才有，见 autoUpLocked
					"panel":       ac.panelURL()}) // 离线后也知道它连着哪个地址，见 panelOf
				s.saveHello(sid, h, hi)
				s.recordHelloIP(sid, h, ip)
				s.rolloutHello(sid, h)
				s.setAgentFeatures(sid, h.Features)
				s.agentExecHello(sid, h, ac)
				s.agentExecSync(sid, h, ac)
				go s.syncMode(sid) // 后台改过通信模式而探针当时不在线：现在补发
				go s.retryRoutes(sid, time.Now().Unix())
				// 放在 agentExecHello 之后：先记下节点上设的自动升级，再判断要不要升级
				s.autoUpgrade(sid, h.Version, slices.Contains(h.Features, protocol.FeatureUpgrade))
			}
		case "stat":
			var st protocol.Stat
			if json.Unmarshal(env.D, &st) == nil {
				st.Offline = false
				protocol.Clean(&st)
				sameDiskPercent(&st)
				lastStat = time.Now()
				s.hub.Update(sid, st, int(ac.intervalMs.Load()))
				s.metrics.Add(sid, &st, time.Now())
				if time.Since(lastTouch) > time.Minute {
					lastTouch = time.Now()
					_ = s.store.TouchServer(sid, lastTouch.Unix())
				}
			}
		case "ping":
			if err := ac.Send("pong", nil); err != nil {
				return
			}
		case "probe":
			var rep protocol.ProbeReport
			if json.Unmarshal(env.D, &rep) == nil {
				rep.Shift(clockSkew(env.TS, time.Now()))
				if rep.Clean(time.Now().Unix()) {
					s.nq.Ingest(sid, rep, oldNoV6)
				}
			}
		case "probe_run_result":
			s.probeRunResult(env.D)
		case "task_result":
			s.taskResult(sid, env.D)
		case "upgrade_result":
			s.upgradeResult(sid, env.D)
		case "panel_result":
			s.rolloutResult(sid, env.D)
		case "exec_result":
			s.agentExecResult(sid, env.D, ac)
		case "exec_state":
			s.agentExecState(sid, env.D)
		}
	}
}

// clockSkew 探针那台机器的时钟和面板差多少秒。相差 5 秒以内当作网络延迟，不调整。
func clockSkew(sentMs int64, now time.Time) int64 {
	if sentMs <= 0 {
		return 0
	}
	if d := (now.UnixMilli() - sentMs) / 1000; d > 5 || d < -5 {
		return d
	}
	return 0
}

// ---------- 安装脚本与探针下载 ----------

var agentFileRe = regexp.MustCompile(`^nodelux-agent-(linux|darwin|freebsd|windows)-(amd64|arm64|arm|armv6|386|mipsle)(\.exe)?$`)

func (s *Server) agentDownload(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("file")
	if !agentFileRe.MatchString(strings.TrimSuffix(name, ".sig")) { // <安装包>.sig：官方签名
		http.NotFound(w, r)
		return
	}
	p := filepath.Join(s.cfg.DataDir, "agents", name)
	if _, err := os.Stat(p); errors.Is(err, os.ErrNotExist) {
		http.Error(w, "agent binary not found on panel: "+name, http.StatusNotFound)
		return
	}
	if strings.HasSuffix(name, ".sig") {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	} else {
		w.Header().Set("Content-Type", "application/octet-stream")
	}
	http.ServeFile(w, r, p)
}

func (s *Server) installScript(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/x-shellscript; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write([]byte(agentinstall.Script))
}

// installScriptPS Windows 安装脚本（PowerShell：irm ... | iex; Install-NodeluxAgent ...）
func (s *Server) installScriptPS(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write([]byte(agentinstall.PowerShell))
}

// locate 依次用候选 IP 查国家代码，第一个查到的为准。
func (s *Server) locate(ips ...string) string {
	if s.geo == nil {
		return ""
	}
	for _, ip := range ips {
		if c := s.geo.Country(ip); c != "" {
			return c
		}
	}
	return ""
}

// machineKey 只保存机器 ID 的哈希，不保存原值。
func machineKey(id string) string {
	id = strings.TrimSpace(id)
	if id == "" {
		return ""
	}
	h := sha256.Sum256([]byte("nodelux-machine:" + id))
	return hex.EncodeToString(h[:16])
}

// reinstalled 按机器 ID 找回重装前的节点。
// 克隆出来的服务器、同一宿主机上的容器会有相同的机器 ID：安装时探针会先停掉，
// 所以原节点如果还连着、而且来源地址或主机名不同，就是另一台机器，不能顶掉它；
// 原节点不在线时，两样都不同才算另一台：重装常常会换主机名，或者换地址，很少一起换。
func (s *Server) reinstalled(h protocol.Hello, ip string) *store.Server {
	olds, err := s.store.ServersByMachine(machineKey(h.MachineID))
	if err != nil {
		return nil
	}
	for _, v := range olds {
		ac := s.agent(v.SID)
		if ac == nil {
			if s.otherMachine(v, h, ip) {
				continue
			}
			return v
		}
		if name, _ := ac.hostname.Load().(string); ac.ip == ip && (name == "" || name == h.Hostname) {
			return v
		}
	}
	return nil
}

// otherMachine 主机名和公网地址都和这个节点上次报的不一样；没记过的当作同一台。
func (s *Server) otherMachine(v *store.Server, h protocol.Hello, ip string) bool {
	var hi hostInfo
	_ = json.Unmarshal(v.HostInfo, &hi)
	p, known := s.nodePublicIP(v.SID)
	if !known || hi.Hostname == "" || hi.Hostname == h.Hostname {
		return false
	}
	for _, a := range []string{ip, h.IPv4, h.IPv6} {
		if a != "" && (a == p.V4 || a == p.V6 || a == v.Host || a == v.IPv6) {
			return false
		}
	}
	return true
}

// agentConfigFor 下发给探针的配置：上报间隔 + 手动指定的统计网卡（后台"统计网卡"，存在 data.device）。
func (s *Server) agentConfigFor(sid string, ac *agentConn) protocol.Config {
	cf := protocol.Config{IntervalMs: 2000}
	v, err := s.store.Server(sid)
	if err == nil {
		cf.IntervalMs = s.reportSec(v) * 1000
		cf.Devices = parseDevices(v.DataString("device"))
	}
	if err == nil || errors.Is(err, store.ErrNotFound) {
		ac.intervalMs.Store(int64(cf.IntervalMs))
	}
	return cf
}

func parseDevices(raw string) []string {
	var out []string
	seen := map[string]bool{}
	for _, p := range strings.FieldsFunc(raw, func(r rune) bool { return r == ',' || r == '，' || r == ' ' || r == ';' }) {
		if p = strings.TrimSpace(p); p != "" && len(p) <= 64 && !seen[p] && len(out) < 32 {
			seen[p] = true
			out = append(out, p)
		}
	}
	return out
}

// pushAgentConfig 编辑节点后把新配置推给在线探针。
func (s *Server) pushAgentConfig(sid string) {
	defer guard(s.log, "下发探针设置")
	if ac := s.agent(sid); ac != nil {
		lack := unread()
		cf := s.agentConfigFor(sid, ac)
		if lack() { // 没读到就先不发，过一会儿再来
			time.AfterFunc(10*time.Second, func() { s.pushAgentConfig(sid) })
			return
		}
		_ = ac.Send("config", cf)
	}
}
