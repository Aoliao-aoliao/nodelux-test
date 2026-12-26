package store

import (
	"errors"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"modernc.org/sqlite"
)

// 硬盘满了、变成只读时，每个地方都只会说「保存失败」。这里记下最近一次写不进去的原因，提示里好说清楚。

type writeFail struct {
	why string
	at  time.Time
}

var lastFail atomic.Pointer[writeFail]

const failFresh = 90 * time.Second // 探针每分钟都在写库：这么久没再失败就是好了

// DiskFull 是不是因为硬盘空间不够。先认错误码：PostgreSQL 报错用的是它自己设的语言，不一定是英文。
func DiskFull(err error) bool {
	if err == nil {
		return false
	}
	var pe *pgconn.PgError
	var se *sqlite.Error
	if errors.As(err, &pe) && pe.Code == "53100" || errors.As(err, &se) && se.Code()&0xff == 13 || errors.Is(err, syscall.ENOSPC) { // 13 是 SQLITE_FULL
		return true
	}
	m := strings.ToLower(err.Error())
	return strings.Contains(m, "disk is full") || strings.Contains(m, "no space left on device")
}

// WhyNot 写数据库、写文件报的错是不是硬盘的问题；是的话返回给人看的原因，不是返回空。
// PostgreSQL 可能在别的机器上，要说清楚是哪边的硬盘。
func WhyNot(err error) string {
	if err == nil {
		return ""
	}
	who := "面板"
	var pe *pgconn.PgError
	if errors.As(err, &pe) {
		who = "PostgreSQL "
	}
	m := strings.ToLower(err.Error())
	switch {
	case DiskFull(err):
		return who + "所在的硬盘满了，数据存不进去。清理出空间后会自动恢复"
	case strings.Contains(m, "readonly database"), strings.Contains(m, "read-only file system"):
		return who + "的数据目录变成只读了，数据存不进去（常见原因是硬盘出错，或目录的权限、所有者不对）"
	case strings.Contains(m, "disk i/o error"):
		return who + "所在的硬盘读写出错，数据存不进去，请检查硬盘"
	}
	return ""
}

// noteWrite 记下写库失败的原因（main：写的是面板正在用的库），原样返回错误。
func noteWrite(err error, main bool) error {
	if main {
		if why := WhyNot(err); why != "" {
			lastFail.Store(&writeFail{why, time.Now()})
		}
	}
	return err
}

// UnsureText 写库时连接正好断开（命令发出去了，没等到数据库回话）：这一次有没有存上，面板不知道。
// 照实说，不一口咬定没存上：其实存上了的，再做一遍有些会变成两份（加节点、续费、记一笔账）。
const UnsureText = "和数据库的连接正好在保存时断开了，这一次不确定有没有存上。请刷新页面看一下，没存上再做一次"

// unsureErr 这一次写入说不准有没有存上（见 driver.go 的 unsure）。包在数据库报的错外面，跟着错误一路回到发起这次写入的地方：
// 谁的写入被掐断，谁拿到它。直接显示出来的就是 UnsureText，数据库的英文原话用 UnsureCause 取。
type unsureErr struct{ cause error }

func (e *unsureErr) Error() string { return UnsureText }
func (e *unsureErr) Unwrap() error { return e.cause }

// UnsureCause err 是「说不准有没有存上」时，返回数据库当时报的错（记日志用）；不是就返回 nil。
func UnsureCause(err error) error {
	var u *unsureErr
	if errors.As(err, &u) {
		return u.cause
	}
	return nil
}

// Unsure err 是不是「说不准有没有存上」：页面要照实说不确定，不能说成没存上。
func Unsure(err error) bool { return UnsureCause(err) != nil }

var againMu sync.Mutex

// Again 做一次写入；说不准有没有存上的（见 Unsure），马上再做一遍。只能用在「做两遍结果一样」的写入上：整行覆盖、按主键删除。
// 第一遍其实存上了，第二遍等于没改；没存上，第二遍补上——存上了就接着往下做，不用让人去刷新确认。
// 第二遍也不成（数据库还没恢复），回第一遍的错：到底存没存上还是不知道。加一条、加一笔这类做两遍会变成两份的不能用。
// 一次写入连同它的第二遍排在一起做（againMu），中间不让另一条这样的写入插进来：连接断开时排在后面的写入会先拿到新连接，
// 插进来的话，第二遍会把人家刚写的盖回旧值。write 里只能写库，不能再调用别的 Again（会自己等自己）。
func Again(write func() error) error {
	againMu.Lock()
	defer againMu.Unlock()
	err := write()
	if Unsure(err) && write() == nil {
		return nil
	}
	return err
}

var readFails atomic.Int64

// ReadFails 面板自己的数据库，查询一共失败过几次。算之前、算完各看一次，不一样就是有数据没读出来，结果可能是缺的。
func ReadFails() int64 { return readFails.Load() }

// WriteProblem 现在数据存不进去的原因，正常时是空的。
func WriteProblem() string {
	if f := lastFail.Load(); f != nil && time.Since(f.at) < failFresh {
		return f.why
	}
	return ""
}
