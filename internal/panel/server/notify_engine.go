package server

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"nodelux/internal/panel/hub"
	"nodelux/internal/panel/nq"
	"nodelux/internal/panel/store"
)

// ---------- 小工具：读 map[string]any ----------

func mm(v any) map[string]any {
	if m, ok := v.(map[string]any); ok {
		return m
	}
	return map[string]any{}
}

func fnum(v any, def float64) float64 {
	switch x := v.(type) {
	case float64:
		return x
	case int:
		return float64(x)
	case int64:
		return float64(x)
	case json.Number:
		f, err := x.Float64()
		if err == nil {
			return f
		}
	case string:
		if f, err := strconv.ParseFloat(strings.TrimSpace(x), 64); err == nil {
			return f
		}
	}
	return def
}

func strs(v any) []string {
	out := []string{}
	if a, ok := v.([]any); ok {
		for _, x := range a {
			if s := strings.TrimSpace(fmt.Sprint(x)); s != "" && x != nil {
				out = append(out, s)
			}
		}
	}
	if a, ok := v.([]string); ok {
		out = append(out, a...)
	}
	return out
}

func nums(v any) []float64 {
	out := []float64{}
	if a, ok := v.([]any); ok {
		for _, x := range a {
			if f := fnum(x, math.NaN()); !math.IsNaN(f) {
				out = append(out, f)
			}
		}
	}
	sort.Float64s(out)
	return out
}

func b64(s string) string { return base64.StdEncoding.EncodeToString([]byte(s)) }

func wrap76(s string) string {
	var b strings.Builder
	for len(s) > 76 {
		b.WriteString(s[:76] + "\r\n")
		s = s[76:]
	}
	b.WriteString(s + "\r\n")
	return b.String()
}

func fmtDur(sec int64) string {
	switch {
	case sec < 60:
		return fmt.Sprintf("%d 秒", sec)
	case sec < 3600:
		return fmt.Sprintf("%d 分钟", sec/60)
	case sec < 86400:
		return fmt.Sprintf("%.1f 小时", float64(sec)/3600)
	}
	return fmt.Sprintf("%.1f 天", float64(sec)/86400)
}

func fmtNum(f float64) string {
	if f == math.Trunc(f) {
		return strconv.FormatFloat(f, 'f', 0, 64)
	}
	return strconv.FormatFloat(f, 'f', 1, 64)
}

// ---------- 引擎 ----------

type alertState struct {
	CondSince   int64   `json:"-"`           // 条件开始满足的时间
	Hits        int     `json:"-"`           // 连续命中次数
	Sample      int64   `json:"-"`           // 上次计入「连续命中」的那轮结果
	Value       float64 `json:"-"`           // 当前值
	Firing      bool    `json:"f,omitempty"` // 是否处于告警中
	Level       float64 `json:"l,omitempty"` // 当前达到的阈值
	FiredAt     int64   `json:"t,omitempty"`
	LastSent    int64   `json:"s,omitempty"`
	Repeats     int     `json:"n,omitempty"`
	RecoveredAt int64   `json:"r,omitempty"`
	EscIdx      int     `json:"e,omitempty"` // 已发到第几级升级通知
	Since       int64   `json:"b,omitempty"` // 从什么时候开始离线
	Silent      bool    `json:"q,omitempty"` // 告警时处于静默或没有能用的渠道，还没通知到人
	RecSince    int64   `json:"-"`           // 从什么时候起低于恢复线

	EscTo []string `json:"c,omitempty"` // 升级通知发到过的渠道，恢复时也要通知
}

type notifier struct {
	mu      sync.Mutex
	started time.Time
	state   map[string]*alertState // ruleID|targetKey
	dirty   bool                   // state 有变化，还没存进数据库
	routeMu sync.Mutex             // 保护 notify.route_marks 的读改写
	failIP  map[string][]int64     // 登录失败去抖
	failAt  map[string]int64       // 上次为这个 IP 发登录失败提醒的时间
	watch   map[string]int64       // 从什么时候开始盯这台节点（新加、停用后再启用都重新算）
	bw      map[string][]bwSample  // 近一小时的带宽采样
	rules   []map[string]any
	loaded  bool

	writeTold  time.Time // 上次提醒「数据存不进去」的时间，只在 RunNotifier 里用
	pathUnsent bool      // 上次发登录入口没发成功，管理员不用等 10 分钟就能再发

	turnMu sync.Mutex
	turn   map[string]chan struct{} // 渠道|收件人|规则|对象 → 排在最后的那条通知发完时关闭，见 inTurns

	heldMu  sync.Mutex      // 补发同一时间只能有一处在做：读出来、改成待发之间，不能有第二处读到同一批
	heldSub map[string]bool // 哪些事（规则|对象）有暂存着、还没补发的通知，见 flushHeld、emit
	heldAll bool            // 不知道是哪些（刚启动还没查过，或者没读出来）：都当作有
}

func (s *Server) nt() *notifier {
	s.ntOnce.Do(func() {
		s.ntf = &notifier{started: time.Now(), state: map[string]*alertState{}, failIP: map[string][]int64{}, failAt: map[string]int64{}, watch: map[string]int64{}, heldAll: true}
	})
	return s.ntf
}

// RunNotifier 每 10 秒评估一次告警规则；每分钟处理状态汇总、续费提醒、免打扰补发。
func (s *Server) RunNotifier(ctx context.Context) {
	s.ensureBuiltinRules()
	s.loadAlertState()
	s.resumeDeliveries()
	t := time.NewTicker(10 * time.Second)
	defer t.Stop()
	n, last := 0, time.Now()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		n++
		now := time.Now()
		if gap := now.Unix() - last.Unix(); gap > 60 || gap < -60 { // 10 秒一轮
			s.nt().resume(now)
		}
		last = now
		func() {
			defer func() {
				if r := recover(); r != nil {
					s.log.Error("notify eval panic", "err", r)
				}
			}()
			s.evaluate(time.Now())
			s.inboundCheck(time.Now()) // 心跳入口超时判定
			if n%6 == 0 {
				s.minuteJobs(time.Now())
			}
			if n%360 == 12 { // 启动 2 分钟后一次，之后每小时一次
				s.pruneNotify()
			}
			s.saveAlertState(time.Now())
		}()
	}
}

func (s *Server) rulesCached() []map[string]any {
	n := s.nt()
	n.mu.Lock()
	defer n.mu.Unlock()
	if !n.loaded {
		if rules, err := s.readRules(); err == nil { // 没读出来就先用原来的，下次再读：记成一条都没有，告警就全停了
			n.rules, n.loaded = rules, true
		}
	}
	return n.rules
}

func (s *Server) rulesChanged() {
	n := s.nt()
	n.mu.Lock()
	n.loaded = false
	n.mu.Unlock()
}

func ruleEnabled(r map[string]any) bool { b, _ := r["enabled"].(bool); return b }

func builtinKey(r map[string]any) string {
	if r["type"] == "builtin" {
		return fmt.Sprint(mm(r["signal_json"])["builtin"])
	}
	return ""
}

// inScope 服务器是否在规则范围内。
func inScope(scope map[string]any, v *store.Server) bool {
	if slices.Contains(strs(scope["excludeSids"]), v.SID) {
		return false
	}
	switch scope["mode"] {
	case "all":
		return true
	case "groups":
		gs := strs(scope["groupIds"])
		for _, g := range v.GroupIDs {
			if slices.Contains(gs, g) {
				return true
			}
		}
		return false
	}
	ids := strs(scope["sids"])
	if sid, ok := scope["sid"].(string); ok {
		ids = append(ids, sid)
	}
	return slices.Contains(ids, v.SID)
}

func (s *Server) muted(sid string, now time.Time) bool {
	return sid != "" && s.mutedNodes(now)[sid]
}

// mutedNodes 正在静默的节点。
func (s *Server) mutedNodes(now time.Time) map[string]bool {
	m, out := map[string]map[string]any{}, map[string]bool{}
	_, _ = s.store.GetSetting(keyNodeMute, &m)
	for sid, c := range m {
		if b, _ := c["muteForever"].(bool); b || int64(fnum(c["mute_until"], 0)) > now.Unix() {
			out[sid] = true
		}
	}
	return out
}

func (s *Server) evaluate(now time.Time) {
	servers, err := s.store.Servers()
	if err != nil {
		return
	}
	live := s.hub.Snapshot()
	s.nt().sampleBandwidth(live, now)
	s.nt().watchNodes(servers, now.Unix())
	rules := s.rulesCached()
	for _, r := range rules {
		if !ruleEnabled(r) {
			continue
		}
		switch bk := builtinKey(r); {
		case bk == "node-status":
			s.evalOffline(r, servers, live, now)
		case bk == "service-status" || r["type"] == "service-status":
			s.evalService(rules, r, servers, now)
		case r["type"] == "stats":
			s.evalStats(rules, r, servers, live, now)
		case r["type"] == "monitor":
			s.evalMonitor(rules, r, servers, now)
		}
	}
}

// step 推进一个目标的告警状态，返回要发出的事件阶段（"" 表示不发）。
func (s *Server) step(r map[string]any, key string, met bool, level float64, value float64, recovered bool, now time.Time) (string, *alertState) {
	return s.stepSample(r, key, met, level, value, recovered, 0, now)
}

