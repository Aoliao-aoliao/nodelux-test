// Package nq 网络质量：探测目标、分组、节点绑定、采样存储与统计。
package nq

import (
	"cmp"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"nodelux/internal/panel/store"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

func init() { store.RegisterSchema(schema) }

const schema = `
CREATE TABLE IF NOT EXISTS nq_regions (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS nq_targets (
  id TEXT PRIMARY KEY, region_id TEXT, name TEXT NOT NULL, host TEXT NOT NULL DEFAULT '', port INTEGER NOT NULL DEFAULT 0,
  description TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL DEFAULT 'all', test_type TEXT NOT NULL,
  address_family TEXT NOT NULL DEFAULT 'auto', isp TEXT, dual_parent_id TEXT, probe_config TEXT,
  public_status_key TEXT, alert_enabled INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS nq_bind (target_id TEXT NOT NULL, sid TEXT NOT NULL, PRIMARY KEY (target_id, sid)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS nq_m  (sid TEXT, tid TEXT, ts INTEGER, avg REAL, min REAL, max REAL, loss REAL, lossmax REAL, jit REAL, sent INTEGER, recv INTEGER, PRIMARY KEY (sid,tid,ts)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS nq_5m (sid TEXT, tid TEXT, ts INTEGER, avg REAL, min REAL, max REAL, loss REAL, lossmax REAL, jit REAL, sent INTEGER, recv INTEGER, PRIMARY KEY (sid,tid,ts)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS nq_h  (sid TEXT, tid TEXT, ts INTEGER, avg REAL, min REAL, max REAL, loss REAL, lossmax REAL, jit REAL, sent INTEGER, recv INTEGER, PRIMARY KEY (sid,tid,ts)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS nq_d  (sid TEXT, tid TEXT, ts INTEGER, avg REAL, min REAL, max REAL, loss REAL, lossmax REAL, jit REAL, sent INTEGER, recv INTEGER, PRIMARY KEY (sid,tid,ts)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_nq_m_ts ON nq_m(ts);
CREATE TABLE IF NOT EXISTS nq_http (tid TEXT, ts INTEGER, ok INTEGER NOT NULL DEFAULT 0, fail INTEGER NOT NULL DEFAULT 0,
  lat_sum REAL NOT NULL DEFAULT 0, lat_n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (tid, ts)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS nq_kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
`

// Region 监控分组。
type Region struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	CreatedAt   int64  `json:"created_at"`
}

// Target 监控目标。
type Target struct {
	ID              string
	RegionID        string
	Name            string
	Host            string
	Port            int
	Description     string
	Mode            string // all / online / specific
	TestType        string // tcping / ping / http
	AddressFamily   string // auto / ipv4 / ipv6
	ISP             string // telecom / unicom / mobile / other / ""
	DualParentID    string
	ProbeConfig     map[string]any // HTTP 配置
	PublicStatusKey string
	AlertEnabled    bool
	Sort            int
	CreatedAt       int64
}

// IdentityKey 去重用：同类型同地址只建一个。
func (t *Target) IdentityKey() string {
	switch t.TestType {
	case "http":
		u, _ := t.ProbeConfig["url"].(string)
		m, _ := t.ProbeConfig["method"].(string)
		if m == "" {
			m = "GET"
		}
		return "http|" + u + "|" + strings.ToUpper(m)
	case "tcping":
		return fmt.Sprintf("tcping|%s|%d", strings.ToLower(t.Host), t.Port)
	}
	return t.TestType + "|" + strings.ToLower(t.Host)
}

// Engine 网络质量的全部状态。
type Engine struct {
	db  *sql.DB
	log *slog.Logger

	mu      sync.RWMutex
	targets []*Target // 按 sort 排序
	regions []*Region
	binds   map[string][]string // target_id -> sids

	latMu  sync.RWMutex
	latest map[string]map[string]*Latest // tid -> sid -> 最近一轮
	na     map[string]map[string]string  // tid -> sid -> 不适用的原因

	hourly hourlyCache // 首页用的每小时合计
	days   httpDays    // 服务状态页用的每天合计

	interval atomic.Int64 // 探测间隔（秒），随 sched.config 更新
	unread   store.Unread
	purging  sync.Mutex // 同时只有一个在删历史

	reloading sync.Mutex  // 重新读取要排队：先读的后放进内存，会盖掉刚改的
	stale     atomic.Bool // 改完没能重新读出来，等会儿补读

	OnChange func() // 目标/配置变化时回调（面板据此重新下发任务）
}

