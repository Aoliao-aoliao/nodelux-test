package server

// 安全检查里修过的问题，各留一个测试防止再出现。

import (
	"bytes"
	"encoding/json"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"time"

	"nodelux/internal/panel/nq"
	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"

	"github.com/coder/websocket"
)

// 每次换一个假的来源地址猜站点口令：全站合计到了次数就不让再试；输对的不占次数。
func TestSecSpoofedPassphrase(t *testing.T) {
	e := newSecEnv(t, "passphrase")
	try := func(i int, pass string) int {
		return e.do("POST", "/api/site-access/validate-passphrase", `{"passphrase":"`+pass+`"}`, func(r *http.Request) {
			r.RemoteAddr = "172.18.0.1:1"
			r.Header.Set("X-Forwarded-For", fmt.Sprintf("9.9.%d.%d", i/250, i%250+1))
		}).Code
	}
	for i := range 5 {
		if c := try(1000+i, secPhrase); c != 200 {
			t.Fatalf("输对口令：%d", c)
		}
	}
	for i := range fwdMax {
		if c := try(i, "wrong"); c != 401 {
			t.Fatalf("第 %d 次输错：%d，应该是 401", i+1, c)
		}
	}
	if c := try(2000, "wrong"); c != 429 {
		t.Errorf("全站次数用完后换个地址再猜：%d，应该是 429", c)
	}
	if n := len(e.s.loginLimit.hits["pass:9.9.8.1"]); n != 0 {
		t.Errorf("被全站次数拦下的，不该再算到这个地址头上：%d", n)
	}
}

// 任何人都能登记回调地址，所以没登录时不能从授权地址直接跳到外面的网站。
func TestSecOAuthOpenRedirect(t *testing.T) {
	e := newSecEnv(t, "public")
	w := e.do("POST", "/oauth/register", `{"redirect_uris":["https://evil.example/cb"],"client_name":"x"}`)
	if w.Code != 201 && w.Code != 200 {
		t.Fatalf("登记客户端：%d %s", w.Code, w.Body)
	}
	id := strings.Split(strings.SplitAfter(w.Body.String(), `"client_id":"`)[1], `"`)[0]
	base := "/oauth/authorize?client_id=" + id + "&redirect_uri=" + url.QueryEscape("https://evil.example/cb")
	for _, q := range []string{"", "&response_type=token", "&response_type=code", "&response_type=code&code_challenge=x&code_challenge_method=plain"} {
		loc := e.do("GET", base+q, "").Header().Get("Location")
		if !strings.HasPrefix(loc, "/login?redirect=") {
			t.Errorf("没登录打开 %s 跳到了 %q，应该先去登录", q, loc)
		}
		if loc = e.do("GET", base+q, "", e.asAdmin).Header().Get("Location"); q != "" && !strings.HasPrefix(loc, "https://evil.example/cb?error=") {
			t.Errorf("已登录时参数不对，要把错误告诉客户端：%s → %q", q, loc)
		}
	}
}

// 站点名正好带着页面里的占位符：不能把页面拆坏。
func TestSecPagePlaceholders(t *testing.T) {
	e := newSecEnv(t, "public")
	mustDo(t, e.s.store.SetSetting("site", map[string]any{"name": "{{BOOTSTRAP}}{{PAGEDATA}}{{TITLE}}"}))
	for _, u := range []string{"/", "/network-quality", "/stats/" + secPub + "/", "/login"} {
		b := e.do("GET", u, "").Body.String()
		i := strings.Index(b, `id="ds-bootstrap">`)
		if i < 0 {
			t.Fatalf("%s 里没有启动数据：%.200s", u, b)
		}
		if j := b[i+len(`id="ds-bootstrap">`):]; !strings.HasPrefix(j, "{\"") {
			t.Errorf("%s 的启动数据被替换坏了：%.80s", u, j)
		}
	}
}

