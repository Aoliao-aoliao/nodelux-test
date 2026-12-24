package server

// 流媒体检测：编辑一组巡检时，单独关着的节点不能跟着打开；数据库没读到时，不说成没检测过、节点不存在。

import (
	"net/http"
	"slices"
	"testing"

	"nodelux/internal/panel/store"
)

func streamingMux(s *Server) http.HandlerFunc {
	m := http.NewServeMux()
	s.streamingRoutes(func(p string, h http.HandlerFunc) { m.HandleFunc(p, h) }, m)
	return m.ServeHTTP
}

// 编辑一组流媒体巡检：没提交开关的，各台保持原来的，新加的节点默认开；提交了就按提交的来。
func TestStreamingPlanKeepsSwitch(t *testing.T) {
	s := testServer(t)
	for _, sid := range []string{"on", "off", "fresh"} {
		saveNode(t, s, &store.Server{SID: sid, Status: 1})
	}
	set(t, s, "unlock.plans", map[string]*unlockPlan{
		"on":  {Groups: []string{"ai"}, Enabled: true, CronExpr: "0 3 * * *"},
		"off": {Groups: []string{"ai"}, CronExpr: "0 3 * * *"},
	})
	h := streamingMux(s)
	for _, c := range []struct {
		name, enabled  string
		on, off, fresh bool
	}{
		{"没提交开关", "", true, false, true},
		{"提交了关", `,"enabled":false`, false, false, false},
		{"提交了开", `,"enabled":true`, true, true, true},
	} {
		r := do(h, "POST", "/api/admin/streaming-unlock/plans", `{"ids":["on","off","fresh"],"plan":{"groups":["globe"],"cronExpr":"0 5 * * *"`+c.enabled+`}}`)
		if r["_status"] != 200 {
			t.Fatalf("%s，没存上：%v", c.name, r)
		}
		plans := s.unlockPlans()
		for sid, want := range map[string]bool{"on": c.on, "off": c.off, "fresh": c.fresh} {
			p := plans[sid]
			if p == nil {
				t.Errorf("%s，节点 %s 没有计划", c.name, sid)
				continue
			}
			if p.Enabled != want {
				t.Errorf("%s，节点 %s 的开关是 %v，应该是 %v", c.name, sid, p.Enabled, want)
			}
			if p.CronExpr != "0 5 * * *" || !slices.Equal(p.Groups, []string{"globe"}) {
				t.Errorf("%s，节点 %s 的时间和分组没改成新的：%+v", c.name, sid, *p)
			}
		}
	}
}

// 数据库没读出来时，巡检页、检测记录、节点详情都说没读到，不能是一个计划、一次检测都没有；马上检测也不能说成节点不存在。
func TestStreamingReadFail(t *testing.T) {
	s := testServer(t)
	saveNode(t, s, &store.Server{SID: "a", Status: 1})
	h := streamingMux(s)
	run := func(sid string) any {
		t.Helper()
		list, _ := do(h, "POST", "/api/admin/streaming-unlock/runs", `{"ids":["`+sid+`"]}`)["data"].([]any)
		if len(list) != 1 {
			t.Fatalf("马上检测 %s：%v", sid, list)
		}
		return mm(list[0])["error"]
	}
	if e := run("gone"); e != "节点不存在" {
		t.Errorf("马上检测已经删掉的节点：%v", e)
	}
	rename := func(from, to string) {
		t.Helper()
		if _, err := s.store.DB.Exec(`ALTER TABLE ` + from + ` RENAME TO ` + to); err != nil {
			t.Fatal(err)
		}
	}
	const nodes, reports, detail = "/api/admin/streaming-unlock/nodes", "/api/admin/streaming-unlock/nodes/a/reports", "/api/servers/a/streaming-unlock"
	for table, pages := range map[string][]string{
		"servers":        {nodes, detail},
		"settings":       {nodes},
		"unlock_reports": {nodes, reports, detail},
		"agent_tasks":    {nodes, detail},
	} {
		for _, p := range pages {
			if r := do(h, "GET", p, ""); r["_status"] != 200 {
				t.Fatalf("%s 本来读得到：%v", p, r)
			}
		}
		rename(table, table+"_x")
		for _, p := range pages {
			if r := do(h, "GET", p, ""); r["_status"] != 503 || r["message"] != dbDownText {
				t.Errorf("%s 没读出来时，%s 回的是 %v", table, p, r)
			}
		}
		if table == "servers" {
			if e := run("a"); e != dbDownText {
				t.Errorf("没读到节点时马上检测：%v", e)
			}
		}
		rename(table+"_x", table)
	}
}
