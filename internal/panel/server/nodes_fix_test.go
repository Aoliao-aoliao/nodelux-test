package server

// 网络质量、流量、节点：数据库没读到时不说成没有；改过探测间隔、重置日以后数字还对；删节点不留东西；探针重连不掉线。

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"nodelux/internal/panel/metrics"
	"nodelux/internal/panel/nq"
	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

// withoutTable 把一张表改个名再跑 f：这段时间读不到它，和数据库断开时一样。跑完改回来。
func withoutTable(t *testing.T, s *Server, table string, f func()) {
	t.Helper()
	rename := func(from, to string) {
		t.Helper()
		_, err := s.store.DB.Exec(`ALTER TABLE ` + from + ` RENAME TO ` + to)
		mustDo(t, err)
	}
	rename(table, table+"_x")
	defer rename(table+"_x", table)
	f()
}

// 探测间隔调长过、又调回来：中间那几天本来就测得少，不能算成缺数据，一直显示「积累中」。
func TestIntervalHistory(t *testing.T) {
	s := fullServer(t)
	save := grab(s.nqAdminRoutes)["PUT /api/admin/monitor/schedule-config"]
	change := func(sec int) {
		t.Helper()
		if r := do(save, "PUT", "/", fmt.Sprintf(`{"intervalSec":%d}`, sec)); r["_status"] != 200 {
			t.Fatalf("间隔改成 %d 秒：%v", sec, r)
		}
	}
	steps := func() (list []intervalStep) {
		s.nq.GetKV("interval.log", &list)
		return
	}
	now := time.Now().Unix()
	if n := s.expectRounds()(now-86400, now); n != 1440 {
		t.Errorf("没改过间隔，一天应该测 1440 轮：%d", n)
	}
	change(60)
	if l := steps(); len(l) != 0 {
		t.Errorf("和原来一样，不用记：%v", l)
	}
	change(600)
	change(60)
	l := steps()
	if len(l) != 3 || l[0] != (intervalStep{0, 60}) || l[1].Sec != 600 || l[2].Sec != 60 || l[1].At < now || l[2].At < l[1].At {
		t.Fatalf("应该记下 60 秒改成 600 秒、又改回 60 秒：%v", l)
	}

	// 开了 3 天多，前天和昨天是 10 分钟测一次；每一轮都测到了
	today := dayStart(now)
	mustDo(t, s.nq.SetKV("interval.log", []intervalStep{{0, 60}, {today - 2*86400, 600}, {today, 60}}))
	mustDo(t, s.nq.SaveTarget(&nq.Target{ID: "w", Name: "网站", TestType: "http", Mode: "all", CreatedAt: today - 3*86400,
		ProbeConfig: map[string]any{"url": "https://example.com"}}, nil))
	tx, err := s.store.DB.Begin()
	mustDo(t, err)
	defer tx.Rollback()
	for ts := today - 3*86400; ts < now; ts += 60 {
		if ts >= today-2*86400 && ts < today && ts%600 != 0 {
			continue
		}
		_, err := tx.Exec(`INSERT INTO nq_http(tid,ts,ok,fail) VALUES('w',?,1,0)`, ts)
		mustDo(t, err)
	}
	mustDo(t, tx.Commit())
	if c, _ := s.serviceJSON(s.nq.Target("w"), false)["coverage_90d"].(float64); c < 99 {
		t.Errorf("每一轮都测到了，数据却只算齐了 %.1f%%", c)
	}

	// 太早的不用一直留着
	mustDo(t, s.nq.SetKV("interval.log", []intervalStep{{0, 60}, {now - 100*86400, 600}, {now - 95*86400, 60}}))
	s.noteInterval(60, 120, now)
	if l := steps(); len(l) != 2 || l[0].Sec != 60 || l[1] != (intervalStep{now, 120}) {
		t.Errorf("91 天以前的改动应该清掉：%v", l)
	}
	// 上一次改动没记成：最后那段按后来实际用的 600 秒算，不能还当成 60 秒
	mustDo(t, s.nq.SetKV("interval.log", []intervalStep{{0, 60}}))
	s.noteInterval(600, 120, now)
	if l := steps(); len(l) != 2 || l[0] != (intervalStep{0, 600}) || l[1] != (intervalStep{now, 120}) {
		t.Errorf("上次没记成的要补上：%v", l)
	}
}

// 网页监控的检测记录：一台节点一分钟里会测好几次，写的是检测次数，不能说成节点数。
func TestHTTPRunText(t *testing.T) {
	s := fullServer(t)
	mustDo(t, s.nq.SaveTarget(&nq.Target{ID: "w", Name: "网站", TestType: "http", Mode: "all", ProbeConfig: map[string]any{"url": "https://example.com"}}, nil))
	last := time.Now().Unix()/60*60 - 60
	for i, votes := range [][2]int{{1, 1}, {1, 0}} { // 新的在前
		_, err := s.store.DB.Exec(`INSERT INTO nq_http(tid,ts,ok,fail) VALUES('w',?,?,?)`, last-int64(i)*60, votes[0], votes[1])
		mustDo(t, err)
	}
	r := do(func(w http.ResponseWriter, r *http.Request) {
		r.SetPathValue("id", "w")
		s.apiHTTPHistory(w, r)
	}, "GET", "/?range=24h", "")
	runs, _ := mm(r["data"])["runs"].([]any)
	var names []string
	for _, x := range runs {
		names = append(names, fmt.Sprint(mm(x)["node_name"]))
	}
	if got := strings.Join(names, "，"); got != "检测 2 次（1 次正常），全部节点" {
		t.Errorf("检测记录写的是 %q", got)
	}
}

