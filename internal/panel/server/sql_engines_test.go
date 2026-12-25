package server

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

// 平时的测试走不到的 SQL 在这里逐条执行到并核对结果：两种数据库的写法是翻译出来的，没执行过就不知道能不能用。

func mux4(s *Server) *http.ServeMux {
	m := http.NewServeMux()
	a := func(p string, h http.HandlerFunc) { m.HandleFunc(p, h) }
	s.mtrRoutes(a, m)
	s.mtrPolicyRoutes(a)
	return m
}

func TestSQLRoute(t *testing.T) {
	s := fullServer(t)
	saveNode(t, s, &store.Server{SID: "a", Status: 1})
	m := mux4(s)
	snaps := func(w string) int { return count(t, s, `SELECT count(*) FROM mtr_snapshots WHERE sid='a' AND `+w) }
	avg := 12.5
	ingest := func(id, host, sched string, loss float64) {
		p, _ := json.Marshal(mtrTaskParams{Host: host, Count: 10, Family: "ipv4", Label: "测试", ScheduleID: sched})
		r, _ := json.Marshal(protocol.MTRResult{Target: host, Address: host, Reached: true, Hops: []protocol.MTRHop{{Hop: 1, Host: "10.0.0.1", Sent: 10, Recv: 10, Avg: &avg}, {Hop: 2, Host: "192.168.0.9", Sent: 10, Recv: 9, Loss: loss, Avg: &avg}}})
		s.ingestMTR(&taskRow{ID: id, SID: "a", Kind: "mtr", Params: p}, r)
	}
	for i := range 25 {
		if _, err := s.store.DB.Exec(`UPDATE mtr_snapshots SET created_at=created_at-60`); err != nil {
			t.Fatal(err)
		}
		ingest(fmt.Sprintf("m%02d", i), "192.168.0.9", "", 10)
	}
	if n := snaps(`trigger_type='manual'`); n != 20 {
		t.Fatalf("手动快照应只留最近 20 份：%d", n)
	}
	s.enrichLater("m24", nil, nil, func([]map[string]any) {})
	if n := snaps(`id='m24' AND hops='[]'`); n != 1 {
		t.Error("补查归属后没有写回快照")
	}
	b := s.mtrBoard(getNode(t, s, "a"), "manual", "", false)
	if tg, _ := b["targets"].([]map[string]any); len(tg) != 1 {
		t.Fatalf("路由看板应有一个手动目标：%v", b)
	}
	if r := do(m.ServeHTTP, "DELETE", "/api/admin/v1/servers/a/mtr/snapshots/m24", ""); r["_status"] != 200 || snaps(`id='m24'`) != 0 {
		t.Errorf("删除一份快照：%v", r)
	}
	if r := do(m.ServeHTTP, "DELETE", "/api/admin/v1/servers/a/mtr/snapshots/none", ""); r["_status"] != 404 {
		t.Errorf("删不存在的快照：%v", r)
	}
	if r := do(m.ServeHTTP, "DELETE", "/api/admin/v1/servers/a/mtr/snapshots", ""); mm(r["data"])["deleted"] != 19.0 || snaps(`trigger_type='manual'`) != 0 {
		t.Errorf("清理手动快照：%v", r)
	}
	// 计划、方案删掉时一起删历史
	sch := func(ids ...string) {
		var l []*mtrSchedule
		for _, id := range ids {
			l = append(l, &mtrSchedule{ID: id, TargetHost: "192.168.0.9", AddressFamily: "ipv4", IntervalType: "daily", Enabled: true, PolicyID: map[string]string{"p1": "pol"}[id]})
			ingest("sn-"+id, "192.168.0.9", id, 0)
		}
		s.saveMTRSchedules("a", l)
	}
	sch("s1", "p1", "s2")
	if err := s.saveRule(newRule("路由", "mtr-route-change", "", map[string]any{"mode": "all"}, map[string]any{"scheduleId": "s1"}, map[string]any{}, map[string]any{}, defActions(), true)); err != nil {
		t.Fatal(err)
	}
	if err := s.saveMTRPolicies([]*mtrPolicy{{ID: "pol", Name: "方案", IntervalType: "daily", Enabled: true}}); err != nil {
		t.Fatal(err)
	}
	if r := do(m.ServeHTTP, "DELETE", "/api/admin/v1/servers/a/mtr/schedules/s1?retainHistory=false", ""); r["_status"] != 200 || snaps(`target_key='sch:s1'`) != 0 || len(s.scheduleRules("s1")) != 0 {
		t.Errorf("删计划要一起删历史和告警规则：%v", r)
	}
	if r := do(m.ServeHTTP, "DELETE", "/api/admin/v1/mtr/policies/pol?retainHistory=false", ""); r["_status"] != 200 || snaps(`target_key='sch:p1'`) != 0 {
		t.Errorf("删方案要一起删历史：%v", r)
	}
	if n := snaps(`target_key='sch:s2'`); n != 1 {
		t.Errorf("别的计划的历史不该动：%d", n)
	}
	batch := func() map[string]any {
		return do(m.ServeHTTP, "POST", "/api/admin/v1/mtr/schedules/batch", `{"sids":["a"],"action":"delete","retainHistory":false}`)
	}
	if !s.store.IsPG() { // 计划没存上，历史就不能先删掉
		_, err := s.store.DB.Exec(`CREATE TRIGGER no BEFORE INSERT ON settings WHEN NEW.k='mtr.schedules' BEGIN SELECT RAISE(ABORT,'no'); END`)
		mustDo(t, err)
		if r := batch(); r["_status"] != 500 || snaps(`target_key='sch:s2'`) != 1 {
			t.Errorf("批量删计划没存上，历史却没了：%v", r)
		}
		_, err = s.store.DB.Exec(`DROP TRIGGER no`)
		mustDo(t, err)
	}
	if r := batch(); r["_status"] != 200 || snaps(`target_key='sch:s2'`) != 0 {
		t.Errorf("批量删计划要一起删历史：%v", r)
	}
}

