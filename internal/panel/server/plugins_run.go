package server

// 第三方插件运行：每个插件一个 Node 进程（pluginsdk/worker.js），面板与它按行交换 JSON 报文（协议 2）。
//   状态：disabled 已停用 / starting 启动中 / enabled 运行中 / stopping 停用中 / pending-approval 待批准 / failed 运行失败（failure：start / stop / exit / limit）。
//   资源：V8 堆上限 = resources.memoryMb；堆外内存上限 max(64 MB, 2 × memoryMb)；同步代码连续 60 秒不让出会被停。
//   Node 运行环境：优先 data/runtime/node，其次系统 PATH 里的 node（≥ 26）；都没有时自动下载官方 Node 26 到 data/runtime/node。
//   隔离：Node 自带的权限模型（--permission）：插件进程只能读自己的包，不能写文件、联网、起进程或线程；其余能力都经面板按清单权限放行。
//         要 26 以上，是因为更早的版本管不住联网。

import (
	"bufio"
	"context"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"nodelux/internal/panel/store"
)

//go:embed pluginsdk/*
var pluginSDK embed.FS

var pluginDDL = []string{
	`CREATE TABLE IF NOT EXISTS plugin_pkgs(id TEXT PRIMARY KEY, version TEXT NOT NULL, source TEXT NOT NULL, install_from TEXT NOT NULL DEFAULT '',
		dev_dir TEXT NOT NULL DEFAULT '', digest TEXT NOT NULL DEFAULT '', enabled INTEGER NOT NULL DEFAULT 0, approved TEXT NOT NULL DEFAULT '[]',
		data_version INTEGER NOT NULL DEFAULT 1, flags INTEGER NOT NULL DEFAULT 0, installed_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS plugin_settings(plugin TEXT PRIMARY KEY, value TEXT NOT NULL, revision INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS plugin_kv(plugin TEXT NOT NULL, coll TEXT NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL, version INTEGER NOT NULL,
		sid TEXT NOT NULL DEFAULT '', bytes INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(plugin, coll, k))`,
	`CREATE INDEX IF NOT EXISTS plugin_kv_sid ON plugin_kv(sid)`,
	`CREATE TABLE IF NOT EXISTS plugin_secrets(plugin TEXT NOT NULL, name TEXT NOT NULL, enc TEXT NOT NULL, last4 TEXT NOT NULL, updated_at INTEGER NOT NULL,
		PRIMARY KEY(plugin, name))`,
}

func init() { store.RegisterSchema(pluginDDL...) }

const settingPluginDevMode = "plugins.devMode"

// plugPrev 加在插件编号前面：升级时旧版的目录、迁移前留的那份数据都这样记。插件编号不能以 . 开头，不会撞上。
const plugPrev = ".prev-"

type plugRec struct {
	ID, Version, Source, From, DevDir, Digest string
	Enabled                                   bool
	Approved                                  []string
	DataVer                                   int
	flags                                     int // 1 = 站长手动开关过
	InstalledAt, UpdatedAt                    int64
	m                                         *pmManifest

	State, Failure, Err string
	Revoked             string
	ran                 bool // 这一版启动成功过
	dbWait              bool // 这次没启动成是数据库的问题（boot 里写，再启动时清掉），不是这一版坏了：升级时不因为它退回旧版，见 finishUpgrade
}

func (r *plugRec) dev() bool { return r.Source == "dev" }

func (r *plugRec) approved() bool {
	if !r.m.approvalRequired() {
		return true
	}
	want := r.m.grants()
	have := map[string]bool{}
	for _, g := range r.Approved {
		have[g] = true
	}
	for _, g := range want {
		if isHighGrant(g) && !have[g] {
			return false
		}
	}
	return true
}

type plugMgr struct {
	s           *Server
	mu          sync.Mutex
	recs        map[string]*plugRec
	broken      map[string]string
	procs       map[string]*plugProc
	launching   map[string]bool // 正在起进程，防止同时起两个
	pkgMu       sync.Mutex      // 安装 / 卸载串行
	restoreMu   sync.Mutex      // 查有没有留底、换回来，要连着做完，见 restoreData
	preApproved map[string][]string
	usage       map[string]*plugUsage
	nodeMu      sync.Mutex
	nodeBin     string
	nodeErr     string
	nodeBusy    bool
	devSeen     map[string]string // 开发包目录指纹（热更新）
	devErrs     map[string]string // 开发目录的加载错误
	retries     map[string]*plugRetry
	stopAll     atomic.Bool
	unread      atomic.Bool // 已装的插件还没从数据库里读出来
}

func (s *Server) plugins() *plugMgr {
	s.plugOnce.Do(func() {
		s.plug = &plugMgr{s: s, recs: map[string]*plugRec{}, broken: map[string]string{}, procs: map[string]*plugProc{}, launching: map[string]bool{},
			preApproved: map[string][]string{}, usage: map[string]*plugUsage{}, devSeen: map[string]string{}, devErrs: map[string]string{}, retries: map[string]*plugRetry{}}
	})
	return s.plug
}

func (p *plugMgr) dataDir() string         { return filepath.Join(p.s.cfg.DataDir, "plugins") }
func (p *plugMgr) pkgDir(id string) string { return filepath.Join(p.dataDir(), id) }

// prevDir 升级时旧版先挪到这里，新版启动成功后再删
func (p *plugMgr) prevDir(id string) string { return filepath.Join(p.dataDir(), plugPrev+id) }
func (p *plugMgr) devRoot() string          { return filepath.Join(p.s.cfg.DataDir, "dev-plugins") }

// readDevMode 开发者模式开没开。err 不是空就是没读到，不能当成关着
func (p *plugMgr) readDevMode() (on bool, err error) {
	_, err = p.s.store.GetSetting(settingPluginDevMode, &on)
	return
}

const devOffText = "开发者模式已关闭，开发包不运行"

// needDevMode 装、开开发包之前看开发者模式：关着的回 off 这句，没读到的照实说
func (p *plugMgr) needDevMode(off string) error {
	on, err := p.readDevMode()
	if err != nil {
		return errPlugRead
	}
	if !on {
		return &pmError{Code: "PLUGIN_DEV_MODE_OFF", Message: off, Status: 409}
	}
	return nil
}

