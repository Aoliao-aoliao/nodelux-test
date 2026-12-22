package server

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

// getNode 重新读一遍库里的节点。
func getNode(t *testing.T, s *Server, sid string) *store.Server {
	t.Helper()
	v, err := s.store.Server(sid)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

// editForm 按编辑页的提交走一遍校验和合并，通过就保存。
func editForm(t *testing.T, s *Server, sid, body string) (*store.Server, string) {
	t.Helper()
	v := getNode(t, s, sid)
	var f serverForm
	if err := json.Unmarshal([]byte(body), &f); err != nil {
		t.Fatal(err)
	}
	f.Data = mergeFormData(v, f.Data)
	s.applyForm(v, &f)
	if f.sshErr != nil {
		return v, f.sshErr.Error()
	}
	if f.confErr != "" {
		return v, f.confErr
	}
	if err := s.store.SaveServer(v); err != nil {
		t.Fatal(err)
	}
	if err := f.saveRest(s, v); err != nil {
		t.Fatal(err)
	}
	return getNode(t, s, sid), ""
}

// 编辑节点：只动提交的项，清空的值存得下，选了已删除的分组 / 商家要报错。
func TestEditNode(t *testing.T) {
	s := testServer(t)
	v := &store.Server{SID: "a", Host: "1.2.3.4", Status: 1, TrafficReset: 1, ExpireTime: 1893427199, GroupIDs: []string{"gone"}}
	v.SetData("api", map[string]any{"mode": false, "port": 18080, "host": "10.0.0.1", "autoUpdateHostOnReport": true})
	v.SetData("billing", map[string]any{"price": 10, "billingMode": "overage", "overage": map[string]any{"pricePerGiBCents": 5}, "status": "confirmed", "renewDay": 31})
	v.SetData("agentConfig", map[string]any{"reportInterval": 7})
	v.SetData("ssh", map[string]any{"host": "1.2.3.4", "port": 2222, "username": "root"})
	saveNode(t, s, v)
	must := func(body string) *store.Server {
		t.Helper()
		v, msg := editForm(t, s, "a", body)
		if msg != "" {
			t.Fatalf("%s：%s", body, msg)
		}
		return v
	}

	key := strings.Repeat("k", 32)
	v = must(`{"data":{"api":{"mode":false,"key":"` + key + `"}}}`) // 列表里重置通信密钥只带这两项
	if api, _ := v.Data2("api"); v.APIKey != key || api["port"] != 18080.0 || api["host"] != "10.0.0.1" || api["autoUpdateHostOnReport"] != true || api["key"] != nil {
		t.Errorf("重置密钥后连接设置变了：%s %v", v.APIKey, api)
	}
	v = must(`{"data":{"billing":{"price":20,"billingMode":"overage","status":"","renewDay":1}}}`)
	b := v.Billing()
	if _, has := b["overage"]; has || b["price"] != 20.0 || b["status"] != "confirmed" || b["renewDay"] != 31.0 {
		t.Errorf("账单：单价应清空、续期状态以库里为准：%v", b)
	}
	if nodeAgentConf(v)["reportInterval"] != 7.0 {
		t.Errorf("没提交的探针参数变了：%v", nodeAgentConf(v))
	}
	v = must(`{"data":{"agentConfig":{"reportInterval":2}}}`)
	if _, has := v.Data2("agentConfig"); has {
		t.Errorf("和全局一样应继续跟随全局：%v", nodeAgentConf(v))
	}
	v = must(`{"expire_time":0,"data":{"ssh":{"host":null,"port":22,"username":"root"},"api":{"host":""}}}`)
	api, _ := v.Data2("api")
	if v.ExpireTime != 0 || v.Host != "" || sshTarget(v).Host != "" || api["host"] != "" || api["port"] != 18080.0 {
		t.Errorf("清空没有存下来：到期 %d 主机 %q API %v", v.ExpireTime, v.Host, api)
	}

	if v = must(`{"group_ids":["gone"]}`); len(v.GroupIDs) != 1 || v.GroupIDs[0] != "default" { // 老节点挂在已删除的分组下，也要能保存
		t.Errorf("失效的分组应换成默认分组：%v", v.GroupIDs)
	}
	for _, body := range []string{`{"name":"改名","group_ids":["default","no-such"]}`, `{"name":"改名","merchant_id":999}`, `{"name":"改名","data":{"api":{"host":"http://x/"}}}`} {
		if _, msg := editForm(t, s, "a", body); msg == "" || getNode(t, s, "a").Name == "改名" {
			t.Errorf("%s 应该报错且什么都不改：%q", body, msg)
		}
	}
}

// SSH 认证：别的项没通过时保持原样；换了用户名要重新输密码；存密码时还没有地址、后来由探针补上的不算换。
func TestSSHCredSavedLast(t *testing.T) {
	s := testServer(t)
	s.cfg.DataDir = t.TempDir()
	saveNode(t, s, &store.Server{SID: "a", Host: "1.2.3.4", Status: 1, TrafficReset: 1})
	pw := func() string {
		au, _ := s.savedAuth(getNode(t, s, "a"))
		return au.Password
	}
	ssh := func(pass, user string) string {
		return `"ssh":{"host":"1.2.3.4","port":22,"username":"` + user + `","password":"` + pass + `"}`
	}
	if _, msg := editForm(t, s, "a", `{"data":{`+ssh("old", "root")+`}}`); msg != "" || pw() != "old" {
		t.Fatalf("密码没存上：%s %q", msg, pw())
	}
	if _, msg := editForm(t, s, "a", `{"data":{`+ssh("new", "root")+`,"api":{"host":"http://x/"}}}`); msg == "" || pw() != "old" {
		t.Errorf("保存失败时密码不该换：%q %q", msg, pw())
	}
	if _, msg := editForm(t, s, "a", `{"data":{`+ssh("", "ubuntu")+`}}`); msg != errSSHPasswordRequired.Error() || pw() != "old" {
		t.Errorf("改了用户名应要求重新输入密码：%q", msg)
	}
	if _, msg := editForm(t, s, "a", `{"data":{`+ssh("", "root")+`}}`); msg != "" || pw() != "old" {
		t.Errorf("没改地址时密码应保留：%q %q", msg, pw())
	}

	// 批量改端口：存了密码的不改，只改端口时要说明没改成
	r := do(s.apiBulkEdit, "POST", "/", `{"sids":["a"],"patch":{"sshPort":2222}}`)
	if d := mm(r["data"]); d["successCount"] != 0.0 || d["failedCount"] != 1.0 || sshTarget(getNode(t, s, "a")).Port != 22 {
		t.Errorf("存了密码的节点不该改端口：%v", r)
	}
	r = do(s.apiBulkEdit, "POST", "/", `{"sids":["a"],"patch":{"sshPort":2222,"price":3}}`)
	msg, _ := r["message"].(string)
	if v := getNode(t, s, "a"); !strings.Contains(msg, "端口没改") || sshTarget(v).Port != 22 || v.Billing()["price"] != 3.0 {
		t.Errorf("其他项照常改，并提示端口没改：%v", r)
	}

	saveNode(t, s, &store.Server{SID: "b", Status: 1, TrafficReset: 1})
	if _, msg := editForm(t, s, "b", `{"data":{"ssh":{"host":null,"port":22,"username":"root","password":"p"}}}`); msg != "" {
		t.Fatal(msg)
	}
	v := getNode(t, s, "b")
	v.Host = "5.6.7.8"
	if err := s.store.SaveServer(v); err != nil {
		t.Fatal(err)
	}
	if _, msg := editForm(t, s, "b", `{"data":{"ssh":{"host":"5.6.7.8","port":22,"username":"root"}}}`); msg != "" {
		t.Errorf("地址是后来补上的，不该要求重输密码：%s", msg)
	}
	if au, _ := s.savedAuth(getNode(t, s, "b")); au.Password != "p" {
		t.Errorf("密码丢了：%q", au.Password)
	}
}

// 安装授权：重装沿用节点的模式和端口，新节点按这次选的、没选按接入设置。
func TestEnrollMode(t *testing.T) {
	s := testServer(t)
	p := &store.Server{SID: "p", Status: 1, TrafficReset: 1}
	setAPIMode(p, false, 18080)
	saveNode(t, s, p)
	a := &store.Server{SID: "a", Status: 1, TrafficReset: 1}
	setAPIMode(a, true, 0)
	saveNode(t, s, a)
	if err := s.store.SetSetting("autodiscovery.config", map[string]any{"defaultCommunicationMode": "passive", "defaultAgentPort": 7000}); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		name, body, mode string
		port             float64
	}{
		{"重装被动节点", `{"targetSid":"p"}`, "passive", 18080},
		{"重装主动节点", `{"targetSid":"a"}`, "active", 9999},
		{"新节点跟随接入设置", `{}`, "passive", 7000},
		{"新节点按这次选的端口", `{"communicationMode":"passive","agentPort":7100}`, "passive", 7100},
		{"新节点选主动", `{"communicationMode":"active","groupId":"gone"}`, "active", 9999},
	} {
		d := mm(do(s.apiEnrollCreate, "POST", "/", c.body)["data"])
		if d["communicationMode"] != c.mode || d["agentPort"] != c.port {
			t.Errorf("%s：%v %v", c.name, d["communicationMode"], d["agentPort"])
		}
		id, _ := d["id"].(string)
		if e, err := s.store.EnrollmentByID(id); err != nil || e.GroupID != "default" {
			t.Errorf("%s：分组应是默认分组：%v %v", c.name, e, err)
		}
	}
}

