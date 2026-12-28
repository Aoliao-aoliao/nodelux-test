package server

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"nodelux/internal/panel/metrics"
	"nodelux/internal/panel/nq"
	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

// fullServer 带流量记录和网络质量的面板。
func fullServer(t *testing.T) *Server {
	s := testServer(t)
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	var err error
	if s.metrics, err = metrics.New(s.store.DB, log); err != nil {
		t.Fatal(err)
	}
	if s.nq, err = nq.New(s.store.DB, log); err != nil {
		t.Fatal(err)
	}
	accMu.Lock()
	accCache = nil
	accMu.Unlock()
	return s
}

func saveNode(t *testing.T, s *Server, v *store.Server) {
	t.Helper()
	v.APIKey = "key-" + v.SID
	if v.Name == "" {
		v.Name = v.SID
	}
	if err := s.store.SaveServer(v); err != nil {
		t.Fatal(err)
	}
}

func TestDaysLeft(t *testing.T) {
	exp := cn("2026-05-10 23:59").Unix() + 59
	for now, want := range map[string]int{"2026-05-10 00:00": 0, "2026-05-10 23:59": 0, "2026-05-09 23:59": 1, "2026-05-07 12:00": 3, "2026-05-11 00:00": -1} {
		if d := daysLeft(exp, cn(now).Unix()); d != want {
			t.Errorf("%s 看 5 月 10 日到期：%d 天，应该是 %d", now, d, want)
		}
	}
}

func TestRenewals(t *testing.T) {
	day := func(list []int64) (out []string) {
		for _, x := range list {
			out = append(out, time.Unix(x, 0).In(tzCN).Format("01-02"))
		}
		return
	}
	now := cn("2026-01-15 12:00").Unix()
	for _, c := range []struct {
		name string
		exp  string
		b    map[string]any
		days int
		want string
	}{
		{"月底到期：小月按当月最后一天，之后回到 31 日", "2026-01-31 23:59", map[string]any{"cycle": "monthly"}, 100, "[01-31 02-28 03-31]"},
		{"没填周期按月", "2026-01-20 23:59", map[string]any{}, 60, "[01-20 02-20]"},
		{"自定义天数没填按 30 天", "2026-01-20 23:59", map[string]any{"cycle": "custom"}, 60, "[01-20 02-19]"},
		{"一次性付款没有续费", "2026-01-20 23:59", map[string]any{"cycle": "one_time"}, 60, "[]"},
		{"范围外", "2026-06-20 23:59", map[string]any{"cycle": "monthly"}, 30, "[]"},
	} {
		v := &store.Server{SID: "a", ExpireTime: cn(c.exp).Unix() + 59}
		if got := fmt.Sprint(day(renewals(v, c.b, now, now+int64(c.days)*86400))); got != c.want {
			t.Errorf("%s：%s，应该是 %s", c.name, got, c.want)
		}
	}
	// 「12 个月」是整整一年：年付的正好一次，月付的正好十二次，哪天看都一样
	for _, c := range []struct {
		now, exp, cycle string
		want            int
	}{
		{"2026-12-28 11:40", "2027-12-23 23:59", "yearly", 1}, // 再过 360 天半到期，以前漏掉了
		{"2026-12-28 11:40", "2027-12-27 23:59", "yearly", 1},
		{"2026-12-28 11:40", "2026-12-28 23:59", "yearly", 1},
		{"2026-12-28 11:40", "2027-12-28 23:59", "yearly", 0},
		{"2026-12-28 11:40", "2026-12-28 23:59", "monthly", 12},
		{"2026-12-28 11:40", "2027-01-27 23:59", "monthly", 12},
		{"2027-02-28 11:40", "2028-02-27 23:59", "yearly", 1},
		{"2028-02-29 11:40", "2028-02-29 23:59", "monthly", 12},
	} {
		at := cn(c.now)
		v := &store.Server{SID: "a", ExpireTime: cn(c.exp).Unix() + 59}
		if got := renewals(v, map[string]any{"cycle": c.cycle}, at.Unix(), yearAhead(at).Unix()); len(got) != c.want {
			t.Errorf("%s 看 %s 到期的 %s：一年里续 %d 次 %v，应该是 %d 次", c.now, c.exp, c.cycle, len(got), day(got), c.want)
		}
	}
}

