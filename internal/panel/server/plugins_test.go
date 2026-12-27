package server

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"nodelux/internal/panel/store"
)

// plugServer 带数据目录的面板；测试里的插件都不真的起 Node 进程。
func plugServer(t *testing.T) *Server {
	s := testServer(t)
	s.cfg.DataDir = t.TempDir()
	if err := os.MkdirAll(s.themeDir(), 0o755); err != nil {
		t.Fatal(err)
	}
	return s
}

func testPkg(ver string, dataVer int) pkgFS {
	return pkgFS{"index.js": []byte("module.exports={start(){},stop(){}}"), "manifest.json": []byte(fmt.Sprintf(
		`{"format":1,"type":"plugin","id":"nlx-t","name":"测试","description":"d","version":"%s","protocol":2,"main":"index.js","dataVersion":%d,
		"defaults":{"fresh":false,"upgrade":false},"permissions":["notify"],"contributes":{"notificationEvents":[{"key":"hi","title":"你好"}]}}`, ver, dataVer))}
}

func TestPluginReinstall(t *testing.T) {
	s := plugServer(t)
	p := s.plugins()
	set(t, s, settingPluginDevMode, true)
	install := func(ver string, dataVer int) *plugRec {
		t.Helper()
		r, _, err := p.install(testPkg(ver, dataVer), installOpts{source: "dev"})
		if err != nil {
			t.Fatal(err)
		}
		return r
	}
	rules := func() (n int) {
		for _, x := range s.loadRules() {
			if builtinKey(x) == "plugin:nlx-t" {
				n++
			}
		}
		return
	}
	// 损坏的插件留下的目录不挡安装
	if err := os.MkdirAll(filepath.Join(p.pkgDir("nlx-t"), "old"), 0o755); err != nil {
		t.Fatal(err)
	}
	if r := install("1.0.0", 3); r.DataVer != 3 {
		t.Errorf("没有数据时用清单里的数据版本，得到 %d", r.DataVer)
	}
	if _, err := os.Stat(filepath.Join(p.pkgDir("nlx-t"), "old")); err == nil {
		t.Error("残留的文件应该清掉")
	}
	if rules() != 1 {
		t.Errorf("装好后有 %d 条通知规则，应该是 1 条", rules())
	}
	// 只卸载、留着数据：规则一起删，重装时沿用原来的数据版本
	if _, err := s.store.DB.Exec(`INSERT INTO plugin_kv(plugin,coll,k,v,version,sid,bytes,updated_at) VALUES('nlx-t','c','k','1',1,'',1,1)`); err != nil {
		t.Fatal(err)
	}
	if err := p.uninstall("nlx-t", "keep"); err != nil {
		t.Fatal(err)
	}
	if rules() != 0 {
		t.Error("卸载后通知规则应该一起删掉")
	}
	if r := install("1.1.0", 4); r.DataVer != 3 {
		t.Errorf("重装后数据版本是 %d，应该沿用 3", r.DataVer)
	}
	// 目录坏了直接重装：看安装记录
	p.mu.Lock()
	delete(p.recs, "nlx-t")
	p.broken["nlx-t"] = "坏了"
	p.mu.Unlock()
	if r := install("1.1.0", 4); r.DataVer != 3 {
		t.Errorf("坏了重装后数据版本是 %d，应该沿用 3", r.DataVer)
	}
	// 连数据一起删：从头开始
	if err := p.uninstall("nlx-t", "delete"); err != nil {
		t.Fatal(err)
	}
	if v := p.keptDataVer("nlx-t"); v != 1 {
		t.Errorf("数据删了还记着版本 %d", v)
	}
}

