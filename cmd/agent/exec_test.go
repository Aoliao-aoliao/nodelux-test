//go:build linux

package main

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"nodelux/internal/protocol"
)

// 排队中的脚本点了取消，就不能再执行。
func TestExecCancelWhileQueued(t *testing.T) {
	dir := t.TempDir()
	cfgFile = filepath.Join(dir, "agent.json")
	on := true
	if err := saveConfig(cfgFile, config{APIKey: "k", AllowExec: &on}); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < cap(execSlot); i++ {
		execSlot <- struct{}{}
	}
	mark := filepath.Join(dir, "ran")
	ctx, done := trackExec(context.Background(), "a")
	res := make(chan protocol.ExecResult, 1)
	go func() { defer done(); res <- runExec(ctx, protocol.ExecReq{ID: "a", Script: "touch " + mark}) }()
	time.Sleep(100 * time.Millisecond)
	cancelExec("a")
	select {
	case r := <-res:
		if r.Error != "已取消" {
			t.Fatalf("结果不对：%+v", r)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("取消后还在排队")
	}
	for i := 0; i < cap(execSlot); i++ {
		<-execSlot
	}
	if _, err := os.Stat(mark); err == nil {
		t.Fatal("取消的脚本还是执行了")
	}
	ctx, done = trackExec(context.Background(), "b")
	defer done()
	if r := runExec(ctx, protocol.ExecReq{ID: "b", Script: "echo hi"}); r.ExitCode != 0 || r.Output != "hi\n" {
		t.Fatalf("正常执行不对：%+v", r)
	}
}
