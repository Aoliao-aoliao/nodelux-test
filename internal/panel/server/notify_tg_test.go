package server

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
	"time"

	"nodelux/internal/panel/hub"
	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

type tgGot struct {
	Chat  string `json:"chat_id"`
	Text  string `json:"text"`
	Mode  string `json:"parse_mode"`
	Reply struct {
		Keys [][]struct {
			Text string `json:"text"`
			URL  string `json:"url"`
		} `json:"inline_keyboard"`
	} `json:"reply_markup"`
}

// links 按钮依次打开哪些地址。
func (g tgGot) links() (out string) {
	for _, row := range g.Reply.Keys {
		for _, k := range row {
			out += k.Text + " " + k.URL + "\n"
		}
	}
	return
}

func tgGots(t *testing.T, raw []string) map[string]tgGot {
	t.Helper()
	out := map[string]tgGot{}
	for _, x := range raw {
		var g tgGot
		mustDo(t, json.Unmarshal([]byte(x), &g))
		g.Text = regexp.MustCompile(`\d{4}-\d\d-\d\d \d\d:\d\d:\d\d`).ReplaceAllString(g.Text, "T")
		out[g.Chat] = g
	}
	return out
}

// tgNode 一台资料齐全的服务器。
func tgNode(t *testing.T, s *Server, sid, name string) {
	t.Helper()
	mustDo(t, s.store.SaveServer(&store.Server{SID: sid, Name: name, Status: 1, APIKey: "k-" + sid, LocationCode: "HK", TrafficLimit: 2 << 40, HostInfo: json.RawMessage(`{"cpuCores":2}`)}))
	s.hub.Update(sid, protocol.Stat{Mem: protocol.Mem{Virtual: protocol.MemInfo{Total: 1969 << 20}}, DiskSummary: &protocol.DiskSummary{Total: 15 << 30}}, 1000)
	nodeIPs.Lock()
	s.nodeIPLoad()
	nodeIPs.m[sid] = pubIP{V4: "203.0.113.5"}
	nodeIPs.Unlock()
	t.Cleanup(func() {
		nodeIPs.Lock()
		delete(nodeIPs.m, sid)
		nodeIPs.Unlock()
	})
}

// 掉线、恢复排成的样子；群里别人也看得到，不列 IP。
func TestTelegramLayout(t *testing.T) {
	s := testServer(t)
	url, wait := recorder(t, `{"ok":true}`)
	tgNode(t, s, "tg1", "香港&1")
	me, group := freshChat("770021"), freshChat("-770021")
	set(t, s, keyTG, tgConfig{Enabled: true, Token: "t", ChatIDs: []string{me, group}, BaseAPIURL: url})
	set(t, s, keyPolicy, map[string]any{"defaultChannels": []string{"telegram"}})
	set(t, s, "site.url", "https://p.example/")
	r := offlineRule(t, s)
	say := func(phase, title, body string) {
		s.emit(r, nEvent{TargetKey: "sid:tg1", SID: "tg1", Phase: phase, Category: "availability", Node: "香港&1", Title: "香港&1 " + title, Body: "服务器「香港&1」" + body})
	}
	const spec, ips, limit = "服务器：香港&amp;1 [🇭🇰]\n配置：2C / 2G / 15G\n", "IPv4：203.0.113.5\nIPv6：无\n", "流量限额：2 TB（双向）\n\n"
	const foot = "\n时间：T（北京时间）\n来源：<a href=\"https://p.example\">Nodelux</a>"
	const keys = "📊 进入面板 https://p.example\n🌐 服务器详情 https://p.example/stats/tg1/\n"
	say("triggered", "离线", "已离线 2 分钟")
	got := tgGots(t, wait(2))
	for chat, want := range map[string]string{me: spec + ips + limit, group: spec + limit} {
		want = "<b>🔴 🔴 🔴 服务器离线通知</b>\n\n" + want + "状态：已离线 2 分钟" + foot
		if g := got[chat]; g.Text != want || g.Mode != "HTML" || g.links() != keys {
			t.Errorf("发给 %s：%q\n应该是 %q\n按钮 %q", chat, g.Text, want, g.links())
		}
	}
	say("recovered", "恢复在线", "已恢复在线，离线时长 3 分钟")
	got = tgGots(t, wait(4)[2:])
	if want := "<b>🟢 🟢 🟢 服务器上线通知</b>\n\n" + spec + ips + limit + "状态：已恢复在线，离线时长 3 分钟" + foot; got[me].Text != want {
		t.Errorf("%q\n应该是 %q", got[me].Text, want)
	}
}

