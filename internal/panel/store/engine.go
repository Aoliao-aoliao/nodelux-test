package store

// 数据库引擎选择：默认 SQLite（data/nodelux.db）；可切换到外部 PostgreSQL。
// 选择和连接信息存在 data/database.json（不能放库里：要先知道连哪个库）。
// 环境变量 DB_TYPE=sqlite|postgresql 可固定引擎（网页上就不能切换），
// 连接用 DATABASE_URL=postgresql://用户:密码@主机:端口/库名，没有就用 database.json 里保存的。

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
)

const (
	KindSQLite = "sqlite"
	KindPG     = "postgresql"
	dbConfName = "database.json"
)

// PGConfig PostgreSQL 连接信息。
type PGConfig struct {
	Enabled  bool   `json:"enabled"`
	Host     string `json:"host"`
	Port     int    `json:"port"`
	Database string `json:"database"`
	Username string `json:"username"`
	Password string `json:"password"`
	SSLMode  string `json:"sslMode,omitempty"`
}

// SwitchRecord 最近一次切换。
type SwitchRecord struct {
	Status       string `json:"status"` // 成功 / 失败
	SourceMode   string `json:"sourceMode"`
	TargetMode   string `json:"targetMode"`
	ErrorSummary string `json:"errorSummary,omitempty"`
	StartedAt    int64  `json:"startedAt"`
	FinishedAt   int64  `json:"finishedAt"`
	Rows         int64  `json:"rows,omitempty"`
}

// DBConfig data/database.json 的内容。
type DBConfig struct {
	Type       string        `json:"type"`
	PG         PGConfig      `json:"postgresql"`
	LastSwitch *SwitchRecord `json:"lastSwitch,omitempty"`
}

var confMu sync.Mutex

// readDBConf 读配置文件的内容。有些 Windows 编辑器存的文件开头带一个看不见的标记（BOM），去掉再解析。
func readDBConf(dir string) ([]byte, error) {
	b, err := os.ReadFile(filepath.Join(dir, dbConfName))
	return bytes.TrimPrefix(b, []byte("\xef\xbb\xbf")), err
}

// LoadDBConfig 读配置（没有文件就是默认 SQLite）。
func LoadDBConfig(dir string) DBConfig {
	confMu.Lock()
	defer confMu.Unlock()
	var c DBConfig
	if b, err := readDBConf(dir); err == nil {
		_ = json.Unmarshal(b, &c)
	}
	if c.Type != KindPG {
		c.Type = KindSQLite
	}
	if c.PG.Port == 0 {
		c.PG.Port = 5432
	}
	return c
}

var (
	sqliteType     = regexp.MustCompile(`"type"\s*:\s*"sqlite"`)
	containerMarks = []string{"/.dockerenv", "/run/.containerenv"} // 有其中一个就是在容器里
)

// CheckDBConfig 启动前看配置文件读不读得出来：手动改错了、没有权限读时不能悄悄换回 SQLite，
// 那样打开的是切换以前的旧数据，之后的新数据也会写错地方。面板自己写的文件都能通过。
func CheckDBConfig(dir string) error {
	env := strings.TrimSpace(os.Getenv("DATABASE_URL"))
	switch EnvMode() {
	case KindSQLite:
		return nil
	case KindPG:
		if env != "" {
			if _, err := ParsePGURL(env); err != nil {
				return fmt.Errorf("DATABASE_URL 不对：%w。密码里有 @ : / # %% 这类符号的，要写成 %%40 这样的转义", err)
			}
			return nil
		}
	}
	b, err := readDBConf(dir)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	why := ""
	switch {
	case err != nil:
		why = "文件读不了：" + err.Error()
	case len(bytes.TrimSpace(b)) == 0:
		why = "文件是空的"
	default:
		var c DBConfig
		var se *json.SyntaxError
		switch e := json.Unmarshal(b, &c); {
		case errors.As(e, &se) && sqliteType.Match(b):
			return nil // 本来就用 SQLite，照常启动
		case errors.As(e, &se):
			why = fmt.Sprintf("第 %d 行附近写得不对，常见的是少了双引号或逗号、写成了中文的引号或逗号、最后一项后面多了逗号", 1+bytes.Count(b[:min(se.Offset, int64(len(b)))], []byte("\n")))
		case c.Type != "" && c.Type != KindSQLite && c.Type != KindPG:
			why = fmt.Sprintf("type 写的是 %q，只能写 sqlite 或 postgresql", c.Type)
		case c.Type == "" && c.PG.Host != "":
			why = "少了 type 这一项，要写 sqlite 或 postgresql"
		default:
			return nil // 个别项写法不规范（比如端口加了引号）的，和以前一样按默认值处理
		}
	}
	where := filepath.Join(dir, dbConfName)
	for _, f := range containerMarks {
		if _, e := os.Stat(f); e == nil {
			where = "安装目录下的 data/" + dbConfName + "（默认是 /opt/nodelux/data/" + dbConfName + "）"
			break
		}
	}
	return fmt.Errorf("数据库设置文件有问题，不知道该用哪个数据库，面板没有启动，数据没有改动。\n原因：%s\n文件：%s\n改法：用文本编辑器打开它，照 \"名字\": \"内容\" 的写法改好，再重启面板（nlx restart）。数据本来就在 SQLite 里的，把这个文件改个名再重启", why, where)
}

