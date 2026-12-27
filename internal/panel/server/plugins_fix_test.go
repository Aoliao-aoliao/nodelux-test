package server

// 插件、主题：隐藏文件不给下载；更新没成时数据和旧版都要回来；没存进去、没删成要照实说；没读到不能当成没有。

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"nodelux/internal/panel/store"
)

// plugMux 插件、主题的全部接口，不经过登录检查。
func plugMux(s *Server) http.HandlerFunc {
	mux := http.NewServeMux()
	s.pluginThemeRoutes(mux, func(p string, h http.HandlerFunc) { mux.HandleFunc(p, h) })
	return mux.ServeHTTP
}

// 主题包里的文件名带控制字符（\x00、换行这类）：新格式的包直接拒绝并说明原因，旧格式的包跳过这个文件。
// 以前要到写文件那一步才出错，或者真的装进来一个名字带换行的文件。
func TestPackageOddNames(t *testing.T) {
	s := plugServer(t)
	set(t, s, settingPluginDevMode, true)
	for _, bad := range []string{"dist/a\x00b.js", "dist/a\nb.js", "\x7fx"} {
		_, _, err := s.installTheme(zipOf(t, "manifest.json", themeManifestJSON(">=0.1.0"), "s.json", `{"type":"object","properties":{}}`,
			"dist/index.html", themeHTML, bad, "1"), "")
		if err == nil || !strings.Contains(err.Error(), "不安全的路径") || oddName(err.Error()) {
			t.Errorf("%q 应该被拒绝，提示里不带控制字符：%v", bad, err)
		}
	}
	_, _, err := s.installTheme(zipOf(t, "theme.json", `{"id":"nlx-old","name":"O"}`, "index.html", "<html></html>", "a\x00b", "1", "c\nd.js", "1", "ok.js", "1"), "")
	mustDo(t, err)
	dir := filepath.Join(s.themeDir(), "nlx-old")
	list, err := os.ReadDir(dir)
	mustDo(t, err)
	for _, e := range list {
		if oddName(e.Name()) {
			t.Errorf("不该装进来：%q", e.Name())
		}
	}
	if _, err := os.Stat(filepath.Join(dir, "ok.js")); err != nil {
		t.Errorf("正常的文件要装进来：%v", err)
	}
}

// .git、.vscode 这类隐藏文件夹：装主题时不带进来，以前装进来的也不给下载；子文件夹里的 index.html 要能直接打开。
func TestPackageHiddenFiles(t *testing.T) {
	s := plugServer(t)
	set(t, s, settingPluginDevMode, true)
	const page = "<html>子页面</html>"
	_, _, err := s.installTheme(zipOf(t, "theme.json", `{"id":"nlx-old","name":"O"}`, "index.html", "<html></html>", "sub/index.html", page,
		".git/config", "token", "a/.vscode/x.json", "token"), "")
	mustDo(t, err)
	meta, _, err := s.installTheme(zipOf(t, "manifest.json", themeManifestJSON(">=0.1.0"), "s.json", `{"type":"object","properties":{}}`,
		"dist/index.html", themeHTML, "dist/sub/index.html", page, "dist/a/.git/config", "token"), "")
	mustDo(t, err)
	for _, f := range []string{"nlx-old/.git/config", "nlx-old/a/.vscode/x.json", "nlx-th/dist/a/.git/config"} {
		f = filepath.Join(s.themeDir(), filepath.FromSlash(f))
		if _, err := os.Stat(f); err == nil {
			t.Errorf("不该装进来：%s", f)
		}
		mustDo(t, os.MkdirAll(filepath.Dir(f), 0o755)) // 以前装的主题里还留着
		mustDo(t, os.WriteFile(f, []byte("token"), 0o644))
	}
	files := testPkg("1.0.0", 1)
	files["ui/index.html"], files["ui/a/.git/config"] = []byte(page), []byte("token")
	rec, _, err := s.plugins().install(files, installOpts{source: "dev"})
	mustDo(t, err)

	h := plugMux(s)
	sdk, ui := "/_t/nlx-th/"+meta.Digest+"/", "/_plugin/nlx-t/"+rec.Digest[:12]+"/ui/"
	for p, want := range map[string]int{
		"/theme-assets/nlx-old/sub/index.html":   200,
		"/theme-assets/nlx-old/.git/config":      404,
		"/theme-assets/nlx-old/a/.vscode/x.json": 404,
		sdk + "sub/index.html":                   200,
		sdk + "a/.git/config":                    404,
		ui + "index.html":                        200,
		ui + "a/.git/config":                     404,
	} {
		w := httptest.NewRecorder()
		h(w, httptest.NewRequest("GET", p, nil))
		if w.Code != want || want == 200 && w.Body.String() != page {
			t.Errorf("%s：%d %q，应该是 %d", p, w.Code, w.Body.String(), want)
		}
	}
}

// 读不到登录状态时预览主题：说连不上，也不能拿着锁出错，不然以后谁都预览不了。读不到正在用哪套主题，不能说成在用官方页面。
func TestThemeDBDown(t *testing.T) {
	s := plugServer(t)
	_, _, err := s.installTheme(zipOf(t, "theme.json", `{"id":"nlx-old","name":"O"}`, "index.html", "<html></html>"), "")
	mustDo(t, err)
	mustDo(t, s.store.CreateSession(store.Session{ID: "raw", CSRF: "c", ExpiresAt: time.Now().Add(time.Hour).Unix()}, "", ""))
	h := plugMux(s)
	preview := func(cookie, body string, want int) {
		t.Helper()
		r := httptest.NewRequest("PUT", "/api/admin/frontend-theme/preview", strings.NewReader(body))
		r.AddCookie(&http.Cookie{Name: sessionCookie, Value: cookie})
		w := httptest.NewRecorder()
		h(w, r)
		if w.Code != want {
			t.Errorf("预览 %s：%d %s，应该是 %d", body, w.Code, w.Body.String(), want)
		}
		if !themePrevMu.TryLock() {
			t.Fatal("锁没有放开，以后谁都预览不了")
		}
		themePrevMu.Unlock()
	}
	preview("raw", `{"id":"nlx-old"}`, 200)
	preview("raw", `{"id":"nlx-none"}`, 404)
	preview("raw", `{"id":null}`, 200)
	preview("logged-out", `{"id":"nlx-old"}`, 401)
	withoutTable(t, s, "sessions", func() { preview("raw", `{"id":"nlx-old"}`, 503) })

	withoutTable(t, s, "settings", func() {
		for _, p := range []string{"/api/admin/frontend-theme", "/api/admin/themes"} {
			if r := do(h, "GET", p, ""); r["_status"] != 503 {
				t.Errorf("%s：%v", p, r)
			}
		}
		// 不知道它是不是正在用，先不删
		if r := do(h, "DELETE", "/api/admin/frontend-theme/nlx-old", ""); r["_status"] != 503 || !s.themeExists("nlx-old") {
			t.Errorf("卸载主题：%v", r)
		}
		if r := do(h, "GET", "/api/admin/frontend-theme/nlx-old/settings", ""); r["_status"] != 503 {
			t.Errorf("主题设置没读到，不能给默认值：%v", r)
		}
		// 也先不换；已经确认过要换的照常
		next := zipOf(t, "theme.json", `{"id":"nlx-old","name":"O","version":"2.0.0"}`, "index.html", "<html></html>")
		if _, _, err := s.installTheme(next, ""); !errors.Is(err, errUnread) {
			t.Errorf("更新主题：%v", err)
		}
		_, _, err := s.installTheme(next, "nlx-old")
		mustDo(t, err)
	})
}

