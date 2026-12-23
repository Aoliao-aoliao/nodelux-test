package server

// 远程 MCP 的回复要让各种真客户端都收得下：结果的形状、工具定义、协议版本、回调地址、出错时的说法。

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"regexp"
	"strings"
	"testing"
	"time"
)

// 结构化内容只能是对象：列表、文字、空值只放在文字部分。
func TestMCPResultShape(t *testing.T) {
	for _, c := range []struct {
		res  any
		text string
		obj  bool
	}{
		{map[string]any{"ok": true}, `{"ok":true}`, true},
		{struct {
			A int `json:"a"`
		}{1}, `{"a":1}`, true},
		{map[string]any{"out": "<a href=\"x\"> & 中文"}, `{"out":"<a href=\"x\"> & 中文"}`, true}, // 原样给模型看
		{[]any{1, 2}, `[1,2]`, false},
		{"一句话", `"一句话"`, false},
		{nil, `null`, false},
		{map[string]any(nil), `null`, false},
	} {
		b, _ := json.Marshal(mcpResult(c.res))
		var out struct {
			Content           []struct{ Type, Text string }
			StructuredContent map[string]any
			IsError           bool
		}
		if err := json.Unmarshal(b, &out); err != nil {
			t.Fatalf("%v：客户端收不下 %s：%v", c.res, b, err)
		}
		if len(out.Content) != 1 || out.Content[0].Type != "text" || out.Content[0].Text != c.text || (out.StructuredContent != nil) != c.obj || out.IsError {
			t.Errorf("%v → %s", c.res, b)
		}
	}
	if b, _ := json.Marshal(mcpResult(map[string]any{"f": func() {}})); !json.Valid(b) || mcpResult(map[string]any{"f": func() {}})["isError"] != true {
		t.Errorf("转不成 JSON 的结果要当成出错：%s", b)
	}
}

// 插件的参数定义列给客户端时要是标准 JSON Schema；写错形状的地方去掉，不能连累整张列表。
func TestPluginToolSchemaForClients(t *testing.T) {
	list := func(schema string) string {
		var in map[string]any
		if err := json.Unmarshal([]byte(schema), &in); err != nil {
			t.Fatal(err)
		}
		b, _ := json.Marshal(plugToolRef{tool: pmTool{Name: "x_y", Category: "read", InputSchema: in}}.schema())
		return string(b)
	}
	for in, want := range map[string]string{
		`{"type":"object","properties":{"a":{"type":"string","nullable":true,"enum":["x"]},"b":{"type":"integer","nullable":false}},"required":["b"],"additionalProperties":false}`: `{"additionalProperties":false,"properties":{"a":{"enum":["x",null],"type":["string","null"]},"b":{"type":"integer"}},"required":["b"],"type":"object"}`,
		`{"type":"object","properties":{"c":{"type":"string","format":"color"},"l":{"type":"array","items":{"type":"string","nullable":true}}}}`:                                    `{"properties":{"c":{"pattern":"^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$","type":"string"},"l":{"items":{"type":["string","null"]},"type":"array"}},"type":"object"}`,
		`{"type":"object","properties":[],"required":true,"enum":"x"}`:                                                                                                              `{"type":"object"}`,
		`{"type":"object","properties":{"a":{"type":"string","enum":[]}},"required":["a","nosuch",3]}`:                                                                              `{"properties":{"a":{"type":"string"}},"required":["a"],"type":"object"}`,
	} {
		if got := list(in); got != want {
			t.Errorf("%s\n得到 %s\n应为 %s", in, got, want)
		}
	}
}