func TestPluginLoadMissing(t *testing.T) {
	s := plugServer(t)
	p := s.plugins()
	for _, r := range []*plugRec{
		{ID: "nodelux-ddns", Version: "1.0.0", Source: "bundled", Enabled: true, Approved: []string{"storage"}, DataVer: 1},
		{ID: "nlx-t", Version: "1.0.0", Source: "dev", From: "upload", Enabled: true, DataVer: 2},
	} {
		if err := p.save(r); err != nil {
			t.Fatal(err)
		}
	}
	for _, id := range []string{"nlx-t", "gone"} {
		key := pluginRuleKey(id)
		if err := s.saveRule(newRule("插件："+id, "builtin", key+":builtin", map[string]any{}, map[string]any{"builtin": key}, map[string]any{}, map[string]any{}, defActions(), true)); err != nil {
			t.Fatal(err)
		}
	}
	p.load()
	if r := p.get("nodelux-ddns"); r == nil || !r.Enabled || len(r.Approved) != 1 || r.Version == "1.0.0" {
		t.Errorf("随附插件应该重新解压，开关和批准不变：%+v", r)
	}
	if _, err := os.Stat(filepath.Join(p.pkgDir("nodelux-ddns"), "manifest.json")); err != nil {
		t.Error("随附插件的文件没有解压出来：", err)
	}
	if !strings.Contains(p.broken["nlx-t"], "重新安装") {
		t.Errorf("第三方插件要提示重新安装：%q", p.broken["nlx-t"])
	}
	keys := map[string]bool{}
	for _, x := range s.loadRules() {
		keys[builtinKey(x)] = true
	}
	if !keys["plugin:nlx-t"] || keys["plugin:gone"] {
		t.Errorf("只清已经卸载的插件的规则：%v", keys)
	}
}

func TestPluginRetry(t *testing.T) {
	s := plugServer(t)
	p := s.plugins()
	r := &plugRec{ID: "x", Enabled: true, State: "failed", Failure: "start", m: &pmManifest{Name: "X"}}
	p.recs["x"] = r
	pp := &plugProc{id: "x", born: monoMs()}
	try := func(failure string) (bool, string) {
		r.Failure, r.Err = failure, "出错"
		return p.retryLater(pp, r), r.Err
	}
	if again, _ := try("start"); again {
		t.Error("刚开启就起不来的不自动重启")
	}
	for i, want := range []string{"10 秒后", "1 分钟后", "5 分钟后"} {
		if again, msg := try([]string{"exit", "start", "limit"}[i]); !again || !strings.Contains(msg, want) {
			t.Errorf("第 %d 次：%v %q，应该 %s自动重启", i+1, again, msg, want)
		}
	}
	if again, msg := try("exit"); again || !strings.Contains(msg, "仍失败") {
		t.Errorf("三次以后应该停下：%v %q", again, msg)
	}
	try("exit")
	pp.born = monoMs() - 11*60_000
	if _, msg := try("exit"); !strings.Contains(msg, "10 秒后") {
		t.Errorf("好好跑过十分钟要从头数：%q", msg)
	}
	p.mu.Lock()
	p.dropRetry("x")
	left := len(p.retries)
	p.mu.Unlock()
	if left != 0 {
		t.Error("有人处理后应该取消自动重启")
	}

	// 数据库的问题不停：几档都试过以后，一直按最后一档隔着试
	own := pp
	pp = &plugProc{id: "x", born: monoMs()}
	pp.again.Store(true)
	for i, want := range []string{"10 秒后", "1 分钟后", "5 分钟后", "5 分钟后", "5 分钟后", "5 分钟后"} {
		if again, msg := try("start"); !again || !strings.Contains(msg, want) {
			t.Errorf("数据库连不上，第 %d 次：%v %q，应该 %s自动重启", i+1, again, msg, want)
		}
	}
	// 数据库好了，这回是插件自己起不来：前面那些不算在它头上，从头数，三次以后照样停下
	pp = own
	pp.born = monoMs()
	for i, want := range []string{"10 秒后", "1 分钟后", "5 分钟后"} {
		if again, msg := try("start"); !again || !strings.Contains(msg, want) {
			t.Errorf("数据库好了以后插件自己起不来，第 %d 次：%v %q，应该 %s自动重启", i+1, again, msg, want)
		}
	}
	if again, msg := try("start"); again || !strings.Contains(msg, "自动重启 3 次仍失败") {
		t.Errorf("插件自己起不来，三次以后应该停下：%v %q", again, msg)
	}

	r.Enabled = false
	if again, _ := try("exit"); again {
		t.Error("已经停用的不自动重启")
	}
}