// 校准过流量以后改统计方向：已用量不变，之后按新方向接着涨。计费仍按原始流量。
func TestTrafficDirectionChange(t *testing.T) {
	s := fullServer(t)
	v := &store.Server{SID: "a", Status: 1, TrafficReset: 1}
	saveNode(t, s, v)
	hour := time.Now().Truncate(time.Hour).UnixMilli()
	put := func(rx, tx int64) {
		if _, err := s.store.DB.Exec(`INSERT INTO traffic_hourly(sid,ts,rx,tx) VALUES('a',?,?,?) ON CONFLICT(sid,ts) DO UPDATE SET rx=traffic_hourly.rx+excluded.rx, tx=traffic_hourly.tx+excluded.tx`, hour, rx, tx); err != nil {
			t.Fatal(err)
		}
	}
	const gb = int64(1) << 30
	now := time.Now()
	if trafficStart(v, now).UnixMilli() > hour {
		t.Skip("正好跨月")
	}
	put(50*gb, 50*gb)
	to := 120 * gb
	s.applyTraffic(v, &serverForm{TrafficCalib: &to})
	if u := s.trafficUsed(v, now); u != 120*gb {
		t.Fatalf("校准后应该是 120 GB：%d", u/gb)
	}
	out := "out"
	s.applyTraffic(v, &serverForm{TrafficDirection: &out})
	put(7*gb, 3*gb)
	if u := s.trafficUsed(v, now); u != 123*gb {
		t.Errorf("改成只算上行后，应该从 120 GB 接着涨 3 GB：%d", u/gb)
	}
	if u := s.periodUsed(v, 0, 0, now); u != 53*gb {
		t.Errorf("计费按原始上行流量 53 GB：%d", u/gb)
	}
}

// 分享链接：私有节点、关了「访客看详情」、口令模式都能凭它看这一台；严格私有时无效；别的节点看不到。
func TestShareAccess(t *testing.T) {
	s := fullServer(t)
	saveNode(t, s, &store.Server{SID: "priv", Status: 2})
	saveNode(t, s, &store.Server{SID: "other", Status: 1})
	gate := s.accessGate(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(204) }))
	call := func(p string, cks ...*http.Cookie) *http.Response {
		r := httptest.NewRequest("GET", p, nil)
		for _, c := range cks {
			r.AddCookie(c)
		}
		w := httptest.NewRecorder()
		gate.ServeHTTP(w, r)
		return w.Result()
	}
	mode := func(m string) {
		c := s.accessConf()
		c.Mode = m
		if err := s.saveAccess(c); err != nil {
			t.Fatal(err)
		}
	}
	a, _ := s.createShare("priv", 3600, "")
	b, _ := s.createShare("other", 3600, "")
	mode("passphrase")
	r1, r2 := call("/stats/priv?share_token="+a.Token), call("/stats/other?share_token="+b.Token)
	if r1.StatusCode != 204 || r2.StatusCode != 204 || len(r1.Cookies()) != 1 || len(r2.Cookies()) != 1 {
		t.Fatalf("分享链接应该打得开：%d %d", r1.StatusCode, r2.StatusCode)
	}
	ca, cb := r1.Cookies()[0], r2.Cookies()[0]
	if ca.Name == cb.Name {
		t.Error("两台节点的分享不能互相顶掉")
	}
	for p, want := range map[string]bool{
		"/stats/priv": true, "/api/stats/priv/detail": true, "/ws/stats/priv": true, "/api/servers/priv/ip-info": true,
		"/api/monitor/data?node_id=priv": true, "/api/monitor/data?node_id=other": false, "/api/monitor/data": false,
		"/stats/other": false, "/api/servers/other/ip-info": false, "/": false, "/api/allnode_status": false, "/network-quality": false,
	} {
		if got := call(p, ca).StatusCode == 204; got != want {
			t.Errorf("口令模式下只有 priv 的分享，访问 %s：%v，应该是 %v", p, got, want)
		}
	}
	if call("/stats/priv", ca, cb).StatusCode != 204 || call("/stats/other", ca, cb).StatusCode != 204 {
		t.Error("两个分享应该同时有效")
	}
	if call("/stats/other?share_token="+a.Token).StatusCode == 204 {
		t.Error("别的节点的分享码不能用")
	}
	mode("private")
	if call("/stats/priv", ca).StatusCode == 204 || call("/stats/priv?share_token="+a.Token).StatusCode == 204 {
		t.Error("严格私有时分享链接应该无效")
	}
	mode("public")
	if _, err := s.store.DB.Exec(`UPDATE share_tokens SET expires_at=1 WHERE id=?`, a.ID); err != nil {
		t.Fatal(err)
	}
	if r := httptest.NewRequest("GET", "/stats/priv?share_token="+a.Token, nil); s.sharedNode(r, "priv") {
		t.Error("过期的分享应该无效")
	}
}

