package server

import (
	"bytes"
	"cmp"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path"
	"strings"
	"sync"
	"testing"
	"time"

	"nodelux/internal/panel/store"
)

// fakeDav 假的 WebDAV：put、del 不为 0 时按它返回失败状态。
type fakeDav struct {
	mu       sync.Mutex
	files    map[string]string
	put, del int
	mk       int // 建目录时返回的状态，0 是已经有了（405）
	n        int // 收到的请求数
}

func (d *fakeDav) set(put, del int) {
	d.mu.Lock()
	d.put, d.del = put, del
	d.mu.Unlock()
}

func (d *fakeDav) has(name string) bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	_, ok := d.files[name]
	return ok
}

func (d *fakeDav) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	d.mu.Lock()
	defer d.mu.Unlock()
	name := path.Base(r.URL.Path)
	d.n++
	switch r.Method {
	case "MKCOL":
		w.WriteHeader(cmp.Or(d.mk, 405)) // 405：目录已经有了
	case http.MethodPut:
		b, _ := io.ReadAll(r.Body)
		if d.put != 0 {
			w.WriteHeader(d.put)
			return
		}
		d.files[name] = string(b)
		w.WriteHeader(201)
	case http.MethodDelete:
		if d.del != 0 {
			w.WriteHeader(d.del)
			return
		}
		if _, ok := d.files[name]; !ok {
			w.WriteHeader(404)
			return
		}
		delete(d.files, name)
		w.WriteHeader(204)
	}
}

// verified 让请求带上已登录、刚验证过身份的会话。
func verified(t *testing.T, s *Server, h http.HandlerFunc) http.HandlerFunc {
	t.Helper()
	now := time.Now()
	v := store.Session{ID: "verified", CSRF: "c", CreatedAt: now.Unix(), ExpiresAt: now.Add(time.Hour).Unix()}
	if err := s.store.CreateSession(v, "127.0.0.1", ""); err != nil {
		t.Fatal(err)
	}
	return func(w http.ResponseWriter, r *http.Request) {
		r.AddCookie(&http.Cookie{Name: sessionCookie, Value: v.ID})
		reauthMu.Lock()
		reauthMap[s.currentSession(r).ID] = now.Add(time.Hour)
		reauthMu.Unlock()
		h(w, r)
	}
}

func davServer(t *testing.T) (*Server, *fakeDav, webdavConfig) {
	s := testServer(t)
	s.cfg.DataDir = s.store.Dir
	d := &fakeDav{files: map[string]string{}}
	ts := httptest.NewServer(d)
	t.Cleanup(ts.Close)
	cfg := webdavConfig{Enabled: true, BaseURL: ts.URL, RootPath: "/备份/db"}
	set(t, s, "backup.webdav", cfg)
	return s, d, cfg
}

func TestWebdavCheck(t *testing.T) {
	_, d, cfg := davServer(t)
	if err := webdavCheck(cfg); err != nil {
		t.Errorf("能用的 WebDAV：%v", err)
	}
	if d.has("nodelux-check.txt") {
		t.Error("检测用的文件要删掉")
	}
	for code, want := range map[int]string{401: "用户名或密码不对", 403: "没有写入权限", 507: "空间不够", 302: "跳转", 409: "远程目录不存在", 405: "不是 WebDAV 地址", 413: "允许上传的大小", 429: "过一阵再试"} {
		d.set(code, 0)
		if err := webdavCheck(cfg); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("HTTP %d：%v", code, err)
		}
	}
	cfg.BaseURL = "http://127.0.0.1:1"
	if err := webdavCheck(cfg); err == nil || strings.Contains(err.Error(), "http://") || strings.Contains(err.Error(), "dial tcp") {
		t.Errorf("连不上要报错，不带网址，写中文：%v", err)
	}
	// 自己签的证书
	ts := httptest.NewTLSServer(d)
	defer ts.Close()
	cfg.BaseURL = ts.URL
	if err := webdavCheck(cfg); err == nil || !strings.Contains(err.Error(), "证书不受信任") {
		t.Errorf("自签证书：%v", err)
	}
}

