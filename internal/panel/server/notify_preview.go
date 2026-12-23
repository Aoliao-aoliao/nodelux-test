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

	"nodelux/internal/panel/nq"
	"nodelux/internal/panel/store"
)

// 规则列表上的运行情况，以及「预览规则」「测试发送」。

var chatIDForm = regexp.MustCompile(`^(-?\d{1,20}|@[A-Za-z][A-Za-z0-9_]{3,40})$`)

// splitItems 一格里填了几个（逗号、分号、空格隔开，中英文都行）时拆开。
func splitItems(list []string) []string {
	out := []string{}
	for _, x := range list {
		for _, p := range strings.FieldsFunc(x, func(r rune) bool { return strings.ContainsRune(",，;；、 \t\r\n", r) }) {
			if !slices.Contains(out, p) {
				out = append(out, p)
			}
		}
	}
	return out
}

// ruleCore 规则里决定「什么时候告警」的部分。
func ruleCore(r map[string]any) string {
	b, _ := json.Marshal([]any{r["scope_json"], r["signal_json"], r["condition_json"]})
	return string(b)
}

// firingCounts 每条规则当前有几个对象在告警，以及全部正在告警的键。
func (s *Server) firingCounts() (map[string]int, map[string]bool) {
	n := s.nt()
	n.mu.Lock()
	defer n.mu.Unlock()
	by, all := map[string]int{}, map[string]bool{}
	for k, st := range n.state {
		if st.Firing {
			id, _, _ := strings.Cut(k, "|")
			by[id]++
			all[k] = true
		}
	}
	return by, all
}

// monitorLink TCPing、路由规则依赖的监控目标现在还在不在、有没有分给范围里的服务器；其它规则返回 nil。
func (s *Server) monitorLink(r map[string]any, servers []*store.Server) map[string]any {
	kind := fmt.Sprint(r["type"])
	if s.nq == nil || kind != "monitor" && kind != "mtr-route-change" {
		return nil
	}
	out := func(status, summary string) map[string]any {
		return map[string]any{"kind": kind, "status": status, "summary": summary}
	}
	var covers func(v *store.Server) bool
	if kind == "monitor" {
		var ts []*nq.Target
		for _, id := range strs(mm(r["signal_json"])["targetIds"]) {
			if t := s.nq.Target(id); t != nil {
				ts = append(ts, t)
			}
		}
		if len(ts) == 0 {
			return out("no_targets", "选的监控目标已经删除，不会提醒")
		}
		covers = func(v *store.Server) bool {
			return slices.ContainsFunc(ts, func(t *nq.Target) bool { return s.nq.Applies(t, v.SID) })
		}
	} else {
		on := joinMap(r, map[string]any{"enabled": true})
		covers = func(v *store.Server) bool {
			return slices.ContainsFunc(s.mtrSchedules(v.SID), func(sc *mtrSchedule) bool {
				return sc.Enabled && routeRuleFor(on, v, sc.TargetHost, sc.ID)
			})
		}
	}
	nodes, miss := 0, []string{}
	for _, v := range servers {
		if v.Status == 0 || !inScope(mm(r["scope_json"]), v) {
			continue
		}
		if nodes++; !covers(v) {
			miss = append(miss, v.Name)
		}
	}
	what := map[string]string{"monitor": "没有分到这些监控目标", "mtr-route-change": "没有对应的路由检测计划"}[kind]
	switch {
	case nodes == 0:
		return out("no_nodes", "范围里没有服务器，不会提醒")
	case len(miss) == nodes:
		return out("unbound", "范围里的服务器都"+what+"，不会提醒")
	case len(miss) > 0:
		l := out("partial", fmt.Sprintf("%d 台服务器%s", len(miss), what))
		l["uncoveredNodeCount"], l["uncoveredSample"] = len(miss), miss[:min(len(miss), 5)]
		return l
	}
	return out("ok", "")
}

