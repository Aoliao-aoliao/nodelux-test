package server

import (
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"nodelux/internal/panel/nq"
	"nodelux/internal/panel/store"
)

// 编辑一组监控：要么全存上，要么一点都不动。
func TestSchemeSave(t *testing.T) {
	s := fullServer(t)
	hs := grab(s.nqAdminRoutes)
	save := func(body string) map[string]any {
		return do(hs["POST /api/admin/monitor/schemes"], "POST", "/", body)
	}
	g := &nq.Region{Name: "机房"}
	mustDo(t, s.nq.SaveRegion(g))
	add := func(name, typ, host string, port int, pc map[string]any) *nq.Target {
		x := &nq.Target{RegionID: g.ID, Name: name, TestType: typ, Host: host, Port: port, Mode: "specific", AddressFamily: "auto", ProbeConfig: pc}
		mustDo(t, s.nq.SaveTarget(x, []string{"n-" + name}))
		return x
	}
	a, b := add("甲", "tcping", "a.example.com", 80, nil), add("乙", "tcping", "b.example.com", 80, nil)
	// 现在的样子：分组、目标、绑定的节点
	look := func() string {
		out := []string{}
		for _, r := range s.nq.Regions() {
			out = append(out, "组 "+r.Name)
		}
		for _, x := range s.nq.Targets() {
			pc, _ := x.ProbeConfig["headers"].(map[string]any)
			out = append(out, fmt.Sprintf("%s/%s:%d/%s/%s/%v/%v", x.Name, x.Host, x.Port, x.AddressFamily, s.nq.RegionName(x.RegionID), s.nq.Bindings(x.ID), pc))
		}
		slices.Sort(out)
		return strings.Join(out, "\n")
	}
	same := func(what, was string, r map[string]any, status int) {
		t.Helper()
		if r["_status"] != status || r["success"] == true {
			t.Errorf("%s：应该回 %d，回的是 %v", what, status, r)
		}
		if now := look(); now != was {
			t.Errorf("%s：没存成却变了\n原来 %s\n现在 %s", what, was, now)
		}
	}
	all := `"ids":["` + a.ID + `","` + b.ID + `"],"region_id":"` + g.ID + `"`

	was := look()
	same("新加的地址不对", was, save(`{`+all+`,"rename":"新名字","update":[{"id":"`+a.ID+`","name":"甲改","port":81}],"delete":["`+b.ID+`"],"add":{"test_type":"tcping","port":80,"mode":"all","items":[{"name":"好的","host":"c.example.com"},{"name":"坏的","host":"有 空格"}]}}`), 400)
	same("要改的已经没有了", was, save(`{`+all+`,"rename":"新名字","update":[{"id":"`+a.ID+`","name":"甲改"},{"id":"没有"}]}`), 404)
	same("没写是哪些", was, save(`{"rename":"新名字"}`), 400)
	store.PauseWrites(true)
	r := save(`{` + all + `,"rename":"新名字","update":[{"id":"` + a.ID + `","name":"甲改"}],"delete":["` + b.ID + `"]}`)
	store.PauseWrites(false)
	same("数据库写不进去", was, r, 500)

	// 一次改名、改一个、去掉一个、加两个（一个双栈，一个别处已有的）
	other := &nq.Target{Name: "别处的", TestType: "tcping", Host: "d.example.com", Port: 80, Mode: "all", AddressFamily: "auto"}
	mustDo(t, s.nq.SaveTarget(other, nil))
	r = save(`{` + all + `,"rename":"新名字","update":[{"id":"` + a.ID + `","name":"甲改","port":81}],"delete":["` + b.ID + `"],"add":{"test_type":"tcping","address_family":"dual","port":80,"mode":"specific","node_ids":["n1"],"items":[{"name":"新的","host":"b.example.com"},{"name":"重复","host":"d.example.com"}]}}`)
	if r["_status"] != 200 || mm(r["data"])["created"] != 1.0 || mm(r["data"])["skipped"] != 1.0 {
		t.Fatalf("应该存上：%v", r)
	}
	if now, want := look(), strings.Join([]string{"别处的/d.example.com:80/auto//[]/map[]", "新的/b.example.com:80/ipv4/新名字/[n1]/map[]", "新的/b.example.com:80/ipv6/新名字/[n1]/map[]", "甲改/a.example.com:81/auto/新名字/[n-甲]/map[]", "组 新名字"}, "\n"); now != sortLines(want) {
		t.Errorf("存成了\n%s\n应该是\n%s", now, sortLines(want))
	}
	if x := s.nq.Target(a.ID); x.Sort != a.Sort || x.CreatedAt != a.CreatedAt {
		t.Error("原来那条的顺序、创建时间不该变")
	}
	if n := count(t, s, `SELECT count(DISTINCT sort) FROM nq_targets`); n != 4 {
		t.Errorf("新加的排序重了：%d", n)
	}

	// 分组里还有别人的目标：改名是新建一个分组；没收到回复又点一次，不会再多一个同名的
	mustDo(t, s.nq.SaveTarget(&nq.Target{RegionID: g.ID, Name: "同组别人的", TestType: "ping", Host: "e.example.com", Mode: "all", AddressFamily: "auto"}, nil))
	one := `{"ids":["` + a.ID + `"],"region_id":"` + g.ID + `","rename":"分出来","update":[{"id":"` + a.ID + `"}]}`
	for range 2 {
		if r := save(one); r["_status"] != 200 {
			t.Fatalf("应该存上：%v", r)
		}
	}
	names := []string{}
	for _, x := range s.nq.Regions() {
		names = append(names, x.Name)
	}
	slices.Sort(names)
	if strings.Join(names, " ") != "分出来 新名字" || s.nq.RegionName(s.nq.Target(a.ID).RegionID) != "分出来" {
		t.Errorf("分组有 %v，目标在 %s", names, s.nq.RegionName(s.nq.Target(a.ID).RegionID))
	}
}