// 「服务状态」设成仅管理员：访客换成按节点查监控数据的地址，也查不到网页监控；线路不受影响，管理员照常。
func TestGuestHTTPTargets(t *testing.T) {
	e := newSecEnv(t, "public")
	web, line := e.ids["httpOpen"], e.ids["tcp"]
	seen := func(id string, who func(r *http.Request)) string { // 三个地址各查不查得到这个目标
		t.Helper()
		const node = "node_id=" + secPub
		list := e.do("GET", "/api/monitor/targets?include_external=1&"+node, "", who)
		data := e.do("GET", "/api/monitor/data?time_range=1h&target_id="+id+"&"+node, "", who)
		one := e.do("GET", "/api/network-quality/target/"+id+"?timeRange=1h&sid="+secPub, "", who)
		return fmt.Sprint(strings.Contains(list.Body.String(), id), strings.Contains(data.Body.String(), id), one.Code == 200)
	}
	const all, none = "true true true", "false false false"
	for _, c := range []struct{ mode, guest string }{{"all", all}, {"hidden", all}, {"admin", none}} {
		setPersonalization(t, e.s, map[string]any{"navigation": map[string]any{"public": map[string]any{"items": map[string]any{"service-status": c.mode}}}})
		e.s.resp.clear()
		if got := seen(web, nil); got != c.guest {
			t.Errorf("服务状态 %s，访客查网页监控：%s，应该是 %s", c.mode, got, c.guest)
		}
		if got := seen(line, nil); got != all {
			t.Errorf("服务状态 %s，访客查线路：%s", c.mode, got)
		}
		if got := seen(web, e.asAdmin); got != all {
			t.Errorf("服务状态 %s，管理员查网页监控：%s", c.mode, got)
		}
	}
}