// testEvent 「测试发送」的内容；硬盘规则可以试超线和恢复两种。
func (s *Server) testEvent(rule map[string]any, sid, stage string) nEvent {
	name := fmt.Sprint(rule["name"])
	ev := nEvent{TargetKey: "test", Phase: "notice", Category: "other", Type: "test", Test: true,
		Title: "测试通知：" + name, Body: "这是规则「" + name + "」的测试消息"}
	if builtinKey(rule) == "security" { // 和真正的安全通知一样，不发群和频道
		ev.Category = "security"
	}
	if sid != "" {
		if v, err := s.store.Server(sid); err == nil {
			ev.Node = v.Name
			ev.Body = "这是规则「" + name + "」对服务器「" + v.Name + "」的测试消息"
		}
	}
	if rule["type"] == "stats" && mm(rule["signal_json"])["metric"] == "disk" {
		cond, line := mm(rule["condition_json"]), 90.0
		if ths := nums(cond["thresholds"]); len(ths) > 0 {
			line = ths[0]
		}
		node := cmp.Or(ev.Node, "示例服务器")
		ev.Mount = "/"
		if stage == "recovered" {
			ev.Title = "测试通知：" + node + "：硬盘（/）已恢复"
			ev.Body = "硬盘（/） 已降到 " + fmtNum(fnum(cond["recoveryBelow"], recoverLine("disk", line))) + "%，持续 12 分钟（这是测试消息）"
		} else {
			ev.Title = "测试通知：" + node + "：硬盘（/）达到告警线"
			ev.Body = "硬盘（/） " + fmtNum(math.Min(100, line+3)) + "%（告警线 " + fmtNum(line) + "%）（这是测试消息）"
		}
	}
	return ev
}

var skipText = map[string]string{"NOTIFICATION_UNAVAILABLE": "没有配好或没有启用", "EMAIL_NOT_CONFIGURED": "没有配好或没有启用",
	"WEBHOOK_NOT_CONFIGURED": "没有启用的地址", "GROUP_SKIPPED": "安全通知不发到群和频道"}

// testSkipped 测试通知一条都没发出去时的原因；有发出的返回空。
func (s *Server) testSkipped(eventID string) string {
	if eventID == "" {
		return "写入通知记录失败"
	}
	why := []string{}
	for _, d := range s.deliveriesWhere(`event_id=?`, eventID) {
		if d.Status != "skipped" {
			return ""
		}
		why = append(why, rcLabel(d.Channel)+" "+cmp.Or(skipText[d.ReasonCode], d.ReasonText, d.ReasonCode))
	}
	if len(why) == 0 {
		return "这条规则没有选通知渠道"
	}
	return strings.Join(why, "；")
}

type previewRow struct {
	Server  string `json:"服务器,omitempty"`
	Now     string `json:"现在,omitempty"`
	Line    string `json:"提醒条件,omitempty"`
	Outcome string `json:"结果"`

	will bool // 会发通知
}

const takenText = "由更具体的同类规则负责，这条不提醒"

// previewRule 按规则和当前数据算一遍，不发送。
func (s *Server) previewRule(rule map[string]any, sid string, now time.Time) map[string]any {
	servers, _ := s.store.Servers()
	rules, scope, ready := s.rulesCached(), mm(rule["scope_json"]), s.reachable(rule)
	rows := []previewRow{}
	for _, v := range servers {
		if v.Status == 0 && rule["type"] != "server-renewal" || sid != "" && v.SID != sid || !inScope(scope, v) { // 停用的照样提醒续费
			continue
		}
		row := previewRow{Server: v.Name}
		switch rule["type"] {
		case "traffic-threshold":
			s.previewTraffic(rules, rule, v, now, &row)
		case "server-renewal":
			s.previewRenewal(rules, rule, v, now, &row)
		case "mtr-route-change":
			s.previewRoute(rules, rule, v, &row)
		default:
			row.Outcome = "这类规则请看「当前超限」"
			if takenOver(rules, rule, v) {
				row.Outcome = takenText
			}
		}
		if row.will && !ready {
			row.Outcome += "，但没有可用的通知渠道，发不出去"
		}
		rows = append(rows, row)
	}
	note := "只是按现在的数据算一遍，没有发送通知"
	if !ruleEnabled(rule) {
		note += "；规则目前是停用的"
	}
	if !ready {
		note += "；这条规则没有可用的通知渠道，请先在「通知渠道」配好并启用"
	}
	if len(rows) == 0 {
		note = "规则范围里没有服务器"
	}
	return map[string]any{"说明": note, "明细": rows}
}

