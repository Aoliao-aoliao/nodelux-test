package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"nodelux/internal/panel/nq"
	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

func do(h http.HandlerFunc, method, path, body string) map[string]any {
	w := httptest.NewRecorder()
	h(w, httptest.NewRequest(method, path, strings.NewReader(body)))
	var out map[string]any
	_ = json.Unmarshal(w.Body.Bytes(), &out)
	out["_status"] = w.Code
	return out
}

func TestPairHost6(t *testing.T) {
	for in, want := range map[string]string{
		"8.8.8.8": "2001:4860:4860::8888", "1.1.1.1": "2606:4700:4700::1111", "bj-ct-v4.ip.zstaticcdn.com": "bj-ct-v6.ip.zstaticcdn.com",
		"203.0.113.9": "", "example.com": "example.com", "[2606:4700::1]": "[2606:4700::1]",
	} {
		if got := pairHost6(in); got != want {
			t.Errorf("%s → %q，应该是 %q", in, got, want)
		}
	}
}

// 双栈：新建时配一条 IPv6，改成单栈时删掉，换节点时一起换；老数据里抄错的 IPv6 地址启动时改正。
func TestDualTargets(t *testing.T) {
	s := fullServer(t)
	saveNode(t, s, &store.Server{SID: "a", Status: 1})
	r := do(s.apiTargetCreate, "POST", "/", `{"name":"谷歌","host":"8.8.8.8","port":443,"test_type":"tcping","address_family":"dual"}`)
	if r["success"] != true {
		t.Fatalf("新建失败：%v", r)
	}
	id := mm(r["data"])["id"].(string)
	pair := func() *nq.Target {
		for _, x := range s.nq.Targets() {
			if x.DualParentID == id {
				return x
			}
		}
		return nil
	}
	p := pair()
	if p == nil || p.Host != "2001:4860:4860::8888" || p.AddressFamily != "ipv6" || targetName(p) != "谷歌 · IPv6" {
		t.Fatalf("IPv6 那条不对：%+v", p)
	}
	put := func(body string) map[string]any {
		return do(func(w http.ResponseWriter, r *http.Request) { r.SetPathValue("id", id); s.apiTargetUpdate(w, r) }, "PUT", "/", body)
	}
	if put(`{"name":"谷歌","test_type":"tcping","mode":"specific","node_ids":["a"]}`); pair() == nil || len(s.nq.Bindings(pair().ID)) != 1 || s.nq.Target(id).AddressFamily != "ipv4" {
		t.Error("只改节点时，双栈不该被拆开，两条的节点要一致")
	}
	bad := *pair()
	bad.Host = "8.8.8.8"
	if err := s.nq.SaveTarget(&bad, nil); err != nil {
		t.Fatal(err)
	}
	if s.fixDualHosts(); pair().Host != "2001:4860:4860::8888" {
		t.Errorf("抄错的地址没改正：%s", pair().Host)
	}
	if put(`{"name":"谷歌","test_type":"tcping","address_family":"ipv4"}`); pair() != nil {
		t.Error("改成仅 IPv4 后，IPv6 那条应该删掉")
	}
	if r := put(`{"name":"x","host":"203.0.113.9","test_type":"tcping","address_family":"dual"}`); r["_status"] != 400 {
		t.Errorf("只有 IPv4 的地址不能选双栈：%v", r)
	}
}

// 把节点本身加为监控目标：没填地址的用探针报上来的公网 IP，都没有的单独列出来。
func TestTargetsFromNodes(t *testing.T) {
	s := fullServer(t)
	saveNode(t, s, &store.Server{SID: "tn-a", Name: "甲", Host: "203.0.113.1", Status: 1, GroupIDs: []string{"g1"}})
	saveNode(t, s, &store.Server{SID: "tn-b", Name: "乙", Status: 1, GroupIDs: []string{"g1"}})
	saveNode(t, s, &store.Server{SID: "tn-c", Name: "丙", Host: "203.0.113.3", Status: 1, GroupIDs: []string{"g2"}})
	sum := func(body string) map[string]any {
		return mm(mm(do(s.apiTargetBatch, "POST", "/", body)["data"])["summary"])
	}
	if x := sum(`{"node_ids":["tn-a","tn-b"],"test_type":"tcping","port":22}`); x["created"] != 1.0 || x["failed"] != 1.0 || x["total"] != 2.0 {
		t.Errorf("按节点添加：%v", x)
	}
	ts := s.nq.Targets()
	if len(ts) != 1 || ts[0].Host != "203.0.113.1" || ts[0].Port != 22 || ts[0].Name != "甲" || ts[0].Mode != "all" {
		t.Fatalf("目标不对：%+v", ts)
	}
	if x := sum(`{"group_id":"g2","test_type":"ping"}`); x["created"] != 1.0 {
		t.Errorf("按分组添加：%v", x)
	}
	if x := sum(`{"node_ids":["tn-a"],"test_type":"tcping","port":22}`); x["skipped"] != 1.0 {
		t.Errorf("重复的应该跳过：%v", x)
	}
}

