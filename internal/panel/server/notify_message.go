package server

import (
	"cmp"
	"fmt"
	"slices"
	"strings"
	"sync"
	"time"
)

// 自定义通知内容：规则的 actions.message[阶段] = {icon, title, body}，没填的部分用系统默认。
// 模板变量写中文名或英文名都行，例如 {{服务器}}、{{server}}。

var msgVars = map[string]string{
	"server": "服务器", "type": "通知类型", "stage": "阶段", "metric": "指标", "value": "当前值", "threshold": "告警线", "duration": "持续时间",
	"mount": "硬盘", "detail": "详情", "target": "监控目标", "latency": "延迟", "loss": "丢包率", "used": "已用流量", "limit": "流量上限",
	"ratio": "已用比例", "days": "天数", "expire": "到期时间", "path": "路由", "oldpath": "原路由",
}

var stageNames = map[string]string{"triggered": "触发", "escalated": "升级", "repeated": "仍在告警", "recovered": "恢复", "notice": "提醒"}

var defaultIcons = map[string]string{"triggered": "🚨", "escalated": "🔥", "repeated": "🔔", "recovered": "✅"}

type msgSlot struct {
	Slot  string   `json:"slot"`
	Label string   `json:"label"`
	Icon  string   `json:"icon"`
	Type  string   `json:"type"`
	Title string   `json:"title"`
	Body  string   `json:"body"`
	Vars  []string `json:"vars"`
}

// messageCatalog 后台「自定义内容」编辑器用的目录，默认文案和实际发出的一致。
func messageCatalog() map[string]any {
	base := []string{"server", "type", "stage"}
	with := func(x ...string) []string { return append(append([]string{}, base...), x...) }
	stats := func(extra ...string) []msgSlot {
		up := with(append([]string{"metric", "value", "threshold"}, extra...)...)
		return []msgSlot{
			{"triggered", "触发", "🚨", "性能告警", "{{server}}：{{metric}}达到告警线", "{{metric}} {{value}}（告警线 {{threshold}}）", up},
			{"recovered", "恢复", "✅", "性能告警", "{{server}}：{{metric}}已恢复", "{{metric}} 已降到 {{value}}，持续 {{duration}}", with(append([]string{"metric", "value", "duration"}, extra...)...)},
		}
	}
	bw := stats()
	bw = append(bw,
		msgSlot{"repeated", "重复提醒", "🔔", "性能告警", "{{server}}：{{metric}}仍在告警", bw[0].Body, bw[0].Vars},
		msgSlot{"escalated", "升级通知", "🔥", "性能告警", "{{server}}：{{metric}}告警升级", "{{metric}} {{value}}，已持续 {{duration}}", with("metric", "value", "threshold", "duration")})
	tr := with("used", "limit", "ratio")
	kinds := map[string]any{
		"stats-cpu": stats(), "stats-mem": stats(), "stats-connections-total": stats(), "stats-disk": stats("mount"), "stats-bandwidth": bw,
		"stats-combo": []msgSlot{
			{"triggered", "触发", "🚨", "组合告警", "{{server}}：组合条件达到告警线", "{{detail}}", with("detail")},
			{"recovered", "恢复", "✅", "组合告警", "{{server}}：组合条件已恢复", "{{detail}}", with("detail", "duration")}},
		"monitor-tcping": []msgSlot{
			{"triggered", "触发", "🚨", "探测告警", "{{server}} → {{target}}：探测异常", "延迟 {{latency}}，丢包 {{loss}}", with("target", "latency", "loss")},
			{"recovered", "恢复", "✅", "探测告警", "{{server}} → {{target}}：探测恢复", "延迟 {{latency}}，丢包 {{loss}}", with("target", "latency", "loss")}},
		"service-status": []msgSlot{
			{"triggered", "异常", "🚨", "服务告警", "服务异常：{{target}}", "HTTP 服务「{{target}}」已连续 {{duration}} 检测失败", with("target", "duration")[1:]},
			{"recovered", "恢复", "✅", "服务告警", "服务恢复：{{target}}", "HTTP 服务「{{target}}」已恢复，异常持续 {{duration}}", with("target", "duration")[1:]}},
		"mtr-route-change": []msgSlot{
			{"triggered", "路由变化", "🚨", "路由变化", "{{server}} → {{target}}：路由变化", "原路由：{{oldpath}}\n新路由：{{path}}", with("target", "path", "oldpath")}},
		"traffic-threshold": []msgSlot{
			{"triggered", "达到比例", "🚨", "流量告警", "{{server}}：流量用量达到 {{threshold}}", "本周期已用 {{used}} / {{limit}}（{{ratio}}）", append(tr, "threshold")},
			{"forecast", "预计用完", "🚨", "流量告警", "{{server}}：流量预计 3 天内用完", "本周期已用 {{used}} / {{limit}}（{{ratio}}）\n按最近 3 天的用量，预计约 {{days}} 天后用完", append(append([]string{}, tr...), "days")},
			{"period_reset", "新周期", "✅", "流量告警", "{{server}}：流量周期已重置", "新的流量周期已开始，用量重新计算", base}},
		"server-renewal": []msgSlot{
			{"reminder", "到期前提醒", "", "续费提醒", "{{server}} 将在 {{days}} 天内到期", "到期时间：{{expire}}", with("days", "expire")},
			{"success", "已顺延", "", "续费提醒", "{{server}}：已自动顺延一期", "新的到期时间：{{expire}}", with("expire")},
			{"failed", "续期失败", "", "续费提醒", "{{server}}：自动续期失败", "{{detail}}", with("expire", "detail")},
			{"grace", "宽限期", "", "续费提醒", "{{server}}：已到期且离线，宽限期中", "恢复在线会自动顺延一期；宽限期到 {{expire}} 结束", with("expire")}},
		"builtin:node-status": []msgSlot{
			{"triggered", "离线", "🔴", "离线", "{{server}} 离线", "服务器「{{server}}」已离线 {{duration}}", with("duration")},
			{"recovered", "恢复在线", "🟢", "恢复在线", "{{server}} 恢复在线", "服务器「{{server}}」已恢复在线，离线时长 {{duration}}", with("duration")}},
	}
	return map[string]any{"defaultTitle": "{{type}} | {{server}}", "variables": msgVars, "kinds": kinds,
		"examples": map[string]string{"server": "hk-01", "metric": "CPU", "value": "93.5%", "threshold": "90%", "duration": "12 分钟", "mount": "/data",
			"detail": "CPU 93%，内存 88%", "target": "上海电信", "latency": "210ms", "loss": "20%", "used": "820 GB", "limit": "1 TB", "ratio": "80.1%",
			"days": "3", "expire": "2026-12-31", "path": "AS4134 → AS3356", "oldpath": "AS4809 → AS3356"},
		"kindExamples": map[string]any{
			"stats-mem": map[string]string{"metric": "内存"}, "stats-disk": map[string]string{"metric": "硬盘（/data）"},
			"stats-connections-total": map[string]string{"metric": "连接数", "value": "12000 连接", "threshold": "10000 连接"},
			"stats-bandwidth":         map[string]string{"metric": "带宽", "value": "920 Mbps", "threshold": "800 Mbps"},
			"traffic-threshold":       map[string]string{"threshold": "80%"}, "server-renewal": map[string]string{"detail": "宽限期内一直离线，到期时间没有顺延"}}}
}