// 注册：授权里的分组被删了回到默认分组；关了公网 IP 上报的不记来源地址。
func TestRegisterNode(t *testing.T) {
	s := testServer(t)
	s.agents = map[string]*agentConn{}
	if err := s.store.CreateEnrollment(store.Enrollment{ID: "e", Token: "tok", GroupID: "gone", CreatedAt: 1}); err != nil {
		t.Fatal(err)
	}
	reg := func(hello string) *store.Server {
		t.Helper()
		sid, _ := mm(do(s.agentRegister, "POST", "/", `{"registrationKey":"tok","hello":`+hello+`}`)["data"])["sid"].(string)
		return getNode(t, s, sid)
	}
	if v := reg(`{"hostname":"h1","machineId":"m1"}`); v.Host != "192.0.2.1" || v.GroupIDs[0] != "default" { // httptest 的来源地址
		t.Errorf("没带地址时用来源地址：%q %v", v.Host, v.GroupIDs)
	}
	v := reg(`{"hostname":"h2","machineId":"m2","ipv4":"8.8.8.8","publicIpOff":true}`)
	if d, _ := v.Data2("discovery"); v.Host != "" || d["ip"] != "" {
		t.Errorf("关了公网 IP 上报，不该记地址：%q %v", v.Host, d)
	}
}