func TestTargetHidesSecrets(t *testing.T) {
	s := fullServer(t)
	r := do(s.apiTargetCreate, "POST", "/", `{"name":"站","test_type":"http","probe_config":{"url":"https://example.com/a","headers":{"Authorization":"Bearer abc","X-A":"1"},"body":"pw=1"}}`)
	b, _ := json.Marshal(r)
	pc := mm(mm(r["data"])["probe_config"])
	if strings.Contains(string(b), "Bearer abc") || strings.Contains(string(b), "pw=1") || pc["bodySet"] != true || len(pc["headerHints"].([]any)) != 2 {
		t.Errorf("请求头和请求体的内容不该返回：%s", b)
	}
	if h := mm(s.nq.Targets()[0].ProbeConfig["headers"]); h["Authorization"] != "Bearer abc" {
		t.Error("保存的内容不能丢")
	}
}

// 删除目标：三网展示目标和节点默认目标里不留下它。
func TestDropTargetCleans(t *testing.T) {
	s := fullServer(t)
	id := mm(do(s.apiTargetCreate, "POST", "/", `{"name":"电信","host":"example.com","port":80,"test_type":"tcping"}`)["data"])["id"].(string)
	cfg := s.ispConfig()
	cfg.Global = map[string][]string{"telecom": {id}}
	_ = s.nq.SetKV("isp", cfg)
	_ = s.nq.SetKV("nodePref", map[string]any{"a": map[string]any{"targetId": id}})
	if err := s.dropTarget(id); err != nil {
		t.Fatal(err)
	}
	if len(s.ispConfig().Global["telecom"]) != 0 || s.netPrefs()["a"].TargetID != "" {
		t.Errorf("还留着：%v %v", s.ispConfig().Global, s.netPrefs())
	}
}

func setPersonalization(t *testing.T, s *Server, p map[string]any) {
	t.Helper()
	if err := s.store.SetSetting("personalization", p); err != nil {
		t.Fatal(err)
	}
	reset := func() { persMu.Lock(); persCache = nil; persMu.Unlock() }
	reset()
	t.Cleanup(reset)
}

// 设为「仅管理员」的内容：访客、拿着分享链接的访客都读不到数据；「隐藏入口」的直链还能看。
func TestAdminOnlyContent(t *testing.T) {
	s := fullServer(t)
	saveNode(t, s, &store.Server{SID: "a", Status: 1})
	setPersonalization(t, s, map[string]any{"navigation": map[string]any{
		"public": map[string]any{"items": map[string]any{"network-quality": "admin", "showcase": "admin", "service-status": "hidden"}},
		"node":   map[string]any{"items": map[string]any{"ip-info": "admin", "network-quality": "admin", "mtr-monitor": "hidden"}}}})
	gate := s.accessGate(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(204) }))
	c := s.accessConf()
	for _, mode := range []string{"public", "passphrase"} {
		c.Mode = mode
		if err := s.saveAccess(c); err != nil {
			t.Fatal(err)
		}
		q := "?"
		if mode == "passphrase" {
			tk, _ := s.createShare("a", 3600, "")
			q = "?share_token=" + tk.Token + "&"
		}
		for p, want := range map[string]bool{
			"/api/servers/a/ip-info": false, "/api/servers/a/streaming-unlock": false, "/api/monitor/data": false, "/api/monitor/targets": false,
			"/api/servers/a/mtr/snapshots/board": true, "/api/servers/a/history": true,
		} {
			w := httptest.NewRecorder()
			gate.ServeHTTP(w, httptest.NewRequest("GET", p+q+"node_id=a", nil))
			if got := w.Code == 204; got != want {
				t.Errorf("%s 模式访问 %s：%v，应该是 %v", mode, p, got, want)
			}
		}
	}
	for p, want := range map[string]bool{"/network-quality": true, "/theme/orbit": true, "/service-status": false, "/": false, "/api/allnode_status": false} {
		if got := s.adminOnly(p); got != want {
			t.Errorf("%s 仅管理员：%v，应该是 %v", p, got, want)
		}
	}
}