var msgVarByName = func() map[string]string {
	m := map[string]string{}
	for k, n := range msgVars {
		m[k], m[n] = k, k
	}
	return m
}()

// slotTypes 各类规则、各阶段的「通知类型」文字，和编辑器里预览的一致。
var slotTypes = sync.OnceValue(func() map[string]string {
	out := map[string]string{}
	for kind, v := range messageCatalog()["kinds"].(map[string]any) {
		for _, x := range v.([]msgSlot) {
			out[kind+"|"+x.Slot] = x.Type
		}
	}
	return out
})

func slotType(r map[string]any, slot string) string {
	kind := fmt.Sprint(r["type"])
	switch kind {
	case "stats":
		m := fmt.Sprint(mm(r["signal_json"])["metric"])
		kind = "stats-" + cmp.Or(map[string]string{"memory": "mem", "connections_total": "connections-total"}[m], m)
	case "monitor":
		kind = "monitor-tcping"
	case "builtin":
		kind = "builtin:" + builtinKey(r)
	}
	return cmp.Or(slotTypes()[kind+"|"+slot], slotTypes()[kind+"|triggered"])
}

// customMessage 按规则里的自定义内容改写事件；返回自定义图标（没有为空）。
func customMessage(r map[string]any, e *nEvent) string {
	if r == nil || e.Test {
		return ""
	}
	all := mm(mm(r["actions_json"])["message"])
	slot := e.Slot
	if slot == "" {
		slot = e.Phase
	}
	c, ok := all[slot].(map[string]any)
	if !ok && e.Slot == "" && (e.Phase == "escalated" || e.Phase == "repeated") {
		c, ok = all["triggered"].(map[string]any)
	}
	if !ok {
		return ""
	}
	vars := map[string]string{"server": e.Node, "type": cmp.Or(slotType(r, slot), e.Status), "stage": stageNames[e.Phase], "mount": e.Mount, "detail": e.Body}
	for k, v := range e.Vars {
		vars[k] = v
	}
	render := func(k string) string {
		t, _ := c[k].(string)
		return strings.TrimSpace(tplVar.ReplaceAllStringFunc(t, func(m string) string {
			if id, okV := msgVarByName[strings.TrimSpace(tplVar.FindStringSubmatch(m)[1])]; okV {
				return vars[id]
			}
			return m
		}))
	}
	if t := cutUTF8(strings.Join(strings.Fields(render("title")), " "), 400); t != "" {
		e.Title = t
	}
	if b := cutUTF8(render("body"), 4000); b != "" {
		e.Body = b
	}
	return render("icon")
}

// checkMessage 自定义内容的长度检查。
func checkMessage(act map[string]any) string {
	for _, v := range mm(act["message"]) {
		c := mm(v)
		for k, n := range map[string]int{"icon": 16, "title": 80, "body": 1000} {
			if s, _ := c[k].(string); len([]rune(s)) > n {
				return fmt.Sprintf("通知内容太长（图标 16 字、标题 80 字、正文 1000 字以内）")
			}
		}
	}
	return ""
}

// ---------- 渠道限速 ----------

var sendRate = struct {
	sync.Mutex
	at map[string][]time.Time
}{at: map[string][]time.Time{}}

// waitSendSlot 一分钟内最多发 n 条，超出的排队等（最多等 10 分钟）。
// 外部推送（push）只用四分之三的名额：推送刷屏时，掉线这类告警不用排在后面。
func waitSendSlot(key string, n int, push bool) {
	if push {
		n -= n / 4
	}
	for i := 0; n > 0 && i < 600 && !takeSendSlot(key, n, time.Now()); i++ {
		time.Sleep(time.Second)
	}
}

func takeSendSlot(key string, n int, now time.Time) bool {
	sendRate.Lock()
	defer sendRate.Unlock()
	keep := slices.DeleteFunc(sendRate.at[key], func(t time.Time) bool { return now.Sub(t) >= time.Minute })
	free := len(keep) < n
	if free {
		keep = append(keep, now)
	}
	sendRate.at[key] = keep
	return free
}
