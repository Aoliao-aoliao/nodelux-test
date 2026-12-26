// Package store 负责数据库（默认 SQLite）。
package store

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	_ "modernc.org/sqlite"
)

type Store struct {
	DB   *sql.DB
	Kind string // sqlite / postgresql
	Dir  string

	pg     PGConfig // 打开时连的是哪个 PostgreSQL
	unread Unread
}

// Unread 记住刚才没读出来的设置，短时间内不让写。很多地方是「读出来、改一点、写回去」；PostgreSQL 重启、连接断开时，
// 当时那一次查询会失败，紧接着写回来的是拿空的改的，会把原来的内容冲掉。
type Unread struct{ m sync.Map }

func (u *Unread) Mark(k string) { u.m.Store(k, time.Now()) }

func (u *Unread) Check(k string) error {
	if at, ok := u.m.Load(k); ok && time.Since(at.(time.Time)) < 5*time.Second {
		return errors.New("数据库刚才断开过，这次没有保存，请稍后再试")
	}
	return nil
}

// IsPG 当前是否用 PostgreSQL。
func (s *Store) IsPG() bool { return s.Kind == KindPG }

var ErrNotFound = errors.New("not found")

const schema = `
CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS groups (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, top INTEGER NOT NULL DEFAULT 0,
  is_default INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS servers (
  sid TEXT PRIMARY KEY, name TEXT NOT NULL, status INTEGER NOT NULL DEFAULT 1,
  top INTEGER NOT NULL DEFAULT 0, expire_time INTEGER NOT NULL DEFAULT 0,
  group_ids TEXT NOT NULL DEFAULT '["default"]', tags TEXT NOT NULL DEFAULT '[]',
  location_code TEXT NOT NULL DEFAULT '', api_key TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT 'unix', notes TEXT NOT NULL DEFAULT '',
  host TEXT NOT NULL DEFAULT '', ipv6 TEXT NOT NULL DEFAULT '',
  traffic_limit INTEGER NOT NULL DEFAULT 0, traffic_reset_day INTEGER NOT NULL DEFAULT 1,
  agent_version TEXT NOT NULL DEFAULT '', host_info TEXT NOT NULL DEFAULT '{}',
  last_online INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, csrf TEXT NOT NULL, created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL, ip TEXT NOT NULL DEFAULT '', ua TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS enrollments (
  id TEXT PRIMARY KEY, token TEXT NOT NULL UNIQUE, target_sid TEXT NOT NULL DEFAULT '',
  group_id TEXT NOT NULL DEFAULT 'default', expires_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS enrollment_nodes (
  enrollment_id TEXT NOT NULL, sid TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (enrollment_id, sid));
INSERT OR IGNORE INTO groups (id, name, top, is_default) VALUES ('default', '默认分组', 0, 1);
`

func Open(dir string) (*Store, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	_ = os.Chmod(dir, 0o700)
	if err := CheckDBConfig(dir); err != nil {
		return nil, err
	}
	if Mode(dir) == KindPG {
		return openPG(dir)
	}
	db, err := OpenSQLiteRaw(filepath.Join(dir, "nodelux.db"), true)
	if err != nil {
		return nil, err
	}
	if err := InitSchema(db); err != nil {
		db.Close()
		return nil, err
	}
	hashOldSessions(db)
	for _, f := range []string{"nodelux.db", "nodelux.db-wal", "nodelux.db-shm"} {
		_ = os.Chmod(filepath.Join(dir, f), 0o600)
	}
	return &Store{DB: db, Kind: KindSQLite, Dir: dir}, nil
}