// 自动发现：离线满一天、没停用的才能批量删，且只删确认框里列出的；停用、刚离线、面板刚启动都不删。
func TestClearOffline(t *testing.T) {
	s := fullServer(t)
	old := bootAt
	bootAt = time.Now().Add(-time.Hour)
	defer func() { bootAt = old }()
	now := time.Now()
	add := func(sid, state string, status int, last time.Duration) {
		v := &store.Server{SID: sid, Status: status, TrafficReset: 1}
		v.SetData("discovery", map[string]any{"state": state, "discoveryTime": now.Add(-100 * time.Hour).UTC().Format(time.RFC3339)})
		v.SetData("billing", map[string]any{"price": 5, "currency": "USD", "cycle": "monthly"})
		saveNode(t, s, v)
		if err := s.store.TouchServer(sid, now.Add(-last).Unix()); err != nil {
			t.Fatal(err)
		}
	}
	add("old", "approved", 1, 30*time.Hour)
	add("other", "approved", 1, 30*time.Hour)
	add("fresh", "approved", 1, time.Hour)
	add("off", "approved", 0, 90*time.Hour)
	add("wait", "pending", 0, 90*time.Hour)
	add("used", "pending", 1, 90*time.Hour) // 待审核时直接在列表里启用了
	mux := http.NewServeMux()
	s.autodiscoveryRoutes(func(p string, h http.HandlerFunc) { mux.HandleFunc(p, h) })
	post := func(p, body string) map[string]any { return do(mux.ServeHTTP, "POST", p, body) }
	left := func() (out string) {
		list, _ := s.store.Servers()
		for _, sid := range []string{"old", "other", "fresh", "off", "wait", "used"} {
			for _, v := range list {
				if v.SID == sid {
					out += sid + " "
				}
			}
		}
		return
	}
	if r := post("/admin/autodiscovery/clear-offline-discovered", `{"sids":["old","fresh","off"]}`); r["count"] != 1.0 || r["notDeletedCount"] != 2.0 || left() != "other fresh off wait used " {
		t.Errorf("只该删 old：%v，剩下 %s", r, left())
	}
	if h := s.billingHistory(); len(h) != 1 || h[0].SID != "old" {
		t.Errorf("批量删除应保留历史账单：%v", h)
	}
	for _, p := range []string{"clear-all-pending", "clear-offline-discovered"} {
		if r := post("/admin/autodiscovery/"+p, `{"sids":"x"}`); r["success"] == true || left() != "other fresh off wait used " {
			t.Errorf("%s 名单读不出来应什么都不删：%v，剩下 %s", p, r, left())
		}
	}
	if r := post("/admin/autodiscovery/clear-all-pending", ``); r["count"] != 1.0 || left() != "other fresh off used " {
		t.Errorf("已启用的不算待审核：%v，剩下 %s", r, left())
	}
	bootAt = time.Now()
	if r := post("/admin/autodiscovery/clear-offline-discovered", ``); r["count"] != 0.0 || left() != "other fresh off used " {
		t.Errorf("面板刚启动时一台都不该删：%v，剩下 %s", r, left())
	}

	v := getNode(t, s, "used")
	if !approveDiscovered(v) || approveDiscovered(v) {
		t.Error("启用后应记成已批准，且只记一次")
	}
	v.Status = 0
	if st := discoveryState(v); st != "approved" {
		t.Errorf("批准过再停用不该回到待审核：%s", st)
	}
}

