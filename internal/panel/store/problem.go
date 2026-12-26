package store

import (
	"errors"
	"strings"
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

// 写库时连接正好断开（命令发出去了，没等到数据库回话）：这一次有没有存上，面板不知道。见 driver.go 的 noteUnsure。
// 只管紧跟着的那一次报错：别的请求过一会儿再失败，不该也说成「说不准」。
var lastUnsure atomic.Int64 // 最近一次是什么时候（UnixNano），0 是没有过

const unsureFresh = 3 * time.Second

// UnsureFresh 「说不准」只对这么久以内的报错说。
func UnsureFresh() time.Duration { return unsureFresh }

// WriteUnsure 刚才那次写入是不是说不准有没有存上。
func WriteUnsure() bool {
	at := lastUnsure.Load()
	return at != 0 && time.Since(time.Unix(0, at)) < unsureFresh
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