// 双栈的两条绑的节点不一样时，在编辑框里各占一行：只去掉其中一行，另一行要留着，记录和绑定的节点都不动；去掉的那行不会又冒出来。
func TestSchemeSaveSplitPair(t *testing.T) {
	s := fullServer(t)
	save := grab(s.nqAdminRoutes)["POST /api/admin/monitor/schemes"]
	pair := func(host, n4, n6 string) (a, b *nq.Target) {
		a = &nq.Target{Name: host, TestType: "tcping", Host: host, Port: 80, Mode: "specific", AddressFamily: "ipv4"}
		mustDo(t, s.nq.SaveTarget(a, []string{n4}))
		b = &nq.Target{Name: host, TestType: "tcping", Host: host, Port: 80, Mode: "specific", AddressFamily: "ipv6", DualParentID: a.ID}
		mustDo(t, s.nq.SaveTarget(b, []string{n6}))
		for _, x := range []*nq.Target{a, b} {
			_, err := s.store.DB.Exec(`INSERT INTO nq_m(sid,tid,ts,avg,sent,recv) VALUES('n',?,1,1,1,1)`, x.ID)
			mustDo(t, err)
		}
		return
	}
	post := func(what string, ids, keep, drop []string) {
		t.Helper()
		q := func(l []string, obj bool) string {
			out := []string{}
			for _, x := range l {
				if obj {
					x = `{"id":"` + x + `"}`
				} else {
					x = `"` + x + `"`
				}
				out = append(out, x)
			}
			return "[" + strings.Join(out, ",") + "]"
		}
		if r := do(save, "POST", "/", `{"ids":`+q(ids, false)+`,"update":`+q(keep, true)+`,"delete":`+q(drop, false)+`}`); r["_status"] != 200 {
			t.Fatalf("%s：没存上 %v", what, r)
		}
	}
	// 等删掉的那条的记录清完，再看留着的那条的记录还在不在
	history := func(gone, kept string) int {
		t.Helper()
		for range 100 {
			if count(t, s, `SELECT count(*) FROM nq_kv WHERE k=?`, "purge."+gone)+count(t, s, `SELECT count(*) FROM nq_m WHERE tid=?`, gone) == 0 {
				break
			}
			time.Sleep(50 * time.Millisecond)
		}
		return count(t, s, `SELECT count(*) FROM nq_m WHERE tid=?`, kept)
	}
	child := func(id string) (n int) {
		for _, x := range s.nq.Targets() {
			if x.DualParentID == id {
				n++
			}
		}
		return
	}

	a, b := pair("a.example.com", "n4", "n6")
	post("只去掉 IPv4 那行", []string{a.ID, b.ID}, []string{b.ID}, []string{a.ID})
	if x := s.nq.Target(b.ID); s.nq.Target(a.ID) != nil || x == nil || x.DualParentID != "" || x.AddressFamily != "ipv6" || fmt.Sprint(s.nq.Bindings(b.ID)) != "[n6]" {
		t.Errorf("只去掉 IPv4 那行：IPv4 %v，IPv6 %+v，绑着 %v", s.nq.Target(a.ID), x, s.nq.Bindings(b.ID))
	}
	if n := history(a.ID, b.ID); n != 1 {
		t.Errorf("只去掉 IPv4 那行：留着的 IPv6 的记录剩 %d 条", n)
	}

	a, b = pair("b.example.com", "n4", "n6")
	post("只去掉 IPv6 那行", []string{a.ID, b.ID}, []string{a.ID}, []string{b.ID})
	if x := s.nq.Target(a.ID); s.nq.Target(b.ID) != nil || x == nil || x.AddressFamily != "ipv4" || child(a.ID) != 0 || fmt.Sprint(s.nq.Bindings(a.ID)) != "[n4]" {
		t.Errorf("只去掉 IPv6 那行：IPv6 %v，IPv4 %+v，又配了 %d 条，绑着 %v", s.nq.Target(b.ID), x, child(a.ID), s.nq.Bindings(a.ID))
	}
	if n := history(b.ID, a.ID); n != 1 {
		t.Errorf("只去掉 IPv6 那行：留着的 IPv4 的记录剩 %d 条", n)
	}

	// 两条合成一行显示的：去掉这一行，两条都去掉
	a, b = pair("c.example.com", "n", "n")
	post("去掉合成一行的", []string{a.ID}, nil, []string{a.ID})
	if s.nq.Target(a.ID) != nil || s.nq.Target(b.ID) != nil {
		t.Errorf("去掉合成一行的：IPv4 %v，IPv6 %v", s.nq.Target(a.ID), s.nq.Target(b.ID))
	}
	// 两行都留着：还是一对，各存各的
	a, b = pair("d.example.com", "n4", "n6")
	post("两行都留着", []string{a.ID, b.ID}, []string{a.ID, b.ID}, nil)
	if x := s.nq.Target(b.ID); x == nil || x.DualParentID != a.ID || child(a.ID) != 1 || fmt.Sprint(s.nq.Bindings(b.ID)) != "[n6]" {
		t.Errorf("两行都留着：IPv6 %+v，配了 %d 条，绑着 %v", x, child(a.ID), s.nq.Bindings(b.ID))
	}
}