// 插件一次打印很长的一行：这一行截短，后面的日志照常收。
func TestPluginLongLine(t *testing.T) {
	s := plugServer(t)
	p := s.plugins()
	pp := &plugProc{id: "x", memMb: 64}
	p.procs["x"] = pp
	src := strings.NewReader(strings.Repeat("a", 300<<10) + "\nFATAL ERROR: heap out of memory")
	p.pipeLog("x", io.NopCloser(src), "warn")
	if msg, _ := pp.limitMsg.Load().(string); msg != "内存超过上限（64 MB）" || src.Len() != 0 {
		t.Errorf("长行后面的日志没收到：%q，还有 %d 字节没读", msg, src.Len())
	}
}

// 插件来读数据时数据库断了：告诉它没读到。说成没有的话，它会以为密钥、节点都没了。
func TestPluginHostDBDown(t *testing.T) {
	s := fullServer(t)
	s.cfg.DataDir = t.TempDir()
	p := s.plugins()
	saveNode(t, s, &store.Server{SID: "a", Status: 1})
	p.recs["x"] = &plugRec{ID: "x", State: "enabled", m: &pmManifest{ID: "x", Name: "X", Permissions: []string{"storage", "secrets", "nodes:read", "metrics:read"}}}
	call := func(method string, args map[string]any) (any, error) {
		return p.hostCall(context.Background(), &plugProc{id: "x"}, method, args)
	}
	none, now := map[string]any{}, float64(time.Now().UnixMilli())
	day := map[string]any{"from": now - 24*3600*1000, "to": now}
	key, token := map[string]any{"collection": "c", "key": "k"}, map[string]any{"name": "token"}
	for method, args := range map[string]map[string]any{"storage.get": key, "secrets.get": token, "nodes.get": {"sid": "gone"}} {
		if v, err := call(method, args); v != nil || err != nil {
			t.Errorf("%s 真没有的：%v %v", method, v, err)
		}
	}
	for _, c := range []struct {
		table, method string
		args          map[string]any
	}{
		{"plugin_kv", "storage.put", map[string]any{"collection": "c", "key": "k", "value": "v"}},
		{"plugin_kv", "storage.get", key},
		{"plugin_kv", "storage.list", key},
		{"plugin_kv", "storage.count", key},
		{"plugin_secrets", "secrets.set", map[string]any{"name": "token", "value": "abcdef"}},
		{"plugin_secrets", "secrets.get", token},
		{"plugin_secrets", "secrets.status", token},
		{"plugin_settings", "settings.set", map[string]any{"value": map[string]any{"a": 1.0}}},
		{"plugin_settings", "settings.get", none},
		{"plugin_settings", "settings.getWithRevision", none},
		{"servers", "nodes.get", map[string]any{"sid": "a"}},
		{"servers", "nodes.list", none},
		{"servers", "metrics.traffic", none},
		{"servers", "metrics.uptime", day},
		{"groups", "nodes.list", none},
		{"traffic_hourly", "metrics.traffic", none},
		{"metrics_m", "metrics.uptime", day},
	} {
		withoutTable(t, s, c.table, func() {
			_, err := call(c.method, c.args)
			var we *wireErr
			if !errors.As(err, &we) || we.Code != plugDBDown {
				t.Errorf("%s 应该说没读到：%v", c.method, err)
			}
		})
		if v, err := call(c.method, c.args); v == nil || err != nil {
			t.Errorf("%s 恢复以后：%v %v", c.method, v, err)
		}
	}
	withoutTable(t, s, "plugin_secrets", func() {
		if r := do(plugMux(s), "GET", "/api/admin/plugins/x/data", ""); r["_status"] != 503 {
			t.Errorf("数据没读到，不能写成 0 条：%v", r)
		}
	})
}

// 面板启动时数据库还连不上：不能当成一个插件都没装，也不能在这时候再装；连上以后照常读出来。
func TestPluginLoadDBDown(t *testing.T) {
	s := plugServer(t)
	p := s.plugins()
	set(t, s, settingPluginDevMode, true)
	dev := installOpts{source: "dev"}
	_, _, err := p.install(testPkg("1.0.0", 1), dev)
	mustDo(t, err)
	h := plugMux(s)
	list := func(want int) {
		t.Helper()
		r := do(h, "GET", "/api/admin/plugins/", "")
		if r["_status"] != want || want == 200 && !strings.Contains(fmt.Sprint(r["data"]), "nlx-t") {
			t.Errorf("插件列表：%v，应该是 %d", r, want)
		}
	}
	list(200)
	rules := len(s.loadRules())

	p.recs = map[string]*plugRec{} // 和面板刚启动时一样
	withoutTable(t, s, "plugin_pkgs", func() {
		if p.load() == nil {
			t.Error("没读出来要报错，过一会儿再读")
		}
		list(503)
	})
	list(503)
	if _, _, err := p.install(testPkg("1.1.0", 1), dev); err != errPlugRead {
		t.Errorf("还不知道装过什么，不能装：%v", err)
	}
	if n := len(s.loadRules()); n != rules {
		t.Errorf("通知规则从 %d 条变成 %d 条", rules, n)
	}
	// 退回旧版时安装信息没存进去的，以文件里的版本为准
	_, err = s.store.DB.Exec(`UPDATE plugin_pkgs SET version='2.0.0' WHERE id='nlx-t'`)
	mustDo(t, err)
	mustDo(t, p.load())
	list(200)
	if r := p.get("nlx-t"); r == nil || r.Version != "1.0.0" {
		t.Errorf("%+v", r)
	}
	withoutTable(t, s, "settings", func() { list(503) }) // 内置插件开没开也没读到
}