func TestRespCache(t *testing.T) {
	s := fullServer(t)
	n := 0
	h := s.cached(func(w http.ResponseWriter, _ *http.Request) {
		n++
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, n)
	}, "a", "b")
	saveNode(t, s, &store.Server{SID: "x", Status: 2})
	link, _ := s.createShare("x", 3600, "")
	get := func(p string, share bool) string {
		r := httptest.NewRequest("GET", p, nil)
		if share {
			r.AddCookie(&http.Cookie{Name: shareCookieName("x"), Value: link.Token})
		}
		w := httptest.NewRecorder()
		h(w, r)
		if w.Header().Get("Content-Type") != "application/json" {
			t.Error("响应头没带上")
		}
		return w.Body.String()
	}
	if a, b := get("/x?a=1&b=2", false), get("/x?b=2&a=1", false); a != "1" || b != "1" {
		t.Errorf("同样的请求只算一次：%s %s", a, b)
	}
	if get("/x?a=2", false) != "2" {
		t.Error("参数不同要分开算")
	}
	if get("/x?a=1&b=2", true) != "3" || get("/x?a=1&b=2", false) != "1" {
		t.Error("带分享链接的不能进缓存，也不能用别人的缓存")
	}
	if get("/x?a=1&b=2", true) != "3" {
		t.Error("同一个分享链接看的也只算一次")
	}
	fake := httptest.NewRequest("GET", "/x?a=1&b=2", nil)
	fake.AddCookie(&http.Cookie{Name: shareCookieName("x"), Value: "t"})
	fake.AddCookie(&http.Cookie{Name: shareCookieName("y"), Value: link.Token}) // 换了名字的不算
	w := httptest.NewRecorder()
	if h(w, fake); w.Body.String() != "1" || get("/x?a=1&b=2&share_token=t", false) != "1" || get("/x?a=1&b=2&zz=9&a=7", false) != "1" {
		t.Error("乱写分享码、加没用的参数，不能让面板重算")
	}
	s.resp.clear()
	if get("/x?a=1&b=2", false) != "4" {
		t.Error("后台改动后要重新算")
	}
	post := func(body string) string {
		w := httptest.NewRecorder()
		h(w, httptest.NewRequest("POST", "/p", strings.NewReader(body)))
		return w.Body.String()
	}
	if a, b, c := post(`{"a":1}`), post(`{"a":1}`), post(`{"a":2}`); a != "5" || b != "5" || c != "6" {
		t.Errorf("POST 要按请求内容分开缓存：%s %s %s", a, b, c)
	}
	if err := s.saveAccess(accessConf{Mode: "passphrase", GuestTTL: 60}); err != nil {
		t.Fatal(err)
	}
	defer func() { accCache = nil }()
	if a, b := post(`{"a":1}`), post(`{"a":1}`); a != "7" || b != "7" {
		t.Errorf("还没输口令的访客不能用别人的缓存，自己的也只算一次：%s %s", a, b)
	}
}