// stepSample 同 step；sample 是这轮数据的时间，同一轮数据被多次判断时「连续命中」只算一次（0 = 每次都是新数据）。
func (s *Server) stepSample(r map[string]any, key string, met bool, level float64, value float64, recovered bool, sample int64, now time.Time) (string, *alertState) {
	n := s.nt()
	id := fmt.Sprint(r["id"]) + "|" + key
	sup, ts := mm(r["suppression_json"]), now.Unix()
	// 要再发一条时才去看渠道：没有能用的渠道和静默一样处理
	quiet := n.firing(id) && s.quietFor(r, key, now) || n.wants(id, sup, met, level, ts) && !s.anyReady(s.ruleChannels(r))
	n.mu.Lock()
	defer n.mu.Unlock()
	st := n.state[id]
	if st == nil {
		st = &alertState{}
		n.state[id] = st
	}
	st.Value = value
	if !st.Firing {
		if !met {
			st.CondSince, st.Hits = 0, 0
			return "", st
		}
		if st.CondSince == 0 {
			st.CondSince = ts
		}
		if sample == 0 || sample != st.Sample {
			st.Hits, st.Sample = st.Hits+1, sample
		}
		if st.Hits < int(math.Max(1, fnum(sup["consecutiveHits"], 1))) || ts-st.CondSince < int64(fnum(sup["sustainSec"], 0)) {
			return "", st
		}
		if cd := int64(fnum(sup["cooldownSec"], 0)); st.RecoveredAt > 0 && ts-st.RecoveredAt < cd {
			return "", st
		}
		if dd := int64(fnum(sup["dedupSec"], 0)); st.FiredAt > 0 && ts-st.FiredAt < dd { // 去重：这段时间内同样的告警只发一次
			return "", st
		}
		st.Firing, st.FiredAt, st.LastSent, st.Repeats, st.EscIdx, st.Level, st.Since = true, ts, ts, 0, 0, level, 0
		st.Silent, st.EscTo, st.RecSince = false, nil, 0
		n.dirty = true
		return "triggered", st
	}
	if recovered {
		st.Firing, st.CondSince, st.Hits, st.Sample, st.RecoveredAt = false, 0, 0, 0, ts
		n.dirty = true
		return "recovered", st
	}
	if quiet { // 静默期间、没有能用的渠道时不发，也不占用重复和升级的次数
		return "", st
	}
	if st.Silent { // 静默结束了、渠道能用了还没恢复：补发
		st.Silent, st.LastSent, st.Level = false, ts, max(st.Level, level)
		n.dirty = true
		return "repeated", st
	}
	if met && level > st.Level {
		st.Level, st.LastSent = level, ts
		n.dirty = true
		return "escalated", st
	}
	if st.repeatDue(sup, ts) {
		st.LastSent = ts
		st.Repeats++
		n.dirty = true
		return "repeated", st
	}
	return "", st
}

// repeatDue 到没到重复提醒的时间。
func (st *alertState) repeatDue(sup map[string]any, ts int64) bool {
	rp := mm(sup["repeat"])
	iv := int64(fnum(rp["intervalSec"], 0))
	return rp["enabled"] == true && iv >= 60 && ts-st.LastSent >= iv && st.Repeats < int(fnum(rp["maxCount"], 3))
}

// wants 正在告警的对象现在要不要再发一条：还没通知到人、又高了一档，或到了重复提醒的时间。
func (n *notifier) wants(id string, sup map[string]any, met bool, level float64, ts int64) bool {
	n.mu.Lock()
	defer n.mu.Unlock()
	st := n.state[id]
	return st != nil && st.Firing && (st.Silent || met && level > st.Level || st.repeatDue(sup, ts))
}

func (s *Server) evalOffline(r map[string]any, servers []*store.Server, live map[string]hub.Live, now time.Time) {
	if now.Sub(s.nt().since()) < 90*time.Second { // 刚启动时探针还没连回来
		return
	}
	ev := mm(mm(r["condition_json"])["events"])
	if ev["serverOffline"] == false {
		return
	}
	pm := mm(mm(r["condition_json"])["params"])
	passiveDelay := int64(fnum(pm["offlineDelaySec"], 120))
	activeDelay := int64(fnum(pm["offlineDelayActiveSec"], float64(passiveDelay)))
	scope := mm(r["scope_json"])
	for _, v := range servers {
		if v.Status == 0 || !inScope(scope, v) || v.AgentVersion == "" {
			continue
		}
		delay := activeDelay
		if isPassive(v) {
			delay = passiveDelay
		}
		l, has := live[v.SID]
		online := has && l.Online(now)
		seen := int64(0) // 最后一次上报：换密钥、重新安装时实时数据会清掉，那时看存下来的最后在线时间
		for _, at := range []int64{v.LastOnline, l.UpdatedAt / 1000} {
			if at <= now.Unix()+60 { // 记在将来的，是系统时间跳过以后留下的，不能算
				seen = max(seen, at)
			}
		}
		if v.LastOnline == 0 && l.UpdatedAt == 0 { // 刚装好探针、第一次的数据还没到：没上线过就谈不上掉线，不然会先报离线、马上又报恢复
			continue
		}
		off := now.Unix() - max(s.nt().watchedSince(v.SID), seen) // 用来判断：面板自己没在运行的时间不算
		phase, st := s.step(r, "sid:"+v.SID, !online && off >= delay, 1, float64(off), online, now)
		if seen > 0 { // 通知里写的：从最后一次上报算起
			off = max(off, now.Unix()-seen)
		}
		lasted := now.Unix() - st.FiredAt + delay
		if st.Since > 0 {
			lasted = now.Unix() - st.Since
		}
		switch phase {
		case "triggered":
			s.nt().mu.Lock()
			st.Since = now.Unix() - off
			s.nt().mu.Unlock()
			s.emit(r, nEvent{TargetKey: "sid:" + v.SID, SID: v.SID, Phase: phase, Live: true, Severity: "critical", Category: "availability",
				Title: v.Name + " 离线", Body: fmt.Sprintf("服务器「%s」已离线 %s", v.Name, fmtDur(off)), Node: v.Name, Type: "serverOffline", Status: "离线", Vars: map[string]string{"duration": fmtDur(off)}})
		case "recovered":
			s.emit(r, nEvent{TargetKey: "sid:" + v.SID, SID: v.SID, Phase: phase, Live: true, Category: "availability",
				Title: v.Name + " 恢复在线", Body: fmt.Sprintf("服务器「%s」已恢复在线，离线时长 %s", v.Name, fmtDur(lasted)), Node: v.Name, Type: "serverOnline", Status: "在线",
				Vars: map[string]string{"duration": fmtDur(lasted)}})
		case "repeated":
			s.emit(r, nEvent{TargetKey: "sid:" + v.SID, SID: v.SID, Phase: phase, Live: true, Severity: "critical", Category: "availability",
				Title: v.Name + " 仍然离线", Body: fmt.Sprintf("服务器「%s」已离线 %s", v.Name, fmtDur(off)), Node: v.Name, Type: "serverOffline", Status: "离线",
				Vars: map[string]string{"duration": fmtDur(off)}})
		}
	}
}

var metricLabel = map[string]string{"cpu": "CPU", "mem": "内存", "memory": "内存", "disk": "硬盘", "connections_total": "连接数", "bandwidth": "带宽"}
var metricUnit = map[string]string{"cpu": "%", "mem": "%", "memory": "%", "disk": "%", "connections_total": " 连接", "bandwidth": " Mbps"}

// metricValue 取节点当前的某项指标。
func metricValue(st *hub.Live, metric, direction string) float64 {
	x := st.Stat
	switch metric {
	case "cpu":
		return x.CPU.Multi * 100
	case "mem", "memory":
		return x.Mem.Virtual.UsedPercent
	case "connections_total":
		return float64(x.Net.Connections.TCPTotal + x.Net.Connections.UDPTotal)
	case "bandwidth":
		in, out := float64(x.Net.Delta.In)*8/1e6, float64(x.Net.Delta.Out)*8/1e6
		switch direction {
		case "in":
			return in
		case "out":
			return out
		}
		return math.Max(in, out)
	}
	return 0
}

func compare(v float64, op string, t float64) bool {
	switch op {
	case "<", "lt":
		return v < t
	case "<=", "lte":
		return v <= t
	case ">", "gt":
		return v > t
	}
	return v >= t
}

func (s *Server) evalStats(rules []map[string]any, r map[string]any, servers []*store.Server, live map[string]hub.Live, now time.Time) {
	sig, cond := mm(r["signal_json"]), mm(r["condition_json"])
	metric := fmt.Sprint(sig["metric"])
	scope := mm(r["scope_json"])
	for _, v := range servers {
		if v.Status == 0 || !inScope(scope, v) || takenOver(rules, r, v) {
			continue
		}
		l, has := live[v.SID]
		if !has || !l.Online(now) {
			s.nt().resetHold(fmt.Sprint(r["id"]) + "|sid:" + v.SID) // 离线了，「持续多久」重新算
			continue
		}
		if metric != "disk" {
			s.evalStat(r, v, &l, "sid:"+v.SID, diskUse{}, now)
			continue
		}
		prefix, keep := "sid:"+v.SID+":disk:", []string{}
		for _, d := range scopedDisks(&l, cond, v.SID) { // 每块盘单独计时、单独恢复
			s.evalStat(r, v, &l, prefix+d.Mount, d, now)
			keep = append(keep, fmt.Sprint(r["id"])+"|"+prefix+d.Mount)
		}
		s.nt().dropMissing(fmt.Sprint(r["id"])+"|"+prefix, keep)
	}
}

