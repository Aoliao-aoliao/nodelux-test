package store

// 数据库驱动包装：业务代码统一按 SQLite 写法写 SQL，用 PostgreSQL 时在这里翻译；
// 两种数据库都能"暂停写入"（切换数据库复制数据期间用）。

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"io"
	"net"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/stdlib"
	"modernc.org/sqlite"
)

// ErrPaused 切换数据库期间拒绝写入。
var ErrPaused = errors.New("数据库切换中，暂停写入")

var paused atomic.Bool

// PauseWrites 暂停 / 恢复所有写入（读不受影响）。
func PauseWrites(on bool) { paused.Store(on) }

const (
	drvSQLite       = "nlx-sqlite"
	drvPG           = "nlx-pg"
	drvSQLiteNoGate = "nlx-sqlite-copy"
	drvPGNoGate     = "nlx-pg-copy"
)

func init() {
	sql.Register(drvSQLite, &wrapDriver{inner: &sqlite.Driver{}, gate: true})
	sql.Register(drvPG, &wrapDriver{inner: pgDriver{}, pg: true, gate: true})
	sql.Register(drvSQLiteNoGate, &wrapDriver{inner: &sqlite.Driver{}})
	sql.Register(drvPGNoGate, &wrapDriver{inner: pgDriver{}, pg: true})
}

// pgDriver 和 pgx 自带的一样，多限制一下发出去的数据多久没人应答就断开（sockTimeout）：
// 中间的防火墙悄悄丢掉旧连接时，系统默认要重试 15 分钟才放弃，面板只有一个连接，这期间会整个卡住。
type pgDriver struct{}

func (pgDriver) Open(dsn string) (driver.Conn, error) {
	cfg, err := pgx.ParseConfig(dsn)
	if err != nil {
		return nil, err
	}
	cfg.DialFunc = (&net.Dialer{Timeout: cfg.ConnectTimeout, Control: sockTimeout}).DialContext
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	return stdlib.GetConnector(*cfg).Connect(ctx)
}

type wrapDriver struct {
	inner    driver.Driver
	pg, gate bool
}

func (d *wrapDriver) Open(name string) (driver.Conn, error) {
	c, err := d.inner.Open(name)
	if err != nil {
		if d.gate { // 测试别的数据库连不上，不等于面板自己的读不出来，下同
			readFails.Add(1)
		}
		return nil, err
	}
	return &wrapConn{inner: c, pg: d.pg, gate: d.gate}, nil
}

type wrapConn struct {
	inner    driver.Conn
	pg, gate bool
}

// prep 翻译 SQL 并检查暂停写入。
func (c *wrapConn) prep(q string) (string, error) {
	if c.gate && paused.Load() && isWrite(q) {
		return "", ErrPaused
	}
	if c.pg {
		return c.rewrite(q)
	}
	return q, nil
}

func (c *wrapConn) Prepare(q string) (driver.Stmt, error) {
	return c.PrepareContext(context.Background(), q)
}

func (c *wrapConn) PrepareContext(ctx context.Context, q string) (driver.Stmt, error) {
	q2, err := c.prep(q)
	if err != nil {
		return nil, err
	}
	var st driver.Stmt
	if p, ok := c.inner.(driver.ConnPrepareContext); ok {
		st, err = p.PrepareContext(ctx, q2)
	} else {
		st, err = c.inner.Prepare(q2)
	}
	if err != nil {
		if c.gate && !isWrite(q) {
			readFails.Add(1)
		}
		return nil, err
	}
	return &wrapStmt{inner: st, pg: c.pg, write: c.gate && isWrite(q), c: c}, nil
}

func (c *wrapConn) Close() error { return c.inner.Close() }

func (c *wrapConn) Begin() (driver.Tx, error) {
	return c.BeginTx(context.Background(), driver.TxOptions{})
}

