package server

import (
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"nodelux/internal/panel/store"
)

// 静默、免打扰、补发：
//   - 免打扰（全局）：先存着，结束后按时间补发；掉线和安全提醒不受影响。
//   - 规则的静默时段、节点静默：期间不发，结束后仍然异常再通知一次。

// dndExempt 免打扰期间照常发送的通知。
func dndExempt(category string) bool { return category == "availability" || category == "security" }

// ruleChannels 规则平时发到哪些渠道。
func (s *Server) ruleChannels(r map[string]any) []string {
	act := mm(r["actions_json"])
	switch act["channelMode"] {
	case "only":
		return strs(act["channels"])
	case "add":
		return mergeStrs(s.policy().DefaultChannels, strs(act["channels"]))
	}
	return s.policy().DefaultChannels
}

// anyReady 这些渠道里有没有现在能用的。
func (s *Server) anyReady(chans []string) bool {
	return slices.ContainsFunc(chans, func(ch string) bool { okC, _ := s.channelReady(ch); return okC })
}

// reachable 这条规则的通知现在发不发得出去；开了升级通知的，升级用的渠道也算。
func (s *Server) reachable(r map[string]any) bool {
	chans := s.ruleChannels(r)
	for _, lv := range s.escLevels(r) {
		chans = mergeStrs(chans, strs(mm(lv)["channels"]))
	}
	return s.anyReady(chans)
}

// mergeStrs 合并两份名单，去掉重复的。
func mergeStrs(a, b []string) []string {
	out := []string{}
	for _, x := range append(slices.Clone(a), b...) {
		if !slices.Contains(out, x) {
			out = append(out, x)
		}
	}
	return out
}

// recoverLine 没设恢复线时的默认值：比告警线低一截，免得在线附近反复告警（界面上的提示用同样的算法）。
func recoverLine(metric string, line float64) float64 {
	switch {
	case metric == "connections_total":
		return math.Floor(line * 0.9)
	case line > 20:
		return line - 10
	}
	return line / 2
}

// recoverAt 这条规则的恢复线，line 是最低的告警线。以前存下来的规则可能填得比告警线还高，
// 照着用会一边超标一边算恢复，每一轮都通知，所以最高只到告警线。
func recoverAt(metric string, cond map[string]any, line float64) float64 {
	if metric == "bandwidth" {
		return min(line, fnum(cond["recoveryMbps"], line))
	}
	return min(line, fnum(cond["recoveryBelow"], recoverLine(metric, line)))
}

// quietFor 这个告警现在是不是处于静默：规则的静默时段，或节点被静默。
func (s *Server) quietFor(r map[string]any, key string, now time.Time) bool {
	return inQuiet(mm(mm(r["suppression_json"])["quietHours"]), now) || s.muted(keySID(key), now)
}

// keySID 告警状态的键对应的节点（服务类的没有）。
func keySID(key string) string {
	kind, rest, _ := strings.Cut(key, ":")
	switch kind {
	case "sid":
		sid, _, _ := strings.Cut(rest, ":")
		return sid
	case "monitor":
		_, sid, _ := strings.Cut(rest, ":")
		return sid
	}
	return ""
}

func (n *notifier) firing(id string) bool {
	n.mu.Lock()
	defer n.mu.Unlock()
	st := n.state[id]
	return st != nil && st.Firing
}

// told 告警现在的情况：是否还在告警、是不是一直没通知到人、升级时发到过哪些渠道。
func (n *notifier) told(id string) (firing, silent bool, escTo []string) {
	n.mu.Lock()
	defer n.mu.Unlock()
	if st := n.state[id]; st != nil {
		return st.Firing, st.Silent, slices.Clone(st.EscTo)
	}
	return false, false, nil
}

func (n *notifier) setSilent(id string) {
	n.mu.Lock()
	defer n.mu.Unlock()
	if st := n.state[id]; st != nil && !st.Silent {
		st.Silent, n.dirty = true, true
	}
}

// holdRecover 连续低于恢复线满 need 秒才算恢复。
func (n *notifier) holdRecover(id string, below bool, need, now int64) bool {
	n.mu.Lock()
	defer n.mu.Unlock()
	st := n.state[id]
	if st == nil || !st.Firing {
		return below
	}
	if !below {
		st.RecSince = 0
		return false
	}
	if st.RecSince == 0 {
		st.RecSince = now
	}
	return now-st.RecSince >= need
}

// resetHold 离线或没有新数据时，「持续多久」「连续几次」重新算。
func (n *notifier) resetHold(id string) {
	n.mu.Lock()
	defer n.mu.Unlock()
	for k, st := range n.state {
		if k == id || strings.HasPrefix(k, id+":") {
			st.CondSince, st.Hits, st.RecSince = 0, 0, 0
		}
	}
}

// watchNodes 记下从什么时候开始盯每台节点；停用的不盯，再启用时重新算。
func (n *notifier) watchNodes(servers []*store.Server, now int64) {
	n.mu.Lock()
	defer n.mu.Unlock()
	on := map[string]bool{}
	for _, v := range servers {
		if v.Status == 0 {
			continue
		}
		on[v.SID] = true
		if n.watch[v.SID] == 0 {
			n.watch[v.SID] = now
		}
	}
	for sid := range n.watch {
		if !on[sid] {
			delete(n.watch, sid)
		}
	}
}