func (s *Server) previewTraffic(rules []map[string]any, rule map[string]any, v *store.Server, now time.Time, row *previewRow) {
	if takenOver(rules, rule, v) {
		row.Outcome = takenText
		return
	}
	if v.TrafficLimit <= 0 {
		row.Outcome = "没有设置流量上限，不会提醒"
		return
	}
	w := trafficWindow(v, now)
	used := int64(shownUsed(v, s.metrics.Usage(v.SID, w.Start), w.Start))
	ratio := float64(used) / float64(v.TrafficLimit) * 100
	ths := nums(mm(rule["condition_json"])["thresholds"])
	if mm(rule["signal_json"])["thresholdSource"] == "server" {
		ths = []float64{float64(v.TrafficAlertPercent())}
	}
	lines := []string{}
	for _, t := range ths {
		lines = append(lines, fmtNum(t)+"%")
	}
	row.Now = fmt.Sprintf("已用 %s / %s（%s%%）", humanBytes(used, unitBase(v)), humanBytes(v.TrafficLimit, unitBase(v)), fmtNum(math.Round(ratio*10)/10))
	row.Line = "达到 " + strings.Join(lines, "、") + "，用完再提醒一次"
	level := trafficLevel(ratio, ths)
	if level == 0 {
		row.Outcome = "还没到，不提醒"
		return
	}
	row.Outcome = "已达到 " + fmtNum(level) + "%"
	if level >= 100 {
		row.Outcome = "已经用完"
	}
	marks := map[string]trafficMark{}
	_, _ = s.store.GetSetting("notify.traffic_marks", &marks)
	if mk := marks[fmt.Sprint(rule["id"])+"|"+v.SID]; mk.Period == w.Start.Unix() && mk.Level >= level {
		row.Outcome += "，本周期已提醒过"
		return
	}
	row.Outcome, row.will = row.Outcome+"，会提醒", true
}

func (s *Server) previewRenewal(rules []map[string]any, rule map[string]any, v *store.Server, now time.Time, row *previewRow) {
	if !slices.Contains(renewalEvents(rule), "reminder") {
		row.Outcome = "这条规则没有勾选「到期前提醒」"
		return
	}
	if renewalTaken(rules, rule, v, "reminder") {
		row.Outcome = takenText
		return
	}
	exp := expireSec(v)
	if exp <= 0 {
		row.Outcome = "没有填到期时间，不会提醒"
		return
	}
	days := nums(mm(rule["condition_json"])["reminderDays"])
	if len(days) == 0 {
		days = []float64{1, 3, 7}
	}
	left, list := daysLeft(exp, now.Unix()), []string{}
	hit, next := -1.0, -1
	for _, d := range days {
		list = append(list, fmtNum(d))
		if int(d) == left {
			hit = d
		} else if int(d) < left {
			next = int(d) // days 从小到大，留下最近的一次
		}
	}
	row.Now = "到期时间 " + time.Unix(exp, 0).In(cst).Format("2006-01-02")
	row.Line = "提前 " + strings.Join(list, "、") + " 天"
	switch {
	case exp <= now.Unix():
		row.Outcome = "已经到期，不再发到期前提醒"
	case hit >= 0:
		marks := map[string]bool{}
		_, _ = s.store.GetSetting("notify.renewal_marks", &marks)
		if marks[renewalMark(rule, v.SID, exp, hit)] {
			row.Outcome = fmt.Sprintf("还剩 %d 天，今天已提醒过", left)
			return
		}
		row.Outcome, row.will = fmt.Sprintf("还剩 %d 天，今天提醒", left), true
	case next >= 0:
		row.Outcome = fmt.Sprintf("还剩 %d 天，下次在 %s 提醒", left, time.Unix(exp, 0).In(cst).AddDate(0, 0, -next).Format("2006-01-02"))
	default:
		row.Outcome = fmt.Sprintf("还剩 %d 天，这次到期前没有提醒了", left)
	}
}

func (s *Server) previewRoute(rules []map[string]any, rule map[string]any, v *store.Server, row *previewRow) {
	on := joinMap(rule, map[string]any{"enabled": true})
	marks := map[string]routeMark{}
	_, _ = s.store.GetSetting("notify.route_marks", &marks)
	row.Line = "到 " + fmt.Sprint(mm(rule["signal_json"])["targetHost"]) + " 的路由连续两次变成同一条新路由"
	found := false
	for _, sc := range s.mtrSchedules(v.SID) {
		if !routeRuleFor(on, v, sc.TargetHost, sc.ID) {
			continue
		}
		found = true
		if routeTaken(rules, rule, v, sc.TargetHost, sc.ID) {
			row.Outcome = cmp.Or(row.Outcome, takenText)
			continue
		}
		if !sc.Enabled {
			row.Outcome = "路由检测计划已停用，不会提醒"
			continue
		}
		if mk, has := marks[v.SID+"|sch:"+sc.ID]; has {
			row.Now, row.Outcome, row.will = mk.Path, "路由变了会提醒", true
			return
		}
		row.Outcome = "还没有检测结果，有结果后开始判断"
	}
	if !found {
		row.Outcome = "这台服务器没有对应的路由检测计划，不会提醒"
	}
}