// 「网络质量」只给管理员看时，访客在首页只拿到平均值：不带线路名、逐条数值和回程线路，也拿不到全站的线路清单。
func TestHomeHidesLines(t *testing.T) {
	s := persServer(t)
	saveNode(t, s, &store.Server{SID: "a", Status: 1})
	now, results, ids := time.Now().Unix(), []protocol.ProbeResult{}, []string{}
	for i, name := range []string{"上海电信", "北京联通"} {
		x := &nq.Target{Name: name, Host: name + ".example.com", Port: 80 + i, TestType: "tcping", Mode: "all"}
		mustDo(t, s.nq.SaveTarget(x, nil))
		ms := float64(100 * (i + 1))
		ids, results = append(ids, x.ID), append(results, protocol.ProbeResult{ID: x.ID, At: now, Sent: 4, Recv: 4, Avg: &ms})
	}
	s.nq.Ingest("a", protocol.ProbeReport{Round: now, Results: results}, false)
	home := func() (map[string]any, string) {
		r := do(s.apiBatchNetworkSummary, "POST", "/", `{"serverIds":["a"],"isp":true,"ispTrend":true}`)
		b, _ := json.Marshal(r)
		return mm(mm(r["data"])["a"]), string(b)
	}
	lines := func(body string) bool {
		return strings.Contains(body, "上海电信") || strings.Contains(body, "北京联通") || strings.Contains(body, ids[0]) || strings.Contains(body, ids[1])
	}
	r := httptest.NewRequest("GET", "/", nil)
	site := func() any { return mm(mm(s.publicBootstrap(r)["preferences"])["site"])["home.network"] }
	d, body := home()
	if !lines(body) || len(d["targetStatuses"].([]any)) != 2 || len(mm(d["isps"])) != 2 {
		t.Fatalf("所有人可见时应该有明细：%s", body)
	}
	open := mm(d["current"])
	setPersonalization(t, s, map[string]any{"viewSettings": map[string]any{"defaultNetwork": "isp"},
		"navigation": map[string]any{"public": map[string]any{"items": map[string]any{"network-quality": "admin"}}}})
	d, body = home()
	cur := mm(d["current"])
	if lines(body) || len(d["targetStatuses"].([]any)) != 0 || len(mm(d["isps"])) != 0 {
		t.Errorf("访客不该拿到线路明细：%s", body)
	}
	if cur["latencyMs"] != 150.0 || cur["latencyMs"] != open["latencyMs"] || cur["packetLossPct"] != 0.0 || len(d["trend24h"].([]any)) == 0 || mm(d["scope"])["targetName"] != "全部目标" {
		t.Errorf("平均延迟、丢包和走势要照常给：%s", body)
	}
	if got := site(); got != "aggregate" {
		t.Errorf("拿不到三网明细时，访客首页要按综合显示：%v", got)
	}
	mustDo(t, s.nq.SetKV("nodePref", map[string]any{"a": map[string]any{"targetId": ids[1]}}))
	if d, body = home(); lines(body) || mm(d["current"])["latencyMs"] != 200.0 || mm(d["scope"])["targetName"] != nil {
		t.Errorf("指定了默认目标时，只给数字，不说是哪一条：%s", body)
	}
	if x := do(s.apiMonitorTargets, "GET", "/", ""); x["_status"] != 403 {
		t.Errorf("访客不该拿到全站的线路清单：%v", x)
	}
	setPersonalization(t, s, map[string]any{"navigation": map[string]any{"public": map[string]any{"items": map[string]any{"network-quality": "hidden"}}}})
	if _, body = home(); !lines(body) || do(s.apiMonitorTargets, "GET", "/", "")["_status"] != 200 {
		t.Errorf("只是隐藏入口时，直链本来就能看，明细照常给：%s", body)
	}
}