// resume 面板所在的机器休眠过、被暂停过，或者系统时间跳了一大截：和刚启动一样，先等探针连回来再判断掉线，
// 不然每台都会误报一次。「持续多久」也从头算。
func (n *notifier) resume(now time.Time) {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.started = now
	for sid := range n.watch {
		n.watch[sid] = now.Unix()
	}
	for _, st := range n.state {
		st.notAfter(now.Unix())
		if !st.Firing {
			st.CondSince, st.Hits = 0, 0
		}
	}
	clear(n.bw)
}

// since 面板从什么时候开始能判断告警：启动、或者休眠醒来的时间。
func (n *notifier) since() time.Time {
	n.mu.Lock()
	defer n.mu.Unlock()
	return n.started
}

// settling 面板刚启动、或者机器刚从休眠里醒来的头 3 分钟：探针还没都连回来，这时候看到的「离线」不算数。
func (s *Server) settling(now time.Time) bool { return now.Sub(s.nt().since()) < 3*time.Minute }

func (n *notifier) watchedSince(sid string) int64 {
	n.mu.Lock()
	defer n.mu.Unlock()
	return max(n.started.Unix(), n.watch[sid])
}

// ---------- 补发 ----------

type heldItem struct {
	d              delivery
	msg            outMsg
	rule, category string
	target, phase  string // 事件的对象和阶段（notify_events 的 target_key、phase）
}

// storedDeliveries 读出还没发的投递和当时的内容，按产生的先后（同一秒的看编号，见 orderedID）。ok 为假：没读出来，或者读到一半断了。
// 有多少读多少：只读前面一些的话，后面的会落在新通知后面；前面的还不能发时，后面能发的也轮不到。
func (s *Server) storedDeliveries(where string, args ...any) (list []heldItem, ok bool) {
	site, siteURL := s.site2() // 必须在打开查询前读：数据库只有一个连接，查询未关闭时再读会卡死
	rows, err := s.store.DB.Query(`SELECT d.id,d.event_id,d.channel,d.recipient_key,d.recipient_display,d.reason_code,d.created_at,e.rule_id,e.target_key,e.phase,e.category,e.title,e.body,e.node,e.mount,e.payload
		FROM notify_deliveries d JOIN notify_events e ON e.id=d.event_id WHERE `+where+` ORDER BY d.created_at, e.id`, args...)
	if err != nil {
		s.log.Warn("读取待发通知失败", "err", err, "source", "notification")
		return nil, false
	}
	defer rows.Close()
	for rows.Next() {
		var it heldItem
		var pl string
		if rows.Scan(&it.d.ID, &it.d.EventID, &it.d.Channel, &it.d.RecipientKey, &it.d.RecipientDisplay, &it.d.ReasonCode, &it.d.CreatedAt, &it.rule, &it.target, &it.phase, &it.category,
			&it.msg.Title, &it.msg.Body, &it.msg.Server, &it.msg.Mount, &pl) != nil {
			continue
		}
		var p map[string]any
		_ = json.Unmarshal([]byte(pl), &p)
		it.msg.Type, _ = p["eventType"].(string)
		it.msg.Status, _ = p["statusText"].(string)
		it.msg.Icon, _ = p["icon"].(string)
		it.msg.SID, _ = p["sid"].(string)
		it.msg.Category, it.msg.OwnTitle, it.msg.OwnBody = it.category, p["ownTitle"] == true, p["ownBody"] == true
		it.msg.At, it.msg.Site, it.msg.SiteURL = time.Unix(it.d.CreatedAt, 0), site, siteURL
		if it.d.Channel == "telegram" && !isPrivateChat(strings.TrimPrefix(it.d.RecipientKey, "chat:")) { // 几条合成一条发时看不出原来是哪种通知，先处理好
			it.msg = it.msg.forGroup()
		}
		list = append(list, it)
	}
	if err := rows.Err(); err != nil {
		s.log.Warn("读取待发通知失败", "err", err, "source", "notification")
		return list, false
	}
	return list, true
}

// heldFor 这件事（规则|对象）有没有暂存着、还没补发的通知。
func (n *notifier) heldFor(sub string) bool {
	n.heldMu.Lock()
	defer n.heldMu.Unlock()
	return n.heldAll || n.heldSub[sub]
}

// markHeld 记下这件事有一条暂存着的。要在存进数据库以后调用：flushHeld 每次查完都按查到的重新记一遍，
// 先记后存的话，可能正好被它盖掉。
func (n *notifier) markHeld(sub string) {
	n.heldMu.Lock()
	defer n.heldMu.Unlock()
	if n.heldSub == nil {
		n.heldSub = map[string]bool{}
	}
	n.heldSub[sub] = true
}

