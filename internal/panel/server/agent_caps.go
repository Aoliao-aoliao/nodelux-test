package server

import (
	"context"
	"strings"
	"sync"
	"time"

	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

// detectCaps 「Agent 能力检测」：看有没有在上报，再让探针真的 Ping、TCPing 本机一次。
func (s *Server) detectCaps(ctx context.Context, v *store.Server) map[string]any {
	out := map[string]any{"online": false, "agentVersion": nullStr(v.AgentVersion), "capabilities": []any{}}
	l, found := s.hub.Snapshot()[v.SID]
	if !found || !l.Online(time.Now()) {
		why := "探针不在线"
		if v.Status == 0 {
			why = "节点已停用，先启用"
		} else if e := s.passiveWhy(v); e != "" {
			why += "：" + e
		}
		off := map[string]any{"available": false, "reason": why}
		out["stat"], out["ping"], out["tcping"] = off, off, off
		return out
	}
	out["online"] = true
	if l.Stat.Version != "" {
		out["agentVersion"] = l.Stat.Version
	}
	if l.Stat.Capabilities != nil {
		out["capabilities"] = l.Stat.Capabilities
	}
	out["stat"] = map[string]any{"available": true, "reason": "上报正常"}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	var wg sync.WaitGroup
	var mu sync.Mutex
	for _, kind := range []string{"ping", "tcping"} {
		wg.Go(func() {
			res, err := s.runProbe(ctx, v.SID, protocol.ProbeTask{ID: "caps", Type: kind, Host: "127.0.0.1", Port: 80, Family: "ipv4"}, 1)
			c := capResult(res, err)
			mu.Lock()
			out[kind] = c
			mu.Unlock()
		})
	}
	wg.Wait()
	return out
}

// capResult 端口没开、目标不回应也说明探针能测；只有探测本身没做成才算不可用。
func capResult(res protocol.ProbeResult, err error) map[string]any {
	switch {
	case err != nil:
		return map[string]any{"available": false, "reason": "探针没有返回结果"}
	case res.FailureKind == "unsupported" || res.FailureKind == "error" && strings.HasPrefix(res.Error, "Ping 失败"):
		return map[string]any{"available": false, "reason": res.Error}
	}
	return map[string]any{"available": true, "reason": "检测正常"}
}