// 存不进数据库：如实说没成功，插件、数据、开关都还是原来的样子。
func TestPluginSaveFail(t *testing.T) {
	s := plugServer(t)
	p := s.plugins()
	set(t, s, settingPluginDevMode, true)
	dev := installOpts{source: "dev"}
	_, _, err := p.install(testPkg("1.0.0", 1), dev)
	mustDo(t, err)
	_, err = s.store.DB.Exec(`INSERT INTO plugin_kv(plugin,coll,k,v,version,sid,bytes,updated_at) VALUES('nlx-t','c','k','1',1,'',1,1)`)
	mustDo(t, err)
	h := plugMux(s)
	rows := func() int { return count(t, s, `SELECT COUNT(*) FROM plugin_kv`) }

	store.PauseWrites(true)
	defer store.PauseWrites(false)
	other := testPkg("1.0.0", 1)
	other["manifest.json"] = bytes.ReplaceAll(other["manifest.json"], []byte("nlx-t"), []byte("nlx-u"))
	for _, c := range []struct {
		files pkgFS
		want  string
	}{{testPkg("1.1.0", 1), "没有更新成功，还是原来的 v1.0.0"}, {other, "插件没有装上"}} {
		var pe *pmError
		if _, _, err := p.install(c.files, dev); !errors.As(err, &pe) || pe.Code != "SAVE_FAILED" || !strings.HasPrefix(pe.Message, c.want) {
			t.Errorf("应该说「%s」：%v", c.want, err)
		}
	}
	for _, c := range [][4]string{
		{"PUT", "/api/admin/plugins/nlx-t", `{"enabled":true}`, "没有启用成功，插件还关着"},
		{"PUT", "/api/admin/plugins/nlx-t/approve", `{"grants":["notify"]}`, "没有批准成功，权限还没生效"},
		{"DELETE", "/api/admin/plugins/nlx-t/data", "", "没有清空成功，数据都还在"},
		{"DELETE", "/api/admin/packages/plugin/nlx-t?data=delete", "", "没有卸载成功，插件和数据都还在"},
	} {
		if r := do(h, c[0], c[1], c[2]); r["_status"] != 500 || !strings.HasPrefix(fmt.Sprint(r["message"]), c[3]) {
			t.Errorf("%s %s 应该说「%s」：%v", c[0], c[1], c[3], r)
		}
	}
	r := p.get("nlx-t")
	if r == nil || r.Version != "1.0.0" || r.Enabled || r.userSet() || len(r.Approved) != 0 || rows() != 1 {
		t.Errorf("应该什么都没变：%+v，数据 %d 条", r, rows())
	}
	if m, err := p.readInstalled("nlx-t", "dev"); err != nil || m.Version != "1.0.0" {
		t.Errorf("文件也要是原来的：%+v %v", m, err)
	}
	if ents, _ := os.ReadDir(p.dataDir()); len(ents) != 1 || p.get("nlx-u") != nil {
		t.Errorf("没装上的不能留下文件：%v", ents)
	}

	store.PauseWrites(false)
	if r := do(h, "DELETE", "/api/admin/plugins/nlx-t/data", ""); r["_status"] != 200 || rows() != 0 {
		t.Errorf("清空：%v，还有 %d 条", r, rows())
	}
	if r, _, err := p.install(testPkg("1.1.0", 1), dev); err != nil || r.Version != "1.1.0" {
		t.Errorf("更新：%+v %v", r, err)
	}
	if r := do(h, "DELETE", "/api/admin/packages/plugin/nlx-t?data=delete", ""); r["_status"] != 200 || p.get("nlx-t") != nil {
		t.Errorf("卸载：%v", r)
	}
	if ents, _ := os.ReadDir(p.dataDir()); len(ents) != 0 {
		t.Errorf("卸载后文件还在：%v", ents)
	}
}

// 更新插件前先留一份数据：新版没起来就换回去，起来了才算数；面板中途断电的，下次启动补上。
func TestPluginDataKept(t *testing.T) {
	s := plugServer(t)
	p := s.plugins()
	set(t, s, settingPluginDevMode, true)
	const id = "nlx-t"
	_, _, err := p.install(testPkg("1.0.0", 1), installOpts{source: "dev"})
	mustDo(t, err)
	run := func(list ...string) {
		t.Helper()
		for _, q := range list {
			_, err := s.store.DB.Exec(q)
			mustDo(t, err)
		}
	}
	dump := func() string {
		t.Helper()
		var out []string
		for _, q := range []string{`SELECT plugin, k, v FROM plugin_kv ORDER BY 1, 2`, `SELECT plugin, name, enc FROM plugin_secrets ORDER BY 1, 2`,
			`SELECT plugin, value, CAST(revision AS TEXT) FROM plugin_settings ORDER BY 1, 2`} {
			rows, err := s.store.DB.Query(q)
			mustDo(t, err)
			for rows.Next() {
				var a, b, c string
				mustDo(t, rows.Scan(&a, &b, &c))
				out = append(out, a+"/"+b+"="+c)
			}
			mustDo(t, rows.Err())
			rows.Close()
		}
		return strings.Join(out, "\n")
	}
	// 留底，再像新版迁移数据那样改一遍
	migrate := func() *plugProc {
		t.Helper()
		pp := &plugProc{id: id}
		mustDo(t, p.keepData(pp))
		run(`UPDATE plugin_kv SET v='new' WHERE plugin='nlx-t'`,
			`INSERT OR IGNORE INTO plugin_kv(plugin,coll,k,v,version,sid,bytes,updated_at) VALUES('nlx-t','c','more','1',1,'',1,1)`,
			`DELETE FROM plugin_secrets WHERE plugin='nlx-t'`,
			`INSERT INTO plugin_settings(plugin,value,revision,updated_at) VALUES('nlx-t','{"a":2}',8,1)
				ON CONFLICT(plugin) DO UPDATE SET value=excluded.value, revision=excluded.revision`)
		return pp
	}

	run(`INSERT INTO plugin_kv(plugin,coll,k,v,version,sid,bytes,updated_at) VALUES('nlx-t','c','k','old',1,'',3,1)`,
		`INSERT INTO plugin_secrets(plugin,name,enc,last4,updated_at) VALUES('nlx-t','token','enc','1234',1)`)
	for _, has := range []bool{false, true} { // 插件存过设置和没存过的
		if has {
			run(`INSERT INTO plugin_settings(plugin,value,revision,updated_at) VALUES('nlx-t','{"a":1}',3,1)`)
		}
		before := dump()
		p.onExit(migrate(), nil)
		if got := dump(); got != before {
			t.Errorf("新版没起来，数据要换回去：\n%s\n应该是：\n%s", got, before)
		}
		migrate()
		mustDo(t, p.load())
		if got := dump(); got != before {
			t.Errorf("下次启动要补上还原：\n%s\n应该是：\n%s", got, before)
		}
		for range 20 { // 进程退出、停用再启用、清空数据，可能同时要还原
			migrate()
			var wg sync.WaitGroup
			for range 4 {
				wg.Add(1)
				go func() {
					defer wg.Done()
					if err := p.restoreData(id); err != nil {
						t.Error(err)
					}
				}()
			}
			wg.Wait()
			if got := dump(); got != before {
				t.Fatalf("几处同时还原，数据没了：\n%s\n应该是：\n%s", got, before)
			}
		}
	}

	pp := migrate()
	mustDo(t, p.commitData(pp, p.get(id), 2))
	p.onExit(pp, nil)
	done := dump()
	if strings.Contains(done, plugPrev) || !strings.Contains(done, "nlx-t/k=new") || p.get(id).DataVer != 2 || count(t, s, `SELECT data_version FROM plugin_pkgs WHERE id='nlx-t'`) != 2 {
		t.Errorf("新版起来了，留的那份要删掉、记下数据版本：\n%s\n%+v", done, p.get(id))
	}
	// 进程退出以后才到的读写不收，不然会写进还原好的数据里
	_, err = p.hostCall(context.Background(), pp, "storage.put", map[string]any{"collection": "c", "key": "k", "value": "late"})
	if err != errPlugGone || p.keepData(pp) != errPlugGone || p.commitData(pp, p.get(id), 3) != errPlugGone || dump() != done {
		t.Errorf("退出以后还在写：%v\n%s", err, dump())
	}

	migrate() // 更新到一半就卸载：留的那份也要一起删
	mustDo(t, p.uninstall(id, "delete"))
	if got := dump(); got != "" {
		t.Errorf("卸载后还留着：\n%s", got)
	}
}