// evalStat 判断一台节点（或它的一块硬盘）是否达到规则的告警线。
func (s *Server) evalStat(r map[string]any, v *store.Server, l *hub.Live, key string, disk diskUse, now time.Time) {
	sig, cond := mm(r["signal_json"]), mm(r["condition_json"])
	metric := fmt.Sprint(sig["metric"])
	ths := nums(cond["thresholds"])
	{
		var met, rec bool
		var level, val float64
		var detail string
		mount := showMount(disk.Mount)
		if metric == "combo" {
			items := []any{}
			if a, ok := cond["items"].([]any); ok {
				items = a
			}
			all := fmt.Sprint(cond["combine"]) != "any" && fmt.Sprint(cond["combine"]) != "or"
			hits, parts := 0, []string{}
			for _, it := range items {
				m := mm(it)
				mv := metricValue(l, fmt.Sprint(m["metric"]), "")
				if m["metric"] == "disk" { // 范围内占用最高的一块
					mv = fullest(scopedDisks(l, cond, v.SID)).Percent
				}
				ok := compare(mv, fmt.Sprint(m["op"]), fnum(m["value"], 0))
				if ok {
					hits++
				}
				parts = append(parts, fmt.Sprintf("%s %s%s", metricLabel[fmt.Sprint(m["metric"])], fmtNum(mv), metricUnit[fmt.Sprint(m["metric"])]))
			}
			met = len(items) > 0 && ((all && hits == len(items)) || (!all && hits > 0))
			rec, level, detail = !met, 1, strings.Join(parts, "，")
		} else {
			if len(ths) == 0 {
				return
			}
			val = metricValue(l, metric, fmt.Sprint(sig["direction"]))
			if metric == "disk" {
				val = disk.Percent
			}
			if w := int64(fnum(sig["windowSec"], 0)); metric == "bandwidth" && w > 0 {
				avg, okW := s.nt().bandwidthAvg(v.SID, fmt.Sprint(sig["direction"]), min(w, 3600), now.Unix())
				if !okW { // 数据还不够一个窗口
					return
				}
				val = avg
			}
			for _, t := range ths {
				if val >= t {
					met, level = true, t
				}
			}
			rec = val < recoverAt(metric, cond, ths[0])
			if metric != "bandwidth" { // 要连续低于恢复线这么久才算恢复，免得在告警线附近反复通知
				rec = s.nt().holdRecover(fmt.Sprint(r["id"])+"|"+key, rec, int64(fnum(mm(r["suppression_json"])["sustainSec"], 0)), now.Unix())
			}
		}
		phase, st := s.step(r, key, met, level, val, rec, now)
		if metric != "combo" {
			name := metricLabel[metric]
			if mount != "" {
				name += "（" + mount + "）"
			}
			detail = fmt.Sprintf("%s %s%s（告警线 %s%s）", name, fmtNum(val), metricUnit[metric], fmtNum(max(level, st.Level)), metricUnit[metric])
		}
		var force []string
		if phase == "" || phase == "repeated" {
			if chans, due := s.escalateDue(r, key, now); due {
				force = chans
				if phase == "repeated" { // 重复和升级同时到点：合成一条，平时的渠道也要收到
					force = mergeStrs(s.ruleChannels(r), chans)
				}
				phase = "escalated"
			}
		}
		if phase == "" {
			return
		}
		if phase == "recovered" && metric == "bandwidth" && cond["notifyRecovery"] == false {
			return
		}
		if metric == "disk" && !s.loginLimit.take("disk:"+phase+":"+v.SID, maxDiskNotices) { // 被人控制的机器一直报新的假硬盘，不能刷屏、挡住别的服务器的通知
			return
		}
		sev := "warning"
		if len(ths) > 1 && st.Level >= ths[len(ths)-1] {
			sev = "critical"
		}
		lbl := metricLabel[metric]
		if metric == "combo" {
			lbl = "组合条件"
		}
		if mount != "" {
			lbl += "（" + mount + "）"
		}
		lasted := fmtDur(now.Unix() - st.FiredAt)
		title := map[string]string{"triggered": v.Name + "：" + lbl + "达到告警线", "escalated": v.Name + "：" + lbl + "告警升级",
			"repeated": v.Name + "：" + lbl + "仍在告警", "recovered": v.Name + "：" + lbl + "已恢复"}[phase]
		body := detail
		if phase == "recovered" && metric != "combo" {
			body = fmt.Sprintf("%s 已降到 %s%s，持续 %s", lbl, fmtNum(val), metricUnit[metric], lasted)
		} else if force != nil && metric == "combo" {
			body = detail + "，已持续 " + lasted
		} else if force != nil {
			body = fmt.Sprintf("%s %s%s，已持续 %s", lbl, fmtNum(val), metricUnit[metric], lasted)
		}
		s.emit(r, nEvent{TargetKey: key, SID: v.SID, Phase: phase, Live: true, Severity: sev, Category: "alert", Title: title, Body: body,
			Node: v.Name, Mount: mount, Type: "statsAlert", Status: lbl, ForceChannels: force,
			Vars:    map[string]string{"metric": lbl, "value": fmtNum(val) + metricUnit[metric], "threshold": fmtNum(st.Level) + metricUnit[metric], "duration": lasted},
			Payload: map[string]any{"type": "stats-threshold", "metric": metric, "sid": v.SID, "serverName": v.Name, "thresholds": ths, "threshold": st.Level, "value": math.Round(val*10) / 10, "unit": strings.TrimSpace(metricUnit[metric])}})
	}
}

type trafficMark struct {
	Period   int64   `json:"period"`
	Level    float64 `json:"level"`
	Forecast bool    `json:"forecast,omitempty"` // 本周期已发过"预计快用完"
}

const forecastDays = 3

// rulePriority 同类规则都包含某台服务器时谁说了算：指定服务器 > 指定分组 > 全部服务器 > 内置。
func rulePriority(r map[string]any) int {
	if r["source_type"] == "system" {
		return 0
	}
	switch mm(r["scope_json"])["mode"] {
	case "all":
		return 1
	case "groups":
		return 2
	}
	return 3
}

// takenOver 这台服务器是否由更具体的同类规则负责（避免同一件事通知两遍）。
// 延迟规则要每个监控目标、续费规则要每一类通知都有别的规则负责，才算整条被接管。
func takenOver(rules []map[string]any, r map[string]any, v *store.Server) bool {
	sig := mm(r["signal_json"])
	switch r["type"] {
	case "stats":
		return ownedByOther(rules, r, v, func(o map[string]any) bool { return sameMetric(o, r) })
	case "monitor":
		ids := strs(sig["targetIds"])
		return len(ids) > 0 && !slices.ContainsFunc(ids, func(tid string) bool { return !monitorTaken(rules, r, v, tid) })
	case "mtr-route-change":
		only, _ := sig["scheduleId"].(string)
		return routeTaken(rules, r, v, routeHost(r), only)
	case "server-renewal":
		return !slices.ContainsFunc(renewalEvents(r), func(kind string) bool { return !renewalTaken(rules, r, v, kind) })
	}
	return ownedByOther(rules, r, v, func(map[string]any) bool { return true })
}

// ownedByOther 有没有更具体、启用着的同类规则也管这台服务器；same 判断两条规则管的是不是同一件事。
func ownedByOther(rules []map[string]any, r map[string]any, v *store.Server, same func(o map[string]any) bool) bool {
	p := rulePriority(r)
	return slices.ContainsFunc(rules, func(o map[string]any) bool {
		return o["type"] == r["type"] && ruleEnabled(o) && rulePriority(o) > p && inScope(mm(o["scope_json"]), v) && same(o)
	})
}

// monitorTaken 延迟规则按监控目标分开算：这台服务器到这个目标有没有更具体的规则负责。
func monitorTaken(rules []map[string]any, r map[string]any, v *store.Server, tid string) bool {
	return ownedByOther(rules, r, v, func(o map[string]any) bool { return slices.Contains(strs(mm(o["signal_json"])["targetIds"]), tid) })
}

// sameMetric 两条性能规则看的是不是同一项指标；组合条件各算各的。
func sameMetric(a, b map[string]any) bool {
	x, y := mm(a["signal_json"]), mm(b["signal_json"])
	m := fmt.Sprint(x["metric"])
	return m == fmt.Sprint(y["metric"]) && m != "combo" && (m != "bandwidth" || fmt.Sprint(x["direction"]) == fmt.Sprint(y["direction"]))
}

