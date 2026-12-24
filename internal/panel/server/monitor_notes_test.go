package server

import (
	"net/http"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"

	"nodelux/internal/panel/nq"
	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

// grab 把一组接口收进表里，按「方法 路径」取用。
func grab(routes ...func(func(string, http.HandlerFunc))) map[string]http.HandlerFunc {
	hs := map[string]http.HandlerFunc{}
	for _, f := range routes {
		f(func(p string, h http.HandlerFunc) { hs[p] = h })
	}
	return hs
}

// 一台节点同时在两个分组里：路由覆盖明细两个都写出来，搜哪个都搜得到。
func TestRouteNodesAllGroups(t *testing.T) {
	s := testServer(t)
	g, err := s.store.AddGroup("亚太")
	mustDo(t, err)
	saveNode(t, s, &store.Server{SID: "a", Name: "东京机", Status: 1, GroupIDs: []string{"default", g.ID}})
	saveNode(t, s, &store.Server{SID: "b", Name: "香港机", Status: 1, GroupIDs: []string{"default"}})
	nodes := grab(s.mtrStubRoutes)["GET /api/admin/v1/mtr/nodes"]
	for find, want := range map[string]string{"亚太": "东京机=默认分组、亚太", "默认": "东京机=默认分组、亚太 香港机=默认分组", "香港": "香港机=默认分组", "没有的": ""} {
		got := []string{}
		for _, x := range mm(do(nodes, "GET", "/?search="+url.QueryEscape(find), "")["data"])["items"].([]any) {
			got = append(got, mm(x)["name"].(string)+"="+strings.Join(strs(mm(x)["groupNames"]), "、"))
		}
		slices.Sort(got)
		if strings.Join(got, " ") != want {
			t.Errorf("搜「%s」：%v，应该是 %s", find, got, want)
		}
	}
}

// 路由没测成的原因要写给管理员看：节点表、方案、计划、待测列表都有，访客那份没有；测成后清掉。
func TestRouteFailReason(t *testing.T) {
	s := testServer(t)
	s.agents = map[string]*agentConn{"a": {}}
	saveNode(t, s, &store.Server{SID: "a", Status: 1, AgentVersion: "0.4.0"})
	v := getNode(t, s, "a")
	p := &mtrPolicy{ID: "p", Name: "方案", Targets: []polTarget{{Host: "1.1.1.1", AddressFamily: "auto"}}, IntervalType: "daily", Enabled: true, Scope: polScope{Mode: "all"}}
	mustDo(t, s.saveMTRPolicies([]*mtrPolicy{p}))
	s.saveMTRSchedules("a", []*mtrSchedule{{ID: "s1", TargetHost: "1.1.1.1", AddressFamily: "auto", IntervalType: "daily", Enabled: true, PolicyID: "p", PolicyEnabled: true}})
	nodes := grab(s.mtrStubRoutes)["GET /api/admin/v1/mtr/nodes"]

	look := func() (plan, node, pol, pend map[string]any) {
		t.Helper()
		sc := s.mtrSchedules("a")
		it := mm(mm(do(nodes, "GET", "/", "")["data"])["items"].([]any)[0])
		return mm(s.scheduleView("a", sc[0])["lastOutcome"]), it, s.policyView(p, map[string][]*mtrSchedule{"a": sc}, []*store.Server{v}),
			s.mtrBoard(v, "schedule", "", false)["pendingTargets"].([]map[string]any)[0]
	}
	attn := func(node map[string]any) bool { return slices.Contains(strs(node["attentionReasons"]), "agent_error") }

	plan, node, pol, pend := look()
	if plan["reason"] != "no_result" || attn(node) || pol["failReason"] != nil || pol["targetHealth"].(map[string]string)["1.1.1.1|auto"] != "noResult" || pend["reason"] != "" {
		t.Errorf("还没测过、节点也正常，不该说失败：%v %v %v %v", plan, node, pol, pend)
	}

	s.scheduleDone("a", "s1", false, "路由检测需要以 root 运行探针")
	plan, node, pol, pend = look()
	why, _ := plan["reason"].(string)
	if plan["lastOutcome"] != "failed" || !strings.Contains(why, "用 root 重装") {
		t.Errorf("计划要写明没测成和怎么办：%v", plan)
	}
	if x := mm(node["resultSummary"]); !attn(node) || x["lastOutcome"] != "failed" || x["reason"] != why {
		t.Errorf("节点表要写明原因：%v", node)
	}
	if pol["failReason"] != why || pol["healthSummary"].(map[string]int)["err"] != 1 || pol["targetHealth"].(map[string]string)["1.1.1.1|auto"] != "err" {
		t.Errorf("方案列表要写明原因：%v", pol)
	}
	if pend["reason"] != why {
		t.Errorf("节点详情要写明原因：%v", pend)
	}
	if _, has := s.mtrBoard(v, "schedule", "", true)["pendingTargets"].([]map[string]any)[0]["reason"]; has {
		t.Error("原因只写给管理员看")
	}

	s.scheduleDone("a", "s1", true, "")
	if plan, node, pol, pend = look(); plan["reason"] != "no_result" || attn(node) || pol["failReason"] != nil || pend["reason"] != "" {
		t.Errorf("测成后要清掉：%v %v %v %v", plan, node, pol, pend)
	}
	delete(s.agents, "a")
	if _, _, _, pend = look(); pend["reason"] != "节点离线" {
		t.Errorf("一次都没测过、节点又离线：%v", pend)
	}
	sc := s.mtrSchedules("a")
	sc[0].Enabled = false
	s.saveMTRSchedules("a", sc)
	if _, _, _, pend = look(); pend["reason"] != "计划已暂停" {
		t.Errorf("计划停用时：%v", pend)
	}
}

// 路由方案：Windows 不算进台数，全是 Windows 时不保存；没排上的写明几个、为什么；按分组的方案加进分组外的节点，要先说会变成固定名单。
func TestRoutePolicyNotes(t *testing.T) {
	s := testServer(t)
	saveNode(t, s, &store.Server{SID: "a", Status: 1, GroupIDs: []string{"g"}})
	saveNode(t, s, &store.Server{SID: "b", Status: 1})
	saveNode(t, s, &store.Server{SID: "w", Status: 1, Platform: "windows", GroupIDs: []string{"g"}})
	hs := grab(s.mtrPolicyRoutes)
	create, bind := hs["POST /api/admin/v1/mtr/policies"], hs["POST /api/admin/v1/mtr/policies/actions/bind-nodes"]
	body := func(host, scope string) string {
		return `{"targets":[{"host":"` + host + `","addressFamily":"auto"}],"scope":` + scope + `}`
	}
	post := func(host, scope string) map[string]any {
		t.Helper()
		r := do(create, "POST", "/", body(host, scope))
		if r["_status"] != 200 {
			t.Fatalf("保存方案失败：%v", r)
		}
		return mm(r["data"])
	}

	win := `{"mode":"sids","sids":["w"]}`
	if d := mm(do(create, "POST", "/?dryRun=true", body("1.1.1.1", win))["data"]); d["matchedNodeCount"] != 0.0 || d["windowsNodeCount"] != 1.0 {
		t.Errorf("预览要写明选中的是 Windows：%v", d)
	}
	if r := do(create, "POST", "/", body("1.1.1.1", win)); r["_status"] != 400 || r["errorCode"] != "WINDOWS_ONLY" || len(s.mtrPolicies()) != 0 {
		t.Errorf("全是 Windows 时不能保存：%v", r)
	}

	d := post("1.1.1.1", `{"mode":"dynamic","groupIds":["g"]}`)
	id := fmtStr(d["id"])
	if d["matchedNodeCount"] != 1.0 || d["windowsNodeCount"] != 1.0 || d["willSkip"] != 0.0 || d["capacityWarning"] != nil {
		t.Errorf("Windows 不算进台数，全排上了就不提跳过：%v", d)
	}
	add := func(sids, more string) map[string]any {
		return do(bind, "POST", "/", `{"policyIds":["`+id+`"],"sids":[`+sids+`],"mode":"add"`+more+`}`)
	}
	fixed := func(r map[string]any) any { return mm(mm(r["data"])["results"].([]any)[0])["becomesFixed"] }
	if r := add(`"b"`, `,"dryRun":true`); fixed(r) != true || s.mtrPolicies()[0].Scope.Mode != "dynamic" || len(s.mtrSchedules("b")) != 0 {
		t.Errorf("加入前先说会变成固定名单，这时还不能动数据：%v", r)
	}
	if r := add(`"a"`, `,"dryRun":true`); fixed(r) != false {
		t.Errorf("本来就在分组里的，不会变：%v", r)
	}
	if r := add(`"w"`, ""); r["errorCode"] != "WINDOWS_ONLY" {
		t.Errorf("只选了 Windows 不能加入：%v", r)
	}
	if r := add(`"b","w"`, ""); mm(r["data"])["windowsNodeCount"] != 1.0 || mm(r["data"])["nodeCount"] != 1.0 || s.mtrPolicies()[0].Scope.Mode != "sids" || len(s.mtrSchedules("w")) != 0 {
		t.Errorf("Windows 不加入，别的照常加：%v", r)
	}

	d = post("1.1.1.1", `{"mode":"all"}`) // 两台都已经有相同目标的计划
	if msg := fmtStr(mm(d["capacityWarning"])["message"]); d["willSkip"] != 2.0 || mm(d["sync"])["skipped"] != 2.0 || !strings.HasPrefix(msg, "2 个被跳过") {
		t.Errorf("没排上的要写明：%v", d)
	}
}

// 流媒体定时检测：离线的这一轮不算跑过，连回来后补一次；黑名单里的不测。
func TestUnlockDue(t *testing.T) {
	s := testServer(t)
	s.agents = map[string]*agentConn{"black": {}}
	now := time.Now()
	plan := &unlockPlan{Groups: []string{"ai"}, Enabled: true, CronExpr: "* * * * *", SavedAt: now.Add(-time.Hour).Unix()}
	mustDo(t, s.store.SetSetting("unlock.plans", map[string]*unlockPlan{"a": plan, "black": plan}))
	mustDo(t, s.store.SetSetting("unlock.blacklist", map[string]bool{"black": true}))
	ran := func() int64 {
		last := map[string]int64{}
		_, err := s.store.GetSetting("unlock.last_sched", &last)
		mustDo(t, err)
		return last["a"]
	}
	if d := s.unlockDue(now); len(d) != 0 || ran() != 0 {
		t.Errorf("离线时不测，也不能记成测过：%v %d", d, ran())
	}
	s.agents["a"] = &agentConn{}
	if d := s.unlockDue(now); !slices.Equal(d, []string{"a"}) || ran() != now.Unix() {
		t.Errorf("连回来后要补测：%v %d", d, ran())
	}
	if d := s.unlockDue(now); len(d) != 0 {
		t.Errorf("同一轮只测一次：%v", d)
	}
	mustDo(t, s.store.SetSetting("unlock.last_sched", map[string]int64{"a": now.Add(240 * time.Hour).Unix()}))
	if d := s.unlockDue(now); !slices.Equal(d, []string{"a"}) || ran() != now.Unix() {
		t.Errorf("系统时间跳到 10 天后又改回来，要接着测：%v %d", d, ran())
	}
}

// 路由监控到点了没有：平时按间隔；没测成的提前补测；系统时间跳到将来又改回来的，不能等到那一天。
func TestRouteScheduleDue(t *testing.T) {
	now := time.Now().Unix()
	for _, x := range []struct {
		name string
		sc   mtrSchedule
		want bool
	}{
		{"没测过", mtrSchedule{}, true},
		{"半小时前测过", mtrSchedule{LastRunAt: now - 1800}, false},
		{"一小时前测过", mtrSchedule{LastRunAt: now - 3600}, true},
		{"没测成，到补测的时间了", mtrSchedule{LastRunAt: now - 400, RetryAt: now - 1}, true},
		{"没测成，还没到补测的时间", mtrSchedule{LastRunAt: now - 100, RetryAt: now + 200}, false},
		{"刚刚手动测过", mtrSchedule{LastRunAt: now + 2}, false},
		{"记在 10 天后", mtrSchedule{LastRunAt: now + 10*86400}, true},
	} {
		x.sc.Enabled, x.sc.IntervalType = true, "hourly"
		if got := x.sc.due(now); got != x.want {
			t.Errorf("%s：该测 %v，应为 %v", x.name, got, x.want)
		}
		if x.sc.Enabled = false; x.sc.due(now) {
			t.Errorf("%s：停用了不该测", x.name)
		}
	}
}

// 状态页没有结果时写清原因：监测节点离线、刚建好还没测、管理员暂停了，三种说法不一样。
func TestStatusPageReason(t *testing.T) {
	s := fullServer(t)
	saveNode(t, s, &store.Server{SID: "a", Status: 1})
	add := func(name string) *nq.Target {
		x := &nq.Target{Name: name, TestType: "http", Mode: "all", ProbeConfig: map[string]any{"publicStatusEnabled": true, "url": "https://example.com"}}
		mustDo(t, s.nq.SaveTarget(x, nil))
		return x
	}
	check := func(title string, labels ...string) {
		t.Helper()
		d := mm(do(s.apiServiceStatus, "GET", "/", "")["data"])
		if o := mm(d["overall"]); o["state"] != "unknown" || o["title"] != title {
			t.Errorf("总的状态应该是「%s」：%v", title, o)
		}
		for i, x := range d["services"].([]any) {
			if m := mm(x); m["state"] != "unknown" || m["state_label"] != labels[i] {
				t.Errorf("第 %d 个服务应该是「%s」：%v %v", i+1, labels[i], m["state"], m["state_label"])
			}
		}
	}
	web := add("官网")
	check("监测节点离线", "监测节点离线")
	s.hub.Update("a", protocol.Stat{}, 2000)
	check("暂无数据", "暂无数据")
	web.ProbeConfig["enabled"] = false
	mustDo(t, s.nq.SaveTarget(web, nil))
	check("已暂停监测", "已暂停监测")
	add("博客")
	check("暂无数据", "已暂停监测", "暂无数据")
}

// 有节点完全不通时，平均丢包再低也不能显示「正常」。
func TestTargetPartlyDown(t *testing.T) {
	s := fullServer(t)
	x := &nq.Target{Name: "tcp", Host: "example.com", Port: 443, TestType: "tcping", Mode: "all"}
	mustDo(t, s.nq.SaveTarget(x, nil))
	now, ms := time.Now().Unix(), 20.0
	report := func(sid string, recv int) {
		if recv > 0 {
			s.nq.Ingest(sid, protocol.ProbeReport{Round: now, Results: []protocol.ProbeResult{{ID: x.ID, At: now, Sent: 4, Recv: recv, Avg: &ms}}}, false)
			return
		}
		s.nq.Ingest(sid, protocol.ProbeReport{Round: now, Results: []protocol.ProbeResult{{ID: x.ID, At: now, Sent: 4, FailureKind: "timeout", Error: "连接超时"}}}, false)
	}
	for _, c := range "abcdefghijklmnopqrstuvwxyz" {
		saveNode(t, s, &store.Server{SID: string(c), Status: 1})
		s.hub.Update(string(c), protocol.Stat{}, 2000)
		report(string(c), 4)
	}
	if m := s.targetJSON(x, false); m["display_text"] != "正常" || m["result_status"] != "online" {
		t.Errorf("都通：%v %v", m["display_text"], m["result_status"])
	}
	report("z", 0)
	if m := s.targetJSON(x, false); m["display_text"] != "部分异常" || m["result_status"] != "warning" || m["display_message"] != "1 台节点完全不通" {
		t.Errorf("26 台里有 1 台不通：%v %v %v", m["display_text"], m["result_status"], m["display_message"])
	}
	for i, c := range "abcdefghijklmnopqrstuvwxyz" { // 一半的节点丢 25%：直接写平均丢了多少
		report(string(c), 4-i%2)
	}
	if m := s.targetJSON(x, false); m["display_text"] != "丢包 12.5%" || m["result_status"] != "warning" || m["display_message"] != "最近一轮平均丢包 12.5%" {
		t.Errorf("一半的节点丢包：%v %v %v", m["display_text"], m["result_status"], m["display_message"])
	}
}

// 「连续失败时通知」「线路变更时通知」由哪条规则发：规则停用了、把它排除了，都要写出来。
func TestAlertOwners(t *testing.T) {
	s := testServer(t)
	s.ensureBuiltinRules()
	change := func(key string, f func(r map[string]any)) {
		t.Helper()
		for _, r := range s.loadRules() {
			if builtinKey(r) == key {
				f(r)
				mustDo(t, s.saveRule(r))
				return
			}
		}
		t.Fatalf("没有内置规则 %s", key)
	}
	own := func(id string) map[string]any { return mm(s.serviceAlertOwner(id)) }
	if o := own("x"); o["name"] != "服务异常" || o["enabled"] != true || o["excluded"] != false || o["failureMinutes"] != 5.0 {
		t.Errorf("默认归内置规则管：%v", o)
	}
	change("service-status", func(r map[string]any) {
		r["enabled"] = false
		mm(r["scope_json"])["excludeTargetIds"] = []any{"x"}
	})
	if o := own("x"); o["enabled"] != false || o["excluded"] != true || own("y")["excluded"] != false {
		t.Errorf("停用、排除要写出来：%v %v", o, own("y"))
	}
	mustDo(t, s.saveRule(newRule("官网专用", "service-status", "", map[string]any{"targetIds": []any{"x"}}, map[string]any{},
		map[string]any{"params": map[string]any{"failureMinutes": 2}}, map[string]any{}, defActions(), true)))
	if o := own("x"); o["name"] != "官网专用" || o["enabled"] != true || o["excluded"] != false || o["failureMinutes"] != 2.0 || own("y")["name"] != "服务异常" {
		t.Errorf("单独设了规则的归那条管，别的不变：%v %v", o, own("y"))
	}

	p := &mtrPolicy{Scope: polScope{Mode: "all"}}
	nodes := []*store.Server{{SID: "a", Status: 1}, {SID: "b", Status: 1}, {SID: "w", Status: 1, Platform: "windows"}}
	if o := mm(s.routeAlertOwner(p, nodes)); o["name"] != "线路变更" || o["enabled"] != true || o["excludedCount"] != 0 {
		t.Errorf("线路变更默认归内置规则管：%v", o)
	}
	change("route-policy", func(r map[string]any) { r["enabled"], mm(r["scope_json"])["excludeSids"] = false, []any{"b", "w"} })
	if o := mm(s.routeAlertOwner(p, nodes)); o["enabled"] != false || o["excludedCount"] != 1 {
		t.Errorf("规则停用、排除了 1 台要写出来：%v", o)
	}
}

// 「监控设置」里开关状态页入口：打开之前是「仅管理员」的，关掉要恢复成仅管理员，不能变成知道地址就能看。
func TestStatusNavSwitch(t *testing.T) {
	s := persServer(t)
	hs := grab(s.nqAdminRoutes)
	put, get := hs["PUT /api/admin/monitor/status-page-settings"], hs["GET /api/admin/monitor/status-page-settings"]
	mode := func() any { return mm(do(get, "GET", "/", "")["data"])["service_status_nav_mode"] }
	for _, was := range []string{"admin", "hidden"} {
		setPersonalization(t, s, map[string]any{"navigation": map[string]any{"public": map[string]any{"items": map[string]any{"service-status": was}}}})
		if r := do(put, "PUT", "/", `{"service_status_show_in_home_nav":false,"service_status_page_mode":"standalone"}`); r["_status"] != 200 || mode() != was {
			t.Errorf("没动入口开关，可见范围不能变：%v %v", mode(), r)
		}
		if do(put, "PUT", "/", `{"service_status_show_in_home_nav":true}`); mode() != "all" {
			t.Errorf("打开后所有人可见：%v", mode())
		}
		if do(put, "PUT", "/", `{"service_status_show_in_home_nav":false}`); mode() != was {
			t.Errorf("关掉后要恢复成 %s：%v", was, mode())
		}
	}
}

// 小时数据保留得不够长时，30 天的图前面是空的，要告诉页面。
func TestBoardRetention(t *testing.T) {
	s := fullServer(t)
	keep := nq.KeepDays(nq.GranH)
	t.Cleanup(func() { nq.SetKeep(map[string]int{nq.GranH.Name: keep}) })
	full := func(rng string) any {
		return mm(do(s.apiNQOverview, "GET", "/?view=board&timeRange="+rng, "")["data"])["peakSupported"]
	}
	nq.SetKeep(map[string]int{nq.GranH.Name: 32})
	if full("7d") != true || full("30d") != true {
		t.Errorf("保留 32 天，都够：%v %v", full("7d"), full("30d"))
	}
	nq.SetKeep(map[string]int{nq.GranH.Name: 7})
	if full("7d") != true || full("30d") != false {
		t.Errorf("只保留 7 天，30 天的不够：%v %v", full("7d"), full("30d"))
	}
}