// 自己写的标题和正文照原样；没填站点网址时私聊用平时打开后台的地址，群里不放。暂存过的补发时还是这个样子。
func TestTelegramOwnWords(t *testing.T) {
	s := testServer(t)
	url, wait := recorder(t, `{"ok":true}`)
	tgNode(t, s, "tg2", "hk")
	me, group := freshChat("770022"), freshChat("-770022")
	set(t, s, keyTG, tgConfig{Enabled: true, Token: "t", ChatIDs: []string{me, group}, BaseAPIURL: url})
	now := time.Now()
	dnd := func(on bool) {
		set(t, s, keyPolicy, map[string]any{"defaultChannels": []string{"telegram"}, "sourceDisplay": "none", "doNotDisturb": map[string]any{"enabled": on,
			"start": now.Add(-time.Hour).In(cst).Format("15:04"), "end": now.Add(time.Hour).In(cst).Format("15:04"), "days": []int{}}})
	}
	splitCache.Store(nil)
	set(t, s, keySeenURL, "https://admin.example")
	act := defActions()
	act["message"] = map[string]any{"triggered": map[string]any{"icon": "急", "title": "{{server}} 的 CPU 高了", "body": "服务器「{{server}}」要看一下 <现在>"}}
	r := newRule("CPU", "stats", "", map[string]any{"mode": "all"}, map[string]any{"metric": "cpu"}, map[string]any{}, map[string]any{}, act, true)
	mustDo(t, s.saveRule(r))
	dnd(true)
	s.emit(r, nEvent{TargetKey: "sid:tg2", SID: "tg2", Phase: "triggered", Category: "alert", Node: "hk", Title: "hk：CPU达到告警线", Body: "CPU 95%（告警线 90%）"})
	s.flushHeld(now)
	wait(0)
	dnd(false)
	s.flushHeld(now)
	got := tgGots(t, wait(2))
	if g := got[me]; !strings.HasPrefix(g.Text, "<b>急 [免打扰补发] hk 的 CPU 高了</b>\n\n服务器：hk [🇭🇰]\n") ||
		!strings.HasSuffix(g.Text, "\n\n服务器「hk」要看一下 &lt;现在&gt;\n\n时间：T（北京时间）") || !strings.Contains(g.links(), "https://admin.example/stats/tg2/") {
		t.Errorf("私聊：%q %q", g.Text, g.links())
	}
	if g := got[group]; g.links() != "" || strings.Contains(g.Text, "203.0.113.5") {
		t.Errorf("群里不该有后台地址和 IP：%q %q", g.Text, g.links())
	}
}

// Telegram 不认按钮的地址就去掉按钮，不认排版就发纯文字；收件人不对的不用再试。
func TestTelegramFallback(t *testing.T) {
	var reqs []tgGot
	refuse := func(tgGot) string { return "" }
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var g tgGot
		_ = json.NewDecoder(r.Body).Decode(&g)
		reqs = append(reqs, g)
		if why := refuse(g); why != "" {
			w.WriteHeader(http.StatusBadRequest)
			b, _ := json.Marshal(map[string]any{"ok": false, "description": "Bad Request: " + why})
			_, _ = w.Write(b)
			return
		}
		_, _ = io.WriteString(w, `{"ok":true}`)
	}))
	defer ts.Close()
	s := testServer(t)
	msg := tgMsg{rich: "<b>标题</b>", plain: "标题", keys: []map[string]string{{"text": "面板", "url": "http://nas:5555"}}}
	send := func(f func(tgGot) string) (tgGot, error) {
		reqs, refuse = nil, f
		err := s.sendTelegram(tgConfig{Token: "t", BaseAPIURL: ts.URL}, "1", msg)
		return reqs[len(reqs)-1], err
	}
	if g, err := send(func(tgGot) string { return "" }); err != nil || len(reqs) != 1 || g.links() == "" || g.Mode != "HTML" {
		t.Errorf("平时一次发好：%v %+v", err, reqs)
	}
	noKeys := func(g tgGot) string {
		if g.links() != "" {
			return "BUTTON_URL_INVALID"
		}
		return ""
	}
	if g, err := send(noKeys); err != nil || len(reqs) != 2 || g.Text != msg.rich || g.Mode != "HTML" {
		t.Errorf("不认按钮：%v %+v", err, reqs)
	}
	noTags := func(g tgGot) string {
		if g.Mode != "" {
			return "can't parse entities"
		}
		return ""
	}
	if g, err := send(noTags); err != nil || len(reqs) != 3 || g.Text != msg.plain || g.links() != "" {
		t.Errorf("不认排版：%v %+v", err, reqs)
	}
	if _, err := send(func(tgGot) string { return "chat not found" }); err == nil || len(reqs) != 1 {
		t.Errorf("收件人不对：%v，发了 %d 次", err, len(reqs))
	}
}

