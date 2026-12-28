package server

import (
	"cmp"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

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

// noticeV6 通知里写的 IPv6，应该和服务器列表里的一样。
func noticeV6(t *testing.T, s *Server, v *store.Server) {
	t.Helper()
	if got, want := s.tgInfo(v, true), "\nIPv6："+cmp.Or(v.IPv6, "无")+"\n"; !strings.Contains(got, want) {
		t.Errorf("通知里的 IPv6 和列表里的（%q）不一样：%q", v.IPv6, got)
	}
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
		noticeV6(t, s, v)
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
	v := getNode(t, s, sid)
	v.SetData("ssh", map[string]any{"host": "", "ipv6": "", "port": 22}) // 添加时没填地址，后来才自动认到
	saveNode(t, s, v)
	if v, msg := editForm(t, s, sid, `{"data":{"api":{"mode":true}}}`); msg != "" || v.Host != "8.8.8.8" || v.IPv6 != seen {
		t.Errorf("只改别的项（重置通信密钥就是这样存的），地址不能没了：%q %q %q", msg, v.Host, v.IPv6)
	}
}

// 「自动更新 IPv6」开着、自己又填了别的地址：探针再报原来那个时不换掉，报的真变了才跟着换。
// 提醒里只写新地址；来回换也只提醒几次。
func TestTypedIPv6(t *testing.T) {
	s := fullServer(t)
	const sid, seen, typed, moved = "node-typed", "2606:4700:4700::1111", "2001:4860:4860::8888", "2606:4700:4700::1001"
	mustDo(t, s.saveRule(newRule("系统提醒", "builtin", "", map[string]any{"mode": "all"}, map[string]any{"builtin": "system-notice"},
		map[string]any{"events": map[string]any{"hostAddressChange": true}}, map[string]any{}, defActions(), true)))
	saveNode(t, s, &store.Server{SID: sid, Host: "8.8.8.8", IPv6: typed, Status: 1, TrafficReset: 1})
	defer s.dropNodeIP(sid)
	report := func(v6 string) string {
		h := protocol.Hello{Version: "0.3.8", IPv4: "8.8.8.8", IPv6: v6}
		s.saveHello(sid, h, []byte(`{}`))
		s.recordHelloIP(sid, h, "")
		noticeV6(t, s, getNode(t, s, sid))
		return getNode(t, s, sid).IPv6
	}
	const notices = `FROM notify_events WHERE title LIKE '%主机地址已自动更新'`
	for range 2 {
		if got := report(seen); got != typed || count(t, s, `SELECT count(*) `+notices) != 0 {
			t.Fatalf("自己填的被换成了 %s，或者误报地址变化", got)
		}
	}
	report("") // IPv6 断了一会儿又回来，还是原来那个：不算变了
	if got := report(seen); got != typed || count(t, s, `SELECT count(*) `+notices) != 0 {
		t.Fatalf("IPv6 断一下再回来，自己填的被换成了 %s，或者误报地址变化", got)
	}
	report("")
	body := ""
	if got := report(moved); got != moved {
		t.Errorf("地址真的变了要跟着换：%s", got)
	}
	mustDo(t, s.store.DB.QueryRow(`SELECT body `+notices).Scan(&body))
	if body != "公网 IP 变化，已改为 "+moved {
		t.Errorf("提醒只写变了的地址：%q", body)
	}
	for _, data := range []string{`{"ssh":{"ipv6":"` + typed + `"},"api":{"autoUpdateIpv6OnReport":false}}`, `{"api":{"autoUpdateIpv6OnReport":true}}`} {
		if _, msg := editForm(t, s, sid, `{"data":`+data+`}`); msg != "" {
			t.Fatal(msg)
		}
	}
	if got := getNode(t, s, sid).IPv6; got != moved {
		t.Errorf("刚打开开关就该换成探针报的：%s", got)
	}
	for i := range 20 {
		report(fmt.Sprintf("2606:4700:4700::%x", 0x2000+i))
	}
	if n := count(t, s, `SELECT count(*) `+notices); n != 3 || getNode(t, s, sid).IPv6 != "2606:4700:4700::2013" {
		t.Errorf("来回换地址：提醒了 %d 次，现在是 %s", n, getNode(t, s, sid).IPv6)
	}
}

// 连上了、还没发来数据就断开的不算上线过，不然过一会儿会报离线；连着报到的一条都不丢。
func TestAgentNoDataYet(t *testing.T) {
	e := newSecEnv(t, "public")
	e.exec(`UPDATE servers SET last_online=0`)
	srv := httptest.NewServer(e.h)
	defer srv.Close()
	stat, _ := json.Marshal(secStat())
	for _, c := range []struct {
		name string
		say  []string
		up   bool
	}{
		{"没发数据", []string{`{"t":"hello","d":{"version":"0.3.7"}}`, `{"t":"hello","d":{"version":"0.3.8","hostname":"h"}}`}, false},
		{"发了数据", []string{`{"t":"stat","d":` + string(stat) + `}`}, true},
	} {
		conn, _, err := websocket.Dial(t.Context(), srv.URL+"/api/agent/ws", &websocket.DialOptions{HTTPHeader: http.Header{"Authorization": {"Bearer zzsecret-apikey-" + secPub}}})
		mustDo(t, err)
		conn.SetReadLimit(4 << 20)
		for _, x := range append(c.say, `{"t":"ping"}`) {
			mustDo(t, conn.Write(t.Context(), websocket.MessageText, []byte(x)))
		}
		for { // 收到 pong：前面的都处理完了
			_, b, err := conn.Read(t.Context())
			mustDo(t, err)
			if strings.Contains(string(b), `"pong"`) {
				break
			}
		}
		if v := getNode(t, e.s, secPub); !c.up && v.AgentVersion != "0.3.8" {
			t.Errorf("连着报到两次，后一次没记下：%s", v.AgentVersion)
		}
		conn.CloseNow()
		for i := 0; i < 100 && e.s.agent(secPub) != nil; i++ {
			time.Sleep(20 * time.Millisecond)
		}
		time.Sleep(100 * time.Millisecond)
		if at := getNode(t, e.s, secPub).LastOnline; (at > 0) != c.up {
			t.Errorf("%s就断开：上线时间 %d", c.name, at)
		}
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
	if v, msg := editForm(t, s, sid, `{"data":{"api":{"mode":true}}}`); msg != "" || v.Platform != "windows" {
		t.Errorf("只改别的项，又变回以前存着的 %q %s", v.Platform, msg)
	}
}