// 探针报来的新地址：指纹跟着带过去，指到别的机器时连接会被拦下。
func TestSecRetargetKeepsFingerprint(t *testing.T) {
	s := fullServer(t)
	v := &store.Server{SID: "a", Status: 1, Host: "203.0.113.5"}
	v.SetData("api", map[string]any{"autoUpdateHostOnReport": true})
	v.SetData("ssh", map[string]any{"host": "203.0.113.5", "port": 2222})
	saveNode(t, s, v)
	_, err := s.store.DB.Exec(`INSERT INTO ssh_host_keys(sid,addr,key,seen_at) VALUES('a','203.0.113.5:2222','SHA256:old',1)`)
	mustDo(t, err)
	fp := func() (k string) {
		_ = s.store.DB.QueryRow(`SELECT key FROM ssh_host_keys WHERE sid='a' AND addr='203.0.113.6:2222'`).Scan(&k)
		return
	}
	s.syncHostIP("a", "203.0.113.6", "", false)
	if got := getNode(t, s, "a"); got.Host != "203.0.113.6" || fp() != "SHA256:old" {
		t.Errorf("换地址后：地址 %s，记着的指纹 %q", got.Host, fp())
	}
	s.syncHostIP("a", "203.0.113.5", "", false)
	s.syncHostIP("a", "203.0.113.6", "", false) // 来回换几次也不出错
	if fp() != "SHA256:old" || count(t, s, `SELECT count(*) FROM ssh_host_keys`) != 2 {
		t.Errorf("来回换地址后指纹不对：%q", fp())
	}
}

