package server

import (
	"context"
	"log/slog"
	"runtime/debug"
	"time"
)

// guard 用在后台协程开头（defer guard(...)）：出错只记日志，不让整个面板退出。
func guard(log *slog.Logger, what string) {
	if r := recover(); r != nil {
		log.Error("后台任务出错，已跳过", "task", what, "err", r, "stack", string(debug.Stack()), "source", "system")
	}
}

// KeepRunning 运行常驻任务；中途出错就记下来，过几秒重新开始。
func KeepRunning(ctx context.Context, log *slog.Logger, what string, fn func(context.Context)) {
	for {
		done := false
		func() {
			defer guard(log, what)
			fn(ctx)
			done = true
		}()
		if done || ctx.Err() != nil {
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(5 * time.Second):
		}
	}
}