// 网络质量的页面和接口：数据库没读到要说没读到，不能说成节点不存在、一个目标都没有；读得到以后马上恢复正常。
func TestNetworkDBDown(t *testing.T) {
	e := newSecEnv(t, "public")
	line, web := e.ids["tcp"], e.ids["httpOpen"]
	const node = `{"node_id":"` + secPub + `"}`
	bind := "/api/admin/monitor/targets/" + e.ids["tcpPrivate"] + "/nodes/bind"
	const board, batch = "/api/network-quality/nodes-overview?timeRange=1h", "/api/monitor/batch-network-summary"
	for _, c := range []struct {
		table string
		reqs  [][3]string
	}{
		{"servers", [][3]string{
			{"GET", "/api/admin/servers/" + secPub + "/isp-targets"},
			{"PUT", "/api/admin/servers/" + secPub + "/isp-targets", `{}`},
			{"POST", "/api/admin/servers/" + secPub + "/network-preference", `{}`},
			{"POST", bind, node},
			{"GET", "/api/admin/monitor/targets"},
			{"GET", "/api/admin/monitor/targets/" + line},
			{"POST", "/api/admin/monitor/targets/batch", `{"node_ids":["` + secPub + `"]}`},
			{"POST", "/api/admin/monitor/http-test", `{"probe_config":{"url":"https://example.com"}}`},
			{"GET", "/api/admin/v1/monitor/health/overview"},
			{"GET", board},
			{"GET", board + "&view=board"},
			{"GET", board + "&view=slots"},
			{"GET", board + "&view=series&sid=" + secPub},
			{"GET", "/api/network-quality/target/" + line + "?timeRange=1h&sid=" + secPub},
			{"GET", "/api/monitor/targets?node_id=" + secPub},
			{"GET", "/api/monitor/data?time_range=1h&node_id=" + secPub},
			{"POST", batch, `{"serverIds":["` + secPub + `"]}`},
			{"GET", "/api/service-status"},
			{"GET", "/api/service-status/services/" + e.ids["httpOpenKey"]},
		}},
		{"nq_m", [][3]string{
			{"GET", board},
			{"GET", board + "&view=series&sid=" + secPub},
			{"GET", board + "&view=series&sids=" + secPub},
			{"GET", "/api/network-quality/target/" + line + "?timeRange=1h&sid=" + secPub},
			{"GET", "/api/monitor/data?time_range=1h&node_id=" + secPub},
		}},
		{"nq_http", [][3]string{
			{"GET", "/api/admin/monitor/targets/" + web + "/http-history?range=24h"},
			{"GET", "/api/service-status"},
			{"GET", "/api/service-status/services/" + e.ids["httpOpenKey"] + "?range=24h"},
		}},
		{"nq_kv", [][3]string{ // 放在最后：没读到的设置，几秒内不让存
			{"GET", "/api/admin/monitor/schedule-config"},
			{"GET", "/api/admin/monitor/scheduler-settings"},
			{"GET", "/api/admin/monitor/status-page-settings"},
			{"GET", "/admin/advanced-settings/network-quality"},
			{"GET", "/api/admin/monitor/isp-display-targets"},
			{"GET", "/api/admin/servers/" + secPub + "/isp-targets"},
			{"POST", batch, `{"serverIds":["` + secPub + `"]}`},
		}},
	} {
		withoutTable(t, e.s, c.table, func() {
			for _, x := range c.reqs {
				if w := e.do(x[0], x[1], x[2], e.asAdmin); w.Code != 503 || !strings.Contains(w.Body.String(), dbDownText) {
					t.Errorf("%s 没读到时 %s %s：%d %.200s", c.table, x[0], x[1], w.Code, w.Body)
				}
			}
		})
		for _, x := range c.reqs {
			if w := e.do(x[0], x[1], x[2], e.asAdmin); w.Code != 200 {
				t.Errorf("%s 读得到以后 %s %s：%d %.200s", c.table, x[0], x[1], w.Code, w.Body)
			}
		}
	}

	// 访客的首页：少给一台，页面会当成这台没有数据，延迟丢包一直空着
	home := func() (int, string) {
		e.s.resp.clear()
		w := e.do("POST", batch, `{"serverIds":["`+secPub+`"]}`)
		return w.Code, w.Body.String()
	}
	withoutTable(t, e.s, "servers", func() {
		if code, body := home(); code != 503 {
			t.Errorf("节点没读到时访客的首页：%d %.200s", code, body)
		}
	})
	if code, body := home(); code != 200 || !strings.Contains(body, `"`+secPub+`"`) {
		t.Errorf("读得到以后访客的首页：%d %.200s", code, body)
	}

	// 真的没有的，照旧说没有
	for _, x := range []struct {
		method, path, body string
		code               int
		want               string
	}{
		{"GET", "/api/admin/servers/nope/isp-targets", "", 404, "节点不存在"},
		{"POST", "/api/admin/servers/nope/network-preference", `{}`, 404, "节点不存在"},
		{"POST", bind, `{"node_id":"nope"}`, 400, "节点不存在"},
		{"POST", "/api/admin/monitor/targets/nope/nodes/bind", node, 404, "监控目标不存在"},
		{"GET", "/api/monitor/data?node_id=nope", "", 404, "节点不存在"},
	} {
		if w := e.do(x.method, x.path, x.body, e.asAdmin); w.Code != x.code || !strings.Contains(w.Body.String(), x.want) {
			t.Errorf("%s %s：%d %.200s，应该是 %d %s", x.method, x.path, w.Code, w.Body, x.code, x.want)
		}
	}
	// 存不进去也不是目标不存在
	defer store.PauseWrites(false)
	store.PauseWrites(true)
	w := e.do("POST", bind, node, e.asAdmin)
	store.PauseWrites(false)
	if w.Code != 500 || strings.Contains(w.Body.String(), "不存在") {
		t.Errorf("加节点没存进去：%d %s", w.Code, w.Body)
	}
}