// 一个来源一直换参数刷，用完这一分钟的时间就不给算了；别的来源、内网和已经算好的不受影响。
func TestRespCacheBudget(t *testing.T) {
	s := fullServer(t)
	n := 0
	h := s.cached(func(w http.ResponseWriter, _ *http.Request) { n++; fmt.Fprint(w, "ok") }, "a")
	get := func(ip, p string) int {
		r := httptest.NewRequest("GET", p, nil)
		r.RemoteAddr = net.JoinHostPort(ip, "1234")
		w := httptest.NewRecorder()
		h(w, r)
		return w.Code
	}
	if c := get("198.51.100.7", "/x?a=1"); c != 200 {
		t.Fatal(c)
	}
	s.resp.spend("198.51.100.7", respBudget)
	s.resp.spend(limitKey("2001:db8:1:2::1"), respBudget)
	for _, c := range []struct {
		ip, p string
		want  int
	}{{"198.51.100.7", "/x?a=2", 429}, {"198.51.100.7", "/x?a=1", 200}, {"2001:db8:1:2::9", "/x?a=3", 429}, {"198.51.100.8", "/x?a=2", 200}, {"192.168.1.5", "/x?a=4", 200}} {
		if got := get(c.ip, c.p); got != c.want {
			t.Errorf("%s 看 %s：%d，应该是 %d", c.ip, c.p, got, c.want)
		}
	}
	if n != 3 {
		t.Errorf("算了 %d 次", n)
	}
	s.resp.mu.Lock()
	s.resp.use["198.51.100.7"] = respUse{since: time.Now().Add(-time.Minute), used: time.Hour}
	s.resp.mu.Unlock()
	if c := get("198.51.100.7", "/x?a=5"); c != 200 {
		t.Errorf("过了一分钟应该又能看：%d", c)
	}
}

// 凭分享链接看私有节点的数据，缓存以后也不会给没有链接的人看到。
func TestRespCacheShareLeak(t *testing.T) {
	s := fullServer(t)
	saveNode(t, s, &store.Server{SID: "priv", Status: 2})
	link, _ := s.createShare("priv", 3600, "")
	h := s.cached(func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, s.sharedNode(r, "priv")) })
	get := func(p string) string {
		w := httptest.NewRecorder()
		h(w, httptest.NewRequest("GET", p, nil))
		return w.Body.String()
	}
	for range 2 {
		if a, b, c := get("/x?share_token="+link.Token), get("/x"), get("/x?share_token=no"); a != "true" || b != "false" || c != "false" {
			t.Fatalf("有链接 %s，没链接 %s，乱写的 %s", a, b, c)
		}
	}
	if _, err := s.store.DB.Exec(`UPDATE share_tokens SET revoked_at=1`); err != nil {
		t.Fatal(err)
	}
	if a := get("/x?share_token=" + link.Token); a != "false" {
		t.Error("撤销以后还能看到缓存里的")
	}
}

type stuckWriter struct {
	*httptest.ResponseRecorder
	in, stop chan struct{}
}

func (w stuckWriter) Write(p []byte) (int, error) {
	close(w.in)
	<-w.stop
	return w.ResponseRecorder.Write(p)
}

// 网速慢的访客收得慢，不能占着名额和锁，让别人打不开。
func TestRespCacheSlowClient(t *testing.T) {
	s := fullServer(t)
	h := s.cached(func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, "ok") })
	stop, done := make(chan struct{}), make(chan struct{})
	var wg sync.WaitGroup
	slow := func(p string, share bool) {
		r := httptest.NewRequest("GET", p, nil)
		if share {
			r.AddCookie(&http.Cookie{Name: shareCookieName("x"), Value: "t"})
		}
		w := stuckWriter{httptest.NewRecorder(), make(chan struct{}), stop}
		wg.Go(func() { h(w, r) })
		<-w.in
	}
	slow("/a", false)
	slow("/b", true)
	slow("/b", true)
	go func() {
		defer close(done)
		for _, p := range []string{"/a", "/c"} {
			w := httptest.NewRecorder()
			if h(w, httptest.NewRequest("GET", p, nil)); w.Body.String() != "ok" {
				t.Errorf("%s：%d %s", p, w.Code, w.Body.String())
			}
		}
	}()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Error("有人收得慢，别的访客就打不开了")
	}
	close(stop)
	wg.Wait()
	<-done
}