// fakeNode 假的插件进程，按面板的报文格式应答：迁移时把那条记录改成 new；包里有 bad 这个文件的，启动会失败。
const fakeNode = `#!/bin/sh
gen=${NLX_PLUGIN#*\"gen\":}
gen=${gen%%[!0-9]*}
ans() { printf '{"t":"res","id":%s,"gen":%s,%s}\n' "$id" "$gen" "$1" >&4; }
printf '{"t":"__ready__"}\n' >&4
while read -r line <&3; do
	id=${line#*\"id\":}
	id=${id%%[!0-9]*}
	case $line in
	*'"plugin.inspect"'*) ans '"result":{"hasMigrate":true}' ;;
	*'"plugin.migrate"'*)
		printf '{"t":"req","id":1,"gen":%s,"method":"storage.put","params":{"collection":"c","key":"k","value":"new"}}\n' "$gen" >&4
		read -r line <&3
		ans '"result":{}' ;;
	*'"plugin.start"'*)
		if [ -e bad ]; then ans '"error":{"code":"X","message":"boom"}'; else ans '"result":{}'; fi ;;
	*'"plugin.stop"'*) ans '"result":{}' ;;
	esac
done
`

// 更新后起不来、没存进数据库、没卸载掉：都要回到原来的版本和数据，并且接着跑；新版起来了才删旧版。
func TestPluginUpgradeRollback(t *testing.T) {
	needShell(t)
	s := plugServer(t)
	p := s.plugins()
	p.nodeBin = filepath.Join(t.TempDir(), "node")
	mustDo(t, os.WriteFile(p.nodeBin, []byte(fakeNode), 0o755))
	t.Cleanup(p.shutdown)
	set(t, s, settingPluginDevMode, true)
	const id = "nlx-t"
	install := func(ver string, dataVer int, more ...string) error {
		files := testPkg(ver, dataVer)
		files["manifest.json"] = []byte(strings.NewReplacer(`"fresh":false`, `"fresh":true`, `["notify"]`, `["notify","storage"]`).Replace(string(files["manifest.json"])))
		for _, x := range more {
			files[x] = []byte("1")
		}
		_, _, err := p.install(files, installOpts{source: "dev"})
		return err
	}
	check := func(what, ver, value string, dataVer int) {
		t.Helper()
		r := p.waitSettled(id)
		if r == nil {
			t.Fatalf("%s：插件没了", what)
		}
		m, err := p.readInstalled(id, "dev")
		mustDo(t, err)
		var v string
		mustDo(t, s.store.DB.QueryRow(`SELECT v FROM plugin_kv WHERE plugin='nlx-t' AND coll='c' AND k='k'`).Scan(&v))
		saved, left := count(t, s, `SELECT data_version FROM plugin_pkgs WHERE id='nlx-t'`), count(t, s, `SELECT COUNT(*) FROM plugin_settings WHERE plugin LIKE '.prev-%'`)
		_, prev := os.Stat(p.prevDir(id))
		p.mu.Lock()
		defer p.mu.Unlock()
		if r.Version != ver || m.Version != ver || r.State != "enabled" || v != `"`+value+`"` || r.DataVer != dataVer || saved != dataVer || left != 0 || prev == nil {
			t.Errorf("%s：v%s（文件 v%s）%s %s，数据 %s 第 %d 版（库里第 %d 版），留底 %d 份，旧目录 %v", what, r.Version, m.Version, r.State, r.Err, v, r.DataVer, saved, left, prev)
		}
	}
	failed := func(what string, err error, code, text string) {
		t.Helper()
		var pe *pmError
		if !errors.As(err, &pe) || pe.Code != code || !strings.Contains(pe.Message, text) {
			t.Errorf("%s 应该说「%s」：%v", what, text, err)
		}
	}

	mustDo(t, install("1.0.0", 1))
	_, err := p.hostCall(context.Background(), &plugProc{id: id}, "storage.put", map[string]any{"collection": "c", "key": "k", "value": "old"})
	mustDo(t, err)
	check("刚装好", "1.0.0", "old", 1)

	failed("新版起不来", install("2.0.0", 2, "bad"), "PLUGIN_UPGRADE_FAILED", "已退回 v1.0.0：boom")
	check("新版起不来", "1.0.0", "old", 1)
	bad := filepath.Join(p.pkgDir(id), "bad")
	mustDo(t, os.WriteFile(bad, []byte("1"), 0o644))
	failed("旧版也起不来", install("2.0.0", 2, "bad"), "PLUGIN_UPGRADE_FAILED", "已退回 v1.0.0：boom。旧版也没有启动成功：boom")
	mustDo(t, os.Remove(bad))
	p.apply(id)
	check("旧版修好以后", "1.0.0", "old", 1)

	store.PauseWrites(true)
	defer store.PauseWrites(false)
	failed("没存进去", install("1.1.0", 1), "SAVE_FAILED", "还是原来的 v1.0.0")
	check("没存进去", "1.0.0", "old", 1)
	failed("没卸载掉", p.uninstall(id, "delete"), "SAVE_FAILED", "插件和数据都还在")
	check("没卸载掉", "1.0.0", "old", 1)
	store.PauseWrites(false)

	mustDo(t, install("2.0.0", 2))
	check("更新好了", "2.0.0", "new", 2)

	// 新版还在后台等结果时又传了一次包，更早的旧版已经删了：这一版起不来也不能再删，不然一个文件都不剩
	r := p.get(id)
	p.mu.Lock()
	r.State, r.ran = "failed", false
	p.mu.Unlock()
	p.pkgMu.Lock()
	done, err := p.finishUpgrade(r, r)
	p.pkgMu.Unlock()
	if _, e := os.Stat(p.pkgDir(id)); !done || err != nil || e != nil {
		t.Errorf("没有能退回去的旧版：%v %v %v", done, err, e)
	}
	mustDo(t, p.uninstall(id, "delete"))
	if _, err := os.Stat(p.pkgDir(id)); err == nil || p.get(id) != nil || count(t, s, `SELECT COUNT(*) FROM plugin_kv`) != 0 {
		t.Error("卸载后文件、记录、数据都该没了")
	}
}