// SaveDBConfig 写配置（权限 600，里面有数据库密码）。
func SaveDBConfig(dir string, c DBConfig) error {
	confMu.Lock()
	defer confMu.Unlock()
	b, _ := json.MarshalIndent(c, "", "  ")
	tmp := filepath.Join(dir, "."+dbConfName+".tmp")
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, filepath.Join(dir, dbConfName))
}

// EnvMode 环境变量固定的引擎（没设返回空）。
func EnvMode() string {
	switch strings.ToLower(strings.TrimSpace(os.Getenv("DB_TYPE"))) {
	case "sqlite", "sqlite3":
		return KindSQLite
	case "postgresql", "postgres", "pg":
		return KindPG
	}
	return ""
}

// ActivePG 实际使用的 PostgreSQL 连接信息：DATABASE_URL 优先，其次 database.json。
func ActivePG(dir string) (PGConfig, bool) {
	if u := strings.TrimSpace(os.Getenv("DATABASE_URL")); u != "" {
		if p, err := ParsePGURL(u); err == nil {
			p.Enabled = true
			return p, true
		}
	}
	c := LoadDBConfig(dir)
	return c.PG, false
}

// Mode 当前（启动时）应使用的引擎。
func Mode(dir string) string {
	if m := EnvMode(); m != "" {
		return m
	}
	return LoadDBConfig(dir).Type
}

// ParsePGURL 解析 postgresql://user:pass@host:port/db?sslmode=…
func ParsePGURL(s string) (PGConfig, error) {
	u, err := url.Parse(strings.TrimSpace(s))
	if err != nil || (u.Scheme != "postgresql" && u.Scheme != "postgres") || u.Host == "" {
		return PGConfig{}, errors.New("连接字符串格式不正确，应为 postgresql://用户名:密码@主机:端口/数据库名")
	}
	p := PGConfig{Host: u.Hostname(), Port: 5432, Database: strings.TrimPrefix(u.Path, "/"), SSLMode: u.Query().Get("sslmode")}
	if ps := u.Port(); ps != "" {
		p.Port, _ = strconv.Atoi(ps)
	}
	if u.User != nil {
		p.Username = u.User.Username()
		p.Password, _ = u.User.Password()
	}
	return p, nil
}

// Validate 检查必填项。
func (p PGConfig) Validate() error {
	switch {
	case strings.TrimSpace(p.Host) == "":
		return errors.New("请填写主机地址")
	case p.Port < 1 || p.Port > 65535:
		return errors.New("端口要在 1–65535 之间")
	case strings.TrimSpace(p.Database) == "":
		return errors.New("请填写数据库名")
	case strings.TrimSpace(p.Username) == "":
		return errors.New("请填写用户名")
	}
	return nil
}

// DSN pgx 连接串。用简单协议：参数在客户端安全地转成字面量，类型推断和 SQLite 一样宽松。
func (p PGConfig) DSN() string {
	u := url.URL{Scheme: "postgres", Host: net.JoinHostPort(p.Host, strconv.Itoa(p.Port)), Path: "/" + p.Database}
	if p.Password != "" {
		u.User = url.UserPassword(p.Username, p.Password)
	} else {
		u.User = url.User(p.Username)
	}
	q := url.Values{}
	ssl := p.SSLMode
	if ssl == "" {
		ssl = "prefer"
	}
	q.Set("sslmode", ssl)
	q.Set("default_query_exec_mode", "simple_protocol")
	q.Set("connect_timeout", "5")
	q.Set("application_name", "nodelux")
	q.Set("timezone", "UTC")
	// 库的编码是 SQL_ASCII、或账号改过默认值时也要固定这两项：简单协议在客户端拼参数，要求这样才能用
	q.Set("client_encoding", "UTF8")
	q.Set("standard_conforming_strings", "on")
	u.RawQuery = q.Encode()
	return u.String()
}