func TestPluginMCPGroups(t *testing.T) {
	s := plugServer(t)
	m := &pmManifest{ID: "x", Name: "X", Permissions: []string{"tools"}}
	obj := map[string]any{"type": "object"}
	m.Contributes.Tools = []pmTool{
		{Name: "x_read", Category: "read", Description: "d", InputSchema: obj},
		{Name: "x_write", Category: "write", DryRun: true, Description: "d", InputSchema: obj},
		{Name: "read_file", Category: "read", Description: "d", InputSchema: obj},
	}
	s.plugins().recs["x"] = &plugRec{ID: "x", State: "enabled", Err: "连不上，token=abcdef123456", m: m}
	names := func(g map[string]bool) string {
		b, _ := json.Marshal(s.mcpPluginTools(g))
		var out []string
		for _, n := range []string{"x_read", "x_write", "read_file"} {
			if strings.Contains(string(b), `"name":"`+n+`"`) {
				out = append(out, n)
			}
		}
		return strings.Join(out, ",")
	}
	if got := names(map[string]bool{"view": true}); got != "x_read" {
		t.Errorf("没开写入权限时列出 %s", got)
	}
	if got := names(map[string]bool{"view": true, "billing": true}); got != "x_read,x_write" {
		t.Errorf("和自带工具重名的不该列出：%s", got)
	}
	call := func(name string, g map[string]bool, args map[string]any) string {
		_, err := s.mcpCallOp(context.Background(), &mcpCaller{CredKey: "token:1", Groups: g}, name, args)
		if err == nil {
			return ""
		}
		return err.Error()
	}
	if got := call("x_write", map[string]bool{"view": true}, map[string]any{"dryRun": true}); !strings.Contains(got, "已拦截") {
		t.Errorf("没有权限时预览也要拦下：%q", got)
	}
	got := call("x_write", map[string]bool{"view": true, "billing": true}, nil)
	if strings.Contains(got, "已拦截") || strings.Contains(got, "abcdef123456") || !strings.Contains(got, "REDACTED") {
		t.Errorf("有权限时交给插件，出错文字里的令牌要打码：%q", got)
	}
}

func TestNetErrText(t *testing.T) {
	dial := &net.OpError{Op: "dial", Net: "tcp", Addr: &net.TCPAddr{IP: net.IPv4(203, 0, 113, 9), Port: 443}, Err: errors.New("connection refused")}
	for _, e := range []error{&url.Error{Op: "Get", URL: "https://api.example.com/bot123:abc/send", Err: dial},
		&url.Error{Op: "Get", URL: "https://api.example.com/", Err: &net.DNSError{Err: "no such host", Name: "api.example.com", Server: "10.0.0.2:53"}}} {
		if s := netErrText(e); s == "" || strings.Contains(s, "bot123") || strings.Contains(s, "203.0.113.9") || strings.Contains(s, "10.0.0.2") {
			t.Errorf("不该带出网址和 IP：%q", s)
		}
	}
}

