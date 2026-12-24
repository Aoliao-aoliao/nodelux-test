package server

// 安全测试共用的环境：和正式面板一样用 New + Handler 起一个完整的服务（带全部拦截层），
// 里面放三台节点（公开 / 私有 / 停用）和一批带标记的内容。标记以 zzleak 开头的，访客在任何地方都不该看到；
// 以 zzsecret 开头的是密钥，连演示站的只读会话也不该看到。

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"slices"
	"sort"
	"strings"
	"testing"
	"time"

	"nodelux/internal/panel/geo"
	"nodelux/internal/panel/hub"
	"nodelux/internal/panel/logs"
	"nodelux/internal/panel/metrics"
	"nodelux/internal/panel/nq"
	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

const (
	secPub  = "pubnode001" // 公开节点
	secPriv = "prvnode002" // 私有节点
	secOff  = "offnode003" // 停用节点

	secPhrase = "zzsecret-passphrase"
	secPass   = "Zzsecret-Admin-Pass1"
)

type secEnv struct {
	t       testing.TB
	s       *Server
	h       http.Handler
	dir     string
	admin   store.Session // 管理员会话（ID 是 Cookie 里的原文）
	ids     map[string]string
	counted bool // PostgreSQL：数改动的触发器挂好了
}

// newSecEnv 起一个完整的面板；mode 是访问模式（public / passphrase / private）。
func newSecEnv(t testing.TB, mode string) *secEnv {
	t.Helper()
	dir := t.TempDir()
	st, err := store.Open(dir)
	mustDo(t, err)
	ls := logs.New(dir) // 和正式面板一样接好日志，才查得出日志里有没有密钥
	log := slog.New(logs.NewHandler(slog.NewTextHandler(io.Discard, nil), ls))
	rec, err := metrics.New(st.DB, log)
	mustDo(t, err)
	eng, err := nq.New(st.DB, log)
	mustDo(t, err)
	secResetGlobals()
	t.Cleanup(secResetGlobals)
	s, err := New(Config{DataDir: dir}, st, hub.New(), geo.New(dir, log), rec, eng, log)
	mustDo(t, err)
	s.SetLogs(ls)
	e := &secEnv{t: t, s: s, dir: dir, ids: map[string]string{}}
	e.seed(mode)
	e.h = s.Handler()
	time.Sleep(50 * time.Millisecond) // 等启动时顺带写库的后台动作做完
	return e
}

// secResetGlobals 清掉包里按进程共用的缓存，几个测试先后起面板时互不影响。
func secResetGlobals() {
	dropAccessCache()
	nodeIPs.Lock()
	nodeIPs.loaded, nodeIPs.m = false, nil
	nodeIPs.Unlock()
	reauthMu.Lock()
	clear(reauthMap)
	reauthMu.Unlock()
	oauthMu.Lock()
	clear(oauthRegs)
	oauthMu.Unlock()
	persMu.Lock()
	persCache = nil
	persMu.Unlock()
	applyCSP(cspConf{})
	h := httpSec{}
	httpSecCur.Store(&h)
}

func (e *secEnv) session(id string, ttl time.Duration, demo bool) store.Session {
	e.t.Helper()
	now := time.Now()
	v := store.Session{ID: id, CSRF: "zzsecret-csrf-" + id, CreatedAt: now.Unix(), ExpiresAt: now.Add(ttl).Unix(), Demo: demo}
	mustDo(e.t, e.s.store.CreateSession(v, "203.0.113.9", "zzleak-ua"))
	return v
}

func (e *secEnv) exec(q string, args ...any) {
	e.t.Helper()
	if _, err := e.s.store.DB.Exec(q, args...); err != nil {
		e.t.Fatalf("%s：%v", q, err)
	}
}

func (e *secEnv) set(k string, v any) {
	e.t.Helper()
	mustDo(e.t, e.s.store.SetSetting(k, v))
}

