//go:build !windows

package main

import (
	"os"
	"syscall"
)

// replaceExe 用新文件换掉正在运行的程序，旧版本留成 .old（硬链接不行就不留）。
func replaceExe(tmp, exe string) error {
	_ = os.Remove(exe + ".old")
	_ = os.Link(exe, exe+".old")
	return os.Rename(tmp, exe)
}

// restartSelf 用新文件原地重启（进程号不变，systemd / Docker 下都可用）；失败就退出，交给服务管理器拉起。
func restartSelf(exe string) {
	_ = syscall.Exec(exe, os.Args, os.Environ())
	os.Exit(0)
}