// 升级时新版还没启动成功过（数据转到一半被停用、面板重启了）：旧版的文件要留着，之后新版起不来还能退回去；新版起来了才删。
func TestPluginUpgradeKeepsOld(t *testing.T) {
	needShell(t)
	s := plugServer(t)
	p := s.plugins()
	p.nodeBin = filepath.Join(t.TempDir(), "node")
	mustDo(t, os.WriteFile(p.nodeBin, []byte(fakeNode), 0o755))
	t.Cleanup(p.shutdown)
	set(t, s, settingPluginDevMode, true)
	const id = "nlx-t"
	pkg := func(ver string, dataVer int, more ...string) pkgFS {
		files := testPkg(ver, dataVer)
		files["manifest.json"] = []byte(strings.NewReplacer(`"fresh":false`, `"fresh":true`, `["notify"]`, `["notify","storage"]`).Replace(string(files["manifest.json"])))
		for _, x := range more {
			files[x] = []byte("1")
		}
		return files
	}
	hasPrev := func() bool {
		_, err := os.Stat(p.prevDir(id))
		return err == nil
	}
	// half 装好 1.0.0 并跑起来，再摆成「升级到 2.0.0、数据还没转完就被停用」的样子：新版的文件换上了，旧版挪到一边，新版一次都没启动成功
	half := func(more ...string) (rec, old *plugRec) {
		t.Helper()
		if p.get(id) != nil {
			mustDo(t, p.uninstall(id, "delete"))
		}
		_, _, err := p.install(pkg("1.0.0", 1), installOpts{source: "dev"})
		mustDo(t, err)
		_, err = p.hostCall(context.Background(), &plugProc{id: id}, "storage.put", map[string]any{"collection": "c", "key": "k", "value": "old"})
		mustDo(t, err)
		if old = p.waitSettled(id); old == nil || p.copyRec(old).State != "enabled" {
			t.Fatalf("1.0.0 没跑起来：%+v", old)
		}
		p.pkgMu.Lock()
		defer p.pkgMu.Unlock()
		p.stop(id, "upgrade")
		mustDo(t, os.Rename(p.pkgDir(id), p.prevDir(id)))
		files := pkg("2.0.0", 2, more...)
		mustDo(t, writePkg(p.pkgDir(id), files))
		m, err := parseManifest(files, "", false)
		mustDo(t, err)
		c := p.copyRec(old)
		c.Version, c.Digest, c.m, c.Enabled, c.State, c.ran = "2.0.0", files.digest(), m, false, "disabled", false
		rec = &c
		mustDo(t, p.save(rec))
		p.mu.Lock()
		p.recs[id] = rec
		p.mu.Unlock()
		return
	}
	// 再启用以后，等它落定：应该是哪一版在跑、数据是什么样、旧版的目录不该还在
	enable := func(what, ver, value string, dataVer int) {
		t.Helper()
		if _, err := p.setEnabled(id, true); err != nil {
			t.Fatalf("%s：%v", what, err)
		}
		var c plugRec
		for range 80 {
			if r := p.get(id); r != nil {
				c = p.copyRec(r)
			}
			if c.Version == ver && c.State == "enabled" && !hasPrev() {
				break
			}
			time.Sleep(250 * time.Millisecond)
		}
		m, err := p.readInstalled(id, "dev")
		mustDo(t, err)
		var v string
		mustDo(t, s.store.DB.QueryRow(`SELECT v FROM plugin_kv WHERE plugin='nlx-t' AND coll='c' AND k='k'`).Scan(&v))
		saved, left := count(t, s, `SELECT data_version FROM plugin_pkgs WHERE id='nlx-t'`), count(t, s, `SELECT COUNT(*) FROM plugin_settings WHERE plugin LIKE '.prev-%'`)
		if c.Version != ver || m.Version != ver || c.State != "enabled" || v != `"`+value+`"` || saved != dataVer || left != 0 || hasPrev() {
			t.Errorf("%s：v%s（文件 v%s）%s %s，数据 %s（库里第 %d 版），留底 %d 份，旧版目录还在 %v", what, c.Version, m.Version, c.State, c.Err, v, saved, left, hasPrev())
		}
	}

	rec, old := half("bad")
	p.pkgMu.Lock()
	done, err := p.finishUpgrade(rec, old)
	p.pkgMu.Unlock()
	if done || err != nil || !hasPrev() {
		t.Fatalf("新版还没启动成功过就被停用，旧版要留着：%v %v，旧版目录还在 %v", done, err, hasPrev())
	}
	go p.watchUpgrade(rec, old)
	enable("停用过、再启用时新版起不来", "1.0.0", "old", 1)

	half("bad")
	mustDo(t, p.load()) // 面板重启：按数据库和文件重新读
	if r := p.get(id); !hasPrev() || r == nil || r.Version != "2.0.0" {
		t.Fatalf("面板重启后旧版要留着：旧版目录还在 %v，%+v", hasPrev(), r)
	}
	enable("重启过、新版起不来", "1.0.0", "old", 1)

	half()
	mustDo(t, p.load())
	enable("重启过、新版起来了", "2.0.0", "new", 2)

	// 数据已经转成新版的格式（新版启动成功过，只是旧版还没来得及删）：旧版读不了这些数据，重启后不留
	half()
	_, err = s.store.DB.Exec(`UPDATE plugin_pkgs SET data_version=2 WHERE id='nlx-t'`)
	mustDo(t, err)
	mustDo(t, p.load())
	if hasPrev() {
		t.Error("数据已经是新版的格式，旧版不该留着")
	}

	// 换目录换到一半断电：新版还没放上去，旧版在挪开的那个目录里
	half()
	mustDo(t, os.RemoveAll(p.pkgDir(id)))
	_, err = s.store.DB.Exec(`UPDATE plugin_pkgs SET version='1.0.0' WHERE id='nlx-t'`)
	mustDo(t, err)
	mustDo(t, p.load())
	enable("换目录换到一半断电", "1.0.0", "old", 1)

	// 2.0.0 还没启动成功过，又传了一个 3.0.0：留着的应该还是跑得好好的 1.0.0。
	// 3.0.0 也起不来的话，退回的是 1.0.0，不是没启动成功过的 2.0.0
	kept := func() string { // 留着等着退回去的是哪一版
		files, err := readDirPkg(p.prevDir(id))
		if err != nil {
			return "没有"
		}
		m, err := parseManifest(files, "", false)
		if err != nil {
			return err.Error()
		}
		return m.Version
	}
	again := func(what, now string, files pkgFS) error {
		t.Helper()
		_, _, err := p.install(files, installOpts{source: "dev"})
		m, e := p.readInstalled(id, "dev")
		mustDo(t, e)
		if r := p.get(id); r == nil || p.copyRec(r).Version != now || m.Version != now || kept() != "1.0.0" {
			t.Fatalf("%s：装着的应该是 v%s（文件 v%s），留着的旧版 %s（应该还是 1.0.0），%v", what, now, m.Version, kept(), err)
		}
		if left, _ := filepath.Glob(filepath.Join(p.dataDir(), ".staging-*")); len(left) != 0 {
			t.Errorf("%s：临时目录没收拾 %v", what, left)
		}
		return err
	}
	half()
	mustDo(t, again("又传了一个更新的包", "3.0.0", pkg("3.0.0", 2, "bad")))
	enable("又传了一个更新的包、它也起不来", "1.0.0", "old", 1)

	half()
	mustDo(t, again("同一版又传了一次", "2.0.0", pkg("2.0.0", 2, "bad")))
	enable("同一版又传了一次、还是起不来", "1.0.0", "old", 1)

	half()
	mustDo(t, again("又传了一个更新的包", "3.0.0", pkg("3.0.0", 2)))
	enable("又传了一个更新的包、这个起来了", "3.0.0", "new", 2)

	// 再传的那个包没存进数据库：装着的还是没启动成功过的那一版，留着的还是 1.0.0
	rec, old = half()
	go p.watchUpgrade(rec, old) // 平时装 2.0.0 的时候就有它在后台等结果
	store.PauseWrites(true)
	err = again("再传的包没存进去", "2.0.0", pkg("3.0.0", 2))
	store.PauseWrites(false)
	if err == nil {
		t.Error("没存进数据库，却说装好了")
	}
	enable("再传的包没存进去、原来那个新版起来了", "2.0.0", "new", 2)
}