func (e *secEnv) seed(mode string) {
	t, s := e.t, e.s
	now := time.Now().Unix()
	mustDo(t, s.saveAdminAuth(&AdminAuth{PasswordHash: hashPassword(secPass), UpdatedAt: now}))
	e.admin = e.session("zzsecret-admin-session", time.Hour, false)

	// 分组、商家、节点
	gOpen, err := s.store.AddGroup("公开分组")
	mustDo(t, err)
	gPriv, err := s.store.AddGroup("zzleak-private-group")
	mustDo(t, err)
	mid, err := s.store.AddMerchant(store.Merchant{Name: "zzleak-merchant", AdminURL: "https://zzleak-merchant-admin.example", AffURL: "https://zzleak-merchant-aff.example"})
	mustDo(t, err)
	e.ids["group"], e.ids["merchant"] = gOpen.ID, fmt.Sprint(mid)
	for i, x := range []struct {
		sid, name, gid string
		status         int
	}{{secPub, "公开节点", gOpen.ID, 1}, {secPriv, "zzleak-private-node", gPriv.ID, 2}, {secOff, "zzleak-disabled-node", gPriv.ID, 0}} {
		tag := "公开标签"
		if x.status != 1 {
			tag = "zzleak-tag-" + x.sid
		}
		v := &store.Server{SID: x.sid, Name: x.name, Status: x.status, GroupIDs: []string{x.gid}, APIKey: "zzsecret-apikey-" + x.sid, Platform: "unix",
			Tags:  []store.Tag{{ID: "t" + x.sid, Name: tag, Color: "blue"}},
			Notes: "zzleak-notes-" + x.sid, Host: fmt.Sprintf("198.51.100.%d", 71+i), IPv6: fmt.Sprintf("2001:db8:77::%d", 1+i), AgentVersion: protocol.Version,
			TrafficLimit: 1 << 40, TrafficReset: 1, ExpireTime: now + 30*86400, CreatedAt: now - 40*86400,
			HostInfo: json.RawMessage(`{"hostname":"zzleak-hostname","os":"linux","arch":"amd64","platform":"debian","platformVersion":"13","kernel":"zzleak-kernel","features":["upgrade","exec"],"panel":"https://zzleak-panel.example"}`)}
		v.SetData("ssh", map[string]any{"host": fmt.Sprintf("198.51.100.%d", 81+i), "port": 22071, "username": "zzleak-sshuser", "landed_ip": "198.51.100.99"})
		v.SetData("billing", map[string]any{"price": 987.65, "currency": "USD", "cycle": "yearly", "merchantId": mid, "status": "confirmed", "note": "zzleak-billing-note"})
		v.SetData("discovery", map[string]any{"state": "approved", "hostname": "zzleak-hostname", "ip": "198.51.100.98", "system": "zzleak-system"})
		v.SetData("device", "zzleaknic0")
		mustDo(t, s.store.SaveServer(v))
		s.hub.Update(x.sid, secStat(), 2000)
		st := secStat()
		s.metrics.Add(x.sid, &st, time.Now())
		e.exec(`INSERT INTO node_public_ip(sid,ipv4,ipv6,updated_at) VALUES(?,?,?,?)`, x.sid, "198.51.100.97", "2001:db8:77::97", now)
		enc, err := s.seal("zzsecret-ssh-password")
		mustDo(t, err)
		e.exec(`INSERT INTO ssh_credentials(sid,password,private_key,passphrase,target,updated_at) VALUES(?,?,?,?,?,?)`, x.sid, enc, "", "", targetKey(fmt.Sprintf("198.51.100.%d", 81+i), 22071, "zzleak-sshuser"), now)
		e.exec(`INSERT INTO mtr_snapshots(id,sid,target_host,target_key,address,family,trigger_type,hops,created_at) VALUES(?,?,?,?,?,?,?,?,?)`, "mtr-"+x.sid, x.sid,
			"zzleak-mtr-target.example", "zzleak-mtr-target.example|auto", "198.51.100.96", "ipv4", "schedule", `[{"hop":1,"host":"198.51.100.95","sent":10,"recv":10}]`, now)
	}

	// 监控目标：公开的 TCP；只给私有节点用的 TCP；没有公开的 HTTP；公开的 HTTP
	reg := &nq.Region{Name: "公开地区"}
	mustDo(t, s.nq.SaveRegion(reg))
	hidden := &nq.Region{Name: "zzleak-region"}
	mustDo(t, s.nq.SaveRegion(hidden))
	for _, x := range []struct {
		key  string
		t    *nq.Target
		sids []string
	}{
		{"tcp", &nq.Target{Name: "公开线路", RegionID: reg.ID, Host: "zzleak-target-host.example", Port: 443, TestType: "tcping", Mode: "all"}, nil},
		{"tcpPrivate", &nq.Target{Name: "zzleak-private-line", RegionID: hidden.ID, Host: "zzleak-target2.example", Port: 443, TestType: "tcping", Mode: "specific"}, []string{secPriv}},
		{"httpHidden", &nq.Target{Name: "zzleak-http-monitor", Description: "zzleak-http-desc", RegionID: hidden.ID, TestType: "http", Mode: "all",
			ProbeConfig: map[string]any{"url": "https://zzleak-http-url.example/zzsecret-path", "method": "GET", "headers": map[string]any{"X-Key": "zzsecret-header"}}}, nil},
		{"httpOpen", &nq.Target{Name: "公开网站", RegionID: reg.ID, TestType: "http", Mode: "all",
			ProbeConfig: map[string]any{"url": "https://zzleak-open-url.example/zzsecret-path2", "method": "GET", "publicStatusEnabled": true}}, nil},
	} {
		mustDo(t, s.nq.SaveTarget(x.t, x.sids))
		e.ids[x.key] = x.t.ID
		e.ids[x.key+"Key"] = s.nq.Target(x.t.ID).PublicStatusKey
	}
	e.ids["region"] = reg.ID
	ms := 12.5
	for _, sid := range []string{secPub, secPriv, secOff} {
		var rs []protocol.ProbeResult
		for _, k := range []string{"tcp", "tcpPrivate", "httpHidden", "httpOpen"} {
			rs = append(rs, protocol.ProbeResult{ID: e.ids[k], At: now - 30, Sent: 4, Recv: 4, Avg: &ms, Min: &ms, Max: &ms, StatusCode: 200, Address: "198.51.100.94", Error: "zzleak-probe-error"})
		}
		s.nq.Ingest(sid, protocol.ProbeReport{Round: now - 30, Results: rs}, false)
	}

	// 各处的密钥
	e.set(keyTG, map[string]any{"enabled": false, "token": "zzsecret-tg-token", "chatIds": []string{"zzleak-chat"}})
	e.set(keyEmail, map[string]any{"enabled": false, "host": "zzleak-smtp.example", "auth_user": "zzleak-smtp-user", "auth_pass": "zzsecret-smtp-pass", "from_address": "zzleak@mail.example", "default_to": []string{"zzleak-to@mail.example"}})
	e.set(keyWebhooks, []map[string]any{{"id": "w1", "name": "zzleak-webhook", "url": "https://zzleak-hook.example/zzsecret-hook", "enabled": false}})
	e.set(settingGitHub, githubConf{ClientID: "zzleak-gh-client", ClientSecret: "zzsecret-gh-secret"})
	e.set("backup.webdav", webdavConfig{Enabled: false, BaseURL: "https://zzleak-dav.example", Username: "zzleak-dav-user", Password: "zzsecret-dav-pass"})
	e.set("sched.tasks", []map[string]any{{"id": "task1", "name": "zzleak-task", "enabled": false, "type": "node_script", "cronExpr": "0 3 * * *", "params": map[string]any{"script": "echo zzsecret-script", "sids": []string{secPriv}}}})
	e.set(settingMCP, map[string]any{"enabled": true})
	e.set(settingMCPTokens, []mcpToken{
		{ID: "mcpro", Name: "zzleak-mcp-readonly", Hash: mcpHash(mcpTokenPrefix + "readonly"), CreatedAt: now * 1000, ToolGroups: map[string]bool{}},
		{ID: "mcpold", Name: "zzleak-mcp-idle", Hash: mcpHash(mcpTokenPrefix + "idle"), CreatedAt: (now - 400*86400) * 1000}})
	e.exec(`INSERT INTO notify_events(id,phase,severity,title,body,node,created_at) VALUES('ev1','notice','warning','zzleak-event-title','zzleak-event-body','zzleak-private-node',?)`, now)
	s.audit(nil, "zzleak_audit", map[string]any{"detail": "zzleak-audit"})
	e.exec(`INSERT INTO ssh_scripts(name,content,created_at,updated_at) VALUES('zzleak-script-name','echo zzsecret-script-body',?,?)`, now, now)

	// 接收入口：地址里带着密钥
	in := &inboundEP{ID: "in1", Name: "zzleak-inbound", Kind: "webhook", Source: "json", TokenHash: inboundHash("zzsecret-inbound-token"), Created: now, Updated: now}
	in.TokenEnc, err = s.seal("zzsecret-inbound-token")
	mustDo(t, err)
	mustDo(t, s.inboundSave(in))

	// 分享链接、临时访问令牌
	sh, msg := s.createShare(secPub, 3600, "zzleak-share-remark")
	if msg != "" {
		t.Fatal(msg)
	}
	site, msg := s.createShare(siteSID, 3600, "zzleak-site-remark")
	if msg != "" {
		t.Fatal(msg)
	}
	e.ids["share"], e.ids["shareToken"], e.ids["site"], e.ids["siteToken"] = sh.ID, sh.Token, site.ID, site.Token

	sealed, err := s.seal(secPhrase)
	mustDo(t, err)
	c := s.accessConf()
	c.Mode, c.Passphrase = mode, sealed
	mustDo(t, s.saveAccess(c))
}