// 节点的页面和接口：数据库没读到要说没读到，不能说成节点、分组不存在，一台节点都没有，用了 0 流量。
func TestNodePagesDBDown(t *testing.T) {
	e := newSecEnv(t, "public")
	one, api, group := "/admin/servers/"+secPub, "/api/admin/v1/servers/", e.ids["group"]
	mustDo(t, e.s.store.CreateEnrollment(store.Enrollment{ID: "e1", Token: "tok-1", GroupID: "default", CreatedAt: 1}))
	for _, c := range []struct {
		table string
		reqs  [][3]string
	}{
		{"servers", [][3]string{
			{"GET", api + "overview"},
			{"GET", api + secPub + "/detail"},
			{"GET", api + secPub + "/address"},
			{"GET", api + secPub + "/network-interfaces"},
			{"GET", "/api/admin/servers/" + secPub + "/agent-config"},
			{"GET", "/api/admin/nodes/stats"},
			{"POST", one + "/edit", `{"name":"改名"}`},
			{"POST", one + "/stats"},
			{"POST", one + "/update-group", `{"group_ids":["default"]}`},
			{"POST", one + "/traffic-preview", `{}`},
			{"POST", one + "/reset-traffic-period"},
			{"POST", "/api/admin/v1/node-enrollments", `{"targetSid":"` + secPub + `"}`},
			{"GET", "/admin/autodiscovery/pending"},
			{"GET", "/admin/autodiscovery/discovered"},
			{"GET", "/admin/autodiscovery/server/" + secPub},
			{"POST", "/admin/autodiscovery/approve/" + secPub},
			{"POST", "/admin/autodiscovery/reject/" + secPub},
			{"GET", "/api/admin/v1/dashboard/timeline"},
			{"GET", "/api/admin/v1/dashboard/idle"},
			{"GET", "/api/admin/v1/dashboard/disk-forecast"},
			{"GET", "/api/groups"},
			{"GET", "/api/servers/billing"},
			{"GET", "/api/allnode_status"},
			{"GET", "/api/monitor/nodes"},
			{"GET", "/api/admin/v1/mtr/nodes"},
			{"GET", "/admin/dashboard"},
			{"GET", "/admin/servers"},
			{"GET", "/ws/stats/" + secPub},
		}},
		{"groups", [][3]string{
			{"GET", api + "overview"},
			{"GET", api + "add-context"},
			{"GET", api + secPub + "/detail"},
			{"GET", "/api/groups"},
			{"POST", one + "/edit", `{"group_ids":["` + group + `"]}`},
			{"POST", one + "/update-group", `{"group_ids":["` + group + `"]}`},
			{"POST", "/api/admin/autodiscovery/config", `{"defaultGroup":"` + group + `"}`},
		}},
		{"traffic_hourly", [][3]string{
			{"POST", one + "/traffic-preview", `{}`},
			{"POST", one + "/reset-traffic-period"},
		}},
		{"enrollments", [][3]string{
			{"GET", "/api/admin/v1/node-enrollments/e1"},
			{"GET", "/api/admin/v1/node-enrollments/e1/nodes"},
			{"DELETE", "/api/admin/v1/node-enrollments/e1"},
		}},
	} {
		withoutTable(t, e.s, c.table, func() {
			for _, x := range c.reqs {
				if w := e.do(x[0], x[1], x[2], e.asAdmin); w.Code != 503 || !strings.Contains(w.Body.String(), dbDownText) {
					t.Errorf("%s 没读到时 %s %s：%d %.200s", c.table, x[0], x[1], w.Code, w.Body)
				}
			}
			if c.table != "servers" {
				return
			}
			w := e.do("POST", api+"actions/bulk-edit", `{"sids":["`+secPub+`"],"patch":{"sshPort":2222}}`, e.asAdmin)
			if b := w.Body.String(); !strings.Contains(b, dbDownText) || strings.Contains(b, "不存在") {
				t.Errorf("批量编辑没读到节点：%d %s", w.Code, b)
			}
		})
		for _, x := range c.reqs {
			if x[0] != "GET" || strings.HasPrefix(x[1], "/ws/") {
				continue
			}
			if w := e.do(x[0], x[1], x[2], e.asAdmin); w.Code != 200 {
				t.Errorf("%s 读得到以后 %s：%d %.200s", c.table, x[1], w.Code, w.Body)
			}
		}
	}
	withoutTable(t, e.s, "settings", func() {
		if r := do(grab(e.s.autodiscoveryRoutes)["GET /api/admin/autodiscovery/config"], "GET", "/", ""); r["_status"] != 503 {
			t.Errorf("接入设置没读到，不能给默认值：%v", r)
		}
	})
	if v := getNode(t, e.s, secPub); v.Name != "公开节点" || !slices.Equal(v.GroupIDs, []string{group}) || discoveryState(v) != "approved" {
		t.Errorf("没读到的时候什么都不该改：%s %v", v.Name, v.GroupIDs)
	}
	for _, p := range []string{api + "nope/detail", api + "nope/address", "/api/admin/v1/node-enrollments/nope", "/admin/autodiscovery/pending/" + secPub} {
		if w := e.do("GET", p, "", e.asAdmin); w.Code != 404 {
			t.Errorf("真的没有的还是 404，%s：%d %.200s", p, w.Code, w.Body)
		}
	}
}

// 有数据没读出来时这次不推：开着的首页、详情页不能一下子变成没有分组、流量 0。
func TestLiveDBDown(t *testing.T) {
	s := fullServer(t)
	saveNode(t, s, &store.Server{SID: "a", Status: 1})
	v, err := s.store.Server("a")
	mustDo(t, err)
	_, err = s.store.DB.Exec(`INSERT INTO traffic_hourly(sid,ts,rx,tx) VALUES('a',?,1000,2000)`, time.Now().Truncate(time.Hour).UnixMilli())
	mustDo(t, err)
	stale := func() { // 流量 5 秒内不会再读，让它过期
		s.trafMu.Lock()
		s.trafAt = time.Time{}
		s.trafMu.Unlock()
	}
	for _, table := range []string{"servers", "groups", "merchants", "traffic_hourly"} {
		withoutTable(t, s, table, func() {
			if s.buildFrame(true, true) != nil {
				t.Errorf("%s 没读出来，首页这次不该推送", table)
			}
			if table != "servers" && s.liveNode(v, true) != nil {
				t.Errorf("%s 没读出来，详情页这次不该推送", table)
			}
		})
	}
	check := func(when string) {
		t.Helper()
		stale()
		live := s.liveNode(v, true)
		stale()
		f := s.buildFrame(true, true)
		if live == nil || f == nil {
			t.Fatalf("%s：应该照常推送", when)
		}
		home := mm(mm(f["data"])["a"])
		for page, n := range map[string]map[string]any{"首页": home, "详情页": live} {
			if got := mm(n["traffic_stats"])["used"]; fmt.Sprint(got) != "3000" {
				t.Errorf("%s：%s 的已用流量是 %v，应该是 3000", when, page, got)
			}
		}
	}
	check("读得到时")
	withoutTable(t, s, "traffic_hourly", func() { check("流量没读出来，先用上次的") })
}

