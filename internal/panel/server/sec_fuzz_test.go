package server

// 模糊测试：拿随机内容喂给解析外部输入的代码，看会不会崩溃、卡死，或者放过不该放过的东西。
// 平时 go test 只跑这里写的种子；真正随机地跑用 go test -fuzz（检查流程里的 fuzz）。

import (
	"archive/zip"
	"bytes"
	"compress/gzip"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"nodelux/internal/protocol"

	"github.com/coder/websocket"
)

func fuzzZip(f *testing.F, files map[string]string) []byte {
	var b bytes.Buffer
	w := zip.NewWriter(&b)
	for n, c := range files {
		x, err := w.Create(n)
		mustDo(f, err)
		_, err = x.Write([]byte(c))
		mustDo(f, err)
	}
	mustDo(f, w.Close())
	return b.Bytes()
}

// 包里读出来的文件名都要老老实实待在包里面。
func fuzzNames(t *testing.T, files map[string][]byte) {
	for n := range files {
		if n == "" || strings.HasPrefix(n, "/") || strings.ContainsAny(n, "\\\x00") || path.Clean(n) != n || n == ".." || strings.HasPrefix(n, "../") {
			t.Fatalf("放过了不安全的路径 %q", n)
		}
	}
}

func FuzzPluginPkg(f *testing.F) {
	for _, files := range bundledPkgs() {
		f.Add([]byte(files["manifest.json"]))
		m := map[string]string{}
		for k, v := range files {
			m[k] = string(v)
		}
		f.Add(fuzzZip(f, m))
	}
	f.Add(fuzzZip(f, map[string]string{"a/manifest.json": "{}", "a/../../x": "1", "/abs": "2", `b\..\..\c`: "3"}))
	f.Fuzz(func(t *testing.T, data []byte) {
		files, top, err := readZipPkg(data)
		if err != nil { // 不是压缩包：当清单内容试
			files = pkgFS{"manifest.json": data, "index.js": []byte("x"), "server/index.js": []byte("x"), "ui/index.html": []byte("<html></html>")}
		} else {
			fuzzNames(t, files)
		}
		for _, official := range []bool{true, false} {
			if m, err := parseManifest(files, top, official); err == nil {
				_, _ = json.Marshal(m)
				m.grants()
			}
		}
	})
}

func FuzzThemePkg(f *testing.F) {
	man := `{"format":1,"type":"theme","id":"my-theme","name":"名字","version":"1.0.0","engines":{"nodelux":">=0.1.0"},"theme":{"sdk":1,"entry":"dist/index.html","pages":["home","stats"],"settingsSchema":"s.json"}}`
	html := `<html><head><!--nlx:inject--></head><body></body></html>`
	f.Add(fuzzZip(f, map[string]string{"manifest.json": man, "dist/index.html": html, "s.json": `{"type":"object","properties":{"a":{"type":"string","maxLength":5}}}`}))
	f.Add(fuzzZip(f, map[string]string{"t/manifest.json": man, "t/dist/index.html": html, "t/../../x": "1"}))
	f.Add(fuzzZip(f, map[string]string{"manifest.json": man, "dist/index.html": html, "dist/a\x00b": "1"}))
	f.Add([]byte(man))
	f.Fuzz(func(t *testing.T, data []byte) {
		files := map[string][]byte{"dist/index.html": []byte(html), "s.json": data}
		raw := data
		if zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data))); err == nil {
			root, _ := zipRootOf(zr, "manifest.json")
			if files, err = readThemeZip(zr, root, 1<<20); err != nil {
				return
			}
			fuzzNames(t, files)
			raw = files["manifest.json"]
		}
		if m, _, err := checkThemeManifest(raw, files); err == nil && (!themeIDRe.MatchString(m.ID) || files[m.Entry] == nil) {
			t.Fatalf("放过了不对的清单：%+v", m)
		}
	})
}

func FuzzSchema(f *testing.F) {
	f.Add([]byte(`{"type":"object","required":["a"],"properties":{"a":{"type":"string","pattern":"^x+$","maxLength":3},"b":{"type":"array","uniqueItems":true,"items":{"type":"integer","minimum":1}}},"additionalProperties":{"type":"number"}}`),
		[]byte(`{"a":"xx","b":[1,2],"c":1.5}`))
	f.Add([]byte(`{"type":"string","format":"uri","nullable":true,"enum":["a",1,null]}`), []byte(`"https://a.b"`))
	f.Fuzz(func(t *testing.T, schema, value []byte) {
		var s map[string]any
		var v any
		if json.Unmarshal(schema, &s) != nil || json.Unmarshal(value, &v) != nil || checkSchema(s, 0) != nil {
			return
		}
		validateValue(s, v, "")
	})
}