func TestSQLUnlockAndNode(t *testing.T) {
	s := fullServer(t)
	saveNode(t, s, &store.Server{SID: "a", Status: 1})
	for i := range 35 {
		for _, f := range []string{"ipv4", "ipv6"} {
			r, _ := json.Marshal(protocol.UnlockResult{Family: f, Services: []protocol.UnlockService{{ID: "netflix", Status: "unlocked", Region: "HK"}}})
			s.ingestUnlock(&taskRow{ID: fmt.Sprintf("%s-%02d", f, i), SID: "a", Params: json.RawMessage(`{"groups":["globe"]}`)}, r)
		}
	}
	if n := count(t, s, `SELECT count(*) FROM unlock_reports WHERE sid='a'`); n != 60 {
		t.Errorf("解锁检测每种协议留 30 份：%d", n)
	}
	// 节点公网地址
	nodeIPs.Lock()
	nodeIPs.loaded = false
	nodeIPs.Unlock()
	s.recordHelloIP("a", protocol.Hello{IPv4: "8.8.4.4"}, "")
	s.recordHelloIP("a", protocol.Hello{IPv4: "8.8.8.8", IPv6: "2606:4700:4700::1111"}, "")
	if n := count(t, s, `SELECT count(*) FROM node_public_ip WHERE sid='a' AND ipv4='8.8.8.8' AND ipv6='2606:4700:4700::1111'`); n != 1 {
		t.Error("公网地址没有更新")
	}
	s.recordHelloIP("a", protocol.Hello{PublicIPOff: true}, "")
	if n := count(t, s, `SELECT count(*) FROM node_public_ip`); n != 0 {
		t.Error("关掉公网地址后应删掉")
	}
	// SSH 认证跟着新地址走
	ex := func(q string, a ...any) {
		t.Helper()
		if _, err := s.store.DB.Exec(q, a...); err != nil {
			t.Fatal(err)
		}
	}
	ex(`INSERT INTO ssh_credentials(sid,password,target,updated_at) VALUES('a','x','old',1)`)
	v := getNode(t, s, "a")
	v.Data = json.RawMessage(`{"ssh":{"host":"192.0.2.7","port":22,"username":"root"}}`)
	s.retargetCred(v)
	if n := count(t, s, `SELECT count(*) FROM ssh_credentials WHERE target='old'`); n != 1 {
		t.Error("从没连上过、没记过指纹，存着的密码不能跟着换地址")
	}
	ex(`INSERT INTO ssh_host_keys(sid,addr,key,seen_at) VALUES('a','192.0.2.6:22','k',1)`)
	s.retargetCred(v)
	if n := count(t, s, `SELECT count(*) FROM ssh_credentials WHERE target LIKE '%192.0.2.7%'`); n != 1 {
		t.Error("SSH 认证没有换到新地址")
	}
	// 接入消息：告警没发出去过，恢复时不发，但要把未恢复的记录删掉
	ep := &inboundEP{ID: "e", Name: "推送", Kind: "webhook", Enabled: true}
	ex(`INSERT INTO inbound_incidents(endpoint_id,biz_key,opened_at,notified) VALUES('e','k',1,0)`)
	req := httptest.NewRequest("POST", "/", strings.NewReader(""))
	req.Header.Set("Content-Type", "application/json")
	s.inboundWebhook(ep, req, []byte(`{"title":"磁盘满","key":"k","status":"resolved"}`), time.Now())
	if n := count(t, s, `SELECT count(*) FROM inbound_incidents`); n != 0 {
		t.Error("恢复后未恢复记录应删掉")
	}
	// 安装令牌：用编号或令牌都能删
	for _, x := range []string{"i1", "tok2"} {
		if err := s.store.CreateEnrollment(store.Enrollment{ID: "i" + x[len(x)-1:], Token: "tok" + x[len(x)-1:], ExpiresAt: 9e9}); err != nil {
			t.Fatal(err)
		}
		if err := s.store.DeleteEnrollment(x); err != nil || count(t, s, `SELECT count(*) FROM enrollments`) != 0 {
			t.Errorf("按 %s 删安装令牌：%v", x, err)
		}
	}
	// 插件存的数据按保留天数清理
	ex(`INSERT INTO plugin_kv(plugin,coll,k,v,version,bytes,updated_at) VALUES('p','c','old','1',1,1,?),('p','c','new','1',1,1,?)`, time.Now().AddDate(0, 0, -9).UnixMilli(), time.Now().UnixMilli())
	man := &pmManifest{}
	man.Data.RetentionDays = 7
	ctx, stop := context.WithCancel(context.Background())
	stop()
	(&plugMgr{s: s, recs: map[string]*plugRec{"p": {ID: "p", m: man}}}).housekeep(ctx)
	if n := count(t, s, `SELECT count(*) FROM plugin_kv WHERE k='new'`); n != 1 || count(t, s, `SELECT count(*) FROM plugin_kv`) != 1 {
		t.Error("插件的旧数据没有清理对")
	}
	// 演示节点跑两遍也不重复
	for range 2 {
		if _, err := DemoSeed(s.store, false); err != nil {
			t.Fatal(err)
		}
	}
	if n := count(t, s, `SELECT count(*) FROM groups WHERE is_default=0`); n != len(demoGroups) {
		t.Errorf("演示分组重复了：%d", n)
	}
}