// load 启动时读出已装的插件；没读全就返回错误，什么都不动
func (p *plugMgr) load() error {
	p.pkgMu.Lock()
	defer p.pkgMu.Unlock()
	_ = os.MkdirAll(p.dataDir(), 0o755)
	list, err := p.readPkgs()
	p.unread.Store(err != nil)
	if err != nil {
		p.s.log.Error("plugins load", "err", err)
		return err
	}
	p.restoreLeft()
	have := map[string]bool{}
	var lost []*plugRec
	p.mu.Lock()
	for _, r := range list {
		have[r.ID] = true
		// 升级时换目录换到一半断电的：新版还没放上去，旧版在留着的那个目录里，先换回来
		if _, err := os.Stat(p.pkgDir(r.ID)); os.IsNotExist(err) {
			_ = os.Rename(p.prevDir(r.ID), p.pkgDir(r.ID))
		}
		m, err := p.readInstalled(r.ID, r.Source)
		if err != nil && r.Source == "bundled" {
			if m, err = p.restoreBundled(r); err == nil {
				p.s.log.Info("随附插件的文件不在了，已重新解压", "source", "plugin:"+r.ID, "version", r.Version)
			}
		}
		if err != nil {
			r.Err = err.Error()
			p.broken[r.ID] = r.Err
			if r.Enabled {
				lost = append(lost, r)
			}
			continue
		}
		r.m = m
		r.Version = m.Version // 以文件为准：退回旧版时，安装信息可能没存进去
		r.State = "disabled"
		p.recs[r.ID] = r
	}
	p.mu.Unlock()
	for _, r := range lost {
		p.s.log.Warn("插件无法加载："+r.Err, "source", "plugin:"+r.ID)
		p.s.pluginStatusAlert(r.ID, r.ID, "插件「"+r.ID+"」没有运行："+r.Err)
	}
	p.s.dropPluginRules(func(id string) bool { return !have[id] && p.get(id) == nil })
	// 中途升级失败留下的临时目录清掉。升级还没做完就重启的不清：新版启动成功之前旧版留着，接着等结果
	ents, _ := os.ReadDir(p.dataDir())
	for _, e := range ents {
		if !strings.HasPrefix(e.Name(), ".") {
			continue
		}
		if id, ok := strings.CutPrefix(e.Name(), plugPrev); ok {
			if rec := p.get(id); rec != nil {
				if old := p.pendingOld(rec); old != nil {
					go p.watchUpgrade(rec, old)
					continue
				}
			}
		}
		_ = os.RemoveAll(filepath.Join(p.dataDir(), e.Name()))
	}
	return nil
}

// readPkgs 读出全部安装记录。少读到一条都算没读出来：没读到的会被当成已经卸载，通知规则会跟着删掉
func (p *plugMgr) readPkgs() ([]*plugRec, error) {
	rows, err := p.s.store.DB.Query(`SELECT id,version,source,install_from,dev_dir,digest,enabled,approved,data_version,flags,installed_at,updated_at FROM plugin_pkgs`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var list []*plugRec
	for rows.Next() {
		r := &plugRec{}
		var en int
		var appr string
		if err := rows.Scan(&r.ID, &r.Version, &r.Source, &r.From, &r.DevDir, &r.Digest, &en, &appr, &r.DataVer, &r.flags, &r.InstalledAt, &r.UpdatedAt); err != nil {
			return nil, err
		}
		r.Enabled = en == 1
		_ = json.Unmarshal([]byte(appr), &r.Approved)
		list = append(list, r)
	}
	return list, rows.Err()
}

func (p *plugMgr) readInstalled(id, source string) (*pmManifest, error) {
	dir := p.pkgDir(id)
	if _, err := os.Stat(dir); os.IsNotExist(err) {
		return nil, errors.New("插件文件不在了（备份里只有设置和数据，没有插件文件）。重新安装这个插件就能恢复，设置和数据都还在")
	}
	files, err := readDirPkg(dir)
	if err != nil {
		return nil, fmt.Errorf("插件目录缺失或损坏：%v", err)
	}
	return parseManifest(files, "", source != "dev")
}

// restoreBundled 随附插件的文件没了（换机器、只恢复了数据库）：从面板里重新解压，开关、批准和数据照旧
func (p *plugMgr) restoreBundled(r *plugRec) (*pmManifest, error) {
	files := bundledPkgs()[r.ID]
	if files == nil {
		return nil, errors.New("插件文件不在了，面板里也没有附带这个插件")
	}
	m, err := parseManifest(files, "", true)
	if err != nil {
		return nil, err
	}
	dir := p.pkgDir(r.ID)
	_ = os.RemoveAll(dir)
	if err := writePkg(dir, files); err != nil {
		_ = os.RemoveAll(dir)
		return nil, fmt.Errorf("重新解压插件失败：%w", err)
	}
	r.Version, r.Digest = m.Version, files.digest()
	return m, p.save(r)
}

// save 存安装记录。已经有记录的不动数据版本：那个数只在新版启动成功时改（见 commitData）。
// 面板这边记着的可能是旧的（存的那一刻数据库正好断开、没读到），照它写回去的话，转好的数据下次启动会被再转一遍。
func (p *plugMgr) save(r *plugRec) error {
	appr, _ := json.Marshal(nonNil(r.Approved))
	en := 0
	if r.Enabled {
		en = 1
	}
	// 整行覆盖，做两遍结果一样：提交那一刻连接断开、说不准有没有存上的再存一遍（见 store.Again）。
	// 不然装插件时会按没存上把文件换回旧版，记录其实已经是新版的话，两边就对不上了。
	// 要写的值先取出来：两遍写的是同一份，不会第二遍写进去一半新一半旧
	args := []any{r.ID, r.Version, r.Source, r.From, r.DevDir, r.Digest, en, string(appr), r.DataVer, r.flags, r.InstalledAt, r.UpdatedAt}
	return store.Again(func() error {
		_, err := p.s.store.DB.Exec(`INSERT INTO plugin_pkgs(id,version,source,install_from,dev_dir,digest,enabled,approved,data_version,flags,installed_at,updated_at)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET version=excluded.version, source=excluded.source, install_from=excluded.install_from,
		dev_dir=excluded.dev_dir, digest=excluded.digest, enabled=excluded.enabled, approved=excluded.approved,
		flags=excluded.flags, updated_at=excluded.updated_at`, args...)
		return err
	})
}

// saveSwitch 只存开关和批准。数据版本不能一起写：插件可能正在启动，那边刚存的会被盖回去
func (p *plugMgr) saveSwitch(r plugRec) error {
	appr, _ := json.Marshal(nonNil(r.Approved))
	return store.Again(func() error { // 改成同样的值，做两遍结果一样
		_, err := p.s.store.DB.Exec(`UPDATE plugin_pkgs SET enabled=?, approved=?, flags=?, updated_at=? WHERE id=?`, boolInt(r.Enabled), string(appr), r.flags, r.UpdatedAt, r.ID)
		return err
	})
}

func (p *plugMgr) get(id string) *plugRec {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.recs[id]
}

func (p *plugMgr) list() []*plugRec {
	p.mu.Lock()
	defer p.mu.Unlock()
	out := make([]*plugRec, 0, len(p.recs))
	for _, r := range p.recs {
		out = append(out, r)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].InstalledAt < out[j].InstalledAt })
	return out
}

// running 正在运行的插件（工具、接口、通知用）
func (p *plugMgr) running(id string) (*plugRec, *plugProc) {
	p.mu.Lock()
	defer p.mu.Unlock()
	r := p.recs[id]
	if r == nil || r.State != "enabled" {
		return r, nil
	}
	return r, p.procs[id]
}

// shouldRun 站长开着、批准了、开发包要开发者模式
func (p *plugMgr) blockReason(r *plugRec) (state, msg string) {
	if !r.Enabled {
		return "disabled", ""
	}
	if r.Revoked != "" {
		return "disabled", "插件已被官方撤回：" + r.Revoked
	}
	if r.dev() { // 没读到的先放过去：当成关着就停了，数据库好了也不会自己起来。插件自己的代码跑起来之前，boot 里还会再看一次
		if on, err := p.readDevMode(); err == nil && !on {
			return "disabled", devOffText
		}
	}
	if !r.approved() {
		return "pending-approval", ""
	}
	if e := r.m.Engines["nodelux"]; e != "" {
		if okE, _ := engineOK(e, NodeluxCompat); !okE {
			return "failed", "主控版本不满足插件要求（" + e + "）"
		}
	}
	return "", ""
}