// zipOf 按给的顺序打包：文件名、内容交替
func zipOf(t *testing.T, kv ...string) []byte {
	t.Helper()
	var b bytes.Buffer
	z := zip.NewWriter(&b)
	for i := 0; i < len(kv); i += 2 {
		w, err := z.Create(kv[i])
		if err != nil {
			t.Fatal(err)
		}
		_, _ = w.Write([]byte(kv[i+1]))
	}
	if err := z.Close(); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

const themeHTML = `<html><head></head><body><!--nlx:inject--></body></html>`

func themeManifestJSON(engine string) string {
	return `{"format":1,"type":"theme","id":"nlx-th","name":"T","version":"1.0.0","engines":{"nodelux":"` + engine + `"},
		"theme":{"schema":1,"sdk":1,"entry":"dist/index.html","pages":["home"],"settingsSchema":"s.json"}}`
}

func TestThemeInstall(t *testing.T) {
	s := plugServer(t)
	schema := `{"type":"object","properties":{"zeta":{"type":"string","format":"color","default":"#abc"},"alpha":{"type":"boolean"}}}`
	// 构建产物里带着同名文件、还排在前面，要认最外层的
	pkg := func(engine string) []byte {
		return zipOf(t, "dist/manifest.json", `{"name":"pwa"}`, "dist/theme.json", `{}`, "dist/index.html", themeHTML, "manifest.json", themeManifestJSON(engine), "s.json", schema)
	}
	if _, _, err := s.installTheme(pkg(">=99.0.0"), ""); err == nil || !strings.Contains(err.Error(), "99.0.0") {
		t.Errorf("要求更高面板版本的主题不能装：%v", err)
	}
	meta, act, err := s.installTheme(pkg(">=0.1.0"), "")
	if err != nil || act != "installed" || meta.SDK != 1 {
		t.Fatalf("%+v %s %v", meta, act, err)
	}
	b, _ := json.Marshal(s.themeSettingsView(meta))
	if i, j := strings.Index(string(b), `"zeta":{`), strings.Index(string(b), `"alpha":{`); i < 0 || j < i {
		t.Errorf("设置项要按作者写的顺序：%s", b)
	}
	if _, act, err = s.installTheme(pkg(">=0.1.0"), ""); err != nil || act != "updated" {
		t.Errorf("再装一次是更新：%s %v", act, err)
	}

	// 旧格式主题带着网页应用清单，仍按旧格式装
	old := zipOf(t, "o/manifest.json", `{"name":"pwa"}`, "o/theme.json", `{"id":"nlx-old","name":"O"}`, "o/index.html", "<html></html>")
	if meta, _, err := s.installTheme(old, ""); err != nil || meta.SDK != 0 || meta.ID != "nlx-old" {
		t.Errorf("%+v %v", meta, err)
	}

	// 卸载正在用的主题：先换回官方页面
	set(t, s, settingFrontTheme, frontTheme{Active: "nlx-th"})
	if s.activeTheme() != "nlx-th" {
		t.Fatal("主题没有启用")
	}
	if r := do(func(w http.ResponseWriter, r *http.Request) { s.deleteThemeHandler(w, r, "nlx-th") }, "DELETE", "/", ""); r["_status"] != 200 {
		t.Errorf("%v", r)
	}
	if s.chosenTheme() != "" || s.themeExists("nlx-th") {
		t.Error("卸载后应该换回官方页面，文件删掉")
	}

	// 正在用的主题文件不见了：列进「无法加载」
	set(t, s, settingFrontTheme, frontTheme{Active: "nlx-gone"})
	if _, broken := s.themeList(); len(broken) != 1 || !strings.Contains(fmt.Sprint(broken[0]), "THEME_MISSING") {
		t.Errorf("%v", broken)
	}
}

func TestColorFormat(t *testing.T) {
	for v, want := range map[string]bool{"#fff": true, "#2563eb": true, "#ffff": false, "red": false, "#12345g": false} {
		if formatOK("color", v) != want {
			t.Errorf("%s 应该是 %v", v, want)
		}
	}
}

// 停用的节点：列表里标出来，不算进流量和在线统计。
func TestPluginDisabledNodes(t *testing.T) {
	s := fullServer(t)
	p := s.plugins()
	saveNode(t, s, &store.Server{SID: "on", Status: 1})
	saveNode(t, s, &store.Server{SID: "off", Status: 0})
	sids := func(v any, err error) (out []string) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
		for _, x := range v.(map[string]any)["items"].([]any) {
			m := x.(map[string]any)
			s := fmt.Sprint(m["sid"])
			if m["disabled"] == true {
				s += "!"
			}
			out = append(out, s)
		}
		slices.Sort(out)
		return
	}
	if got := sids(p.nodesCall("nodes.list", map[string]any{})); !slices.Equal(got, []string{"off!", "on"}) {
		t.Errorf("节点列表 %v", got)
	}
	if got := sids(p.metricsTraffic(map[string]any{})); !slices.Equal(got, []string{"on"}) {
		t.Errorf("流量 %v", got)
	}
	if got := sids(p.metricsUptime(map[string]any{"from": 1.0, "to": 3600000.0})); !slices.Equal(got, []string{"on"}) {
		t.Errorf("在线统计 %v", got)
	}
}