// 清理旧记录：每张表一条过期的、一条没过期的，只删过期的（各表时间单位不一样，秒和毫秒弄混会全删或都不删）。
func TestCleanupEveryTable(t *testing.T) {
	s := fullServer(t)
	saveNode(t, s, &store.Server{SID: "a", Status: 1})
	cols := map[string]string{"nq_m": "sid,tid,sent,recv|'a','t',1,1", "nq_5m": "sid,tid,sent,recv|'a','t',1,1", "nq_h": "sid,tid,sent,recv|'a','t',1,1", "nq_d": "sid,tid,sent,recv|'a','t',1,1",
		"nq_http": "tid,ok,fail,lat_sum,lat_n|'t',1,0,1,1", "metrics_m": "sid,cpu|'a',1", "metrics_h": "sid,cpu|'a',1", "node_events": "sid,kind|'a','up'", "audit_logs": "event_type|'x'",
		"notify_events": "id,rule_id,target_key,phase,severity,category,title,body|'%d','r','k','triggered','info','c','t','b'", "notify_deliveries": "id,event_id,channel,recipient_key,recipient_display,status,updated_at|'%d','e','c','k','d','sent',1",
		"disk_h": "sid,mount,used,total|'a','/',1,2", "agent_tasks": "id,sid,kind,params,status|'%d','a','mtr','{}','done'"}
	now := time.Now()
	for _, c := range s.cleanRules() {
		n, v, ok := strings.Cut(cols[c.Table], "|")
		if !ok {
			t.Fatalf("测试里没有准备 %s 的数据", c.Table)
		}
		for i, at := range []int64{c.cut(now) - 5000, c.cut(now) + 5_000_000} {
			if strings.Contains(v, "%d") {
				v = strings.Replace(v, "%d", "x"+fmt.Sprint(i), 1)
			}
			if _, err := s.store.DB.Exec(`INSERT INTO `+c.Table+`(`+n+`,`+c.Col+`) VALUES(`+v+`,?)`, at); err != nil {
				t.Fatalf("%s：%v", c.Table, err)
			}
			v = strings.Replace(v, "'x0'", "'%d'", 1)
		}
	}
	w := httptest.NewRecorder()
	r := httptest.NewRequest("GET", "/", nil)
	r.SetPathValue("sid", "a")
	s.apiServerDeleteStats(w, r)
	var st struct {
		Data struct{ Impact []struct{ Count int } }
	}
	if err := json.Unmarshal(w.Body.Bytes(), &st); err != nil || len(st.Data.Impact) < 4 {
		t.Errorf("删除节点前的统计：%s", w.Body)
	}
	for _, dry := range []bool{true, false} {
		if n, err := s.runCleanup(dry, func(string) {}); err != nil || n != int64(len(s.cleanRules())) {
			t.Fatalf("清理（只统计=%v）应是 %d 条：%d %v", dry, len(s.cleanRules()), n, err)
		}
	}
	for _, c := range s.cleanRules() {
		if n := count(t, s, `SELECT count(*) FROM `+c.Table); n != 1 {
			t.Errorf("%s 应只剩没过期的一条：%d", c.Table, n)
		}
	}
	if err := s.vacuum(func(string) {}); err != nil {
		t.Error(err)
	}
}