// 删除节点：名下的静默、自动升级、上报切换、被动端口都清掉，别的节点不受影响。
func TestDropServerLeftovers(t *testing.T) {
	s := fullServer(t)
	for _, sid := range []string{"a", "b"} {
		saveNode(t, s, &store.Server{SID: sid, Status: 1, TrafficReset: 1})
		if err := s.saveAutoUpgrade(sid, map[string]any{"autoUpgradeEnabled": true}); err != nil {
			t.Fatal(err)
		}
		s.setRollout(sid, &rollout{Target: "https://x", Status: "pending"})
		s.setPassiveListen(sid, 18080)
	}
	if err := s.store.SetSetting(keyNodeMute, map[string]map[string]any{"a": {"muteForever": true}, "b": {"muteForever": true}}); err != nil {
		t.Fatal(err)
	}
	if err := s.dropServer("a"); err != nil {
		t.Fatal(err)
	}
	mute := map[string]map[string]any{}
	_, _ = s.store.GetSetting(keyNodeMute, &mute)
	up := map[string]bool{}
	_, _ = s.store.GetSetting(settingAgentAutoUp, &up)
	if len(mute) != 1 || mute["b"] == nil || len(up) != 1 || !up["b"] || s.rolloutOf("a") != nil || s.rolloutOf("b") == nil {
		t.Errorf("残留没清干净或误删：%v %v %v", mute, up, s.rolloutOf("a"))
	}
}