// startAll 主控启动后把开着的插件拉起来
func (p *plugMgr) startAll() {
	for _, r := range p.list() {
		p.apply(r.ID)
	}
}

// apply 按开关与批准状态让插件运行或停下；返回最新状态
func (p *plugMgr) apply(id string) *plugRec {
	r := p.get(id)
	if r == nil {
		return nil
	}
	st, msg := p.blockReason(r)
	if st != "" {
		p.stop(id, "disabled")
		p.mu.Lock()
		r.State = st
		r.Err = msg
		r.dbWait = false // 这回不是数据库的问题了
		if st == "failed" {
			r.Failure = "start"
		} else {
			r.Failure = ""
		}
		p.mu.Unlock()
		return r
	}
	p.mu.Lock()
	running := p.procs[id] != nil
	p.mu.Unlock()
	if !running {
		p.start(id)
	}
	return p.get(id)
}

func (p *plugMgr) setState(id, state, failure, msg string) {
	p.mu.Lock()
	if r := p.recs[id]; r != nil {
		r.State, r.Failure, r.Err, r.dbWait = state, failure, msg, false
	}
	p.mu.Unlock()
}

// ---------- Node 运行环境 ----------

const nodeWaitMsg = "正在下载插件运行环境（Node.js），稍后自动启动"

var nodeVerRe = regexp.MustCompile(`^v(\d+)\.`)

func nodeVersionOK(bin string) bool {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, bin, "--version").Output()
	if err != nil {
		return false
	}
	m := nodeVerRe.FindStringSubmatch(strings.TrimSpace(string(out)))
	if m == nil {
		return false
	}
	v, _ := strconv.Atoi(m[1])
	return v >= 26
}

// nodePath 找可用的 node；找不到时后台下载，返回原因
func (p *plugMgr) nodePath() (string, string) {
	p.nodeMu.Lock()
	defer p.nodeMu.Unlock()
	if p.nodeBin != "" {
		return p.nodeBin, ""
	}
	cands := []string{os.Getenv("NODELUX_NODE"), filepath.Join(p.s.cfg.DataDir, "runtime", "node", "bin", "node")}
	if lp, err := exec.LookPath("node"); err == nil {
		cands = append(cands, lp)
	}
	for _, c := range cands {
		if c != "" && nodeVersionOK(c) {
			p.nodeBin = c
			return c, ""
		}
	}
	if p.nodeBusy {
		return "", nodeWaitMsg
	}
	if p.nodeErr != "" {
		return "", p.nodeErr
	}
	p.nodeBusy = true
	go p.downloadNode()
	return "", nodeWaitMsg
}

// ---------- 进程 ----------

var monoBase = time.Now()

// monoMs 面板启动以来的毫秒数，改系统时间不受影响
func monoMs() int64 { return time.Since(monoBase).Milliseconds() }

type plugProc struct {
	id       string
	gen      int
	cmd      *exec.Cmd
	w        io.WriteCloser
	wmu      sync.Mutex
	pmu      sync.Mutex
	pending  map[int]chan plugRes
	cancels  map[int]context.CancelFunc
	nextID   int
	ready    chan struct{}
	done     chan struct{}
	born     int64 // monoMs，下同
	lastBeat atomic.Int64
	heap     atomic.Int64
	external atomic.Int64
	rss      atomic.Int64
	fatal    atomic.Value // string
	limitMsg atomic.Value // string
	timers   map[string]*plugTimer
	tmu      sync.Mutex
	cpuPrev  [2]int64     // ticks, 时间戳毫秒
	cpuPct   atomic.Int64 // 百分比 × 10
	exiting  atomic.Bool
	again    atomic.Bool // 没启动成是因为数据库：过一会儿自动再试
	memMb    int

	dataMu sync.RWMutex // 插件读写自己的数据时读锁；留底、还原时写锁
	kept   bool         // 迁移前留了一份数据，还没确认新版能用
	gone   bool         // 进程已经退出，不再收它的数据
}

type plugRes struct {
	Result json.RawMessage
	Err    *wireErr
}

type wireErr struct {
	Code    string `json:"code"`
	Message string `json:"message"`
	Details any    `json:"details,omitempty"`
}

func (e *wireErr) Error() string { return e.Message }

type plugMsg struct {
	T       string          `json:"t"`
	ID      int             `json:"id,omitempty"`
	Gen     int             `json:"gen"`
	Method  string          `json:"method,omitempty"`
	Params  json.RawMessage `json:"params,omitempty"`
	Result  json.RawMessage `json:"result,omitempty"`
	Error   *wireErr        `json:"error,omitempty"`
	Name    string          `json:"name,omitempty"`
	Data    any             `json:"data,omitempty"`
	Kind    string          `json:"kind,omitempty"`
	Message string          `json:"message,omitempty"`
	Heap    int64           `json:"heapUsed,omitempty"`
	Ext     int64           `json:"external,omitempty"`
	RSS     int64           `json:"rss,omitempty"`
}

var plugGen atomic.Int64

func (pp *plugProc) send(m plugMsg) error {
	b, err := json.Marshal(m)
	if err != nil {
		return err
	}
	pp.wmu.Lock()
	defer pp.wmu.Unlock()
	_, err = pp.w.Write(append(b, '\n'))
	return err
}

// request 面板→插件的请求
func (pp *plugProc) request(ctx context.Context, method string, params any, timeout time.Duration) (json.RawMessage, error) {
	pb, err := json.Marshal(params)
	if err != nil {
		return nil, err
	}
	if len(pb) > 1<<20 {
		return nil, &wireErr{Code: "PLUGIN_MESSAGE_TOO_LARGE", Message: "请求超过 1 MiB"}
	}
	ch := make(chan plugRes, 1)
	pp.pmu.Lock()
	pp.nextID++
	id := pp.nextID
	pp.pending[id] = ch
	pp.pmu.Unlock()
	defer func() {
		pp.pmu.Lock()
		delete(pp.pending, id)
		pp.pmu.Unlock()
	}()
	if err := pp.send(plugMsg{T: "req", ID: id, Gen: pp.gen, Method: method, Params: pb}); err != nil {
		return nil, &wireErr{Code: "PLUGIN_CHANNEL_CLOSED", Message: "插件进程已退出"}
	}
	t := time.NewTimer(timeout)
	defer t.Stop()
	select {
	case r := <-ch:
		if r.Err != nil {
			return nil, r.Err
		}
		return r.Result, nil
	case <-t.C:
		_ = pp.send(plugMsg{T: "cancel", ID: id, Gen: pp.gen})
		return nil, &wireErr{Code: "PLUGIN_TIMEOUT", Message: fmt.Sprintf("插件 %d 秒内没有响应", int(timeout.Seconds()))}
	case <-ctx.Done():
		_ = pp.send(plugMsg{T: "cancel", ID: id, Gen: pp.gen})
		return nil, &wireErr{Code: "PLUGIN_CANCELED", Message: "已取消"}
	case <-pp.done:
		return nil, &wireErr{Code: "PLUGIN_CHANNEL_CLOSED", Message: "插件进程已退出"}
	}
}