func TestTelegramWords(t *testing.T) {
	for in, want := range map[string]string{"hk 离线": "服务器离线通知", "hk 恢复在线": "服务器上线通知", "hk 仍然离线": "服务器仍然离线", "hk：CPU达到告警线": "CPU达到告警线",
		"hk → 上海电信：探测异常": "上海电信：探测异常", "hk 将在 3 天后到期": "服务器将在 3 天后到期", "发现新服务器：hk": "发现新服务器", "面板存不进数据": "面板存不进数据", "hk": "hk"} {
		if got := tgTitle(in, "hk"); got != want {
			t.Errorf("%s：%s，应该是 %s", in, got, want)
		}
	}
	if got := tgTitle("磁盘快满", ""); got != "磁盘快满" {
		t.Errorf("不知道是哪台的照原样：%s", got)
	}
	for in, want := range map[string]string{"🔴": "🔴 🔴 🔴", "⚠️": "⚠️ ⚠️ ⚠️", "急": "急", "🔥🔥": "🔥🔥", "": ""} {
		if got := tgIcons(in); got != want {
			t.Errorf("图标 %q：%q，应该是 %q", in, got, want)
		}
	}
	for in, want := range map[uint64]string{486 << 20: "486M", 961 << 20: "1G", 1969 << 20: "2G", 15 << 30: "15G", 1863 << 30: "1.8T"} {
		if got := sizeShort(in); got != want {
			t.Errorf("%d：%s，应该是 %s", in, got, want)
		}
	}
	for in, want := range map[string]string{"HK": "🇭🇰", "us": "🇺🇸", "": "", "A1": "", "USA": ""} {
		if got := flagOf(in); got != want {
			t.Errorf("国旗 %q：%q", in, got)
		}
	}
	// 正文太长时只截正文，时间留着
	m := testServer(t).tgMessage(outMsg{Icon: "🔔", Title: "长", Body: strings.Repeat("字<", 4000), At: time.Now(), Site: "Nodelux"}, "", true)
	if n := tgLen(m.plain); n > 4096 || !strings.HasSuffix(m.plain, "（北京时间）\n来源：Nodelux") || !strings.HasSuffix(m.rich, "（北京时间）\n来源：Nodelux") {
		t.Errorf("%d 个字符，结尾 %q", n, m.plain[len(m.plain)-60:])
	}
}

// 记下站长平时打开后台的地址：偶尔用 IP 打开不换掉域名，本机地址不记，反向代理没说是 https 的看浏览器怎么说。
func TestAdminAddressSeen(t *testing.T) {
	s := testServer(t)
	splitCache.Store(nil) // 别的测试可能刚开过前后台分开
	for _, c := range []struct{ host, referer, want string }{
		{"127.0.0.1:5555", "", ""},
		{"203.0.113.9:5555", "", "http://203.0.113.9:5555"},
		{"p.example", "", "http://p.example"},
		{"p.example", "https://evil.example/admin", "http://p.example"},
		{"p.example", "https://p.example/admin", "https://p.example"},
		{"203.0.113.9:5555", "", "https://p.example"},
		{"new.example", "https://new.example/admin", "https://new.example"},
	} {
		r := httptest.NewRequest("GET", "http://"+c.host+"/api/admin/v1/x", nil)
		if c.referer != "" {
			r.Header.Set("Referer", c.referer)
		}
		s.sawAdmin(r)
		if got := s.homeURL(true); got != c.want {
			t.Errorf("用 %s 打开以后：%q，应该是 %q", c.host, got, c.want)
		}
	}
	if got := s.homeURL(false); got != "" {
		t.Errorf("没说过能公开的地址不能发到群里：%q", got)
	}
}

// 先在后台加好服务器，过一阵才装探针：刚连上、第一次的数据还没到，不能先报离线再报恢复。
func TestNewNodeNotOffline(t *testing.T) {
	s := testServer(t)
	wait := hookTo(t, s)
	r := offlineRule(t, s)
	v := &store.Server{SID: "a", Name: "hk", Status: 1}
	list := []*store.Server{v}
	t0 := time.Now()
	s.nt().started = t0.Add(-time.Hour)
	s.nt().watchNodes(list, t0.Unix())
	at := func(sec int, l hub.Live) {
		s.evalOffline(r, list, map[string]hub.Live{"a": l}, t0.Add(time.Duration(sec)*time.Second))
	}
	at(600, hub.Live{})
	v.AgentVersion = "0.3.8"
	at(610, hub.Live{Connected: true})
	up := t0.Add(612 * time.Second)
	v.LastOnline = up.Unix()
	at(613, hub.Live{Connected: true, UpdatedAt: up.UnixMilli()})
	if a, b := eventCount(t, s, "triggered"), eventCount(t, s, "recovered"); a != 0 || b != 0 {
		t.Fatalf("刚装好的不该有通知：离线 %d，恢复 %d", a, b)
	}
	at(800, hub.Live{UpdatedAt: up.UnixMilli()})
	if got := wait(1); !strings.Contains(got[0], "hk 离线") {
		t.Fatalf("上线过以后真掉线了要报：%q", got)
	}
}
