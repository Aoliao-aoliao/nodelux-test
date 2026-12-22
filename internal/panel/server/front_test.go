package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"nodelux/internal/panel/nq"
	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

// 服务状态页：故障记录来自真实的探测结果，出过故障的日子要标出来，7 天按小时给 168 格。
func TestServiceStatusPage(t *testing.T) {
	s := fullServer(t)
	saveNode(t, s, &store.Server{SID: "a", Status: 1})
	s.hub.Update("a", protocol.Stat{}, 2000) // 节点在线，才判断得出服务现在的状态
	web := &nq.Target{Name: "官网", TestType: "http", Mode: "all", ProbeConfig: map[string]any{"publicStatusEnabled": true, "url": "https://example.com"}}
	if err := s.nq.SaveTarget(web, nil); err != nil {
		t.Fatal(err)
	}
	now := time.Now().Unix() / 60 * 60
	fill := func(from, to int64, ok, fail int) {
		t.Helper()
		for ts := from; ts < to; ts += 60 {
			if _, err := s.store.DB.Exec(`INSERT INTO nq_http(tid,ts,ok,fail) VALUES(?,?,?,?)`, web.ID, ts, ok, fail); err != nil {
				t.Fatal(err)
			}
		}
	}
	report := func(recv int) {
		s.nq.Ingest("a", protocol.ProbeReport{Round: now, Results: []protocol.ProbeResult{{ID: web.ID, At: now, Sent: 1, Recv: recv}}}, false)
	}
	old := now - 2*86400
	fill(old, old+1800, 0, 1)
	fill(old+1800, old+3600, 1, 0)
	fill(now-3600, now-1200, 1, 0)
	fill(now-1200, now, 0, 1)
	report(0)

	status := func() map[string]any { return mm(do(s.apiServiceStatus, "GET", "/", "")["data"]) }
	d := status()
	cur, recent := mm(d["current_incident"]), d["recent_incidents"].([]any)
	if cur["status"] != "ongoing" || cur["started_at"] != float64(now-1200) || mm(d["summary"])["active_incidents"] != 1.0 {
		t.Errorf("正在发生的故障不对：%v", cur)
	}
	if len(recent) != 1 || mm(recent[0])["duration_seconds"] != 1800.0 || mm(recent[0])["brief"] != false {
		t.Errorf("最近的故障不对：%v", recent)
	}
	found := false
	for _, x := range mm(d["services"].([]any)[0])["history"].([]any) {
		if b := mm(x); b["start_at"] == float64(dayStart(old)) {
			found = b["quality"] == "critical"
		}
	}
	if !found {
		t.Errorf("出过故障的那天没有标成故障")
	}

	d = mm(do(func(w http.ResponseWriter, r *http.Request) {
		r.SetPathValue("key", web.PublicStatusKey)
		s.apiServiceDetail(w, r)
	}, "GET", "/?range=7d", "")["data"])
	if d["granularity"] != "hour" || len(d["history"].([]any)) != 168 || len(d["incidents"].([]any)) != 2 || d["has_data"] != true {
		t.Errorf("7 天详情不对：%v 格，%v", len(d["history"].([]any)), d["incidents"])
	}

	report(1) // 恢复后马上不再显示「故障中」
	if d = status(); d["current_incident"] != nil || len(d["recent_incidents"].([]any)) != 2 {
		t.Errorf("恢复后：%v %v", d["current_incident"], d["recent_incidents"])
	}
}

// 节点详情页的首屏数据：离线时也有系统名和地区；价格管理员看得到，访客默认看不到。
func TestStatDetail(t *testing.T) {
	s := fullServer(t)
	saveNode(t, s, &store.Server{SID: "a", Status: 1, LocationCode: "JP", HostInfo: json.RawMessage(`{"platform":"debian","platformVersion":"12"}`),
		Data: json.RawMessage(`{"billing":{"price":"10","currency":"USD","cycle":"monthly"}}`)})
	setPersonalization(t, s, map[string]any{})
	v, err := s.store.Server("a")
	if err != nil {
		t.Fatal(err)
	}
	for admin, want := range map[bool]any{true: "10", false: nil} {
		n := s.statNode(v, admin)
		if n["platformInfo"] != "debian 12" || mm(n["location"])["code"] != "JP" {
			t.Errorf("系统或地区不对：%v %v", n["platformInfo"], n["location"])
		}
		if got := mm(mm(n["data"])["billing"])["price"]; got != want {
			t.Errorf("管理员=%v 看到的价格 %v，应该是 %v", admin, got, want)
		}
	}
}

// 大屏跟随站点设置：访客看不到仅管理员的入口，关了节点详情就不给详情链接。
func TestOrbitSettings(t *testing.T) {
	s := fullServer(t)
	s.bootPublic = map[string]any{}
	setPersonalization(t, s, map[string]any{"speedUnit": "bytes", "nodeDetail": map[string]any{"guestVisible": false},
		"branding":   map[string]any{"logo": "/media/logo.png"},
		"navigation": map[string]any{"public": map[string]any{"items": map[string]any{"network-quality": "admin"}}}})
	now := time.Now().Unix()
	if err := s.store.CreateSession(store.Session{ID: "s1", CSRF: "x", CreatedAt: now, ExpiresAt: now + 3600}, "", ""); err != nil {
		t.Fatal(err)
	}
	for admin, want := range map[bool]string{false: "home service-status", true: "home network-quality service-status"} {
		r := httptest.NewRequest("GET", "/theme/orbit", nil)
		if admin {
			r.AddCookie(&http.Cookie{Name: sessionCookie, Value: "s1"})
		}
		site := mm(s.orbitSettings(r)["site"])
		var ids []string
		for _, x := range site["nav"].([]map[string]any) {
			ids = append(ids, x["id"].(string))
		}
		if got := strings.Join(ids, " "); got != want {
			t.Errorf("管理员=%v 的导航是 %q，应该是 %q", admin, got, want)
		}
		if site["admin"] != admin || site["canLogin"] != true || site["nodeDetail"] != admin || site["speedUnit"] != "bytes" || site["logoUrl"] != "/media/logo.png" {
			t.Errorf("管理员=%v 的大屏设置不对：%v", admin, site)
		}
	}
}