func randID() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func New(db *sql.DB, log *slog.Logger) (*Engine, error) {
	if _, err := db.Exec(schema); err != nil {
		return nil, fmt.Errorf("nq schema: %w", err)
	}
	e := &Engine{db: db, log: log, latest: map[string]map[string]*Latest{}}
	if err := e.reload(); err != nil {
		return nil, err
	}
	return e, nil
}

func (e *Engine) changed() {
	e.forgetHourly()
	e.forgetHTTPDays()
	if err := e.reload(); err != nil {
		e.stale.Store(true)
		e.log.Error("nq reload", "err", err)
	}
	if e.OnChange != nil {
		go e.OnChange()
	}
}

// catchUp 上次改完没能重新读出来（数据库刚好断开）的，补读一次。
func (e *Engine) catchUp() {
	if e.stale.Swap(false) {
		e.changed()
	}
}

func ns(s sql.NullString) string { return s.String }

func (e *Engine) reload() error {
	e.reloading.Lock()
	defer e.reloading.Unlock()
	rows, err := e.db.Query(`SELECT id,region_id,name,host,port,description,mode,test_type,address_family,isp,dual_parent_id,probe_config,public_status_key,alert_enabled,sort,created_at FROM nq_targets ORDER BY sort, created_at, id`)
	if err != nil {
		return err
	}
	var ts []*Target
	for rows.Next() {
		var t Target
		var region, isp, dual, pc, pk sql.NullString
		var alert int
		if err := rows.Scan(&t.ID, &region, &t.Name, &t.Host, &t.Port, &t.Description, &t.Mode, &t.TestType, &t.AddressFamily, &isp, &dual, &pc, &pk, &alert, &t.Sort, &t.CreatedAt); err != nil {
			rows.Close()
			return err
		}
		t.RegionID, t.ISP, t.DualParentID, t.PublicStatusKey = ns(region), ns(isp), ns(dual), ns(pk)
		t.AlertEnabled = alert == 1
		if pc.Valid && pc.String != "" {
			_ = json.Unmarshal([]byte(pc.String), &t.ProbeConfig)
		}
		ts = append(ts, &t)
	}
	rows.Close()
	if err := rows.Err(); err != nil { // 读到一半断开：不能当成只剩前面这些
		return err
	}
	var rs []*Region
	rr, err := e.db.Query(`SELECT id,name,description,created_at FROM nq_regions ORDER BY created_at, id`)
	if err != nil {
		return err
	}
	for rr.Next() {
		var r Region
		_ = rr.Scan(&r.ID, &r.Name, &r.Description, &r.CreatedAt)
		rs = append(rs, &r)
	}
	rr.Close()
	if err := rr.Err(); err != nil {
		return err
	}
	binds := map[string][]string{}
	br, err := e.db.Query(`SELECT target_id, sid FROM nq_bind ORDER BY sid`)
	if err != nil {
		return err
	}
	for br.Next() {
		var t, s string
		_ = br.Scan(&t, &s)
		binds[t] = append(binds[t], s)
	}
	br.Close()
	if err := br.Err(); err != nil {
		return err
	}
	e.mu.Lock()
	e.targets, e.regions, e.binds = ts, rs, binds
	e.mu.Unlock()
	return nil
}

// Targets 全部目标（副本）。
func (e *Engine) Targets() []*Target {
	e.mu.RLock()
	defer e.mu.RUnlock()
	out := make([]*Target, len(e.targets))
	copy(out, e.targets)
	return out
}

func (e *Engine) Target(id string) *Target {
	e.mu.RLock()
	defer e.mu.RUnlock()
	for _, t := range e.targets {
		if t.ID == id {
			return t
		}
	}
	return nil
}

func (e *Engine) Regions() []*Region {
	e.mu.RLock()
	defer e.mu.RUnlock()
	return append([]*Region(nil), e.regions...)
}

func (e *Engine) RegionName(id string) string {
	e.mu.RLock()
	defer e.mu.RUnlock()
	for _, r := range e.regions {
		if r.ID == id {
			return r.Name
		}
	}
	return ""
}

func (e *Engine) Bindings(tid string) []string {
	e.mu.RLock()
	defer e.mu.RUnlock()
	return append([]string(nil), e.binds[tid]...)
}

// Applies 目标是否由该节点执行（不看在线状态）。
func (e *Engine) Applies(t *Target, sid string) bool {
	if t.Mode == "specific" {
		for _, s := range e.Bindings(t.ID) {
			if s == sid {
				return true
			}
		}
		return false
	}
	return true
}