func (c *wrapConn) BeginTx(ctx context.Context, o driver.TxOptions) (driver.Tx, error) {
	var tx driver.Tx
	var err error
	if b, ok := c.inner.(driver.ConnBeginTx); ok {
		tx, err = b.BeginTx(ctx, o)
	} else {
		tx, err = c.inner.Begin() //nolint:staticcheck
	}
	if err != nil {
		return nil, err
	}
	return wrapTx{tx, c}, nil
}

// wrapTx 硬盘满常常到提交时才报错。
type wrapTx struct {
	driver.Tx
	c *wrapConn
}

func (t wrapTx) Commit() error {
	return t.c.unsure(noteWrite(t.Tx.Commit(), t.c.gate), true)
}

// autoCommit 现在不在事务里：接下来这条写入自己就是一次提交。不是 PostgreSQL 时返回 false。
func (c *wrapConn) autoCommit() bool {
	pc := c.pgConn()
	return pc != nil && pc.TxStatus() == 'I'
}

// unsure 写入报错以后，看这一次是不是「说不准有没有存上」：PostgreSQL 在别的机器上，命令已经发出去，连接却在等回话时断了。
// 是的话把错误包一层再还回去（Unsure 认得出来），别的原样还回去。
// commit：这条命令本身就是一次提交（不在事务里的写入，或者提交事务）；事务中途断开的整个事务都不算数，不用猜。
// 还没发出去就失败的、数据库明确回了错（连接还在）的，都确定没存上，不包。SQLite 在本机，报错就是没存上，也不包。
// 跟着错误走，不记成全局的：这条连接上跑得最多的是后台自己写的监控数据，它被掐断时，旁边正好失败的别的请求不该跟着说「说不准」；
// 反过来，回话慢了几秒的那一次也不会漏掉。
func (c *wrapConn) unsure(err error, commit bool) error {
	pc := c.pgConn()
	if unsureAfter(err, commit && c.gate, pc != nil && pc.IsClosed()) {
		return &unsureErr{err}
	}
	return err
}

// unsureAfter 见 unsure。closed：报错以后这条 PostgreSQL 连接已经断了。
func unsureAfter(err error, commit, closed bool) bool {
	return err != nil && commit && closed && !errors.Is(err, driver.ErrBadConn) && !pgconn.SafeToRetry(err)
}

func (c *wrapConn) ExecContext(ctx context.Context, q string, args []driver.NamedValue) (driver.Result, error) {
	e, ok := c.inner.(driver.ExecerContext)
	if !ok {
		return nil, driver.ErrSkip
	}
	q2, err := c.prep(q)
	if err != nil {
		return nil, err
	}
	auto := c.autoCommit()
	r, err := e.ExecContext(ctx, q2, args)
	err = noteWrite(err, c.gate && !strings.EqualFold(firstWord(q), "VACUUM")) // 压缩要临时占一倍空间，它不够不等于硬盘满了
	return r, c.unsure(err, auto)
}

func (c *wrapConn) QueryContext(ctx context.Context, q string, args []driver.NamedValue) (driver.Rows, error) {
	e, ok := c.inner.(driver.QueryerContext)
	if !ok {
		return nil, driver.ErrSkip
	}
	q2, err := c.prep(q)
	if err != nil {
		return nil, err
	}
	pc := c.pgConn()
	idle := pc != nil && pc.TxStatus() == 'I' // 不在事务里：这条语句自己就是一次提交
	again := idle && strings.EqualFold(firstWord(q), "SELECT")
	rows, err := e.QueryContext(ctx, q2, args)
	if err != nil && again && pc.IsClosed() {
		return nil, driver.ErrBadConn // 连接断了（数据库重启等）：只是读，换个新连接自动再查一次；写入不行，可能会做两遍
	}
	write := c.gate && isWrite(q)
	switch {
	case err != nil:
		if c.gate && !write {
			readFails.Add(1)
		}
		return nil, c.unsure(noteWrite(err, write), write && idle)
	case write:
		return wrapRows{rows, c, idle}, nil
	case c.gate:
		return readRows{rows}, nil
	}
	return rows, nil
}