// keep 记下现在数据库里的每一行；返回的函数把后来被删掉的补回来，改过的不动。
func (e *secEnv) keep() func() {
	e.t.Helper()
	type row struct {
		q string
		v []any
	}
	db := e.s.store.DB
	var tables []string
	rows, err := db.Query(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`)
	mustDo(e.t, err)
	for rows.Next() {
		var n string
		mustDo(e.t, rows.Scan(&n))
		tables = append(tables, n)
	}
	rows.Close()
	var all []row
	for _, n := range tables {
		rows, err := db.Query(`SELECT * FROM "` + n + `"`)
		mustDo(e.t, err)
		cols, err := rows.Columns()
		mustDo(e.t, err)
		q := `INSERT OR IGNORE INTO "` + n + `"("` + strings.Join(cols, `","`) + `") VALUES(?` + strings.Repeat(",?", len(cols)-1) + `)`
		for rows.Next() {
			v, p := make([]any, len(cols)), make([]any, len(cols))
			for i := range v {
				p[i] = &v[i]
			}
			mustDo(e.t, rows.Scan(p...))
			all = append(all, row{q, v})
		}
		rows.Close()
	}
	targets := e.s.nq.Targets()
	if len(all) < 30 || len(targets) < 4 {
		e.t.Fatalf("只记下 %d 行、%d 个监控目标，准备的数据不对", len(all), len(targets))
	}
	return func() {
		if tx, err := db.Begin(); err == nil {
			for _, r := range all {
				_, _ = tx.Exec(r.q, r.v...)
			}
			_ = tx.Commit()
		}
		for _, x := range targets { // 这几样在内存里也有一份
			c := *x
			_ = e.s.nq.SaveTarget(&c, nil)
		}
	}
}

// secStat 探针上报的一份数据，能带文字的地方都放了标记。
func secStat() protocol.Stat {
	st := protocol.Stat{Version: protocol.Version}
	st.Host = protocol.Host{Hostname: "zzleak-hostname", OS: "linux", Platform: "debian", PlatformVersion: "13", KernelVersion: "zzleak-kernel", KernelArch: "x86_64", Uptime: 86400, BootTime: 1700000000}
	st.CPU = protocol.CPU{Multi: 0.2, Single: []float64{0.2}, Model: "Test CPU", Cores: 1}
	st.Mem.Virtual = protocol.MemInfo{Used: 1 << 30, Total: 2 << 30, UsedPercent: 50, Available: 1 << 30}
	st.Net.Total = protocol.InOut{In: 1 << 30, Out: 1 << 30}
	st.Net.Devices = map[string]protocol.NetDevice{"zzleaknic0": {}}
	st.Net.DeviceSelection = &protocol.DeviceSelection{Source: "auto", Selected: "zzleaknic0"}
	st.DisksDisplay = []protocol.DiskDisplay{{Device: "/dev/zzleakdisk", Mount: "/open-mount", FSType: "ext4", Total: 100, Used: 50, Free: 50, Percent: 50,
		Raw: &protocol.DiskItem{Device: "/dev/zzleakdisk", Mount: "/open-mount"}}}
	return st
}

// ---------- 路由表 ----------

// secPatterns 取出这个服务登记过的全部路由。net/http 没有公开的办法列出来，只能读它的内部字段；
// 标准库改了结构读不出来时直接报错，不会悄悄漏掉。
func secPatterns(t *testing.T, m *http.ServeMux) []string {
	t.Helper()
	var out []string
	var walk func(n reflect.Value)
	walk = func(n reflect.Value) {
		if n.Kind() == reflect.Pointer {
			if n.IsNil() {
				return
			}
			n = n.Elem()
		}
		if p := n.FieldByName("pattern"); !p.IsNil() {
			out = append(out, p.Elem().FieldByName("str").String())
		}
		ch := n.FieldByName("children")
		if s := ch.FieldByName("s"); s.Kind() == reflect.Slice {
			for i := range s.Len() {
				walk(s.Index(i).FieldByName("value"))
			}
		}
		for it := ch.FieldByName("m").MapRange(); it.Next(); {
			walk(it.Value())
		}
		walk(n.FieldByName("multiChild"))
		walk(n.FieldByName("emptyChild"))
	}
	walk(reflect.ValueOf(m).Elem().FieldByName("tree"))
	if len(out) < 400 {
		t.Fatalf("只读到 %d 个路由，路由表的读法要跟着标准库改", len(out))
	}
	sort.Strings(out)
	return slices.Compact(out)
}

// secSplit 把 "GET /a/{b}" 拆成方法和路径；没写方法的路由，常见方法都要试。
func secSplit(p string) (methods []string, path string) {
	if m, rest, okC := strings.Cut(p, " "); okC {
		return []string{m}, strings.TrimSpace(rest)
	}
	return []string{"GET", "POST", "PUT", "PATCH", "DELETE"}, p
}

var secWild = regexp.MustCompile(`\{([A-Za-z0-9_]+)(\.\.\.)?\}`)

// secURL 把路由里的占位符换成能用的值。
func (e *secEnv) secURL(path string) string {
	path = strings.TrimSuffix(path, "{$}")
	return secWild.ReplaceAllStringFunc(path, func(w string) string {
		switch k := strings.Trim(w, "{}."); k {
		case "sid":
			return secPub
		case "id":
			switch {
			case strings.Contains(path, "/monitor/targets/"), strings.Contains(path, "/network-quality/target/"):
				return e.ids["tcp"]
			case strings.Contains(path, "/monitor/regions/"):
				return e.ids["region"]
			case strings.Contains(path, "groups/"):
				return e.ids["group"]
			case strings.Contains(path, "merchants/"):
				return e.ids["merchant"]
			case strings.Contains(path, "share-tokens/"):
				return e.ids["share"]
			case strings.Contains(path, "/webhook/config/"):
				return "w1"
			case strings.Contains(path, "/inbound/endpoints/"):
				return "in1"
			}
			return "1"
		case "key":
			if strings.Contains(path, "service-status") {
				return e.ids["httpOpenKey"]
			}
			return "k1"
		case "page":
			return "dashboard"
		case "rest", "file", "name", "p":
			return "zz.txt"
		case "method":
			return "totp"
		case "kind":
			return "tokens"
		case "type":
			return "plugin"
		default:
			return "1"
		}
	})
}

// ---------- 请求 ----------

type secWho struct {
	name string
	set  func(r *http.Request)
}

func secCookie(r *http.Request, k, v string) { r.AddCookie(&http.Cookie{Name: k, Value: v}) }

func (e *secEnv) do(method, url, body string, set ...func(r *http.Request)) (w *httptest.ResponseRecorder) {
	e.t.Helper()
	var rd io.Reader
	if body != "" {
		rd = strings.NewReader(body)
	}
	ctx, cancel := context.WithTimeout(e.t.Context(), 8*time.Second) // 一直推送的接口到点断开
	defer cancel()
	r := httptest.NewRequestWithContext(ctx, method, url, rd)
	r.Host = "panel.example"
	r.RemoteAddr = "203.0.113.50:40000"
	if body != "" {
		r.Header.Set("Content-Type", "application/json")
	}
	for _, f := range set {
		if f != nil {
			f(r)
		}
	}
	w = httptest.NewRecorder()
	defer func() {
		if x := recover(); x != nil && x != http.ErrAbortHandler {
			e.t.Errorf("%s %s 让面板崩溃：%v", method, url, x)
		}
	}()
	e.h.ServeHTTP(w, r)
	return w
}

func (e *secEnv) asAdmin(r *http.Request) {
	secCookie(r, sessionCookie, e.admin.ID)
	r.Header.Set("X-CSRF-Token", e.admin.CSRF)
	r.Header.Set("Origin", "http://panel.example")
}

// ---------- 有没有改数据 ----------

// dbChanges 到现在一共改了多少行。SQLite 自己会数（面板只用一个连接，所以数得准）；PostgreSQL 给每张表挂一个触发器来数。
func (e *secEnv) dbChanges() (n int64) {
	q := `SELECT total_changes()`
	if e.s.store.IsPG() {
		q = `SELECT last_value FROM sec_changes`
		if !e.counted {
			e.counted = true
			e.exec(`CREATE SEQUENCE sec_changes`)
			e.exec(`CREATE FUNCTION sec_count() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN PERFORM nextval(''sec_changes''); RETURN NULL; END'`)
			e.exec(`SELECT nextval('sec_changes')`) // 用过一次以后 last_value 才跟着变
			for _, n := range e.tables() {
				e.exec(`CREATE TRIGGER sec_count AFTER INSERT OR UPDATE OR DELETE ON "` + n + `" FOR EACH ROW EXECUTE FUNCTION sec_count()`)
			}
		}
	}
	mustDo(e.t, e.s.store.DB.QueryRow(q).Scan(&n))
	return
}

