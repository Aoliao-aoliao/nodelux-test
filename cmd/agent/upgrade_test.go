package main

import (
	"os"
	"path/filepath"
	"testing"
)

// Unraid 在线升级后把新程序写回 U 盘；没有 U 盘文件时什么都不做。
func TestSyncUnraid(t *testing.T) {
	dir := t.TempDir()
	exe, usb := filepath.Join(dir, "agent"), filepath.Join(dir, "usb")
	if err := os.WriteFile(exe, []byte("new"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := syncUnraid(exe, usb); err != nil || fileExists(usb) {
		t.Fatalf("不是 Unraid 也写了文件：%v", err)
	}
	if err := os.WriteFile(usb, []byte("old version"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := syncUnraid(exe, usb); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(usb); string(b) != "new" || fileExists(usb+".new") {
		t.Fatalf("U 盘上的程序是 %q", b)
	}
}