func TestSkipSlots(t *testing.T) {
	v := func(xs ...any) []any { return xs }
	at := func(step int64, n int) (ts []int64) {
		for i := range n {
			ts = append(ts, 1000+int64(i)*step)
		}
		return
	}
	always := func(sec int64) func(int64) int64 { return func(int64) int64 { return sec } }
	if got := skipSlots(v(1.0, nil, nil, 1.0, nil, nil, nil, nil, nil, 1.0), at(60, 10), 60, always(180)); len(got) != 2 || got[0] != 1 || got[1] != 2 {
		t.Errorf("只跳过两次探测之间的空格，真断线的不跳：%v", got)
	}
	if got := skipSlots(v(1.0, nil, 1.0), at(300, 3), 300, always(60)); got != nil {
		t.Errorf("探测间隔比一格短，不用跳：%v", got)
	}
	// 间隔从 3 分钟改成了 1 分钟：改之前那段隔两格一个点，要连起来；改之后空着的是真断线
	was := func(ts int64) int64 {
		if ts < 1000+6*60 {
			return 180
		}
		return 60
	}
	if got := skipSlots(v(1.0, nil, nil, 1.0, nil, nil, 1.0, 1.0, nil, 1.0), at(60, 10), 60, was); fmt.Sprint(got) != "[1 2 4 5]" {
		t.Errorf("改过间隔：改之前那段要连起来，改之后的空格是真断线：%v", got)
	}
}

// 改过探测间隔：每个时刻按当时的间隔算。
func TestIntervalAt(t *testing.T) {
	s := fullServer(t)
	if got := s.intervalAt()(time.Now().Unix()); got != s.nq.Interval() {
		t.Errorf("没改过：%d", got)
	}
	now := time.Now().Unix()
	mustDo(t, s.nq.SetKV("interval.log", []intervalStep{{0, 600}, {now - 7200, 300}, {now - 3600, 1}}))
	at := s.intervalAt()
	if a, b, c := at(now-9000), at(now-5000), at(now-10); a != 600 || b != 300 || c != s.nq.Interval() {
		t.Errorf("三段应该是 600、300、现在的 %d：%d %d %d", s.nq.Interval(), a, b, c)
	}
}

// 首页的数字：延迟取近 1 小时，丢包取上一个完整小时；没有历史时用最近一次的。
func TestHourNow(t *testing.T) {
	f := func(v float64) *float64 { return &v }
	l := &nq.Latest{Avg: f(200), Sent: 4, Recv: 3}
	if lat, loss := hourNow(nil, l); *lat != 200 || loss != 25 {
		t.Errorf("没有历史：%v %v", *lat, loss)
	}
	if lat, loss := hourNow(&nq.HourStat{}, l); *lat != 200 || loss != 25 {
		t.Errorf("历史是空的：%v %v", *lat, loss)
	}
}

// 定时路由检测没测成：5、10、15 分钟后各补一次，原因记在计划上；测成了就清零。
func TestScheduleRetry(t *testing.T) {
	s := testServer(t)
	s.saveMTRSchedules("a", []*mtrSchedule{{ID: "s1", TargetHost: "1.1.1.1", Enabled: true, IntervalType: "daily"}})
	now := time.Now().Unix()
	get := func() *mtrSchedule { return s.mtrSchedules("a")[0] }
	s.markScheduleRun("a", "s1", now)
	for i, want := range []int64{300, 600, 900} {
		s.scheduleDone("a", "s1", false, "连不上")
		if sc := get(); sc.Fails != i+1 || sc.RetryAt < now+want || sc.RetryAt > now+want+5 || sc.LastError != "连不上" {
			t.Fatalf("第 %d 次失败：%+v", i+1, sc)
		}
		s.markScheduleRun("a", "s1", now)
	}
	if s.scheduleDone("a", "s1", false, "连不上"); get().RetryAt != 0 {
		t.Error("补测 3 次还不行，就等下一个周期")
	}
	if s.retryRoutes("a", now); get().RetryAt != 0 {
		t.Error("刚测过不到 5 分钟，探针重连时不用再测")
	}
	if s.retryRoutes("a", now+600); get().RetryAt != now+600 {
		t.Error("探针重新连上，上次没测成的要马上再测")
	}
	if s.scheduleDone("a", "s1", true, ""); get().Fails != 0 || get().LastError != "" {
		t.Error("测成了要清零")
	}
	if s.retryRoutes("a", now+6000); get().RetryAt != 0 {
		t.Error("上次测成了，探针重连时不用再测")
	}
	if _, err := s.store.DB.Exec(`INSERT INTO agent_tasks(id,sid,kind,params,status,source,created_at,started_at,expire_at) VALUES('t','a','mtr','{"scheduleId":"s1"}','running','schedule',?,?,?)`,
		now-200, now-200, now-10); err != nil {
		t.Fatal(err)
	}
	if s.expireSchedules(now); get().Fails != 1 || get().LastError == "" || count(t, s, `SELECT count(*) FROM agent_tasks WHERE status='expired'`) != 1 {
		t.Errorf("没有回音的检测要按失败处理：%+v", get())
	}
}