func sortLines(x string) string {
	l := strings.Split(x, "\n")
	slices.Sort(l)
	return strings.Join(l, "\n")
}

// 一组网页监控加了请求头，有一个网址不对：别的网址也不能先带上这个请求头。
func TestSchemeSaveHTTP(t *testing.T) {
	s := fullServer(t)
	save := grab(s.nqAdminRoutes)["POST /api/admin/monitor/schemes"]
	mk := func(u string) *nq.Target {
		x := &nq.Target{Name: u, TestType: "http", Mode: "all", AddressFamily: "auto", ProbeConfig: map[string]any{"url": u, "method": "GET", "headers": map[string]any{"X-Old": "1"}}}
		mustDo(t, s.nq.SaveTarget(x, nil))
		return x
	}
	a, b := mk("https://a.example.com/"), mk("https://b.example.com/")
	body := func(second string) string {
		one := func(id, u string) string {
			return `{"id":"` + id + `","test_type":"http","probe_config":{"url":"` + u + `","method":"GET","headers":{"X-New":"2"}}}`
		}
		return `{"ids":["` + a.ID + `","` + b.ID + `"],"update":[` + one(a.ID, "https://a.example.com/") + `,` + one(b.ID, second) + `],"add":{"test_type":"http","copy_from":"` + a.ID + `","mode":"all","items":[{"name":"c","probe_config":{"url":"https://c.example.com/","method":"GET"}}]}}`
	}
	heads := func(id string) string { return fmt.Sprint(s.nq.Target(id).ProbeConfig["headers"]) }
	if r := do(save, "POST", "/", body("不是网址")); r["_status"] != 400 || heads(a.ID) != "map[X-Old:1]" || len(s.nq.Targets()) != 2 {
		t.Errorf("有一个不对就都不该存：%v，第一个的请求头 %s", r, heads(a.ID))
	}
	if r := do(save, "POST", "/", body("https://b.example.com/")); r["_status"] != 200 || heads(a.ID) != "map[X-New:2 X-Old:1]" || heads(b.ID) != "map[X-New:2 X-Old:1]" || len(s.nq.Targets()) != 3 {
		t.Errorf("都对就该都存上：%v，%s %s", r, heads(a.ID), heads(b.ID))
	}
}