// 参数写错要说清楚哪里不对，不能当成没传。
func TestMCPArgError(t *testing.T) {
	for _, c := range []struct{ tool, args, want string }{
		{"status", `{}`, ""},
		{"status", `{"x":1}`, "这个工具不用传参数，去掉 x"},
		{"servers", `{"status":"offline","keyword":null}`, ""},
		{"servers", `{"state":"offline"}`, "没有 state 这个参数，可以用的有：group、keyword、status"},
		{"servers", `{"status":"down"}`, "status 只能是 all / online / offline"},
		{"alerts", `{"hours":"48"}`, "hours 要是数字"},
		{"alerts", `{"limit":500}`, "limit 不能大于 200"},
		{"server", `{}`, "缺少参数 sid"},
		{"update_server", `{"sid":"a","name":"b","expireAt":"2030-01-01"}`, "expireAt 要是数字"},
		{"write_file", `{"sid":"a","path":"/x","content":{"a":1}}`, "content 要是文字"},
		{"write_file", `{"sid":"a","path":"/x","content":""}`, ""},
		{"run_command", `{"sids":["a","b"],"command":"id","timeoutMs":5000}`, ""},
		{"run_command", `{"sid":"a","command":["id"]}`, "command 要是文字"},
		{"run_command", `{"sid":"a","command":"id","timeoutMs":9000000}`, "timeoutMs 不能大于 3600000"},
		{"set_alert_rule", `{"id":"a","enabled":"true"}`, "enabled 要是布尔值"},
	} {
		var a map[string]any
		if err := json.Unmarshal([]byte(c.args), &a); err != nil {
			t.Fatal(err)
		}
		if got := mcpArgError(c.tool, a); (got == "") != (c.want == "") || !strings.HasPrefix(got, c.want) {
			t.Errorf("%s %s：%q，应为 %q", c.tool, c.args, got, c.want)
		}
	}
	for name := range mcpToolGroup {
		if mcpToolSchema[name] == nil {
			t.Errorf("%s 没有参数定义", name)
		}
	}
}

// 工具定义：名字、说明、每个参数的说明齐全；会删东西或能在节点上做任何事的要标出来。
func TestMCPToolDefs(t *testing.T) {
	danger := map[string]bool{"run_command": true, "write_file": true, "delete_server": true, "reject_discovery": true, "run_scheduled_task": true}
	nameOK := regexp.MustCompile(`^[a-zA-Z0-9_-]{1,50}$`)
	n := 0
	for _, x := range append(mcpToolDefs(), mcpExtraTools...) {
		m := x.(map[string]any)
		name := m["name"].(string)
		n++
		if !nameOK.MatchString(name) || m["title"] == "" || m["description"] == "" || mcpToolGroup[name] == "" {
			t.Errorf("%s：名字、标题、说明或权限分类不全", name)
		}
		ann := m["annotations"].(map[string]any)
		if d, _ := ann["destructiveHint"].(bool); d != danger[name] {
			t.Errorf("%s：destructiveHint=%v", name, d)
		}
		sch := mcpToolSchema[name]
		props, _ := sch["properties"].(map[string]any)
		if sch["type"] != "object" || sch["additionalProperties"] != false || checkSchema(sch, 0) != nil {
			t.Errorf("%s：参数定义不对 %v", name, sch)
		}
		for k, p := range props {
			if d, _ := p.(map[string]any)["description"].(string); d == "" {
				t.Errorf("%s 的参数 %s 没有说明", name, k)
			}
		}
		req, _ := sch["required"].([]any)
		for _, k := range req {
			if props[k.(string)] == nil {
				t.Errorf("%s 必填的 %v 没有定义", name, k)
			}
		}
	}
	if n != len(mcpToolGroup) {
		t.Errorf("有 %d 个工具，权限分类里有 %d 个", n, len(mcpToolGroup))
	}
}

