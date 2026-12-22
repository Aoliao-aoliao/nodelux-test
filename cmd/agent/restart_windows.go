//go:build windows

package main

import (
	"os"
	"os/exec"
)

// replaceExe Windows 不能覆盖正在运行的程序，但可以改名：先把旧的改成 .old，再放上新的；放不上就改回来。
func replaceExe(tmp, exe string) error {
	old := exe + ".old"
	_ = os.Remove(old)
	if err := os.Rename(exe, old); err != nil {
		return err
	}
	if err := os.Rename(tmp, exe); err != nil {
		_ = os.Rename(old, exe)
		return err
	}
	return nil
}

// restartSelf 安装脚本建的计划任务会在探针退出后重新拉起；不是它拉起的，就自己启动新进程再退出。
func restartSelf(exe string) {
	if os.Getenv("NODELUX_SUPERVISED") != "1" {
		c := exec.Command(exe, os.Args[1:]...)
		c.Stdout, c.Stderr = os.Stdout, os.Stderr
		_ = c.Start()
	}
	os.Exit(0)
}