// 装探针时数据库刚好读不到：说数据库暂时连不上，不能说安装授权无效，也不算输错；读到一半断了的也不能接着装。
func TestRegisterDBDown(t *testing.T) {
	s := testServer(t)
	s.agents = map[string]*agentConn{}
	mustDo(t, s.store.CreateEnrollment(store.Enrollment{ID: "e", Token: "tok", GroupID: "default", CreatedAt: 1}))
	reg := func(tok string) map[string]any {
		return do(s.agentRegister, "POST", "/", `{"registrationKey":"`+tok+`","hello":{"hostname":"h1","machineId":"m1"}}`)
	}
	for _, table := range []string{"enrollments", "groups", "settings"} {
		withoutTable(t, s, table, func() {
			for range loginMax + 2 {
				if r := reg("tok"); r["_status"] != 503 || r["message"] != dbDownText {
					t.Fatalf("%s 没读到时：%v", table, r)
				}
			}
		})
	}
	if n := count(t, s, `SELECT COUNT(*) FROM servers`); n != 0 {
		t.Errorf("没读全就多出了 %d 台节点", n)
	}
	if r := reg("tok"); r["_status"] != 200 {
		t.Errorf("读得到以后应该装得上：%v", r)
	}
	if r := reg("bad"); r["_status"] != 403 {
		t.Errorf("授权真的不对：%v", r)
	}
}

// 给某一台单独生成的安装授权只能用一次；没存成的不算用过；一键安装的可以装很多台。
func TestRegisterOnce(t *testing.T) {
	s := testServer(t)
	s.agents = map[string]*agentConn{}
	saveNode(t, s, &store.Server{SID: "a", Status: 1})
	mustDo(t, s.store.CreateEnrollment(store.Enrollment{ID: "one", Token: "one", TargetSID: "a", GroupID: "default", ExpiresAt: time.Now().Add(time.Hour).Unix()}))
	mustDo(t, s.store.CreateEnrollment(store.Enrollment{ID: "many", Token: "many", GroupID: "default"}))
	reg := func(tok, host string) any {
		return do(s.agentRegister, "POST", "/", `{"registrationKey":"`+tok+`","hello":{"hostname":"`+host+`"}}`)["_status"]
	}
	if c := reg("one", "h"); c != 200 {
		t.Fatal(c)
	}
	key := getNode(t, s, "a").APIKey
	if c := reg("one", "h"); c != 403 || getNode(t, s, "a").APIKey != key {
		t.Errorf("用过的又能用：%v", c)
	}
	if e, err := s.store.EnrollmentByID("one"); err != nil || s.enrollUsable(e) {
		t.Errorf("记录要留着给后台看是哪台连上了，但不能再用：%v", err)
	}
	if a, b := reg("many", "h1"), reg("many", "h2"); a != 200 || b != 200 {
		t.Errorf("一键安装的要能装多台：%v %v", a, b)
	}
	e := store.Enrollment{ID: "back", Token: "back", TargetSID: "a", ExpiresAt: time.Now().Add(time.Hour).Unix()}
	mustDo(t, s.store.CreateEnrollment(e))
	for i, want := range []bool{true, false} {
		if ok, err := s.store.UseEnrollment("back", time.Now().Unix()); err != nil || ok != want {
			t.Errorf("第 %d 次：%v %v", i+1, ok, err)
		}
	}
	mustDo(t, s.store.ReopenEnrollment(&e))
	if ok, _ := s.store.UseEnrollment("back", time.Now().Unix()); !ok {
		t.Error("退回去以后应该还能用")
	}
}

// 探针重连的一瞬间：旧连接收尾只能拿掉自己，不能把刚接上的新连接一起删掉，不然这台一直显示离线。
func TestDropAgentKeepsNew(t *testing.T) {
	s := testServer(t)
	s.agents = map[string]*agentConn{}
	for range 2000 {
		old, fresh := &agentConn{}, &agentConn{}
		s.setAgent("a", old)
		together(2, func(i int) {
			if i == 0 {
				s.dropAgent("a", old)
			} else {
				s.setAgent("a", fresh)
			}
		})
		if s.agent("a") != fresh {
			t.Fatal("新连接被当成旧的删掉了")
		}
	}
	now := s.agent("a")
	if s.dropAgent("a", &agentConn{}) || s.agent("a") != now {
		t.Error("不是现在这条连接，不该删")
	}
	if !s.dropAgent("a", now) || s.agent("a") != nil {
		t.Error("自己断开时应该拿掉")
	}
}

// 探针连上来时刚好读不到它的设置：断开让它过几秒再来，不能发默认的过去，指定的网卡、要测的线路会全丢。
func TestProbeConnectUnread(t *testing.T) {
	e := newSecEnv(t, "public")
	srv := httptest.NewServer(e.h)
	t.Cleanup(srv.Close)
	first := func() (string, error) { // 连上以后收到的第一条
		t.Helper()
		ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
		defer cancel()
		c, _, err := websocket.Dial(ctx, srv.URL+"/api/agent/ws", &websocket.DialOptions{HTTPHeader: http.Header{"Authorization": {"Bearer zzsecret-apikey-" + secPub}}})
		mustDo(t, err)
		defer c.CloseNow()
		_, b, err := c.Read(ctx)
		if err != nil {
			return "", err
		}
		var m protocol.Envelope
		mustDo(t, json.Unmarshal(b, &m))
		return m.T, nil
	}
	if got, err := first(); got != "config" {
		t.Fatalf("平时连上来先发设置：%q %v", got, err)
	}
	withoutTable(t, e.s, "nq_kv", func() {
		if got, err := first(); err == nil {
			t.Errorf("没读到设置，却发了 %s 过去", got)
		}
	})
	if got, err := first(); got != "config" {
		t.Errorf("读得到以后再连：%q %v", got, err)
	}
}