// 上报地址：切换失败恢复成原来的设置（没设过就还是跟随全局），填的和全局一样也算跟随全局。
func TestReportRollout(t *testing.T) {
	s := testServer(t)
	s.agents = map[string]*agentConn{}
	saveNode(t, s, &store.Server{SID: "a", Status: 1, TrafficReset: 1})
	const def, bad = "https://panel.example.com", "https://bad.example.com"
	v := getNode(t, s, "a")
	if changed, msg := s.applyAgentConf(v, map[string]any{"reportServer": bad + "/"}); !changed || msg != "" || ownReport(v) != bad {
		t.Fatalf("没改成：%v %s %s", changed, msg, ownReport(v))
	}
	if err := s.store.SaveServer(v); err != nil {
		t.Fatal(err)
	}
	if need, sent := s.startRollout(v, bad, def, ""); !need || sent {
		t.Errorf("离线节点应记下切换、等上线再发：%v %v", need, sent)
	}
	s.rolloutResult("a", mustJSON(protocol.PanelSwitchResult{URL: bad, Error: "连不上"}))
	if x := s.rolloutOf("a"); x == nil || x.Status != "failed" || ownReport(getNode(t, s, "a")) != "" {
		t.Errorf("失败后应恢复成跟随全局：%+v %q", x, ownReport(getNode(t, s, "a")))
	}
	v = getNode(t, s, "a")
	if need, _ := s.startRollout(v, def, def, bad); need {
		t.Error("实际地址没变，不用切换")
	}
	if err := s.store.SetSetting("agents.strategy", agentStrategy{ReportServer: def, ReportInterval: 5}); err != nil {
		t.Fatal(err)
	}
	if changed, _ := s.applyAgentConf(v, map[string]any{"reportServer": def, "reportInterval": 5.0}); changed || len(nodeAgentConf(v)) != 0 {
		t.Errorf("和全局一样应继续跟随全局：%v", nodeAgentConf(v))
	}
	if _, msg := s.applyAgentConf(v, map[string]any{"reportServer": "ftp://x"}); msg == "" {
		t.Error("地址格式不对应报错")
	}
	// 节点上用 nlxa 设过自动升级：以节点为准
	v.HostInfo = json.RawMessage(`{"autoUpgrade":false}`)
	if _, msg := s.applyAgentConf(v, map[string]any{"autoUpgradeEnabled": true}); msg != autoUpLockedMsg {
		t.Errorf("应提示到节点上改：%q", msg)
	}
	v.HostInfo = json.RawMessage(`{"autoUpgrade":null}`)
	if _, msg := s.applyAgentConf(v, map[string]any{"autoUpgradeEnabled": true}); msg != "" {
		t.Errorf("没在节点上设过应能改：%q", msg)
	}
}

// 商家标签：没有推广地址不加「购买同款」；名称超长截短、重名不加；换商家、解绑跟着变。
func TestMerchantTags(t *testing.T) {
	s := testServer(t)
	add := func(name, aff string) string {
		id, err := s.store.AddMerchant(store.Merchant{Name: name, AffURL: aff})
		if err != nil {
			t.Fatal(err)
		}
		return string(mustJSON(id))
	}
	long := strings.Repeat("长", 30)
	m1, m2 := add(long, ""), add("乙", "https://m.example/aff")
	saveNode(t, s, &store.Server{SID: "a", Status: 1, TrafficReset: 1, Tags: []store.Tag{{ID: "t-1", Name: "自己加的", Color: "#3b82f6"}}})
	bind := func(id string) string {
		t.Helper()
		v, msg := editForm(t, s, "a", `{"merchant_id":`+id+`}`)
		if msg != "" {
			t.Fatal(msg)
		}
		var names []string
		for _, x := range v.Tags {
			names = append(names, x.Name)
		}
		return strings.Join(names, ",")
	}
	if got := bind(m1); got != "自己加的,"+long[:len("长")*maxTagName] {
		t.Errorf("没有推广地址、名称超长：%s", got)
	}
	if got := bind(m2); got != "自己加的,乙,购买同款" {
		t.Errorf("换商家后：%s", got)
	}

	v := getNode(t, s, "a")
	tags := func() int {
		n := decorate(map[string]any{"data": map[string]any{"tags": safeTags(v.Tags)}}, v, s.merchantMap(), false)
		return len(mm(n["data"])["tags"].([]store.Tag))
	}
	if n := tags(); n != 3 {
		t.Errorf("购买链接能用时应显示：%d 个", n)
	}
	v.SetData("aff", map[string]any{"public": false})
	if n := tags(); n != 2 || len(v.Tags) != 3 {
		t.Errorf("关掉公开购买链接后不该显示，但设置要留着：%d %d", n, len(v.Tags))
	}
	if got := bind("null"); got != "自己加的" {
		t.Errorf("解绑后：%s", got)
	}

	v.Tags = []store.Tag{{ID: "t-1", Name: "乙"}, {ID: tagMerchantName, Name: "甲"}}
	if !setMerchantNameTag(v, "乙", true) || len(v.Tags) != 1 || v.Tags[0].ID != "t-1" {
		t.Errorf("和自己加的重名时不留：%v", v.Tags)
	}
	if x, e := cleanTag(store.Tag{ID: tagMerchantName, Name: long}, "a"); e != "" || len([]rune(x.Name)) != maxTagName {
		t.Errorf("旧版存下的超长商家标签应能保存：%s %s", x.Name, e)
	}
	if _, e := cleanTag(store.Tag{ID: "t-1", Name: long}, "a"); e == "" {
		t.Error("自己加的标签超长仍要报错")
	}
}