// 「，10 秒后自动重启」这句是 retryLater 加在失败原因后面的：升级退回旧版时要去得掉，每一档等待时间都要认得。
func TestPluginRetryNote(t *testing.T) {
	s := plugServer(t)
	p := s.plugins()
	r := &plugRec{ID: "x", Enabled: true, State: "failed", Failure: "exit", m: &pmManifest{Name: "X"}}
	p.recs["x"] = r
	pp := &plugProc{id: "x", born: monoMs()}
	for i := range plugRetryWaits {
		r.Err = "出错"
		if !p.retryLater(pp, r) || r.Err == "出错" || plugRetryNote.ReplaceAllString(r.Err, "") != "出错" {
			t.Errorf("第 %d 次：%q，后面那句应该去得掉", i+1, r.Err)
		}
	}
	if s := plugRetryNote.ReplaceAllString("出错，数据库恢复后自动重启", ""); s != "出错" {
		t.Errorf("等数据库的那句也应该去得掉：%q", s)
	}
	p.mu.Lock()
	p.dropRetry("x")
	p.mu.Unlock()
}

// 数据库断开了很久：插件一直等着，数据库好了自己起来，不用人再去开关一次。试了几次还不行时发一条通知，只发一条；
// 数据库整个读不了的时候不去起进程，只隔一会儿看一眼。
func TestPluginWaitsForDB(t *testing.T) {
	needShell(t)
	waits := plugRetryWaits
	t.Cleanup(func() { plugRetryWaits = waits }) // 排在 shutdown 后面做：那时候没有插件在跑了
	plugRetryWaits = []time.Duration{50 * time.Millisecond, 50 * time.Millisecond, 50 * time.Millisecond}
	s := plugServer(t)
	p := s.plugins()
	p.nodeBin = filepath.Join(t.TempDir(), "node")
	mustDo(t, os.WriteFile(p.nodeBin, []byte(fakeNode), 0o755))
	t.Cleanup(p.shutdown)
	set(t, s, settingPluginDevMode, true)
	const id = "nlx-t"
	files := testPkg("1.0.0", 1)
	files["manifest.json"] = []byte(strings.Replace(string(files["manifest.json"]), `"fresh":false`, `"fresh":true`, 1))
	_, _, err := p.install(files, installOpts{source: "dev"})
	mustDo(t, err)
	// until 等到 ok 为止，回那时候的样子：第几次在试、起过几个进程
	until := func(what string, ok func(c plugRec, tries int) bool) (c plugRec) {
		t.Helper()
		for range 200 {
			tries := 0
			p.mu.Lock()
			c = *p.recs[id]
			if rt := p.retries[id]; rt != nil {
				tries = rt.n
			}
			p.mu.Unlock()
			if ok(c, tries) {
				return
			}
			time.Sleep(50 * time.Millisecond)
		}
		t.Fatalf("%s：一直没等到，停在 %s %s", what, c.State, c.Err)
		return
	}
	running := func(c plugRec, _ int) bool { return c.State == "enabled" }
	until("装好以后", running)

	// 开发者模式确实关着：插件自己的代码跑起来之前要拦住
	p.stop(id, "retry")
	set(t, s, settingPluginDevMode, false)
	p.start(id)
	if c := p.copyRec(p.waitSettled(id)); c.State != "failed" || c.Err != devOffText {
		t.Errorf("开发者模式关着，开发包应该停下：%s %s", c.State, c.Err)
	}
	p.stop(id, "retry") // 等它的进程退干净
	set(t, s, settingPluginDevMode, true)
	p.apply(id)
	until("开发者模式打开以后", running)
	// 没读到开没开：不能当成关着，跑着的接着跑
	withoutTable(t, s, "settings", func() {
		if c := p.copyRec(p.apply(id)); c.State != "enabled" {
			t.Errorf("没读到开发者模式开没开，就把跑着的开发包停了：%s %s", c.State, c.Err)
		}
	})
	mustDo(t, s.saveRule(newRule("系统提醒", "builtin", "", map[string]any{"mode": "all"}, map[string]any{"builtin": "system-notice"},
		map[string]any{"events": map[string]any{"storageCapacity": true}}, map[string]any{}, defActions(), true)))

	// 插件自己的表读不到：每次都要起了进程才知道，隔着试，比原来的三次多得多也不停
	withoutTable(t, s, "plugin_settings", func() {
		p.stop(id, "retry")
		p.apply(id)
		until("数据库的问题", func(c plugRec, tries int) bool { return c.State == "failed" && tries > 2*len(waits) })
	})
	until("数据库好了以后", running)
	if n := count(t, s, `SELECT COUNT(*) FROM notify_events WHERE target_key='plugin-status:nlx-t'`); n != 1 {
		t.Errorf("试了几次还不行应该发一条通知，只发一条：发了 %d 条", n)
	}

	// 整个数据库都读不了：不起进程，写明在等什么；好了马上起来
	withoutTable(t, s, "plugin_settings", func() {
		p.stop(id, "retry")
		p.apply(id)
		until("数据库的问题", func(c plugRec, tries int) bool { return c.State == "failed" && tries > 0 })
		withoutTable(t, s, "settings", func() {
			c := until("数据库读不了", func(c plugRec, _ int) bool { return strings.HasSuffix(c.Err, "，数据库恢复后自动重启") })
			if c.State != "failed" || !strings.Contains(c.Err, "没有启动") {
				t.Errorf("等数据库的时候要写明原因：%s %s", c.State, c.Err)
			}
			gen := plugGen.Load()
			time.Sleep(10 * plugRetryWaits[0])
			if n := plugGen.Load(); n != gen {
				t.Errorf("数据库读不了的时候又起了 %d 个进程", n-gen)
			}
		})
	})
	until("数据库好了以后", running)
}