// 后台改了设置要发给探针时刚好读不到：先不发，不能让它停掉全部探测、换回默认的网卡。
func TestPushUnread(t *testing.T) {
	s := fullServer(t)
	s.agents = map[string]*agentConn{}
	v := &store.Server{SID: "a", Status: 1, TrafficReset: 1}
	v.SetData("device", "eth9")
	saveNode(t, s, v)
	mustDo(t, s.nq.SaveTarget(&nq.Target{Name: "线路", Host: "1.1.1.1", Port: 80, TestType: "tcping", Mode: "all"}, nil))
	got := fakeAgent(t, s, "a", "")
	t.Cleanup(func() { s.setAgent("a", nil) }) // 过一会儿的重发找不到它，就不发了
	push := func() {
		s.pushProbes("a")
		s.pushAgentConfig("a")
	}
	withoutTable(t, s, "servers", push)
	select {
	case m := <-got:
		t.Errorf("没读到节点，却发了 %s：%s", m.T, m.D)
	case <-time.After(300 * time.Millisecond):
	}
	push()
	var pc protocol.ProbeConfig
	var cf protocol.Config
	for _, x := range []struct {
		kind string
		to   any
	}{{"probes", &pc}, {"config", &cf}} {
		select {
		case m := <-got:
			if m.T != x.kind || json.Unmarshal(m.D, x.to) != nil {
				t.Fatalf("应该收到 %s：%s %s", x.kind, m.T, m.D)
			}
		case <-time.After(5 * time.Second):
			t.Fatalf("没收到 %s", x.kind)
		}
	}
	if len(pc.Tasks) != 1 || !slices.Equal(cf.Devices, []string{"eth9"}) {
		t.Errorf("读得到以后发的不对：%+v %+v", pc, cf)
	}
}

// 删节点时它的 IP 信息跟着删；以前删掉的节点留下的，清理遗留数据时一起清掉。
func TestDropNodeIPInfo(t *testing.T) {
	s := fullServer(t)
	for _, sid := range []string{"a", "b"} {
		saveNode(t, s, &store.Server{SID: sid, Status: 1, TrafficReset: 1})
	}
	for _, sid := range []string{"a", "b", "gone"} {
		mustDo(t, s.nq.SetKV("ipinfo."+sid, map[string]any{"country": "HK"}))
	}
	has := func(sid string) bool {
		var v map[string]any
		return s.nq.GetKV("ipinfo."+sid, &v)
	}
	mustDo(t, s.dropServer("a"))
	if has("a") || !has("b") {
		t.Errorf("只删这一台的：a 还在 %v，b 还在 %v", has("a"), has("b"))
	}
	hs := grab(s.orphanRoutes)
	stats := func() map[string]any {
		return mm(do(hs["POST /admin/servers/orphan-stats"], "POST", "/", `{}`)["data"])
	}
	if d := stats(); d["IP 信息"] != 1.0 || d["total"] != 1.0 {
		t.Errorf("应该统计出 1 条：%v", d)
	}
	if r := do(hs["POST /admin/servers/cleanup-orphans"], "POST", "/", `{}`); r["_status"] != 200 || mm(r["data"])["total"] != 1.0 {
		t.Errorf("清理：%v", r)
	}
	if has("gone") || !has("b") || stats()["total"] != 0.0 {
		t.Errorf("清理以后：gone 还在 %v，b 还在 %v，%v", has("gone"), has("b"), stats())
	}
	// late 是正在查的时候被删掉的；用演示数据，不真的上网查
	t.Setenv("NODELUX_DEMO", "1")
	for _, sid := range []string{"b", "late"} {
		_, err := s.ipInfo(context.Background(), sid, "203.0.113.5", sid, true)
		mustDo(t, err)
	}
	if has("late") || !has("b") {
		t.Errorf("查完时节点已经删了的不能留：late 还在 %v，b 还在 %v", has("late"), has("b"))
	}
}

