package server

import (
	"fmt"
	"slices"
	"strings"
	"time"

	"nodelux/internal/panel/nq"
	"nodelux/internal/panel/store"
)

// 告警状态（哪些规则正在告警、提醒到第几次）存进数据库：
// 面板重启后，还没恢复的告警不会重发一遍，恢复时也不会漏掉恢复通知。

const (
	keyAlertState  = "notify.alert_state"
	alertStateKeep = 30 * 86400 // 已恢复的状态留多久（最短告警间隔要用）
)

func (s *Server) loadAlertState() {
	saved := map[string]*alertState{}
	if _, err := s.store.GetSetting(keyAlertState, &saved); err != nil {
		return
	}
	n := s.nt()
	n.mu.Lock()
	defer n.mu.Unlock()
	for k, st := range saved {
		if st != nil && n.state[k] == nil {
			st.notAfter(time.Now().Unix())
			n.state[k] = st
		}
	}
}

// notAfter 记下的时间不能比现在晚（系统时间跳到过将来、又改回来了），不然「多久内不重复提醒」要等到那一天才算过完。
func (st *alertState) notAfter(now int64) {
	for _, p := range []*int64{&st.FiredAt, &st.LastSent, &st.RecoveredAt, &st.Since} {
		*p = min(*p, now)
	}
}

// saveAlertState 状态有变化时写回数据库；只留还有用的。
func (s *Server) saveAlertState(now time.Time) {
	n := s.nt()
	n.mu.Lock()
	if !n.dirty {
		n.mu.Unlock()
		return
	}
	n.dirty = false
	out := map[string]alertState{}
	for k, st := range n.state {
		if st.Firing || now.Unix()-max(st.RecoveredAt, st.LastSent, st.FiredAt) < alertStateKeep {
			out[k] = *st
		}
	}
	n.mu.Unlock()
	if err := s.store.SetSetting(keyAlertState, out); err != nil {
		s.log.Warn("告警状态没有存下来", "err", err, "source", "notification")
		n.mu.Lock()
		n.dirty = true
		n.mu.Unlock()
	}
}

// clearState 去掉一个对象的告警状态（不发恢复通知）。
func (n *notifier) clearState(id string) {
	n.mu.Lock()
	defer n.mu.Unlock()
	if _, has := n.state[id]; has {
		delete(n.state, id)
		n.dirty = true
	}
}

// dropMissing 去掉以 prefix 开头、但已经不在 keep 里的状态（例如拔掉的硬盘）。
func (n *notifier) dropMissing(prefix string, keep []string) {
	n.mu.Lock()
	defer n.mu.Unlock()
	for k := range n.state {
		if strings.HasPrefix(k, prefix) && !slices.Contains(keep, k) {
			delete(n.state, k)
			n.dirty = true
		}
	}
}

// pruneAlertState 规则、节点、监控目标已经不在，或者不再归这条规则管的，状态也去掉，
// 不然它们会一直算在「正在告警」里。
func (s *Server) pruneAlertState(rules []map[string]any, servers []*store.Server) {
	byID, nodes := map[string]map[string]any{}, map[string]*store.Server{}
	for _, r := range rules {
		byID[fmt.Sprint(r["id"])] = r
	}
	for _, v := range servers {
		nodes[v.SID] = v
	}
	covers := func(r map[string]any, sid string) bool {
		v := nodes[sid]
		return v != nil && v.Status != 0 && inScope(mm(r["scope_json"]), v)
	}
	target := func(tid string) *nq.Target {
		if s.nq == nil {
			return nil
		}
		return s.nq.Target(tid)
	}
	gone := func(k string) bool {
		id, key, _ := strings.Cut(k, "|")
		r := byID[id]
		if r == nil || !ruleEnabled(r) {
			return true
		}
		kind, rest, _ := strings.Cut(key, ":")
		switch kind {
		case "sid":
			sid, _, _ := strings.Cut(rest, ":")
			v := nodes[sid]
			return !covers(r, sid) || takenOver(rules, r, v) || r["type"] == "traffic-threshold" && v.TrafficLimit <= 0 // 改成不限流量了
		case "monitor": // 按监控目标分开算，和判断告警时一致
			tid, sid, _ := strings.Cut(rest, ":")
			return !s.probes(nodes[sid], target(tid)) || !covers(r, sid) || monitorTaken(rules, r, nodes[sid], tid)
		case "target":
			t := target(rest)
			return t == nil || !watchesService(rules, r, rest) || !slices.ContainsFunc(servers, func(v *store.Server) bool { return s.probes(v, t) })
		case "route":
			sid, _, _ := strings.Cut(rest, "|")
			return nodes[sid] == nil
		}
		return false
	}
	n := s.nt()
	n.mu.Lock()
	keys := make([]string, 0, len(n.state))
	for k := range n.state {
		keys = append(keys, k)
	}
	n.mu.Unlock()
	for _, k := range keys {
		if gone(k) {
			n.clearState(k)
		}
	}
}

// summaryDue 到点该发的状态汇总：过点 10 分钟内没发过就补发（例如那一分钟面板正好在重启）。
// 同时有几个时间点到了只发一次，marks 里都记上。
func summaryDue(times []string, marks map[string]string, changedAt int64, now time.Time) bool {
	n, due := now.In(cst), false
	for _, hm := range times {
		m, okT := parseHM(hm)
		if !okT {
			continue
		}
		at := time.Date(n.Year(), n.Month(), n.Day(), m/60, m%60, 0, 0, cst)
		if at.After(n) {
			at = at.AddDate(0, 0, -1)
		}
		day := at.Format("2006-01-02")
		if n.Sub(at) >= 10*time.Minute || marks[hm] == day {
			continue
		}
		if n.Sub(at) >= time.Minute && at.Unix() < changedAt-60 { // 过点之后才加的时间，从下一次开始
			continue
		}
		marks[hm], due = day, true
	}
	return due
}
