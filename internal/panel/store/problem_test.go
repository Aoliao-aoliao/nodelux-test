package store

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"io/fs"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
)

// 硬盘满了要说得出原因：直接写、在事务里写、写完要取编号的都算。
func TestWriteProblem(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer func() { st.DB.Close(); lastFail.Store(nil) }()
	if st.IsPG() {
		t.Skip("用的是 SQLite 才有的设置；PostgreSQL 的用真的小硬盘测")
	}
	if WriteProblem() != "" {
		t.Fatal("好好的不该有问题")
	}
	if _, err := st.DB.Exec(`PRAGMA max_page_count=1`); err != nil { // 不能再变大，和硬盘满了报的错一样
		t.Fatal(err)
	}
	big := strings.Repeat("x", 1<<20)
	if err := st.SetSetting("a", big); err == nil || !strings.Contains(WriteProblem(), "硬盘满了") {
		t.Errorf("错误 %v，原因 %q", err, WriteProblem())
	}
	lastFail.Store(nil)
	tx, err := st.DB.Begin()
	if err != nil {
		t.Fatal(err)
	}
	_, err = tx.Exec(`INSERT INTO settings(k,v) VALUES('b',?)`, big)
	if err == nil {
		err = tx.Commit()
	}
	_ = tx.Rollback()
	if err == nil || !strings.Contains(WriteProblem(), "硬盘满了") {
		t.Errorf("事务里：错误 %v，原因 %q", err, WriteProblem())
	}
	lastFail.Store(nil)
	var id int64
	if err := st.DB.QueryRow(`INSERT INTO merchants(name,admin_url,aff_url,created_at) VALUES(?,'','',1) RETURNING id`, big).Scan(&id); err == nil || !strings.Contains(WriteProblem(), "硬盘满了") {
		t.Errorf("取编号的：错误 %v，原因 %q", err, WriteProblem())
	}
	for msg, want := range map[string]string{"attempt to write a readonly database (8)": "只读", "disk I/O error (10)": "读写出错",
		"could not extend file: No space left on device": "硬盘满了", "UNIQUE constraint failed": "", "database is locked": ""} {
		if got := WhyNot(errors.New(msg)); (want == "") != (got == "") || !strings.Contains(got, want) {
			t.Errorf("%s → %q", msg, got)
		}
	}
}

// 分得清是哪边的硬盘。PostgreSQL 报错用的是它自己设的语言，要认错误码；写文件的也算。
func TestWhyNot(t *testing.T) {
	zh := &pgconn.PgError{Code: "53100", Message: "无法扩展文件 \"base/1/2\": 设备上没有空间"}
	for _, c := range []struct {
		err  error
		want string
	}{
		{zh, "PostgreSQL 所在的硬盘满了"},
		{fmt.Errorf("保存：%w", zh), "PostgreSQL 所在的硬盘满了"},
		{&fs.PathError{Op: "write", Path: "x", Err: syscall.ENOSPC}, "面板所在的硬盘满了"},
		{errors.New("database or disk is full (13)"), "面板所在的硬盘满了"},
		{&pgconn.PgError{Code: "23505", Message: "重复键违反唯一约束"}, ""},
		{nil, ""},
	} {
		if got := WhyNot(c.err); (c.want == "") != (got == "") || !strings.HasPrefix(got, c.want) || DiskFull(c.err) != (c.want != "") {
			t.Errorf("%v → %q", c.err, got)
		}
	}
}

type fullConn struct{ driver.Conn }

var errFull = errors.New("database or disk is full (13)")

func (fullConn) ExecContext(context.Context, string, []driver.NamedValue) (driver.Result, error) {
	return nil, errFull
}
func (fullConn) QueryContext(context.Context, string, []driver.NamedValue) (driver.Rows, error) {
	return nil, errFull
}

// halfway 第一行读得出来，第二行算不出来（整数溢出）
const halfway = `SELECT abs(x) FROM (SELECT 1 AS x UNION ALL SELECT -9223372036854775807-1) AS t`