// 一台节点被人控制后乱报数据：全站的页面照常能打开，也改不了没让它测的监控。
func TestSecBadAgent(t *testing.T) {
	e := newSecEnv(t, "public")
	tcp2 := &nq.Target{Name: "第二条线路", Host: "b.example", Port: 443, TestType: "tcping", Mode: "all"}
	mustDo(t, e.s.nq.SaveTarget(tcp2, nil))
	web := &nq.Target{Name: "只让私有节点测的网站", TestType: "http", Mode: "specific", ProbeConfig: map[string]any{"url": "https://c.example", "publicStatusEnabled": true}}
	mustDo(t, e.s.nq.SaveTarget(web, []string{secPriv}))
	srv := httptest.NewServer(e.h)
	defer srv.Close()
	c, _, err := websocket.Dial(t.Context(), srv.URL+"/api/agent/ws", &websocket.DialOptions{HTTPHeader: http.Header{"Authorization": {"Bearer zzsecret-apikey-" + secPub}}})
	mustDo(t, err)
	defer c.CloseNow()
	c.SetReadLimit(4 << 20)
	say := func(typ, d string) {
		t.Helper()
		mustDo(t, c.Write(t.Context(), websocket.MessageText, fmt.Appendf(nil, `{"t":%q,"ts":%d,"d":%s}`, typ, time.Now().UnixMilli(), d)))
	}
	now := time.Now().Unix()
	res := func(id string, recv int) string {
		return fmt.Sprintf(`{"id":%q,"at":%d,"sent":4,"recv":%d,"avg":1.7e308,"min":1.7e308,"max":1.7e308}`, id, now, recv)
	}
	say("probe", fmt.Sprintf(`{"round":%d,"results":[%s,%s,%s,%s]}`, now, res(e.ids["tcp"], 4), res(tcp2.ID, 4), res(e.ids["tcpPrivate"], 4), res(web.ID, 0)))
	say("probe", fmt.Sprintf(`{"round":%d,"results":[%s]}`, now*100, res(tcp2.ID, 4)))
	say("stat", `{"cpu":{"multi":1.7e308,"single":[1.7e308,1.7e308]},"load":[1.7e308,1.7e308,1.7e308],"mem":{"virtual":{"usedPercent":1.7e308}},
		"disk":{"usedPercent":1.7e308},"diskSummary":{"usedPercent":1.7e308},"diskio":{"delta":{"iops":1.7e308,"await_ms":1.7e308}},"uptime":18446744073709551615}`)
	say("hello", `{"hostname":"`+strings.Repeat("x", 100000)+`"}`)
	say("nothing", `[]`)
	say("task_result", `{"id":"none","status":"done","result":{}}`)
	say("exec_result", `{"id":"none"}`)
	say("ping", "null")
	for { // 收到 pong：前面的都处理完了
		_, b, err := c.Read(t.Context())
		mustDo(t, err)
		if strings.Contains(string(b), `"pong"`) {
			break
		}
	}
	for _, u := range []string{"/api/allnode_status", "/stats/" + secPub + "/latest", "/api/stats/" + secPub + "/detail?range=1h", "/api/network-quality/nodes-overview?view=board&timeRange=1h",
		"/api/network-quality/nodes-overview?view=slots&timeRange=1h", "/api/network-quality/nodes-overview?timeRange=1h", "/api/monitor/data?node_id=" + secPub, "/api/service-status",
		"/api/admin/monitor/targets", "/api/admin/v1/servers/overview", "/api/admin/v1/servers/" + secPub + "/detail", "/api/admin/nodes/stats"} {
		for name, who := range map[string]func(*http.Request){"访客": nil, "管理员": e.asAdmin} {
			if strings.Contains(u, "admin") && who == nil {
				continue
			}
			if w := e.do("GET", u, "", who); !json.Valid(w.Body.Bytes()) {
				t.Errorf("%s 打开 %s 得到的不是完整的 JSON：%d %.80q", name, u, w.Code, w.Body)
			}
		}
	}
	if w := e.do("POST", "/api/monitor/batch-network-summary", `{"serverIds":["`+secPub+`"],"isp":true}`); !json.Valid(w.Body.Bytes()) {
		t.Errorf("首页的网络概况得到的不是完整的 JSON：%.80q", w.Body)
	}
	if n := count(t, e.s, `SELECT count(*) FROM nq_m WHERE ts>?`, now+3600); n != 0 {
		t.Errorf("时间离谱的结果写进去了 %d 行", n)
	}
	if n := count(t, e.s, `SELECT count(*) FROM nq_m WHERE sid=? AND tid=?`, secPub, e.ids["tcpPrivate"]); n != 0 {
		t.Error("没让这台测的线路，也收了它报的结果")
	}
	if n := count(t, e.s, `SELECT count(*) FROM nq_http WHERE tid=?`, web.ID); n != 0 {
		t.Error("没让这台测的网站，被它改了可用率")
	}
	if v := getNode(t, e.s, secPub); len(v.HostInfo) > 4096 {
		t.Errorf("超长的主机名原样存了下来：%d 字节", len(v.HostInfo))
	}
}

// 换数据库地址、切换数据库会把整个库搬到另一台机器上：和下载备份一样，要先再验证身份。
func TestSecDBSwitchReauth(t *testing.T) {
	e := newSecEnv(t, "public")
	if e.s.store.IsPG() {
		t.Skip("从 SQLite 切换出去的检查")
	}
	post := func(path, body string) string {
		w := e.do("POST", path, body, e.asAdmin)
		return strconv.Itoa(w.Code) + " " + w.Body.String()
	}
	const conf, to = `{"enabled":true,"host":"127.0.0.1","port":1,"database":"d","username":"u","password":"p"}`, `{"targetMode":"postgresql"}`
	if got := post("/admin/database-switch", to); !strings.Contains(got, "PG_NOT_CONFIGURED") {
		t.Errorf("没填过连接信息，直接说明就行，不用先验证身份：%s", got)
	}
	if got := post("/admin/postgresql-config", conf); !strings.Contains(got, "REAUTH_REQUIRED") || store.LoadDBConfig(e.dir).PG.Host != "" {
		t.Errorf("没再验证身份就换了数据库地址：%s", got)
	}
	mustDo(t, store.SaveDBConfig(e.dir, store.DBConfig{PG: store.PGConfig{Enabled: true, Host: "127.0.0.1", Port: 1, Database: "d", Username: "u", Password: "p"}}))
	if got := post("/admin/database-switch", to); !strings.Contains(got, "REAUTH_REQUIRED") {
		t.Errorf("没再验证身份就切换了数据库：%s", got)
	}
	if got := post("/admin/postgresql-config", conf); !strings.HasPrefix(got, "200") {
		t.Errorf("什么都没改，不用再验证：%s", got)
	}
	if got := post("/api/admin/v1/auth/reauth", `{"secret":"`+secPass+`"}`); !strings.HasPrefix(got, "200") {
		t.Fatalf("再验证：%s", got)
	}
	if got := post("/admin/database-switch", to); !strings.Contains(got, "PG_TEST_FAILED") {
		t.Errorf("验证过以后应该往下走（这里数据库连不上）：%s", got)
	}
}

