//go:build linux

package main

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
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
	go func() {
		r := runExec(ctx, protocol.ExecReq{ID: "a", Script: "touch " + mark})
		done(r)
		res <- r
	}()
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
	if r := runExec(context.Background(), protocol.ExecReq{ID: "b", Script: "echo hi"}); r.ExitCode != 0 || r.Output != "hi\n" {
		t.Fatalf("正常执行不对：%+v", r)
	}
}

// 脚本里读标准输入的命令不能吃掉后面的内容；留了后台进程照样算成功；输出上限传大了不能反而变小。
func TestExecScript(t *testing.T) {
	cfgFile = filepath.Join(t.TempDir(), "agent.json")
	on := true
	if err := saveConfig(cfgFile, config{APIKey: "k", AllowExec: &on}); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		name string
		q    protocol.ExecReq
		code int
		out  string
	}{
		{"读标准输入", protocol.ExecReq{ID: "s1", Script: "cat >/dev/null\nread x\necho after\nexit 3"}, 3, "after\n"},
		{"后台进程", protocol.ExecReq{ID: "s2", Script: "sleep 5 &\necho ok"}, 0, "ok\n"},
		{"输出上限", protocol.ExecReq{ID: "s3", Script: "head -c 200000 /dev/zero | tr '\\0' a", MaxOutput: 3 << 20}, 0, strings.Repeat("a", 200000)},
	} {
		r := runExec(context.Background(), c.q)
		if r.ExitCode != c.code || r.Output != c.out || r.Truncated || r.Error != "" {
			t.Errorf("%s：退出码 %d，输出 %d 字节，截断 %v，错误 %q", c.name, r.ExitCode, len(r.Output), r.Truncated, r.Error)
		}
	}
}

// 进不去 /root（用普通账号装的）就在当前账号的主目录里跑，不能每次都失败。
func TestScriptDir(t *testing.T) {
	root, home := t.TempDir(), t.TempDir()
	t.Setenv("HOME", home)
	if d := scriptDir(root); d != root {
		t.Errorf("能进去就用它：%s", d)
	}
	if d := scriptDir(root + "/none"); d != home {
		t.Errorf("不存在的要换成主目录：%s", d)
	}
	if os.Getuid() != 0 { // root 不受目录权限限制，测不出来
		if err := os.Chmod(root, 0); err != nil {
			t.Fatal(err)
		}
		defer os.Chmod(root, 0o700)
		if d := scriptDir(root); d != home {
			t.Errorf("进不去的要换成主目录：%s", d)
		}
	}
	t.Setenv("HOME", home+"/none")
	if d := scriptDir(root + "/none"); d != "/" {
		t.Errorf("都没有就用 /：%s", d)
	}
}

// 断线时跑完的脚本，重连后要补送结果；面板确认收到后不再送。
func TestExecResultResent(t *testing.T) {
	execDone = nil // 清掉别的测试留下的结果
	_, done := trackExec(context.Background(), "r1")
	if !slices.Contains(execIDs(), "r1") {
		t.Fatal("正在跑的脚本没有报给面板")
	}
	done(protocol.ExecResult{ID: "r1", Output: "x"})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	flushExec(ctx, func(protocol.ExecResult) error { return errors.New("断线") })
	if !slices.Contains(execIDs(), "r1") {
		t.Fatal("没送到的结果被丢掉了")
	}
	got := make(chan protocol.ExecResult, 4)
	go flushExec(ctx, func(r protocol.ExecResult) error { got <- r; return nil })
	select {
	case r := <-got:
		if r.ID != "r1" || r.Output != "x" {
			t.Fatalf("补送的结果不对：%+v", r)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("重连后没有补送结果")
	}
	ackExec("r1")
	if slices.Contains(execIDs(), "r1") {
		t.Fatal("面板确认后结果还留着")
	}
}