// 建目录时就知道的原因：密码不对只试一次（多试会被有的服务器封住）；空间满了不能说成目录不存在。
func TestWebdavMkdirReason(t *testing.T) {
	_, d, cfg := davServer(t)
	for _, c := range []struct {
		mk, put, reqs int
		want          string
	}{{401, 401, 1, "用户名或密码不对"}, {429, 429, 1, "过一阵再试"}, {507, 404, 3, "空间不够"}, {403, 409, 3, "没有写入权限"}, {404, 404, 3, "远程目录不存在"}} {
		d.mu.Lock()
		d.mk, d.n = c.mk, 0
		d.mu.Unlock()
		d.set(c.put, 0)
		if err := webdavCheck(cfg); err == nil || !strings.Contains(err.Error(), c.want) || d.n != c.reqs {
			t.Errorf("建目录 %d、上传 %d：%v，发了 %d 个请求（应 %d）", c.mk, c.put, err, d.n, c.reqs)
		}
	}
	if a, b := davTimeout(7), davTimeout(1<<30); a < 10*time.Minute || b < 2*time.Hour {
		t.Errorf("大备份要多等：%v %v", a, b)
	}
}

// 没传上去：本机备份照样在，结果里要写明；这期间不删远程的旧备份，传成功后再删。
func TestBackupDavFailure(t *testing.T) {
	s, d, _ := davServer(t)
	old, davErr, err := s.createBackup(true, true, nil)
	if err != nil || davErr != nil || !d.has(old) {
		t.Fatal(old, davErr, err)
	}
	hourAgo := time.Now().Add(-time.Hour)
	if err := os.Chtimes(s.backupDir()+"/"+old, hourAgo, hourAgo); err != nil {
		t.Fatal(err)
	}
	d.set(507, 0)
	run := &schedRun{}
	task := schedTask{ID: "t1", Type: "database_backup", Params: map[string]any{"syncWebDav": true,
		"retention": map[string]any{"mode": "count", "keepCount": float64(1), "cleanupWebDav": true}}}
	res, err := s.doTask(task, run)
	if err == nil || !strings.Contains(err.Error(), "本机已备份") || res["backup"] == nil {
		t.Fatalf("%v %v", res, err)
	}
	if fileExists(s.backupDir()+"/"+old) || !d.has(old) || s.davPending()[old] == 0 {
		t.Fatal("本机旧备份按份数清掉，远程的先留着")
	}
	d.set(0, 0)
	time.Sleep(1100 * time.Millisecond) // 备份按秒命名，免得和刚清掉的那份同名
	last, davErr, err := s.createBackup(true, true, nil)
	if err != nil || davErr != nil || !d.has(last) || d.has(old) || len(s.davPending()) != 0 {
		t.Fatalf("传成功后应该删掉远程的旧备份：%v %v %v", davErr, err, s.davPending())
	}
	// 直接删除时远程没删掉：报出来，之后再试
	d.set(0, 500)
	if s.webdavDelete(last) == nil || s.davPending()[last] == 0 {
		t.Fatal("远程没删掉要报错并记下")
	}
	d.set(0, 0)
	s.retryDavDeletes()
	if d.has(last) || len(s.davPending()) != 0 {
		t.Fatal("再试应该删掉")
	}
}

// 定时备份没传到 WebDAV：按「系统提醒」通知，旧规则里没有这一项也算勾上；一直失败每天只提醒一次。
func TestBackupFailedNotice(t *testing.T) {
	s, d, _ := davServer(t)
	wait := hookTo(t, s)
	r := newRule("系统提醒", "builtin", "", map[string]any{"mode": "all"}, map[string]any{"builtin": "system-notice"},
		map[string]any{"events": map[string]any{"storageCapacity": true}}, map[string]any{}, defActions(), true)
	if err := s.saveRule(r); err != nil {
		t.Fatal(err)
	}
	task := &schedTask{ID: "t1", Type: "database_backup", Enabled: true, CronExpr: "0 3 * * *", Params: map[string]any{"syncWebDav": true}}
	if err := s.saveTasks([]*schedTask{task}); err != nil {
		t.Fatal(err)
	}
	d.set(401, 0)
	s.runTask(*task, "manual", &schedRun{ID: "r0"})
	s.runTask(*task, "schedule", &schedRun{ID: "r1"})
	s.runTask(*task, "schedule", &schedRun{ID: "r2"})
	if got := wait(1); !strings.Contains(got[0], "没有传到 WebDAV") {
		t.Errorf("%q", got)
	}
	if x := s.loadTasks()[0]; x.LastStat == nil || *x.LastStat != "failed" || !strings.Contains(*x.LastError, "用户名或密码不对") {
		t.Errorf("任务状态不对：%+v", x)
	}
	d.set(0, 0)
	s.runTask(*task, "schedule", &schedRun{ID: "r3"})
	if x := s.loadTasks()[0]; *x.LastStat != "completed" || x.LastError != nil || x.ToldAt != 0 {
		t.Errorf("恢复后要清掉：%+v", x)
	}
	mm(mm(r["condition_json"])["events"])["backupFailed"] = false
	if err := s.saveRule(r); err != nil {
		t.Fatal(err)
	}
	if s.systemRule("backupFailed") != nil {
		t.Error("关掉这一项就不该通知")
	}
}