// 换了服务器地址要重新填密码：保存着的密码不能发到新地址去。同一台服务器只改路径的不用。
func TestSecSavedPasswordStaysHome(t *testing.T) {
	e := newSecEnv(t, "public")
	got := make(chan string, 20)
	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, pass, _ := r.BasicAuth()
		got <- pass
		w.WriteHeader(201)
	}))
	defer other.Close()
	const k = "database_backups_storage.webdav."
	dav := func(body map[string]any) *httptest.ResponseRecorder {
		b, _ := json.Marshal(body)
		return e.do("POST", "/admin/setting", string(b), e.asAdmin)
	}
	if w := dav(map[string]any{k + "enabled": true, k + "base_url": other.URL}); w.Code != 400 || !strings.Contains(w.Body.String(), "PASSWORD_REQUIRED") {
		t.Errorf("WebDAV 换地址没填密码：%d %s", w.Code, w.Body)
	}
	if c := e.s.webdavCfg(); len(got) != 0 || c.BaseURL != "https://zzleak-dav.example" {
		t.Fatalf("保存的密码发到新地址去了：%q %+v", <-got, c)
	}
	moved := map[string]any{k + "enabled": true, k + "base_url": other.URL, k + "password": "new-pass"}
	if w := dav(moved); w.Code != 403 || !strings.Contains(w.Body.String(), "REAUTH_REQUIRED") || len(got) != 0 {
		t.Errorf("换备份地址要先再验证身份：%d %s", w.Code, w.Body)
	}
	if w := dav(map[string]any{k + "username": "someone-else"}); w.Code != 403 {
		t.Errorf("换成别人的账号也要再验证：%d %s", w.Code, w.Body)
	}
	if w := e.do("POST", "/api/admin/v1/auth/reauth", `{"secret":"`+secPass+`"}`, e.asAdmin); w.Code != 200 {
		t.Fatalf("再验证：%d %s", w.Code, w.Body)
	}
	if w := dav(moved); w.Code != 200 || len(got) == 0 || <-got != "new-pass" {
		t.Errorf("重新填了密码应该能保存：%d %s", w.Code, w.Body)
	}
	if w := dav(map[string]any{k + "base_url": other.URL + "/dav"}); w.Code != 200 {
		t.Errorf("同一台服务器只改路径不用重填：%d %s", w.Code, w.Body)
	}

	mustDo(t, store.SaveDBConfig(e.dir, store.DBConfig{PG: store.PGConfig{Host: "db.example", Port: 5432, Database: "d", Username: "u", Password: "zzsecret-pg"}}))
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	mustDo(t, err)
	defer ln.Close()
	hit := make(chan bool, 5)
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			hit <- true
			c.Close()
		}
	}()
	port := ln.Addr().(*net.TCPAddr).Port
	for _, test := range []bool{true, false} {
		b, _ := json.Marshal(map[string]any{"testOnly": test, "enabled": true, "host": "127.0.0.1", "port": port, "database": "d", "username": "u"})
		if w := e.do("POST", "/admin/postgresql-config", string(b), e.asAdmin); w.Code != 400 || !strings.Contains(w.Body.String(), "PASSWORD_REQUIRED") {
			t.Errorf("PostgreSQL 换主机没填密码（只测试 %v）：%d %s", test, w.Code, w.Body)
		}
	}
	if len(hit) != 0 || store.LoadDBConfig(e.dir).PG.Host != "db.example" {
		t.Error("没填密码就去连新主机了")
	}
}

