//go:build !windows

package main

import (
	"os/exec"
	"strings"
	"syscall"
)

// prepCmd 脚本单独一个进程组，超时 / 取消时连同它启动的子进程一起结束。
func prepCmd(c *exec.Cmd) {
	c.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	c.Cancel = func() error {
		if c.Process != nil {
			return syscall.Kill(-c.Process.Pid, syscall.SIGKILL)
		}
		return nil
	}
}

func stringsReader(s string) *strings.Reader { return strings.NewReader(s) }
