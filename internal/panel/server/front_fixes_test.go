package server

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"nodelux/internal/panel/nq"
	"nodelux/internal/panel/store"
)

// 站点口令已经输对的访客，打开不开放的节点详情要回首页并说明原因；再跳回口令页就会来回跳个不停。
func TestDenyAfterPassphrase(t *testing.T) {
	s := fullServer(t)
	setAccessConf(t, s, func(c *accessConf) { c.Mode, c.Secret = "passphrase", "k" })
	c := s.accessConf()
	get := func(path string, in bool) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", path, nil)
		if in {
			r.AddCookie(&http.Cookie{Name: guestCookie, Value: signGuest(c.Secret, "p", time.Now().Add(time.Hour).Unix())})
		}
		w := httptest.NewRecorder()
		s.deny(w, r, c)
		return w
	}
	if w := get("/stats/a/", true); w.Header().Get("Location") != "/" {
		t.Errorf("口令输对了的访客：%d %v", w.Code, w.Header())
	}
	if w := get("/api/stats/a/detail", true); w.Code != 403 || !strings.Contains(w.Body.String(), "GUEST_DETAIL_HIDDEN") {
		t.Errorf("接口要说明是详情没开放：%d %s", w.Code, w.Body)
	}
	if w := get("/stats/a/", false); !strings.HasPrefix(w.Header().Get("Location"), "/access/passphrase") {
		t.Errorf("没输口令的访客：%d %v", w.Code, w.Header())
	}
	if w := get("/api/stats/a/detail", false); w.Code != 401 {
		t.Errorf("没输口令的接口：%d %s", w.Code, w.Body)
	}
}

// 三网目标的可选列表里只放这台节点真的在测的。
func TestISPAvailableTargets(t *testing.T) {
	s := fullServer(t)
	saveNode(t, s, &store.Server{SID: "a", Status: 1})
	saveNode(t, s, &store.Server{SID: "b", Status: 1})
	mustDo(t, s.nq.SaveTarget(&nq.Target{Name: "都测", Host: "1.1.1.1", Port: 80, TestType: "tcping", Mode: "all"}, nil))
	mustDo(t, s.nq.SaveTarget(&nq.Target{Name: "只有 b 测", Host: "1.1.1.2", Port: 80, TestType: "tcping", Mode: "specific"}, []string{"b"}))
	cfg := s.ispConfig()
	for sid, want := range map[string]string{"a": "都测", "b": "只有 b 测,都测"} {
		var names []string
		for _, x := range s.nodeISPJSON(&cfg, sid, sid)["availableTargets"].([]map[string]any) {
			names = append(names, x["name"].(string))
		}
		if got := strings.Join(names, ","); len(names) != strings.Count(want, ",")+1 || !strings.Contains(got, "都测") || sid == "b" && !strings.Contains(got, "只有 b 测") {
			t.Errorf("%s 可选 %q，应该是 %q", sid, got, want)
		}
	}
}

// 锁定的目标后来不测这台了：界面不能还写着已锁定；以后又测了，原来的锁定接着有效。
func TestISPLockNotTested(t *testing.T) {
	s := fullServer(t)
	saveNode(t, s, &store.Server{SID: "a", Status: 1})
	saveNode(t, s, &store.Server{SID: "b", Status: 1})
	tg := &nq.Target{Name: "电信", Host: "1.1.1.1", Port: 80, TestType: "tcping", Mode: "all"}
	mustDo(t, s.nq.SaveTarget(tg, nil))
	cfg := s.ispConfig()
	cfg.Nodes["a"] = nodeISP{Overrides: map[string][]string{"telecom": {tg.ID}}}
	check := func(when string, want bool) {
		t.Helper()
		j := s.nodeISPJSON(&cfg, "a", "a")
		if got := len(j["overrides"].(map[string][]string)["telecom"]) > 0; got != want || j["hasOverride"] != want {
			t.Errorf("%s：overrides=%v hasOverride=%v，应该是 %v", when, j["overrides"], j["hasOverride"], want)
		}
		if src := j["effective"].(map[string]any)["telecom"].(map[string]any)["source"]; (src == "override") != want {
			t.Errorf("%s：实际用的是 %v", when, src)
		}
	}
	check("正在测", true)
	tg.Mode = "specific"
	mustDo(t, s.nq.SaveTarget(tg, []string{"b"}))
	check("只测 b 了", false)
	mustDo(t, s.nq.SaveTarget(tg, []string{"a", "b"}))
	check("又测 a 了", true)
}