func readAll(rows *sql.Rows, err error) error {
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
	}
	return rows.Err()
}

// 面板自己的库没读出来，页面要知道，不能当成没有；预编译的查询也算，读到一半出错的也算。写入失败、查别的库不算。
func TestReadFails(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.DB.Close()
	other, err := OpenSQLiteRaw(t.TempDir()+"/other.db", false)
	if err != nil {
		t.Fatal(err)
	}
	defer other.Close()
	var n int
	for _, c := range []struct {
		name string
		run  func() error
		want int64
	}{
		{"读得到", func() error { return st.DB.QueryRow(`SELECT COUNT(*) FROM settings`).Scan(&n) }, 0},
		{"读不到", func() error { return st.DB.QueryRow(`SELECT COUNT(*) FROM nope`).Scan(&n) }, 1},
		{"预编译的读不到", func() error {
			q, err := st.DB.Prepare(`SELECT COUNT(*) FROM nope WHERE a=?`)
			if err != nil {
				return err
			}
			defer q.Close()
			return q.QueryRow(1).Scan(&n)
		}, 1},
		{"写不进去", func() error { _, err := st.DB.Exec(`INSERT INTO nope VALUES(1)`); return err }, 0},
		{"别的库读不到", func() error { return other.QueryRow(`SELECT COUNT(*) FROM nope`).Scan(&n) }, 0},
		// 读到一半出错（数据库连接断了也是这样）：前面读到的那几行不是全部
		{"读到一半出错", func() error { return readAll(st.DB.Query(halfway)) }, 1},
		{"预编译的读到一半出错", func() error {
			q, err := st.DB.Prepare(halfway)
			if err != nil {
				return err
			}
			defer q.Close()
			return readAll(q.Query())
		}, 1},
		{"别的库读到一半出错", func() error { return readAll(other.Query(halfway)) }, 0},
	} {
		before := ReadFails()
		if err := c.run(); (err == nil) != (c.name == "读得到") {
			t.Errorf("%s：%v", c.name, err)
		}
		if got := ReadFails() - before; got != c.want {
			t.Errorf("%s：多记了 %d 次，应为 %d", c.name, got, c.want)
		}
	}
}

// 只有写面板正在用的库才算：压缩数据库要临时占一倍空间，它不够不等于硬盘满了；读数据、写别的库也不算。
func TestWriteProblemScope(t *testing.T) {
	defer lastFail.Store(nil)
	for _, c := range []struct {
		q                 string
		main, query, want bool
	}{
		{"UPDATE a SET b=1", true, false, true},
		{"INSERT INTO a VALUES(1) RETURNING id", true, true, true},
		{"VACUUM", true, false, false},
		{"UPDATE a SET b=1", false, false, false},
		{"SELECT * FROM a ORDER BY b", true, true, false},
	} {
		lastFail.Store(nil)
		w := &wrapConn{inner: fullConn{}, gate: c.main}
		if c.query {
			_, _ = w.QueryContext(context.Background(), c.q, nil)
		} else {
			_, _ = w.ExecContext(context.Background(), c.q, nil)
		}
		if got := WriteProblem() != ""; got != c.want {
			t.Errorf("%s（正在用的库 %v）：记下了 %v", c.q, c.main, got)
		}
	}
}

// notSent 还没发给数据库就失败的那种错（pgx 用这个办法标出来）。
type notSent struct{}

func (notSent) Error() string     { return "write failed" }
func (notSent) SafeToRetry() bool { return true }