// 遗留数据没删成：要说没有清理成功，不能说「已清理 0 条」；读不出来时，也不能说没有遗留数据。
func TestOrphanCleanupFail(t *testing.T) {
	s := fullServer(t)
	exec := func(q string) {
		t.Helper()
		_, err := s.store.DB.Exec(q)
		mustDo(t, err)
	}
	exec(`INSERT INTO traffic_hourly(sid,ts,rx,tx) VALUES('gone',1,1,1)`)
	exec(`INSERT INTO node_events(sid,kind,at) VALUES('gone','offline',1)`)
	hs := grab(s.orphanRoutes)
	clean := func() (any, string) {
		r := do(hs["POST /admin/servers/cleanup-orphans"], "POST", "/", `{}`)
		return r["_status"], fmt.Sprint(r["message"])
	}
	defer store.PauseWrites(false)
	store.PauseWrites(true)
	st, msg := clean()
	store.PauseWrites(false)
	if st != 500 || !strings.Contains(msg, "没有清理成功") || strings.Contains(msg, "已清理") {
		t.Errorf("一条都没删成：%v %s", st, msg)
	}
	if !s.store.IsPG() { // 只有一张表删不动：别的照样清掉，也要说还剩一部分
		exec(`CREATE TRIGGER no_del BEFORE DELETE ON node_events BEGIN SELECT RAISE(ABORT,'x'); END`)
		if st, msg := clean(); st != 500 || !strings.Contains(msg, "已清理 1 条，还有一部分") {
			t.Errorf("只删成一部分：%v %s", st, msg)
		}
		exec(`DROP TRIGGER no_del`)
		// 访问记录删不动：分享链接也先留着，不然认不出这些记录是谁的，以后再也清不掉
		exec(`INSERT INTO share_tokens(id,sid,token,created_at,expires_at) VALUES('t1','gone','tok',1,1)`)
		exec(`INSERT INTO share_access_logs(token_id,accessed_at) VALUES('t1',1)`)
		exec(`CREATE TRIGGER no_log BEFORE DELETE ON share_access_logs BEGIN SELECT RAISE(ABORT,'x'); END`)
		if st, msg := clean(); st != 500 || count(t, s, `SELECT COUNT(*) FROM share_tokens WHERE sid='gone'`) != 1 {
			t.Errorf("访问记录没删成：%v %s", st, msg)
		}
		exec(`DROP TRIGGER no_log`)
	}
	if st, msg := clean(); st != 200 {
		t.Errorf("能删的时候：%v %s", st, msg)
	}
	if n := count(t, s, `SELECT (SELECT COUNT(*) FROM traffic_hourly WHERE sid='gone')+(SELECT COUNT(*) FROM node_events WHERE sid='gone')
		+(SELECT COUNT(*) FROM share_tokens WHERE sid='gone')+(SELECT COUNT(*) FROM share_access_logs WHERE token_id='t1')`); n != 0 {
		t.Errorf("还剩 %d 条", n)
	}
	mustDo(t, s.store.DB.Close())
	if r := do(hs["POST /admin/servers/orphan-stats"], "POST", "/", `{}`); r["_status"] != 503 {
		t.Errorf("没读出来，不能说没有遗留数据：%v", r)
	}
}

// 校准过流量、重置过当期基线以后，在同一个周期里改重置日：已用量接着原来的数字走，编辑页的预览也一样，改回去也不变。
func TestCalibrationResetDay(t *testing.T) {
	s := fullServer(t)
	const gb = int64(1) << 30
	now := time.Now().In(tzCN)
	ago := func(days int) time.Time { return now.AddDate(0, 0, -days) }
	far, near := ago(10).Day(), ago(6).Day() // 两个重置日：本周期从 10 天前、6 天前开始
	put := func(days int, n int64) {
		t.Helper()
		_, err := s.store.DB.Exec(`INSERT INTO traffic_hourly(sid,ts,rx,tx) VALUES('a',?,?,0)`, ago(days).Truncate(time.Hour).UnixMilli(), n*gb)
		mustDo(t, err)
	}
	put(8, 40)
	put(5, 10)
	put(2, 7) // 校准、重置都在 4 天前，那时用了 50 GB
	for _, c := range []struct {
		name string
		data map[string]any
		used int64
	}{
		{"校准成 100 GB", map[string]any{"traffic_calibration_value": 100 * gb, "traffic_calibration_date": ago(4).Unix(), "traffic_calibration_base": 50 * gb}, 107},
		{"重置当期基线", map[string]any{"traffic_reset": map[string]any{"at": ago(4).Unix(), "in": 50 * gb, "out": 0}}, 7},
	} {
		v := &store.Server{SID: "a", Status: 1, TrafficReset: far}
		for k, x := range c.data {
			v.SetData(k, x)
		}
		saveNode(t, s, v)
		check := func(when string, v *store.Server) {
			t.Helper()
			if u := s.trafficUsed(v, time.Now()); u != c.used*gb {
				t.Errorf("%s，%s：已用 %.1f GB，应该是 %d GB", c.name, when, float64(u)/float64(gb), c.used)
			}
		}
		edit := func(day int) *store.Server {
			t.Helper()
			v, msg := editForm(t, s, "a", fmt.Sprintf(`{"traffic_reset_day":%d}`, day))
			if msg != "" || v.TrafficReset != day {
				t.Fatalf("重置日改成 %d：%d %s", day, v.TrafficReset, msg)
			}
			return v
		}
		check("没改", getNode(t, s, "a"))
		check("预览", s.previewServer(getNode(t, s, "a"), map[string]any{"resetDay": float64(near)}))
		check("改了重置日", edit(near))
		check("又改回来", edit(far))
		withoutTable(t, s, "traffic_hourly", func() {
			if _, msg := editForm(t, s, "a", fmt.Sprintf(`{"traffic_reset_day":%d}`, near)); msg != dbDownText {
				t.Errorf("%s，没读到用量就不能存：%q", c.name, msg)
			}
		})
		if v := getNode(t, s, "a"); v.TrafficReset != far {
			t.Errorf("%s，没读到用量却存了重置日 %d", c.name, v.TrafficReset)
		}
	}
}