// 升级后新版没启动成，是因为数据库连不上（不是这一版坏了）：不退回旧版，新旧两版的文件都留着，等自动重启；
// 之后新版真的起不来才退回去，起来了才删旧版。退回去的旧版要是没在跑（还要批准权限），也要照实说。
func TestPluginUpgradeDBDown(t *testing.T) {
	needShell(t)
	s := plugServer(t)
	p := s.plugins()
	p.nodeBin = filepath.Join(t.TempDir(), "node")
	mustDo(t, os.WriteFile(p.nodeBin, []byte(fakeNode), 0o755))
	t.Cleanup(p.shutdown)
	set(t, s, settingPluginDevMode, true)
	const id = "nlx-t"
	const plain, secret, admin = `["notify","storage"]`, `["notify","storage","secrets"]`, `["notify","storage","http:admin"]` // 包申请的权限
	dev := installOpts{source: "dev"}
	pkg := func(ver string, dataVer int, perms string, more ...string) pkgFS {
		files := testPkg(ver, dataVer)
		files["manifest.json"] = []byte(strings.NewReplacer(`"fresh":false`, `"fresh":true`, `["notify"]`, perms).Replace(string(files["manifest.json"])))
		for _, x := range more {
			files[x] = []byte("1")
		}
		return files
	}
	hasPrev := func() bool {
		_, err := os.Stat(p.prevDir(id))
		return err == nil
	}
	kept := func() string { // 留着等着退回去的是哪一版
		files, err := readDirPkg(p.prevDir(id))
		if err != nil {
			return "没有"
		}
		m, err := parseManifest(files, "", false)
		if err != nil {
			return err.Error()
		}
		return m.Version
	}
	// fresh 从头装好 1.0.0 并跑起来，存一条数据
	fresh := func(perms string) *plugRec {
		t.Helper()
		if p.get(id) != nil {
			mustDo(t, p.uninstall(id, "delete"))
		}
		_, _, err := p.install(pkg("1.0.0", 1, perms), dev)
		mustDo(t, err)
		if perms == secret { // 申请了高风险权限的，批准了才会跑
			_, err = p.approve(id, []string{"secrets"}, false)
			mustDo(t, err)
		}
		_, err = p.hostCall(context.Background(), &plugProc{id: id}, "storage.put", map[string]any{"collection": "c", "key": "k", "value": "old"})
		mustDo(t, err)
		r := p.waitSettled(id)
		if r == nil || p.copyRec(r).State != "enabled" {
			t.Fatalf("1.0.0 没跑起来：%+v", r)
		}
		return r
	}
	// down 升级到 ver，这时候插件设置那张表读不到，和数据库断开时一样：新版启动的第一步（看有没有留底的数据）就读不到。
	// 装是装上了，没启动成，旧版留着；等新版的进程退干净、排上自动重启再返回
	down := func(ver string, files pkgFS, o installOpts) (rec *plugRec) {
		t.Helper()
		var err error
		withoutTable(t, s, "plugin_settings", func() { rec, _, err = p.install(files, o) })
		mustDo(t, err)
		retry := false
		for i := 0; i < 200 && !retry; i++ {
			time.Sleep(50 * time.Millisecond)
			p.mu.Lock()
			retry = p.retries[id] != nil
			p.mu.Unlock()
		}
		c := p.copyRec(rec)
		m, err := p.readInstalled(id, "dev")
		mustDo(t, err)
		if !retry || c.Version != ver || m.Version != ver || c.State != "failed" || !c.dbWait || !strings.Contains(c.Err, dbDownText) || !strings.Contains(c.Err, "后自动重启") || kept() != "1.0.0" {
			t.Fatalf("数据库连不上时装 v%s：装着的是 v%s（文件 v%s）%s %s，算数据库的问题 %v，排上自动重启 %v，留着的旧版 %s", ver, c.Version, m.Version, c.State, c.Err, c.dbWait, retry, kept())
		}
		return
	}
	// settle 等它落定：应该是哪一版在跑、数据是什么样；留着的旧版、留底的数据都不该还在
	settle := func(what, ver, value string, dataVer int) {
		t.Helper()
		var c plugRec
		for range 80 {
			if r := p.get(id); r != nil {
				c = p.copyRec(r)
			}
			if c.Version == ver && c.State == "enabled" && !hasPrev() {
				break
			}
			time.Sleep(250 * time.Millisecond)
		}
		m, err := p.readInstalled(id, "dev")
		mustDo(t, err)
		var v string
		mustDo(t, s.store.DB.QueryRow(`SELECT v FROM plugin_kv WHERE plugin='nlx-t' AND coll='c' AND k='k'`).Scan(&v))
		saved, left := count(t, s, `SELECT data_version FROM plugin_pkgs WHERE id='nlx-t'`), count(t, s, `SELECT COUNT(*) FROM plugin_settings WHERE plugin LIKE '.prev-%'`)
		if c.Version != ver || m.Version != ver || c.State != "enabled" || v != `"`+value+`"` || saved != dataVer || left != 0 || hasPrev() {
			t.Errorf("%s：v%s（文件 v%s）%s %s，数据 %s（库里第 %d 版），留底 %d 份，旧版目录还在 %v", what, c.Version, m.Version, c.State, c.Err, v, saved, left, hasPrev())
		}
	}

	// 数据库连不上：新版没启动成，但不退回旧版；回给页面的话要说这次升级还没确认
	v1 := fresh(plain)
	rec := down("2.0.0", pkg("2.0.0", 2, plain, "bad"), dev)
	p.pkgMu.Lock()
	done, err := p.finishUpgrade(rec, v1) // 在后台等结果的那个，也是这样每秒看一次
	p.pkgMu.Unlock()
	if done || err != nil || kept() != "1.0.0" {
		t.Fatalf("数据库的问题不该退回旧版：%v %v，留着的旧版 %s", done, err, kept())
	}
	// 页面弹的提示是它自己拼的，只看内容：那句话在 notice 里也要有一份
	if msg, data := p.installedReply(rec, "已安装", "upgraded"); !strings.Contains(msg, "还没有确认") || !strings.Contains(msg, dbDownText) || strings.Contains(msg, "秒后自动重启") || data["notice"] != msg {
		t.Errorf("回给页面的话要说这次升级还没确认、为什么：%s，notice 里是 %v", msg, data["notice"])
	}
	// 自动重启的时间到了，数据库好了，这一版自己起不来：这才退回旧版
	p.apply(id)
	settle("数据库好了、新版真的起不来", "1.0.0", "old", 1)
	if msg, data := p.installedReply(p.get(id), "已安装", "upgraded"); msg != "已安装" || data["notice"] != nil {
		t.Errorf("没有在等数据库的，回给页面的话照旧：%s，notice 里是 %v", msg, data["notice"])
	}

	// 数据其实已经转好、数据版本也存上了，只是提交那一刻连接断开、当时没读到：重新启动时才从库里读出来。
	// 这以后新版就算真的起不来也不退：旧版读不了新格式的数据，库里的数据版本也不能被旧版的记录盖回去
	rec = down("2.0.0", pkg("2.0.0", 2, plain, "bad"), dev)
	_, err = s.store.DB.Exec(`UPDATE plugin_pkgs SET data_version=2 WHERE id='nlx-t'`)
	mustDo(t, err)
	p.apply(id)
	c := p.copyRec(rec)
	for i := 0; i < 80 && (c.State != "failed" || c.dbWait || hasPrev()); i++ {
		time.Sleep(250 * time.Millisecond)
		c = p.copyRec(rec)
	}
	m, err := p.readInstalled(id, "dev")
	mustDo(t, err)
	if saved := count(t, s, `SELECT data_version FROM plugin_pkgs WHERE id='nlx-t'`); p.get(id) != rec || m.Version != "2.0.0" || c.State != "failed" || c.dbWait || !strings.Contains(c.Err, "boom") || saved != 2 || hasPrev() {
		t.Errorf("数据已经是新版的格式，不该退回旧版：文件 v%s，%s %s，库里第 %d 版，旧版目录还在 %v", m.Version, c.State, c.Err, saved, hasPrev())
	}

	// 数据版本已经存上了，面板这边记着的还是旧的（当时没读到），这时又传了一个包：库里的数据版本不能被记着的旧值盖回去，
	// 不然转好的数据下次启动会被再转一遍。这里的数据其实没转过，被再转的话那条记录会变成 new
	fresh(plain)
	down("2.0.0", pkg("2.0.0", 2, plain), dev)
	_, err = s.store.DB.Exec(`UPDATE plugin_pkgs SET data_version=2 WHERE id='nlx-t'`)
	mustDo(t, err)
	_, _, err = p.install(pkg("3.0.0", 2, plain), dev)
	mustDo(t, err)
	settle("数据版本已经存上、又传了一个包", "3.0.0", "old", 2)

	// 新版开着、却因为数据库一次都没启动成功过，这时又传了一个包，它是真的起不来：当场退回的是跑得好好的 1.0.0
	fresh(plain)
	down("2.0.0", pkg("2.0.0", 2, plain), dev)
	_, _, err = p.install(pkg("3.0.0", 2, plain, "bad"), dev)
	var pe *pmError
	if !errors.As(err, &pe) || pe.Code != "PLUGIN_UPGRADE_FAILED" || pe.Message != "v3.0.0 启动失败，已退回 v1.0.0：boom" {
		t.Errorf("又传的包起不来，应该当场退回 1.0.0，旧版在跑就不用多说：%v", err)
	}
	settle("又传的包也起不来", "1.0.0", "old", 1)

	// 等数据库的时候面板重启了：旧版照样留着，接着等；数据库好了、新版起来了，才删旧版
	down("2.0.0", pkg("2.0.0", 2, plain), dev)
	p.mu.Lock()
	p.dropRetry(id) // 重启以后，排着的自动重启也没了
	p.mu.Unlock()
	mustDo(t, p.load())
	if r := p.get(id); r == nil || r.Version != "2.0.0" || kept() != "1.0.0" {
		t.Fatalf("面板重启后旧版要留着：留着的旧版 %s，%+v", kept(), r)
	}
	p.startAll()
	settle("重启过、数据库好了新版起来了", "2.0.0", "new", 2)

	// 退回去的旧版还要批准权限才能跑：新版不再要「保存密钥」、另加了一项权限，确认以后记下的是新版要的那几项，旧版不够用。
	// 不替站长补批准，但不能只说「已退回」
	fresh(secret)
	down("2.0.0", pkg("2.0.0", 2, admin), installOpts{source: "dev", acceptPerms: true})
	_, _, err = p.install(pkg("3.0.0", 2, admin, "bad"), dev)
	if !errors.As(err, &pe) || pe.Code != "PLUGIN_UPGRADE_FAILED" || !strings.Contains(pe.Message, "已退回 v1.0.0：boom。旧版待批准权限") {
		t.Errorf("退回去的旧版没在跑，要说出来：%v", err)
	}
	var v string
	mustDo(t, s.store.DB.QueryRow(`SELECT v FROM plugin_kv WHERE plugin='nlx-t' AND coll='c' AND k='k'`).Scan(&v))
	if r := p.get(id); r == nil || hasPrev() || v != `"old"` {
		t.Errorf("退回 1.0.0 以后：%+v，数据 %s，旧版目录还在 %v", r, v, hasPrev())
	} else if c := p.copyRec(r); c.Version != "1.0.0" || c.State != "pending-approval" || strings.Contains(fmt.Sprint(c.Approved), "secrets") {
		t.Errorf("退回的 1.0.0 应该等着批准，批准过的权限不能多出来：v%s %s %v", c.Version, c.State, c.Approved)
	}
}