// 恢复用的备份：压缩的、没压缩的、改坏的都不能让面板崩溃。
func FuzzBackup(f *testing.F) {
	p := filepath.Join(f.TempDir(), "a.db")
	db, err := sql.Open("sqlite", "file:"+p)
	mustDo(f, err)
	for _, q := range []string{`PRAGMA page_size=512`, `CREATE TABLE servers(sid TEXT)`, `CREATE TABLE settings(k TEXT PRIMARY KEY, v TEXT)`, `CREATE TABLE groups(id TEXT)`,
		`CREATE TABLE sessions(id TEXT)`, `INSERT INTO settings VALUES('schema_version','3')`, `INSERT INTO servers VALUES('a'),('b')`} {
		_, err := db.Exec(q)
		mustDo(f, err)
	}
	mustDo(f, db.Close())
	raw, err := os.ReadFile(p)
	mustDo(f, err)
	var gz bytes.Buffer
	w := gzip.NewWriter(&gz)
	_, _ = w.Write(raw)
	mustDo(f, w.Close())
	f.Add(raw)
	f.Add(gz.Bytes())
	f.Add(raw[:700])
	dir := f.TempDir()
	src, dst := filepath.Join(dir, "src"), filepath.Join(dir, "dst")
	f.Fuzz(func(t *testing.T, data []byte) {
		mustDo(t, os.WriteFile(src, data, 0o600))
		if stageCopy(src, dst, &prepJob{}) == nil {
			_, _, _ = inspectDB(dst)
		}
	})
}

// 算出来的下次时间一定在后面，而且真的符合表达式。
func FuzzCron(f *testing.F) {
	for _, s := range []string{"0 3 * * *", "*/5 * * * *", "0 0 29 2 *", "0-30/7 8-18 1,15 */2 1-5", "0 0 31 2 *", "59 23 * * 7", "1/2 0 1 1 0", "* * * * 8", "-1 * * * *", "0 0 * * 1-7/3"} {
		f.Add(s, int64(1_800_000_000))
	}
	f.Fuzz(func(t *testing.T, expr string, at int64) {
		c, err := parseCron(expr)
		if err != nil {
			return
		}
		from := time.Unix(at%8_000_000_000, 0)
		n := c.next(from)
		if n.IsZero() {
			return
		}
		l := n.In(cst)
		if !n.After(from) || l.Second() != 0 || c.min&(1<<uint(l.Minute())) == 0 || c.hour&(1<<uint(l.Hour())) == 0 || c.mon&(1<<uint(l.Month())) == 0 || !c.dayOK(l) {
			t.Fatalf("%q 在 %v 之后算出 %v", expr, from, n)
		}
	})
}

// Webhook 模板：填进去的内容不能把 JSON 弄坏，表单里不能多出别的字段。
func FuzzTemplate(f *testing.F) {
	f.Add(`{"text":"{{title}}\n{{ message }}"}`, "标题", "a\"b\\c\n</script>")
	f.Add(`[{"a":"{{title}}{{message}}"}]`, "{{message}}", "{{title}}")
	f.Add(`{{title}}`, "\xff\xfe", "\u2028&x=1")
	f.Fuzz(func(t *testing.T, tpl, title, msg string) {
		vars := map[string]string{"title": title, "message": msg}
		out := renderTemplate(tpl, vars, "application/json")
		if s := strings.TrimSpace(tpl); json.Valid([]byte(tpl)) && (s[0] == '{' || s[0] == '[') && !json.Valid([]byte(out)) {
			t.Fatalf("内容把 JSON 模板弄坏了：%q → %q", tpl, out)
		}
		q, err := url.ParseQuery(renderTemplate("a={{title}}&b={{message}}", vars, "application/x-www-form-urlencoded"))
		if err != nil || len(q) != 2 || q.Get("a") != title || q.Get("b") != msg {
			t.Fatalf("表单里的内容变了：%q %q → %v %v", title, msg, q, err)
		}
	})
}

