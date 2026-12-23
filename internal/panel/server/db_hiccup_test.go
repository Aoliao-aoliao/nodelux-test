package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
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