func TestNodeBadge(t *testing.T) {
	for _, c := range []struct {
		host, v6, data, want string
	}{
		{"1.2.3.4", "", `{}`, "ipv4"},
		{"1.2.3.4", "", `{"protocolBadge":{"mode":"manual","manualValue":"dual"}}`, "dual"},
		{"1.2.3.4", "", `{"protocolBadge":{"mode":"manual","manualValue":"none"}}`, "none"},
		{"1.2.3.4", "", `{"protocolBadge":{"mode":"auto","manualValue":"dual"}}`, "ipv4"},
		{"a.example.com", "", `{"ssh":{"domainIpv6":true}}`, "ipv6"},
		{"1.2.3.4", "", `{"ssh":{"domainIpv6":true}}`, "ipv4"},
	} {
		if got := nodeBadge(&store.Server{Host: c.host, IPv6: c.v6, Data: json.RawMessage(c.data)}); got != c.want {
			t.Errorf("%s %s：%s，应为 %s", c.host, c.data, got, c.want)
		}
	}
}

// 列表的批量操作：静默只动选中的节点；拖动排序跳过已删除的，其余照常。
func TestListActions(t *testing.T) {
	s := testServer(t)
	for _, sid := range []string{"a", "b", "c"} {
		saveNode(t, s, &store.Server{SID: sid, Status: 1, TrafficReset: 1})
	}
	now := time.Now().Unix()
	if err := s.store.CreateSession(store.Session{ID: "sess", CSRF: "csrf", CreatedAt: now, ExpiresAt: now + 3600}, "", ""); err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	s.notifyRoutes(mux)
	s.serverActionRoutes(mux)
	post := func(path, body string) map[string]any {
		return do(func(w http.ResponseWriter, r *http.Request) {
			r.AddCookie(&http.Cookie{Name: sessionCookie, Value: "sess"})
			r.Header.Set("X-CSRF-Token", "csrf")
			mux.ServeHTTP(w, r)
		}, "POST", path, body)
	}
	const batch = "/api/admin/v1/notification/nodes/settings/batch"
	muted := func() map[string]map[string]any {
		m := map[string]map[string]any{}
		_, _ = s.store.GetSetting(keyNodeMute, &m)
		return m
	}
	r := post(batch, `{"targets":{"sids":["a","b","gone"]},"patch":{"muteForever":true}}`)
	if m := muted(); mm(r["data"])["total"] != 2.0 || len(m) != 2 || m["a"]["muteForever"] != true || m["c"] != nil {
		t.Errorf("批量静默：%v %v", r, m)
	}
	for _, body := range []string{`{"targets":{"sids":["a"]},"patch":{"mute_minutes":0}}`, `{"targets":{"sids":[]},"patch":{"muteForever":true}}`, `{"targets":{"sids":["gone"]},"patch":{"muteForever":true}}`} {
		if r := post(batch, body); r["success"] == true || len(muted()) != 2 {
			t.Errorf("%s 应该报错：%v", body, r)
		}
	}
	if post(batch, `{"targets":{"sids":["a"]},"patch":{"clear_mute":true}}`); muted()["a"]["muteForever"] == true || muted()["b"]["muteForever"] != true {
		t.Errorf("取消静默只该动 a：%v", muted())
	}

	if r := post("/admin/servers/ord", `{"servers":["c","gone","a"]}`); getNode(t, s, "c").Top != 3 || getNode(t, s, "a").Top != 1 || getNode(t, s, "b").Top != 0 {
		t.Errorf("排序：%v", r)
	}
}