// 启动数据：只能凭分享看的节点、仅管理员的页面、有没有在测的线路。
func TestThemeBoot(t *testing.T) {
	s := fullServer(t)
	saveNode(t, s, &store.Server{SID: "a", Status: 1})
	saveNode(t, s, &store.Server{SID: "b", Status: 1})
	share, _ := s.createShare("a", 3600, "")
	access := func(p string) string {
		r := httptest.NewRequest("GET", p, nil)
		r.AddCookie(&http.Cookie{Name: shareCookieName("a"), Value: share.Token})
		return s.sharedOnly(r)
	}
	setPersonalization(t, s, map[string]any{})
	if got := access("/stats/a/"); got != "" {
		t.Errorf("详情本来就对访客开放，不算分享访问：%s", got)
	}
	if d := s.deniedPages(false); len(d) != 0 {
		t.Errorf("默认没有打不开的页面：%v", d)
	}
	setPersonalization(t, s, map[string]any{"nodeDetail": map[string]any{"guestVisible": false},
		"navigation": map[string]any{"public": map[string]any{"items": map[string]any{"network-quality": "admin", "service-status": "hidden"}}}})
	for p, want := range map[string]string{"/stats/a/": "a", "/api/public/bootstrap?sid=a": "a", "/stats/b/": "", "/": ""} {
		if got := access(p); got != want {
			t.Errorf("只分享了 a，打开 %s：%q，应该是 %q", p, got, want)
		}
	}
	if d := s.deniedPages(false); !slices.Equal(d, []string{"network-quality"}) || len(s.deniedPages(true)) != 0 {
		t.Errorf("只有网络质量页访客打不开，管理员都能开：%v", d)
	}
	has := func(admin bool) any {
		home := map[string]any{}
		s.applyBootHome(home, map[string]any{}, admin)
		return home["networkHasTargets"]
	}
	if has(true) != false {
		t.Error("还没有监测目标")
	}
	do(s.apiTargetCreate, "POST", "/", `{"name":"电信","host":"example.com","port":80,"test_type":"tcping"}`)
	if has(true) != true || has(false) != true {
		t.Error("有节点在测的目标")
	}
}

// 首页回程线路的候选：访客也看得到，只能出现内置目标的名字，不能带出自己加的目标的名字和地址。
func TestRouteCandidates(t *testing.T) {
	s := fullServer(t)
	now := time.Now().Unix()
	for i, x := range [][2]string{{"my-ct-box.example.com", "家里 电信"}, {"203.0.113.9", "电信 203.0.113.9"}} {
		if _, err := s.store.DB.Exec(`INSERT INTO mtr_snapshots(`+snapCols+`) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
			fmt.Sprint("m", i), "a", fmt.Sprint("k", i), x[0], x[1], "ipv4", "schedule", "", "", 1, 10.0, 0.0, "", `[{"host":"59.43.1.1","asn":"AS4809"}]`, now); err != nil {
			t.Fatal(err)
		}
	}
	rt := mm(s.ispRoute(&ispCfg{}, "a", "telecom"))
	list, _ := rt["candidates"].([]map[string]any)
	if len(list) != 2 || rt["label"] != "CN2 GIA" {
		t.Fatalf("应该识别出两条线路：%v", rt)
	}
	for _, c := range list {
		if c["targetName"] != "电信线路" || c["tag"] != "cn2-gia" {
			t.Errorf("候选线路：%v", c)
		}
	}
	if raw, _ := json.Marshal(rt); strings.Contains(string(raw), "example.com") || strings.Contains(string(raw), "203.0.113.9") || strings.Contains(string(raw), "家里") {
		t.Errorf("不能带出目标地址和自己起的名字：%s", raw)
	}
}

func TestPluginFlagsPush(t *testing.T) {
	s := testServer(t)
	sub := s.hub.Subscribe(false)
	for i := 0; i < 10; i++ { // 数据帧堵着也收得到
		s.hub.Broadcast([]byte("{}"), nil)
	}
	set(t, s, settingPlugins, map[string]bool{"local-vault": true})
	s.pushPluginFlags()
	select {
	case f := <-sub.Events:
		var m struct {
			Type string          `json:"type"`
			Data map[string]bool `json:"data"`
		}
		if json.Unmarshal(f, &m) != nil || m.Type != "plugins_change" || !m.Data["local-vault"] || !m.Data["streaming-unlock"] {
			t.Errorf("收到的通知：%s", f)
		}
	default:
		t.Error("页面应该收到插件开关变化")
	}
}