// openPG 连 PostgreSQL：连不上会重试 60 秒（数据库可能比面板晚启动）。
func openPG(dir string) (*Store, error) {
	p, _ := ActivePG(dir)
	if err := p.Validate(); err != nil {
		return nil, fmt.Errorf("已设置使用 PostgreSQL，但连接信息不完整：%w", err)
	}
	db, err := OpenPGRaw(p, true)
	if err != nil {
		return nil, err
	}
	var perr error
	for i := 0; i < 30; i++ {
		if perr = db.Ping(); perr == nil {
			break
		}
		if i == 0 { // 马上说明在等什么，不然要干等一分钟才看得到原因
			fmt.Fprintf(os.Stderr, "连不上 PostgreSQL（%s:%d）：%v。先重试 1 分钟\n", p.Host, p.Port, friendlyPGErr(perr))
		}
		time.Sleep(2 * time.Second)
	}
	if perr != nil {
		db.Close()
		return nil, fmt.Errorf("连接 PostgreSQL（%s:%d）失败：%w", p.Host, p.Port, friendlyPGErr(perr))
	}
	if err := InitSchema(db); err != nil {
		db.Close()
		return nil, err
	}
	hashOldSessions(db)
	return &Store{DB: db, Kind: KindPG, Dir: dir, pg: p}, nil
}

// InUse 面板现在连着的 PostgreSQL。存了新的连接信息、还没重启时，ActivePG 给的已经是另一个库，备份和切换要读的是现在这个；
// 库没变、只改了账号密码的用新的，不然连不上。
func (s *Store) InUse() PGConfig {
	if p, _ := ActivePG(s.Dir); p.Host == s.pg.Host && p.Port == s.pg.Port && p.Database == s.pg.Database {
		return p
	}
	return s.pg
}

var (
	regMu    sync.Mutex
	registry []string
	addCols  [][3]string
)

// RegisterColumn 给已经发布过的表加一列；没有这一列的旧库在打开时补上。
func RegisterColumn(table, column, def string) {
	regMu.Lock()
	addCols = append(addCols, [3]string{table, column, def})
	regMu.Unlock()
}

// RegisterSchema 各模块登记自己的建表语句（SQLite 写法），换库复制数据时先在新库建好全部表。
func RegisterSchema(stmts ...string) {
	regMu.Lock()
	registry = append(registry, stmts...)
	regMu.Unlock()
}

// InitSchema 在一个库上建好全部表（基础表 + 迁移 + 各模块登记的表）。
func InitSchema(db *sql.DB) error {
	if _, err := db.Exec(schema); err != nil {
		return fmt.Errorf("migrate: %w", err)
	}
	if err := migrate(db); err != nil {
		return fmt.Errorf("migrate: %w", err)
	}
	regMu.Lock()
	list, cols := append([]string{}, registry...), append([][3]string{}, addCols...)
	regMu.Unlock()
	for _, q := range list {
		if _, err := db.Exec(q); err != nil {
			return fmt.Errorf("schema: %w", err)
		}
	}
	for _, c := range cols {
		if rows, err := db.Query(`SELECT ` + c[1] + ` FROM ` + c[0] + ` LIMIT 1`); err == nil {
			rows.Close()
			continue
		}
		if _, err := db.Exec(`ALTER TABLE ` + c[0] + ` ADD COLUMN ` + c[1] + ` ` + c[2]); err != nil {
			return fmt.Errorf("schema: %w", err)
		}
	}
	return nil
}

// SchemaVersion 当前程序的数据版本（迁移条数）。
func SchemaVersion() int { return len(migrations) }

