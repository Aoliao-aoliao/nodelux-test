package server

import (
	"cmp"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"strings"
	"syscall"
	"testing"
	"time"

	"nodelux/internal/panel/nq"
	"nodelux/internal/panel/store"
)

// loseConn 断开面板到 PostgreSQL 的连接，和数据库重启、连接池回收时一样：紧接着的那次查询会失败，再下一次自动用新连接。
func loseConn(t *testing.T, s *Server) func() {
	if s.store.Kind != store.KindPG {
		t.Skip("只有 PostgreSQL 会断开连接")
	}
	p, _ := store.ActivePG(s.store.Dir)
	db, err := store.OpenPGRaw(p, false)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return func() {
		if _, err := db.Exec(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()`); err != nil {
			t.Fatal(err)
		}
		time.Sleep(100 * time.Millisecond)
	}
}

// 连接断开后紧接着改一台节点的设置：读不到原来的内容时，不能拿空的写回去，把别的节点的冲掉。
func TestSettingsSurviveConnLoss(t *testing.T) {
	s := fullServer(t)
	lose := loseConn(t, s)
	s.saveMTRSchedules("a", []*mtrSchedule{{ID: "1", TargetHost: "1.1.1.1"}})
	s.setPassiveListen("a", 1000)
	s.markSynced("a", true)
	s.updateExecInfo("a", func(x *execInfo) { x.State = "off" })
	lose()
	s.saveMTRSchedules("b", []*mtrSchedule{{ID: "2", TargetHost: "1.1.1.1"}})
	lose()
	s.setPassiveListen("b", 2000)
	lose()
	s.markSynced("b", true)
	lose()
	s.updateExecInfo("b", func(x *execInfo) { x.State = "on" })
	if len(s.mtrSchedules("a")) != 1 {
		t.Error("节点 a 的路由检测计划没了")
	}
	if s.passiveListen()["a"] != 1000 {
		t.Error("节点 a 的被动端口没了")
	}
	if s.webdavSynced()["a"] == 0 {
		t.Error("备份 a 的「已同步」没了")
	}
	if s.execInfo("a").State != "off" {
		t.Error("节点 a 的远程命令开关记录没了")
	}
}

// 数据库连不上时：不能说成没登录，也不能告诉访客一台节点都没有（开着的首页会一下子清空）。
func TestDBDownAnswers(t *testing.T) {
	s := fullServer(t)
	saveNode(t, s, &store.Server{SID: "a", Status: 1})
	now := time.Now()
	if err := s.store.CreateSession(store.Session{ID: "raw", CSRF: "x", CreatedAt: now.Unix(), ExpiresAt: now.Add(time.Hour).Unix()}, "", ""); err != nil {
		t.Fatal(err)
	}
	h := s.requireAdmin(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { ok(w, nil) }))
	admin := func(w http.ResponseWriter, r *http.Request) {
		r.AddCookie(&http.Cookie{Name: sessionCookie, Value: "raw"})
		h.ServeHTTP(w, r)
	}
	if r := do(admin, "GET", "/x", ""); r["_status"] != 200 {
		t.Fatalf("登录着应该能用：%v", r)
	}
	if r := do(s.apiAllNodeStatus, "GET", "/api/allnode_status", ""); r["_status"] != 200 || len(mm(r["data"])) != 1 {
		t.Fatalf("应有 1 台节点：%v", r)
	}
	s.accessConf() // 访问设置平时一直记在内存里
	s.store.DB.Close()
	if r := do(admin, "GET", "/x", ""); r["_status"] != 503 || r["errorCode"] != "AUTH_UNAVAILABLE" {
		t.Errorf("后台接口：%v", r)
	}
	if r := do(s.apiAllNodeStatus, "GET", "/api/allnode_status", ""); r["_status"] != 503 || r["errorCode"] != "DB_READ_FAILED" {
		t.Errorf("首页数据：%v", r)
	}
	if s.buildFrame(false, true) != nil {
		t.Error("读不到节点时不应推送空的列表")
	}
	mc := &mcpCaller{Groups: map[string]bool{}}
	for _, g := range mcpToolGroup {
		mc.Groups[g] = true
	}
	for name, a := range map[string]map[string]any{"status": nil, "servers": nil, "server": {"sid": "a"}, "groups": nil, "load_ranking": nil,
		"run_command": {"sid": "a", "command": "id"}} { // 不能告诉 AI 一台都没有、这台不存在
		if out, err := s.mcpCallOp(t.Context(), mc, name, a); err == nil || err.Error() != dbDownText {
			t.Errorf("远程 MCP 的 %s：%v %v", name, out, err)
		}
	}
	full := s.Handler()
	for _, c := range [][3]string{
		{"GET", "/admin/servers", "后台页面"},
		{"GET", "/stats/a/", "节点详情页"},
		{"GET", "/api/stats/a/detail", "节点详情数据"},
		{"POST", "/api/auth/refresh", "确认登录还在不在"},
	} {
		r := httptest.NewRequest(c[0], c[1], nil)
		r.AddCookie(&http.Cookie{Name: sessionCookie, Value: "raw"})
		w := httptest.NewRecorder()
		full.ServeHTTP(w, r)
		if w.Code != 503 {
			t.Errorf("%s：%d %s %.200s", c[2], w.Code, w.Header().Get("Location"), w.Body)
		}
	}
	// 站点设成私有时，登录着的站长打开首页也不能跳去登录页
	accMu.Lock()
	accCache = &accessConf{Mode: "private", Secret: "x"}
	accMu.Unlock()
	r := httptest.NewRequest("GET", "/", nil)
	r.Header.Set("Accept", "text/html")
	r.AddCookie(&http.Cookie{Name: sessionCookie, Value: "raw"})
	w := httptest.NewRecorder()
	full.ServeHTTP(w, r)
	if w.Code != 503 || !strings.Contains(w.Body.String(), "正在自动重试") {
		t.Errorf("私有站点的首页：%d %s", w.Code, w.Header().Get("Location"))
	}
}

// 演示站：数据库刚好读不到时，不知道是不是演示访客，不能当成站长放行。
func TestDemoGateDBDown(t *testing.T) {
	t.Setenv("NODELUX_DEMO", "1")
	s := fullServer(t)
	now := time.Now()
	if err := s.store.CreateSession(store.Session{ID: "raw", CSRF: "x", CreatedAt: now.Unix(), ExpiresAt: now.Add(time.Hour).Unix(), Demo: true}, "", ""); err != nil {
		t.Fatal(err)
	}
	passed := 0
	gate := s.demoGate(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { passed++; ok(w, nil) }))
	call := func(method, path string) int {
		r := httptest.NewRequest(method, path, nil)
		r.AddCookie(&http.Cookie{Name: sessionCookie, Value: "raw"})
		w := httptest.NewRecorder()
		gate.ServeHTTP(w, r)
		return w.Code
	}
	if c := call("POST", "/api/admin/v1/servers"); c != 403 || passed != 0 {
		t.Fatalf("演示访客不能改东西：%d，放行 %d 次", c, passed)
	}
	s.store.DB.Close()
	for _, m := range []string{"POST", "GET"} {
		if c := call(m, "/api/admin/v1/servers"); c != 503 || passed != 0 {
			t.Errorf("数据库读不到时 %s：%d，放行 %d 次", m, c, passed)
		}
	}
	if c := call("GET", "/_nlx/app.js"); c != 200 {
		t.Errorf("网页自身的文件不受影响：%d", c)
	}
}

// 写不进数据库时（硬盘满了、正在切换数据库），撤销、删除要说没成功，不能让人以为分享链接、通行密钥已经没用了。
func TestWriteFailNotSuccess(t *testing.T) {
	s := fullServer(t)
	saveNode(t, s, &store.Server{SID: "a", Status: 1})
	now := time.Now()
	for _, id := range []string{"raw", "other"} {
		if err := s.store.CreateSession(store.Session{ID: id, CSRF: "x", CreatedAt: now.Unix(), ExpiresAt: now.Add(time.Hour).Unix()}, "", ""); err != nil {
			t.Fatal(err)
		}
	}
	h := s.Handler()
	call := func(method, path, body string) map[string]any {
		return do(func(w http.ResponseWriter, r *http.Request) {
			r.Header.Set("Origin", "http://"+r.Host)
			r.Header.Set("X-CSRF-Token", "x")
			r.AddCookie(&http.Cookie{Name: sessionCookie, Value: "raw"})
			h.ServeHTTP(w, r)
		}, method, path, body)
	}
	share, msg := s.createShare("a", 3600, "")
	rule := newRule("x", "metric", "", map[string]any{}, map[string]any{}, map[string]any{}, map[string]any{}, defActions(), true)
	if err := errors.Join(
		s.savePasskeys(passkeyStore{UserID: "u", Creds: []passkeyCred{{ID: "pk1", Name: "x"}, {ID: "pk2", Name: "y"}}}),
		s.inboundSave(&inboundEP{ID: "in1", Name: "x", Kind: "webhook", Source: "json", Enabled: true}),
		s.saveRule(rule),
		s.store.SetSetting("billing.history", []histItem{{SID: "x"}, {SID: "y"}}),
	); err != nil || msg != "" {
		t.Fatal(err, msg)
	}
	s.saveMTRSchedules("a", []*mtrSchedule{{ID: "s1", TargetHost: "1.1.1.1", AddressFamily: "auto", IntervalType: "daily", MtrCount: 10, Enabled: true}})
	group, err1 := s.store.AddGroup("g")
	merchant, err2 := s.store.AddMerchant(store.Merchant{Name: "m"})
	target := &nq.Target{Name: "t", Host: "1.1.1.1", Port: 80, TestType: "tcping", Mode: "all"}
	if err := errors.Join(err1, err2, s.nq.SaveTarget(target, nil)); err != nil {
		t.Fatal(err)
	}
	s.setRollout("a", &rollout{Target: "https://x", Status: "failed"})
	shop := fmt.Sprintf("/admin/merchants/%d", merchant)
	other := ""
	list, _ := mm(call("GET", "/api/admin/v1/security/sessions", "")["data"])["sessions"].([]any)
	for _, x := range list {
		if mm(x)["current"] != true {
			other = fmt.Sprint(mm(x)["sessionId"])
		}
	}
	defer store.PauseWrites(false)
	for _, c := range [][3]string{
		{"POST", "/api/admin/v1/stats-share-tokens/" + share.ID + "/actions/revoke", ""},
		{"POST", "/api/admin/v1/security/sessions/" + other + "/revoke", ""},
		{"DELETE", "/api/admin/v1/node-enrollments/x", ""},
		{"PATCH", "/api/admin/v1/auth/passkeys/pk1", `{"name":"z"}`},
		{"DELETE", "/api/admin/v1/auth/passkeys/pk1", ""},
		{"DELETE", "/api/admin/v1/servers/a/ssh-credentials", ""},
		{"DELETE", "/api/admin/v1/notification/inbound/endpoints/in1", ""},
		{"DELETE", "/api/admin/v1/notification/alert-rules/" + fmt.Sprint(rule["id"]), ""},
		{"DELETE", "/api/admin/billing-report/history/x", ""},
		{"POST", "/api/admin/billing-report/history/clear-deleted", ""},
		{"POST", "/api/admin/v1/servers/a/mtr/schedules", `{"targetHost":"8.8.8.8","addressFamily":"auto","intervalType":"daily","mtrCount":10}`},
		{"PUT", "/api/admin/v1/servers/a/mtr/schedules/s1", `{"enabled":false}`},
		{"PUT", "/api/admin/v1/servers/a/mtr/default-target", `{"targetHost":"1.1.1.1"}`},
		{"POST", "/api/admin/v1/mtr/schedules/batch", `{"action":"enable","sids":["a"]}`},
		{"DELETE", "/api/admin/v1/servers/a/mtr/schedules/s1", ""},
		{"POST", "/api/admin/streaming-unlock/plans", `{"ids":["a"],"plan":{"groups":["ai"],"enabled":true,"cronExpr":"0 3 * * *"}}`},
		{"PATCH", "/api/admin/streaming-unlock/enabled", `{"ids":["a"],"enabled":false}`},
		{"PATCH", "/api/admin/streaming-unlock/blacklist", `{"changes":[{"sid":"a","excluded":true}]}`},
		{"POST", "/admin/groups/" + group.ID + "/edit", `{"name":"g2"}`},
		{"POST", "/admin/groups/" + group.ID + "/del", ""},
		{"POST", shop + "/edit", `{"name":"m2"}`},
		{"POST", shop + "/del", ""},
		{"PUT", "/api/admin/packages/dev-mode", `{"enabled":false}`},
		{"POST", "/api/admin/monitor/schemes", `{"ids":["` + target.ID + `"],"rename":"改名","update":[{"id":"` + target.ID + `"}]}`},
		{"POST", "/api/admin/monitor/targets/batch-delete", `{"ids":["` + target.ID + `"]}`},
		{"POST", "/api/admin/servers/a/report-server-rollout/cancel", ""},
		{"POST", "/admin/servers/a/agent-exec/disable", ""},
		{"POST", "/admin/servers/a/agent-exec/cancel", ""},
	} {
		store.PauseWrites(true)
		r := call(c[0], c[1], c[2])
		store.PauseWrites(false)
		if r["_status"] != 500 || r["success"] == true {
			t.Errorf("没写进去却说成功 %s %s：%v", c[0], c[1], r)
		}
		if r := call(c[0], c[1], c[2]); r["_status"] != 200 || r["success"] != true {
			t.Errorf("能写时应该成功 %s %s：%v", c[0], c[1], r)
		}
	}
}

// 数据库读不到时，远程 MCP 客户端、节点、登录页看到的要是「暂时连不上」，不能是令牌失效、密钥无效、登录码不对：
// 客户端看到令牌失效会丢掉授权，得有人去浏览器里重新点一遍。
func TestDBDownCredentials(t *testing.T) {
	s := fullServer(t)
	saveNode(t, s, &store.Server{SID: "a", Status: 1})
	h := s.Handler()
	now := time.Now().UnixMilli()
	const tok, oa = mcpTokenPrefix + "t", oauthAccessPre + "t"
	if err := errors.Join(
		s.saveAdminAuth(&AdminAuth{PasswordHash: hashPassword("pass-123")}),
		s.store.SetSetting(settingMCP, mcpSettings{Enabled: true}),
		s.store.SetSetting(settingMCPTokens, []mcpToken{{ID: "t1", Name: "x", Hash: mcpHash(tok), CreatedAt: now}}),
		s.oauthSave(oauthData{Grants: []oauthGrant{{ID: "g1", ClientID: "c1", ClientName: "x", AccessHash: mcpHash(oa), AccessExp: now + 3600000, RefreshHash: mcpHash("r0"), CreatedAt: now}}}),
	); err != nil {
		t.Fatal(err)
	}
	call := func(path, bearer, typ, body string) map[string]any {
		return do(func(w http.ResponseWriter, r *http.Request) {
			r.Header.Set("Origin", "http://"+r.Host)
			r.Header.Set("Content-Type", typ)
			if bearer != "" {
				r.Header.Set("Authorization", "Bearer "+bearer)
			}
			if path == "" {
				s.agentWS(w, r)
				return
			}
			h.ServeHTTP(w, r)
		}, "POST", cmp.Or(path, "/ws"), body)
	}
	const js, form, ping = "application/json", "application/x-www-form-urlencoded", `{"jsonrpc":"2.0","id":1,"method":"ping"}`
	for _, b := range []string{tok, oa} {
		if r := call("/mcp", b, js, ping); r["_status"] != 200 {
			t.Fatalf("令牌本来能用：%v", r)
		}
	}
	s.accessConf()
	s.store.DB.Close()
	if m := s.loginView()["mode"]; m != "form" {
		t.Errorf("设过密码，登录页却是 %v", m)
	}
	w := httptest.NewRecorder()
	if h.ServeHTTP(w, httptest.NewRequest("GET", "/my-login", nil)); w.Code != 503 {
		t.Errorf("自己设的登录入口：%d", w.Code)
	}
	for _, c := range []struct{ name, path, bearer, typ, body string }{
		{"MCP 令牌", "/mcp", tok, js, ping},
		{"MCP 浏览器授权", "/mcp", oa, js, ping},
		{"MCP 换新令牌", "/oauth/token", "", form, "grant_type=refresh_token&client_id=c1&refresh_token=r0"},
		{"节点连接", "", "key-a", js, ""},
		{"密码登录", "/login", "", js, `{"originalPassword":"pass-123"}`},
		{"登录码", "/login/first-code", "", js, `{"code":"AAAA-BBBB"}`},
	} {
		if r := call(c.path, c.bearer, c.typ, c.body); r["_status"] != 503 || r["error"] == "invalid_grant" {
			t.Errorf("%s：%v", c.name, r)
		}
	}
}

// 一键收回：读不到登录列表时，那一项要说没成功。
func TestRevokeAllReadFail(t *testing.T) {
	s := fullServer(t)
	m := http.NewServeMux()
	s.accessRoutes(m, func(p string, h http.HandlerFunc) { m.HandleFunc(p, h) })
	run := func() any {
		list, _ := mm(do(m.ServeHTTP, "POST", "/api/admin/v1/security/revoke-all", `{"Items":["sessions"]}`)["data"])["items"].([]any)
		if len(list) != 1 {
			t.Fatalf("应有一项结果：%v", list)
		}
		return mm(list[0])["ok"]
	}
	if run() != true {
		t.Fatal("平时应该成功")
	}
	if _, err := s.store.DB.Exec(`ALTER TABLE sessions RENAME TO sessions_x`); err != nil {
		t.Fatal(err)
	}
	if run() != false {
		t.Error("读不到登录列表，却说已收回")
	}
}

// 硬盘满了存不进去时直接说是硬盘满了，腾出空间后马上恢复正常。PostgreSQL 的用真的小硬盘测。
func TestDiskFullText(t *testing.T) {
	s := fullServer(t)
	if s.store.IsPG() {
		t.Skip("只针对 SQLite")
	}
	saveNode(t, s, &store.Server{SID: "a", Status: 1})
	m := mux4(s)
	host := `{"targetHost":"` + strings.Repeat("a", 200) + `.example"}`
	save := func() map[string]any {
		return do(m.ServeHTTP, "PUT", "/api/admin/v1/servers/a/mtr/default-target", host)
	}
	limit := func(n int) {
		if _, err := s.store.DB.Exec(fmt.Sprintf(`PRAGMA max_page_count=%d`, n)); err != nil {
			t.Fatal(err)
		}
	}
	var pages int
	if err := s.store.DB.QueryRow(`PRAGMA page_count`).Scan(&pages); err != nil {
		t.Fatal(err)
	}
	const why = "面板所在的硬盘满了"
	// 写文件的地方不够，只说这一次，不当成数据库也存不进去
	if got := saveText("保存失败", &fs.PathError{Op: "write", Path: "x", Err: syscall.ENOSPC}); !strings.Contains(got, why) || saveText("保存失败") != "保存失败" {
		t.Errorf("写文件：%q，之后 %q", got, saveText("保存失败"))
	}
	limit(pages)
	for n, i := 3000, 0; n > 0; n /= 2 { // 把剩下的零碎空间也占满
		for ; s.store.SetSetting(fmt.Sprintf("zz%06d", i), strings.Repeat("a", n)) == nil; i++ {
		}
	}
	if r := save(); r["_status"] != 500 || !strings.Contains(fmt.Sprint(r["message"]), why) {
		t.Errorf("硬盘满了：%v", r)
	}
	msg := ""
	for i := 0; i < 100 && msg == ""; i++ { // 不走 fail 的回复；表里原有的空位要先占满
		_, msg = s.createShare("a", 3600, strings.Repeat("备", 100))
	}
	if !strings.Contains(msg, why) {
		t.Errorf("建分享链接：%q", msg)
	}
	limit(1 << 20)
	if r := save(); r["_status"] != 200 {
		t.Errorf("腾出空间以后：%v", r)
	}
}

// 大文件先写到临时目录，那里满了要说硬盘满了，不能说成文件太大。
func TestUploadFail(t *testing.T) {
	for _, c := range []struct {
		err    error
		status int
		want   string
	}{
		{&fs.PathError{Op: "write", Path: "x", Err: syscall.ENOSPC}, 500, "面板所在的硬盘满了"},
		{&http.MaxBytesError{Limit: 1}, 400, "文件不能超过"},
	} {
		w := httptest.NewRecorder()
		uploadFail(w, c.err, "FILE_TOO_LARGE", "文件不能超过 100 MB")
		if w.Code != c.status || !strings.Contains(w.Body.String(), c.want) {
			t.Errorf("%v：%d %s", c.err, w.Code, w.Body)
		}
	}
}

// 同一秒里建的监控分组，改名以后先后不能变（PostgreSQL 里改过的行会挪到后面）。
func TestRegionOrder(t *testing.T) {
	s := fullServer(t)
	for _, id := range []string{"c", "a", "b"} {
		if err := s.nq.SaveRegion(&nq.Region{ID: id, Name: id, CreatedAt: 1}); err != nil {
			t.Fatal(err)
		}
	}
	names := func() (out string) {
		for _, r := range s.nq.Regions() {
			out += r.ID
		}
		return
	}
	was := names()
	if err := s.nq.SaveRegion(&nq.Region{ID: was[:1], Name: "改名", CreatedAt: 1}); err != nil {
		t.Fatal(err)
	}
	if now := names(); now != was {
		t.Errorf("改名以后顺序变了：%s → %s", was, now)
	}
}

// 设置只读一次、记在内存里的：那一次没读出来时，不能把默认值当成设好的一直用。
func TestReadFailNotCached(t *testing.T) {
	s := fullServer(t)
	reset := func() {
		persMu.Lock()
		persCache = nil
		persMu.Unlock()
		splitCache.Store(nil)
	}
	reset()
	t.Cleanup(reset)
	if err := s.store.SetSetting("personalization", map[string]any{"nodeDetail": map[string]any{"guestVisible": false}}); err != nil {
		t.Fatal(err)
	}
	if err := s.saveSplit(domainSplit{Enabled: true, PublicDomain: "a.example.com", AdminDomain: "b.example.com"}); err != nil {
		t.Fatal(err)
	}
	persMu.Lock()
	persCache = nil // 刚启动，还没读过
	persMu.Unlock()
	splitCache.Store(&splitCached{s.splitConf(), time.Now().Add(-time.Minute)}) // 该重新读了
	rename := func(a, b string) {
		if _, err := s.store.DB.Exec(`ALTER TABLE ` + a + ` RENAME TO ` + b); err != nil {
			t.Fatal(err)
		}
	}
	rename("settings", "settings2")
	s.guestVisible("nodeDetail")
	if !s.splitConf().Enabled {
		t.Error("读不到时，前后台域名分离不能当成没开")
	}
	rename("settings2", "settings")
	if s.guestVisible("nodeDetail") {
		t.Error("能读到以后，「访客查看节点详情」应还是关着的")
	}
}

// 数据库刚重启过，手里的连接是断的：流量要能接着查出来，不能变成 0。
func TestTrafficAfterConnLoss(t *testing.T) {
	s := fullServer(t)
	lose := loseConn(t, s)
	hour := time.Now().Truncate(time.Hour)
	if _, err := s.store.DB.Exec(`INSERT INTO traffic_hourly(sid,ts,rx,tx) VALUES('a',?,?,0)`, hour.UnixMilli(), int64(5)<<30); err != nil {
		t.Fatal(err)
	}
	lose()
	if got := s.metrics.Usage("a", hour).In; got != 5<<30 {
		t.Errorf("连接断开后流量读成了 %d", got)
	}
}

// 流量读不出来时不能当成 0：首页先用上次的；流量告警不能退回没提醒过，恢复后又提醒一遍。
func TestTrafficUnreadable(t *testing.T) {
	s := fullServer(t)
	turn, wait := hookSwitch(t, s)
	turn(true)
	v := &store.Server{SID: "a", Name: "hk", Status: 1, TrafficReset: 1, TrafficLimit: 100 << 30}
	saveNode(t, s, v)
	now, list := time.Now(), []*store.Server{v}
	hour := now.Truncate(time.Hour).UnixMilli()
	if trafficStart(v, now).UnixMilli() > hour {
		t.Skip("正好跨月")
	}
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := s.store.DB.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO traffic_hourly(sid,ts,rx,tx) VALUES('a',?,?,0)`, hour, int64(85)<<30)
	mustDo(t, s.saveRule(newRule("流量", "traffic-threshold", "", map[string]any{"mode": "all"}, map[string]any{"metric": "traffic.ratio"},
		map[string]any{"thresholds": []any{80.0}, "forecast": false}, map[string]any{}, defActions(), true)))
	run := func() { s.evalTraffic(s.rulesCached(), list, now) }
	run()
	wait(1)
	if got := s.trafficAll(list, now)["a"].In; got != 85<<30 {
		t.Fatalf("流量不对：%d", got)
	}
	exec(`ALTER TABLE traffic_hourly RENAME TO traffic_x`)
	run()
	if got := s.trafficAll(list, now.Add(10*time.Second))["a"].In; got != 85<<30 {
		t.Errorf("读不出来时首页流量变成了 %d", got)
	}
	exec(`ALTER TABLE traffic_x RENAME TO traffic_hourly`)
	run()
	if n := count(t, s, `SELECT COUNT(*) FROM notify_events`); n != 1 {
		t.Errorf("同一档流量告警提醒了 %d 次", n)
	}
}

// 账号偏好没读出来时要说没读到（null），不能给一个空的：浏览器会以为没存过，把本机的旧排序存上来，盖掉账号里的。
func TestAccountPrefsUnread(t *testing.T) {
	s := fullServer(t)
	s.persDefaultsRaw = []byte(`{"homeSortOptions":[{"type":"cpu"}]}`) // 认识哪些排序方式，平时从网页文件里读
	if err := s.store.SetSetting(settingAccountPrefs, map[string]accountPref{"home.sort": {Value: map[string]any{"type": "cpu", "direction": "desc"}}}); err != nil {
		t.Fatal(err)
	}
	if acc, _ := s.bootstrapPrefs(true)["account"].(map[string]any); acc["home.sort"] == nil {
		t.Fatal("账号里存的排序没带上")
	}
	_ = s.store.DB.Close()
	if acc := s.bootstrapPrefs(true)["account"]; acc != nil {
		t.Fatalf("没读出来时应该是 null，实际是 %v", acc)
	}
}

// 数据库暂时读不到时，每个页面都要说清楚是数据库的问题：不能断开连接，也不能说成没开启、节点不存在。
func TestDBDownSaysSo(t *testing.T) {
	s := fullServer(t)
	m := http.NewServeMux()
	a := func(p string, h http.HandlerFunc) { m.HandleFunc(p, h) }
	s.twoFactorRoutes(a)
	s.oauthRoutes(m, a)
	a("GET /stats/{sid}/latest", s.statsLatest)
	a("GET /stats/{sid}/traffic", s.statsTraffic)
	a("GET /stats/{sid}/disk-history", s.statsDiskHistory)
	a("GET /api/stats/{sid}/bandwidth/history", s.apiStatHistory)
	a("GET /api/stats/{sid}/events", s.apiChartEvents)
	a("GET /api/stats/{sid}/ip", s.apiIPInfo)
	_ = s.store.DB.Close()
	for _, x := range [][3]string{
		{"GET", "/api/admin/2fa/status"},
		{"POST", "/api/admin/2fa/enable", `{"secret":"x","token":"1"}`},
		{"POST", "/api/admin/2fa/disable", `{"token":"1"}`},
		{"GET", "/api/admin/v1/auth/second-factor"},
		{"PUT", "/api/admin/v1/auth/second-factor", `{"loginPolicy":"every"}`},
		{"PUT", "/api/admin/v1/auth/second-factor/preferred-method", `{}`},
		{"DELETE", "/api/admin/v1/auth/second-factor/trusted-devices"},
		{"POST", "/api/admin/v1/auth/second-factor/backup-codes/actions/regenerate"},
		{"GET", "/oauth/authorize"},
		{"POST", "/oauth/register", `{}`},
		{"GET", "/stats/a/latest"},
		{"GET", "/stats/a/traffic"},
		{"GET", "/stats/a/disk-history"},
		{"GET", "/api/stats/a/bandwidth/history"},
		{"GET", "/api/stats/a/events"},
		{"GET", "/api/stats/a/ip"},
	} {
		w := httptest.NewRecorder()
		m.ServeHTTP(w, httptest.NewRequest(x[0], x[1], strings.NewReader(x[2])))
		if w.Code != 503 || !strings.Contains(w.Body.String(), dbDownText) {
			t.Errorf("%s %s：%d %.200s", x[0], x[1], w.Code, w.Body)
		}
	}
}

// 告警规则没读出来（数据库正好断开）：不能记成一条规则都没有，之后什么都不提醒；正在告警的也不能丢，不然恢复时没人通知。
func TestRulesReadFail(t *testing.T) {
	s := fullServer(t)
	saveNode(t, s, &store.Server{SID: "a", Status: 1})
	key := fmt.Sprint(offlineRule(t, s)["id"]) + "|sid:a"
	s.nt().state[key] = &alertState{Firing: true, FiredAt: time.Now().Unix()}
	now := time.Now().Unix()
	if err := s.store.CreateSession(store.Session{ID: "sess", CSRF: "csrf", CreatedAt: now, ExpiresAt: now + 3600}, "", ""); err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	s.notifyRoutes(mux)
	page := func() any { // 规则页拿到的状态码
		return do(func(w http.ResponseWriter, r *http.Request) {
			r.AddCookie(&http.Cookie{Name: sessionCookie, Value: "sess"})
			mux.ServeHTTP(w, r)
		}, "GET", "/api/admin/v1/notification/alert-rules", "")["_status"]
	}
	rename := func(from, to string) {
		if _, err := s.store.DB.Exec(`ALTER TABLE ` + from + ` RENAME TO ` + to); err != nil {
			t.Fatal(err)
		}
	}
	for _, when := range []string{"刚启动，还没读过", "读过，刚改了一条"} {
		s.rulesChanged()
		rename("notify_rules", "notify_rules_x")
		s.minuteJobs(time.Now())
		if st := page(); st != 503 {
			t.Errorf("%s：规则页不能显示成一条规则都没有：%v", when, st)
		}
		rename("notify_rules_x", "notify_rules")
		if n := len(s.rulesCached()); n != 1 {
			t.Errorf("%s：数据库恢复以后读到 %d 条规则，应该是 1 条", when, n)
		}
		if !s.nt().firing(key) {
			t.Errorf("%s：正在告警的状态没了", when)
		}
	}
}
