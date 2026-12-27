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

	"github.com/coder/websocket"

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

// 一键安装授权：刷新页面后还能找到最近一条；重新生成、撤销时，以前复制过的命令一起作废；给单台节点生成的不受影响。
func TestEnrollRevoke(t *testing.T) {
	s := testServer(t)
	revoke := func(d map[string]any) map[string]any {
		return do(func(w http.ResponseWriter, r *http.Request) {
			r.SetPathValue("id", fmtStr(d["id"]))
			s.apiEnrollRevoke(w, r)
		}, "DELETE", "/", "")
	}
	make1 := func(body string) map[string]any {
		t.Helper()
		return mm(do(s.apiEnrollCreate, "POST", "/", body)["data"])
	}
	id := func(d map[string]any) string { return fmtStr(d["id"]) }
	usable := func(d map[string]any) bool {
		e, err := s.store.EnrollmentByID(id(d))
		return err == nil && s.enrollUsable(e)
	}
	current := func() string {
		return fmtStr(s.discoveryConfigView(httptest.NewRequest("GET", "/", nil))["currentEnrollmentGrantId"])
	}
	if current() != "" {
		t.Error("还没生成过时应为空")
	}
	forever := make1(`{"validityMinutes":0}`)
	if forever["permanent"] != true || forever["expiresAt"] != nil {
		t.Errorf("0 分钟应是永久：%v", forever)
	}
	saveNode(t, s, &store.Server{SID: "a", Status: 1, TrafficReset: 1})
	one := make1(`{"targetSid":"a"}`)
	if current() != id(forever) {
		t.Errorf("给单台节点生成的不算一键接入：%q", current())
	}
	if _, err := s.store.DB.Exec(`UPDATE enrollments SET created_at=created_at-5`); err != nil {
		t.Fatal(err)
	}
	other := make1(`{"validityMinutes":30}`) // 换了设置再复制：两条命令都要能用
	if !usable(forever) || !usable(other) || current() != id(other) {
		t.Error("没点重新生成时，以前的命令应还能用")
	}
	again := make1(`{"validityMinutes":30,"replace":true}`)
	if usable(forever) || usable(other) || !usable(again) || !usable(one) || current() != id(again) {
		t.Error("重新生成后，以前的一键命令应作废，单台节点的不变")
	}
	extra := make1(`{"validityMinutes":0}`)
	if d := revoke(again); d["success"] != true {
		t.Errorf("撤销：%v", d)
	}
	if usable(again) || usable(extra) || !usable(one) || current() != "" {
		t.Error("撤销后，所有一键命令都应作废，单台节点的不变")
	}
	if revoke(one); usable(one) {
		t.Error("单台节点的也要能撤销")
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
	for sid, auto := range map[string]string{"re-on": "true", "re-off": "false"} { // 关了「自动更新 IPv6」、清空了地址的，重装也不补回来
		saveNode(t, s, &store.Server{SID: sid, Status: 1, TrafficReset: 1, Data: json.RawMessage(`{"api":{"autoUpdateIpv6OnReport":` + auto + `}}`)})
		mustDo(t, s.store.CreateEnrollment(store.Enrollment{ID: sid, Token: "tok-" + sid, TargetSID: sid, CreatedAt: 1}))
		do(s.agentRegister, "POST", "/", `{"registrationKey":"tok-`+sid+`","hello":{"hostname":"`+sid+`","ipv4":"8.8.8.8","ipv6":"2606:4700:4700::1111"}}`)
		if v := getNode(t, s, sid); v.Host != "8.8.8.8" || (v.IPv6 != "") != (auto == "true") {
			t.Errorf("%s 重装以后：%q %q", sid, v.Host, v.IPv6)
		}
	}
}

// 自动发现：离线满一天、没停用的才能批量删，且只删确认框里列出的；停用、刚离线、面板刚启动都不删。
func TestClearOffline(t *testing.T) {
	s := fullServer(t)
	s.nt().started = time.Now().Add(-time.Hour)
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
	s.nt().resume(time.Now())
	if r := post("/admin/autodiscovery/clear-offline-discovered", ``); r["count"] != 0.0 || left() != "other fresh off used " {
		t.Errorf("面板刚启动、刚从休眠里醒来时一台都不该删：%v，剩下 %s", r, left())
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

// 读出来以后、存回去之前节点刚好被删掉：要说服务器不存在，不能说成保存失败。
func TestSaveDeletedServer(t *testing.T) {
	e := newSecEnv(t, "public")
	v := &store.Server{SID: "gone", Name: "旧名字", APIKey: "key-gone", LocationCode: "HK", ExpireTime: time.Now().Unix() + 86400,
		Tags: []store.Tag{{ID: "t1", Name: "一"}, {ID: "t2", Name: "二"}}}
	v.SetData("traffic_calibration_value", 1)
	v.SetData("discovery", map[string]any{"state": "pending"})
	v.SetData("merchant_id", json.Number(e.ids["merchant"])) // 绑了商家又还没有标签，补标签时才会去存它
	mustDo(t, e.s.store.SaveServer(v))
	mustDo(t, e.s.store.CreateEnrollment(store.Enrollment{ID: "eg", Token: "tok-gone", GroupID: "default", TargetSID: "gone", CreatedAt: 1}))
	if e.s.store.IsPG() { // 让改节点的语句都落空，和节点刚被删掉一样
		e.exec(`CREATE FUNCTION sec_gone() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NULL; END'`)
		e.exec(`CREATE TRIGGER sec_gone BEFORE UPDATE ON servers FOR EACH ROW EXECUTE FUNCTION sec_gone()`)
	} else {
		e.exec(`CREATE TRIGGER sec_gone BEFORE UPDATE ON servers BEGIN SELECT RAISE(IGNORE); END`)
	}
	const gone = "服务器不存在"
	for _, c := range []struct{ method, path, body, want string }{
		{"POST", "/api/servers/gone/tags", `{"name":"新标签"}`, gone},
		{"PUT", "/api/servers/gone/tags", `{"tags":[{"name":"新标签"}]}`, gone},
		{"PATCH", "/api/servers/gone/tags/reorder", `{"keys":["t2","t1"]}`, gone},
		{"DELETE", "/api/servers/gone/tags/t1", "", gone},
		{"POST", "/admin/servers/gone/edit", `{"name":"新名字"}`, gone},
		{"POST", "/api/admin/servers/gone/agent-config", `{"reportInterval":7}`, gone},
		{"POST", "/api/admin/servers/gone/report-server-rollout/commit", `{"reportServer":"https://new.example"}`, gone},
		{"POST", "/admin/servers/gone/update-group", `{"group_ids":["` + e.ids["group"] + `"]}`, gone},
		{"POST", "/api/admin/servers/gone/renew", `{"period":"1m"}`, gone},
		{"POST", "/api/admin/servers/gone/billing-adjustments", `{"type":"credit","amount":1}`, gone},
		{"POST", "/admin/servers/gone/clear-calibration", "", gone},
		{"POST", "/admin/servers/gone/reset-traffic-period", "", gone},
		{"POST", "/admin/autodiscovery/approve/gone", "", "待审核节点不存在"},
		{"POST", "/api/agent/register", `{"registrationKey":"tok-gone","hello":{"hostname":"h"}}`, "目标服务器已被删除"},
	} {
		if w := e.do(c.method, c.path, c.body, e.asAdmin); w.Code != 404 || !strings.Contains(w.Body.String(), c.want) {
			t.Errorf("%s %s：%d %s", c.method, c.path, w.Code, w.Body)
		}
	}
	if x := getNode(t, e.s, "gone"); x.Name != "旧名字" || discoveryState(x) != "pending" { // 一直读得到，上面的 404 才是保存那一步回的
		t.Fatalf("测试用的节点被改了：%+v", x)
	}
	// 一次改多台的：没了的那台写明原因，补标签时直接跳过
	if w := e.do("POST", "/api/admin/v1/servers/actions/bulk-edit", `{"sids":["gone"],"patch":{"sshPort":2222}}`, e.asAdmin); w.Code != 200 || !strings.Contains(w.Body.String(), gone) {
		t.Errorf("批量编辑：%d %s", w.Code, w.Body)
	}
	if w := e.do("POST", "/api/admin/v1/merchants/actions/backfill-purchase-tags", `{}`, e.asAdmin); w.Code != 200 || !strings.Contains(w.Body.String(), `"failed":0,"skipped":4,"updated":0`) {
		t.Errorf("补标签：%d %s", w.Code, w.Body)
	}
}

// 上报地址：切换失败恢复成原来的设置（没设过就还是跟随全局），填的和全局一样也算跟随全局。
func TestReportRollout(t *testing.T) {
	s := testServer(t)
	s.agents = map[string]*agentConn{}
	const def, bad = "https://panel.example.com", "https://bad.example.com"
	saveNode(t, s, &store.Server{SID: "a", Status: 1, TrafficReset: 1, AgentVersion: "0.5.0", HostInfo: json.RawMessage(`{"panel":"` + def + `"}`)})
	v := getNode(t, s, "a")
	if changed, msg := s.applyAgentConf(v, map[string]any{"reportServer": bad + "/"}); !changed || msg != "" || ownReport(v) != bad {
		t.Fatalf("没改成：%v %s %s", changed, msg, ownReport(v))
	}
	if err := s.store.SaveServer(v); err != nil {
		t.Fatal(err)
	}
	if need, sent := s.startRollout(v, ""); !need || sent {
		t.Errorf("离线节点应记下切换、等上线再发：%v %v", need, sent)
	}
	s.rolloutResult("a", mustJSON(protocol.PanelSwitchResult{URL: bad, Error: "连不上"}))
	if x := s.rolloutOf("a"); x == nil || x.Status != "failed" || ownReport(getNode(t, s, "a")) != "" {
		t.Errorf("失败后应恢复成跟随全局：%+v %q", x, ownReport(getNode(t, s, "a")))
	}
	v = getNode(t, s, "a")
	if need, _ := s.startRollout(v, bad); need || s.rolloutOf("a") != nil {
		t.Error("清空了又没有全局地址，没什么可切的，没切成的提示也该去掉")
	}
	if err := s.store.SetSetting("agents.strategy", agentStrategy{ReportServer: def, ReportInterval: 5}); err != nil {
		t.Fatal(err)
	}
	if need, _ := s.startRollout(v, ""); need {
		t.Error("节点已经连着这个地址，不用切换")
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

// fakeAgent 给节点接一条真的探针连接，panel 是探针报的面板地址；面板发给探针的消息从返回的通道里读。
func fakeAgent(t *testing.T, s *Server, sid, panel string) <-chan protocol.Envelope {
	t.Helper()
	conns := make(chan *websocket.Conn, 1)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if c, err := websocket.Accept(w, r, nil); err == nil {
			conns <- c
		}
	}))
	t.Cleanup(srv.Close)
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	c, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(srv.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	got := make(chan protocol.Envelope, 32)
	go func() {
		for {
			_, b, err := c.Read(ctx)
			if err != nil {
				return
			}
			var e protocol.Envelope
			if json.Unmarshal(b, &e) == nil {
				got <- e
			}
		}
	}()
	ac := &agentConn{c: <-conns}
	ac.panel.Store(panel)
	s.setAgent(sid, ac)
	return got
}

// nextSwitch 探针收到的下一条「换上报地址」；等不到返回空。
func nextSwitch(got <-chan protocol.Envelope, wait time.Duration) string {
	end := time.After(wait)
	for {
		select {
		case e := <-got:
			if e.T == "panel" {
				var q protocol.PanelSwitch
				_ = json.Unmarshal(e.D, &q)
				return q.URL
			}
		case <-end:
			return ""
		}
	}
}

const switchable = `"features":["panel_switch"]`

// 批量改上报地址：看节点真正连着哪个地址，不看全局填的是什么；离线的等它连上，版本太旧的说明没改。
func TestBulkReportServer(t *testing.T) {
	s := testServer(t)
	s.agents = map[string]*agentConn{}
	const old, now = "http://203.0.113.9:5555", "https://panel.example.com"
	if err := s.store.SetSetting("autodiscovery.config", map[string]any{"reportServerUrl": now}); err != nil { // 先填好全局地址，再批量改成同一个
		t.Fatal(err)
	}
	add := func(sid, ver, info string) {
		saveNode(t, s, &store.Server{SID: sid, Status: 1, TrafficReset: 1, AgentVersion: ver, HostInfo: json.RawMessage(info)})
	}
	add("on", "0.5.0", `{`+switchable+`}`)
	add("same", "0.5.0", `{`+switchable+`}`)
	add("off", "0.5.0", `{`+switchable+`,"panel":"`+old+`"}`)
	add("unknown", "0.5.0", `{`+switchable+`}`) // 离线，也没记过它连着哪个地址
	add("aged", "0.3.0", `{}`)
	add("new", "", `{}`) // 还没装探针
	on, same, aged := fakeAgent(t, s, "on", old), fakeAgent(t, s, "same", now), fakeAgent(t, s, "aged", "")
	s.agent("aged").origin = old // 旧探针不报地址，按连接时的网址算

	r := do(s.apiBulkEdit, "POST", "/", `{"sids":["on","same","off","unknown","aged","new"],"patch":{"agentReportServer":"`+now+`/"}}`)
	d := mm(r["data"])
	n := mm(d["reportSwitch"])
	if d["successCount"] != 5.0 || d["failedCount"] != 1.0 || n["switching"] != 1.0 || n["offline"] != 2.0 || n["already"] != 1.0 || n["old"] != 1.0 || n["new"] != 1.0 {
		t.Errorf("各种情况的台数不对：%v", d)
	}
	msg, _ := r["message"].(string)
	for _, w := range []string{"1 台切换中", "2 台离线", "重新运行安装命令", "1 台 Agent 版本太旧", "1 台已经在用", "1 台还没装 Agent", "1 个失败"} {
		if !strings.Contains(msg, w) {
			t.Errorf("提示里没写「%s」：%s", w, msg)
		}
	}
	if u := nextSwitch(on, 5*time.Second); u != now {
		t.Errorf("连着旧地址的节点应该收到切换：%q", u)
	}
	if u := nextSwitch(same, 200*time.Millisecond); u != "" || s.rolloutOf("same") != nil {
		t.Errorf("已经在用这个地址的不该动：%q", u)
	}
	if u := nextSwitch(aged, 200*time.Millisecond); u != "" || s.rolloutOf("aged") != nil {
		t.Errorf("版本太旧的不该下发：%q", u)
	}
	row := func(sid string) map[string]any { return s.rolloutRow(getNode(t, s, sid), s.rolloutOf(sid)) }
	if x := row("on"); x["status"] != "switching" || x["target"] != now || x["current"] != old {
		t.Errorf("列表里应显示切换中：%v", x)
	}
	if x := row("off"); x["status"] != "offline" || x["current"] != old || row("unknown")["status"] != "offline" || row("new") != nil {
		t.Errorf("列表里应显示离线待切：%v", x)
	}

	s.rolloutResult("on", mustJSON(protocol.PanelSwitchResult{URL: now, Error: "连不上新地址"}))
	if x := row("on"); x["status"] != "failed" || x["reason"] != "连不上新地址" {
		t.Errorf("没切成的要留着原因：%v", x)
	}
	s.rolloutHello("on", protocol.Hello{Panel: now + "/"})
	if row("on") != nil {
		t.Errorf("已经连到新地址，不该再提示：%v", row("on"))
	}
	off := fakeAgent(t, s, "off", old)
	s.rolloutHello("off", protocol.Hello{Panel: old})
	if u := nextSwitch(off, 5*time.Second); u != now || row("off")["status"] != "switching" {
		t.Errorf("离线的节点连上后应自动切换：%q %v", u, row("off"))
	}
	s.rolloutResult("off", mustJSON(protocol.PanelSwitchResult{URL: now, OK: true})) // 换到另一个面板的，说完这句就不会再回来
	s.setAgent("off", nil)
	if v := getNode(t, s, "off"); row("off") != nil || s.panelOf(v) != now || !hasFeature(v, protocol.FeaturePanelSwitch) {
		t.Errorf("探针说切好了就算完成，断开后也知道它用新地址：%v %q", row("off"), s.panelOf(v))
	}
}

// 单台编辑：没动上报地址框时只存别的设置；动过就核对节点真正连着的地址，填的和全局一样也算。
func TestEditReportServer(t *testing.T) {
	s := fullServer(t)
	s.agents = map[string]*agentConn{}
	const old, now, typo = "http://203.0.113.9:5555", "https://panel.example.com", "https://pane1.example.com"
	if err := s.store.SetSetting("agents.strategy", agentStrategy{ReportServer: now, ReportInterval: 2}); err != nil {
		t.Fatal(err)
	}
	saveNode(t, s, &store.Server{SID: "a", Status: 1, TrafficReset: 1, AgentVersion: "0.5.0", HostInfo: json.RawMessage(`{` + switchable + `,"panel":"` + old + `"}`)})
	got := fakeAgent(t, s, "a", old)
	mux := http.NewServeMux()
	mux.HandleFunc("POST /admin/servers/{sid}/edit", s.apiServerEdit)
	s.agentConfRoutes(func(p string, h http.HandlerFunc) { mux.HandleFunc(p, h) })
	edit := func(data string) map[string]any {
		return do(mux.ServeHTTP, "POST", "/admin/servers/a/edit", `{"data":{`+data+`}}`)
	}
	addr := func(u string) string { return `"agentConfig":{"reportServer":"` + u + `"}` }

	if r := edit(`"billing":{"price":3},"agentConfig":{"reportInterval":5}`); r["success"] != true || r["pendingNotice"] != nil || nextSwitch(got, 200*time.Millisecond) != "" || s.rolloutOf("a") != nil {
		t.Errorf("没动上报地址不该触发切换：%v", r)
	}
	if r := edit(addr(now)); r["pendingNotice"] == nil || nextSwitch(got, 5*time.Second) != now || ownReport(getNode(t, s, "a")) != "" {
		t.Errorf("填的和全局一样、节点还连着旧地址，应该下发切换：%v", r)
	}
	s.agent("a").panel.Store(now)
	s.rolloutHello("a", protocol.Hello{Panel: now})
	if r := edit(addr(now)); r["success"] != true || r["pendingNotice"] != nil || nextSwitch(got, 200*time.Millisecond) != "" || s.rolloutOf("a") != nil {
		t.Errorf("已经在用的不该再下发：%v", r)
	}

	// 填错后马上改回来：探针可能正忙着试错的那个，要让它再确认一次
	edit(addr(typo))
	if u := nextSwitch(got, 5*time.Second); u != typo {
		t.Fatalf("应下发刚填的地址：%q", u)
	}
	if r := edit(addr(now)); r["pendingNotice"] == nil || nextSwitch(got, 5*time.Second) != now {
		t.Errorf("改回来也要下发：%v", r)
	}
	s.rolloutResult("a", mustJSON(protocol.PanelSwitchResult{URL: typo, Error: "连不上新地址"}))
	if x := s.rolloutOf("a"); x == nil || x.Status != "pending" || nextSwitch(got, 5*time.Second) != now {
		t.Errorf("上一个地址没连上，不能算到现在这个头上，还要再下发一次：%+v", x)
	}

	// 离线：记下来等它连上；取消后恢复原来的设置
	s.setAgent("a", nil)
	s.setRollout("a", nil)
	r := edit(addr("https://b.example.com"))
	if mm(r["reportServerWaitingForNode"])["nextReportServer"] != "https://b.example.com" || s.rolloutOf("a") == nil {
		t.Errorf("离线的节点应提示等它连上：%v", r)
	}
	v := mm(do(mux.ServeHTTP, "POST", "/api/admin/servers/a/report-server-rollout/cancel", `{}`)["data"])
	rs := mm(mm(v["runtimeStatus"])["reportServer"])
	if s.rolloutOf("a") != nil || ownReport(getNode(t, s, "a")) != "" || rs["connected"] != old || rs["wanted"] != now {
		t.Errorf("取消后应恢复成原来的设置，并显示节点真正连着的地址：%v", rs)
	}
}

// 编辑页的「节点实际运行」按连接本身判断；被动节点连不上时说明原因，连上了、没在用被动、停用了就不说。
func TestRunningMode(t *testing.T) {
	s := testServer(t)
	s.agents = map[string]*agentConn{}
	const sid = "run-mode"
	v := &store.Server{SID: sid, Status: 1, TrafficReset: 1, Host: "203.0.113.5"}
	setAPIMode(v, false, 9999)
	saveNode(t, s, v)
	see := func(name, status string, mode any, port int, why string) {
		t.Helper()
		x := s.appView(v)
		if x["status"] != status || x["effectiveMode"] != mode || mm(x["observed"])["apiPort"] != port || s.passiveWhy(v) != why {
			t.Errorf("%s：%v，原因 %q", name, x, s.passiveWhy(v))
		}
	}
	s.passiveErr(sid, "连接失败")
	defer s.passiveErr(sid, "")
	see("被动，没连上", "pending", nil, 0, "连接失败")
	if c := s.detectCaps(t.Context(), v); mm(c["stat"])["reason"] != "探针不在线：连接失败" {
		t.Errorf("能力检测也要写原因：%v", c["stat"])
	}
	ac := &agentConn{}
	s.setAgent(sid, ac)
	s.setEffMode(sid, "passive", 9999)
	defer s.clearEffMode(sid, ac)
	see("被动，连上了", "applied", "passive", 9999, "")
	setAPIMode(v, false, 8888)
	see("后台改了端口，节点还在旧端口", "pending", "passive", 9999, "")
	setAPIMode(v, true, 0)
	see("后台改成主动，节点还没切", "pending", "passive", 9999, "")
	s.setEffMode(sid, "active", 0)
	see("主动，连上了", "applied", "active", 0, "")
	setAPIMode(v, false, 9999)
	see("后台改成被动，节点还没切", "pending", "active", 0, "")
	s.setAgent(sid, nil)
	s.clearEffMode(sid, ac)
	v.Host = ""
	if s.passiveWhy(v) == "" {
		t.Error("没有地址可连，要说明")
	}
	if v.Status = 0; s.passiveWhy(v) != "" || mm(s.detectCaps(t.Context(), v)["stat"])["reason"] != "节点已停用，先启用" {
		t.Error("停用的节点，原因就是停用")
	}
}

// 接入页：真在等审核才显示待批准；注册了没连上的说怎么查。
func TestJoinState(t *testing.T) {
	s := testServer(t)
	s.agents = map[string]*agentConn{}
	node := func(sid string, status int, discovery string, active bool) *store.Server {
		v := &store.Server{SID: sid, Status: status, Host: "203.0.113.5"}
		v.SetData("discovery", map[string]any{"state": discovery})
		setAPIMode(v, active, 9999)
		return v
	}
	s.passiveErr("join-passive", "连接失败")
	defer s.passiveErr("join-passive", "")
	for _, c := range []struct {
		name        string
		v           *store.Server
		online      bool
		state, hint string
	}{
		{"在线", node("join-a", 1, "approved", true), true, "online", ""},
		{"等审核", node("join-b", 0, "pending", true), false, "pending", ""},
		{"以前停用过的机器重装", node("join-c", 0, "approved", true), false, "disabled", ""},
		{"注册了没连上", node("join-d", 1, "approved", true), false, "registered", "WebSocket"},
		{"被动，面板连不过去", node("join-passive", 1, "approved", false), false, "registered", "连接失败"},
		{"被动，还没试过", node("join-e", 1, "approved", false), false, "registered", "端口"},
	} {
		if st, hint := s.joinState(c.v, c.online); st != c.state || !strings.Contains(hint, c.hint) || (c.hint == "") != (hint == "") {
			t.Errorf("%s：%s %q", c.name, st, hint)
		}
	}
}

// 手动选的网卡：编辑页要看得出是手动、有没有找到；没填的照旧只有自动选的。
func TestInterfaceSelection(t *testing.T) {
	s := testServer(t)
	see := func(device, source, selected string) map[string]any {
		v := &store.Server{SID: "a", Status: 1}
		v.SetData("device", device)
		s.hub.Update("a", protocol.Stat{Net: protocol.Net{Devices: map[string]protocol.NetDevice{"eth0": {}, "eth1": {}},
			DeviceSelection: &protocol.DeviceSelection{Source: source, Selected: selected}}}, 2000)
		return mm(s.netInterfaces(v)["deviceSelection"])
	}
	if x := see("", "auto", "eth0"); x["selected"] != "eth0" || x["configured"] != nil {
		t.Errorf("没填的：%v", x)
	}
	if x := see("eth0, eth1", "manual", "eth0,eth1"); x["configured"] != "eth0,eth1" || x["missing"] != "" || x["configuredUnresolved"] != false {
		t.Errorf("都找到了：%v", x)
	}
	if x := see("ens1", "auto-fallback", "eth0"); x["configured"] != "ens1" || x["missing"] != "ens1" || x["configuredUnresolved"] != true || x["selected"] != "eth0" {
		t.Errorf("一个都没找到：%v", x)
	}
	if x := see("eth0 ens1", "manual", "eth0"); x["missing"] != "ens1" || x["configuredUnresolved"] != true {
		t.Errorf("只找到一部分：%v", x)
	}
}

// 删分组前要列出按它选服务器的通知规则和路由监控方案；范围是「全部」的不算。
func TestGroupUsage(t *testing.T) {
	s := testServer(t)
	none := map[string]any{}
	for name, mode := range map[string]string{"香港组 CPU": "groups", "全部服务器": "all"} {
		scope := map[string]any{"mode": mode, "groupIds": []any{"g-hk", "g-sg"}}
		if err := s.saveRule(newRule(name, "stats", "", scope, none, none, none, defActions(), true)); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.saveMTRPolicies([]*mtrPolicy{{ID: "1", Name: "三网", Scope: polScope{Mode: "dynamic", GroupIDs: []string{"g-hk"}}},
		{ID: "2", Name: "全部节点", Scope: polScope{Mode: "all", GroupIDs: []string{"g-hk"}}}}); err != nil {
		t.Fatal(err)
	}
	for id, want := range map[string]string{"g-hk": "[香港组 CPU] [三网]", "g-sg": "[香港组 CPU] []", "g-jp": "[] []"} {
		rules, policies, err := s.groupUsage(id)
		if got := fmt.Sprint(rules, policies); err != nil || got != want {
			t.Errorf("%s：%s，应该是 %s（%v）", id, got, want, err)
		}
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
