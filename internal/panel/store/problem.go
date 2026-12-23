package store

import (
	"strings"
	"sync/atomic"
	"time"
)

// 硬盘满了、变成只读时，每个地方都只会说「保存失败」。这里记下最近一次写不进去的原因，提示里好说清楚。

type writeFail struct {
	why string
	at  time.Time
}

var lastFail atomic.Pointer[writeFail]

const failFresh = 90 * time.Second // 探针每分钟都在写库：这么久没再失败就是好了

// DiskFull 是不是因为硬盘空间不够。
func DiskFull(err error) bool {
	if err == nil {
		return false
	}
	m := strings.ToLower(err.Error())
	return strings.Contains(m, "disk is full") || strings.Contains(m, "no space left on device")
}

// WhyNot 数据库报的错是不是硬盘的问题；是的话返回给人看的原因，不是返回空。
func WhyNot(err error) string {
	if err == nil {
		return ""
	}
	m := strings.ToLower(err.Error())
	switch {
	case DiskFull(err):
		return "硬盘满了，数据存不进去。清理出空间后会自动恢复"
	case strings.Contains(m, "readonly database"), strings.Contains(m, "read-only file system"):
		return "数据目录变成只读了，数据存不进去（常见原因是硬盘出错，或目录的权限、所有者不对）"
	case strings.Contains(m, "disk i/o error"):
		return "硬盘读写出错，数据存不进去，请检查硬盘"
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

// WriteProblem 现在数据存不进去的原因，正常时是空的。
func WriteProblem() string {
	if f := lastFail.Load(); f != nil && time.Since(f.at) < failFresh {
		return f.why
	}
	return ""
}