func TestPlanDue(t *testing.T) {
	s := testServer(t)
	now := cn("2026-01-10 14:00")
	task := func(id, typ, cron, next string) *schedTask {
		return &schedTask{ID: id, Type: typ, Enabled: true, CronExpr: cron, NextRunAt: i64p(cn(next).Unix())}
	}
	off := task("off", "agent_script", "0 4 * * *", "2026-01-10 04:00")
	off.Enabled = false
	tasks := []*schedTask{off, task("late", "agent_script", "0 4 * * *", "2026-01-10 04:00"), task("now", "agent_script", "58 13 * * *", "2026-01-10 13:58"),
		task("backup", "database_backup", "0 3 * * *", "2026-01-10 03:00"), task("later", "agent_script", "0 15 * * *", "2026-01-10 15:00")}
	due, changed := s.planDue(tasks, now)
	if !changed || len(due) != 2 || due[0].ID != "now" || due[1].ID != "backup" {
		t.Fatalf("该跑的不对：%+v", due)
	}
	late := tasks[1]
	if late.LastStat == nil || *late.LastStat != "skipped" || *late.NextRunAt != cn("2026-01-11 04:00").Unix() {
		t.Errorf("错过太久的脚本应该跳过并排下一次：%+v", late)
	}
	if runs, _ := s.loadRuns(200); len(runs) != 1 || runs[0].TaskID != "late" || runs[0].Status != "skipped" {
		t.Errorf("要留一条跳过的记录：%+v", runs)
	}
}

// 删除节点时停用它的脚本任务；面板在脚本执行中途重启过的，记成失败。
func TestTaskLeftovers(t *testing.T) {
	s := testServer(t)
	now := time.Now()
	next := i64p(now.Add(time.Hour).Unix())
	if err := s.saveTasks([]*schedTask{
		{ID: "a", Type: "agent_script", Enabled: true, NextRunAt: next, Params: map[string]any{"sid": "gone"}},
		{ID: "b", Type: "agent_script", Enabled: true, NextRunAt: next, Params: map[string]any{"sid": "alive"}, LastStat: strp("running"), LastRunAt: i64p(now.Unix())},
		{ID: "c", Type: "database_backup", Enabled: true, NextRunAt: next},
	}); err != nil {
		t.Fatal(err)
	}
	s.stopNodeTasks("gone")
	s.closeLostRuns()
	got := s.loadTasks()
	if got[0].Enabled || got[0].NextRunAt != nil || got[0].LastError == nil {
		t.Errorf("节点删了，任务应该停用：%+v", got[0])
	}
	if runs, _ := s.loadRuns(200); !got[1].Enabled || *got[1].LastStat != "failed" || len(runs) != 1 {
		t.Errorf("中途重启的应该记成失败：%+v", got[1])
	}
	if !got[2].Enabled {
		t.Error("备份任务不受影响")
	}
}

