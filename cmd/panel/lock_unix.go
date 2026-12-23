//go:build linux || darwin || freebsd

package main

import (
	"errors"
	"os"
	"path/filepath"
	"syscall"
	"time"
)

// lockData 占住数据目录，返回的文件要一直开着，进程一退出系统就自动放开。
// 两个面板同时用一个数据目录：通知发两遍、定时任务跑两遍、探针连到哪个哪个才显示在线。
// 更新、重启时上一个可能还在收尾，最多等 wait；还占着就返回 errDataInUse。
func lockData(dir string, wait time.Duration) (*os.File, error) {
	if os.MkdirAll(dir, 0o700) != nil {
		return nil, nil // 建不了目录，后面打开数据库时会报
	}
	f, err := os.OpenFile(filepath.Join(dir, "panel.lock"), os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, nil
	}
	for end := time.Now().Add(wait); ; time.Sleep(200 * time.Millisecond) {
		err = syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB)
		switch {
		case err == nil:
			return f, nil
		case errors.Is(err, syscall.EINTR):
		case !errors.Is(err, syscall.EWOULDBLOCK): // 有的网络盘不支持加锁
			_ = f.Close()
			return nil, nil
		case time.Now().After(end):
			_ = f.Close()
			return nil, errDataInUse
		}
	}
}
