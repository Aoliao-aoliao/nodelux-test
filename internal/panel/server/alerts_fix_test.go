package server

// 告警、路由监控、远程 MCP、接收入口、定时任务记录、日志。

import (
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"nodelux/internal/panel/hub"
	"nodelux/internal/panel/logs"
	"nodelux/internal/panel/nq"
	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

// muxOf 把一组接口挂到新的路由表上，路径里的编号也取得到。
func muxOf(routes ...func(func(string, http.HandlerFunc))) *http.ServeMux {
	m := http.NewServeMux()
	for _, f := range routes {
		f(func(p string, h http.HandlerFunc) { m.HandleFunc(p, h) })
	}
	return m
}

// inboundMux 接收入口的后台接口（/inbound/…）和对外的接收地址。
func inboundMux(s *Server) *http.ServeMux {
	m := muxOf(func(a func(string, http.HandlerFunc)) { s.inboundRoutes(a, "") })
	m.HandleFunc("/api/inbound/{token}", s.handleInbound)
	return m
}

// ---------- 告警 ----------

// 换了密钥、重装探针时实时数据会清掉：离线多久从存下来的最后在线时间算起，不能一清掉就说已经离线了。
func TestOfflineFromLastOnline(t *testing.T) {
	s := testServer(t)
	r := offlineRule(t, s)
	now := time.Now()
	list := []*store.Server{
		{SID: "a", Name: "hk", Status: 1, AgentVersion: "0.3.6", LastOnline: now.Unix() - 10},
		{SID: "b", Name: "jp", Status: 1, AgentVersion: "0.3.6", LastOnline: now.Unix() + 86400}, // 系统时间跳到过将来，那时记下的不能算
	}
	s.nt().started = now.Add(-time.Hour)
	s.nt().watchNodes(list, now.Add(-time.Hour).Unix())
	fired := func(sid string) int {
		return count(t, s, `SELECT COUNT(*) FROM notify_events WHERE phase='triggered' AND target_key=?`, "sid:"+sid)
	}
	for _, c := range []struct{ after, a, b int }{{0, 0, 1}, {100, 0, 1}, {115, 1, 1}} {
		s.evalOffline(r, list, map[string]hub.Live{}, now.Add(time.Duration(c.after)*time.Second))
		if a, b := fired("a"), fired("b"); a != c.a || b != c.b {
			t.Errorf("过了 %d 秒：10 秒前还在线的告警 %d 次，应该是 %d；最后在线记在将来的 %d 次，应该是 %d", c.after, a, c.a, b, c.b)
		}
	}
}

// 不再归这条规则管的、不再检测的，从「正在告警」里去掉，也不会又告警一遍；还归它管的不受影响。
func TestStaleAlertsCleared(t *testing.T) {
	s := fullServer(t)
	for _, sid := range []string{"a", "b"} {
		saveNode(t, s, &store.Server{SID: sid, Status: 1, TrafficLimit: 1 << 40})
	}
	line := &nq.Target{Name: "线路", TestType: "tcping", Host: "1.1.1.1", Port: 80, Mode: "specific"}
	web1 := &nq.Target{Name: "网站一", TestType: "http", Mode: "all", AlertEnabled: true}
	web2 := &nq.Target{Name: "网站二", TestType: "http", Mode: "specific", AlertEnabled: true}
	mustDo(t, s.nq.SaveTarget(line, []string{"a", "b"}))
	mustDo(t, s.nq.SaveTarget(web1, nil))
	mustDo(t, s.nq.SaveTarget(web2, []string{"a"}))
	rule := func(typ string, scope, sig, cond map[string]any) string {
		r := newRule(typ, typ, "", scope, sig, cond, map[string]any{}, defActions(), true)
		mustDo(t, s.saveRule(r))
		return fmt.Sprint(r["id"]) + "|"
	}
	all, minute := map[string]any{"mode": "all"}, map[string]any{"params": map[string]any{"failureMinutes": 1.0}}
	mon := rule("monitor", all, map[string]any{"targetIds": []any{line.ID}}, map[string]any{"thresholds": []any{200.0}})
	svc := rule("builtin", all, map[string]any{"builtin": "service-status"}, minute)
	flow := rule("traffic-threshold", all, map[string]any{}, map[string]any{"thresholds": []any{80.0}})
	names := map[string]string{mon + "monitor:" + line.ID + ":a": "line:a", mon + "monitor:" + line.ID + ":b": "line:b",
		svc + "target:" + web1.ID: "web1", svc + "target:" + web2.ID: "web2", flow + "sid:a": "flow:a", flow + "sid:b": "flow:b"}
	for _, sid := range []string{"a", "b"} {
		s.nt().state[flow+"sid:"+sid] = &alertState{Firing: true, FiredAt: time.Now().Unix()}
	}
	now := time.Now().Truncate(time.Minute)
	round := func(i int) string { // 过一分钟：测一轮、判断一次、清理一次，返回还在告警的
		at, ms := now.Add(time.Duration(i)*time.Minute), 500.0
		for _, sid := range []string{"a", "b"} {
			s.nq.Ingest(sid, protocol.ProbeReport{Round: at.Unix(), Results: []protocol.ProbeResult{
				{ID: line.ID, At: at.Unix(), Sent: 4, Recv: 4, Avg: &ms},
				{ID: web1.ID, At: at.Unix(), Sent: 1, FailureKind: "timeout"},
				{ID: web2.ID, At: at.Unix(), Sent: 1, FailureKind: "timeout"}}}, false)
		}
		s.evaluate(at)
		servers, err := s.store.Servers()
		mustDo(t, err)
		s.pruneAlertState(s.rulesCached(), servers)
		var out []string
		for k, st := range s.nt().state {
			if st.Firing {
				out = append(out, names[k])
			}
		}
		slices.Sort(out)
		return strings.Join(out, " ")
	}
	round(0)
	if got := round(1); got != "flow:a flow:b line:a line:b web1 web2" {
		t.Fatalf("都该在告警：%s", got)
	}

	own := rule("service-status", map[string]any{"targetIds": []any{web1.ID}}, map[string]any{}, minute) // 给网站一单独设了规则
	names[own+"target:"+web1.ID] = "own"
	for _, tid := range []string{line.ID, web2.ID} { // 节点 a 不再测这两个
		_, err := s.nq.Bind(tid, "a", false)
		mustDo(t, err)
	}
	saveNode(t, s, &store.Server{SID: "b", Status: 1}) // 节点 b 改成不限流量
	if got := round(2); got != "flow:a line:b" {
		t.Errorf("改完以后还在告警的：%s", got)
	}
	if got := round(3); got != "flow:a line:b own" {
		t.Errorf("网站一由单独的规则接着告警：%s", got)
	}
	if n := eventCount(t, s, "triggered"); n != 5 {
		t.Errorf("清掉的不该又告警一遍：一共 %d 次，应该是 5 次", n)
	}
}

// 恢复线比告警线高：保存时就要说；以前存下来的按告警线算，不能一直超标还来回发恢复。
func TestRecoverAboveAlert(t *testing.T) {
	s := testServer(t)
	stats := func(metric string, cond map[string]any) map[string]any {
		return newRule("x", "stats", "", map[string]any{"mode": "all"}, map[string]any{"metric": metric}, cond, map[string]any{}, defActions(), true)
	}
	r := stats("cpu", map[string]any{"thresholds": []any{80.0}, "recoveryBelow": 90.0})
	mustDo(t, s.saveRule(r))
	node, now := []*store.Server{{SID: "a", Name: "hk", Status: 1}}, time.Now()
	at := func(i int, cpu float64) {
		when := now.Add(time.Duration(i) * 10 * time.Second)
		l := hub.Live{Connected: true, UpdatedAt: when.UnixMilli()}
		l.Stat.CPU.Multi = cpu
		s.evalStats([]map[string]any{r}, r, node, map[string]hub.Live{"a": l}, when)
	}
	for i := range 6 {
		at(i, 0.85)
	}
	if a, b := eventCount(t, s, "triggered"), eventCount(t, s, "recovered"); a != 1 || b != 0 {
		t.Errorf("一直是 85%%：告警 %d 次、恢复 %d 次，应该是 1 次、0 次", a, b)
	}
	at(6, 0.7)
	if n := eventCount(t, s, "recovered"); n != 1 {
		t.Errorf("降到 70%% 应该恢复：%d 次", n)
	}

	for _, c := range []struct {
		metric, key string
		line        []any
		rec         any
		want        string
	}{
		{"cpu", "recoveryBelow", []any{95.0, 80.0}, 85.0, "不能比告警线（80%）高"}, // 按最低的一档比
		{"cpu", "recoveryBelow", []any{80.0}, 80.0, ""},
		{"cpu", "recoveryBelow", []any{80.0}, nil, ""},
		{"cpu", "recoveryBelow", []any{80.0}, 0.0, "要大于 0"},
		{"cpu", "recoveryBelow", []any{80.0}, "高", "要填数字"},
		{"connections_total", "recoveryBelow", []any{500.0}, 501.0, "不能比告警线（500 连接）高"},
		{"bandwidth", "recoveryMbps", []any{800.0}, 900.0, "不能比告警线（800 Mbps）高"},
		{"bandwidth", "recoveryMbps", []any{800.0}, 720.0, ""},
	} {
		msg := applyRuleBody(stats(c.metric, map[string]any{"thresholds": c.line, c.key: c.rec}), map[string]any{})
		if (msg == "") != (c.want == "") || !strings.Contains(msg, c.want) {
			t.Errorf("%s 告警线 %v、恢复线 %v：%q，应该是 %q", c.metric, c.line, c.rec, msg, c.want)
		}
	}
}

// 消息体以变量、「[告警]」开头的是普通文字，内容照原样放进去；真的是 JSON 的才转义。
func TestTemplatePlainText(t *testing.T) {
	vars := map[string]string{"title": "磁盘 \"/\" 满了\n请处理"}
	const plain, quoted = "磁盘 \"/\" 满了\n请处理", `磁盘 \"/\" 满了\n请处理`
	for tpl, want := range map[string]string{
		"{{title}}":              plain,
		" {{ title }}，来自面板":      " " + plain + "，来自面板",
		"[告警] {{title}}":         "[告警] " + plain,
		`{"text":"{{title}}"}`:   `{"text":"` + quoted + `"}`,
		`[{"text":"{{title}}"}]`: `[{"text":"` + quoted + `"}]`,
		"标题：{{title}}{{没有这个变量}}": "标题：" + plain + "{{没有这个变量}}",
	} {
		if got := renderTemplate(tpl, vars, "application/json"); got != want {
			t.Errorf("%s\n  得到 %q\n  应该 %q", tpl, got, want)
		}
	}
}

// 邮件只换了用户名、密码留空：要说清楚得重新填写密码，不能悄悄清空；没换用户名的照旧沿用。
func TestEmailUserChange(t *testing.T) {
	e := newSecEnv(t, "public")
	for _, c := range []struct {
		user, pass string
		code       int
		want       string // 存着的密码
	}{
		{"someone-else", "", 400, "zzsecret-smtp-pass"},
		{"zzleak-smtp-user", "", 200, "zzsecret-smtp-pass"},
		{"someone-else", "new-pass", 200, "new-pass"},
		{"", "", 200, ""}, // 改成不用登录的服务器
	} {
		w := e.do("POST", "/api/admin/v1/notification/email/config", fmt.Sprintf(`{"host":"zzleak-smtp.example","port":465,"auth_user":%q,"auth_pass":%q}`, c.user, c.pass), e.asAdmin)
		if got := e.s.emailConf().AuthPass; w.Code != c.code || got != c.want {
			t.Errorf("用户名 %q、密码 %q：%d %s，存着的密码是 %q", c.user, c.pass, w.Code, w.Body, got)
		}
		if c.code == 400 && !strings.Contains(w.Body.String(), "重新填写密码") {
			t.Errorf("要说清楚该怎么办：%s", w.Body)
		}
	}
}

// ---------- 接收入口 ----------

// 停用接收入口：没恢复的告警不再算「正在告警」；重新启用以后，同一个故障再推来要重新通知。
func TestInboundOff(t *testing.T) {
	s := testServer(t)
	s.ensureBuiltinRules()
	wait := hookTo(t, s)
	mustDo(t, s.inboundSave(&inboundEP{ID: "off", Name: "宝塔", Kind: "webhook", Source: "json", TokenHash: inboundHash("off"), Enabled: true}))
	m := inboundMux(s)
	step := func(when, enabled string, code int, open bool, sent int) {
		t.Helper()
		if enabled != "" {
			if r := do(m.ServeHTTP, "PATCH", "/inbound/endpoints/off", `{"enabled":`+enabled+`}`); r["_status"] != 200 {
				t.Fatalf("%s：%v", when, r)
			}
			if s.inboundOpen()["inbound:off:key:disk"] {
				t.Errorf("%s：以前的告警还算在「正在告警」里", when)
			}
		}
		if r := do(m.ServeHTTP, "POST", "/api/inbound/off", `{"title":"磁盘满","key":"disk"}`); r["_status"] != code {
			t.Errorf("%s 推来一条：%v，应该是 %d", when, r, code)
		}
		if got := s.inboundOpen()["inbound:off:key:disk"]; got != open {
			t.Errorf("%s 正在告警：%v，应该是 %v", when, got, open)
		}
		wait(sent)
	}
	step("启用着", "", 200, true, 1)
	step("还没恢复又推一次", "", 200, true, 1)
	step("停用", "false", 404, false, 1)
	step("重新启用", "true", 200, true, 2)
}

// 心跳上报和后台改动撞在一起：上报手里拿的是改之前的内容，不能照着存回去，把刚停用、删掉、换了地址的变回原样。
func TestHeartbeatDuringEdit(t *testing.T) {
	e := newSecEnv(t, "public")
	s := e.s
	const at = "/api/admin/v1/notification/inbound/endpoints/hb"
	for _, c := range []struct {
		name, method, url, body string
		dead                    bool                    // 这个地址已经不能用了
		good                    func(x *inboundEP) bool // 上报以后库里应该是什么样，nil 是已经没有了
	}{
		{"停用", "PATCH", at, `{"enabled":false}`, true, func(x *inboundEP) bool { return !x.Enabled && x.Count == 0 }},
		{"换地址", "POST", at + "/actions/regenerate-token", "", true, func(x *inboundEP) bool { return x.TokenHash != "h" && x.Count == 0 }},
		{"改计划", "PATCH", at, `{"name":"新名字","schedule":{"type":"interval","everySec":600}}`, false, func(x *inboundEP) bool {
			return x.Name == "新名字" && x.Schedule.EverySec == 600 && x.Count == 1
		}},
		{"删掉", "DELETE", at, "", true, nil},
	} {
		old := &inboundEP{ID: "hb", Name: "备份", Kind: "heartbeat", Source: "heartbeat", TokenHash: "h", GraceSec: 900, Enabled: true, HBStatus: "pending",
			Schedule: inboundSchedule{Type: "daily", Time: "03:00"}}
		mustDo(t, s.inboundSave(old))
		if w := e.do(c.method, c.url, c.body, e.asAdmin); w.Code != 200 {
			t.Fatalf("%s：%d %s", c.name, w.Code, w.Body)
		}
		if err := s.inboundHeartbeat(old, time.Now()); errors.Is(err, sql.ErrNoRows) != c.dead || !c.dead && err != nil {
			t.Errorf("%s 以后上报：%v", c.name, err)
		}
		x, err := s.inboundGet("hb")
		if c.good == nil && !errors.Is(err, sql.ErrNoRows) || c.good != nil && (err != nil || !c.good(x)) {
			t.Errorf("%s 以后又变回去了：%+v %v", c.name, x, err)
		}
	}
}

// 一边收心跳一边改设置：不会卡死，收到的次数一次不少，改的名称也在。
func TestInboundBusyEdit(t *testing.T) {
	s := testServer(t)
	s.ensureBuiltinRules()
	mustDo(t, s.inboundSave(&inboundEP{ID: "busy", Name: "旧名字", Kind: "heartbeat", Source: "heartbeat", TokenHash: inboundHash("busy"), GraceSec: 900, Enabled: true,
		HBStatus: "pending", Schedule: inboundSchedule{Type: "daily", Time: "03:00"}}))
	m, done := inboundMux(s), make(chan struct{})
	go func() {
		defer close(done)
		together(24, func(i int) {
			if i%4 == 0 {
				do(m.ServeHTTP, "PATCH", "/inbound/endpoints/busy", fmt.Sprintf(`{"name":"新名字","graceSec":%d}`, 600+i))
			} else {
				do(m.ServeHTTP, "POST", "/api/inbound/busy", "")
			}
		})
	}()
	select {
	case <-done:
	case <-time.After(time.Minute):
		t.Fatal("卡住了")
	}
	if x, err := s.inboundGet("busy"); err != nil || x.Name != "新名字" || x.Count != 18 {
		t.Errorf("上报了 18 次、改过名称：%+v %v", x, err)
	}
}

// ---------- 路由监控 ----------

// 访客看路由监控：域名目标不给地址，有名称的写名称，没名称的按顺序写「目标 1」「目标 2」，IP 照旧打码；
// 默认展示哪个不受影响，也不能拿地址一个个试出来。管理员看到的不变。
func TestRouteTargetHidden(t *testing.T) {
	e := newSecEnv(t, "public")
	setPersonalization(t, e.s, map[string]any{"navigation": map[string]any{"node": map[string]any{"items": map[string]any{"mtr-monitor": "all"}}}})
	const one, two, three = "one.zzleak-route.example", "two.zzleak-route.example", "three.zzleak-route.example"
	plans := []*mtrSchedule{{ID: "1", TargetHost: one}, {ID: "2", TargetHost: two, Label: "东京入口"}, {ID: "3", TargetHost: "198.51.100.93"}, {ID: "4", TargetHost: three}}
	for i, p := range plans {
		p.Enabled, p.AddressFamily, p.IntervalType, p.MtrCount = true, "auto", "daily", 10
		if i < 3 { // 最后一个还没有结果
			e.exec(`INSERT INTO mtr_snapshots(`+snapCols+`) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, "hide"+p.ID, secPub, "sch:"+p.ID, p.TargetHost, p.Label, "ipv4", "schedule", p.ID,
				"198.51.100.92", 1, 10.0, 0.0, "", `[{"hop":1,"host":"198.51.100.91"}]`, time.Now().Unix())
		}
	}
	mustDo(t, e.s.saveMTRSchedules(secPub, plans))
	e.set("mtr.default."+secPub, two)
	const guest, admin = "/api/servers/" + secPub + "/mtr/snapshots/board", "/api/admin/v1/servers/" + secPub + "/mtr/snapshots/board"
	look := func(addr string, set ...func(*http.Request)) (string, map[string]any) {
		t.Helper()
		w := e.do("GET", addr, "", set...)
		var v map[string]any
		if err := json.Unmarshal(w.Body.Bytes(), &v); err != nil || w.Code != 200 {
			t.Fatalf("%s：%d %s", addr, w.Code, w.Body)
		}
		return w.Body.String(), mm(v["data"])
	}
	names := func(b map[string]any) string {
		var out []string
		for _, k := range []string{"targets", "pendingTargets"} {
			list, _ := b[k].([]any)
			for _, x := range list {
				out = append(out, fmtStr(mm(x)["displayName"])+"="+fmtStr(mm(x)["targetHost"]))
			}
		}
		return strings.Join(out, " ")
	}

	body, b := look(guest)
	if got := names(b); got != "目标 1= 东京入口= 198.51.*.*=198.51.*.* 目标 2=" {
		t.Errorf("访客看到的目标：%s", got)
	}
	if strings.Contains(body, "zzleak") || strings.Contains(body, "198.51.100.") {
		t.Errorf("访客看到了地址：%s", body)
	}
	if f := mm(b["focus"]); b["defaultTargetKey"] != "sch:2" || f["targetKey"] != "sch:2" || f["displayName"] != "东京入口" {
		t.Errorf("默认展示的应该还是东京入口：%v %v", b["defaultTargetKey"], f["displayName"])
	}
	if _, b = look(guest + "?targetKey=" + one); b["focus"] != nil {
		t.Error("访客拿地址试出来了")
	}
	if _, b = look(guest + "?targetKey=sch:1"); mm(b["focus"])["displayName"] != "目标 1" {
		t.Errorf("按编号打开：%v", b["focus"])
	}

	_, b = look(guest, e.asAdmin)
	if got := names(b); got != one+"="+one+" 东京入口="+two+" 198.51.100.93=198.51.100.93 "+three+"="+three {
		t.Errorf("管理员在前台看到的目标：%s", got)
	}
	if _, b = look(admin+"?targetKey="+one, e.asAdmin); mm(b["focus"])["targetKey"] != "sch:1" {
		t.Errorf("管理员按地址打开：%v", b["focus"])
	}
}

// 给访客看的路由：每一跳的地址都打码，带着网卡名的 IPv6（第一跳的网关会用）也一样；域名、没回应的照原样。
func TestMaskHost(t *testing.T) {
	for in, want := range map[string]string{"59.43.1.2": "59.43.*.*", "2001:db8:1:2::3": "2001:db8:****:****", "fe80::21a:4aff:fe00:1%eth0": "fe80::****:****",
		"::1%0": "::****:****", "::ffff:1.2.3.4%eth0": "1.2.*.*", "*": "*", "gw.example.com": "gw.example.com", "丢包 5%": "丢包 5%"} {
		if got := maskHost(in); got != want {
			t.Errorf("%s 打码成了 %s，应该是 %s", in, got, want)
		}
	}
	if h := maskHops([]map[string]any{{"hop": 1, "host": "fe80::1%eth0", "hopIp": "fe80::1%eth0"}})[0]; h["host"] != "fe80::****:****" || h["hopIp"] != h["host"] {
		t.Errorf("给访客的跳点没有打码：%v", h)
	}
}

// 查 IP 归属的接口一直没回来：看板和诊断结果照样马上出来，查到了下次带上；同一个 IP 不重复去查。
func TestGeoInBackground(t *testing.T) {
	s := testServer(t)
	const node, hop = "45.32.10.201", "45.32.10.202"
	geoMu.Lock()
	for _, ip := range []string{node, hop} {
		delete(geoCache, ip)
		delete(geoAsked, ip)
	}
	geoMu.Unlock()
	asked := func() time.Time {
		geoMu.Lock()
		defer geoMu.Unlock()
		return geoAsked[hop]
	}
	type page struct{ board, hop map[string]any }
	look := func() page {
		t.Helper()
		ch := make(chan page, 1)
		go func() {
			ch <- page{s.mtrBoard(&store.Server{SID: "a", Host: node}, "schedule", "", false), s.enrichHops([]protocol.MTRHop{{Hop: 1, Host: hop}})[0]}
		}()
		select {
		case x := <-ch:
			return x
		case <-time.After(3 * time.Second):
			t.Fatal("页面跟着一起等")
			return page{}
		}
	}
	geoReqMu.Lock() // 当作上一次查询一直没有回来
	free := sync.OnceFunc(geoReqMu.Unlock)
	defer free()
	if x := look(); x.board["backfillPending"] != true || x.board["nodeOrigin"] != nil || x.hop["geoPending"] != true || x.hop["city"] != nil {
		t.Errorf("还没查到时：%v %v", x.board, x.hop)
	}
	at := asked()
	look()
	if at.IsZero() || !asked().Equal(at) {
		t.Error("正在查的，不该又去查一遍")
	}
	geoMu.Lock()
	for _, ip := range []string{node, hop} {
		geoCache[ip] = &hopGeo{Country: "JP", City: "东京", Lat: 35.7, Lon: 139.7, At: time.Now().Unix()}
	}
	geoMu.Unlock()
	free() // 后台轮到这两个时已经有了，不会真的联网
	if x := look(); x.board["backfillPending"] != false || mm(x.board["nodeOrigin"])["city"] != "东京" || x.hop["geoPending"] != nil || x.hop["city"] != "东京" {
		t.Errorf("查到以后：%v %v", x.board, x.hop)
	}
}

// ---------- 数据库读不出来 ----------

// 有一张表读不出来时，不能说成「不存在」「一条都没有」：回 503，让人等会儿再来。
func TestUnreadNotGone(t *testing.T) {
	e := newSecEnv(t, "public")
	s := e.s
	rule := newRule("x", "server-renewal", "", map[string]any{"mode": "all"}, map[string]any{}, map[string]any{}, map[string]any{}, defActions(), true)
	mustDo(t, s.saveRule(rule))
	const node, note, sched = "/api/admin/v1/servers/" + secPub, "/api/admin/v1/notification", "/api/admin/scheduled-tasks"
	const in, refresh = note + "/inbound/endpoints", "POST /api/servers/" + secPub + "/ip-location/refresh"
	one := note + "/alert-rules/" + fmt.Sprint(rule["id"])
	for _, c := range []struct {
		table string
		urls  []string // 方法 地址 内容
	}{
		{"servers", []string{"GET " + node + "/mtr/snapshots/board", "GET " + node + "/mtr/capabilities", "POST " + node + `/tcping/diagnose {"host":"1.1.1.1","port":443,"count":3}`,
			refresh, "PUT " + note + "/nodes/" + secPub + `/settings {"muteForever":true}`, "GET /admin/notification/servers", "GET /api/admin/v1/mtr/policies"}},
		{"agent_tasks", []string{"POST " + node + "/manual-diagnosis/tasks/x/cancel"}},
		{"mtr_snapshots", []string{"GET " + node + "/mtr/snapshots/board", "GET " + node + "/mtr/nearest?at=1"}},
		{"nq_kv", []string{refresh}},
		{"inbound_endpoints", []string{"GET " + in, "GET " + in + "/in1", "PATCH " + in + `/in1 {"name":"x"}`, "DELETE " + in + "/in1"}},
		{"inbound_messages", []string{"GET " + in + "/in1"}},
		{"notify_rules", []string{"GET " + note + "/alert-rules", "PUT " + one + ` {"name":"y"}`, "POST " + one + "/actions/disable", "DELETE " + one}},
		{"notify_events", []string{"GET /api/admin/v1/notifications/incidents", "GET /api/admin/v1/notifications/events/ev1", "GET /api/admin/v1/notifications/deliveries"}},
		{"notify_deliveries", []string{"GET /api/admin/v1/notifications/stats"}},
		{"sched_runs", []string{"GET " + sched, "GET " + sched + "/runs?taskId=task1", "GET " + sched + "/runs/x"}},
		{"audit_logs", []string{"GET /api/admin/audit/logs", "GET /api/admin/audit/export"}},
		{"settings", []string{"GET " + node + "/mtr/schedules", "DELETE " + node + "/mtr/schedules/x", "GET /api/admin/v1/mtr/policies", "DELETE /api/admin/v1/mtr/policies/x",
			"GET " + sched, "PATCH " + sched + `/task1 {"enabled":false}`, "POST " + sched + "/task1/run-now", "DELETE " + sched + "/task1",
			"GET /api/admin/v1/mcp", "DELETE /api/admin/v1/mcp/tokens/mcpro", "GET " + note + "/policy", "GET " + note + "/telegram/config", "GET " + note + "/email/config",
			"GET " + note + "/webhook/configs", "GET " + note + "/webhook/config/w1", "GET " + note + "/logs/mode", "GET " + note + "/nodes/settings"}},
	} {
		ask := func(u string) (int, string) {
			f := append(strings.SplitN(u, " ", 3), "")
			w := e.do(f[0], f[1], f[2], e.asAdmin)
			return w.Code, w.Body.String()
		}
		for _, u := range c.urls {
			if !strings.HasPrefix(u, "GET ") { // 别的会真的改掉、删掉
				continue
			}
			if code, body := ask(u); code == 503 {
				t.Errorf("平时 %s：%s", u, body)
			}
		}
		e.exec(`ALTER TABLE ` + c.table + ` RENAME TO zz_broken`)
		for _, u := range c.urls {
			if code, body := ask(u); code != 503 || !strings.Contains(body, "DB_READ_FAILED") || !strings.Contains(body, dbDownText) {
				t.Errorf("%s 读不出来时 %s：%d %s", c.table, u, code, body)
			}
		}
		e.exec(`ALTER TABLE zz_broken RENAME TO ` + c.table)
	}
	list, err := s.readRules()
	if _, errIn := s.inboundGet("in1"); errIn != nil || err != nil || !slices.ContainsFunc(list, func(r map[string]any) bool { return r["id"] == rule["id"] }) || len(s.loadTasks()) != 1 || len(s.mcpTokens()) != 2 {
		t.Errorf("说没读到的，就不该真的删掉：%v %v %v %v", errIn, err, s.loadTasks(), s.mcpTokens())
	}

	// 远程 MCP：不能告诉 AI 最近一条告警都没有
	e.exec(`ALTER TABLE notify_events RENAME TO zz_broken`)
	for _, name := range []string{"alerts", "status"} {
		if out, err := s.mcpCall(name, nil); err == nil || err.Error() != dbDownText {
			t.Errorf("远程 MCP 的 %s：%v %v", name, out, err)
		}
	}
	e.exec(`ALTER TABLE zz_broken RENAME TO notify_events`)

	// 对外的接收地址：不知道是不是同一个故障，不能再通知一遍，也不能说地址无效
	e.exec(`UPDATE inbound_endpoints SET enabled=1`)
	before := count(t, s, `SELECT COUNT(*) FROM notify_events`)
	for _, table := range []string{"inbound_incidents", "inbound_endpoints"} {
		e.exec(`ALTER TABLE ` + table + ` RENAME TO zz_broken`)
		if w := e.do("POST", "/api/inbound/zzsecret-inbound-token", `{"title":"磁盘满","key":"disk"}`); w.Code != 503 {
			t.Errorf("%s 读不出来时推来一条：%d %s", table, w.Code, w.Body)
		}
		e.exec(`ALTER TABLE zz_broken RENAME TO ` + table)
	}
	if n := count(t, s, `SELECT COUNT(*) FROM notify_events`); n != before {
		t.Errorf("多发了 %d 条通知", n-before)
	}
}

// 不知道有没有登录时，不能当成访客：管理员会看到缺了节点、打过码的内容。
func TestCachedDBDown(t *testing.T) {
	s := testServer(t)
	now := time.Now()
	mustDo(t, s.store.CreateSession(store.Session{ID: "raw", CSRF: "x", CreatedAt: now.Unix(), ExpiresAt: now.Add(time.Hour).Unix()}, "", ""))
	n := 0
	h := s.cached(func(w http.ResponseWriter, _ *http.Request) { n++; ok(w, nil) })
	get := func() any {
		return do(func(w http.ResponseWriter, r *http.Request) {
			r.AddCookie(&http.Cookie{Name: sessionCookie, Value: "raw"})
			h(w, r)
		}, "GET", "/x", "")["_status"]
	}
	if c := get(); c != 200 || n != 1 {
		t.Fatalf("平时：%v，算了 %d 次", c, n)
	}
	s.store.DB.Close()
	if c := get(); c != 503 || n != 1 {
		t.Errorf("数据库断开时：%v，算了 %d 次", c, n)
	}
}

// ---------- 远程 MCP ----------

// 一台节点在好几个分组里：按哪个分组查都查得到，结果里写全。
func TestMCPAllGroups(t *testing.T) {
	s := fullServer(t)
	g, err := s.store.AddGroup("亚太<1>")
	mustDo(t, err)
	saveNode(t, s, &store.Server{SID: "a", Name: "东京机", Status: 1, GroupIDs: []string{"default", g.ID}})
	saveNode(t, s, &store.Server{SID: "b", Name: "香港机", Status: 1, GroupIDs: []string{"default"}})
	for find, want := range map[string]string{"亚太<1>": "a", "亚太＜1＞": "a", "默认分组": "a b", "": "a b", "没有的": ""} {
		r, err := s.mcpCall("servers", map[string]any{"group": find})
		mustDo(t, err)
		sids := []string{}
		for _, x := range mm(r)["servers"].([]map[string]any) {
			sids = append(sids, fmtStr(x["sid"]))
			if names := strings.Join(strs(x["groups"]), "、"); x["sid"] == "a" && names != "默认分组、亚太＜1＞" || x["sid"] == "b" && names != "" {
				t.Errorf("%v 的分组：%s", x["sid"], names)
			}
		}
		slices.Sort(sids)
		if got := strings.Join(sids, " "); got != want {
			t.Errorf("查「%s」：%s，应该是 %s", find, got, want)
		}
	}
}

// 只有启停权限的客户端：启停、立即执行定时任务和启停告警规则，都不带回脚本正文和整份配置。
func TestMCPWriteBrief(t *testing.T) {
	e := newSecEnv(t, "public")
	s := e.s
	mustDo(t, s.saveTasks([]*schedTask{{ID: "brief", Type: "agent_script", Name: "巡检", CronExpr: "0 3 * * *",
		Params: map[string]any{"sid": "gone", "script": "echo zzsecret-script", "timeoutSec": 5}}}))
	rule := newRule("续费", "server-renewal", "", map[string]any{"mode": "all"}, map[string]any{}, map[string]any{"note": "zzsecret-note"}, map[string]any{}, defActions(), true)
	mustDo(t, s.saveRule(rule))
	mc := &mcpCaller{CredKey: "token:t", Name: "x", IP: "203.0.113.1", Groups: map[string]bool{"schedule": true, "monitor": true}}
	call := func(name string, a map[string]any) map[string]any {
		t.Helper()
		r, err := s.mcpCallOp(t.Context(), mc, name, a)
		mustDo(t, err)
		b, err := json.Marshal(r)
		mustDo(t, err)
		if strings.Contains(string(b), "zzsecret") {
			t.Errorf("%s 带回了不该给的内容：%s", name, b)
		}
		var out map[string]any
		mustDo(t, json.Unmarshal(b, &out))
		return mm(out["data"])
	}
	if d := call("set_scheduled_task", map[string]any{"id": "brief", "enabled": true}); d["id"] != "brief" || d["name"] != "巡检" || d["enabled"] != true || d["nextRunAt"] == nil || len(d) != 4 {
		t.Errorf("启用任务：%v", d)
	}
	if d := call("run_scheduled_task", map[string]any{"id": "brief"}); d["jobId"] == nil || mm(d["job"])["id"] != d["jobId"] || mm(d["job"])["taskName"] != "巡检" || len(d) != 2 {
		t.Errorf("立即执行：%v", d)
	}
	if d := call("set_alert_rule", map[string]any{"id": rule["id"], "enabled": false}); d["id"] != rule["id"] || d["name"] != "续费" || d["enabled"] != false || len(d) != 3 {
		t.Errorf("停用规则：%v", d)
	}
	for range 200 { // 等刚才那次执行收尾
		schedMu.Lock()
		busy := schedInFl["brief"]
		schedMu.Unlock()
		if !busy {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Error("立即执行一直没有结束")
}

// 权限没存进去：说保存失败，不能说授权不存在。
func TestMCPGroupsUnsaved(t *testing.T) {
	e := newSecEnv(t, "public")
	put := func(id string) int {
		return e.do("PUT", "/api/admin/v1/mcp/credentials/tokens/"+id+"/tool-groups", `{"toolGroups":{"terminal":false}}`, e.asAdmin).Code
	}
	defer store.PauseWrites(false)
	store.PauseWrites(true)
	if c := put("mcpro"); c != 500 {
		t.Errorf("存不进去时：%d", c)
	}
	store.PauseWrites(false)
	if a, b := put("mcpro"), put("nosuch"); a != 200 || b != 404 {
		t.Errorf("平时：%d，没有这个令牌：%d", a, b)
	}
}

// 浏览器授权最多 30 个：满了先清闲置过期的，再清最久没用的；登记得早、但一直在用的不能被挤掉。
func TestOAuthGrantLimit(t *testing.T) {
	s, call := mcpMux(t)
	now := time.Now()
	ago := func(d time.Duration) int64 { return now.Add(-d).UnixMilli() }
	const day, back = 24 * time.Hour, "https://claude.example/cb"
	grants := []oauthGrant{{ID: "always", ClientID: "c1", CreatedAt: ago(200 * day), LastUsedAt: ago(time.Minute)},
		{ID: "idle", ClientID: "c1", CreatedAt: ago(100 * day), LastUsedAt: ago(3 * day)},
		{ID: "expired", ClientID: "c1", CreatedAt: ago(100 * day), LastUsedAt: ago(40 * day)}}
	for len(grants) < oauthMaxGrants {
		grants = append(grants, oauthGrant{ID: fmt.Sprint("g", len(grants)), ClientID: "c1", CreatedAt: ago(time.Hour), LastUsedAt: ago(time.Hour)})
	}
	mustDo(t, s.oauthSave(oauthData{Clients: []oauthClient{{ID: "c1", Name: "Claude", RedirectURIs: []string{back}}}, Grants: grants}))
	verifier := strings.Repeat("v", 43)
	sum := sha256.Sum256([]byte(verifier))
	for i, want := range []string{"expired", "expired idle"} { // 每次新接进来一个，看清掉了谁
		code := fmt.Sprint("code", i)
		oauthMu.Lock()
		oauthCodes[mcpHash(code)] = oauthCode{clientID: "c1", redirect: back, challenge: b64u.EncodeToString(sum[:]), exp: now.Add(time.Minute)}
		oauthMu.Unlock()
		w := call("POST", "/oauth/token", "form", url.Values{"grant_type": {"authorization_code"}, "client_id": {"c1"}, "redirect_uri": {back}, "code": {code}, "code_verifier": {verifier}}.Encode())
		if w.Code != 200 {
			t.Fatalf("授权没成功：%d %s", w.Code, w.Body)
		}
		left, gone := s.oauthLoad().Grants, []string{}
		for _, g := range grants {
			if !slices.ContainsFunc(left, func(x oauthGrant) bool { return x.ID == g.ID }) {
				gone = append(gone, g.ID)
			}
		}
		slices.Sort(gone)
		if got := strings.Join(gone, " "); got != want || len(left) != oauthMaxGrants {
			t.Errorf("又接入 %d 个以后清掉了 %q，还剩 %d 个；应该清掉 %q", i+1, got, len(left), want)
		}
	}
}

// ---------- 定时任务记录 ----------

// 每个任务各留各的执行记录，跑得勤的不会把别的挤没；页面按任务取；输出只留列得出来的那几次；任务删了记录一起删。
func TestRunsPerTask(t *testing.T) {
	s := testServer(t)
	m := muxOf(s.schedRoutes)
	const base = "/api/admin/scheduled-tasks"
	mustDo(t, s.saveTasks([]*schedTask{{ID: "slow", Name: "每周一次"}, {ID: "fast", Name: "每分钟一次"}}))
	now := time.Now().Unix()
	add := func(task string, i int) {
		s.addRun(schedRun{ID: task + strconv.Itoa(i), TaskID: task, Type: "agent_script", Status: "completed", CreatedAt: now, FinishedAt: now,
			AgentRun: map[string]any{"output": "第" + strconv.Itoa(i) + "次的输出", "exitCode": 0}})
	}
	add("slow", 1)
	for i := range 230 {
		add("fast", i+1)
	}
	get := func(path string) map[string]any { return do(m.ServeHTTP, "GET", base+path, "") }
	runs := func(task string) (ids []string) {
		list, _ := mm(get("/runs?taskId=" + task)["data"])["runs"].([]any)
		for _, x := range list {
			ids = append(ids, fmtStr(mm(x)["id"]))
		}
		return
	}
	d, kept := mm(get("?runLimit=1")["data"]), map[string]any{}
	tasks, _ := d["tasks"].([]any)
	for _, x := range tasks {
		kept[fmtStr(mm(x)["id"])] = mm(x)["runCount"]
	}
	if kept["slow"] != 1.0 || kept["fast"] != float64(runsKept) {
		t.Errorf("各留了多少条：%v", kept)
	}
	if st := mm(d["runStats"]); st["completed"] != float64(runsKept+1) || st["failed"] != 0.0 || st["more"] != true {
		t.Errorf("最近 24 小时：%v", st)
	}
	if l := runs("fast"); len(l) != runsShown || l[0] != "fast230" || l[len(l)-1] != "fast201" {
		t.Errorf("跑得勤的：%v", l)
	}
	if l := runs("slow"); len(l) != 1 || l[0] != "slow1" {
		t.Errorf("跑得少的：%v", l)
	}
	for id, want := range map[string]string{"fast230": "第230次的输出", "fast201": "第201次的输出", "slow1": "第1次的输出"} {
		if r := get("/runs/" + id); mm(mm(r["data"])["agentRun"])["output"] != want {
			t.Errorf("%s 的输出：%v", id, r)
		}
	}
	if r := get("/runs/fast200"); r["_status"] != 404 {
		t.Errorf("输出已经清掉的，要说清理了：%v", r)
	}
	if r := do(m.ServeHTTP, "DELETE", base+"/slow", ""); r["_status"] != 200 || len(runs("slow")) != 0 || len(runs("fast")) != runsShown {
		t.Errorf("删掉一个任务：%v %v %d", r, runs("slow"), len(runs("fast")))
	}
}

// ---------- 日志 ----------

// 「最近的原文」是最近 5 条，新的在前。
func TestProblemSamples(t *testing.T) {
	s := testServer(t)
	s.SetLogs(logs.New(t.TempDir()))
	now := time.Now().UnixMilli()
	for i := range 8 {
		s.logStore.Add(logs.Entry{Timestamp: now - 8 + int64(i), Level: "WARN", Source: "system", Message: fmt.Sprintf("检测失败 第%d次", i+1)})
	}
	groups, _ := mm(do(muxOf(s.logRoutes).ServeHTTP, "GET", "/api/admin/v1/logs/problems?hours=1", "")["data"])["groups"].([]any)
	if len(groups) != 1 {
		t.Fatalf("应该归成一类：%v", groups)
	}
	var got []string
	for _, x := range mm(groups[0])["samples"].([]any) {
		got = append(got, strings.TrimPrefix(fmtStr(mm(x)["message"]), "检测失败 "))
	}
	if v := strings.Join(got, " "); v != "第8次 第7次 第6次 第5次 第4次" {
		t.Errorf("最近的原文：%s", v)
	}
}