// 先建定时备份、后来才配 WebDAV：没启用时照常成功，不报错，记录里写明没有同步；启用后同一个任务自动开始同步。
func TestBackupBeforeWebdav(t *testing.T) {
	s, d, cfg := davServer(t)
	if err := s.store.DeleteSetting("backup.webdav"); err != nil {
		t.Fatal(err)
	}
	var logged bytes.Buffer
	s.log = slog.New(slog.NewTextHandler(&logged, nil))
	if c := s.webdavCfg(); !c.Enabled || c.on() {
		t.Fatalf("没设置过的开关默认开着，但没填地址不算启用：%+v", c)
	}
	p, err := validateTask("database_backup", "备份", "0 3 * * *", nil)
	if err != nil || p["syncWebDav"] != true {
		t.Fatal(p, err)
	}
	if err := s.saveTasks([]*schedTask{{ID: "t1", Type: "database_backup", Enabled: true, CronExpr: "0 3 * * *", Params: p}}); err != nil {
		t.Fatal(err)
	}
	m := http.NewServeMux()
	reg := func(p string, h http.HandlerFunc) { m.HandleFunc(p, h) }
	s.backupRoutes(reg)
	s.schedRoutes(reg)
	run := func(id string, on bool) schedRun { // 跑一次，返回这次的记录
		t.Helper()
		s.runTask(*s.loadTasks()[0], "schedule", &schedRun{ID: id, TaskID: "t1"})
		if x := s.loadTasks()[0]; x.LastStat == nil || *x.LastStat != "completed" || x.LastError != nil || x.ToldAt != 0 {
			t.Errorf("不能记成失败，也不发失败通知：%+v", x)
		}
		if r := do(m.ServeHTTP, "GET", "/api/admin/database-backups", ""); mm(mm(r["data"])["webdav"])["enabled"] != on {
			t.Errorf("备份列表里的 WebDAV：%v", r)
		}
		if r := do(m.ServeHTTP, "GET", "/api/admin/scheduled-tasks", ""); mm(mm(mm(r["data"])["taskTypeOptions"])["database_backup"])["webdavEnabled"] != on {
			t.Errorf("定时任务里的 WebDAV：%v", r)
		}
		runs, err := s.loadRuns(1)
		if err != nil || len(runs) != 1 || runs[0].ID != id || runs[0].Status != "completed" || runs[0].Result["backup"] == nil {
			t.Fatalf("%+v %v", runs, err)
		}
		return runs[0]
	}
	if r := run("r1", false); r.Result["note"] != "没有同步：WebDAV 未启用" || len(d.files) != 0 {
		t.Errorf("要写明没有同步：%+v", r)
	}
	if l := logged.String(); strings.Contains(l, "level=WARN") || strings.Contains(l, "level=ERROR") || s.davError() != "" {
		t.Errorf("不该有报错：%s %s", l, s.davError())
	}
	if r := do(verified(t, s, s.saveSettings), "POST", "/admin/setting", `{"database_backups_storage.webdav.base_url":"`+cfg.BaseURL+`"}`); r["_status"] != 200 || !s.webdavCfg().on() {
		t.Fatalf("填好地址就该启用：%v", r)
	}
	if r := run("r2", true); r.Result["note"] != nil || !d.has(fmtStr(r.Result["backup"])) {
		t.Errorf("启用后应该自动同步：%+v", r)
	}
}

// WebDAV 的开关：没填地址不能打开，只改别的项不拦；以前保存成关着的不变，也不去检测。
func TestWebdavSwitch(t *testing.T) {
	s, d, cfg := davServer(t)
	const k = `"database_backups_storage.webdav.`
	h := verified(t, s, s.saveSettings)
	save := func(body string) map[string]any { return do(h, "POST", "/admin/setting", "{"+body+"}") }
	addr := k + `base_url":"` + cfg.BaseURL + `"`
	if err := s.store.DeleteSetting("backup.webdav"); err != nil {
		t.Fatal(err)
	}
	if r := save(k + `username":"u"`); r["_status"] != 200 {
		t.Errorf("只改用户名：%v", r)
	}
	if r := save(k + `enabled":true`); r["_status"] != 400 {
		t.Errorf("没填地址不能启用：%v", r)
	}
	d.set(401, 0)
	if r := save(addr); !strings.Contains(fmtStr(mm(r["data"])["webdavError"]), "用户名或密码不对") {
		t.Errorf("启用着的要检测：%v", r)
	}
	set(t, s, "backup.webdav", webdavConfig{})
	if r := save(addr); r["_status"] != 200 || mm(r["data"])["webdavError"] != "" || s.webdavCfg().on() {
		t.Errorf("保存成关着的要一直关着：%v %+v", r, s.webdavCfg())
	}
}