// 数据库读不到时，插件页、装开发包、开启开发包都要说没读到，不能说成开发者模式关着；真关着的还是说关着。
func TestDevModeUnread(t *testing.T) {
	s := plugServer(t)
	p, h := s.plugins(), plugMux(s)
	p.recs["x"] = &plugRec{ID: "x", Source: "dev", State: "disabled", m: &pmManifest{Name: "X"}}
	const base = "/api/admin/packages/dev-"
	check := func(status any, code string) {
		t.Helper()
		_, _, e1 := p.install(testPkg("1.0.0", 1), installOpts{source: "dev"})
		_, e2 := p.setEnabled("x", true)
		for _, err := range []error{e1, e2} {
			var pe *pmError
			if !errors.As(err, &pe) || pe.Code != code || pe.Status != status {
				t.Errorf("应该是 %v %s：%v", status, code, err)
			}
		}
		if r := do(h, "POST", base+"install", `{"dir":"x"}`); r["_status"] != status || r["errorCode"] != code {
			t.Errorf("装开发包应该回 %v %s：%v", status, code, r)
		}
	}
	set(t, s, settingPluginDevMode, false)
	check(409, "PLUGIN_DEV_MODE_OFF")
	set(t, s, settingPluginDevMode, true)
	withoutTable(t, s, "settings", func() {
		check(503, "DB_READ_FAILED")
		if r := do(h, "GET", base+"mode", ""); r["_status"] != 503 || r["errorCode"] != "DB_READ_FAILED" {
			t.Errorf("开关没读到，不能说成关着：%v", r)
		}
		if w := p.devFolders()["warning"]; w != dbDownText {
			t.Errorf("开发目录里应该说没读到：%v", w)
		}
	})
	if r := do(h, "GET", base+"mode", ""); r["_status"] != 200 || mm(r["data"])["enabled"] != true {
		t.Errorf("读得到以后应该是开着：%v", r)
	}
}
