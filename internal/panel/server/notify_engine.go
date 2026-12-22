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
	"time"

	"nodelux/internal/panel/hub"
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
	CondSince   int64   // 条件开始满足的时间
	Hits        int     // 连续命中次数
	Firing      bool    // 是否处于告警中
	Level       float64 // 当前达到的阈值
	FiredAt     int64
	LastSent    int64
	Repeats     int
	RecoveredAt int64
	Value       float64
	EscIdx      int // 已发到第几级升级通知
}

type notifier struct {
	mu      sync.Mutex
	started time.Time
	state   map[string]*alertState // ruleID|targetKey
	failIP  map[string][]int64     // 登录失败去抖
	bw      map[string][]bwSample  // 近一小时的带宽采样
	rules   []map[string]any
	loaded  bool
}

func (s *Server) nt() *notifier {
	s.ntOnce.Do(func() {
		s.ntf = &notifier{started: time.Now(), state: map[string]*alertState{}, failIP: map[string][]int64{}}
	})
	return s.ntf
}

// RunNotifier 每 10 秒评估一次告警规则；每分钟处理状态汇总、续费提醒、免打扰补发。
func (s *Server) RunNotifier(ctx context.Context) {
	s.ensureBuiltinRules()
	t := time.NewTicker(10 * time.Second)
	defer t.Stop()
	n := 0
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		n++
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
			if n%8640 == 0 {
				s.pruneNotify()
			}
		}()
	}
}