// OpenPGRaw 打开 PostgreSQL（带 SQL 翻译；gate=false 时不受"暂停写入"影响，切换复制数据用）。
func OpenPGRaw(p PGConfig, gate bool) (*sql.DB, error) {
	name := drvPG
	if !gate {
		name = drvPGNoGate
	}
	db, err := sql.Open(name, p.DSN())
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1) // 和 SQLite 一样串行执行，行为一致
	db.SetConnMaxIdleTime(5 * time.Minute)
	return db, nil
}

// OpenSQLiteRaw 打开指定 SQLite 文件。
func OpenSQLiteRaw(path string, gate bool) (*sql.DB, error) {
	name := drvSQLite
	if !gate {
		name = drvSQLiteNoGate
	}
	dsn := "file:" + path + "?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)&_pragma=synchronous(NORMAL)"
	db, err := sql.Open(name, dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1) // SQLite 单写，避免锁冲突
	return db, nil
}

// TestPG 测试连接，返回服务器版本。
func TestPG(p PGConfig) (string, error) {
	if err := p.Validate(); err != nil {
		return "", err
	}
	db, err := OpenPGRaw(p, false)
	if err != nil {
		return "", err
	}
	defer db.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	var v string
	if err := db.QueryRowContext(ctx, `SHOW server_version`).Scan(&v); err != nil {
		return "", friendlyPGErr(err)
	}
	if f := strings.Fields(v); len(f) > 0 {
		v = f[0]
	}
	// 别的编码（LATIN1、EUC_CN 等）存不全中文和表情，切换到一半才报错就晚了
	var enc string
	if db.QueryRowContext(ctx, `SHOW server_encoding`).Scan(&enc) == nil && enc != "UTF8" && enc != "SQL_ASCII" {
		return v, fmt.Errorf("已连上，但这个库的编码是 %s，存不了中文。请新建一个 UTF8 编码的库：CREATE DATABASE 库名 OWNER 用户名 ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0", enc)
	}
	// 要能建表
	if _, err := db.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS nlx_conn_test(x INTEGER)`); err != nil {
		return v, fmt.Errorf("已连上，但没有建表权限：%w", friendlyPGErr(err))
	}
	_, _ = db.ExecContext(ctx, `DROP TABLE IF EXISTS nlx_conn_test`)
	return v, nil
}

// friendlyPGErr 连不上、用不了的原因写成看得懂的话。先认错误码：PostgreSQL 装成中文版时报错不是英文。
func friendlyPGErr(err error) error {
	m, code := err.Error(), ""
	var pe *pgconn.PgError
	if errors.As(err, &pe) {
		code = pe.Code
	}
	switch {
	case code == "28P01" || strings.Contains(m, "password authentication failed"):
		return errors.New("用户名或密码不对")
	case code == "3D000" || strings.Contains(m, "does not exist") && strings.Contains(m, "database"):
		return errors.New("数据库不存在，请先在 PostgreSQL 里创建")
	case strings.Contains(m, "connection refused"):
		return errors.New("连接被拒绝：检查主机、端口，以及 PostgreSQL 是否允许这台机器连接")
	case code == "53300" || strings.Contains(m, "too many connections") || strings.Contains(m, "too many clients") || strings.Contains(m, "remaining connection slots"):
		return errors.New("PostgreSQL 的连接数满了：调大 max_connections 或这个账号的连接数上限，或者关掉别的占着连接的程序")
	case code == "53100" || strings.Contains(m, "No space left on device"):
		return errors.New("PostgreSQL 所在的硬盘满了")
	case code == "57P01" || code == "57P02" || code == "57P03" || strings.Contains(m, "terminating connection") || strings.Contains(m, "unexpected EOF") || strings.Contains(m, "connection reset") ||
		strings.Contains(m, "broken pipe") || strings.Contains(m, "connection timed out") || strings.Contains(m, "conn closed") ||
		strings.Contains(m, "system is starting up") || strings.Contains(m, "system is shutting down"):
		return errors.New("和 PostgreSQL 的连接断开了，它可能在重启，请稍后再试")
	case strings.Contains(m, "timeout") || strings.Contains(m, "i/o timeout"):
		return errors.New("连接超时：检查主机地址和防火墙")
	case strings.Contains(m, "no such host"):
		return errors.New("主机地址解析不了")
	case code == "25006" || strings.Contains(m, "read-only transaction"):
		return errors.New("这个账号或数据库是只读的，请换一个能写入的")
	case strings.Contains(m, "permission denied for schema") || strings.Contains(m, "对模式"): // 这个错误码还管别的权限，只能看文字
		return errors.New("用管理员账号执行 ALTER DATABASE 库名 OWNER TO 用户名 后再试")
	case strings.Contains(m, "pg_hba.conf"):
		return errors.New("PostgreSQL 不允许这台机器连接（pg_hba.conf）")
	}
	return err
}