// 流量周期跟着账单、又校准过的：手动续费续的不是整期时，周期换了起点，已用量要接着原来的数字走。
func TestRenewKeepsUsage(t *testing.T) {
	e := newSecEnv(t, "public")
	s := e.s
	const gb = int64(1) << 30
	now := time.Now().In(tzCN)
	for days, n := range map[int]int64{60: 380, 30: 100, 2: 7} { // 校准在 10 天前，那时这一期用了 480 GB
		e.exec(`INSERT INTO traffic_hourly(sid,ts,rx,tx) VALUES('q',?,?,0)`, now.AddDate(0, 0, -days).Truncate(time.Hour).UnixMilli(), n*gb)
	}
	v := &store.Server{SID: "q", Status: 1, TrafficReset: 1, ExpireTime: now.AddDate(0, 0, 20).Unix()} // 按季付，这一期从 70 天前开始
	v.SetData("billing", map[string]any{"cycle": "quarterly"})
	v.SetData("traffic", map[string]any{"cycleSource": "billing"})
	v.SetData("traffic_calibration_value", 500*gb)
	v.SetData("traffic_calibration_date", now.AddDate(0, 0, -10).Unix())
	v.SetData("traffic_calibration_base", 480*gb)
	saveNode(t, s, v)
	check := func(when string) {
		t.Helper()
		if u := s.trafficUsed(getNode(t, s, "q"), time.Now()); u != 507*gb {
			t.Errorf("%s：已用 %.1f GB，应该是 507 GB", when, float64(u)/float64(gb))
		}
	}
	renew := func(period string, want int) {
		t.Helper()
		if w := e.do("POST", "/api/admin/servers/q/renew", `{"period":"`+period+`"}`, e.asAdmin); w.Code != want {
			t.Errorf("续费 %s：%d %s", period, w.Code, w.Body)
		}
	}
	check("没续费")
	renew("3m", 200)
	check("续了一整期")
	renew("1m", 200) // 这一期变成从 40 天前开始
	check("续了一个月")
	exp := getNode(t, s, "q").ExpireTime
	withoutTable(t, s, "traffic_hourly", func() { renew("1m", 503) })
	if x := getNode(t, s, "q").ExpireTime; x != exp {
		t.Errorf("没读到用量却续了费：%d → %d", exp, x)
	}
	check("没续成")
}

// 控制台「在线状态」：现在不在线、这段时间也一点数据都没有的节点要单独数出来；没读到数据时不能当成没有数据。
func TestUnknownHosts(t *testing.T) {
	s := fullServer(t)
	now := time.Now().Truncate(time.Minute)
	for _, sid := range []string{"on", "down", "blank"} {
		saveNode(t, s, &store.Server{SID: sid, Status: 1, CreatedAt: 1})
	}
	s.hub.Update("on", protocol.Stat{}, 2000)
	addRows(t, s, "metrics_m", "on", now.Add(-3*time.Hour), now, time.Minute)
	addRows(t, s, "metrics_m", "down", now.Add(-3*time.Hour), now.Add(-2*time.Hour), time.Minute)
	m := mm(mm(do(s.apiDashboardTimeline, "GET", "/?range=7d", "")["data"])["summary"])
	for k, want := range map[string]float64{"totalHosts": 3, "currentOnlineHosts": 1, "currentOfflineHosts": 2, "currentUnknownHosts": 1} {
		if m[k] != want {
			t.Errorf("%s 是 %v，应该是 %v", k, m[k], want)
		}
	}
	withoutTable(t, s, "metrics_m", func() {
		if r := do(s.apiDashboardTimeline, "GET", "/?range=7d", ""); r["_status"] != 503 {
			t.Errorf("没读到在线数据：%v", r)
		}
	})
}

// 硬盘预测要点数和时长两样都够了才开始：各差多少都告诉页面，不然点数满了还在积累，看不出在等什么。
func TestDiskReadyHours(t *testing.T) {
	const hour = int64(3600 * 1000)
	now := time.Now().UnixMilli()
	for _, c := range []struct {
		points, hours int
		ready         bool
	}{{0, 0, false}, {3, 2, false}, {30, 29, false}, {60, 59, true}} {
		var pts []metrics.DiskPoint
		for i := range c.points {
			pts = append(pts, metrics.DiskPoint{T: now - int64(c.points-1-i)*hour, Used: int64(50 + i), Total: 1000, Avail: int64(950 - i)})
		}
		r, _ := diskForecast("a", "a", "/", pts, now)["readyAfter"].(map[string]any)
		if c.ready {
			if r != nil {
				t.Errorf("%d 个点、%d 小时已经够了：%v", c.points, c.hours, r)
			}
			continue
		}
		if r["currentPoints"] != c.points || r["requiredPoints"] != 6 || r["currentHours"] != c.hours || r["requiredHours"] != 48 {
			t.Errorf("%d 个点、%d 小时：%v", c.points, c.hours, r)
		}
	}
}