// flushHeld 免打扰、静默时段结束后补发：Telegram 和邮件合并成一条，Webhook 按顺序逐条发。
// 每分钟来一次；同一件事有新通知要发时（emit）也先来一次，补发的才不会落在新通知后面。
// 一批补发和它说到的每件事的新通知排同一个队（inTurns）：补发的还在重发时，新的等它发完。
func (s *Server) flushHeld(now time.Time) {
	n := s.nt()
	n.heldMu.Lock()
	defer n.heldMu.Unlock()
	list, ok := s.storedDeliveries(`d.status='held'`)
	left := map[string]bool{} // 这一轮没补发、还暂存着的是哪些事
	n.heldSub, n.heldAll = left, !ok
	if len(list) == 0 {
		return
	}
	dnd, quiet := s.inDND(now), map[string]bool{}
	for _, r := range s.rulesCached() {
		quiet[fmt.Sprint(r["id"])] = inQuiet(mm(mm(r["suppression_json"])["quietHours"]), now)
	}
	ready := []heldItem{}
	for _, it := range list {
		if quiet[it.rule] || dnd && !dndExempt(it.category) {
			left[it.subject()] = true
		} else {
			ready = append(ready, it)
		}
	}
	groups, order := map[string][]heldItem{}, []string{}
	for len(ready) > 0 {
		part := ready[:min(500, len(ready))] // 一批一批改：存了几千条时一条条改太久，会耽误判断告警
		if err := s.markQueued(part); err != nil {
			s.log.Error("notify delivery", "err", err)
			for _, it := range ready { // 状态改不了（硬盘满了）：这些先不发，不然下一分钟又会当成没发过；后面的也不发，先后才不会反
				left[it.subject()] = true
			}
			break
		}
		for _, it := range part {
			it.d.Status = "queued"
			k := it.d.Channel + "|" + it.d.RecipientKey
			if groups[k] == nil {
				order = append(order, k)
			}
			groups[k] = append(groups[k], it)
		}
		ready = ready[len(part):]
	}
	for _, k := range order {
		items := groups[k]
		subs := make([]string, 0, len(items))
		for _, it := range items {
			subs = append(subs, it.subject())
		}
		if items[0].d.Channel == "webhook" {
			s.inTurns(k, subs, func() {
				for _, it := range items {
					s.deliver(it.d, it.late())
				}
			})
		} else {
			s.inTurns(k, subs, func() { s.deliverDigest(items) })
		}
	}
}

// markQueued 把一批暂存的改成待发。
func (s *Server) markQueued(items []heldItem) error {
	args := []any{time.Now().Unix()}
	for _, it := range items {
		args = append(args, it.d.ID)
	}
	return store.Again(func() error {
		_, err := s.store.DB.Exec(`UPDATE notify_deliveries SET status='queued', reason_text='', updated_at=? WHERE id IN (?`+strings.Repeat(",?", len(items)-1)+`)`, args...)
		return err
	})
}

// subject 这条通知说的是哪件事（见 turnKey）。
func (it heldItem) subject() string { return turnKey(it.rule, it.target, it.phase) }

// late 单独补发一条时的内容。
func (it heldItem) late() outMsg {
	m := it.msg
	m.Tag = "[免打扰补发] "
	if it.d.ReasonCode == "QUIET_HOURS" {
		m.Tag = "[静默后补发] "
	}
	return m
}

// deliverDigest 同一个收件人的多条合并成一条，太长时分几条。
func (s *Server) deliverDigest(items []heldItem) {
	for len(items) > 0 {
		n, body := 0, ""
		for n < len(items) && n < 50 {
			it := items[n]
			part := it.msg.At.In(cst).Format("01-02 15:04") + " " + it.msg.headline()
			if it.msg.Body != "" {
				part += "\n" + it.msg.Body
			}
			if n > 0 && utf8.RuneCountInString(body)+utf8.RuneCountInString(part) > 3000 {
				break
			}
			body += part + "\n\n"
			n++
		}
		if n == 1 {
			s.deliver(items[0].d, items[0].late())
		} else {
			also := []delivery{}
			for _, it := range items[1:n] {
				also = append(also, it.d)
			}
			m := items[0].msg
			s.deliver(items[0].d, outMsg{Title: fmt.Sprintf("[免打扰补发] %d 条通知", n), Body: strings.TrimSpace(body), Type: "digest", At: time.Now(), Site: m.Site, SiteURL: m.SiteURL}, also...)
		}
		items = items[n:]
	}
}

// resumeDeliveries 面板重启前没发完的通知：一小时内还在处理的重新发，更早的记为失败。
// 看的是上次处理的时间（updated_at），不是产生的时间：免打扰结束后补发的，产生时间早就过了一小时。
func (s *Server) resumeDeliveries() {
	start := s.nt().started.Unix()
	_, _ = s.store.DB.Exec(`UPDATE notify_deliveries SET status='failed', reason_code='PANEL_RESTARTED', reason_text='面板重启，没有发完' WHERE status IN ('queued','retrying') AND updated_at<?`, start-3600)
	list, _ := s.storedDeliveries(`d.status IN ('queued','retrying') AND d.created_at<?`, start)
	for _, it := range list { // 从早到晚：同一台节点的「离线」排在「恢复」前面
		s.inTurn(it.d, it.msg, it.subject())
	}
}