// counted 预编译的查询，没读出来同样要记。
func counted(rows driver.Rows, err error) (driver.Rows, error) {
	if err != nil {
		readFails.Add(1)
		return rows, err
	}
	return readRows{rows}, nil
}

// readRows 读到一半出错（数据库连接断了）也算没读出来：前面读到的那几行不是全部。
type readRows struct{ driver.Rows }

func (r readRows) Next(dest []driver.Value) error {
	err := r.Rows.Next(dest)
	if err != nil && err != io.EOF {
		readFails.Add(1)
	}
	return err
}

// wrapRows 带 RETURNING 的写入，要到取完结果、关闭时才真正存盘，写不进去的错误可能那时才报。
type wrapRows struct {
	driver.Rows
	c    *wrapConn
	auto bool // 不在事务里：这条写入自己就是一次提交
}

func (r wrapRows) Next(dest []driver.Value) error {
	err := r.Rows.Next(dest)
	if err == io.EOF { // 取完了，不是出错；要原样还回去，上面靠它知道结束
		return err
	}
	return r.c.unsure(noteWrite(err, true), r.auto)
}

func (r wrapRows) Close() error {
	return r.c.unsure(noteWrite(r.Rows.Close(), true), r.auto)
}

// pgConn 底下的 PostgreSQL 连接，不是 PostgreSQL 返回 nil。
func (c *wrapConn) pgConn() *pgconn.PgConn {
	if p, ok := c.inner.(*stdlib.Conn); ok {
		return p.Conn().PgConn()
	}
	return nil
}

func (c *wrapConn) Ping(ctx context.Context) error {
	if p, ok := c.inner.(driver.Pinger); ok {
		return p.Ping(ctx)
	}
	return nil
}

func (c *wrapConn) ResetSession(ctx context.Context) error {
	if r, ok := c.inner.(driver.SessionResetter); ok {
		return r.ResetSession(ctx)
	}
	return nil
}

func (c *wrapConn) IsValid() bool {
	if v, ok := c.inner.(driver.Validator); ok {
		return v.IsValid()
	}
	return true
}

// CheckNamedValue 布尔值统一存成 0/1（SQLite 的习惯；PostgreSQL 里这些列是整数）。
func (c *wrapConn) CheckNamedValue(nv *driver.NamedValue) error {
	if b, ok := nv.Value.(bool); ok {
		if b {
			nv.Value = int64(1)
		} else {
			nv.Value = int64(0)
		}
		return nil
	}
	if t, ok := nv.Value.(string); ok && c.pg {
		nv.Value = pgText(t)
	}
	if ch, ok := c.inner.(driver.NamedValueChecker); ok {
		return ch.CheckNamedValue(nv)
	}
	return driver.ErrSkip
}

// pgText 去掉 PostgreSQL 文本存不了的内容：NUL、不是 UTF-8 的字节（GBK 编码的中文、被切断的半个字）。
func pgText(s string) string {
	if strings.IndexByte(s, 0) >= 0 {
		s = strings.ReplaceAll(s, "\x00", "")
	}
	return strings.ToValidUTF8(s, "\uFFFD")
}

type wrapStmt struct {
	inner driver.Stmt
	pg    bool
	write bool
	c     *wrapConn
}

