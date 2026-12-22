package server

import (
	"fmt"
	"net/netip"
	"strings"
	"time"
)

// alertingNodes 正在告警（还没恢复）的节点数。
func (s *Server) alertingNodes() int {
	traffic := map[string]bool{} // 流量到了提醒线要到下个周期才会恢复，不算「异常」
	for _, r := range s.rulesCached() {
		if r["type"] == "traffic-threshold" {
			traffic[fmt.Sprint(r["id"])] = true
		}
	}
	n := s.nt()
	n.mu.Lock()
	defer n.mu.Unlock()
	sids := map[string]bool{}
	for k, st := range n.state {
		id, target, _ := strings.Cut(k, "|")
		if !st.Firing || traffic[id] || !strings.HasPrefix(target, "sid:") {
			continue
		}
		sid, _, _ := strings.Cut(strings.TrimPrefix(target, "sid:"), ":")
		sids[sid] = true
	}
	return len(sids)
}

// loginCounts 今天的登录成功、失败次数，近 30 天的登录次数，以及因为失败太多正被限制的 IP 数。
func (s *Server) loginCounts() (today, failed, total, locked int) {
	now := time.Now().In(cst)
	day := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, cst)
	const n = `SELECT COUNT(*) FROM audit_logs WHERE created_at>=? AND event_type=?` // 审计时间按毫秒存
	_ = s.store.DB.QueryRow(n, day.UnixMilli(), "login_success").Scan(&today)
	_ = s.store.DB.QueryRow(n, day.UnixMilli(), "login_failure").Scan(&failed)
	_ = s.store.DB.QueryRow(n, day.AddDate(0, 0, -30).UnixMilli(), "login_success").Scan(&total)
	return today, failed, total, s.loginLimit.blocked(loginMax)
}

// blocked 正被限制登录的 IP 数（探针注册等带前缀的不算）。
func (l *limiter) blocked(max int) int {
	l.mu.Lock()
	defer l.mu.Unlock()
	cut, n := time.Now().Add(-limitSpan), 0
	for k, ts := range l.hits {
		if _, err := netip.ParseAddr(strings.TrimSuffix(k, "/64")); err != nil { // IPv6 按 /64 记
			continue
		}
		c := 0
		for _, t := range ts {
			if t.After(cut) {
				c++
			}
		}
		if c >= max {
			n++
		}
	}
	return n
}