// rpcTest 以有全部权限的客户端身份发一条消息
func rpcTest(t *testing.T, s *Server, raw string) string {
	t.Helper()
	out := s.mcpHandle(t.Context(), json.RawMessage(raw), &mcpCaller{CredKey: "token:t", Groups: map[string]bool{"view": true}})
	if out == nil {
		return ""
	}
	b, err := json.Marshal(out)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// 握手时客户端要哪个版本就用哪个；不支持的（更新的）回我们最新的。
func TestMCPVersions(t *testing.T) {
	s := testServer(t)
	for want, got := range map[string]string{"2025-11-25": "2025-11-25", "2025-06-18": "2025-06-18", "2025-03-26": "2025-03-26", "2024-11-05": "2024-11-05", "2026-07-28": "2025-11-25", "": "2025-11-25"} {
		if r := rpcTest(t, s, `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"`+want+`"}}`); !strings.Contains(r, `"protocolVersion":"`+got+`"`) {
			t.Errorf("%q → %s", want, r)
		}
	}
}

// 编号原样还回去，客户端靠它对上是哪条请求。
func TestMCPKeepsRequestID(t *testing.T) {
	s := testServer(t)
	for _, id := range []string{`1`, `0`, `-3`, `9007199254740993`, `"a-1"`, `"\u4e2d"`} {
		if r := rpcTest(t, s, `{"jsonrpc":"2.0","id":`+id+`,"method":"ping"}`); r != `{"id":`+id+`,"jsonrpc":"2.0","result":{}}` {
			t.Errorf("编号 %s → %s", id, r)
		}
	}
	for _, x := range []string{`{"jsonrpc":"2.0","method":"notifications/initialized"}`, `{"jsonrpc":"2.0","id":null,"method":"ping"}`} {
		if r := rpcTest(t, s, x); r != "" {
			t.Errorf("通知不用回复：%s → %s", x, r)
		}
	}
}

// mcpMux 已启用远程 MCP 的测试面板；返回带 Token 往 MCP 地址发请求的函数。
func mcpMux(t *testing.T) (*Server, func(method, path, auth, body string) *httptest.ResponseRecorder) {
	t.Helper()
	s := testServer(t)
	now := time.Now().UnixMilli()
	if s.store.SetSetting(settingMCP, map[string]any{"enabled": true}) != nil ||
		s.store.SetSetting(settingMCPTokens, []mcpToken{{ID: "t1", Name: "x", Hash: mcpHash(mcpTokenPrefix + "abc"), CreatedAt: now, LastUsedAt: now}}) != nil {
		t.Fatal("准备失败")
	}
	m := http.NewServeMux()
	a := func(p string, h http.HandlerFunc) { m.HandleFunc(p, h) }
	s.oauthRoutes(m, a)
	s.mcpRoutes(m, a)
	return s, func(method, path, auth, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		if auth == "form" {
			r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		} else {
			r.Header.Set("Authorization", auth)
		}
		w := httptest.NewRecorder()
		m.ServeHTTP(w, r)
		return w
	}
}

// 不合法、太大的请求给出对应的状态码和中文原因。
func TestMCPBadRequests(t *testing.T) {
	_, call := mcpMux(t)
	const auth = "Bearer " + mcpTokenPrefix + "abc"
	for _, c := range []struct {
		body, want string
		status     int
	}{
		{`{"jsonrpc":"2.0","id":1,"method":"ping"}`, `"result":{}`, 200},
		{` [{"jsonrpc":"2.0","id":1,"method":"ping"}] `, `[{"id":1`, 200},
		{`{"jsonrpc":"2.0","method":"notifications/initialized"}`, ``, 202},
		{`{"jsonrpc":"2.0",`, `-32700`, 400},
		{``, `-32700`, 400},
		{`[]`, `批量请求格式错误`, 400},
		{`{"jsonrpc":"2.0","id":1,"method":"ping","params":{"x":"` + strings.Repeat("z", mcpMaxBody) + `"}}`, `内容太大`, 413},
	} {
		if w := call("POST", "/mcp", auth, c.body); w.Code != c.status || !strings.Contains(w.Body.String(), c.want) {
			t.Errorf("%.60s → %d %s", c.body, w.Code, w.Body)
		}
	}
}

// 没启用、太频繁：每条请求都拿到带编号的原因，调工具的原因写在结果里。
func TestMCPRefuse(t *testing.T) {
	s, call := mcpMux(t)
	const auth = "Bearer " + mcpTokenPrefix + "abc"
	check := func(why string) {
		t.Helper()
		for _, c := range []struct {
			body, want string
			status     int
		}{
			{`{"jsonrpc":"2.0","id":"a","method":"initialize","params":{}}`, `"id":"a"`, 200},
			{`{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"status"}}`, `"isError":true`, 200},
			{`[{"jsonrpc":"2.0","id":8,"method":"ping"},{"jsonrpc":"2.0","method":"notifications/initialized"}]`, `"id":8`, 200},
			{`{"jsonrpc":`, ``, 400},
		} {
			w := call("POST", "/mcp", auth, c.body)
			if b := w.Body.String(); w.Code != c.status || !strings.Contains(b, c.want) || !strings.Contains(b, why) || strings.Contains(b, "serverInfo") || !json.Valid([]byte(b)) {
				t.Errorf("%s：%s → %d %s", why, c.body, w.Code, b)
			}
		}
		if w := call("POST", "/mcp", auth, `{"jsonrpc":"2.0","method":"notifications/initialized"}`); w.Code != 202 || w.Body.Len() != 0 {
			t.Errorf("%s：通知 → %d %s", why, w.Code, w.Body)
		}
	}
	_ = s.store.SetSetting(settingMCP, map[string]any{"enabled": true, "readRatePerMinute": 1})
	if time.Now().Second() == 59 { // 次数按分钟算，别正好跨过去
		time.Sleep(1100 * time.Millisecond)
	}
	call("POST", "/mcp", auth, `{"jsonrpc":"2.0","id":1,"method":"ping"}`)
	check("每分钟最多 1 次")
	_ = s.store.SetSetting(settingMCP, map[string]any{"enabled": false})
	check("未启用")
	if w := call("POST", "/mcp", "", `{"jsonrpc":"2.0","id":1,"method":"ping"}`); !strings.Contains(w.Body.String(), "未启用") {
		t.Errorf("没带令牌、又没启用：%d %s", w.Code, w.Body)
	}
}

// 地址末尾多一个斜杠、请求头里的 bearer 用小写，都照样能连。
func TestMCPLooseAddress(t *testing.T) {
	_, call := mcpMux(t)
	const tok, ping = mcpTokenPrefix + "abc", `{"jsonrpc":"2.0","id":1,"method":"ping"}`
	for _, c := range []struct {
		method, path, auth string
		status             int
	}{
		{"POST", "/mcp", "Bearer " + tok, 200}, {"POST", "/mcp/", "Bearer " + tok, 200}, {"POST", "/mcp", "bearer  " + tok, 200},
		{"GET", "/mcp/", "Bearer " + tok, 405}, {"DELETE", "/mcp/", "", 405}, {"POST", "/mcp/x", "Bearer " + tok, 404},
		{"POST", "/mcp", "Basic " + tok, 401}, {"POST", "/mcp", tok, 401}, {"POST", "/mcp", "", 401}, {"POST", "/mcp", "Bearer " + tok + "d", 401},
		{"GET", "/.well-known/oauth-protected-resource/mcp/", "", 200},
	} {
		if w := call(c.method, c.path, c.auth, ping); w.Code != c.status {
			t.Errorf("%s %s（%.10s）→ %d，应为 %d", c.method, c.path, c.auth, w.Code, c.status)
		}
	}
}

// 授权服务器资料：跳回去时带 iss 就要声明，有的客户端照这个决定怎么核对。
func TestOAuthMetadataDeclaresIss(t *testing.T) {
	_, call := mcpMux(t)
	if b := call("GET", "/.well-known/oauth-authorization-server", "", "").Body.String(); !strings.Contains(b, `"authorization_response_iss_parameter_supported":true`) {
		t.Error(b)
	}
}

// 回到本机的地址端口可以变，别的都要和注册时一样。
func TestSameLoopback(t *testing.T) {
	for _, c := range []struct {
		reg, got string
		want     bool
	}{
		{"http://127.0.0.1/", "http://127.0.0.1:51234/", true},
		{"http://127.0.0.1", "http://127.0.0.1:51234/", true},
		{"http://127.0.0.1:33418/", "http://127.0.0.1:40000/", true},
		{"http://localhost:3334/cb", "http://localhost:3335/cb", true},
		{"http://[::1]:1/cb", "http://[::1]:2/cb", true},
		{"http://localhost:3334/cb", "http://localhost:3335/other", false},
		{"http://localhost:3334/cb", "http://127.0.0.1:3334/cb", false},
		{"http://localhost:3334/cb", "http://localhost:3334/cb?x=1", false},
		{"http://localhost:3334/cb", "http://user@localhost:3335/cb", false},
		{"http://localhost:3334/cb", "http://localhost.evil.example:3335/cb", false},
		{"http://localhost:3334/cb", "https://localhost:3335/cb", false},
		{"https://a.example/cb", "https://a.example:444/cb", false},
	} {
		if got := sameLoopback(c.reg, c.got); got != c.want {
			t.Errorf("%s → %s：%v", c.reg, c.got, got)
		}
	}
}

// refreshAs 拿刷新令牌去换新的，返回状态码和错误代码
func refreshAs(t *testing.T, h func(method, path, auth, body string) *httptest.ResponseRecorder, client, token string) (int, string) {
	t.Helper()
	w := h("POST", "/oauth/token", "form", url.Values{"grant_type": {"refresh_token"}, "client_id": {client}, "refresh_token": {token}}.Encode())
	var m struct{ Error string }
	if err := json.Unmarshal(w.Body.Bytes(), &m); err != nil {
		t.Fatal(err)
	}
	return w.Code, m.Error
}

// 停用远程 MCP 期间客户端来刷新令牌：不能说授权失效，重新开启后接着能用。
func TestOAuthKeepsGrantWhileOff(t *testing.T) {
	s, call := mcpMux(t)
	now := time.Now().UnixMilli()
	set := func(on bool) {
		if err := s.store.SetSetting(settingMCP, map[string]any{"enabled": on}); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.oauthSave(oauthData{Clients: []oauthClient{{ID: "c1"}}, Grants: []oauthGrant{{ID: "g1", ClientID: "c1", RefreshHash: mcpHash("off-r0"), CreatedAt: now, LastUsedAt: now}}}); err != nil {
		t.Fatal(err)
	}
	set(false)
	if code, e := refreshAs(t, call, "c1", "off-r0"); code != 503 || e != "temporarily_unavailable" {
		t.Errorf("停用期间：%d %s", code, e)
	}
	set(true)
	if code, e := refreshAs(t, call, "c1", "off-r0"); code != 200 {
		t.Errorf("重新开启后：%d %s", code, e)
	}
}

// 注册记录已经没有的客户端来刷新：说 invalid_client，它才会重新注册；还在的说 invalid_grant。
func TestOAuthRefreshUnknownClient(t *testing.T) {
	s, call := mcpMux(t)
	if err := s.oauthSave(oauthData{Clients: []oauthClient{{ID: "c1"}}}); err != nil {
		t.Fatal(err)
	}
	for id, want := range map[string]string{"c1": "invalid_grant", "gone": "invalid_client", "": "invalid_client"} {
		if code, e := refreshAs(t, call, id, "r-nosuch"); code != 400 || e != want {
			t.Errorf("%q：%d %s，应为 %s", id, code, e, want)
		}
	}
}

// 账单汇总和插件列表只带 AI 用得上的：每台节点、每个插件几百字节，不夹带实时状态、图标和宣传文字。
func TestMCPCompactLists(t *testing.T) {
	now := time.Now()
	day := func(d int) float64 { return float64(now.AddDate(0, 0, d).Unix()) }
	cost := map[string]any{"success": true, "data": map[string]any{
		"currencyBuckets": []any{map[string]any{"currency": "USD", "monthlyDueCents": 2000.0, "next30dExpiringCents": 1000.0, "annualizedCents": 24000.0}},
		"nodes": []any{
			map[string]any{"sid": "a", "name": "A", "totalFeeCents": 1250.0, "currency": "USD", "cycle": "monthly", "periodDays": 0.0, "expireTime": day(10)},
			map[string]any{"sid": "b", "name": "B", "totalFeeCents": nil, "currency": "CNY", "cycle": "monthly", "expireTime": nil},
			map[string]any{"sid": "c", "name": "C", "totalFeeCents": 3000.0, "currency": "USD", "cycle": "custom", "periodDays": 90.0, "expireTime": day(-3)},
			map[string]any{"sid": "d", "name": "D", "totalFeeCents": 100.0, "currency": "USD", "cycle": "yearly", "expireTime": day(200)}},
		"quality": map[string]any{"missingPrice": 1.0, "missingExpire": 1.0}, "renewalCalendar": map[string]any{"months": []any{"很长的日历"}}}}
	r, err := mcpBilling(200, cost)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(r)
	for _, want := range []string{`"totals":[{"currency":"USD","due30Days":10,"perMonth":20,"perYear":240}]`, `{"currency":"USD","cycle":"monthly","expireDays":10,"name":"A","price":12.5,"sid":"a"}`,
		`"expiring":[{"currency":"USD","cycle":"custom","expireDays":-3,"name":"C","periodDays":90,"price":30,"sid":"c"},{`, `{"name":"B","sid":"b"}`, `"missingPrice":1`} {
		if !strings.Contains(string(b), want) {
			t.Errorf("账单里应该有 %s：%s", want, b)
		}
	}
	if strings.Contains(string(b), "日历") {
		t.Errorf("续费日历不用带：%s", b)
	}
	r, err = mcpPluginList(200, map[string]any{"success": true, "data": []any{map[string]any{"id": "x", "name": "X", "description": "说明", "enabled": true, "state": "enabled", "version": "1.0.0", "error": nil, "icon": "a", "showcase": map[string]any{"highlights": "很长"}}}})
	if b, _ := json.Marshal(r); err != nil || string(b) != `{"plugins":[{"description":"说明","enabled":true,"id":"x","name":"X","state":"enabled","version":"1.0.0"}]}` {
		t.Errorf("插件列表：%s %v", b, err)
	}
	for _, f := range []func(int, map[string]any) (any, error){mcpBilling, mcpPluginList} {
		if _, err := f(500, map[string]any{"message": "读不到"}); err == nil || err.Error() != "读不到" {
			t.Errorf("出错要原样说出来：%v", err)
		}
	}
}
