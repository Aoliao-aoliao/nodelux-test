package main

import (
	"os"

	"golang.org/x/sys/unix"
)

// isTTY 标准输入是不是真正的终端（/dev/null、管道都不算），不是就不停下来等输入。
func isTTY() bool {
	_, err := unix.IoctlGetTermios(int(os.Stdin.Fd()), unix.TCGETS)
	return err == nil
}