func (s *Server) rulesCached() []map[string]any {
	n := s.nt()
	n.mu.Lock()
	defer n.mu.Unlock()
	if !n.loaded {
		n.rules = s.loadRules()
		n.loaded = true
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
	m := map[string]map[string]any{}
	_, _ = s.store.GetSetting(keyNodeMute, &m)
	c := m[sid]
	if c == nil {
		return false
	}
	if b, _ := c["muteForever"].(bool); b {
		return true
	}
	return int64(fnum(c["mute_until"], 0)) > now.Unix()
}

func (s *Server) evaluate(now time.Time) {
	servers, err := s.store.Servers()
	if err != nil {
		return
	}
	live := s.hub.Snapshot()
	s.nt().sampleBandwidth(live, now)
	rules := s.rulesCached()
	for _, r := range rules {
		if !ruleEnabled(r) {
			continue
		}
		switch bk := builtinKey(r); {
		case bk == "node-status":
			s.evalOffline(r, servers, live, now)
		case bk == "service-status" || r["type"] == "service-status":
			s.evalService(rules, r, now)
		case r["type"] == "stats":
			s.evalStats(rules, r, servers, live, now)
		case r["type"] == "monitor":
			s.evalMonitor(r, servers, now)
		}
	}
}

// step 推进一个目标的告警状态，返回要发出的事件阶段（"" 表示不发）。
func (s *Server) step(r map[string]any, key string, met bool, level float64, value float64, recovered bool, now time.Time) (string, *alertState) {
	n := s.nt()
	n.mu.Lock()
	defer n.mu.Unlock()
	id := fmt.Sprint(r["id"]) + "|" + key
	st := n.state[id]
	if st == nil {
		st = &alertState{}
		n.state[id] = st
	}
	st.Value = value
	sup := mm(r["suppression_json"])
	ts := now.Unix()
	if !st.Firing {
		if !met {
			st.CondSince, st.Hits = 0, 0
			return "", st
		}
		if st.CondSince == 0 {
			st.CondSince = ts
		}
		st.Hits++
		if st.Hits < int(math.Max(1, fnum(sup["consecutiveHits"], 1))) || ts-st.CondSince < int64(fnum(sup["sustainSec"], 0)) {
			return "", st
		}
		if cd := int64(fnum(sup["cooldownSec"], 0)); st.RecoveredAt > 0 && ts-st.RecoveredAt < cd {
			return "", st
		}
		st.Firing, st.FiredAt, st.LastSent, st.Repeats, st.EscIdx, st.Level = true, ts, ts, 0, 0, level
		return "triggered", st
	}
	if recovered {
		st.Firing, st.CondSince, st.Hits, st.RecoveredAt = false, 0, 0, ts
		return "recovered", st
	}
	if met && level > st.Level {
		st.Level, st.LastSent = level, ts
		return "escalated", st
	}
	if rp := mm(sup["repeat"]); rp["enabled"] == true {
		iv := int64(fnum(rp["intervalSec"], 0))
		if iv >= 60 && ts-st.LastSent >= iv && st.Repeats < int(fnum(rp["maxCount"], 3)) {
			st.LastSent = ts
			st.Repeats++
			return "repeated", st
		}
	}
	return "", st
}

func (s *Server) evalOffline(r map[string]any, servers []*store.Server, live map[string]hub.Live, now time.Time) {
	if now.Sub(s.nt().started) < 90*time.Second { // 刚启动时探针还没连回来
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
		since := s.nt().started.Unix()
		if has && l.UpdatedAt > 0 {
			since = max(since, l.UpdatedAt/1000)
		}
		off := now.Unix() - since
		phase, st := s.step(r, "sid:"+v.SID, !online && off >= delay, 1, float64(off), online, now)
		switch phase {
		case "triggered":
			s.emit(r, nEvent{TargetKey: "sid:" + v.SID, SID: v.SID, Phase: phase, Severity: "critical", Category: "availability",
				Title: v.Name + " 离线", Body: fmt.Sprintf("服务器「%s」已离线 %s", v.Name, fmtDur(off)), Node: v.Name, Type: "serverOffline", Status: "离线", Vars: map[string]string{"duration": fmtDur(off)}})
		case "recovered":
			s.emit(r, nEvent{TargetKey: "sid:" + v.SID, SID: v.SID, Phase: phase, Category: "availability",
				Title: v.Name + " 恢复在线", Body: fmt.Sprintf("服务器「%s」已恢复在线，离线时长 %s", v.Name, fmtDur(now.Unix()-st.FiredAt+delay)), Node: v.Name, Type: "serverOnline", Status: "在线",
				Vars: map[string]string{"duration": fmtDur(now.Unix() - st.FiredAt + delay)}})
		case "repeated":
			s.emit(r, nEvent{TargetKey: "sid:" + v.SID, SID: v.SID, Phase: phase, Severity: "critical", Category: "availability",
				Title: v.Name + " 仍然离线", Body: fmt.Sprintf("服务器「%s」已离线 %s", v.Name, fmtDur(off)), Node: v.Name, Type: "serverOffline", Status: "离线"})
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
			continue
		}
		if metric != "disk" {
			s.evalStat(r, v, &l, "sid:"+v.SID, diskUse{}, now)
			continue
		}
		for _, d := range scopedDisks(&l, cond, v.SID) { // 每块盘单独计时、单独恢复
			s.evalStat(r, v, &l, "sid:"+v.SID+":disk:"+d.Mount, d, now)
		}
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
		mount := disk.Mount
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
			recBelow := fnum(cond["recoveryBelow"], ths[0])
			if metric == "bandwidth" {
				recBelow = fnum(cond["recoveryMbps"], ths[0])
			}
			rec = val < recBelow
			name := metricLabel[metric]
			if mount != "" {
				name += "（" + mount + "）"
			}
			detail = fmt.Sprintf("%s %s%s（告警线 %s%s）", name, fmtNum(val), metricUnit[metric], fmtNum(level), metricUnit[metric])
		}
		phase, st := s.step(r, key, met, level, val, rec, now)
		var force []string
		if phase == "" || phase == "repeated" {
			if chans, due := s.escalateDue(r, key, now); due {
				phase, force = "escalated", chans
			}
		}
		if phase == "" {
			return
		}
		if phase == "recovered" && metric == "bandwidth" && cond["notifyRecovery"] == false {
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
		} else if force != nil {
			body = fmt.Sprintf("%s %s%s，已持续 %s", lbl, fmtNum(val), metricUnit[metric], lasted)
		}
		s.emit(r, nEvent{TargetKey: key, SID: v.SID, Phase: phase, Severity: sev, Category: "alert", Title: title, Body: body,
			Node: v.Name, Mount: mount, Type: "statsAlert", Status: lbl, ForceChannels: force,
			Vars: map[string]string{"metric": lbl, "value": fmtNum(val) + metricUnit[metric], "threshold": fmtNum(st.Level) + metricUnit[metric], "duration": lasted},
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
func takenOver(rules []map[string]any, r map[string]any, v *store.Server) bool {
	p := rulePriority(r)
	for _, o := range rules {
		if o["type"] == r["type"] && (r["type"] != "stats" || sameMetric(o, r)) && ruleEnabled(o) && rulePriority(o) > p && inScope(mm(o["scope_json"]), v) {
			return true
		}
	}
	return false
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
	marks := map[string]trafficMark{}
	_, _ = s.store.GetSetting("notify.traffic_marks", &marks)
	changed := false
	for _, r := range rules {
		if !ruleEnabled(r) || r["type"] != "traffic-threshold" {
			continue
		}
		cond, scope := mm(r["condition_json"]), mm(r["scope_json"])
		for _, v := range servers {
			ps, ok := starts[v.SID]
			if !ok || !inScope(scope, v) || takenOver(rules, r, v) {
				continue
			}
			ths := nums(cond["thresholds"])
			if mm(r["signal_json"])["thresholdSource"] == "server" {
				ths = []float64{float64(v.TrafficAlertPercent())}
			}
			if len(ths) == 0 {
				continue
			}
			used := int64(applyCalibration(v, dirUsed(v, period[v.SID]), ps))
			ratio := float64(used) / float64(v.TrafficLimit) * 100
			k := fmt.Sprint(r["id"]) + "|" + v.SID
			mk := marks[k]
			old := mk
			if mk.Period != ps.Unix() {
				if mk.Period != 0 && mk.Level > 0 && cond["notifyPeriodReset"] != false {
					s.emit(r, nEvent{TargetKey: "sid:" + v.SID, SID: v.SID, Phase: "recovered", Category: "alert", Node: v.Name,
						Title: v.Name + "：流量周期已重置", Body: "新的流量周期已开始，用量重新计算", Type: "trafficAlert", Status: "流量告警", Slot: "period_reset"})
				}
				mk = trafficMark{Period: ps.Unix()}
			}
			end := trafficWindow(v, now).End
			if end.IsZero() { // 累计不清零
				end = now.AddDate(1, 0, 0)
			}
			days, soon := forecastLeft(used, v.TrafficLimit, int64(dirUsed(v, recent[v.SID])), now, end)
			soon = soon && !mk.Forecast && cond["forecast"] != false
			ev := nEvent{TargetKey: "sid:" + v.SID, SID: v.SID, Phase: "triggered", Severity: "warning", Category: "alert", Node: v.Name, Type: "trafficAlert", Status: "流量告警",
				Body: fmt.Sprintf("本周期已用 %s / %s（%s%%）", humanBytes(used), humanBytes(v.TrafficLimit), fmtNum(math.Round(ratio*10)/10))}
			ev.Vars = map[string]string{"used": humanBytes(used), "limit": humanBytes(v.TrafficLimit), "ratio": fmtNum(math.Round(ratio*10)/10) + "%"}
			if level := trafficLevel(ratio, ths); level > mk.Level {
				ev.Vars["threshold"] = fmtNum(level) + "%"
				if mk.Level > 0 {
					ev.Phase = "escalated"
				}
				if level >= 100 || (len(ths) > 1 && level >= ths[len(ths)-1]) {
					ev.Severity = "critical"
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

func humanBytes(b int64) string {
	f := float64(b)
	for _, u := range []string{"B", "KB", "MB", "GB", "TB"} {
		if f < 1024 || u == "TB" {
			return fmtNum(math.Round(f*100)/100) + " " + u
		}
		f /= 1024
	}
	return ""
}

func (s *Server) evalService(rules []map[string]any, r map[string]any, now time.Time) {
	if s.nq == nil {
		return
	}
	cond := mm(r["condition_json"])
	mins := fnum(mm(cond["params"])["failureMinutes"], fnum(cond["failureMinutes"], 5))
	scope := mm(r["scope_json"])
	only := strs(scope["targetIds"])
	excl := strs(scope["excludeTargetIds"])
	owned := []string{} // 单独设了规则的服务，内置规则不再重复通知
	if r["type"] == "builtin" {
		for _, o := range rules {
			if o["type"] == "service-status" && ruleEnabled(o) {
				owned = append(owned, strs(mm(o["scope_json"])["targetIds"])...)
			}
		}
	}
	for _, t := range s.nq.Targets() {
		if t.TestType != "http" || slices.Contains(owned, t.ID) || slices.Contains(excl, t.ID) || (r["type"] != "builtin" && !slices.Contains(only, t.ID)) {
			continue
		}
		lat := s.nq.LatestFor(t.ID)
		if len(lat) == 0 {
			continue
		}
		okAny, fresh := false, false
		for _, l := range lat {
			if now.UnixMilli()-l.At > 10*60*1000 {
				continue
			}
			fresh = true
			if l.Recv > 0 && l.StatusCode < 400 && l.FailureKind == "" {
				okAny = true
			}
		}
		if !fresh {
			continue
		}
		key := "target:" + t.ID
		r2 := map[string]any{"id": r["id"], "suppression_json": map[string]any{"sustainSec": mins * 60}}
		met := !okAny
		phase, st2 := s.step(r2, key, met, 1, 0, okAny, now)
		switch phase {
		case "triggered":
			s.emit(r, nEvent{TargetKey: key, Phase: phase, Severity: "critical", Category: "alert", Node: t.Name,
				Title: "服务异常：" + t.Name, Body: fmt.Sprintf("HTTP 服务「%s」已连续 %s 检测失败", t.Name, fmtDur(int64(mins*60))), Type: "serviceDown", Status: "服务告警",
				Vars: map[string]string{"target": t.Name, "duration": fmtDur(int64(mins * 60))}})
		case "recovered":
			s.emit(r, nEvent{TargetKey: key, Phase: phase, Category: "alert", Node: t.Name,
				Title: "服务恢复：" + t.Name, Body: fmt.Sprintf("HTTP 服务「%s」已恢复，异常持续 %s", t.Name, fmtDur(now.Unix()-st2.FiredAt+int64(mins*60))), Type: "serviceUp", Status: "服务告警",
				Vars: map[string]string{"target": t.Name, "duration": fmtDur(now.Unix() - st2.FiredAt + int64(mins*60))}})
		}
	}
}

func (s *Server) evalMonitor(r map[string]any, servers []*store.Server, now time.Time) {
	if s.nq == nil {
		return
	}
	sig, cond, scope := mm(r["signal_json"]), mm(r["condition_json"]), mm(r["scope_json"])
	ths := nums(cond["thresholds"])
	lossT := fnum(cond["failureRateThresholdPct"], math.NaN())
	r2 := map[string]any{"id": r["id"], "suppression_json": joinMap(mm(r["suppression_json"]), map[string]any{"sustainSec": fnum(sig["durationSec"], 0)})}
	for _, tid := range strs(sig["targetIds"]) {
		t := s.nq.Target(tid)
		if t == nil {
			continue
		}
		lat := s.nq.LatestFor(tid)
		for _, v := range servers {
			l := lat[v.SID]
			if l == nil || v.Status == 0 || !inScope(scope, v) || now.UnixMilli()-l.At > 10*60*1000 {
				continue
			}
			loss := l.Loss()
			avg := -1.0
			if l.Avg != nil {
				avg = *l.Avg
			}
			met := (len(ths) > 0 && avg >= ths[0]) || (!math.IsNaN(lossT) && loss >= lossT)
			key := "monitor:" + tid + ":" + v.SID
			phase, _ := s.step(r2, key, met, 1, avg, !met, now)
			if phase == "" {
				continue
			}
			desc := fmt.Sprintf("延迟 %sms，丢包 %s%%", fmtNum(math.Round(avg)), fmtNum(math.Round(loss)))
			title := map[string]string{"triggered": v.Name + " → " + t.Name + "：探测异常", "recovered": v.Name + " → " + t.Name + "：探测恢复",
				"repeated": v.Name + " → " + t.Name + "：探测仍异常", "escalated": v.Name + " → " + t.Name + "：探测异常"}[phase]
			s.emit(r, nEvent{TargetKey: key, SID: v.SID, Phase: phase, Severity: "warning", Category: "alert", Node: v.Name, Title: title, Body: desc, Type: "monitorAlert", Status: "探测告警",
				Vars: map[string]string{"target": t.Name, "latency": fmtNum(math.Round(avg)) + "ms", "loss": fmtNum(math.Round(loss)) + "%"},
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
	rules := s.rulesCached()
	if servers, err := s.store.Servers(); err == nil {
		s.autoRenew(servers, now)
		s.checkStorage(now)
		if slices.ContainsFunc(rules, func(r map[string]any) bool { return ruleEnabled(r) && r["type"] == "traffic-threshold" }) {
			s.evalTraffic(rules, servers, now)
		}
	}
	for _, r := range rules {
		if !ruleEnabled(r) {
			continue
		}
		switch {
		case builtinKey(r) == "status-summary":
			s.runSummary(r, now)
		case r["type"] == "server-renewal" || builtinKey(r) == "renewal":
			s.runRenewal(r, now)
		}
	}
	if !s.inDND(now) {
		s.flushHeld()
	}
}

func (s *Server) runSummary(r map[string]any, now time.Time) {
	cond := mm(r["condition_json"])
	if mm(cond["events"])["statusSummary"] == false {
		return
	}
	hm := now.In(cst).Format("15:04")
	day := now.In(cst).Format("2006-01-02")
	if !slices.Contains(strs(mm(cond["params"])["times"]), hm) {
		return
	}
	marks := map[string]string{}
	_, _ = s.store.GetSetting("notify.summary_marks", &marks)
	if marks[hm] == day {
		return
	}
	marks[hm] = day
	_ = s.store.SetSetting("notify.summary_marks", marks)
	servers, _ := s.store.Servers()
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

func (s *Server) runRenewal(r map[string]any, now time.Time) {
	cond, scope := mm(r["condition_json"]), mm(r["scope_json"])
	if !slices.Contains(renewalEvents(r), "reminder") {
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
	changed := false
	for _, v := range servers {
		if v.Status == 0 || v.ExpireTime <= 0 || !inScope(scope, v) || takenOver(rules, r, v) {
			continue
		}
		exp := v.ExpireTime
		if exp > 1e12 {
			exp /= 1000
		}
		left := float64(exp-now.Unix()) / 86400
		if left <= 0 {
			continue
		}
		for _, d := range days {
			if left > d || left <= d-1 {
				continue
			}
			k := fmt.Sprintf("%v|%s|%d|%v", r["id"], v.SID, exp, d)
			if marks[k] {
				continue
			}
			marks[k], changed = true, true
			s.emit(r, nEvent{TargetKey: "sid:" + v.SID, SID: v.SID, Phase: "notice", Category: "billing", Node: v.Name,
				Title: fmt.Sprintf("%s 将在 %d 天内到期", v.Name, int(math.Ceil(left))), Type: "renewalReminder", Status: "续费提醒", Slot: "reminder",
				Vars: map[string]string{"days": strconv.Itoa(int(math.Ceil(left))), "expire": time.Unix(exp, 0).In(cst).Format("2006-01-02")},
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
	fire := len(list) == th
	n.mu.Unlock()
	if fire {
		s.securityEvent("loginFailure", "后台登录失败", fmt.Sprintf("来自 %s 的登录在 %s 内失败 %d 次", ip, fmtDur(win), th))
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
	ID, RuleID, TargetKey, SID          string
	Phase, Severity, Category           string
	Title, Body, Node, Mount            string
	Type, Status                        string
	Payload                             map[string]any
	At                                  int64
	Test                                bool
	ForceChannels                       []string
	ForceChatIDs                        []string
	Slot                                string            // 自定义内容用的阶段，空 = 同 Phase
	Vars                                map[string]string // 自定义内容可用的变量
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
	e.ID = newUUID()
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
	custom := customMessage(r, &e)
	pl, _ := json.Marshal(e.Payload)
	_, err := s.store.DB.Exec(`INSERT INTO notify_events(id,rule_id,target_key,phase,severity,category,title,body,node,mount,payload,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
		e.ID, e.RuleID, e.TargetKey, e.Phase, e.Severity, e.Category, e.Title, e.Body, e.Node, e.Mount, string(pl), e.At)
	if err != nil {
		s.log.Error("notify event", "err", err)
		return ""
	}
	site, siteURL := s.site2()
	msg := outMsg{Title: e.Title, Body: e.Body, Type: e.Type, Server: e.Node, Status: e.Status, Mount: e.Mount, At: now, Site: site, SiteURL: siteURL}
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
	msg.Title = strings.TrimSpace(icon + " " + msg.Title)

	chans := e.ForceChannels
	if chans == nil {
		act := mm(r["actions_json"])
		if act["channelMode"] == "only" {
			chans = strs(act["channels"])
		} else {
			chans = s.policy().DefaultChannels
			if act["channelMode"] == "add" { // 加发到
				chans = append(slices.Clone(chans), strs(act["channels"])...)
				slices.Sort(chans)
				chans = slices.Compact(chans)
			}
		}
	}
	held := !e.Test && s.inDND(now)
	quiet := !e.Test && r != nil && inQuiet(mm(mm(r["suppression_json"])["quietHours"]), now)
	mutedNode := !e.Test && e.SID != "" && e.Category != "billing" && s.muted(e.SID, now)
	for _, ch := range chans {
		if !slices.Contains(notifyChannels, ch) {
			continue
		}
		list := s.recipients(ch, e.ForceChatIDs)
		if ch == "telegram" && e.Category == "security" && !e.Test { // 安全通知只发私聊，不发群和频道（它们的 ID 以 - 或 @ 开头）
			list = slices.DeleteFunc(list, func(rc recipient) bool {
				id := strings.TrimPrefix(rc.key, "chat:")
				return strings.HasPrefix(id, "-") || strings.HasPrefix(id, "@")
			})
		}
		for _, rc := range list {
			d := delivery{ID: newUUID(), EventID: e.ID, Channel: ch, RecipientKey: rc.key, RecipientDisplay: rc.display, CreatedAt: e.At}
			switch {
			case rc.unavailable != "":
				d.Status, d.ReasonCode = "skipped", rc.unavailable
			case mutedNode:
				d.Status, d.ReasonCode, d.ReasonText = "skipped", "MUTED", "节点通知已静默"
			case quiet:
				d.Status, d.ReasonCode = "skipped", "QUIET_HOURS"
			case held:
				d.Status, d.ReasonCode, d.ReasonText = "held", "DND", "免打扰时段，结束后补发"
			default:
				d.Status = "queued"
			}
			s.saveDelivery(&d)
			if d.Status == "queued" {
				go s.deliver(d, msg)
			}
		}
	}
	return e.ID
}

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

func (s *Server) saveDelivery(d *delivery) {
	now := time.Now().Unix()
	_, err := s.store.DB.Exec(`INSERT INTO notify_deliveries(id,event_id,channel,recipient_key,recipient_display,status,reason_code,reason_text,latency_ms,attempt_count,created_at,updated_at)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status, reason_code=excluded.reason_code, reason_text=excluded.reason_text,
		latency_ms=excluded.latency_ms, attempt_count=excluded.attempt_count, updated_at=excluded.updated_at`,
		d.ID, d.EventID, d.Channel, d.RecipientKey, d.RecipientDisplay, d.Status, d.ReasonCode, d.ReasonText, d.LatencyMs, d.Attempts, d.CreatedAt, now)
	if err != nil {
		s.log.Error("notify delivery", "err", err)
	}
}

// sendOne 发一次，返回错误。
func (s *Server) sendOne(d delivery, msg outMsg) error {
	text := msg.text(s.policy().SourceDisplay)
	switch d.Channel {
	case "telegram":
		return s.sendTelegram(s.tgConf(), strings.TrimPrefix(d.RecipientKey, "chat:"), text)
	case "email":
		c := s.emailConf()
		waitSendSlot("email", c.RatePerMin)
		return s.sendEmail(c, c.DefaultTo, "["+msg.Site+"] "+strings.TrimSpace(msg.Title), text)
	case "webhook":
		id := strings.TrimPrefix(d.RecipientKey, "webhook:")
		for _, w := range s.webhooks() {
			if w.ID == id {
				waitSendSlot(d.RecipientKey, w.RateLimit)
				_, err := s.sendWebhook(w, webhookVars(msg))
				return err
			}
		}
		return &sendErr{"WEBHOOK_NOT_CONFIGURED", "Webhook 已删除"}
	}
	return &sendErr{"NOTIFICATION_UNAVAILABLE", "渠道不可用"}
}

// deliver 发送一条投递，失败自动重试 2 次（5 秒、30 秒后）。
func (s *Server) deliver(d delivery, msg outMsg) {
	defer guard(s.log, "发送通知")
	waits := []time.Duration{0, 5 * time.Second, 30 * time.Second}
	for _, w := range s.webhooks() { // Webhook 按各自设置的重试次数
		if "webhook:"+w.ID == d.RecipientKey {
			waits = waits[:1]
			for i := 0; i < min(max(w.RetryCount, 0), 10); i++ {
				waits = append(waits, min(5*time.Second<<i, time.Minute))
			}
		}
	}
	for i, w := range waits {
		time.Sleep(w)
		start := time.Now()
		err := s.sendOne(d, msg)
		lat := time.Since(start).Milliseconds()
		d.Attempts, d.LatencyMs = i+1, &lat
		if err == nil {
			d.Status, d.ReasonCode, d.ReasonText = "success", "SENT", "已投递"
			s.saveDelivery(&d)
			s.logFull(d, msg)
			return
		}
		e := classify(err)
		d.ReasonCode, d.ReasonText = e.code, e.text
		if i < len(waits)-1 && e.code != "EMAIL_NOT_CONFIGURED" && e.code != "WEBHOOK_NOT_CONFIGURED" {
			d.Status = "retrying"
			s.saveDelivery(&d)
			continue
		}
		d.Status = "failed"
		s.saveDelivery(&d)
		s.logFull(d, msg)
		s.log.Warn("通知发送失败", "source", "notification", "channel", d.Channel, "err", e.text)
		return
	}
}

// flushHeld 免打扰结束后补发暂存的通知。
func (s *Server) flushHeld() {
	site, siteURL := s.site2() // 必须在打开查询前读：数据库只有一个连接，查询未关闭时再读会卡死
	rows, err := s.store.DB.Query(`SELECT d.id,d.event_id,d.channel,d.recipient_key,d.recipient_display,d.created_at,e.title,e.body,e.node,e.phase,e.category
		FROM notify_deliveries d JOIN notify_events e ON e.id=d.event_id WHERE d.status='held' LIMIT 200`)
	if err != nil {
		return
	}
	type item struct {
		d   delivery
		msg outMsg
	}
	var list []item
	for rows.Next() {
		var it item
		var phase, cat string
		if rows.Scan(&it.d.ID, &it.d.EventID, &it.d.Channel, &it.d.RecipientKey, &it.d.RecipientDisplay, &it.d.CreatedAt, &it.msg.Title, &it.msg.Body, &it.msg.Server, &phase, &cat) == nil {
			it.msg.At, it.msg.Site, it.msg.SiteURL = time.Unix(it.d.CreatedAt, 0), site, siteURL
			it.msg.Title = "[免打扰补发] " + it.msg.Title
			list = append(list, it)
		}
	}
	rows.Close()
	for _, it := range list {
		it.d.Status = "queued"
		s.saveDelivery(&it.d)
		go s.deliver(it.d, it.msg)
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
	_, _ = s.store.DB.Exec(`DELETE FROM audit_logs WHERE created_at < ?`, now.AddDate(0, 0, -d.int("audit", "audit_log_days")).Unix())
}

func newUUID() string {
	h := randHex(16)
	return h[0:8] + "-" + h[8:12] + "-" + h[12:16] + "-" + h[16:20] + "-" + h[20:32]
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
		s.securityEvent("accountLocked", "登录尝试次数过多", "来自 "+ip+" 的登录失败次数过多，已暂停该地址登录 10 分钟")
	}
}

// loginSucceeded 后台登录成功（内置规则里默认关闭）。
func (s *Server) loginSucceeded(ip string) {
	s.audit(nil, "login_success", map[string]any{"ip": ip, "username": "admin"})
	s.securityEvent("loginSuccess", "后台登录成功", "管理员从 "+ip+" 登录了后台")
}

// sendLoginPath 把当前登录入口发到 Telegram 和邮件（不经过规则，全站 10 分钟一次）。
func (s *Server) sendLoginPath(base string) {
	n := s.nt()
	n.mu.Lock()
	last := n.failIP["sendpath"]
	now := time.Now().Unix()
	if len(last) > 0 && now-last[0] < 600 {
		n.mu.Unlock()
		return
	}
	n.failIP["sendpath"] = []int64{now}
	n.mu.Unlock()
	p := "/login"
	if e := GetLoginEntry(s.store); e.Enabled && e.Path != "" {
		p = e.Path
	}
	go func() { _ = s.pushLoginPath(base, p) }()
}

// pushLoginPath 把登录入口发到已配置的 Telegram 私聊和邮箱，返回发成功了几个。
func (s *Server) pushLoginPath(base, path string) int {
	site, siteURL := s.site2()
	if siteURL != "" {
		base = strings.TrimRight(siteURL, "/")
	}
	msg := outMsg{Title: "🔑 后台登录入口", Body: "登录地址：" + base + path + "\n\n如果不是你本人操作，请忽略。", At: time.Now(), Site: site, SiteURL: siteURL}
	sent := 0
	if s.tgPrivateReady() {
		c := s.tgConf()
		for _, id := range privateChats(c.ChatIDs) {
			if s.sendTelegram(c, id, msg.text("none")) == nil {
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
