//go:build linux

package server

import (
	"os/exec"
	"syscall"
)

// setPdeathsig 主控退出时插件进程跟着退出
func setPdeathsig(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Pdeathsig: syscall.SIGKILL, Setpgid: true}
}