func TestSQLSSHCreds(t *testing.T) {
	s := fullServer(t)
	saveNode(t, s, &store.Server{SID: "a", Status: 1, Data: json.RawMessage(`{"ssh":{"host":"192.0.2.7","port":22,"username":"root"}}`)})
	for _, q := range []string{`INSERT INTO ssh_host_keys(sid,addr,key,seen_at) VALUES('a','192.0.2.7:22','k',1)`, `INSERT INTO ssh_credentials(sid,updated_at) VALUES('a',1)`} {
		if _, err := s.store.DB.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	save, err := s.credFromForm(getNode(t, s, "a"), map[string]any{"host": "192.0.2.7"})
	if err != nil || save == nil || save() != nil || count(t, s, `SELECT count(*) FROM ssh_credentials`) != 0 {
		t.Errorf("密码和私钥都没有了，整条认证应删掉：%v", err)
	}
	if err := s.store.CreateSession(store.Session{ID: "raw", CSRF: "c", ExpiresAt: time.Now().Add(time.Hour).Unix()}, "", ""); err != nil {
		t.Fatal(err)
	}
	sess, err := s.store.Session("raw")
	if err != nil {
		t.Fatal(err)
	}
	reauthMu.Lock()
	reauthMap[sess.ID] = time.Now().Add(time.Minute)
	reauthMu.Unlock()
	m := http.NewServeMux()
	s.sshCredRoutes(func(p string, h http.HandlerFunc) { m.HandleFunc(p, h) })
	w := httptest.NewRecorder()
	r := httptest.NewRequest("DELETE", "/api/admin/v1/servers/a/ssh-host-key", nil)
	r.AddCookie(&http.Cookie{Name: sessionCookie, Value: "raw"})
	m.ServeHTTP(w, r)
	if w.Code != 200 || count(t, s, `SELECT count(*) FROM ssh_host_keys`) != 0 {
		t.Errorf("清除旧指纹：%d %s", w.Code, w.Body)
	}
}

// 写不进数据库时（切换数据库期间、硬盘满了）删除要报错，不能让请求直接断掉。
func TestDeleteSnapshotWriteFails(t *testing.T) {
	s := fullServer(t)
	saveNode(t, s, &store.Server{SID: "a", Status: 1})
	m := mux4(s)
	store.PauseWrites(true)
	defer store.PauseWrites(false)
	for _, u := range []string{"/api/admin/v1/servers/a/mtr/snapshots", "/api/admin/v1/servers/a/mtr/snapshots/x"} {
		if r := do(m.ServeHTTP, "DELETE", u, ""); r["_status"] != 500 || r["success"] == true {
			t.Errorf("%s：%v", u, r)
		}
	}
}