func (e *secEnv) tables() (names []string) {
	q := `SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`
	if e.s.store.IsPG() {
		q = `SELECT tablename FROM pg_tables WHERE schemaname=current_schema()`
	}
	rows, err := e.s.store.DB.Query(q)
	mustDo(e.t, err)
	defer rows.Close()
	for rows.Next() {
		var n string
		mustDo(e.t, rows.Scan(&n))
		names = append(names, n)
	}
	return
}

// tableSums 每张表内容的指纹，用来说明改的是哪张表；写了表名就只看那几张。
func (e *secEnv) tableSums(names ...string) map[string]string {
	if len(names) == 0 {
		names = e.tables()
	}
	out := map[string]string{}
	for _, n := range names {
		rs, err := e.s.store.DB.Query(`SELECT * FROM "` + n + `"`)
		mustDo(e.t, err)
		cols, _ := rs.Columns()
		var list []string // PostgreSQL 改过的行会换位置，排好序再算
		for rs.Next() {
			vals := make([]any, len(cols))
			ptr := make([]any, len(cols))
			for i := range vals {
				ptr[i] = &vals[i]
			}
			mustDo(e.t, rs.Scan(ptr...))
			list = append(list, fmt.Sprintln(vals...))
		}
		rs.Close()
		sort.Strings(list)
		h := sha256.Sum256([]byte(strings.Join(list, "")))
		out[n] = hex.EncodeToString(h[:])
	}
	return out
}