// 路由变更写成记录，30 天内的次数能按方案统计。
func TestRouteChangeRecords(t *testing.T) {
	s := testServer(t)
	saveNode(t, s, &store.Server{SID: "a", Status: 1})
	x := []map[string]any{{"asn": "AS1"}, {"asn": "AS2"}}
	y := []map[string]any{{"asn": "AS1"}, {"asn": "AS3"}}
	for _, h := range [][]map[string]any{x, y, y, y} {
		s.routeChecked("a", "sch:1", mtrTaskParams{Host: "1.2.3.4", ScheduleID: "1"}, h, nil, 0)
	}
	list := s.mtrChanges("a", "sch:1", false)
	if len(list) != 1 || s.changeCounts(time.Now().Unix() - 60)["a|sch:1"] != 1 {
		t.Fatalf("应该有 1 次变更：%v", list)
	}
}

// 恢复默认：给整块或什么都不给，整块恢复；只给一部分，就只恢复那部分。
func TestPersonalizationReset(t *testing.T) {
	s := fullServer(t)
	var err error
	if s.persDefaultsRaw, err = os.ReadFile("../../../web/templates/personalization-defaults.json"); err != nil {
		t.Fatal(err)
	}
	setPersonalization(t, s, map[string]any{})
	save := func(p map[string]any, reset bool) map[string]any {
		cur, msg := s.savePers(p, reset)
		if msg != "" {
			t.Fatal(msg)
		}
		return cur
	}
	save(map[string]any{"branding": map[string]any{"brandColor": "#123abc"}, "navigation": map[string]any{"node": map[string]any{"items": map[string]any{"ip-info": "admin"}}}}, false)
	if c := save(map[string]any{"branding": map[string]any{}, "navigation": map[string]any{"scrollBehavior": "fixed"}}, true); mm(c["branding"])["brandColor"] == "#123abc" ||
		mm(mm(mm(c["navigation"])["node"])["items"])["ip-info"] != "admin" {
		t.Errorf("品牌色要恢复，导航里的权限要保留：%v %v", c["branding"], c["navigation"])
	}
}

// 反向代理说访客用的是 HTTPS 时，开着「强制 HTTPS」也不能再跳转；Traefik 转发实时连接时写的是 wss，跳了就连不上。
func TestForceHTTPSBehindProxy(t *testing.T) {
	old := httpSecCur.Load()
	httpSecCur.Store(&httpSec{ForceHTTPS: true})
	t.Cleanup(func() { httpSecCur.Store(old) })
	for _, c := range []struct {
		from, proto string
		jump        bool
	}{
		{"172.18.0.1:5000", "https", false},
		{"172.18.0.1:5000", "wss", false},
		{"172.18.0.1:5000", "http", true},
		{"172.18.0.1:5000", "ws", true},
		{"172.18.0.1:5000", "", true},
		{"203.0.113.9:5000", "wss", true}, // 不是反向代理转来的，自己写的头不算
	} {
		r := httptest.NewRequest("GET", "/ws/stats", nil)
		r.RemoteAddr = c.from
		if c.proto != "" {
			r.Header.Set("X-Forwarded-Proto", c.proto)
		}
		if got := applyHTTPSec(httptest.NewRecorder(), r); got != c.jump {
			t.Errorf("%s %q：跳转=%v", c.from, c.proto, got)
		}
	}
}
