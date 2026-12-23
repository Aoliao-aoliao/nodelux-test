package store

import (
	"syscall"

	"golang.org/x/sys/unix"
)

// sockTimeout 发出去的数据 30 秒没人应答就断开连接。查询跑得久不受影响：对方系统收到就会应答。
func sockTimeout(_, _ string, c syscall.RawConn) error {
	return c.Control(func(fd uintptr) {
		_ = unix.SetsockoptInt(int(fd), unix.IPPROTO_TCP, unix.TCP_USER_TIMEOUT, 30_000)
	})
}