func secDiff(a, b map[string]string) (out []string) {
	for k, v := range b {
		if a[k] != v {
			out = append(out, k)
		}
	}
	for k := range a {
		if _, has := b[k]; !has {
			out = append(out, k)
		}
	}
	sort.Strings(out)
	return
}

// files 数据目录里的文件（数据库自己的文件、日志除外）。
func (e *secEnv) files() map[string]string {
	out := map[string]string{}
	_ = filepath.WalkDir(e.dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		rel, _ := filepath.Rel(e.dir, p)
		if strings.HasPrefix(rel, "nodelux.db") || strings.HasPrefix(rel, "logs") {
			return nil
		}
		if b, err := os.ReadFile(p); err == nil {
			h := sha256.Sum256(b)
			out[rel] = hex.EncodeToString(h[:])
		}
		return nil
	})
	return out
}

// secMarks 回复里出现的标记。
var secMarkRe = regexp.MustCompile(`(?i)zz(?:leak|secret)[A-Za-z0-9_./-]*|198\.51\.100\.\d+|2001:db8:77::[0-9a-f]*`)

func secMarks(body, only string) []string {
	var out []string
	for _, m := range secMarkRe.FindAllString(body, -1) {
		if only != "" && !strings.HasPrefix(strings.ToLower(m), only) {
			continue
		}
		if !slices.Contains(out, m) {
			out = append(out, m)
		}
	}
	sort.Strings(out)
	return out
}