// 数据库断开时的错误只留一会儿，恢复后马上能看到数据；没轮到算的（访客自己关了网页）不影响别人。
func TestRespCacheErrors(t *testing.T) {
	s := fullServer(t)
	n, down := 0, true
	h := s.cached(func(w http.ResponseWriter, r *http.Request) {
		if n++; down && r.URL.Path == "/lack" { // 没读出来，也没当成出错：回的是缺数据的结果
			_, _ = s.store.DB.Query(`SELECT x FROM nosuch`)
		} else if down {
			fail(w, 503, "DB_READ_FAILED", dbDownText)
			return
		}
		ok(w, nil)
	})
	ask := func(ctx context.Context, p string) int {
		w := httptest.NewRecorder()
		h(w, httptest.NewRequest("GET", p, nil).WithContext(ctx))
		return w.Code
	}
	get := func(ctx context.Context) int { return ask(ctx, "/x") }
	gone, cancel := context.WithCancel(context.Background())
	cancel()
	for range cap(respSlots) {
		respSlots <- struct{}{}
	}
	if c := get(gone); c != 503 || n != 0 {
		t.Errorf("没轮到算：%d，算了 %d 次", c, n)
	}
	for range cap(respSlots) {
		<-respSlots
	}
	if a, b := get(t.Context()), get(t.Context()); a != 503 || b != 503 || n != 1 {
		t.Errorf("数据库断开时：%d %d，排队的人不用挨个去试，算了 %d 次", a, b, n)
	}
	if ask(t.Context(), "/lack"); n != 2 {
		t.Errorf("算了 %d 次", n)
	}
	down = false
	time.Sleep(2100 * time.Millisecond)
	if a, b := get(t.Context()), get(t.Context()); a != 200 || b != 200 || n != 3 {
		t.Errorf("恢复后：%d %d，算了 %d 次", a, b, n)
	}
	if ask(t.Context(), "/lack"); n != 4 {
		t.Error("缺数据的结果恢复后要重新算")
	}
}

// 脚本库自带的几条只放一遍：几个页面同时第一次打开、刚好没读出记录时，都不能重复放。
func TestSeedScriptsOnce(t *testing.T) {
	s := fullServer(t)
	have := func() int { return count(t, s, `SELECT COUNT(*) FROM ssh_scripts`) }
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(s.seedScripts)
	}
	wg.Wait()
	if n := have(); n != len(builtinScripts) {
		t.Errorf("同时打开：放了 %d 条，应该是 %d 条", n, len(builtinScripts))
	}
	for _, q := range []string{`DELETE FROM ssh_scripts`, `ALTER TABLE settings RENAME TO settings2`} {
		if _, err := s.store.DB.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	s.seedScripts()
	if n := have(); n != 0 {
		t.Errorf("站长删掉了，只是记录没读出来，又放了 %d 条", n)
	}
}

func eventCount(t *testing.T, s *Server, phase string) int {
	return count(t, s, `SELECT COUNT(*) FROM notify_events WHERE phase=?`, phase)
}

// 「延迟/丢包」和「服务异常」两类告警：结果从探针进来，到时间后真的发出事件，恢复也发。
func TestProbeAlertsFire(t *testing.T) {
	s := fullServer(t)
	saveNode(t, s, &store.Server{SID: "a", Status: 1})
	tcp, web := &nq.Target{Name: "tcp", TestType: "tcping", Mode: "all"}, &nq.Target{Name: "web", TestType: "http", Mode: "all", AlertEnabled: true}
	for _, x := range []*nq.Target{tcp, web} {
		if err := s.nq.SaveTarget(x, nil); err != nil {
			t.Fatal(err)
		}
	}
	mon := newRule("延迟", "monitor", "", map[string]any{"mode": "all"}, map[string]any{"targetIds": []any{tcp.ID}},
		map[string]any{"thresholds": []any{200.0}}, map[string]any{"consecutiveHits": 2.0}, defActions(), true)
	svc := newRule("服务", "service-status", "", map[string]any{"targetIds": []any{web.ID}}, map[string]any{},
		map[string]any{"params": map[string]any{"failureMinutes": 1.0}}, map[string]any{}, defActions(), true)
	for _, r := range []map[string]any{mon, svc} {
		if err := s.saveRule(r); err != nil {
			t.Fatal(err)
		}
	}
	now := time.Now().Truncate(time.Minute)
	report := func(at time.Time, ms float64, up bool) {
		h := protocol.ProbeResult{ID: web.ID, At: at.Unix(), Sent: 1, FailureKind: "timeout"}
		if up {
			h = protocol.ProbeResult{ID: web.ID, At: at.Unix(), Sent: 1, Recv: 1, Avg: &ms, StatusCode: 200}
		}
		s.nq.Ingest("a", protocol.ProbeReport{Round: at.Unix(), Results: []protocol.ProbeResult{{ID: tcp.ID, At: at.Unix(), Sent: 4, Recv: 4, Avg: &ms}, h}}, false)
	}
	report(now, 500, false)
	s.evaluate(now)
	s.evaluate(now.Add(10 * time.Second)) // 同一轮结果看两次，不能算连续两次超标
	if n := eventCount(t, s, "triggered"); n != 0 {
		t.Fatalf("还没到连续 2 轮、没到 1 分钟，不该告警：%d", n)
	}
	report(now.Add(time.Minute), 500, false)
	s.evaluate(now.Add(time.Minute))
	if n := eventCount(t, s, "triggered"); n != 2 {
		t.Fatalf("延迟和服务两条都应该告警：%d", n)
	}
	// 面板重启：状态从库里读回，不重发，恢复时照样通知
	s.saveAlertState(now.Add(time.Minute))
	s2 := &Server{store: s.store, hub: s.hub, log: s.log, nq: s.nq, metrics: s.metrics}
	s2.loadAlertState()
	s2.evaluate(now.Add(70 * time.Second))
	if n := eventCount(t, s, "triggered"); n != 2 {
		t.Errorf("重启后不该重发：%d", n)
	}
	report(now.Add(2*time.Minute), 20, true)
	s2.evaluate(now.Add(2 * time.Minute))
	if n := eventCount(t, s, "recovered"); n != 2 {
		t.Errorf("两条都应该发恢复：%d", n)
	}
}