func (s *wrapStmt) Close() error  { return s.inner.Close() }
func (s *wrapStmt) NumInput() int { return s.inner.NumInput() }
func (s *wrapStmt) Exec(args []driver.Value) (driver.Result, error) {
	if s.write && paused.Load() {
		return nil, ErrPaused
	}
	auto := s.write && s.c.autoCommit()
	r, err := s.inner.Exec(args) //nolint:staticcheck
	return r, s.c.unsure(noteWrite(err, s.write), auto)
}
func (s *wrapStmt) Query(args []driver.Value) (driver.Rows, error) {
	if s.write && paused.Load() {
		return nil, ErrPaused
	}
	return counted(s.inner.Query(args)) //nolint:staticcheck
}
func (s *wrapStmt) ExecContext(ctx context.Context, args []driver.NamedValue) (driver.Result, error) {
	if s.write && paused.Load() {
		return nil, ErrPaused
	}
	var r driver.Result
	var err error
	auto := s.write && s.c.autoCommit()
	if e, ok := s.inner.(driver.StmtExecContext); ok {
		r, err = e.ExecContext(ctx, args)
	} else {
		r, err = s.inner.Exec(namedToValues(args)) //nolint:staticcheck
	}
	return r, s.c.unsure(noteWrite(err, s.write), auto)
}
func (s *wrapStmt) QueryContext(ctx context.Context, args []driver.NamedValue) (driver.Rows, error) {
	if s.write && paused.Load() {
		return nil, ErrPaused
	}
	if e, ok := s.inner.(driver.StmtQueryContext); ok {
		return counted(e.QueryContext(ctx, args))
	}
	return counted(s.inner.Query(namedToValues(args))) //nolint:staticcheck
}
func (s *wrapStmt) CheckNamedValue(nv *driver.NamedValue) error {
	if b, ok := nv.Value.(bool); ok {
		if b {
			nv.Value = int64(1)
		} else {
			nv.Value = int64(0)
		}
		return nil
	}
	if t, ok := nv.Value.(string); ok && s.pg {
		nv.Value = pgText(t)
	}
	if ch, ok := s.inner.(driver.NamedValueChecker); ok {
		return ch.CheckNamedValue(nv)
	}
	return driver.ErrSkip
}

func namedToValues(a []driver.NamedValue) []driver.Value {
	v := make([]driver.Value, len(a))
	for i := range a {
		v[i] = a[i].Value
	}
	return v
}

// isWrite 语句是否会改数据（按第一个关键字判断）。
func isWrite(q string) bool {
	w := strings.ToUpper(firstWord(q))
	switch w {
	case "INSERT", "UPDATE", "DELETE", "REPLACE", "CREATE", "DROP", "ALTER", "VACUUM":
		return true
	}
	return false
}

func firstWord(q string) string {
	q = strings.TrimSpace(q)
	for strings.HasPrefix(q, "--") || strings.HasPrefix(q, "/*") {
		if strings.HasPrefix(q, "--") {
			if i := strings.IndexByte(q, '\n'); i >= 0 {
				q = strings.TrimSpace(q[i+1:])
			} else {
				return ""
			}
		} else if i := strings.Index(q, "*/"); i >= 0 {
			q = strings.TrimSpace(q[i+2:])
		} else {
			return ""
		}
	}
	end := strings.IndexFunc(q, func(r rune) bool { return !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z') })
	if end < 0 {
		return q
	}
	return q[:end]
}

// ---------- PostgreSQL 主键缓存（INSERT OR REPLACE 翻译要用） ----------

var pkCache sync.Map // table -> []string

func (c *wrapConn) pkOf(table string) []string {
	if v, ok := pkCache.Load(table); ok {
		return v.([]string)
	}
	q, ok := c.inner.(driver.QueryerContext)
	if !ok {
		return nil
	}
	rows, err := q.QueryContext(context.Background(), `SELECT a.attname FROM pg_index i
		JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
		WHERE i.indrelid=to_regclass($1) AND i.indisprimary ORDER BY array_position(i.indkey, a.attnum)`,
		[]driver.NamedValue{{Ordinal: 1, Value: table}})
	if err != nil {
		return nil
	}
	defer rows.Close()
	var cols []string
	dest := make([]driver.Value, 1)
	for rows.Next(dest) == nil {
		switch v := dest[0].(type) {
		case string:
			cols = append(cols, v)
		case []byte:
			cols = append(cols, string(v))
		}
	}
	if len(cols) > 0 {
		pkCache.Store(table, cols)
	}
	return cols
}

// ResetPKCache 建表或改表后清缓存（测试和切换用）。
func ResetPKCache() { pkCache.Range(func(k, _ any) bool { pkCache.Delete(k); return true }) }