// 换了地址、用户名或根目录：以前传的不在新地方，显示未同步，能补传。位置没变就不动。
func TestWebdavMoved(t *testing.T) {
	s, d, cfg := davServer(t)
	name, davErr, err := s.createBackup(true, false, nil)
	if err != nil || davErr != nil {
		t.Fatal(davErr, err)
	}
	onDav := func() bool { return mm(s.backupList()[0]["storage"])["webdav"] == true }
	h := verified(t, s, s.saveSettings)
	save := func(k, v string) {
		t.Helper()
		if r := do(h, "POST", "/admin/setting", `{"database_backups_storage.webdav.`+k+`":"`+v+`"}`); r["_status"] != 200 {
			t.Fatal(r)
		}
	}
	save("base_url", cfg.BaseURL+"/")
	save("root_path", cfg.RootPath)
	save("password", "new")
	if !onDav() {
		t.Fatal("位置没变，同步记录不该清空")
	}
	for _, x := range [][2]string{{"base_url", cfg.BaseURL + "/dav"}, {"username", "other"}, {"root_path", "/new"}} {
		s.queueDavDelete(name)
		save(x[0], x[1])
		if onDav() || len(s.davPending()) != 0 {
			t.Errorf("改了 %s，应该显示未同步", x[0])
		}
		if err := s.webdavPut(s.webdavCfg(), name); err != nil || !onDav() || !d.has(name) {
			t.Errorf("改了 %s 以后要能补传：%v", x[0], err)
		}
	}
}

// 没勾「同步 WebDAV」的定时备份，清理本机旧备份时不动 WebDAV 上的；勾着的一起清理。
func TestPruneRemote(t *testing.T) {
	s, d, _ := davServer(t)
	for _, ticked := range []bool{false, true} {
		old, davErr, err := s.createBackup(true, true, nil)
		if err != nil || davErr != nil {
			t.Fatal(davErr, err)
		}
		hourAgo := time.Now().Add(-time.Hour)
		if err := os.Chtimes(s.backupDir()+"/"+old, hourAgo, hourAgo); err != nil {
			t.Fatal(err)
		}
		task := schedTask{ID: "t1", Type: "database_backup", Params: map[string]any{"syncWebDav": ticked,
			"retention": map[string]any{"mode": "count", "keepCount": float64(1), "cleanupWebDav": true}}}
		if _, err := s.doTask(task, &schedRun{}); err != nil {
			t.Fatal(err)
		}
		if fileExists(s.backupDir()+"/"+old) || d.has(old) == ticked {
			t.Errorf("勾着同步=%v：本机的应该清掉，WebDAV 上的还在=%v", ticked, d.has(old))
		}
	}
}

// 地址打错时，有的网站对什么都回 200 加一个网页：不能当成传好了，不然备份其实哪儿都没存。
func TestWebdavFakeSuccess(t *testing.T) {
	_, _, cfg := davServer(t)
	head := func(w http.ResponseWriter) {}
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if _, _ = io.Copy(io.Discard, r.Body); r.Method == http.MethodHead {
			head(w)
		}
	}))
	defer ts.Close()
	cfg.BaseURL = ts.URL
	for _, c := range []struct {
		name string
		head func(w http.ResponseWriter)
		ok   bool
	}{
		{"网页", func(w http.ResponseWriter) { w.Header().Set("Content-Type", "text/html; charset=utf-8") }, false},
		{"大小不对", func(w http.ResponseWriter) { w.Header().Set("Content-Length", "3") }, false},
		{"大小对", func(w http.ResponseWriter) { w.Header().Set("Content-Length", "7") }, true},
		{"跳转到网盘直链", func(w http.ResponseWriter) { w.Header().Set("Location", "http://127.0.0.1:1/"); w.WriteHeader(302) }, true},
		{"不支持查询", func(w http.ResponseWriter) { w.WriteHeader(405) }, true},
	} {
		head = c.head
		if err := webdavCheck(cfg); (err == nil) != c.ok {
			t.Errorf("%s：%v", c.name, err)
		}
	}
}
