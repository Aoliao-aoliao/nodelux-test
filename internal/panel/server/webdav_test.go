package server

import (
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeDav 假的 WebDAV：put、del 不为 0 时按它返回失败状态。
type fakeDav struct {
	mu       sync.Mutex
	files    map[string]string
	put, del int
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
	switch r.Method {
	case "MKCOL":
		w.WriteHeader(405) // 目录已经有了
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
	for code, want := range map[int]string{401: "用户名或密码不对", 403: "没有写入权限", 507: "空间不够", 302: "跳转", 409: "远程目录不存在", 405: "不是 WebDAV 地址"} {
		d.set(code, 0)
		if err := webdavCheck(cfg); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("HTTP %d：%v", code, err)
		}
	}
	cfg.BaseURL = "http://127.0.0.1:1"
	if err := webdavCheck(cfg); err == nil || strings.Contains(err.Error(), "http://") {
		t.Errorf("连不上要报错，不带网址：%v", err)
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