// trafficLevel 已达到的最高一档；不管设了哪些比例，用完（100%）都算一档。
func trafficLevel(ratio float64, ths []float64) float64 {
	level := 0.0
	for _, t := range append([]float64{100}, ths...) {
		if ratio >= t {
			level = max(level, t)
		}
	}
	return level
}

// forecastLeft 按最近 3 天的用量估算几天后用完；3 天内且本周期结束前会用完才返回 true。
func forecastLeft(used, limit, recent int64, now, end time.Time) (float64, bool) {
	if recent <= 0 || used >= limit {
		return 0, false
	}
	left := float64(limit-used) / (float64(recent) / forecastDays)
	return left, left < forecastDays && left < end.Sub(now).Hours()/24
}

// evalTraffic 流量规则，每分钟判断一次；所有节点的用量一次查出。
func (s *Server) evalTraffic(rules []map[string]any, servers []*store.Server, now time.Time) {
	starts, ago := map[string]time.Time{}, map[string]time.Time{}
	for _, v := range servers {
		if v.Status != 0 && v.TrafficLimit > 0 {
			starts[v.SID] = trafficStart(v, now)
			ago[v.SID] = now.Add(-forecastDays * 24 * time.Hour)
		}
	}
	if len(starts) == 0 {
		return
	}
	period, recent := s.metrics.UsageAll(starts), s.metrics.UsageAll(ago)
	if period == nil || recent == nil { // 没读出来就下一分钟再判断：按 0 算会退回没提醒过，下次又提醒一遍
		return
	}
	marks, mute := map[string]trafficMark{}, s.mutedNodes(now)
	_, _ = s.store.GetSetting("notify.traffic_marks", &marks)
	if s.store.ReadFailed("notify.traffic_marks") { // 同上，不能当成一次都没提醒过
		return
	}
	changed := false
	for _, r := range rules {
		// 静默时段里、没有能用的渠道时先不判断，之后照常
		if !ruleEnabled(r) || r["type"] != "traffic-threshold" || inQuiet(mm(mm(r["suppression_json"])["quietHours"]), now) || !s.reachable(r) {
			continue
		}
		cond, scope := mm(r["condition_json"]), mm(r["scope_json"])
		for _, v := range servers {
			ps, ok := starts[v.SID]
			if !ok || mute[v.SID] || !inScope(scope, v) || takenOver(rules, r, v) {
				continue
			}
			ths := nums(cond["thresholds"])
			if mm(r["signal_json"])["thresholdSource"] == "server" {
				ths = []float64{float64(v.TrafficAlertPercent())}
			}
			if len(ths) == 0 {
				continue
			}
			used := int64(shownUsed(v, period[v.SID], ps))
			ratio := float64(used) / float64(v.TrafficLimit) * 100
			k := fmt.Sprint(r["id"]) + "|" + v.SID
			mk := marks[k]
			old := mk
			if mk.Period != ps.Unix() {
				// 改了重置日也会换周期，那不算「新周期开始」
				real := ps.Unix() > mk.Period && trafficStart(v, time.Unix(mk.Period, 0)).Unix() == mk.Period
				if mk.Period != 0 && mk.Level > 0 && real && cond["notifyPeriodReset"] != false {
					s.emit(r, nEvent{TargetKey: "sid:" + v.SID, SID: v.SID, Phase: "recovered", Category: "alert", Node: v.Name,
						Title: v.Name + "：流量周期已重置", Body: "新的流量周期已开始，用量重新计算", Type: "trafficAlert", Status: "流量告警", Slot: "period_reset"})
				}
				mk = trafficMark{Period: ps.Unix()}
				s.nt().clearState(fmt.Sprint(r["id"]) + "|sid:" + v.SID)
			}
			level := trafficLevel(ratio, ths)
			if ratio < mk.Level-1 && level < mk.Level { // 调高了上限、改了比例或校准了用量：按现在的档位重新算
				mk.Level, mk.Forecast = level, false
			}
			end := trafficWindow(v, now).End
			if end.IsZero() { // 累计不清零
				end = now.AddDate(1, 0, 0)
			}
			days, soon := forecastLeft(used, v.TrafficLimit, int64(dirUsed(v, recent[v.SID])), now, end)
			soon = soon && !mk.Forecast && cond["forecast"] != false
			usedText, limitText := humanBytes(used, unitBase(v)), humanBytes(v.TrafficLimit, unitBase(v))
			ev := nEvent{TargetKey: "sid:" + v.SID, SID: v.SID, Phase: "triggered", Severity: "warning", Category: "alert", Node: v.Name, Type: "trafficAlert", Status: "流量告警",
				Body: fmt.Sprintf("本周期已用 %s / %s（%s%%）", usedText, limitText, fmtNum(math.Round(ratio*10)/10))}
			ev.Vars = map[string]string{"used": usedText, "limit": limitText, "ratio": fmtNum(math.Round(ratio*10)/10) + "%"}
			ev.Vars["threshold"] = fmtNum(max(level, mk.Level)) + "%"
			if level >= 100 || (len(ths) > 1 && level >= ths[len(ths)-1]) {
				ev.Severity = "critical"
			}
			if level > mk.Level {
				if mk.Level > 0 {
					ev.Phase = "escalated"
				}
				ev.Title = v.Name + "：流量用量达到 " + fmtNum(level) + "%"
				if level >= 100 {
					ev.Title = v.Name + "：流量已用完"
				}
				mk.Level = level
			}
			if soon {
				if ev.Title == "" {
					ev.Title, ev.Slot = v.Name+"：流量预计 3 天内用完", "forecast"
				}
				ev.Vars["days"] = fmtNum(math.Max(0.1, math.Round(days*10)/10))
				ev.Body += "\n按最近 3 天的用量，预计约 " + ev.Vars["days"] + " 天后用完"
				mk.Forecast = true
			}
			s.trafficRemind(r, &ev, mk.Level, ratio, now)
			if ev.Title != "" {
				s.emit(r, ev)
			}
			if mk != old {
				marks[k], changed = mk, true
			}
		}
	}
	if changed {
		_ = s.store.SetSetting("notify.traffic_marks", marks)
	}
}

// trafficRemind 用量还在告警线以上：按规则设的间隔重复提醒、逐级升级。ev 已经有标题（刚到新的一档）时只更新状态。
func (s *Server) trafficRemind(r map[string]any, ev *nEvent, level, ratio float64, now time.Time) {
	sup := map[string]any{"repeat": mm(r["suppression_json"])["repeat"]}
	phase, _ := s.step(map[string]any{"id": r["id"], "suppression_json": sup, "actions_json": r["actions_json"]}, ev.TargetKey, level > 0, level, ratio, level == 0, now)
	if level == 0 || ev.Title != "" {
		return
	}
	if phase == "repeated" {
		ev.Phase, ev.Title = phase, ev.Node+"：流量用量仍超过 "+fmtNum(level)+"%"
	}
	if chans, due := s.escalateDue(r, ev.TargetKey, now); due {
		if phase == "repeated" {
			chans = mergeStrs(s.ruleChannels(r), chans)
		}
		ev.Phase, ev.Title, ev.ForceChannels = "escalated", ev.Node+"：流量告警升级", chans
	}
}

// humanBytes base 是节点的流量单位进制（1000 或 1024）。
func humanBytes(b int64, base float64) string {
	f := float64(b)
	for _, u := range []string{"B", "KB", "MB", "GB", "TB"} {
		if f < base || u == "TB" {
			return fmtNum(math.Round(f*100)/100) + " " + u
		}
		f /= base
	}
	return ""
}

// watchesService 这个 HTTP 服务归不归规则 r 管。单独设了规则的服务，内置规则不再重复通知。
func watchesService(rules []map[string]any, r map[string]any, tid string) bool {
	scope := mm(r["scope_json"])
	if slices.Contains(strs(scope["excludeTargetIds"]), tid) {
		return false
	}
	if r["type"] != "builtin" {
		return slices.Contains(strs(scope["targetIds"]), tid)
	}
	return !slices.ContainsFunc(rules, func(o map[string]any) bool {
		return o["type"] == "service-status" && ruleEnabled(o) && slices.Contains(strs(mm(o["scope_json"])["targetIds"]), tid)
	})
}

// probes 这台节点现在还检测这个目标：节点和目标都没停用，目标也还分配给它。
func (s *Server) probes(v *store.Server, t *nq.Target) bool {
	if v == nil || v.Status == 0 || t == nil || t.TestType == "http" && t.ProbeConfig["enabled"] == false {
		return false
	}
	return s.nq.Applies(t, v.SID)
}

