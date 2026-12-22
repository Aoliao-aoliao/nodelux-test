package tasks

import (
	"context"
	"encoding/json"
	"sync"
	"time"

	"nodelux/internal/protocol"
)

var running sync.Map // 任务 ID → 取消函数

// Cancel 取消正在执行的任务（后台点"取消"）。
func Cancel(id string) {
	if f, ok := running.Load(id); ok {
		f.(context.CancelFunc)()
	}
}

// Run 按任务类型执行，结果打包成 AgentTaskResult。
func Run(ctx context.Context, t protocol.AgentTask) protocol.AgentTaskResult {
	to := time.Duration(t.TimeoutSec) * time.Second
	if to <= 0 || to > 65*time.Minute {
		to = 3 * time.Minute
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	running.Store(t.ID, cancel)
	defer running.Delete(t.ID)
	out := protocol.AgentTaskResult{ID: t.ID}
	if t.Kind == "mtr" { // 同时最多跑 2 个，排队的时间不算进超时
		select {
		case mtrSem <- struct{}{}:
			defer func() { <-mtrSem }()
		case <-ctx.Done():
			out.Status, out.Error = "failed", "已取消"
			return out
		case <-time.After(30 * time.Minute):
			out.Status, out.Error = "failed", "排队等待超时"
			return out
		}
	}
	ctx, stop := context.WithTimeout(ctx, to)
	defer stop()
	var res any
	var err error
	switch t.Kind {
	case "mtr":
		var p protocol.MTRParams
		if err = json.Unmarshal(t.Params, &p); err == nil {
			res, err = RunMTR(ctx, p)
		}
	case "unlock":
		var p protocol.UnlockParams
		if err = json.Unmarshal(t.Params, &p); err == nil {
			res, err = RunUnlock(ctx, p)
		}
	case "tcping":
		var p TCPingParams
		if err = json.Unmarshal(t.Params, &p); err == nil {
			res, err = RunTCPing(ctx, p)
		}
	case "iperf3":
		var p IperfParams
		if err = json.Unmarshal(t.Params, &p); err == nil {
			res, err = RunIperf(ctx, p)
		}
	default:
		out.Status, out.Error = "failed", "探针不支持该任务："+t.Kind
		return out
	}
	if err != nil {
		out.Status, out.Error = "failed", err.Error()
		return out
	}
	out.Status = "done"
	out.Result, _ = json.Marshal(res)
	return out
}