// 写入报错以后，说不准有没有存上的只有一种：这条命令本身就是一次提交、已经发出去、连接在等回话时断了。
// 别的都确定没存上。说不准的包一层跟着错误走，只有发起那次写入的地方拿得到。
func TestUnsureAfter(t *testing.T) {
	sent := errors.New("unexpected EOF")
	for _, c := range []struct {
		name           string
		err            error
		commit, closed bool
		want           bool
	}{
		{"没出错", nil, true, true, false},
		{"发出去了，连接在等回话时断了", sent, true, true, true},
		{"数据库正被关掉，连接被掐断", &pgconn.PgError{Code: "57P01"}, true, true, true},
		{"数据库明确回了错，连接还在", &pgconn.PgError{Code: "23505"}, true, false, false},
		{"事务中途断开，整个事务都不算数", sent, false, true, false},
		{"还没发出去就失败", notSent{}, true, true, false},
		{"连接早就断了，这一次根本没发", driver.ErrBadConn, true, true, false},
	} {
		if got := unsureAfter(c.err, c.commit, c.closed); got != c.want {
			t.Errorf("%s：说不准 %v，应该是 %v", c.name, got, c.want)
		}
	}
	// 说不准的错误包一层再还回去：外面再包几层也认得出，显示的是给人看的那句话，数据库的原话还取得出来
	raw := &pgconn.PgError{Code: "57P01", Message: "terminating connection due to administrator command"}
	var err error = &unsureErr{raw}
	outer := errors.Join(errors.New("保存节点"), err)
	var pe *pgconn.PgError
	if !Unsure(err) || !Unsure(outer) {
		t.Error("包起来以后要认得出是说不准，外面再包一层也一样")
	}
	if Unsure(raw) || Unsure(nil) || Unsure(sent) {
		t.Error("别的错误不能认成说不准")
	}
	if err.Error() != UnsureText {
		t.Errorf("显示出来的应该是给人看的那句话：%s", err.Error())
	}
	if UnsureCause(outer) != error(raw) || UnsureCause(sent) != nil || !errors.As(outer, &pe) || pe.Code != "57P01" {
		t.Error("数据库的原话要取得出来")
	}
}

// 说不准有没有存上的写入马上再做一遍：第二遍成了就是存上了；确定没存上的不多做；第二遍还不成的不改口，还是说不准。
// 只给「做两遍结果一样」的写入用（设置整项覆盖、节点整行写入和删除），所以最多两遍。
func TestAgain(t *testing.T) {
	raw := errors.New("unexpected EOF")
	var unsure error = &unsureErr{raw}
	wrapped := fmt.Errorf("保存节点：%w", unsure)
	for _, c := range []struct {
		name  string
		errs  []error // 每一遍各回什么
		calls int     // 一共该做几遍
		want  error
	}{
		{"一遍就成", []error{nil}, 1, nil},
		{"确定没存上的不再做", []error{raw}, 1, raw},
		{"说不准的再做一遍，成了就算存上", []error{unsure, nil}, 2, nil},
		{"外面包了一层的也认得", []error{wrapped, nil}, 2, nil},
		{"第二遍确定没成：第一遍存没存上还是不知道", []error{unsure, raw}, 2, unsure},
		{"第二遍也说不准：只做两遍", []error{unsure, unsure, nil}, 2, unsure},
	} {
		n := 0
		got := Again(func() error { n++; return c.errs[n-1] })
		if n != c.calls {
			t.Errorf("%s：做了 %d 遍，应该是 %d 遍", c.name, n, c.calls)
		}
		if got != c.want {
			t.Errorf("%s：回的是 %v，应该是 %v", c.name, got, c.want)
		}
	}

	// 一次写入和它的第二遍中间，别的这样的写入插不进来：插进来的话，第二遍会把人家刚写的盖回旧值
	var mu sync.Mutex
	var order []string
	note := func(s string) { mu.Lock(); order = append(order, s); mu.Unlock() }
	started, done := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(done)
		n := 0
		_ = Again(func() error {
			n++
			note(fmt.Sprint("a", n))
			if n == 1 {
				close(started)
				time.Sleep(100 * time.Millisecond) // 留出时间，看另一条会不会插进来
				return unsure
			}
			return nil
		})
	}()
	<-started
	_ = Again(func() error { note("b"); return nil })
	<-done
	if got := strings.Join(order, " "); got != "a1 a2 b" {
		t.Errorf("两遍中间被别的写入插进来了：%s，应该是 a1 a2 b", got)
	}
}