func (s *Server) evalService(rules []map[string]any, r map[string]any, servers []*store.Server, now time.Time) {
	if s.nq == nil {
		return
	}
	cond := mm(r["condition_json"])
	mins := fnum(mm(cond["params"])["failureMinutes"], fnum(cond["failureMinutes"], 5))
	for _, t := range s.nq.Targets() {
		if t.TestType != "http" || !watchesService(rules, r, t.ID) {
			continue
		}
		key := "target:" + t.ID
		if !t.AlertEnabled { // 目标上关掉了「服务异常告警」
			s.nt().clearState(fmt.Sprint(r["id"]) + "|" + key)
			continue
		}
		lat := s.nq.LatestFor(t.ID)
		if len(lat) == 0 {
			continue
		}
		okAny, fresh := false, false
		for _, v := range servers {
			l := lat[v.SID]
			if l == nil || now.Unix()-l.At > alertFresh(s.nq) || !s.probes(v, t) {
				continue
			}
			fresh = true
			if l.Recv > 0 && l.FailureKind == "" { // 状态码对不对由探针按「预期状态码」判断
				okAny = true
			}
		}
		if !fresh {
			continue
		}
		r2 := map[string]any{"id": r["id"], "actions_json": r["actions_json"], "suppression_json": map[string]any{"sustainSec": mins * 60, "quietHours": mm(r["suppression_json"])["quietHours"]}}
		met := !okAny
		phase, st2 := s.step(r2, key, met, 1, 0, okAny, now)
		switch phase {
		case "triggered":
			s.emit(r, nEvent{TargetKey: key, Phase: phase, Live: true, Severity: "critical", Category: "alert", Node: t.Name,
				Title: "服务异常：" + t.Name, Body: fmt.Sprintf("HTTP 服务「%s」已连续 %s 检测失败", t.Name, fmtDur(int64(mins*60))), Type: "serviceDown", Status: "服务告警",
				Vars: map[string]string{"target": t.Name, "duration": fmtDur(int64(mins * 60))}})
		case "repeated":
			lasted := fmtDur(now.Unix() - st2.FiredAt + int64(mins*60))
			s.emit(r, nEvent{TargetKey: key, Phase: phase, Live: true, Severity: "critical", Category: "alert", Node: t.Name,
				Title: "服务仍异常：" + t.Name, Body: fmt.Sprintf("HTTP 服务「%s」已异常 %s", t.Name, lasted), Type: "serviceDown", Status: "服务告警",
				Vars: map[string]string{"target": t.Name, "duration": lasted}})
		case "recovered":
			s.emit(r, nEvent{TargetKey: key, Phase: phase, Live: true, Category: "alert", Node: t.Name,
				Title: "服务恢复：" + t.Name, Body: fmt.Sprintf("HTTP 服务「%s」已恢复，异常持续 %s", t.Name, fmtDur(now.Unix()-st2.FiredAt+int64(mins*60))), Type: "serviceUp", Status: "服务告警",
				Vars: map[string]string{"target": t.Name, "duration": fmtDur(now.Unix() - st2.FiredAt + int64(mins*60))}})
		}
	}
}

// alertFresh 多久以内的探测结果还能拿来判断告警（秒）。
func alertFresh(e *nq.Engine) int64 { return max(600, 2*e.FreshSec()) }

func (s *Server) evalMonitor(rules []map[string]any, r map[string]any, servers []*store.Server, now time.Time) {
	if s.nq == nil {
		return
	}
	sig, cond, scope := mm(r["signal_json"]), mm(r["condition_json"]), mm(r["scope_json"])
	ths := nums(cond["thresholds"])
	lossT := fnum(cond["failureRateThresholdPct"], math.NaN())
	sup := mm(r["suppression_json"])
	if sup["sustainSec"] == nil { // 旧规则的持续时长存在 signal 里
		sup = joinMap(sup, map[string]any{"sustainSec": fnum(sig["durationSec"], 0)})
	}
	r2 := map[string]any{"id": r["id"], "suppression_json": sup, "actions_json": r["actions_json"]}
	for _, tid := range strs(sig["targetIds"]) {
		t := s.nq.Target(tid)
		if t == nil {
			continue
		}
		lat := s.nq.LatestFor(tid)
		for _, v := range servers {
			l := lat[v.SID]
			if l == nil || !s.probes(v, t) || !inScope(scope, v) || monitorTaken(rules, r, v, tid) {
				continue
			}
			if now.Unix()-l.At > alertFresh(s.nq) { // 很久没有新结果，「持续多久」重新算
				s.nt().resetHold(fmt.Sprint(r["id"]) + "|monitor:" + tid + ":" + v.SID)
				continue
			}
			loss := l.Loss()
			avg, latency := -1.0, "无响应"
			if l.Avg != nil {
				avg = *l.Avg
				latency = fmtNum(math.Round(avg)) + "ms"
			}
			// 完全没有响应比延迟高更严重，只设了延迟线的规则也算超标
			met := (len(ths) > 0 && (avg < 0 || avg >= ths[0])) || (!math.IsNaN(lossT) && loss >= lossT)
			key := "monitor:" + tid + ":" + v.SID
			phase, _ := s.stepSample(r2, key, met, 1, avg, !met, l.At, now)
			if phase == "" {
				continue
			}
			desc := fmt.Sprintf("延迟 %s，丢包 %s%%", latency, fmtNum(math.Round(loss)))
			title := map[string]string{"triggered": v.Name + " → " + t.Name + "：探测异常", "recovered": v.Name + " → " + t.Name + "：探测恢复",
				"repeated": v.Name + " → " + t.Name + "：探测仍异常", "escalated": v.Name + " → " + t.Name + "：探测异常"}[phase]
			s.emit(r, nEvent{TargetKey: key, SID: v.SID, Phase: phase, Live: true, Severity: "warning", Category: "alert", Node: v.Name, Title: title, Body: desc, Type: "monitorAlert", Status: "探测告警",
				Vars:    map[string]string{"target": t.Name, "latency": latency, "loss": fmtNum(math.Round(loss)) + "%"},
				Payload: map[string]any{"type": "monitor", "kind": "tcping", "sid": v.SID, "targetId": tid, "latency": avg, "loss": loss}})
		}
	}
}

func joinMap(a, b map[string]any) map[string]any {
	out := map[string]any{}
	for k, v := range a {
		out[k] = v
	}
	for k, v := range b {
		out[k] = v
	}
	return out
}

// minuteJobs 每分钟：流量、状态汇总、续费提醒、免打扰结束后补发。
func (s *Server) minuteJobs(now time.Time) {
	s.checkWrites(store.WriteProblem(), now)
	rules := s.rulesCached()
	if servers, err := s.store.Servers(); err == nil {
		s.autoRenew(servers, now)
		s.checkStorage(now)
		if slices.ContainsFunc(rules, func(r map[string]any) bool { return ruleEnabled(r) && r["type"] == "traffic-threshold" }) {
			s.evalTraffic(rules, servers, now)
		}
		if rules != nil { // 一次都没读出来过，不知道哪些规则还在
			s.pruneAlertState(rules, servers)
		}
	}
	for _, r := range rules {
		if !ruleEnabled(r) {
			continue
		}
		switch {
		case builtinKey(r) == "status-summary":
			if now.Sub(s.nt().since()) >= 90*time.Second { // 刚启动、刚醒来时探针还没连回来，会说成全部离线；过点 10 分钟内都会补发
				s.runSummary(r, now)
			}
		case r["type"] == "server-renewal" || builtinKey(r) == "renewal":
			s.runRenewal(r, now)
		}
	}
	s.flushHeld(now)
}

func (s *Server) runSummary(r map[string]any, now time.Time) {
	cond := mm(r["condition_json"])
	if mm(cond["events"])["statusSummary"] == false {
		return
	}
	marks := map[string]string{}
	_, _ = s.store.GetSetting("notify.summary_marks", &marks)
	if s.store.ReadFailed("notify.summary_marks") { // 不知道今天发过没有，下一分钟再看
		return
	}
	if !summaryDue(strs(mm(cond["params"])["times"]), marks, int64(fnum(r["updated_at"], 0)), now) || !s.reachable(r) { // 没有能用的渠道时不记「发过」
		return
	}
	servers, err := s.store.Servers()
	if err != nil { // 没读出来，不能说成一台都没有
		return
	}
	_ = s.store.SetSetting("notify.summary_marks", marks)
	live := s.hub.Snapshot()
	on, off, offNames := 0, 0, []string{}
	for _, v := range servers {
		if v.Status == 0 {
			continue
		}
		if l, ok := live[v.SID]; ok && l.Online(now) {
			on++
		} else {
			off++
			offNames = append(offNames, v.Name)
		}
	}
	body := fmt.Sprintf("在线 %d 台，离线 %d 台", on, off)
	if len(offNames) > 0 {
		if len(offNames) > 10 {
			offNames = append(offNames[:10], "…")
		}
		body += "\n离线：" + strings.Join(offNames, "、")
	}
	s.emit(r, nEvent{TargetKey: "summary", Phase: "notice", Category: "summary", Title: "状态汇总", Body: body, Type: "statusSummary"})
}

// renewalMark 「这个到期日、提前这么多天」提醒过的标记。
func renewalMark(r map[string]any, sid string, exp int64, days float64) string {
	return fmt.Sprintf("%v|%s|%d|%v", r["id"], sid, exp, days)
}