func TestSummaryDue(t *testing.T) {
	marks := map[string]string{}
	times := []string{"09:00", "21:00"}
	at := func(v string) time.Time { return cn("2026-05-10 " + v) }
	for _, c := range []struct {
		now  string
		want bool
	}{{"08:59", false}, {"09:03", true}, {"09:04", false}, {"20:00", false}, {"21:00", true}, {"21:30", false}} {
		if got := summaryDue(times, marks, 0, at(c.now)); got != c.want {
			t.Errorf("%s：%v，应该是 %v", c.now, got, c.want)
		}
	}
	if summaryDue([]string{"10:00"}, map[string]string{}, at("10:05").Unix(), at("10:06")) {
		t.Error("过点之后才加的时间，今天不该补发")
	}
}

func TestClockSkew(t *testing.T) {
	now := time.Now()
	if clockSkew(now.Add(-2*time.Second).UnixMilli(), now) != 0 || clockSkew(0, now) != 0 {
		t.Error("几秒以内的差别是网络延迟，不用改")
	}
	rep := protocol.ProbeReport{Round: 100, Results: []protocol.ProbeResult{{At: 101}}}
	rep.Shift(clockSkew(now.Add(-time.Hour).UnixMilli(), now))
	if rep.Round != 3700 || rep.Results[0].At != 3701 {
		t.Errorf("探针时钟慢 1 小时，结果要往后挪：%+v", rep)
	}
}

// 查不到 IP 归属地时说中文原因，不带网址（里面有节点的 IP）。
func TestIPLookupErr(t *testing.T) {
	for _, in := range []error{context.DeadlineExceeded, &net.DNSError{Name: "ipwho.is", Err: "no such host", IsNotFound: true}, syscall.ECONNREFUSED, io.EOF} {
		got := ipLookupErr(&url.Error{Op: "Get", URL: "https://ipwho.is/203.0.113.9", Err: in}).Error()
		if left := strings.ReplaceAll(got, "ipwho.is", ""); strings.Contains(got, "203.0.113") || strings.ContainsAny(left, "abcdefghijklmnopqrstuvwxyz") {
			t.Errorf("%v 说成了 %q", in, got)
		}
	}
}

// 数据库自己的英文报错不直接给人看，其他原因原样保留。
func TestExplainRawDB(t *testing.T) {
	for in, want := range map[string]string{
		"database or disk is full (13)":                                                              "保存失败",
		"保存失败：attempt to write a readonly database (8)":                                              "保存失败",
		"清理失败：constraint failed: UNIQUE constraint failed: a (1555)":                                 "清理失败",
		`清理失败：ERROR: duplicate key value violates unique constraint "a_pkey" (SQLSTATE 23505)`:       "清理失败",
		"FATAL: terminating connection due to administrator command, database down (SQLSTATE 57P01)": "保存失败",
		"升级失败：write /usr/local/bin/x: no space left on device":                                       "升级失败：write /usr/local/bin/x: no space left on device",
		"节点不在线": "节点不在线",
	} {
		got := explain(409, in)
		if !strings.HasPrefix(got, want) || strings.Contains(got, "constraint") || strings.Contains(got, "database") {
			t.Errorf("%q 说成了 %q，应该是 %q", in, got, want)
		}
	}
}