func (pp *plugProc) emit(name string, data any) {
	_ = pp.send(plugMsg{T: "evt", Gen: pp.gen, Name: name, Data: data})
}

// start 启动插件进程并调用 start(ctx)
func (p *plugMgr) start(id string) {
	p.mu.Lock()
	r := p.recs[id]
	if r == nil || p.procs[id] != nil || p.launching[id] || p.stopAll.Load() {
		p.mu.Unlock()
		return
	}
	p.launching[id] = true
	p.mu.Unlock()
	defer func() {
		p.mu.Lock()
		delete(p.launching, id)
		p.mu.Unlock()
	}()
	node, why := p.nodePath()
	if node == "" {
		p.setState(id, "failed", "start", why)
		return
	}
	p.setState(id, "starting", "", "")
	dir := p.pkgDir(id)
	gen := int(plugGen.Add(1))
	worker := filepath.Join(p.s.cfg.DataDir, "runtime", "plugin-worker.js")
	if err := p.writeWorker(worker); err != nil {
		p.setState(id, "failed", "start", "写入插件运行器失败："+err.Error())
		return
	}
	// 权限按真实路径核对：数据目录可能是相对路径或软链接
	dir, worker = realPath(dir), realPath(worker)
	boot, _ := json.Marshal(map[string]any{"id": id, "dir": dir, "main": r.m.Main, "gen": gen})
	mem := r.m.memoryMb()
	hr, hw, err := os.Pipe() // 面板 → 插件
	if err != nil {
		p.setState(id, "failed", "start", err.Error())
		return
	}
	pr, pw, err := os.Pipe() // 插件 → 面板
	if err != nil {
		hr.Close()
		hw.Close()
		p.setState(id, "failed", "start", err.Error())
		return
	}
	cmd := exec.Command(node, "--max-old-space-size="+strconv.Itoa(mem), "--disable-proto=throw",
		"--permission", "--allow-fs-read="+worker, "--allow-fs-read="+dir, worker)
	cmd.Dir = dir
	cmd.Env = []string{"NLX_PLUGIN=" + string(boot), "PATH=/usr/bin:/bin", "LANG=C.UTF-8", "TZ=UTC", "NODE_ENV=production", "HOME=" + dir}
	cmd.ExtraFiles = []*os.File{hr, pw}
	stdout, _ := cmd.StdoutPipe()
	stderr, _ := cmd.StderrPipe()
	setPdeathsig(cmd)
	if err := cmd.Start(); err != nil {
		hr.Close()
		hw.Close()
		pr.Close()
		pw.Close()
		p.setState(id, "failed", "start", "启动 Node 失败："+err.Error())
		return
	}
	hr.Close()
	pw.Close()
	pp := &plugProc{id: id, gen: gen, cmd: cmd, w: hw, pending: map[int]chan plugRes{}, cancels: map[int]context.CancelFunc{},
		ready: make(chan struct{}), done: make(chan struct{}), timers: map[string]*plugTimer{}, memMb: mem, born: monoMs()}
	pp.lastBeat.Store(pp.born)
	p.mu.Lock()
	p.procs[id] = pp
	p.mu.Unlock()
	go p.pipeLog(id, stdout, "info")
	go p.pipeLog(id, stderr, "warn")
	go p.readLoop(pp, pr)
	go p.watch(pp)
	go func() {
		err := cmd.Wait()
		hw.Close()
		p.onExit(pp, err) // 先收尾再通知：等着的人（升级、重试）马上会起新进程，不能让旧进程的收尾盖掉新状态
		close(pp.done)
	}()
	go p.boot(r, pp)
}

func realPath(p string) string {
	if a, err := filepath.Abs(p); err == nil {
		p = a
	}
	if r, err := filepath.EvalSymlinks(p); err == nil {
		p = r
	}
	return p
}