// ---------- 写入 ----------

var ErrNotFound = errors.New("not found")

func nullStr(s string) any {
	if s == "" {
		return nil
	}
	return s
}

func publicKey(id string) string {
	h := sha256.Sum256([]byte("nodelux-status:" + id + ":" + randID()))
	return hex.EncodeToString(h[:])
}

// SaveTarget 新增或更新；nodeIDs 为指定节点模式下的绑定。
func (e *Engine) SaveTarget(t *Target, nodeIDs []string) error {
	return e.Apply(Change{Save: []Saved{{Target: t, Nodes: nodeIDs}}})
}

// NewID 先定好编号再存：双栈的 IPv6 那条要写 IPv4 那条的编号，分组要先有编号目标才放得进去。
func NewID() string { return randID() }

// Saved 要新增或更新的目标；Nodes 为 nil 时不改绑定。没有编号的都算新的，先定好编号的要写 New。
type Saved struct {
	Target *Target
	Nodes  []string
	New    bool
}

// Change 一次要改的东西：要么全存上，要么一点都不动。
type Change struct {
	Region *Region
	Save   []Saved
	Delete []string // 双栈的配对目标跟着一起删；配对目标这次也在 Save 里的不删，它从此自己单过
}

func (e *Engine) Apply(c Change) error {
	// 新的排在最后。要在开始写之前读：同一次里先读再写，碰上别处正在写会直接失败
	var last sql.NullInt64
	_ = e.db.QueryRow(`SELECT MAX(sort) FROM nq_targets`).Scan(&last)
	tx, err := e.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if c.Region != nil {
		if err := saveRegion(tx, c.Region); err != nil {
			return err
		}
	}
	// 编辑框里只去掉了 IPv4 那行、IPv6 那行还留着：留着的不跟着删，记录和绑定的节点都不动
	kept := map[string]bool{}
	for _, x := range c.Save {
		kept[x.Target.ID] = !x.New && x.Target.ID != ""
	}
	gone := slices.DeleteFunc(e.withPairs(c.Delete), func(id string) bool { return kept[id] && !slices.Contains(c.Delete, id) })
	if err := deleteTargets(tx, gone); err != nil {
		return err
	}
	for _, x := range c.Save {
		if x.Target.DualParentID != "" && slices.Contains(gone, x.Target.DualParentID) {
			x.Target.DualParentID = ""
		}
		if x.New || x.Target.ID == "" {
			last.Int64++
			x.Target.ID = cmp.Or(x.Target.ID, randID())
			x.Target.CreatedAt, x.Target.Sort = time.Now().Unix(), int(last.Int64)
		}
		if err := saveTarget(tx, x.Target, x.Nodes); err != nil {
			return err
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	e.latMu.Lock()
	for _, x := range gone {
		delete(e.latest, x)
	}
	e.latMu.Unlock()
	e.changed()
	if len(gone) > 0 {
		go e.purge()
	}
	return nil
}

func saveTarget(tx *sql.Tx, t *Target, nodeIDs []string) error {
	if t.TestType == "http" && t.PublicStatusKey == "" {
		t.PublicStatusKey = publicKey(t.ID)
	}
	var pc any
	if t.ProbeConfig != nil {
		b, _ := json.Marshal(t.ProbeConfig)
		pc = string(b)
	}
	_, err := tx.Exec(`INSERT INTO nq_targets(id,region_id,name,host,port,description,mode,test_type,address_family,isp,dual_parent_id,probe_config,public_status_key,alert_enabled,sort,created_at)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET region_id=excluded.region_id,name=excluded.name,host=excluded.host,port=excluded.port,
		description=excluded.description,mode=excluded.mode,test_type=excluded.test_type,address_family=excluded.address_family,
		isp=excluded.isp,dual_parent_id=excluded.dual_parent_id,probe_config=excluded.probe_config,public_status_key=excluded.public_status_key,
		alert_enabled=excluded.alert_enabled,sort=excluded.sort`,
		t.ID, nullStr(t.RegionID), t.Name, t.Host, t.Port, t.Description, t.Mode, t.TestType, t.AddressFamily, nullStr(t.ISP),
		nullStr(t.DualParentID), pc, nullStr(t.PublicStatusKey), boolInt(t.AlertEnabled), t.Sort, t.CreatedAt)
	if err != nil {
		return err
	}
	if nodeIDs != nil {
		if _, err := tx.Exec(`DELETE FROM nq_bind WHERE target_id=?`, t.ID); err != nil {
			return err
		}
		for _, s := range nodeIDs {
			if _, err := tx.Exec(`INSERT OR IGNORE INTO nq_bind(target_id,sid) VALUES(?,?)`, t.ID, s); err != nil {
				return err
			}
		}
	}
	return nil
}

func boolInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

// DeleteTarget 删除目标（双栈的配对目标一起删）。历史数据在后台慢慢删：节点多时要删几十秒，等它删完的话反向代理会先报超时。
func (e *Engine) DeleteTarget(id string) error { return e.Apply(Change{Delete: []string{id}}) }

// withPairs 这些目标，加上它们双栈的配对目标。
func (e *Engine) withPairs(ids []string) []string {
	out := slices.Clone(ids)
	for _, t := range e.Targets() {
		if t.DualParentID != "" && slices.Contains(ids, t.DualParentID) && !slices.Contains(ids, t.ID) {
			out = append(out, t.ID)
		}
	}
	return out
}

func deleteTargets(tx *sql.Tx, ids []string) error {
	for _, x := range ids {
		for _, q := range []string{`DELETE FROM nq_targets WHERE id=?`, `DELETE FROM nq_bind WHERE target_id=?`} {
			if _, err := tx.Exec(q, x); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(`INSERT INTO nq_kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, purgeKey+x, "1"); err != nil {
			return err
		}
	}
	return nil
}

const purgeKey = "purge." // 后面是目标编号：历史还没删完的

// purge 删掉已删除的目标留下的历史。中途重启了，启动后接着删。
func (e *Engine) purge() {
	e.purging.Lock()
	defer e.purging.Unlock()
	rows, err := e.db.Query(`SELECT k FROM nq_kv WHERE k LIKE ?`, purgeKey+"%")
	if err != nil {
		e.log.Warn("nq purge", "err", err)
		return
	}
	var ks []string
	for rows.Next() {
		var k string
		if rows.Scan(&k) == nil {
			ks = append(ks, k)
		}
	}
	rows.Close()
	for _, k := range ks {
		id := strings.TrimPrefix(k, purgeKey)
		_, err := e.db.Exec(`DELETE FROM nq_http WHERE tid=?`, id)
		for _, g := range []Gran{GranM, Gran5m, GranH, GranD} {
			if err == nil {
				err = store.DeleteBy(e.db, g.Table, id)
			}
		}
		if err == nil {
			_, err = e.db.Exec(`DELETE FROM nq_kv WHERE k=?`, k)
		}
		if err != nil {
			e.log.Warn("nq purge", "err", err)
			return
		}
	}
}

// ErrAllNodes 目标由全部节点探测，不能单独增减某个节点。
var ErrAllNodes = errors.New("target applies to all nodes")

// Bind 给「指定节点」的目标加上或去掉一个节点（双栈的配对目标一起改）。
func (e *Engine) Bind(tid, sid string, on bool) ([]string, error) {
	t := e.Target(tid)
	if t == nil {
		return nil, ErrNotFound
	}
	if t.Mode != "specific" {
		return nil, ErrAllNodes
	}
	q := `DELETE FROM nq_bind WHERE target_id=? AND sid=?`
	if on {
		q = `INSERT OR IGNORE INTO nq_bind(target_id,sid) VALUES(?,?)`
	}
	for _, x := range e.Targets() {
		if x.ID != tid && x.DualParentID != tid {
			continue
		}
		if _, err := e.db.Exec(q, x.ID, sid); err != nil {
			return nil, err
		}
	}
	e.changed()
	return append([]string{}, e.Bindings(tid)...), nil
}

// SetOrder 按给定 id 顺序重排。
func (e *Engine) SetOrder(ids []string) error {
	tx, err := e.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for i, id := range ids {
		if _, err := tx.Exec(`UPDATE nq_targets SET sort=? WHERE id=?`, i, id); err != nil {
			return err
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	e.changed()
	return nil
}

func (e *Engine) SaveRegion(r *Region) error { return e.Apply(Change{Region: r}) }

func saveRegion(tx *sql.Tx, r *Region) error {
	if r.ID == "" {
		r.ID = randID()
	}
	if r.CreatedAt == 0 {
		r.CreatedAt = time.Now().Unix()
	}
	_, err := tx.Exec(`INSERT INTO nq_regions(id,name,description,created_at) VALUES(?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET name=excluded.name, description=excluded.description`, r.ID, r.Name, r.Description, r.CreatedAt)
	return err
}

// DeleteRegion 删除分组，组内目标变为未分组。
func (e *Engine) DeleteRegion(id string) error {
	if _, err := e.db.Exec(`DELETE FROM nq_regions WHERE id=?`, id); err != nil {
		return err
	}
	_, err := e.db.Exec(`UPDATE nq_targets SET region_id=NULL WHERE region_id=?`, id)
	e.changed()
	return err
}

// RegionByName 找同名分组，没有就新建。
func (e *Engine) RegionByName(name string) (*Region, error) {
	for _, r := range e.Regions() {
		if r.Name == name {
			return r, nil
		}
	}
	r := &Region{Name: name}
	return r, e.SaveRegion(r)
}

// ForgetNode 删除节点时清掉它的绑定和采样。
func (e *Engine) ForgetNode(sid string) {
	for _, q := range []string{`DELETE FROM nq_bind WHERE sid=?`, `DELETE FROM nq_m WHERE sid=?`, `DELETE FROM nq_5m WHERE sid=?`, `DELETE FROM nq_h WHERE sid=?`, `DELETE FROM nq_d WHERE sid=?`} {
		_, _ = e.db.Exec(q, sid)
	}
	e.latMu.Lock()
	for _, m := range e.latest {
		delete(m, sid)
	}
	e.latMu.Unlock()
	e.changed()
}

// ---------- 设置（JSON 存 nq_kv） ----------

func (e *Engine) GetKV(k string, dst any) bool {
	var v string
	if err := e.db.QueryRow(`SELECT v FROM nq_kv WHERE k=?`, k).Scan(&v); err != nil {
		if !errors.Is(err, sql.ErrNoRows) {
			e.unread.Mark(k)
		}
		return false
	}
	return json.Unmarshal([]byte(v), dst) == nil
}

func (e *Engine) SetKV(k string, v any) error {
	if err := e.unread.Check(k); err != nil {
		return err
	}
	b, _ := json.Marshal(v)
	err := store.Again(func() error { // 整项覆盖，做两遍结果一样：说不准有没有存上的再存一遍，存上了下面才会让调度重新读
		_, err := e.db.Exec(`INSERT INTO nq_kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, k, string(b))
		return err
	})
	if err == nil && k == "sched.config" {
		e.interval.Store(0) // 下次用到时重新读
	}
	if err == nil && e.OnChange != nil && strings.HasPrefix(k, "sched.") {
		go e.OnChange()
	}
	return err
}

// DropKV 删掉几项存着的内容。
func (e *Engine) DropKV(ks ...string) error {
	for _, k := range ks {
		if err := store.Again(func() error {
			_, err := e.db.Exec(`DELETE FROM nq_kv WHERE k=?`, k)
			return err
		}); err != nil {
			return err
		}
	}
	return nil
}

// Schedule 探测调度参数。
type Schedule struct {
	IntervalSec     int `json:"intervalSec"`
	ProbeCount      int `json:"probeCount"`
	ProbeTimeoutSec int `json:"probeTimeoutSec"`
	ProbeIntervalMs int `json:"probeIntervalMs"`
}

func (e *Engine) Schedule() Schedule {
	s := Schedule{IntervalSec: 60, ProbeCount: 8, ProbeTimeoutSec: 5, ProbeIntervalMs: 200}
	e.GetKV("sched.config", &s)
	if e.unread.Check("sched.config") == nil { // 没读出来时不记，下次再读
		e.interval.Store(int64(s.IntervalSec))
	}
	return s
}

// Interval 当前的探测间隔（秒）。
func (e *Engine) Interval() int64 {
	if v := e.interval.Load(); v > 0 {
		return v
	}
	return int64(max(1, e.Schedule().IntervalSec))
}

// FreshSec 多久以内的结果算「最近的」：探测间隔调大后也要跟着放宽，不然每轮之间都会显示成过期。
func (e *Engine) FreshSec() int64 { return max(180, 2*e.Interval()+30) }

// Concurrency 并发保护。
type Concurrency struct {
	MaxTests   int `json:"max_concurrent_tests"`
	MaxPerNode int `json:"max_concurrent_per_node"`
}

func (e *Engine) Concurrency() Concurrency {
	c := Concurrency{MaxTests: 200, MaxPerNode: 15}
	e.GetKV("sched.concurrency", &c)
	return c
}