func (s *Server) runRenewal(r map[string]any, now time.Time) {
	cond, scope := mm(r["condition_json"]), mm(r["scope_json"])
	if !slices.Contains(renewalEvents(r), "reminder") || !s.reachable(r) { // 没有能用的渠道时不记「提醒过」
		return
	}
	days := nums(cond["reminderDays"])
	if len(days) == 0 {
		days = []float64{7, 3, 1}
	}
	servers, _ := s.store.Servers()
	rules := s.rulesCached()
	marks := map[string]bool{}
	_, _ = s.store.GetSetting("notify.renewal_marks", &marks)
	if s.store.ReadFailed("notify.renewal_marks") { // 不知道提醒过没有，下一分钟再看
		return
	}
	changed := false
	for _, v := range servers {
		if v.ExpireTime <= 0 || !inScope(scope, v) || takenOver(rules, r, v) { // 停用的只是不监控，照样提醒
			continue
		}
		exp := v.ExpireTime
		if exp > 1e12 {
			exp /= 1000
		}
		left := daysLeft(exp, now.Unix())
		if exp <= now.Unix() || renewalTaken(rules, r, v, "reminder") {
			continue
		}
		when := fmt.Sprintf("将在 %d 天后到期", left)
		if left == 0 {
			when = "今天到期"
		}
		for _, d := range days {
			if left != int(d) {
				continue
			}
			k := renewalMark(r, v.SID, exp, d)
			if marks[k] {
				continue
			}
			marks[k], changed = true, true
			s.emit(r, nEvent{TargetKey: "sid:" + v.SID, SID: v.SID, Phase: "notice", Category: "billing", Node: v.Name,
				Title: v.Name + " " + when, Type: "renewalReminder", Status: "续费提醒", Slot: "reminder",
				Vars: map[string]string{"days": strconv.Itoa(left), "expire": time.Unix(exp, 0).In(cst).Format("2006-01-02")},
				Body: "到期时间：" + time.Unix(exp, 0).In(cst).Format("2006-01-02 15:04")})
		}
	}
	if changed {
		_ = s.store.SetSetting("notify.renewal_marks", marks)
	}
}

// ---------- 来自其它模块的通知（安全、新节点） ----------

// securityDefaultOn 旧规则里还没有这些事件开关时，默认通知。
var securityDefaultOn = map[string]bool{"mcpCredentialCreated": true, "mcpTokenNewNetwork": true, "mcpCredentialReplayed": true, "sensitiveExport": true}

// securityEvent 登录与安全类通知。kind 对应内置规则里的事件开关。
func (s *Server) securityEvent(kind, title, body string) {
	defer guard(s.log, "安全通知")
	for _, r := range s.rulesCached() {
		if builtinKey(r) != "security" || !ruleEnabled(r) {
			continue
		}
		cond := mm(r["condition_json"])
		ev := mm(cond["events"])
		v, has := ev[kind]
		if (has && v != true) || (!has && !securityDefaultOn[kind]) { // 后加的事件：旧规则里没有这项时按默认
			return
		}
		s.emit(r, nEvent{TargetKey: "security:" + kind, Phase: "notice", Severity: "warning", Category: "security", Title: title, Body: body, Type: kind})
		return
	}
}

// loginFailed 登录失败去抖：同一 IP 在窗口期内失败达到阈值才通知一次。
func (s *Server) loginFailed(ip string) {
	s.audit(nil, "login_failure", map[string]any{"ip": ip, "method": "password"})
	var cond map[string]any
	for _, r := range s.rulesCached() {
		if builtinKey(r) == "security" && ruleEnabled(r) {
			cond = mm(r["condition_json"])
		}
	}
	if cond == nil || mm(cond["events"])["loginFailure"] != true {
		return
	}
	p := mm(cond["params"])
	win := int64(fnum(p["loginFailureDebounceWindow"], 300000) / 1000)
	th := int(fnum(p["loginFailureDebounceThreshold"], 3))
	now := time.Now().Unix()
	n := s.nt()
	n.mu.Lock()
	n.pruneFailIP(now)
	list := []int64{}
	for _, t := range n.failIP[ip] {
		if now-t < win {
			list = append(list, t)
		}
	}
	list = append(list, now)
	n.failIP[ip] = list
	fire := len(list) >= th && now-n.failAt[ip] >= win // 同一个 IP 一个窗口只提醒一次
	if fire {
		n.failAt[ip] = now
	}
	n.mu.Unlock()
	if fire {
		s.securityEvent("loginFailure", "后台登录失败", fmt.Sprintf("来自 %s 的登录在 %s 内失败 %d 次", ip, fmtDur(win), len(list)))
	}
}

func (s *Server) nodeDiscovered(v *store.Server) {
	s.nodeOnboard("newServerDiscovered", v, "发现新服务器："+v.Name, "新服务器已通过安装命令接入，地址 "+v.Host)
}

func (s *Server) nodeOnboard(event string, v *store.Server, title, body string) {
	for _, r := range s.rulesCached() {
		if builtinKey(r) == "node-onboarding" && ruleEnabled(r) && mm(mm(r["condition_json"])["events"])[event] != false {
			s.emit(r, nEvent{TargetKey: "sid:" + v.SID, SID: v.SID, Phase: "notice", Category: "other", Node: v.Name, Title: title, Body: body, Type: event})
		}
	}
}

// ---------- 事件与投递 ----------

type nEvent struct {
	ID, RuleID, TargetKey, SID string
	Phase, Severity, Category  string
	Title, Body, Node, Mount   string
	Type, Status               string
	Payload                    map[string]any
	At                         int64
	Test                       bool
	Live                       bool // 告警状态记在内存里：数据库写不进去也照样发，不会重复
	ForceChannels              []string
	ForceChatIDs               []string
	Slot                       string            // 自定义内容用的阶段，空 = 同 Phase
	Vars                       map[string]string // 自定义内容可用的变量
}

func (s *Server) site2() (string, string) {
	st := s.site()
	u := ""
	_, _ = s.store.GetSetting("site.url", &u)
	return st.Name, u
}

