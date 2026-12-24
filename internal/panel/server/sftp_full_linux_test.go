package server

import (
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
)

// 节点硬盘满了：直接说是硬盘满了，不能说成「目录非空」；没传完的文件要删掉，原来的文件不变。
func TestUploadDiskFull(t *testing.T) {
	if os.Getuid() != 0 {
		t.Skip("要 root 才能挂一块小硬盘")
	}
	e := newSecEnv(t, "public")
	c, _ := sftpNode(t)
	e.useSFTP(c)
	dir := t.TempDir()
	mustDo(t, syscall.Mount("tmpfs", dir, "tmpfs", 0, "size=2m"))
	t.Cleanup(func() { _ = syscall.Unmount(dir, 0) })
	p := filepath.Join(dir, "x")
	mustDo(t, os.WriteFile(p, []byte("原来的"), 0o600))
	up := func(size int) (int, string) {
		return e.sftp("POST", "upload", map[string]any{"path": p, "overwrite": true, "content": base64.StdEncoding.EncodeToString(make([]byte, size))})
	}
	if c, b := up(4 << 20); c != 400 || !strings.Contains(b, "硬盘满了") || strings.Contains(b, "目录") {
		t.Errorf("传一个放不下的文件：%d %s", c, b)
	}
	ents, err := os.ReadDir(dir)
	mustDo(t, err)
	if b, _ := os.ReadFile(p); string(b) != "原来的" || len(ents) != 1 {
		t.Errorf("没传完的要删掉，原来的文件不变：%d 个文件，内容 %d 字节", len(ents), len(b))
	}
	if c, b := up(1 << 20); c != 200 {
		t.Errorf("放得下的照样能传：%d %s", c, b)
	}
}