// migrations 按顺序执行，已执行的版本记在 settings.schema_version。新的只能加在最后，插在中间会让老库错位、面板起不来。
var migrations = []string{
	`ALTER TABLE servers ADD COLUMN machine_id TEXT NOT NULL DEFAULT ''`,
	`CREATE INDEX IF NOT EXISTS idx_servers_machine ON servers(machine_id)`,
	`CREATE UNIQUE INDEX IF NOT EXISTS idx_servers_api_key ON servers(api_key) WHERE api_key <> ''`,
	`CREATE TABLE IF NOT EXISTS merchants (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
	  admin_url TEXT NOT NULL DEFAULT '', aff_url TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL DEFAULT 0)`,
	`CREATE TABLE IF NOT EXISTS notify_rules (id TEXT PRIMARY KEY, body TEXT NOT NULL, created_at INTEGER NOT NULL DEFAULT 0)`,
	`CREATE TABLE IF NOT EXISTS notify_events (id TEXT PRIMARY KEY, rule_id TEXT NOT NULL DEFAULT '', target_key TEXT NOT NULL DEFAULT '',
	  phase TEXT NOT NULL, severity TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT 'other', title TEXT NOT NULL DEFAULT '',
	  body TEXT NOT NULL DEFAULT '', node TEXT NOT NULL DEFAULT '', mount TEXT NOT NULL DEFAULT '', payload TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL)`,
	`CREATE INDEX IF NOT EXISTS idx_notify_events_at ON notify_events(created_at)`,
	`CREATE TABLE IF NOT EXISTS notify_deliveries (id TEXT PRIMARY KEY, event_id TEXT NOT NULL, channel TEXT NOT NULL, recipient_key TEXT NOT NULL DEFAULT '',
	  recipient_display TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, reason_code TEXT NOT NULL DEFAULT '', reason_text TEXT NOT NULL DEFAULT '',
	  latency_ms INTEGER, attempt_count INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
	`CREATE INDEX IF NOT EXISTS idx_notify_deliveries_event ON notify_deliveries(event_id)`,
	`CREATE INDEX IF NOT EXISTS idx_notify_deliveries_at ON notify_deliveries(created_at)`,
	`CREATE TABLE IF NOT EXISTS audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, event_type TEXT NOT NULL, event_data TEXT NOT NULL DEFAULT '{}',
	  ip TEXT NOT NULL DEFAULT '', user_agent TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL)`,
	`CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_logs(created_at)`,
	`CREATE TABLE IF NOT EXISTS agent_tasks (id TEXT PRIMARY KEY, sid TEXT NOT NULL, kind TEXT NOT NULL, params TEXT NOT NULL DEFAULT '{}',
	  status TEXT NOT NULL, result TEXT, error TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT 'manual', created_at INTEGER NOT NULL,
	  started_at INTEGER NOT NULL DEFAULT 0, finished_at INTEGER NOT NULL DEFAULT 0, expire_at INTEGER NOT NULL DEFAULT 0)`,
	`CREATE INDEX IF NOT EXISTS idx_agent_tasks_sid ON agent_tasks(sid, kind, created_at)`,
	`CREATE TABLE IF NOT EXISTS unlock_reports (id TEXT PRIMARY KEY, sid TEXT NOT NULL, family TEXT NOT NULL, groups TEXT NOT NULL DEFAULT '[]',
	  services TEXT NOT NULL, checked_at INTEGER NOT NULL)`,
	`CREATE INDEX IF NOT EXISTS idx_unlock_reports_sid ON unlock_reports(sid, checked_at)`,
	`CREATE TABLE IF NOT EXISTS mtr_snapshots (id TEXT PRIMARY KEY, sid TEXT NOT NULL, target_key TEXT NOT NULL, target_host TEXT NOT NULL,
	  label TEXT NOT NULL DEFAULT '', family TEXT NOT NULL DEFAULT 'auto', trigger_type TEXT NOT NULL, schedule_id TEXT NOT NULL DEFAULT '',
	  address TEXT NOT NULL DEFAULT '', reached INTEGER NOT NULL DEFAULT 0, endpoint_avg REAL, endpoint_loss REAL NOT NULL DEFAULT 0,
	  route_hash TEXT NOT NULL DEFAULT '', hops TEXT NOT NULL, created_at INTEGER NOT NULL)`,
	`CREATE INDEX IF NOT EXISTS idx_mtr_snap_sid ON mtr_snapshots(sid, trigger_type, target_key, created_at)`,
	`CREATE TABLE IF NOT EXISTS ssh_credentials (sid TEXT PRIMARY KEY, password TEXT NOT NULL DEFAULT '', private_key TEXT NOT NULL DEFAULT '',
	  passphrase TEXT NOT NULL DEFAULT '', target TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS ssh_host_keys (sid TEXT NOT NULL, addr TEXT NOT NULL, key TEXT NOT NULL, seen_at INTEGER NOT NULL, PRIMARY KEY(sid, addr))`,
	`CREATE TABLE IF NOT EXISTS ssh_scripts (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'custom',
	  description TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '', content TEXT NOT NULL, variables TEXT NOT NULL DEFAULT '[]',
	  examples TEXT NOT NULL DEFAULT '[]', usage_count INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS share_tokens (id TEXT PRIMARY KEY, sid TEXT NOT NULL, token TEXT NOT NULL UNIQUE, remark TEXT NOT NULL DEFAULT '',
	  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER NOT NULL DEFAULT 0,
	  access_count INTEGER NOT NULL DEFAULT 0, last_access_at INTEGER NOT NULL DEFAULT 0)`,
	`CREATE TABLE IF NOT EXISTS share_access_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, token_id TEXT NOT NULL, accessed_at INTEGER NOT NULL,
	  ip_masked TEXT NOT NULL DEFAULT '', path TEXT NOT NULL DEFAULT '', referer TEXT NOT NULL DEFAULT '', ua TEXT NOT NULL DEFAULT '')`,
	`ALTER TABLE sessions ADD COLUMN demo INTEGER NOT NULL DEFAULT 0`,
	`CREATE INDEX IF NOT EXISTS idx_mtr_snap_at ON mtr_snapshots(created_at)`,
	`CREATE TABLE IF NOT EXISTS mtr_changes (id TEXT PRIMARY KEY, sid TEXT NOT NULL, target_key TEXT NOT NULL, started_at INTEGER NOT NULL,
	  from_line TEXT NOT NULL DEFAULT '', to_line TEXT NOT NULL DEFAULT '', samples INTEGER NOT NULL DEFAULT 1, avg REAL, loss REAL NOT NULL DEFAULT 0, hops TEXT NOT NULL)`,
	`CREATE INDEX IF NOT EXISTS idx_mtr_changes_key ON mtr_changes(sid, target_key, started_at)`,
}

func migrate(db *sql.DB) error {
	var cur int
	var v string
	if err := db.QueryRow(`SELECT v FROM settings WHERE k='schema_version'`).Scan(&v); err == nil {
		_ = json.Unmarshal([]byte(v), &cur)
	}
	for i := cur; i < len(migrations); i++ {
		if _, err := db.Exec(migrations[i]); err != nil {
			return fmt.Errorf("migration %d: %w", i+1, err)
		}
		if _, err := db.Exec(`INSERT INTO settings(k,v) VALUES('schema_version',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, fmt.Sprint(i+1)); err != nil {
			return err
		}
	}
	return nil
}

