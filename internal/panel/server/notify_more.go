package server

import (
	"cmp"
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strings"
	"time"

	"nodelux/internal/panel/hub"
)

// ---------- 硬盘范围 ----------

type diskUse struct {
	Mount   string
	Percent float64
}

func normMount(m string) string {
	if t := strings.TrimRight(strings.TrimSpace(m), `/\`); t != "" {
		return strings.ToLower(t)
	}
	return "/"
}

func systemMount(m string) bool {
	n := normMount(m)
	return n == "/" || n == "c:" || n == "/system/volumes/data"
}

// maxDiskNotices 一台服务器 10 分钟内同一种硬盘通知最多发几条。
const maxDiskNotices = 20

// showMount 通知里写的硬盘名：探针报什么都行，太长的截短；像网址的断开，Telegram 不会变成能点的链接。
func showMount(m string) string {
	if r := []rune(m); len(r) > 64 {
		m = string(r[:64]) + "…"
	}
	return linkLike.ReplaceAllString(m, "$1\u2060$2") // \u2060：看不见、不占位置
}

var linkLike = regexp.MustCompile(`([.:@])([\pL\pN/])`)

// scopedDisks 规则范围内的硬盘：只看系统盘 / 所有硬盘，再去掉排除的挂载点。
func scopedDisks(l *hub.Live, cond map[string]any, sid string) []diskUse {
	var all []diskUse
	for _, d := range l.Stat.Disks {
		all = append(all, diskUse{d.Mount, d.Percent})
	}
	if len(all) == 0 {
		if f := l.Stat.FullestDisk; f != nil {
			all = append(all, diskUse{f.Mount, f.Percent})
		} else if d := l.Stat.Disk; d != nil {
			all = append(all, diskUse{"/", d.UsedPercent})
		}
	}
	ex, _ := cond["diskExclusions"].([]any)
	var out []diskUse
	for _, d := range all {
		skip := cond["diskScope"] == "system" && !systemMount(d.Mount)
		for _, x := range ex {
			m := mm(x)
			only, _ := m["sid"].(string)
			if mt, _ := m["mount"].(string); mt != "" && (only == "" || only == sid) && normMount(mt) == normMount(d.Mount) {
				skip = true
			}
		}
		if !skip {
			out = append(out, d)
		}
	}
	return out
}

func fullest(ds []diskUse) (best diskUse) {
	for _, d := range ds {
		if d.Percent >= best.Percent {
			best = d
		}
	}
	return
}

// ---------- 带宽取时间窗口内的平均值 ----------

type bwSample struct {
	at      int64
	in, out float64 // Mbps
}

const bwKeepSec = 3700

// sampleBandwidth 每轮评估（10 秒）记一次各节点的瞬时带宽。
func (n *notifier) sampleBandwidth(live map[string]hub.Live, now time.Time) {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.bw == nil {
		n.bw = map[string][]bwSample{}
	}
	ts := now.Unix()
	for sid, l := range live {
		if !l.Online(now) {
			delete(n.bw, sid)
			continue
		}
		q := append(n.bw[sid], bwSample{ts, float64(l.Stat.Net.Delta.In) * 8 / 1e6, float64(l.Stat.Net.Delta.Out) * 8 / 1e6})
		i := 0
		for i < len(q) && ts-q[i].at > bwKeepSec {
			i++
		}
		n.bw[sid] = slices.Clone(q[i:])
	}
	for sid := range n.bw {
		if _, ok := live[sid]; !ok {
			delete(n.bw, sid)
		}
	}
}

// bandwidthAvg 最近 window 秒的平均带宽；数据还不够一个窗口时返回 false。
func (n *notifier) bandwidthAvg(sid, direction string, window, now int64) (float64, bool) {
	n.mu.Lock()
	defer n.mu.Unlock()
	q := n.bw[sid]
	if len(q) == 0 || q[0].at > now-window+15 {
		return 0, false
	}
	var in, out, c float64
	for _, x := range q {
		if x.at > now-window {
			in, out, c = in+x.in, out+x.out, c+1
		}
	}
	if c == 0 {
		return 0, false
	}
	switch direction {
	case "in":
		return in / c, true
	case "out":
		return out / c, true
	}
	return math.Max(in, out) / c, true
}

// ---------- 升级通知 ----------

// escLevels 升级通知的各级设置（没开的没有）；没设过时只有一级，发到默认渠道。
func (s *Server) escLevels(r map[string]any) []any {
	if mm(mm(r["suppression_json"])["escalation"])["enabled"] != true {
		return nil
	}
	if levels, _ := mm(r["actions_json"])["escalationLevels"].([]any); len(levels) > 0 {
		return levels
	}
	return []any{map[string]any{"channels": s.policy().DefaultChannels}}
}

// escAt 正在告警的对象下一级升级通知是第几级、几点发；都发过了返回 -1。
func (n *notifier) escAt(id string, base float64, levels []any) (int, float64) {
	n.mu.Lock()
	defer n.mu.Unlock()
	st := n.state[id]
	if st == nil || !st.Firing || st.EscIdx >= len(levels) {
		return -1, 0
	}
	due := float64(st.FiredAt)
	for i := 0; i <= st.EscIdx; i++ { // 每一级的间隔从上一级算起
		due += math.Max(60, fnum(mm(levels[i])["afterSec"], base))
	}
	return st.EscIdx, due
}

// escalateDue 告警一直没恢复：到了下一级的时间就返回该级要发的渠道。
func (s *Server) escalateDue(r map[string]any, key string, now time.Time) ([]string, bool) {
	levels := s.escLevels(r)
	n, id := s.nt(), fmt.Sprint(r["id"])+"|"+key
	i, due := n.escAt(id, math.Max(60, fnum(mm(mm(r["suppression_json"])["escalation"])["afterSec"], 900)), levels)
	if i < 0 || float64(now.Unix()) < due || s.quietFor(r, key, now) || !s.reachable(r) { // 静默、一个能用的渠道都没有时不占用级数
		return nil, false
	}
	chans := strs(mm(levels[i])["channels"])
	told := s.anyReady(chans)
	n.mu.Lock()
	defer n.mu.Unlock()
	st := n.state[id]
	if st == nil || !st.Firing || st.EscIdx != i {
		return nil, false
	}
	st.EscIdx++
	st.EscTo = mergeStrs(st.EscTo, chans)
	st.Silent = st.Silent && !told
	n.dirty = true
	return chans, true
}

// ---------- 路由变化 ----------

// asPath 一次路由检测经过的运营商（AS），去掉连续重复和未知的跳。
func asPath(hops []map[string]any) []string {
	var out []string
	for _, h := range hops {
		a, _ := h["asn"].(string)
		if a = strings.TrimPrefix(strings.ToUpper(strings.TrimSpace(a)), "AS"); a == "" {
			continue
		}
		if a = "AS" + a; len(out) == 0 || out[len(out)-1] != a {
			out = append(out, a)
		}
	}
	return out
}

type routeMark struct {
	Path string `json:"path"`           // 已确认的路由
	Next string `json:"next,omitempty"` // 上一次看到的不同路由，再看到一次才算变化
	Line string `json:"line,omitempty"` // 已确认路由的线路标签
}

// routeRuleFor 这条规则管不管这个路由检测。
func routeRuleFor(r map[string]any, v *storeServer, host, scheduleID string) bool {
	if r["type"] != "mtr-route-change" || !ruleEnabled(r) || !inScope(mm(r["scope_json"]), v) ||
		!strings.EqualFold(routeHost(r), strings.TrimSpace(host)) {
		return false
	}
	want, _ := mm(r["signal_json"])["scheduleId"].(string)
	return want == "" || want == scheduleID
}

// routeHost 路由规则盯的目标主机。
func routeHost(r map[string]any) string {
	return strings.TrimSpace(fmt.Sprint(mm(r["signal_json"])["targetHost"]))
}

// routeTaken 这台服务器到这个主机的路由检测有没有更具体的规则负责；只盯某个计划的规则只管自己那个计划。
func routeTaken(rules []map[string]any, r map[string]any, v *storeServer, host, scheduleID string) bool {
	return ownedByOther(rules, r, v, func(o map[string]any) bool { return routeRuleFor(o, v, host, scheduleID) })
}

// policyAlertsOn 这个计划来自路由监控方案，并且方案打开了「线路变更时通知」。
func (s *Server) policyAlertsOn(sid, scheduleID string) bool {
	for _, sc := range s.mtrSchedules(sid) {
		if sc.ID != scheduleID || sc.PolicyID == "" {
			continue
		}
		for _, p := range s.mtrPolicies() {
			if p.ID == sc.PolicyID {
				return p.AlertOnChange
			}
		}
	}
	return false
}

// serviceAlertOwner 一个 HTTP 服务异常时由哪条规则通知：名字、开没开、有没有把它排除。id 为空时说的是新建的服务。
func (s *Server) serviceAlertOwner(id string) any {
	var own map[string]any
	for _, r := range s.rulesCached() {
		if r["type"] == "service-status" && ruleEnabled(r) && slices.Contains(strs(mm(r["scope_json"])["targetIds"]), id) {
			own = r // 单独设了规则的服务，内置规则不再管它
			break
		}
		if builtinKey(r) == "service-status" {
			own = r
		}
	}
	if own == nil {
		return nil
	}
	cond := mm(own["condition_json"])
	return map[string]any{"ruleId": own["id"], "name": own["name"], "enabled": ruleEnabled(own),
		"excluded":       slices.Contains(strs(mm(own["scope_json"])["excludeTargetIds"]), id),
		"failureMinutes": fnum(mm(cond["params"])["failureMinutes"], fnum(cond["failureMinutes"], 5))}
}

// routeAlertOwner 方案打开「线路变更时通知」后由哪条规则通知：名字、开没开、方案里有几台节点不在规则范围内。
func (s *Server) routeAlertOwner(p *mtrPolicy, servers []*storeServer) any {
	for _, r := range s.rulesCached() {
		if builtinKey(r) != "route-policy" {
			continue
		}
		out := 0
		for _, v := range servers {
			if polMatch(p, v) && !inScope(mm(r["scope_json"]), v) {
				out++
			}
		}
		return map[string]any{"ruleId": r["id"], "name": r["name"], "enabled": ruleEnabled(r), "excludedCount": out}
	}
	return nil
}

// routeChecked 每次路由检测完成后判断：连续两次都是同一条新路由才通知，避免偶尔丢一跳误报。
func (s *Server) routeChecked(sid, key string, p mtrTaskParams, hops []map[string]any, avg *float64, loss float64) {
	host, scheduleID := p.Host, p.ScheduleID
	path := strings.Join(asPath(hops), " → ")
	if path == "" { // 没查到运营商信息，不判断
		return
	}
	s.nt().routeMu.Lock()
	marks := map[string]routeMark{}
	_, _ = s.store.GetSetting("notify.route_marks", &marks)
	k := sid + "|" + key
	mk, has := marks[k]
	old, oldLine := mk.Path, ""
	line := lineTag(carrierOf(cmp.Or(p.Label, mtrLabel(host)), host), hops)
	changed := false
	switch {
	case !has:
		mk = routeMark{Path: path, Line: line}
	case path == mk.Path:
		mk.Next, mk.Line = "", line
	case path == mk.Next:
		oldLine = mk.Line
		mk, changed = routeMark{Path: path, Line: line}, true
	default:
		mk.Next = path
	}
	if marks[k] != mk {
		marks[k] = mk
		if len(marks) > 5000 {
			clear(marks)
			marks[k] = mk
		}
		_ = s.store.SetSetting("notify.route_marks", marks)
	}
	s.nt().routeMu.Unlock()
	if !changed {
		if path == mk.Path { // 和已确认的路由一样：最近一条变更记录的次数加一
			_, _ = s.store.DB.Exec(`UPDATE mtr_changes SET samples=samples+1 WHERE id=(SELECT id FROM mtr_changes WHERE sid=? AND target_key=? ORDER BY started_at DESC LIMIT 1)`, sid, key)
		}
		return
	}
	hb, _ := json.Marshal(hops)
	var avgAny any
	if avg != nil {
		avgAny = *avg
	}
	if _, err := s.store.DB.Exec(`INSERT INTO mtr_changes(id,sid,target_key,started_at,from_line,to_line,samples,avg,loss,hops) VALUES(?,?,?,?,?,?,2,?,?,?)`,
		randHex(10), sid, key, time.Now().Unix(), cmp.Or(oldLine, "unknown"), line, avgAny, loss, string(hb)); err != nil {
		s.log.Warn("保存路由变更记录失败", "err", err)
	}
	v, err := s.store.Server(sid)
	if err != nil || v.Status == 0 {
		return
	}
	now := time.Now()
	var rules []map[string]any
	all := s.rulesCached()
	for _, r := range all {
		if routeRuleFor(r, v, host, scheduleID) && !routeTaken(all, r, v, host, scheduleID) {
			rules = append(rules, r)
		}
	}
	if len(rules) == 0 && s.policyAlertsOn(sid, scheduleID) { // 没有单独的规则，方案又打开了「线路变更时通知」
		for _, r := range all {
			if r["type"] == "builtin" && mm(r["signal_json"])["builtin"] == "route-policy" && ruleEnabled(r) && inScope(mm(r["scope_json"]), v) {
				rules = append(rules, r)
			}
		}
	}
	for _, r := range rules {
		sup := mm(r["suppression_json"])
		if cd := int64(max(fnum(sup["cooldownSec"], 0), fnum(sup["dedupSec"], 0))); cd > 0 {
			n := s.nt()
			id := fmt.Sprint(r["id"]) + "|route:" + k
			n.mu.Lock()
			st := n.state[id]
			hot := st != nil && now.Unix()-st.LastSent < cd
			if !hot {
				n.state[id], n.dirty = &alertState{LastSent: now.Unix()}, true
			}
			n.mu.Unlock()
			if hot {
				continue
			}
		}
		s.emit(r, nEvent{TargetKey: "route:" + sid + ":" + host, SID: sid, Phase: "notice", Slot: "triggered", Severity: "warning", Category: "alert", Node: v.Name,
			Title: v.Name + " → " + host + "：路由变化", Body: "原路由：" + old + "\n新路由：" + path, Type: "routeChange", Status: "路由变化",
			Vars: map[string]string{"target": host, "path": path, "oldpath": old}})
	}
}

// ---------- 系统提醒 ----------

// systemRule 内置「系统提醒」规则；没启用或没勾这个事件返回 nil。旧规则里还没有的事件按勾上算，和编辑页显示的一致。
func (s *Server) systemRule(event string) map[string]any {
	for _, r := range s.rulesCached() {
		if builtinKey(r) == "system-notice" {
			if v, has := mm(mm(r["condition_json"])["events"])[event]; ruleEnabled(r) && (!has || v == true) {
				return r
			}
			return nil
		}
	}
	return nil
}

// checkWrites 数据存不进去（硬盘满了、变成只读）时提醒，一天最多一次。这时候什么都存不了，发没发过只能记在内存里。
func (s *Server) checkWrites(why string, now time.Time) {
	n := s.nt()
	if why == "" || now.Sub(n.writeTold) < 24*time.Hour {
		return
	}
	if r := s.systemRule("storageCapacity"); r != nil {
		if s.inDND(now) || inQuiet(mm(mm(r["suppression_json"])["quietHours"]), now) || !s.reachable(r) {
			return // 现在发不出去；先记着也存不进数据库，等能发了再发
		}
		n.writeTold = now
		s.emit(r, nEvent{TargetKey: "system:write", Phase: "notice", Severity: "critical", Category: "other", Live: true, Type: "storageCapacity",
			Title: "面板存不进数据", Body: why + "。这段时间的监控曲线、设置都没有记下来"})
	}
}

// checkStorage 数据库超过预警线、或增长太快时提醒；每天最多一次，恢复后重新计。
func (s *Server) checkStorage(now time.Time) {
	marks := map[string]string{}
	_, _ = s.store.GetSetting("notify.storage_marks", &marks)
	if s.store.ReadFailed("notify.storage_marks") { // 不知道今天提醒过没有，下一分钟再看
		return
	}
	day := now.In(cst).Format("2006-01-02")
	th := s.storageThresholds()
	changed := false
	one := func(event string, over bool, title, body string) {
		if !over {
			if marks[event] != "" && marks[event] != day {
				delete(marks, event)
				changed = true
			}
			return
		}
		r := s.systemRule(event)
		if r == nil || marks[event] == day {
			return
		}
		marks[event], changed = day, true
		s.emit(r, nEvent{TargetKey: "system:" + event, Phase: "notice", Severity: "warning", Category: "other", Title: title, Body: body, Type: event})
	}
	size, limit := float64(s.dbBytes())/(1<<20), fnum(th["warningThresholdMb"], 500)
	one("storageCapacity", size >= limit, "数据库容量超过预警线",
		fmt.Sprintf("数据库已有 %s MB，预警线 %s MB。可以在「数据与存储」清理旧数据，或把预警线调高", fmtNum(math.Round(size)), fmtNum(limit)))
	if g, ok := s.growthPerDay().(float64); ok {
		lim := fnum(th["growthWarningMbPerDay"], 50)
		one("storageGrowth", g >= lim, "数据库增长过快", fmt.Sprintf("最近平均每天增长 %s MB，预警线每天 %s MB", fmtNum(math.Round(g*10)/10), fmtNum(lim)))
	}
	if changed {
		_ = s.store.SetSetting("notify.storage_marks", marks)
	}
}

// ---------- 投递日志：限时把通知全文写进面板日志 ----------

// logFullUntil 各渠道「记录全文」的到期时间（秒）。
func (s *Server) logFullUntil() map[string]int64 {
	raw, out := map[string]any{}, map[string]int64{}
	_, _ = s.store.GetSetting(keyLogMode, &raw)
	for _, ch := range []string{"email", "webhook"} {
		if t := int64(fnum(raw[ch], 0)); t > time.Now().Unix() {
			out[ch] = t
		}
	}
	return out
}

func (s *Server) logModes() map[string]any {
	until, out := s.logFullUntil(), map[string]any{}
	for _, ch := range []string{"email", "webhook"} {
		m := map[string]any{"mode": "summary", "remainingSec": 0}
		if t := until[ch]; t > 0 {
			m = map[string]any{"mode": "full", "remainingSec": t - time.Now().Unix()}
		}
		out[ch] = m
	}
	return out
}

// logFull 开着「记录全文」时，把这条通知的内容写进面板日志。
func (s *Server) logFull(d delivery, msg outMsg) {
	if s.logFullUntil()[d.Channel] > 0 {
		s.log.Info("通知全文", "source", "notification", "channel", d.Channel, "status", d.Status, "title", msg.headline(), "body", redactSecrets(msg.Body))
	}
}

// tgPrivateReady Telegram 已配置好，而且至少有一个私聊。
func (s *Server) tgPrivateReady() bool {
	okT, _ := s.channelReady("telegram")
	return okT && len(privateChats(s.tgConf().ChatIDs)) > 0
}

// privateChats 只留私聊：验证码、登录入口、安全通知不发到群和频道（它们的 ID 以 - 或 @ 开头）。
func privateChats(ids []string) []string {
	out := []string{}
	for _, id := range ids {
		if isPrivateChat(id) {
			out = append(out, id)
		}
	}
	return out
}

// isPrivateChat 群的编号以 - 开头，频道可以写成 @名字。
func isPrivateChat(id string) bool { return !strings.HasPrefix(id, "-") && !strings.HasPrefix(id, "@") }