// 偷到登录 Cookie 的人想猜出密码：换着假的来源地址也只有那几次机会；别的会话不受影响。
func TestSecReauthLimit(t *testing.T) {
	e := newSecEnv(t, "public")
	n := 0
	try := func(who store.Session, path, body string) int {
		return e.do("POST", path, body, func(r *http.Request) {
			n++
			r.RemoteAddr = "172.18.0.1:1"
			r.Header.Set("X-Forwarded-For", fmt.Sprintf("9.9.9.%d", n))
			secCookie(r, sessionCookie, who.ID)
			r.Header.Set("X-CSRF-Token", who.CSRF)
			r.Header.Set("Origin", "http://panel.example")
		}).Code
	}
	other := e.session("zzsecret-other-session", time.Hour, false)
	const p = "/api/admin/v1/auth/reauth"
	for i := range loginMax {
		if c := try(e.admin, p, `{"secret":"wrong"}`); c != 400 {
			t.Fatalf("第 %d 次输错：%d，应该是 400", i+1, c)
		}
	}
	for path, body := range map[string]string{p: `{"secret":"wrong"}`, "/admin/change-password": `{"currentPassword":"wrong","newPassword":"New-Pass-123"}`,
		"/api/admin/2fa/disable": `{"token":"000000"}`} {
		if c := try(e.admin, path, body); c != 429 {
			t.Errorf("次数用完后换个地址再试 %s：%d，应该是 429", path, c)
		}
	}
	if c := try(other, p, `{"secret":"`+secPass+`"}`); c != 200 {
		t.Errorf("别的会话不该受影响：%d", c)
	}
}

// 节点传回的升级、换地址、任务结果再大，也只留一小段：日志留在内存里，节点信息每次打开页面都要读。
func TestSecHugeResults(t *testing.T) {
	s := testServer(t)
	var out bytes.Buffer
	s.log = slog.New(slog.NewTextHandler(&out, nil))
	mustDo(t, s.store.SaveServer(&store.Server{SID: "a", Name: "A", Status: 1, GroupIDs: []string{"default"}}))
	_, err := s.store.DB.Exec(`INSERT INTO agent_tasks(id,sid,kind,params,status,source,created_at,started_at,expire_at) VALUES('t','a','tcping','{}','running','manual',?,?,?)`,
		time.Now().Unix(), time.Now().Unix(), time.Now().Unix()+60)
	mustDo(t, err)
	big := strings.Repeat("x", 2<<20)
	s.upgradeResult("a", mustJSON(protocol.UpgradeResult{ReqID: "r", From: big, To: big, Error: big}))
	s.rolloutResult("a", mustJSON(protocol.PanelSwitchResult{URL: "https://" + big, OK: true}))
	s.taskResult("a", mustJSON(protocol.AgentTaskResult{ID: "t", Status: "done", Result: mustJSON(big), Error: big}))
	if out.Len() > 4096 {
		t.Errorf("日志里记了 %d 字节", out.Len())
	}
	if v := getNode(t, s, "a"); len(v.HostInfo) > 4096 {
		t.Errorf("上报地址存了 %d 字节", len(v.HostInfo))
	}
	if k, err := s.getTask("t"); err != nil || k.Status != "failed" || len(k.Result) > 0 || len(k.Error) > 1000 {
		t.Errorf("太大的任务结果不该存下来：%v %v %d", err, k.Status, len(k.Result))
	}
}