// ServersByMachine 机器 ID 相同的节点，先添加的在前。
func (s *Store) ServersByMachine(machineID string) ([]*Server, error) {
	if machineID == "" {
		return nil, nil
	}
	rows, err := s.DB.Query(`SELECT `+serverCols+` FROM servers WHERE machine_id=? ORDER BY created_at`, machineID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*Server
	for rows.Next() {
		v, err := scanServer(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

func (s *Store) SetMachineID(sid, machineID string) error {
	_, err := s.DB.Exec(`UPDATE servers SET machine_id=? WHERE sid=?`, machineID, sid)
	return err
}

// ---------- settings ----------

func (s *Store) GetSetting(k string, out any) (bool, error) {
	var v string
	err := s.DB.QueryRow(`SELECT v FROM settings WHERE k=?`, k).Scan(&v)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		s.unread.Mark(k)
		return false, err
	}
	return true, json.Unmarshal([]byte(v), out)
}

// ReadFailed 这几项设置里有没有刚才没读出来的：那时读到的是空的，不代表真的没有。
func (s *Store) ReadFailed(keys ...string) bool {
	for _, k := range keys {
		if s.unread.Check(k) != nil {
			return true
		}
	}
	return false
}

const setSetting = `INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`

func (s *Store) SetSetting(k string, v any) error {
	if err := s.unread.Check(k); err != nil {
		return err
	}
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return Again(func() error { // 整项覆盖，做两遍结果一样
		_, err := s.DB.Exec(setSetting, k, string(b))
		return err
	})
}

// SetSettings 一次存几项：要么都存上，要么都不变。
func (s *Store) SetSettings(kv map[string]any) error {
	text := map[string]string{}
	for k, v := range kv {
		b, err := json.Marshal(v)
		if err == nil {
			err = s.unread.Check(k)
		}
		if err != nil {
			return err
		}
		text[k] = string(b)
	}
	return Again(func() error {
		tx, err := s.DB.Begin()
		if err != nil {
			return err
		}
		defer tx.Rollback()
		for _, k := range slices.Sorted(maps.Keys(text)) { // 顺序固定，PostgreSQL 上两边同时存也不会互相等
			if _, err := tx.Exec(setSetting, k, text[k]); err != nil {
				return err
			}
		}
		return tx.Commit()
	})
}

func (s *Store) DeleteSetting(k string) error {
	return Again(func() error {
		_, err := s.DB.Exec(`DELETE FROM settings WHERE k=?`, k)
		return err
	})
}

// ---------- groups ----------

type Group struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Top       int64  `json:"top"`
	IsDefault bool   `json:"is_default"`
}

func (s *Store) Groups() ([]Group, error) {
	rows, err := s.DB.Query(`SELECT id,name,top,is_default FROM groups ORDER BY is_default DESC, top DESC, created_at ASC, id ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Group
	for rows.Next() {
		var g Group
		var d int
		if err := rows.Scan(&g.ID, &g.Name, &g.Top, &d); err != nil {
			return nil, err
		}
		g.IsDefault = d == 1
		out = append(out, g)
	}
	return out, rows.Err()
}

// ---------- servers ----------

type Tag struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Color string `json:"color"`
	Icon  string `json:"icon"`
	Href  string `json:"href,omitempty"`
	Kind  string `json:"kind,omitempty"` // purchase = 购买同款（链接到 /go/{sid}）
}

type Server struct {
	SID          string
	Name         string
	Status       int // 1 公开 2 私有 0 停用
	Top          int64
	ExpireTime   int64
	GroupIDs     []string
	Tags         []Tag
	LocationCode string
	APIKey       string
	Platform     string
	Notes        string
	Host         string
	IPv6         string
	TrafficLimit int64
	TrafficReset int
	AgentVersion string
	HostInfo     json.RawMessage
	LastOnline   int64
	CreatedAt    int64
	Data         json.RawMessage // 后台表单里的其余设置（SSH、计费、备注等），原样保存

	was *loaded // 从库里读出来时的值；新建的为 nil
}

// loaded 记下读出来时各列的值，保存时只写改过的列。
type loaded struct {
	v                  Server
	groups, tags, data string
}

const serverCols = `sid,name,status,top,expire_time,group_ids,tags,location_code,api_key,platform,notes,host,ipv6,traffic_limit,traffic_reset_day,agent_version,host_info,last_online,created_at,data`

func scanServer(sc interface{ Scan(...any) error }) (*Server, error) {
	var v Server
	var gids, tags, hi, data string
	if err := sc.Scan(&v.SID, &v.Name, &v.Status, &v.Top, &v.ExpireTime, &gids, &tags, &v.LocationCode, &v.APIKey,
		&v.Platform, &v.Notes, &v.Host, &v.IPv6, &v.TrafficLimit, &v.TrafficReset, &v.AgentVersion, &hi, &v.LastOnline, &v.CreatedAt, &data); err != nil {
		return nil, err
	}
	_ = json.Unmarshal([]byte(gids), &v.GroupIDs)
	_ = json.Unmarshal([]byte(tags), &v.Tags)
	if len(v.GroupIDs) == 0 {
		v.GroupIDs = []string{"default"}
	}
	if v.Tags == nil {
		v.Tags = []Tag{}
	}
	v.HostInfo = json.RawMessage(hi)
	v.Data = json.RawMessage(data)
	v.was = &loaded{v: v, groups: gids, tags: tags, data: data}
	return &v, nil
}

// Servers 按前台默认顺序：置顶值大的在前，然后按添加时间；同一时刻添加的按 sid（PostgreSQL 没有固定的行号，更新一次就变）。
func (s *Store) Servers() ([]*Server, error) {
	rows, err := s.DB.Query(`SELECT ` + serverCols + ` FROM servers ORDER BY top DESC, created_at ASC, sid ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*Server
	for rows.Next() {
		v, err := scanServer(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

func (s *Store) Server(sid string) (*Server, error) {
	v, err := scanServer(s.DB.QueryRow(`SELECT `+serverCols+` FROM servers WHERE sid=?`, sid))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return v, err
}

func (s *Store) ServerByKey(key string) (*Server, error) {
	if key == "" {
		return nil, ErrNotFound
	}
	v, err := scanServer(s.DB.QueryRow(`SELECT `+serverCols+` FROM servers WHERE api_key=?`, key))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return v, err
}

// SaveServer 新节点整行写入；从库里读出来的只更新改过的列（探针版本、主机信息、最后在线各有自己的写入），节点已被删除时返回 ErrNotFound。
func (s *Store) SaveServer(v *Server) error {
	if v.CreatedAt == 0 {
		v.CreatedAt = time.Now().UnixMilli()
	}
	if len(v.HostInfo) == 0 {
		v.HostInfo = json.RawMessage("{}")
	}
	if len(v.Data) == 0 {
		v.Data = json.RawMessage("{}")
	}
	if v.Tags == nil {
		v.Tags = []Tag{}
	}
	if len(v.GroupIDs) == 0 {
		v.GroupIDs = []string{"default"}
	}
	gids, _ := json.Marshal(v.GroupIDs)
	tags, _ := json.Marshal(v.Tags)
	// 两条路做两遍结果都一样（新节点整行写入，老节点只把改过的列改成同样的值），说不准有没有存上时再做一遍
	if v.was != nil {
		data := v.Data // updateServer 会把别处刚改的项并进 v.Data：再做一遍之前换回原样，重新拿库里最新的来并
		return Again(func() error {
			v.Data = data
			return s.updateServer(v, string(gids), string(tags))
		})
	}
	return Again(func() error { return s.insertServer(v, string(gids), string(tags)) })
}

func (s *Store) insertServer(v *Server, gids, tags string) error {
	_, err := s.DB.Exec(`INSERT INTO servers (`+serverCols+`) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
	ON CONFLICT(sid) DO UPDATE SET name=excluded.name,status=excluded.status,top=excluded.top,expire_time=excluded.expire_time,
	group_ids=excluded.group_ids,tags=excluded.tags,location_code=excluded.location_code,api_key=excluded.api_key,
	platform=excluded.platform,notes=excluded.notes,host=excluded.host,ipv6=excluded.ipv6,traffic_limit=excluded.traffic_limit,
	traffic_reset_day=excluded.traffic_reset_day,agent_version=excluded.agent_version,host_info=excluded.host_info,
	last_online=excluded.last_online,data=excluded.data`,
		v.SID, v.Name, v.Status, v.Top, v.ExpireTime, gids, tags, v.LocationCode, v.APIKey, v.Platform,
		v.Notes, v.Host, v.IPv6, v.TrafficLimit, v.TrafficReset, v.AgentVersion, string(v.HostInfo), v.LastOnline, v.CreatedAt, string(v.Data))
	return err
}

// DeleteServer 删掉节点这一行。提交那一刻连接断开、说不准删没删掉的，再删一遍：删成了调用的地方才会接着清理它的连接、任务和别的表。
func (s *Store) DeleteServer(sid string) error {
	return Again(func() error {
		_, err := s.DB.Exec(`DELETE FROM servers WHERE sid=?`, sid)
		return err
	})
}

func (s *Store) TouchServer(sid string, lastOnline int64) error {
	_, err := s.DB.Exec(`UPDATE servers SET last_online=? WHERE sid=?`, lastOnline, sid)
	return err
}

func (s *Store) SetAgentInfo(sid, version string, hostInfo json.RawMessage, host, ipv6 string) error {
	_, err := s.DB.Exec(`UPDATE servers SET agent_version=?, host_info=?,
		host=CASE WHEN host='' THEN ? ELSE host END, ipv6=CASE WHEN ipv6='' THEN ? ELSE ipv6 END WHERE sid=?`,
		version, string(hostInfo), host, ipv6, sid)
	return err
}

// ---------- sessions ----------
//
// 库里只存会话编号的哈希：拿到数据库或备份文件的人，不能直接拿里面的编号登录。
// 除了 CreateSession 和 Session 收的是 Cookie 里的原始编号，其余地方的 ID 都是库里这个。

const sessPrefix = "h:"

func sessionKey(raw string) string {
	h := sha256.Sum256([]byte(raw))
	return sessPrefix + hex.EncodeToString(h[:])
}

// hashOldSessions 把以前明文存的会话编号换成哈希，升级后不用重新登录。
func hashOldSessions(db *sql.DB) {
	rows, err := db.Query(`SELECT id FROM sessions`)
	if err != nil {
		return
	}
	var old []string
	for rows.Next() {
		var id string
		if rows.Scan(&id) == nil && !strings.HasPrefix(id, sessPrefix) {
			old = append(old, id)
		}
	}
	rows.Close()
	for _, id := range old {
		_, _ = db.Exec(`UPDATE sessions SET id=? WHERE id=?`, sessionKey(id), id)
	}
}

type Session struct {
	ID        string
	CSRF      string
	CreatedAt int64
	ExpiresAt int64
	Demo      bool // 演示站的只读会话
}

func (s *Store) CreateSession(v Session, ip, ua string) error {
	_, err := s.DB.Exec(`INSERT INTO sessions(id,csrf,created_at,expires_at,ip,ua,demo) VALUES(?,?,?,?,?,?,?)`,
		sessionKey(v.ID), v.CSRF, v.CreatedAt, v.ExpiresAt, ip, ua, v.Demo)
	return err
}

func (s *Store) Session(raw string) (*Session, error) {
	var v Session
	err := s.DB.QueryRow(`SELECT id,csrf,created_at,expires_at,demo FROM sessions WHERE id=?`, sessionKey(raw)).
		Scan(&v.ID, &v.CSRF, &v.CreatedAt, &v.ExpiresAt, &v.Demo)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if v.ExpiresAt < time.Now().Unix() {
		_ = s.DeleteSession(v.ID)
		return nil, ErrNotFound
	}
	return &v, nil
}

// SessionOK 这个会话（库里的 ID）还在不在、过期没有。
func (s *Store) SessionOK(id string) bool {
	var n int
	err := s.DB.QueryRow(`SELECT count(*) FROM sessions WHERE id=? AND expires_at>=?`, id, time.Now().Unix()).Scan(&n)
	return err != nil || n > 0 // 数据库暂时读不到时先当还在，几秒后会再查
}

func (s *Store) DeleteSession(id string) error {
	_, err := s.DB.Exec(`DELETE FROM sessions WHERE id=?`, id)
	return err
}

// SessionRow 后台会话列表用（含 IP / UA）。
type SessionRow struct {
	ID, IP, UA           string
	CreatedAt, ExpiresAt int64
	Demo                 bool // 演示访客，不是管理员
}

func (s *Store) ListSessions() ([]SessionRow, error) {
	rows, err := s.DB.Query(`SELECT id,ip,ua,created_at,expires_at,demo FROM sessions WHERE expires_at>? ORDER BY created_at DESC`, time.Now().Unix())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []SessionRow
	for rows.Next() {
		var v SessionRow
		if err := rows.Scan(&v.ID, &v.IP, &v.UA, &v.CreatedAt, &v.ExpiresAt, &v.Demo); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

func (s *Store) DeleteAllSessions() error {
	_, err := s.DB.Exec(`DELETE FROM sessions`)
	return err
}

// ---------- enrollments（安装授权） ----------

type Enrollment struct {
	ID        string
	Token     string
	TargetSID string
	GroupID   string
	ExpiresAt int64 // 0 表示永久
	CreatedAt int64
}

func (s *Store) CreateEnrollment(e Enrollment) error {
	_, err := s.DB.Exec(`INSERT INTO enrollments(id,token,target_sid,group_id,expires_at,created_at) VALUES(?,?,?,?,?,?)`,
		e.ID, e.Token, e.TargetSID, e.GroupID, e.ExpiresAt, e.CreatedAt)
	return err
}

func (s *Store) EnrollmentByToken(tok string) (*Enrollment, error) {
	var e Enrollment
	err := s.DB.QueryRow(`SELECT id,token,target_sid,group_id,expires_at,created_at FROM enrollments WHERE token=?`, tok).
		Scan(&e.ID, &e.Token, &e.TargetSID, &e.GroupID, &e.ExpiresAt, &e.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &e, err
}

// UseEnrollment 用掉一条给某台节点单独生成的安装授权，只能用一次；已经用过或过期的返回 false。记录留着，后台还要看是哪台连上了。
func (s *Store) UseEnrollment(id string, now int64) (bool, error) {
	res, err := s.DB.Exec(`UPDATE enrollments SET expires_at=1 WHERE id=? AND (expires_at=0 OR expires_at>=?)`, id, now)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n == 1, err
}

// ReopenEnrollment 注册没存成时退回去，还能再试。
func (s *Store) ReopenEnrollment(e *Enrollment) error {
	_, err := s.DB.Exec(`UPDATE enrollments SET expires_at=? WHERE id=?`, e.ExpiresAt, e.ID)
	return err
}

func (s *Store) DeleteEnrollment(id string) error {
	_, err := s.DB.Exec(`DELETE FROM enrollments WHERE id=? OR token=?`, id, id)
	return err
}

// OpenEnrollment 最近一条还能用的一键安装授权（没有指定节点的）的编号，没有时为空。
func (s *Store) OpenEnrollment(now int64) (id string) {
	_ = s.DB.QueryRow(`SELECT id FROM enrollments WHERE target_sid='' AND (expires_at=0 OR expires_at>?) ORDER BY created_at DESC, id LIMIT 1`, now).Scan(&id)
	return
}

// DropOpenEnrollments 作废所有一键安装授权，keep 这条除外；给某台节点单独生成的不动。
func (s *Store) DropOpenEnrollments(keep string) error {
	_, err := s.DB.Exec(`DELETE FROM enrollments WHERE target_sid='' AND id<>?`, keep)
	return err
}

func (s *Store) EnrollmentByID(id string) (*Enrollment, error) {
	var e Enrollment
	err := s.DB.QueryRow(`SELECT id,token,target_sid,group_id,expires_at,created_at FROM enrollments WHERE id=?`, id).
		Scan(&e.ID, &e.Token, &e.TargetSID, &e.GroupID, &e.ExpiresAt, &e.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &e, err
}

// AddEnrollmentNode 记录"哪台节点是用哪条安装授权接入的"，后台据此显示"已连接"。
func (s *Store) AddEnrollmentNode(enrollmentID, sid string) error {
	_, err := s.DB.Exec(`INSERT OR IGNORE INTO enrollment_nodes(enrollment_id,sid,created_at) VALUES(?,?,?)`,
		enrollmentID, sid, time.Now().Unix())
	return err
}

func (s *Store) EnrollmentNodes(enrollmentID string) ([]string, error) {
	rows, err := s.DB.Query(`SELECT sid FROM enrollment_nodes WHERE enrollment_id=? ORDER BY created_at`, enrollmentID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var sid string
		if err := rows.Scan(&sid); err != nil {
			return nil, err
		}
		out = append(out, sid)
	}
	return out, rows.Err()
}
