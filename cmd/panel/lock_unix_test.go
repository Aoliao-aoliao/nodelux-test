//go:build linux || darwin || freebsd

package main

import (
	"errors"
	"testing"
	"time"
)

// 一个数据目录只能开一个面板；前一个退出后，等着的能接上。
func TestLockData(t *testing.T) {
	dir := t.TempDir() + "/data"
	a, err := lockData(dir, 0)
	if err != nil || a == nil {
		t.Fatal(a, err)
	}
	if f, err := lockData(dir, 300*time.Millisecond); f != nil || !errors.Is(err, errDataInUse) {
		t.Fatalf("第二个应该开不了：%v %v", f, err)
	}
	time.AfterFunc(300*time.Millisecond, func() { _ = a.Close() })
	b, err := lockData(dir, 5*time.Second)
	if err != nil || b == nil {
		t.Fatal("前一个退出后应该能接上", err)
	}
	_ = b.Close()
	if f, err := lockData("/dev/null/x", 0); f != nil || err != nil { // 目录建不了，留给打开数据库时报错
		t.Error(f, err)
	}
}