// emit 记录事件并按规则的渠道发送。
func (s *Server) emit(r map[string]any, e nEvent) string {
	now := time.Now()
	e.ID = orderedID()
	e.At = now.Unix()
	if r != nil {
		e.RuleID = fmt.Sprint(r["id"])
	}
	if e.Payload == nil {
		e.Payload = map[string]any{}
	}
	e.Payload["phase"] = e.Phase
	if e.SID != "" {
		e.Payload["sid"] = e.SID
	}
	title, body := e.Title, e.Body
	custom := customMessage(r, &e)
	ownTitle, ownBody := e.Test || e.Title != title, e.Test || e.Body != body
	icon := defaultIcons[e.Phase]
	if e.Category == "availability" && e.Phase == "triggered" {
		icon = "🔴"
	}
	if e.Category == "availability" && e.Phase == "recovered" {
		icon = "🟢"
	}
	if custom != "" {
		icon = custom
	}
	e.Payload["eventType"], e.Payload["statusText"], e.Payload["icon"] = e.Type, e.Status, icon // 补发时要用，下面两项也是
	for k, own := range map[string]bool{"ownTitle": ownTitle, "ownBody": ownBody} {
		if own {
			e.Payload[k] = true
		}
	}
	pl, _ := json.Marshal(e.Payload)
	_, err := s.store.DB.Exec(`INSERT INTO notify_events(id,rule_id,target_key,phase,severity,category,title,body,node,mount,payload,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
		e.ID, e.RuleID, e.TargetKey, e.Phase, e.Severity, e.Category, e.Title, e.Body, e.Node, e.Mount, string(pl), e.At)
	if err != nil {
		s.log.Error("notify event", "err", err)
		if !e.Live {
			return ""
		}
	}
	site, siteURL := s.site2()
	msg := outMsg{Icon: icon, Title: e.Title, Body: e.Body, Type: e.Type, Category: e.Category, SID: e.SID, Server: e.Node, Status: e.Status, Mount: e.Mount, At: now,
		Site: site, SiteURL: siteURL, OwnTitle: ownTitle, OwnBody: ownBody}

	chans := e.ForceChannels
	if chans == nil {
		chans = s.ruleChannels(r)
	}
	firing, unsent, escTo := s.nt().told(e.RuleID + "|" + e.TargetKey)
	if e.Phase == "recovered" { // 升级时通知过的渠道，恢复也要告诉
		chans = mergeStrs(chans, escTo)
	}
	unsent = unsent && e.Phase == "recovered"
	held := !e.Test && !dndExempt(e.Category) && s.inDND(now)
	quiet := !e.Test && r != nil && inQuiet(mm(mm(r["suppression_json"])["quietHours"]), now)
	mutedNode := !e.Test && e.SID != "" && e.Category != "billing" && s.muted(e.SID, now)
	sub := turnKey(e.RuleID, e.TargetKey, e.Phase)
	if sub != "" && !e.Test && !held && !quiet && s.nt().heldFor(sub) {
		s.flushHeld(now) // 这件事还有暂存着没补发的（免打扰、静默刚结束）：先补发，这一条排在它后面
	}
	reached := false // 至少有一个渠道能用
	for _, ch := range chans {
		if !slices.Contains(notifyChannels, ch) {
			continue
		}
		list := s.recipients(ch, e.ForceChatIDs)
		for _, rc := range list {
			if ch == "telegram" && e.Category == "security" && rc.unavailable == "" && len(privateChats([]string{strings.TrimPrefix(rc.key, "chat:")})) == 0 {
				rc.unavailable = "GROUP_SKIPPED" // 安全通知只发私聊，不发群和频道
			}
			reached = reached || rc.unavailable == ""
			d := delivery{ID: orderedID(), EventID: e.ID, Channel: ch, RecipientKey: rc.key, RecipientDisplay: rc.display, CreatedAt: e.At}
			switch {
			case rc.unavailable != "":
				d.Status, d.ReasonCode = "skipped", rc.unavailable
			case unsent: // 告警本身没发出去过，单独来一条「已恢复」只会让人疑惑
				d.Status, d.ReasonCode, d.ReasonText = "skipped", "NOT_NOTIFIED", notToldText
			case mutedNode:
				d.Status, d.ReasonCode, d.ReasonText = "skipped", "MUTED", "节点通知已静默"
			case quiet && firing:
				d.Status, d.ReasonCode = "skipped", "QUIET_HOURS"
			case quiet:
				d.Status, d.ReasonCode, d.ReasonText = "held", "QUIET_HOURS", "静默时段，结束后补发"
			case held:
				d.Status, d.ReasonCode, d.ReasonText = "held", "DND", "免打扰时段，结束后补发"
			default:
				d.Status = "queued"
			}
			_ = s.saveDelivery(&d)
			switch d.Status {
			case "queued":
				s.inTurn(d, msg, sub)
			case "held":
				s.nt().markHeld(sub) // 存进去以后再记，见 markHeld
			}
		}
	}
	if firing && (quiet || mutedNode || !reached && e.Phase == "triggered") { // 记下还没通知到人，静默结束、渠道能用时仍然异常再发
		s.nt().setSilent(e.RuleID + "|" + e.TargetKey)
	}
	return e.ID
}

// notToldText 恢复时跳过的原因：告警本身因为静默或没有能用的渠道，一直没发出去。
const notToldText = "告警时没有通知到人，恢复不再通知"

type recipient struct{ key, display, unavailable string }

func (s *Server) recipients(ch string, chatIDs []string) []recipient {
	if okC, code := s.channelReady(ch); !okC && !(ch == "telegram" && len(chatIDs) > 0 && s.tgConf().Token != "") {
		return []recipient{{key: ch, display: rcLabel(ch), unavailable: code}}
	}
	switch ch {
	case "telegram":
		ids := chatIDs
		if len(ids) == 0 {
			ids = s.tgConf().ChatIDs
		}
		out := []recipient{}
		for _, id := range ids {
			out = append(out, recipient{key: "chat:" + id, display: "Chat " + id})
		}
		return out
	case "email":
		c := s.emailConf()
		return []recipient{{key: "email:default", display: strings.Join(c.DefaultTo, ", ")}}
	case "webhook":
		out := []recipient{}
		for _, w := range s.webhooks() {
			if w.Enabled {
				out = append(out, recipient{key: "webhook:" + w.ID, display: w.Name})
			}
		}
		return out
	}
	return nil
}

func rcLabel(ch string) string {
	return map[string]string{"telegram": "Telegram", "email": "邮件", "webhook": "Webhook"}[ch]
}

type delivery struct {
	ID, EventID, Channel, RecipientKey, RecipientDisplay string
	Status, ReasonCode, ReasonText                       string
	LatencyMs                                            *int64
	Attempts                                             int
	CreatedAt                                            int64
}

func (s *Server) saveDelivery(d *delivery) error {
	now := time.Now().Unix()
	_, err := s.store.DB.Exec(`INSERT INTO notify_deliveries(id,event_id,channel,recipient_key,recipient_display,status,reason_code,reason_text,latency_ms,attempt_count,created_at,updated_at)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status, reason_code=excluded.reason_code, reason_text=excluded.reason_text,
		latency_ms=excluded.latency_ms, attempt_count=excluded.attempt_count, updated_at=excluded.updated_at`,
		d.ID, d.EventID, d.Channel, d.RecipientKey, d.RecipientDisplay, d.Status, d.ReasonCode, d.ReasonText, d.LatencyMs, d.Attempts, d.CreatedAt, now)
	if err != nil {
		s.log.Error("notify delivery", "err", err)
	}
	return err
}

// sendOne 发一次，返回错误。
func (s *Server) sendOne(d delivery, msg outMsg) error {
	source, push := s.policy().SourceDisplay, msg.Type == "inboundMessage"
	switch d.Channel {
	case "telegram":
		chat, perMin := strings.TrimPrefix(d.RecipientKey, "chat:"), 40 // Telegram 的限制：一个私聊大约每秒 1 条，一个群每分钟 20 条
		private := isPrivateChat(chat)
		if !private {
			perMin, msg = 18, msg.forGroup()
		}
		waitSendSlot(d.RecipientKey, perMin, push, msg.At)
		return s.sendTelegram(s.tgConf(), chat, s.tgMessage(msg, source, private))
	case "email":
		c := s.emailConf()
		waitSendSlot("email", c.RatePerMin, push, msg.At)
		return s.sendEmail(c, c.DefaultTo, "["+msg.Site+"] "+msg.headline(), msg.text(source))
	case "webhook":
		id := strings.TrimPrefix(d.RecipientKey, "webhook:")
		for _, w := range s.webhooks() {
			if w.ID == id {
				waitSendSlot(d.RecipientKey, w.RateLimit, push, msg.At)
				_, err := s.sendWebhook(w, webhookVars(msg))
				return err
			}
		}
		return &sendErr{code: "WEBHOOK_NOT_CONFIGURED", text: "Webhook 已删除"}
	}
	return &sendErr{code: "NOTIFICATION_UNAVAILABLE", text: "渠道不可用"}
}

// turnKey 一条通知说的是哪件事：同一条规则的同一个对象（比如某台节点的掉线）。
// 只有告警、升级、恢复这种有先后的才算；一次性的通知（测试发送、安全提醒、状态汇总……）和没有对象的不算，
// 不然前一条还在重试，后面不相干的也得跟着等。
func turnKey(rule, target, phase string) string {
	if target == "" || phase == "notice" {
		return ""
	}
	return rule + "|" + target
}

// inTurn 在新协程里发 d。同一个收件人、同一件事（subject）的通知按调用的先后一条条发，见 inTurns。
func (s *Server) inTurn(d delivery, msg outMsg, subject string) {
	s.inTurns(d.Channel+"|"+d.RecipientKey, []string{subject}, func() { s.deliver(d, msg) })
}

// inTurns 在新协程里跑 run（发一条通知，或者一批合在一起补发的）。to 是「渠道|收件人」，subjects 是它说到的每一件事。
// 同一个收件人、说到同一件事的，按调用的先后一个个来：前面的发完（含重试）才轮到后面的。
// 名额是一批一批放出去的，同一批里对方限速退回了「离线」、却收下了「恢复」，最后一条看着就像还在离线。
// 要在产生通知的那个协程里调用，先后才对得上；subjects 里空的不算，一件都没有就不排队。
func (s *Server) inTurns(to string, subjects []string, run func()) {
	keys := map[string]bool{} // 一批补发可能有几千件事
	for _, sub := range subjects {
		if sub != "" {
			keys[to+"|"+sub] = true
		}
	}
	if len(keys) == 0 {
		go run()
		return
	}
	n, me := s.nt(), make(chan struct{})
	prev := map[chan struct{}]bool{} // 排在前面、还没发完的
	n.turnMu.Lock()
	if n.turn == nil {
		n.turn = map[string]chan struct{}{}
	}
	for k := range keys {
		if p := n.turn[k]; p != nil {
			prev[p] = true
		}
		n.turn[k] = me
	}
	n.turnMu.Unlock()
	go func() {
		defer func() { // run 里出了错也要让后面的接着发
			close(me)
			n.turnMu.Lock()
			for k := range keys {
				if n.turn[k] == me {
					delete(n.turn, k)
				}
			}
			n.turnMu.Unlock()
		}()
		for p := range prev {
			<-p
		}
		run()
	}()
}

// deliver 发送一条投递，失败自动重试 2 次（5 秒、30 秒后）。also 是合并在同一条消息里的其它投递，结果一起记。
func (s *Server) deliver(d delivery, msg outMsg, also ...delivery) {
	defer guard(s.log, "发送通知")
	save := func() {
		_ = s.saveDelivery(&d)
		for _, x := range also {
			x.Status, x.ReasonCode, x.ReasonText, x.LatencyMs, x.Attempts = d.Status, d.ReasonCode, d.ReasonText, d.LatencyMs, d.Attempts
			_ = s.saveDelivery(&x)
		}
	}
	waits := []time.Duration{0, 5 * time.Second, 30 * time.Second}
	for _, w := range s.webhooks() { // Webhook 按各自设置的重试次数，没设过的默认 2 次
		if "webhook:"+w.ID == d.RecipientKey && w.RetryCount > 0 {
			waits = waits[:1]
			for i := 0; i < min(w.RetryCount, 10); i++ {
				waits = append(waits, min(5*time.Second<<i, time.Minute))
			}
		}
	}
	limited := 0
	for i := 0; i < len(waits); i++ {
		time.Sleep(waits[i])
		start := time.Now()
		err := s.sendOne(d, msg)
		lat := time.Since(start).Milliseconds()
		d.Attempts, d.LatencyMs = i+1, &lat
		if err == nil {
			d.Status, d.ReasonCode, d.ReasonText = "success", "SENT", "已投递"
			save()
			s.logFull(d, msg)
			return
		}
		e := classify(err)
		d.ReasonCode, d.ReasonText = e.code, e.text
		if e.after > 0 && limited < 10 { // 对方限速：按它要求的时间再发，不占重试次数
			limited++
			waits = slices.Insert(waits, i+1, e.after)
			holdSend(d.RecipientKey, e.after)
		}
		if i < len(waits)-1 && e.code != "EMAIL_NOT_CONFIGURED" && e.code != "WEBHOOK_NOT_CONFIGURED" {
			d.Status = "retrying"
			save()
			continue
		}
		d.Status = "failed"
		save()
		s.logFull(d, msg)
		s.log.Warn("通知发送失败", "source", "notification", "channel", d.Channel, "err", e.text)
		return
	}
}

func parseHM(s string) (int, bool) {
	t, err := time.Parse("15:04", s)
	if err != nil {
		return 0, false
	}
	return t.Hour()*60 + t.Minute(), true
}

func inWindow(now time.Time, days []int, start, end string) bool {
	a, ok1 := parseHM(start)
	b, ok2 := parseHM(end)
	if !ok1 || !ok2 {
		return false
	}
	t := now.In(cst)
	m := t.Hour()*60 + t.Minute()
	wd := int(t.Weekday())
	if a <= b {
		return (len(days) == 0 || slices.Contains(days, wd)) && m >= a && m < b
	}
	// 跨午夜：前半段属于当天，后半段属于前一天
	if m >= a {
		return len(days) == 0 || slices.Contains(days, wd)
	}
	if m < b {
		return len(days) == 0 || slices.Contains(days, (wd+6)%7)
	}
	return false
}

func (s *Server) inDND(now time.Time) bool {
	p := s.policy()
	return p.DoNotDisturb.Enabled && inWindow(now, p.DoNotDisturb.Days, p.DoNotDisturb.Start, p.DoNotDisturb.End)
}

func inQuiet(q map[string]any, now time.Time) bool {
	ws, _ := q["windows"].([]any)
	for _, w := range ws {
		m := mm(w)
		days := []int{}
		for _, d := range nums(m["days"]) {
			days = append(days, int(d))
		}
		if inWindow(now, days, fmt.Sprint(m["start"]), fmt.Sprint(m["end"])) {
			return true
		}
	}
	return false
}

func (s *Server) pruneNotify() {
	d := s.retention()
	now := time.Now()
	_, _ = s.store.DB.Exec(`DELETE FROM notify_deliveries WHERE created_at < ?`, now.AddDate(0, 0, -d.int("notificationLogs", "notification_delivery_days")).Unix())
	_, _ = s.store.DB.Exec(`DELETE FROM notify_events WHERE created_at < ?`, now.AddDate(0, 0, -d.int("notificationLogs", "notification_event_days")).Unix())
	_, _ = s.store.DB.Exec(`DELETE FROM audit_logs WHERE created_at < ?`, now.AddDate(0, 0, -d.int("audit", "audit_log_days")).UnixMilli())
	_, _ = s.store.DB.Exec(`DELETE FROM inbound_messages WHERE received_at < ?`, now.AddDate(0, 0, -d.int("notificationLogs", "notification_event_days")).UnixMilli())
}

func newUUID() string { return uuidOf(randHex(16)) }

func uuidOf(h string) string {
	return h[0:8] + "-" + h[8:12] + "-" + h[12:16] + "-" + h[16:20] + "-" + h[20:32]
}

var lastOrder atomic.Int64

// orderedID 通知的编号：样子和 newUUID 一样，但越晚产生的越大（前一半是微秒时间，撞上了就加一，后一半随机）。
// 记录里的时间只到秒，同一秒产生的几条要按编号排才是先后；在表里的位置靠不住，PostgreSQL 会把新的填到删掉的旧行那里。
func orderedID() string {
	for {
		last := lastOrder.Load()
		if n := max(time.Now().UnixMicro(), last+1); lastOrder.CompareAndSwap(last, n) {
			return uuidOf(fmt.Sprintf("%016x", n) + randHex(8))
		}
	}
}

var _ = sql.ErrNoRows

// pruneFailIP 记录太多时清掉一小时前的（调用方持有 n.mu）。
func (n *notifier) pruneFailIP(now int64) {
	if len(n.failIP) < 5000 {
		return
	}
	for k, ts := range n.failIP {
		if len(ts) == 0 || now-ts[len(ts)-1] > 3600 {
			delete(n.failIP, k)
			delete(n.failAt, k)
		}
	}
}

// accountLocked 同一 IP 被限速时通知（10 分钟内只发一次）。
func (s *Server) accountLocked(ip string) {
	n := s.nt()
	n.mu.Lock()
	k := "locked:" + ip
	now := time.Now().Unix()
	n.pruneFailIP(now)
	last := n.failIP[k]
	fire := len(last) == 0 || now-last[0] > 600
	if fire {
		n.failIP[k] = []int64{now}
	}
	n.mu.Unlock()
	if fire {
		s.audit(nil, "login_rate_limited", map[string]any{"ip": ip})
		msg := "来自 " + ip + " 的登录失败次数过多，已暂停该地址登录 10 分钟"
		if ip == "" {
			msg = "很多不同地址的登录失败次数过多，最近没登录过的地址暂停用密码登录 10 分钟"
		}
		s.securityEvent("accountLocked", "登录尝试次数过多", msg)
	}
}

// loginSucceeded 后台登录成功（内置规则里默认关闭）。
func (s *Server) loginSucceeded(ip string) {
	s.audit(nil, "login_success", map[string]any{"ip": ip, "username": "admin"})
	s.securityEvent("loginSuccess", "后台登录成功", "管理员从 "+ip+" 登录了后台")
}

// loginPathReady 有没有能收登录入口的渠道：Telegram 私聊或邮箱。
func (s *Server) loginPathReady() bool {
	okE, _ := s.channelReady("email")
	return okE || s.tgPrivateReady()
}

// sendLoginPath 把当前登录入口发到 Telegram 私聊和邮箱（不经过规则，全站 10 分钟一次），返回没发的原因，发了返回空。
// 管理员点的要等结果，没发成功可以马上再试；别人点的只管发，不等。
// 谁都能触发，所以不能用请求里带的域名拼地址，不然会把管理员引到假网站。
func (s *Server) sendLoginPath(admin bool, ip string) string {
	e := GetLoginEntry(s.store)
	if !e.Enabled || e.Path == "" { // 地址就是 /login，不用发
		return "请先启用动态登录入口"
	}
	if !s.loginPathReady() {
		return "没有可用的渠道，请先在「通知管理」配好 Telegram 私聊或邮件"
	}
	n := s.nt()
	n.mu.Lock()
	now := time.Now().Unix()
	if last := n.failIP["sendpath"]; len(last) > 0 && now-last[0] < 600 && !(admin && n.pathUnsent) {
		n.mu.Unlock()
		return "10 分钟内已经发过一次，请查看 Telegram 私聊或邮箱"
	}
	n.failIP["sendpath"], n.pathUnsent = []int64{now}, false
	n.mu.Unlock()
	push := func() bool {
		sent := s.pushLoginPath("", e.Path, ip) > 0
		n.mu.Lock()
		n.pathUnsent = !sent
		n.mu.Unlock()
		return sent
	}
	if !admin {
		go push()
		return ""
	}
	if !push() {
		return "没能发到 Telegram 或邮箱，请到「通知管理」点「发送测试」检查"
	}
	return ""
}

// pushLoginPath 把登录入口发到已配置的 Telegram 私聊和邮箱，并写明是哪个 IP 触发的，返回发成功了几个。
func (s *Server) pushLoginPath(base, path, ip string) int {
	site, siteURL := s.site2()
	if siteURL != "" {
		base = strings.TrimRight(siteURL, "/")
	}
	if c := s.splitConf(); c.Enabled && c.AdminDomain != "" { // 前后台分离时，站点网址是前台域名，打不开登录页
		base = "https://" + c.AdminDomain
	}
	body := "登录地址：" + base + path
	if base == "" {
		body = "登录入口：" + path + "\n（接在面板地址后面打开；在后台「系统设置 → 常规设置」填好站点网址，以后会直接给出完整地址）"
	}
	msg := outMsg{Icon: "🔑", Title: "后台登录入口", Body: body + "\n\n来源 IP：" + ip + "\n如果不是你本人操作，请忽略。", At: time.Now(), Site: site, SiteURL: siteURL}
	sent := 0
	if s.tgPrivateReady() {
		c := s.tgConf()
		for _, id := range privateChats(c.ChatIDs) {
			if s.sendTelegram(c, id, s.tgMessage(msg, "none", true).noKeys()) == nil {
				sent++
			}
		}
	}
	if okE, _ := s.channelReady("email"); okE {
		c := s.emailConf()
		if s.sendEmail(c, c.DefaultTo, "["+site+"] 后台登录入口", msg.text("none")) == nil {
			sent++
		}
	}
	return sent
}