// 路由变更后，看板要带上变更前的那条路径（地图上画虚线对比）。
func TestRouteGhost(t *testing.T) {
	s := fullServer(t)
	now := time.Now().Unix()
	const before, after = `[{"hop":1,"host":"10.0.0.1","asn":"AS1"},{"hop":2,"host":"10.0.0.2","asn":"AS2"}]`, `[{"hop":1,"host":"10.0.0.1","asn":"AS1"},{"hop":2,"host":"10.0.0.3","asn":"AS3"}]`
	for i, x := range []string{before, after, after} { // 连着两次才算变更：第 3 次检测时记下
		_, err := s.store.DB.Exec(`INSERT INTO mtr_snapshots(`+snapCols+`) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
			fmt.Sprint("m", i), "a", "k", "1.2.3.4", "电信", "ipv4", "schedule", "", "", 1, 10.0, 0.0, "", x, now-300+int64(i)*100)
		mustDo(t, err)
	}
	if g := s.boardTarget("a", "k", false)["ghost"]; g != nil {
		t.Errorf("还没有变更记录时不该有：%v", g)
	}
	_, err := s.store.DB.Exec(`INSERT INTO mtr_changes(id,sid,target_key,started_at,from_line,to_line,samples,avg,loss,hops) VALUES('c','a','k',?,'unknown','unknown',2,10,0,?)`, now-100, after)
	mustDo(t, err)
	g := mm(s.boardTarget("a", "k", false)["ghost"])
	hops, _ := g["hops"].([]map[string]any)
	if g["id"] != "old:m0" || g["endedAt"] != now-100 || len(hops) != 2 || hops[1]["host"] != "10.0.0.2" {
		t.Errorf("变更前的路径：%v", g)
	}
	masked, _ := mm(s.boardTarget("a", "k", true)["ghost"])["hops"].([]map[string]any)
	if len(masked) != 2 || masked[1]["host"] == "10.0.0.2" {
		t.Errorf("访客看到的要打码：%v", masked)
	}
}

// 自定义样式关着时：访客拿不到，管理员能拿到并知道是关着的（外观菜单里才能再打开）。
func TestCustomCSSOffForAdmin(t *testing.T) {
	s := persServer(t)
	const css = "a { color: red }"
	setPersonalization(t, s, map[string]any{"publicUserCustomCss": map[string]any{"enabled": false, "css": css}})
	mustDo(t, s.store.CreateSession(store.Session{ID: "raw", CSRF: "c", ExpiresAt: time.Now().Add(time.Hour).Unix()}, "", ""))
	guest, adm := httptest.NewRequest("GET", "/", nil), httptest.NewRequest("GET", "/", nil)
	adm.AddCookie(&http.Cookie{Name: sessionCookie, Value: "raw"})
	if th := mm(s.publicBootstrap(guest)["theme"]); th["customCss"] != nil {
		t.Errorf("访客：%v", th["customCss"])
	}
	if th := mm(s.publicBootstrap(adm)["theme"]); th["customCss"] != css || th["customCssOff"] != true {
		t.Errorf("管理员：%v %v", th["customCss"], th["customCssOff"])
	}
	if th := mm(s.loginBootstrap(adm)["theme"]); th["customCss"] != nil {
		t.Errorf("登录页：%v", th["customCss"])
	}
}
