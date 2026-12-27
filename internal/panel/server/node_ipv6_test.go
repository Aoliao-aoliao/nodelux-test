package server

import (
	"net/http"
	"testing"

	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

// editData 打开编辑页时拿到的 data。
func editData(t *testing.T, s *Server, sid string) map[string]any {
	t.Helper()
	r := do(func(w http.ResponseWriter, r *http.Request) {
		r.SetPathValue("sid", sid)
		s.apiServerDetail(w, r)
	}, "GET", "/", "")
	if r["success"] != true {
		t.Fatalf("编辑页打不开：%v", r)
	}
	return mm(mm(mm(r["data"])["server"])["data"])
}

// 装探针时自动认到的 IPv6 只记在列里：编辑页要带出来，保存别的设置不能把它冲掉、双栈变成 IPv4。
// 留空时，开着「自动更新 IPv6」就接着用探针报上来的，关了才清掉。
func TestNodeIPv6(t *testing.T) {
	s := testServer(t)
	const sid, seen, typed = "node-v6", "2606:4700:4700::1111", "2001:4860:4860::8888"
	saveNode(t, s, &store.Server{SID: sid, Host: "8.8.8.8", IPv6: seen, Status: 1, TrafficReset: 1})
	s.recordHelloIP(sid, protocol.Hello{IPv4: "8.8.8.8", IPv6: seen}, "")
	defer s.dropNodeIP(sid) // 报上来的地址几个测试共用一份，用完去掉
	if ssh, has := getNode(t, s, sid).Data2("ssh"); has {
		t.Fatalf("准备的节点不对，data.ssh 里不该有东西：%v", ssh)
	}
	data := editData(t, s, sid)
	if got := mm(data["ssh"])["ipv6"]; got != seen {
		t.Errorf("编辑页应带出自动认到的 IPv6：%v", got)
	}
	for _, c := range []struct{ name, data, ipv6, badge string }{
		{"什么都没改", string(mustJSON(data)), seen, "dual"},
		{"没设过开关算开着，留空", `{"ssh":{"ipv6":""}}`, seen, "dual"},
		{"开着，只剩空格", `{"ssh":{"ipv6":" "},"api":{"autoUpdateIpv6OnReport":true}}`, seen, "dual"},
		{"关掉，留空", `{"ssh":{"ipv6":""},"api":{"autoUpdateIpv6OnReport":false}}`, "", "ipv4"},
		{"关着，手填", `{"ssh":{"ipv6":"` + typed + `"},"api":{"autoUpdateIpv6OnReport":false}}`, typed, "dual"},
		{"这次没带开关，存着的是关，留空", `{"ssh":{"ipv6":""}}`, "", "ipv4"},
		{"重新打开，留空", `{"ssh":{"ipv6":""},"api":{"autoUpdateIpv6OnReport":true}}`, seen, "dual"},
	} {
		v, msg := editForm(t, s, sid, `{"data":`+c.data+`}`)
		ssh, _ := v.Data2("ssh")
		if msg != "" || v.IPv6 != c.ipv6 || ssh["ipv6"] != c.ipv6 || nodeBadge(v) != c.badge {
			t.Errorf("%s：%q，列里 %q，data 里 %v，徽标 %s", c.name, msg, v.IPv6, ssh["ipv6"], nodeBadge(v))
		}
	}
	for _, c := range []struct{ name, auto, ipv6 string }{{"关掉以后清空，再连上也不补", "false", ""}, {"开着，连上时补回来", "true", seen}} {
		v, _ := editForm(t, s, sid, `{"data":{"ssh":{"ipv6":""},"api":{"autoUpdateIpv6OnReport":`+c.auto+`}}}`)
		v.IPv6 = ""
		saveNode(t, s, v)
		h := protocol.Hello{Version: "0.3.8", IPv4: "8.8.8.8", IPv6: seen}
		s.saveHello(sid, h, []byte(`{}`))
		s.recordHelloIP(sid, h, "")
		if got := getNode(t, s, sid).IPv6; got != c.ipv6 {
			t.Errorf("%s：%q", c.name, got)
		}
	}
	if _, msg := editForm(t, s, sid, `{"data":{"ssh":{"ipv6":"http://x/"}}}`); msg != "IPv6 地址格式不正确" || getNode(t, s, sid).IPv6 != seen {
		t.Errorf("填错应该报错，原来的地址不动：%q", msg)
	}
}

// 自己接入的 Windows 节点，系统也只记在列里：编辑页不能显示成 Linux，保存别的设置不能改掉它；手动选的照样能改。
func TestNodePlatform(t *testing.T) {
	s := testServer(t)
	const sid = "node-win"
	saveNode(t, s, &store.Server{SID: sid, Platform: "windows", Status: 1, TrafficReset: 1})
	data := editData(t, s, sid)
	if got := mm(data["installProfile"])["platform"]; got != "windows" {
		t.Errorf("编辑页应显示 Windows：%v", got)
	}
	for _, c := range []struct{ name, data, want string }{
		{"什么都没改", string(mustJSON(data)), "windows"},
		{"手动改成 Linux", `{"installProfile":{"platform":"unix"}}`, "unix"},
	} {
		if v, msg := editForm(t, s, sid, `{"data":`+c.data+`}`); msg != "" || v.Platform != c.want {
			t.Errorf("%s：%q，存成了 %q", c.name, msg, v.Platform)
		}
	}
	for _, c := range []struct{ os, want string }{{"linux", "unix"}, {"windows", "windows"}} { // 以前被改错的，探针再连上时改回来
		if s.saveHello(sid, protocol.Hello{Version: "0.3.8", OS: c.os}, []byte(`{}`)); getNode(t, s, sid).Platform != c.want {
			t.Errorf("探针报 %s 之后系统是 %q", c.os, getNode(t, s, sid).Platform)
		}
	}
}