func (p *plugMgr) writeWorker(path string) error {
	b, err := pluginSDK.ReadFile("pluginsdk/worker.js")
	if err != nil {
		return err
	}
	if old, err := os.ReadFile(path); err == nil && string(old) == string(b) {
		return nil
	}
	_ = os.MkdirAll(filepath.Dir(path), 0o755)
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

// boot 握手 → 数据迁移 → start(ctx)。迁移前先留一份数据，启动成功才算数；中间任何一步没成，进程退出时还原（见 onExit）
func (p *plugMgr) boot(r *plugRec, pp *plugProc) {
	defer guard(p.s.log, "插件 boot")
	fail := func(msg string) {
		p.mu.Lock()
		if p.procs[pp.id] == pp && r.State == "starting" { // 已经被停用、换掉的，状态由那边写
			r.State, r.Failure, r.Err = "failed", "start", msg
			r.dbWait = pp.again.Load() // 和状态一起写：升级那边一看到「失败」，就要知道是不是数据库的问题
		}
		p.mu.Unlock()
		p.kill(pp)
	}
	dbFail := func(what string, err error) { // 数据库的问题过一会儿自己会好，不是插件坏了
		if err == errPlugGone { // 进程自己退出了，原因由 onExit 写
			return
		}
		pp.again.Store(true)
		why := store.WhyNot(err)
		if why == "" {
			why = dbDownText
		}
		fail(what + "：" + why)
	}
	select {
	case <-pp.ready:
	case <-pp.done:
		return
	case <-time.After(15 * time.Second):
		fail("插件运行器 15 秒内没有就绪")
		return
	}
	if err := p.restoreData(pp.id); err != nil {
		what := "上次升级没做完，数据还没有还原"
		if plugDBErr(err) { // 有没有留底都没读到
			what = "没有启动"
		}
		dbFail(what, err)
		return
	}
	ctx := context.Background()
	// 数据是第几版以数据库里记的为准：上次存这个数时数据库正好断开的话，分不清存没存上，按没存上再迁移一遍会把数据弄坏
	saved, err := p.savedDataVer(pp.id)
	if err != nil {
		dbFail("没有启动", err)
		return
	}
	if r.dev() { // 前面没读到开发者模式开没开也放过来了（见 blockReason）；到这里插件自己的代码还没跑
		on, err := p.readDevMode()
		if err != nil {
			dbFail("没有启动", err)
			return
		}
		if !on {
			fail(devOffText)
			return
		}
	}
	p.mu.Lock()
	if saved > 0 {
		r.DataVer = saved
	}
	from := r.DataVer
	p.mu.Unlock()
	want := r.m.dataVersion()
	if from != want {
		res, err := pp.request(ctx, "plugin.inspect", map[string]any{}, 15*time.Second)
		if err != nil {
			fail(err.Error())
			return
		}
		var ins struct {
			HasMigrate bool `json:"hasMigrate"`
		}
		_ = json.Unmarshal(res, &ins)
		has, err := p.hasData(pp.id)
		if err == nil {
			err = p.keepData(pp)
		}
		if err != nil {
			dbFail("升级前没能留一份数据", err)
			return
		}
		if has {
			if !ins.HasMigrate {
				fail(fmt.Sprintf("数据版本从 %d 变为 %d，但插件没有提供 migrate", from, want))
				return
			}
			if _, err := pp.request(ctx, "plugin.migrate", map[string]any{"from": from, "to": want}, 5*time.Minute); err != nil {
				pp.again.Store(plugDBErr(err))
				fail("数据迁移失败：" + err.Error())
				return
			}
		}
	}
	if _, err := pp.request(ctx, "plugin.start", map[string]any{}, 15*time.Second); err != nil {
		msg := err.Error()
		var we *wireErr
		if errors.As(err, &we) && we.Code == "PLUGIN_TIMEOUT" {
			msg = "start 15 秒内没有返回"
		}
		pp.again.Store(plugDBErr(err))
		fail(msg)
		return
	}
	if from != want {
		if err := p.commitData(pp, r, want); err != nil {
			dbFail("数据升级好了，但没有存进去", err)
			return
		}
	}
	p.mu.Lock()
	r.ran = true
	if p.procs[pp.id] == pp && r.State == "starting" {
		r.State, r.Failure, r.Err = "enabled", "", ""
	}
	p.mu.Unlock()
	p.s.log.Info("插件已启动", "source", "plugin:"+pp.id, "version", r.Version)
	p.s.rulesChanged()
}

// savedDataVer 数据库里记的数据版本；没有安装记录是 0。
func (p *plugMgr) savedDataVer(id string) (int, error) {
	v := 0
	_, err := plugRead(p.s.store.DB.QueryRow(`SELECT data_version FROM plugin_pkgs WHERE id=?`, id).Scan(&v))
	return v, err
}

func (p *plugMgr) hasData(id string) (bool, error) {
	var n int
	_, err := plugRead(p.s.store.DB.QueryRow(`SELECT COUNT(*) FROM plugin_kv WHERE plugin=?`, id).Scan(&n))
	return n > 0, err
}

// ---------- 升级时留底、还原 ----------

// plugDataTables 插件自己的数据都在这三张表里
var plugDataTables = []string{"plugin_kv", "plugin_secrets", "plugin_settings"}

var errPlugGone = &wireErr{Code: "PLUGIN_CHANNEL_CLOSED", Message: "插件进程已退出"}

type plugStmt struct {
	q    string
	args []any
}

// inTx 几句一起提交：要么都做完，要么都没做
func (p *plugMgr) inTx(list ...plugStmt) error {
	tx, err := p.s.store.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, x := range list {
		if _, err := tx.Exec(x.q, x.args...); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// inTxAgain 同 inTx；提交那一刻连接断开、说不准有没有做成的，整个再做一遍（见 store.Again）。
// 只能用在做两遍结果一样的几句上（按插件删）。还原留底那种先删后挪的不行：第二遍会把刚挪回来的删掉。
func (p *plugMgr) inTxAgain(list ...plugStmt) error {
	return store.Again(func() error { return p.inTx(list...) })
}

func dropPlugData(id string) (list []plugStmt) {
	for _, t := range plugDataTables {
		list = append(list, plugStmt{`DELETE FROM ` + t + ` WHERE plugin=?`, []any{id}})
	}
	return
}

// keepData 迁移前把插件的数据留一份。有没有留，看设置表里那一行：插件没存过设置的，补一行修订号为 0 的
func (p *plugMgr) keepData(pp *plugProc) error {
	pp.dataMu.Lock()
	defer pp.dataMu.Unlock()
	if pp.gone {
		return errPlugGone
	}
	prev, two := plugPrev+pp.id, []any{plugPrev + pp.id, pp.id}
	err := p.inTx(append(dropPlugData(prev),
		plugStmt{`INSERT INTO plugin_kv(plugin,coll,k,v,version,sid,bytes,updated_at) SELECT CAST(? AS TEXT),coll,k,v,version,sid,bytes,updated_at FROM plugin_kv WHERE plugin=?`, two},
		plugStmt{`INSERT INTO plugin_secrets(plugin,name,enc,last4,updated_at) SELECT CAST(? AS TEXT),name,enc,last4,updated_at FROM plugin_secrets WHERE plugin=?`, two},
		plugStmt{`INSERT INTO plugin_settings(plugin,value,revision,updated_at) SELECT CAST(? AS TEXT),value,revision,updated_at FROM plugin_settings WHERE plugin=?`, two},
		plugStmt{`INSERT OR IGNORE INTO plugin_settings(plugin,value,revision,updated_at) VALUES(?,'{}',0,0)`, []any{prev}})...)
	pp.kept = err == nil
	return err
}

// commitData 新版启动成功：记下数据版本、删掉留的那份。两样要一起提交，只做成一样的话，下次启动会把迁移过的数据再迁移一遍
func (p *plugMgr) commitData(pp *plugProc, r *plugRec, ver int) error {
	pp.dataMu.Lock()
	defer pp.dataMu.Unlock()
	if pp.gone {
		return errPlugGone
	}
	if err := p.inTx(append(dropPlugData(plugPrev+pp.id), plugStmt{`UPDATE plugin_pkgs SET data_version=? WHERE id=?`, []any{ver, pp.id}})...); err != nil {
		// 提交那一刻数据库正好断开，分不清存没存上：再看一眼，存上了就算数
		if saved, e := p.savedDataVer(pp.id); e != nil || saved != ver {
			return err
		}
	}
	pp.kept = false
	p.mu.Lock()
	r.DataVer = ver
	p.mu.Unlock()
	return nil
}

// restoreData 留过一份的，换回那一份；没留过的不动。
// 进程退出、重新启动、清空数据可能同时要还原：都查到有留底的话，后一个会把前一个刚换回来的删掉，所以要排队。
func (p *plugMgr) restoreData(id string) error {
	p.restoreMu.Lock()
	defer p.restoreMu.Unlock()
	prev, rev := plugPrev+id, 0
	if found, err := plugRead(p.s.store.DB.QueryRow(`SELECT revision FROM plugin_settings WHERE plugin=?`, prev).Scan(&rev)); !found {
		return err
	}
	list := dropPlugData(id)
	for _, t := range plugDataTables {
		list = append(list, plugStmt{`UPDATE ` + t + ` SET plugin=? WHERE plugin=?`, []any{id, prev}})
	}
	if rev == 0 { // 原来就没存过设置
		list = append(list, plugStmt{`DELETE FROM plugin_settings WHERE plugin=?`, []any{id}})
	}
	return p.inTx(list...)
}

// restoreLeft 升级到一半面板断电、被强行关掉的，启动时补上还原。这次没成的，那个插件启动前还会再试
func (p *plugMgr) restoreLeft() {
	rows, err := p.s.store.DB.Query(`SELECT plugin FROM plugin_settings WHERE plugin LIKE ?`, plugPrev+"%")
	if err != nil {
		return
	}
	var ids []string
	for rows.Next() {
		var k string
		if rows.Scan(&k) == nil {
			ids = append(ids, strings.TrimPrefix(k, plugPrev))
		}
	}
	rows.Close()
	for _, id := range ids {
		if err := p.restoreData(id); err != nil {
			p.s.log.Warn("插件数据没能还原到升级前："+whyText(err), "source", "plugin:"+id)
		}
	}
}

// plugDBErr 插件报的错是不是因为读不到数据库
func plugDBErr(err error) bool {
	var we *wireErr
	return errors.As(err, &we) && we.Code == plugDBDown
}

func (p *plugMgr) readLoop(pp *plugProc, rd io.ReadCloser) {
	defer guard(p.s.log, "插件 readLoop")
	defer rd.Close()
	sc := bufio.NewScanner(rd)
	sc.Buffer(make([]byte, 64<<10), 2<<20)
	readyOnce := sync.Once{}
	for sc.Scan() {
		line := sc.Bytes()
		var m plugMsg
		if json.Unmarshal(line, &m) != nil {
			continue
		}
		pp.lastBeat.Store(monoMs())
		switch m.T {
		case "__ready__":
			readyOnce.Do(func() { close(pp.ready) })
		case "__mem__":
			pp.heap.Store(m.Heap)
			pp.external.Store(m.Ext)
			pp.rss.Store(m.RSS)
		case "__fatal__":
			pp.fatal.Store(m.Message)
		case "res":
			if m.Gen != pp.gen {
				continue
			}
			pp.pmu.Lock()
			ch := pp.pending[m.ID]
			pp.pmu.Unlock()
			if ch != nil {
				select {
				case ch <- plugRes{Result: m.Result, Err: m.Error}:
				default: // 同一个编号重复应答：只认第一次
				}
			}
		case "req":
			if m.Gen != pp.gen {
				continue
			}
			p.countCall(pp.id, m.Method, len(line))
			go p.serveReq(pp, m)
		case "cancel":
			pp.pmu.Lock()
			if c := pp.cancels[m.ID]; c != nil {
				c()
			}
			pp.pmu.Unlock()
		}
	}
}

// serveReq 插件→面板的能力调用
func (p *plugMgr) serveReq(pp *plugProc, m plugMsg) {
	defer guard(p.s.log, "插件 serveReq")
	ctx, cancel := context.WithTimeout(context.Background(), 40*time.Second)
	pp.pmu.Lock()
	pp.cancels[m.ID] = cancel
	pp.pmu.Unlock()
	defer func() {
		cancel()
		pp.pmu.Lock()
		delete(pp.cancels, m.ID)
		pp.pmu.Unlock()
	}()
	var params map[string]any
	if len(m.Params) > 0 {
		_ = json.Unmarshal(m.Params, &params)
	}
	if params == nil {
		params = map[string]any{}
	}
	res, err := p.hostCall(ctx, pp, m.Method, params)
	out := plugMsg{T: "res", ID: m.ID, Gen: pp.gen}
	if err != nil {
		var we *wireErr
		if !errors.As(err, &we) {
			we = &wireErr{Code: "PLUGIN_INTERNAL_ERROR", Message: err.Error()}
		}
		out.Error = we
	} else {
		b, merr := json.Marshal(res)
		if merr != nil || len(b) > 1<<20 {
			out.Error = &wireErr{Code: "PLUGIN_MESSAGE_TOO_LARGE", Message: "结果超过 1 MiB，请分页"}
		} else {
			out.Result = b
		}
	}
	_ = pp.send(out)
}

func (p *plugMgr) pipeLog(id string, rd io.ReadCloser, level string) {
	defer guard(p.s.log, "插件 pipeLog")
	br := bufio.NewReaderSize(rd, 16<<10)
	for {
		b, more, err := br.ReadLine()
		line := strings.TrimSpace(string(b))
		for more && err == nil { // 太长的一行只留开头，剩下的也要读掉：不读的话管道塞满，插件会卡在打印上，后面的日志也全没了
			_, more, err = br.ReadLine()
		}
		if line != "" {
			if strings.Contains(line, "heap out of memory") || strings.Contains(line, "Reached heap limit") {
				p.mu.Lock()
				if pp := p.procs[id]; pp != nil {
					pp.limitMsg.Store("内存超过上限（" + strconv.Itoa(pp.memMb) + " MB）")
				}
				p.mu.Unlock()
			}
			p.pluginLog(id, level, cutUTF8(line, 2000), nil)
		}
		if err != nil {
			return
		}
	}
}

// watch 内存、卡死与 CPU 监控
func (p *plugMgr) watch(pp *plugProc) {
	defer guard(p.s.log, "插件 watch")
	t := time.NewTicker(2 * time.Second)
	defer t.Stop()
	extCap := int64(max(64, 2*pp.memMb)) << 20
	last := monoMs()
	for {
		select {
		case <-pp.done:
			return
		case <-t.C:
		}
		now := monoMs()
		if now-last > 10_000 { // 整台机器停过（虚拟机暂停、休眠）：不算插件卡死，重新计时
			pp.lastBeat.Store(now)
		}
		last = now
		if pp.exiting.Load() {
			continue
		}
		if now-pp.lastBeat.Load() > 60_000 {
			pp.limitMsg.Store("同步代码连续 60 秒不让出，已被停止")
			p.kill(pp)
			continue
		}
		if pp.external.Load() > extCap {
			pp.limitMsg.Store(fmt.Sprintf("堆外内存超过上限（%d MB）", extCap>>20))
			p.kill(pp)
			continue
		}
		p.sampleCPU(pp)
	}
}

func (p *plugMgr) sampleCPU(pp *plugProc) {
	if runtime.GOOS != "linux" || pp.cmd.Process == nil {
		return
	}
	b, err := os.ReadFile(fmt.Sprintf("/proc/%d/stat", pp.cmd.Process.Pid))
	if err != nil {
		return
	}
	s := string(b)
	i := strings.LastIndexByte(s, ')')
	if i < 0 {
		return
	}
	f := strings.Fields(s[i+1:])
	if len(f) < 15 {
		return
	}
	ut, _ := strconv.ParseInt(f[11], 10, 64)
	st, _ := strconv.ParseInt(f[12], 10, 64)
	ticks := ut + st
	now := time.Now().UnixMilli()
	if pp.cpuPrev[1] > 0 && now > pp.cpuPrev[1] {
		// 时钟节拍按 100Hz 算
		pct := float64(ticks-pp.cpuPrev[0]) * 10 / float64(now-pp.cpuPrev[1]) * 100
		pp.cpuPct.Store(int64(pct * 10))
	}
	pp.cpuPrev = [2]int64{ticks, now}
	if rss := readRSS(pp.cmd.Process.Pid); rss > 0 {
		pp.rss.Store(rss)
	}
}

func readRSS(pid int) int64 {
	b, err := os.ReadFile(fmt.Sprintf("/proc/%d/status", pid))
	if err != nil {
		return 0
	}
	for _, ln := range strings.Split(string(b), "\n") {
		if strings.HasPrefix(ln, "VmRSS:") {
			f := strings.Fields(ln)
			if len(f) >= 2 {
				kb, _ := strconv.ParseInt(f[1], 10, 64)
				return kb << 10
			}
		}
	}
	return 0
}

func (p *plugMgr) kill(pp *plugProc) {
	pp.exiting.Store(true)
	if pp.cmd.Process != nil {
		_ = pp.cmd.Process.Kill()
	}
}

// onExit 进程退出：主动停的回到 disabled，否则进失败态
func (p *plugMgr) onExit(pp *plugProc, err error) {
	pp.tmu.Lock()
	for _, t := range pp.timers {
		t.Stop()
	}
	pp.timers = map[string]*plugTimer{}
	pp.tmu.Unlock()
	pp.dataMu.Lock() // 等它最后几次读写做完；之后再来的不收，免得写进还原好的数据里
	pp.gone = true
	kept := pp.kept
	pp.dataMu.Unlock()
	if kept { // 要赶在从 procs 里拿掉之前：等着它停下来的人，马上会用旧版起新进程
		if err := p.restoreData(pp.id); err != nil {
			p.s.log.Warn("插件数据没能还原到升级前，下次启动时再试："+whyText(err), "source", "plugin:"+pp.id)
		}
	}
	p.mu.Lock()
	if p.procs[pp.id] == pp {
		delete(p.procs, pp.id)
	}
	r := p.recs[pp.id]
	p.mu.Unlock()
	if r == nil {
		return
	}
	lm, _ := pp.limitMsg.Load().(string)
	fm, _ := pp.fatal.Load().(string)
	p.mu.Lock()
	switch {
	case lm != "":
		r.State, r.Failure, r.Err = "failed", "limit", lm
	case r.State == "stopping" || r.State == "disabled":
		r.State, r.Failure, r.Err = "disabled", "", ""
	case r.State == "failed":
		// 启动失败已写明原因
	case r.State == "starting":
		r.State, r.Failure = "failed", "start"
		r.Err = firstNonEmpty(fm, exitText(err))
	default:
		r.State, r.Failure = "failed", "exit"
		r.Err = firstNonEmpty(fm, exitText(err))
	}
	st := r.State
	p.mu.Unlock()
	if st == "failed" {
		again := p.retryLater(pp, r)
		p.mu.Lock()
		msg, rt := r.Err, p.retries[pp.id]
		tell := !again || rt != nil && rt.n == len(plugRetryWaits)+1 // 数据库的问题会一直试下去：几档都试过还不行时也说一声，只说一次
		p.mu.Unlock()
		p.s.log.Warn("插件运行失败："+msg, "source", "plugin:"+pp.id)
		if tell {
			p.s.pluginStatusAlert(r.ID, r.m.Name, p.unavailable(r))
		}
	}
	p.s.rulesChanged()
}

// plugRetry 插件异常退出后的自动重启
type plugRetry struct {
	n  int  // 连着重启了几次
	db bool // 上一次没启动成是数据库的问题
	t  *time.Timer
}

// plugRetryWaits 每次自动重启前等多久；都试过还不行就停下，等人来处理。
// 数据库的问题不停：什么时候好说不准，好了插件就该自己起来，不用人再去开关一次。一直按最后一档隔着试
var plugRetryWaits = []time.Duration{10 * time.Second, time.Minute, 5 * time.Minute}

// plugRetryNote retryLater 加在失败原因后面的那句「，10 秒后自动重启」。升级退回旧版时不会再重启这一版，原因里要去掉这句
var plugRetryNote = regexp.MustCompile(`，(\d+ (秒|分钟)|数据库恢复)后自动重启$`)

// retryLater 运行中异常退出的插件，过一会儿自动重启。返回 false 表示不会再自动重启
func (p *plugMgr) retryLater(pp *plugProc, r *plugRec) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.stopAll.Load() {
		return true // 面板正在关停
	}
	rt, db := p.retries[pp.id], pp.again.Load()
	if !r.Enabled || rt == nil && r.Failure == "start" && !db { // 刚开启就起不来，多半是插件或设置有问题，重启没用
		return false
	}
	if rt == nil || rt.db && !db || monoMs()-pp.born > 10*60_000 { // 好好跑过十分钟的、数据库好了这回是插件自己起不来的，重新从头数
		rt = &plugRetry{}
		p.retries[pp.id] = rt
	}
	rt.db = db
	if rt.n >= len(plugRetryWaits) && !db {
		delete(p.retries, pp.id)
		r.Err += fmt.Sprintf("（自动重启 %d 次仍失败）", rt.n)
		return false
	}
	wait := plugRetryWaits[min(rt.n, len(plugRetryWaits)-1)]
	rt.n++
	txt := fmt.Sprintf("%d 秒", int(wait.Seconds()))
	if wait >= time.Minute {
		txt = fmt.Sprintf("%d 分钟", int(wait.Minutes()))
	}
	r.Err += "，" + txt + "后自动重启"
	rt.t = time.AfterFunc(wait, func() {
		defer guard(p.s.log, "插件自动重启")
		p.mu.Lock()
		cur := p.recs[pp.id]
		due := p.retries[pp.id] == rt && cur != nil && cur.State == "failed"
		p.mu.Unlock()
		if !due {
			return
		}
		if db && p.s.store.DB.QueryRow(`SELECT COUNT(*) FROM settings WHERE k=''`).Scan(new(int)) != nil {
			// 数据库还是读不了：不去起进程，隔一会儿看一眼，好了马上起
			p.mu.Lock()
			if p.retries[pp.id] == rt {
				cur.Err = plugRetryNote.ReplaceAllString(cur.Err, "") + "，数据库恢复后自动重启"
				rt.t.Reset(plugRetryWaits[0])
			}
			p.mu.Unlock()
			return
		}
		p.apply(pp.id)
	})
	return true
}

// dropRetry 有人来处理了（开关、升级、卸载）：取消等着的自动重启。调用时已持有 p.mu
func (p *plugMgr) dropRetry(id string) {
	if rt := p.retries[id]; rt != nil {
		rt.t.Stop()
		delete(p.retries, id)
	}
}

func exitText(err error) string {
	if err == nil {
		return "插件进程意外退出"
	}
	var ee *exec.ExitError
	if errors.As(err, &ee) {
		if ws, ok := ee.Sys().(syscall.WaitStatus); ok && ws.Signaled() {
			return "插件进程被信号 " + ws.Signal().String() + " 终止"
		}
		return fmt.Sprintf("插件进程退出（代码 %d）", ee.ExitCode())
	}
	return "插件进程退出：" + err.Error()
}

// stop 调 stop(ctx) 后结束进程；reason：disabled / shutdown / upgrade / retry
func (p *plugMgr) stop(id, reason string) {
	p.mu.Lock()
	p.dropRetry(id)
	pp := p.procs[id]
	r := p.recs[id]
	if pp != nil && r != nil {
		r.State = "stopping"
	}
	p.mu.Unlock()
	if pp == nil {
		return
	}
	pp.tmu.Lock()
	for _, t := range pp.timers {
		t.Stop()
	}
	pp.timers = map[string]*plugTimer{}
	pp.tmu.Unlock()
	stopErr := ""
	wait := 10 * time.Second
	if reason == "shutdown" {
		wait = 4 * time.Second // 面板要退出了：容器一般只等 10 秒
	}
	select {
	case <-pp.ready:
		if _, err := pp.request(context.Background(), "plugin.stop", map[string]any{"reason": reason}, wait); err != nil {
			stopErr = err.Error()
		}
	default:
	}
	pp.exiting.Store(true)
	_ = pp.w.Close() // 不等写锁：插件卡住时可能有人正堵在写上，关掉管道才能放开
	select {
	case <-pp.done:
	case <-time.After(3 * time.Second):
		p.kill(pp)
		<-pp.done
	}
	p.mu.Lock()
	if r != nil {
		if stopErr != "" && reason == "disabled" {
			r.State, r.Failure, r.Err = "disabled", "", ""
			p.s.log.Warn("插件 stop 出错："+stopErr, "source", "plugin:"+id)
		} else if r.State == "stopping" {
			r.State, r.Failure, r.Err = "disabled", "", ""
		}
	}
	p.mu.Unlock()
}

// shutdown 主控关停
func (p *plugMgr) shutdown() {
	p.stopAll.Store(true)
	var wg sync.WaitGroup
	for _, r := range p.list() {
		wg.Add(1)
		go func(id string) {
			defer wg.Done()
			p.stop(id, "shutdown")
		}(r.ID)
	}
	wg.Wait()
}

// ---------- 定时器 ----------

type plugTimer struct {
	t    *time.Ticker
	quit chan struct{}
}

func (t *plugTimer) Stop() {
	t.t.Stop()
	close(t.quit)
}

func (p *plugMgr) timerEvery(pp *plugProc, name string, ms float64) error {
	if ms < 1000 || ms > 7*24*3600*1000 {
		return &wireErr{Code: "PLUGIN_TIMERS_INVALID", Message: "定时间隔要在 1 秒到 7 天之间"}
	}
	if name == "" || len(name) > 120 {
		return &wireErr{Code: "PLUGIN_TIMERS_INVALID", Message: "定时器名字不能为空，不超过 120 字"}
	}
	pp.tmu.Lock()
	defer pp.tmu.Unlock()
	if old := pp.timers[name]; old != nil {
		old.Stop()
	} else if len(pp.timers) >= 8 {
		return &wireErr{Code: "PLUGIN_TIMERS_LIMIT", Message: "每个插件最多 8 个定时器"}
	}
	t := &plugTimer{t: time.NewTicker(time.Duration(ms) * time.Millisecond), quit: make(chan struct{})}
	pp.timers[name] = t
	go func() {
		for {
			select {
			case <-pp.done:
				return
			case <-t.quit:
				return
			case <-t.t.C:
				p.countEvent(pp.id)
				pp.emit("timer", map[string]any{"name": name})
			}
		}
	}()
	return nil
}

func (p *plugMgr) timerClear(pp *plugProc, name string) {
	pp.tmu.Lock()
	defer pp.tmu.Unlock()
	if t := pp.timers[name]; t != nil {
		t.Stop()
		delete(pp.timers, name)
	}
}

// broadcast 给有对应权限的运行中插件发事件
func (p *plugMgr) broadcast(perm, name string, data any) {
	p.mu.Lock()
	var targets []*plugProc
	for id, pp := range p.procs {
		if r := p.recs[id]; r != nil && r.State == "enabled" && (perm == "" || r.m.has(perm)) {
			targets = append(targets, pp)
		}
	}
	p.mu.Unlock()
	for _, pp := range targets {
		p.countEvent(pp.id)
		pp.emit(name, data)
	}
}

// ---------- 用量统计（近 1 小时，按分钟分桶） ----------

type plugUsage struct {
	buckets [60]struct {
		min                   int64
		calls, bytes, fetches int
		events                int
		methods               map[string]int
	}
}

func (p *plugMgr) bucket(id string) *struct {
	min                   int64
	calls, bytes, fetches int
	events                int
	methods               map[string]int
} {
	u := p.usage[id]
	if u == nil {
		u = &plugUsage{}
		p.usage[id] = u
	}
	now := time.Now().Unix() / 60
	b := &u.buckets[now%60]
	if b.min != now {
		b.min, b.calls, b.bytes, b.fetches, b.events, b.methods = now, 0, 0, 0, 0, map[string]int{}
	}
	return b
}

func (p *plugMgr) countCall(id, method string, n int) {
	p.mu.Lock()
	b := p.bucket(id)
	b.calls++
	b.bytes += n
	b.methods[method]++
	if method == "net.fetch" {
		b.fetches++
	}
	p.mu.Unlock()
}

func (p *plugMgr) countEvent(id string) {
	p.mu.Lock()
	p.bucket(id).events++
	p.mu.Unlock()
}

func (p *plugMgr) hourUsage(id string) map[string]any {
	p.mu.Lock()
	defer p.mu.Unlock()
	out := map[string]any{"calls": 0, "bytes": 0, "fetches": 0, "events": 0, "methods": []any{}}
	u := p.usage[id]
	if u == nil {
		return out
	}
	now := time.Now().Unix() / 60
	calls, bytes, fetches, events := 0, 0, 0, 0
	methods := map[string]int{}
	for _, b := range u.buckets {
		if b.min > now-60 {
			calls += b.calls
			bytes += b.bytes
			fetches += b.fetches
			events += b.events
			for k, v := range b.methods {
				methods[k] += v
			}
		}
	}
	ml := []any{}
	keys := make([]string, 0, len(methods))
	for k := range methods {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool { return methods[keys[i]] > methods[keys[j]] })
	for _, k := range keys {
		ml = append(ml, map[string]any{"method": k, "count": methods[k]})
	}
	return map[string]any{"calls": calls, "bytes": bytes, "fetches": fetches, "events": events, "methods": ml}
}

// ---------- 日志 ----------

var plugLogMu sync.Mutex
var plugLogWin = map[string][2]int64{} // 插件 → [分钟, 条数]

func (p *plugMgr) pluginLog(id, level, msg string, meta any) {
	plugLogMu.Lock()
	now := time.Now().Unix() / 60
	w := plugLogWin[id]
	if w[0] != now {
		w = [2]int64{now, 0}
	}
	w[1]++
	plugLogWin[id] = w
	plugLogMu.Unlock()
	if w[1] > 120 {
		return
	}
	attrs := []any{"source", "plugin:" + id}
	if meta != nil {
		if b, err := json.Marshal(meta); err == nil {
			attrs = append(attrs, "meta", cutUTF8(string(b), 2000))
		}
	}
	msg = cutUTF8(msg, 2000)
	switch level {
	case "error":
		p.s.log.Error(msg, attrs...)
	case "warn":
		p.s.log.Warn(msg, attrs...)
	case "debug":
		p.s.log.Debug(msg, attrs...)
	default:
		p.s.log.Info(msg, attrs...)
	}
}

// ---------- 存储清理 ----------

// housekeep 每 6 小时：按 retentionDays 清旧记录
func (p *plugMgr) housekeep(ctx context.Context) {
	t := time.NewTicker(6 * time.Hour)
	defer t.Stop()
	for {
		for _, r := range p.list() {
			if d := r.m.Data.RetentionDays; d > 0 {
				cut := time.Now().Add(-time.Duration(d) * 24 * time.Hour).UnixMilli()
				_, _ = p.s.store.DB.Exec(`DELETE FROM plugin_kv WHERE plugin=? AND updated_at<?`, r.ID, cut)
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

// nodeRemoved 节点删除：连带删掉带 sid 的记录，并通知插件
func (s *Server) pluginNodeRemoved(sid string) {
	_, _ = s.store.DB.Exec(`DELETE FROM plugin_kv WHERE sid=?`, sid)
	s.plugins().broadcast("nodes:read", "nodes.removed", map[string]any{"sid": sid})
}

func (s *Server) pluginNodeUpdated(sid string) {
	s.plugins().broadcast("nodes:read", "nodes.updated", map[string]any{"sid": sid})
}

// RunPlugins 主控启动后运行插件；ctx 结束时停掉全部插件
func (s *Server) RunPlugins(ctx context.Context) {
	p := s.plugins()
	for p.load() != nil { // 面板刚启动、数据库还连不上：过一会儿再读，不能当成一个插件都没装
		select {
		case <-ctx.Done():
			return
		case <-time.After(10 * time.Second):
		}
	}
	go p.housekeep(ctx)
	go p.devLoop(ctx)
	p.startAll()
	<-ctx.Done()
	p.shutdown()
}