// 通知规则里的自定义内容：不崩溃，也不会超长。
func FuzzCustomMessage(f *testing.F) {
	f.Add([]byte(`{"triggered":{"icon":"🔥","title":"{{服务器}} {{value}}","body":"{{详情}}"}}`), "triggered", "机器", "正文")
	f.Fuzz(func(t *testing.T, raw []byte, slot, node, body string) {
		var msg map[string]any
		if json.Unmarshal(raw, &msg) != nil {
			return
		}
		e := &nEvent{Slot: slot, Phase: "triggered", Node: node, Body: body, Title: "x"}
		customMessage(map[string]any{"type": "stats", "actions_json": map[string]any{"message": msg}}, e)
		if len(e.Title) > 410 || len(e.Body) > max(len(body), 4010) {
			t.Fatalf("内容太长：%d %d", len(e.Title), len(e.Body))
		}
	})
}

// 登录、输口令以后跳去哪里：只能是本站的地址。
func FuzzReturnTo(f *testing.F) {
	for _, s := range []string{"/", "/stats/a?x=1#y", "//evil.example", `/\evil.example`, "/\t/evil.example", "https://evil.example", "/x/../..//evil.example", "/%2f%2fevil.example", "/.//evil.example",
		"/\u2028/evil.example", "javascript:alert(1)", "/%zz//evil.example", "/?a=//evil.example"} {
		f.Add(s)
	}
	f.Fuzz(func(t *testing.T, s string) {
		w := httptest.NewRecorder()
		http.Redirect(w, httptest.NewRequest("GET", "http://panel.example/access/passphrase", nil), safeReturn(s), http.StatusFound)
		loc := w.Header().Get("Location")
		// 浏览器会先去掉首尾的控制字符和空格、中间的制表符和换行，再把反斜杠当成斜杠
		b := strings.NewReplacer("\t", "", "\n", "", "\r", "", `\`, "/").Replace(strings.TrimFunc(loc, func(r rune) bool { return r <= ' ' }))
		if !strings.HasPrefix(b, "/") || strings.HasPrefix(b, "//") {
			t.Fatalf("%q 会跳到 %q", s, loc)
		}
	})
}

// 来源地址：直接连过来的人，不管带什么转发头都改不了自己的地址；从转发头取的一定是个 IP。
func FuzzClientIP(f *testing.F) {
	f.Add("203.0.113.9:1", "1.1.1.1", "2.2.2.2", "3.3.3.3")
	f.Add("172.18.0.1:1", "9.9.9.9, 1.1.1.1:80, 10.0.0.1", "", "")
	f.Add("[::1]:1", "[2001:db8::1]:9", "x", "")
	f.Add("127.0.0.1:1", "104.16.0.1", "", "8.8.8.8")
	f.Fuzz(func(t *testing.T, remote, xff, real, cf string) {
		r := &http.Request{RemoteAddr: remote, Header: http.Header{"X-Forwarded-For": {xff}, "X-Real-Ip": {real}, "Cf-Connecting-Ip": {cf}}}
		ip, self := clientIP(r), remoteHost(r)
		if ip != self {
			if a, err := netip.ParseAddr(self); err != nil || !a.Unmap().IsLoopback() && !a.Unmap().IsPrivate() {
				t.Fatalf("直接连过来的 %s 靠转发头变成了 %s", self, ip)
			}
			if _, err := netip.ParseAddr(ip); err != nil {
				t.Fatalf("取到的不是 IP：%q", ip)
			}
		}
		if limitKey(limitKey(ip)) != limitKey(ip) {
			t.Fatalf("限次用的名字不稳定：%q → %q → %q", ip, limitKey(ip), limitKey(limitKey(ip)))
		}
		maskIP(ip)
		validTarget(xff)
		cleanDavRoot(xff)
	})
}

// 通行密钥的数据（没登录就能提交）。
func FuzzPasskeyData(f *testing.F) {
	f.Add([]byte{0xa3, 0x01, 0x01, 0x03, 0x27, 0x20, 0x06})
	f.Add(append(make([]byte, 32), 0x45, 0, 0, 0, 1))
	f.Add([]byte{0xbb, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff})
	f.Add(bytes.Repeat([]byte{0xc1}, 64))
	f.Fuzz(func(t *testing.T, b []byte) {
		if _, rest, err := cborDecode(b, 0); err == nil && !bytes.HasSuffix(b, rest) {
			t.Fatal("剩下的内容对不上")
		}
		_, _ = parseAuthData(b)
		if len(b) < 2048 {
			if pub, alg, err := coseKey(b); err == nil {
				verifyPasskeySig(pub, alg, b, b)
			}
		}
	})
}

// 路由检测结果：给访客看的那份里，跳点的地址必须是打码的。
func FuzzRouteResult(f *testing.F) {
	f.Add([]byte(`{"target":"a","address":"1.1.1.1","reached":true,"hops":[{"hop":1,"host":"59.43.1.1","sent":10,"loss":0,"avg":1.5},{"hop":2,"host":"*"},{"hop":3,"host":"2001:db8:1:2::3","avg":2}]}`), "telecom")
	f.Add([]byte(`{"hops":[{"hop":1,"host":"::%0"},{"hop":2,"host":"2001:db8::1%eth0"}]}`), "")
	full := regexp.MustCompile(`"(?:host|hopIp)":"([^"]*)"`)
	f.Fuzz(func(t *testing.T, raw []byte, carrier string) {
		var res protocol.MTRResult
		if json.Unmarshal(raw, &res) != nil {
			return
		}
		protocol.Clean(&res)
		hops := decorateHops(res.Hops, map[string]*hopGeo{"59.43.1.1": {AS: "AS4809 China Telecom", City: "上海", Country: "CN"}})
		detectLine(carrier, hops)
		b, err := json.Marshal(maskHops(hops))
		if err != nil {
			t.Fatal(err)
		}
		for _, m := range full.FindAllSubmatch(b, -1) {
			if a, err := netip.ParseAddr(string(m[1])); err == nil && a.IsGlobalUnicast() {
				t.Fatalf("没有打码：%s", m[1])
			}
		}
		h, err := json.Marshal(hops)
		mustDo(t, err)
		var back []map[string]any
		mustDo(t, json.Unmarshal(h, &back))
		if _, err := json.Marshal(hopTrends([]*mtrSnap{{Hops: back}}, 1)); err != nil {
			t.Fatal(err)
		}
	})
}

// 接收入口：外面的系统推什么过来都不能出错；存下来的长度、字符要符合规定。
func FuzzInbound(f *testing.F) {
	e := newSecEnv(f, "public")
	ep := &inboundEP{ID: "fz", Name: "入口", Kind: "webhook", Source: "json", Enabled: true}
	f.Add([]byte(`{"title":"a","content":"b","level":"warn","key":"k","status":"resolved","x":{"y":[1]}}`), "application/json")
	f.Add([]byte(`title=%E6%A0%87&content=<img src=x onerror=alert(1)>`), "application/x-www-form-urlencoded")
	f.Add([]byte(`null`), "")
	f.Add([]byte("{\"title\":\"\xff\\u0000\",\"text\":1e300}"), "text/plain; charset=x")
	n := 0
	f.Fuzz(func(t *testing.T, body []byte, ct string) {
		e.t = t
		if n++; n%500 == 0 {
			for _, tb := range []string{"inbound_messages", "inbound_incidents", "notify_events", "notify_deliveries"} {
				e.exec(`DELETE FROM ` + tb)
			}
		}
		r := httptest.NewRequest("POST", "/x", nil)
		r.Header["Content-Type"] = []string{ct}
		code, status, _ := e.s.inboundWebhook(ep, r, body, time.Now())
		if code != 200 && code != 400 {
			t.Fatalf("返回 %d %s", code, status)
		}
		list := e.s.inboundMsgs("fz", "", 1)
		if len(list) != 1 {
			t.Fatal("收到的消息没有记录")
		}
		for k, most := range map[string]int{"title": 200, "summary": 1000} {
			if v, _ := list[0][k].(string); !utf8.ValidString(v) || utf8.RuneCountInString(v) > most || strings.ContainsAny(v, "<>\"'`") {
				t.Fatalf("%s 不符合规定：%q", k, v)
			}
		}
		if _, err := json.Marshal(list); err != nil {
			t.Fatal(err)
		}
	})
}

// 远程 MCP 的 JSON-RPC：只读令牌不管发什么，都不崩溃，也改不了设置和节点。
func FuzzMCPRequest(f *testing.F) {
	e := newSecEnv(f, "private")
	mc := &mcpCaller{CredKey: "token:mcpro", Name: "只读", IP: "203.0.113.1", Origin: "http://panel.example", Groups: map[string]bool{"view": true}}
	f.Add([]byte(`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}`))
	f.Add([]byte(`{"jsonrpc":"2.0","id":"a","method":"tools/list"}`))
	f.Add([]byte(`{"jsonrpc":"2.0","method":"notifications/initialized"}`))
	for name := range mcpToolGroup {
		b, _ := json.Marshal(mcpKnownArgs(name, map[string]any{"sid": secPub, "id": "1", "limit": 5, "period": "1m", "type": "tcping", "target": "x", "command": "id", "path": "/etc/hostname", "content": "x", "enabled": true, "name": "x"}))
		f.Add([]byte(fmt.Sprintf(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":%q,"arguments":%s}}`, name, b)))
	}
	keep := func() string {
		return fmt.Sprint(e.tableSums("servers", "groups", "notify_rules", "ssh_scripts", "sessions", "ssh_credentials"))
	}
	before := keep()
	f.Fuzz(func(t *testing.T, raw []byte) {
		e.t = t
		out := e.s.mcpHandle(t.Context(), raw, mc)
		if out == nil {
			return
		}
		b, err := json.Marshal(out)
		if err != nil {
			t.Fatal(err)
		}
		if m := secMarks(string(b), "zzsecret"); len(m) > 0 {
			t.Fatalf("回复里有密钥：%v", m)
		}
		if after := keep(); after != before {
			t.Fatalf("只读令牌改了数据：%.300s", raw)
		}
	})
}

// 探针发来的任何消息：面板不断开、不崩溃，首页和详情页照常能打开。
func FuzzAgentMessage(f *testing.F) {
	kinds := []string{"hello", "stat", "probe", "task_result", "upgrade_result", "panel_result", "exec_result", "exec_state", "probe_run_result", "ping"}
	st, _ := json.Marshal(secStat())
	for i, d := range []string{`{"version":"0.4.0","hostname":"h","os":"linux","features":["upgrade"],"ipv4":"198.51.100.1","panel":"https://x"}`, string(st),
		`{"round":1800000000,"results":[{"id":"x","at":1800000000,"sent":4,"recv":4,"avg":1.7e308}]}`, `{"id":"x","status":"done","result":{"hops":[]}}`, `{"reqId":"x","ok":true}`,
		`{"reqId":"x"}`, `{"id":"x","exitCode":0,"stdout":"a"}`, `{"running":["x"]}`, `{"reqId":"x","result":{}}`, `null`} {
		f.Add(uint8(i), []byte(d))
	}
	e := newSecEnv(f, "public")
	srv := httptest.NewServer(e.h)
	f.Cleanup(srv.Close)
	c, _, err := websocket.Dial(f.Context(), srv.URL+"/api/agent/ws", &websocket.DialOptions{HTTPHeader: http.Header{"Authorization": {"Bearer zzsecret-apikey-" + secPub}}})
	mustDo(f, err)
	c.SetReadLimit(4 << 20)
	f.Fuzz(func(t *testing.T, kind uint8, d []byte) {
		e.t = t
		if !json.Valid(d) || len(d) > 1<<20 {
			return
		}
		msg, err := json.Marshal(protocol.Envelope{T: kinds[int(kind)%len(kinds)], TS: time.Now().UnixMilli(), D: d})
		mustDo(t, err)
		mustDo(t, c.Write(t.Context(), websocket.MessageText, msg))
		mustDo(t, c.Write(t.Context(), websocket.MessageText, []byte(`{"t":"ping"}`)))
		for {
			_, b, err := c.Read(t.Context())
			if err != nil {
				t.Fatalf("面板断开了连接：%v", err)
			}
			if strings.Contains(string(b), `"pong"`) {
				break
			}
		}
		for _, u := range []string{"/api/allnode_status", "/stats/" + secPub + "/latest"} {
			for _, who := range []func(*http.Request){nil, e.asAdmin} {
				if w := e.do("GET", u, "", who); w.Code != 200 || !json.Valid(w.Body.Bytes()) {
					t.Fatalf("%s 打不开了：%d %.80q", u, w.Code, w.Body)
				}
			}
		}
	})
}
