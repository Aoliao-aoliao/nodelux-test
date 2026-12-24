package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

// 定时任务：数据库定时备份、节点脚本。
// 时间按北京时间（UTC+8）解释 Cron。

// ---------- Cron ----------

type cronSpec struct {
	min, hour, dom, mon, dow uint64
	domStar, dowStar         bool
}

func parseCronField(f string, lo, hi int) (uint64, bool, error) {
	var bits uint64
	star := f == "*"
	for _, part := range strings.Split(f, ",") {
		step := 1
		if i := strings.Index(part, "/"); i >= 0 {
			n, err := strconv.Atoi(part[i+1:])
			if err != nil || n < 1 || n > hi {
				return 0, false, fmt.Errorf("步长 %q 不对", part)
			}
			step, part = n, part[:i]
		}
		a, b := lo, hi
		switch {
		case part == "*":
		case strings.Contains(part, "-"):
			x := strings.SplitN(part, "-", 2)
			var e1, e2 error
			a, e1 = strconv.Atoi(x[0])
			b, e2 = strconv.Atoi(x[1])
			if e1 != nil || e2 != nil || a > b {
				return 0, false, fmt.Errorf("范围 %q 不对", part)
			}
		default:
			n, err := strconv.Atoi(part)
			if err != nil {
				return 0, false, fmt.Errorf("值 %q 不对", part)
			}
			a, b = n, n
			if step > 1 {
				b = hi
			}
		}
		if a < lo || b > hi {
			return 0, false, fmt.Errorf("%q 超出 %d–%d", part, lo, hi)
		}
		for v := a; v <= b; v += step {
			bits |= 1 << uint(v)
		}
	}
	return bits, star, nil
}

func parseCron(expr string) (*cronSpec, error) {
	f := strings.Fields(expr)
	if len(f) != 5 {
		return nil, errors.New("需要 5 段：分 时 日 月 周")
	}
	c := &cronSpec{}
	var err error
	if c.min, _, err = parseCronField(f[0], 0, 59); err != nil {
		return nil, fmt.Errorf("分钟：%w", err)
	}
	if c.hour, _, err = parseCronField(f[1], 0, 23); err != nil {
		return nil, fmt.Errorf("小时：%w", err)
	}
	if c.dom, c.domStar, err = parseCronField(f[2], 1, 31); err != nil {
		return nil, fmt.Errorf("日：%w", err)
	}
	if c.mon, _, err = parseCronField(f[3], 1, 12); err != nil {
		return nil, fmt.Errorf("月：%w", err)
	}
	if c.dow, c.dowStar, err = parseCronField(f[4], 0, 7); err != nil {
		return nil, fmt.Errorf("周：%w", err)
	}
	if c.dow&(1<<7) != 0 {
		c.dow |= 1 // 7 也是周日
	}
	return c, nil
}

func (c *cronSpec) dayOK(t time.Time) bool {
	d := c.dom&(1<<uint(t.Day())) != 0
	w := c.dow&(1<<uint(t.Weekday())) != 0
	if c.domStar || c.dowStar {
		return d && w
	}
	return d || w
}

// next 返回 after 之后（不含）第一个匹配的时间，找不到返回零值。
func (c *cronSpec) next(after time.Time) time.Time {
	t := after.In(cst).Truncate(time.Minute).Add(time.Minute)
	end := t.AddDate(5, 0, 0)
	for t.Before(end) {
		if c.mon&(1<<uint(t.Month())) == 0 {
			t = time.Date(t.Year(), t.Month()+1, 1, 0, 0, 0, 0, cst)
			continue
		}
		if !c.dayOK(t) {
			t = time.Date(t.Year(), t.Month(), t.Day()+1, 0, 0, 0, 0, cst)
			continue
		}
		if c.hour&(1<<uint(t.Hour())) == 0 {
			t = time.Date(t.Year(), t.Month(), t.Day(), t.Hour()+1, 0, 0, 0, cst)
			continue
		}
		if c.min&(1<<uint(t.Minute())) == 0 {
			t = t.Add(time.Minute)
			continue
		}
		return t
	}
	return time.Time{}
}

// ---------- 任务 ----------

type schedTask struct {
	ID        string         `json:"id"`
	Type      string         `json:"type"`
	Name      string         `json:"name"`
	Enabled   bool           `json:"enabled"`
	CronExpr  string         `json:"cronExpr"`
	Params    map[string]any `json:"params"`
	LastRunAt *int64         `json:"lastRunAt"`
	NextRunAt *int64         `json:"nextRunAt"`
	LastStat  *string        `json:"lastStatus"`
	LastError *string        `json:"lastError"`
	ToldAt    int64          `json:"toldAt,omitempty"` // 上次发失败通知的时间
	CreatedAt int64          `json:"createdAt"`
	UpdatedAt int64          `json:"updatedAt"`
}

type schedRun struct {
	ID            string         `json:"id"`
	TaskID        string         `json:"taskId"`
	TaskName      string         `json:"taskName"`
	Type          string         `json:"type"`
	Status        string         `json:"status"`
	TriggerSource string         `json:"triggerSource"`
	StartedAt     int64          `json:"startedAt"`
	FinishedAt    int64          `json:"finishedAt,omitempty"`
	Error         string         `json:"error,omitempty"`
	Result        map[string]any `json:"result,omitempty"`
	AgentRun      map[string]any `json:"agentRun,omitempty"`
	CreatedAt     int64          `json:"createdAt"`
}

var taskTypes = []map[string]any{{"type": "database_backup", "label": "数据库备份"}, {"type": "agent_script", "label": "节点脚本"}}

func typeLabel(t string) string {
	for _, x := range taskTypes {
		if x["type"] == t {
			return x["label"].(string)
		}
	}
	return t
}

var (
	schedMu      sync.Mutex
	schedInFl    = map[string]bool{}
	schedJobs    = map[string]*schedRun{}
	schedLastTik int64
)

func (s *Server) loadTasks() []*schedTask {
	var v []*schedTask
	_, _ = s.store.GetSetting("sched.tasks", &v)
	return v
}

func (s *Server) saveTasks(v []*schedTask) error { return s.store.SetSetting("sched.tasks", v) }

// setTask 改一个任务的记录并保存；任务已删除就不动。调用方持有 schedMu。
func (s *Server) setTask(id string, f func(*schedTask)) {
	tasks := s.loadTasks()
	for _, x := range tasks {
		if x.ID == id {
			f(x)
			_ = s.saveTasks(tasks)
			return
		}
	}
}

// autoBackupOn 有没有启用着的数据库定时备份
func (s *Server) autoBackupOn() bool {
	return slices.ContainsFunc(s.loadTasks(), func(t *schedTask) bool { return t.Type == "database_backup" && t.Enabled })
}

func i64p(v int64) *int64   { return &v }
func strp(v string) *string { return &v }

func (t *schedTask) plan(now time.Time) {
	t.NextRunAt = nil
	if !t.Enabled {
		return
	}
	if c, err := parseCron(t.CronExpr); err == nil {
		if n := c.next(now); !n.IsZero() {
			t.NextRunAt = i64p(n.Unix())
		}
	}
}

func taskView(t *schedTask) map[string]any {
	b, _ := json.Marshal(t)
	var m map[string]any
	_ = json.Unmarshal(b, &m)
	m["typeLabel"] = typeLabel(t.Type)
	return m
}

// validateTask 检查名称、Cron 和参数，返回规范化后的参数。
func validateTask(typ, name, cronExpr string, params map[string]any) (map[string]any, error) {
	if strings.TrimSpace(name) == "" || len([]rune(name)) > 64 {
		return nil, errors.New("任务名称需为 1–64 个字")
	}
	if badNameChars(name) {
		return nil, errors.New(badNameMsg)
	}
	if _, err := parseCron(cronExpr); err != nil {
		return nil, fmt.Errorf("Cron 表达式无效：%w", err)
	}
	switch typ {
	case "database_backup":
		out := map[string]any{"syncWebDav": params["syncWebDav"] != false, "retention": map[string]any{"mode": "none"}}
		if rt, _ := params["retention"].(map[string]any); rt != nil && rt["mode"] == "count" {
			k, _ := rt["keepCount"].(float64)
			if k < 1 || k > 1000 || k != float64(int(k)) {
				return nil, errors.New("保留份数需为 1–1000 的整数")
			}
			out["retention"] = map[string]any{"mode": "count", "keepCount": int(k), "cleanupWebDav": rt["cleanupWebDav"] != false}
		}
		return out, nil
	case "agent_script":
		sid, _ := params["sid"].(string)
		script, _ := params["script"].(string)
		to, _ := params["timeoutSec"].(float64)
		if strings.TrimSpace(sid) == "" {
			return nil, errors.New("选择执行脚本的 Linux 节点")
		}
		if strings.TrimSpace(script) == "" || len(script) > 32<<10 {
			return nil, errors.New("节点脚本不能为空，且不超过 32 KiB")
		}
		if to < 1 || to > 600 || to != float64(int(to)) {
			return nil, errors.New("脚本超时必须是 1–600 秒的整数")
		}
		return map[string]any{"sid": strings.TrimSpace(sid), "script": script, "timeoutSec": int(to)}, nil
	}
	return nil, errors.New("不支持的任务类型")
}

func (s *Server) doTask(t schedTask, run *schedRun) (map[string]any, error) {
	res, err := map[string]any{}, error(nil)
	switch t.Type {
	case "database_backup":
		syncDav, _ := t.Params["syncWebDav"].(bool)
		if syncDav && !s.webdavCfg().on() { // 勾着同步，但 WebDAV 没启用：备份只在本机，记录里要写明
			res["note"] = "没有同步：WebDAV 未启用"
		}
		var name string
		var davErr error
		name, davErr, err = s.createBackup(syncDav, true, nil)
		if err == nil {
			res["backup"] = name
			if rt, _ := t.Params["retention"].(map[string]any); rt != nil && rt["mode"] == "count" {
				k, _ := rt["keepCount"].(float64)
				del, _, _ := s.pruneBackups(int(k), syncDav && rt["cleanupWebDav"] != false, true) // 没勾同步的，WebDAV 上的不动
				res["pruned"] = len(del)
			}
			if davErr != nil { // 本机那份是好的，但异地备份断了，要让人看到
				err = fmt.Errorf("本机已备份，但没有传到 WebDAV：%w", davErr)
			}
		}
	case "agent_script":
		var ar map[string]any
		ar, err = s.runAgentScript(t.Params)
		schedMu.Lock() // 「立即执行」和查进度的请求可能正在读这条记录
		run.AgentRun = ar
		schedMu.Unlock()
		if code, okC := ar["exitCode"].(int); okC {
			res["exitCode"] = code
		}
	default:
		err = errors.New("不支持的任务类型")
	}
	return res, err
}

// runTask 执行一次任务并记录。
func (s *Server) runTask(t schedTask, trigger string, run *schedRun) {
	res, err := map[string]any{}, errors.New("任务执行时内部出错，详情见系统日志")
	func() {
		defer guard(s.log, "定时任务")
		res, err = s.doTask(t, run)
	}()
	if res == nil {
		res = map[string]any{}
	}
	now := time.Now().Unix()
	schedMu.Lock()
	run.FinishedAt = now
	run.Result = res
	st := "completed"
	if err != nil {
		st, run.Error = "failed", err.Error()
	}
	run.Status = st
	delete(schedInFl, t.ID)
	tell := false
	s.setTask(t.ID, func(x *schedTask) {
		x.LastRunAt = i64p(now)
		x.LastStat = strp(st)
		if err == nil {
			x.LastError, x.ToldAt = nil, 0
			return
		}
		x.LastError = strp(err.Error())
		if tell = t.Type == "database_backup" && trigger == "schedule" && now-x.ToldAt > 20*3600; tell { // 一直失败时每天最多提醒一次
			x.ToldAt = now
		}
	})
	s.addRun(*run)
	schedMu.Unlock()
	if err != nil {
		s.log.Warn("定时任务失败", "task", t.Name, "err", err, "source", "system")
	}
	if tell {
		s.backupFailed(res["backup"] != nil, err.Error())
	}
}

// backupFailed 定时备份出问题时，按「系统提醒」规则通知。
func (s *Server) backupFailed(local bool, why string) {
	defer guard(s.log, "备份通知")
	r := s.systemRule("backupFailed")
	if r == nil {
		return
	}
	title := "定时备份失败"
	if local {
		title = "定时备份没有传到 WebDAV"
	}
	s.emit(r, nEvent{TargetKey: "system:backupFailed", Phase: "notice", Severity: "warning", Category: "other", Title: title,
		Body: why + "\n处理好后，可以到「定时任务」里点「立即执行」再备份一次", Type: "backupFailed"})
}

// 到点后最多晚多久还补跑节点脚本（面板没在运行、上一次没跑完都会错过）。
const scriptLate = 5 * 60

// planDue 挑出到点该跑的任务，给它们排好下一次。错过太久的节点脚本不补跑：比如凌晨重启节点的脚本，不能等到白天面板启动时才跑。
// 调用方持有 schedMu。
func (s *Server) planDue(tasks []*schedTask, now time.Time) (due []schedTask, changed bool) {
	for _, t := range tasks {
		if !t.Enabled {
			continue
		}
		if t.NextRunAt == nil {
			t.plan(now)
			changed = true
			continue
		}
		at := *t.NextRunAt
		if at > now.Unix() || schedInFl[t.ID] {
			continue
		}
		if t.Type == "agent_script" && now.Unix()-at > scriptLate {
			why := time.Unix(at, 0).In(cst).Format("01-02 15:04") + " 到点时面板没在运行或上一次还没跑完，已跳过，没有补跑"
			t.LastStat, t.LastError = strp("skipped"), strp(why)
			s.addRun(schedRun{ID: randHex(8), TaskID: t.ID, TaskName: t.Name, Type: t.Type, Status: "skipped", TriggerSource: "schedule",
				Error: why, CreatedAt: now.Unix()})
		} else {
			due = append(due, *t)
		}
		t.plan(now)
		changed = true
	}
	return
}

// replan 系统时间跳到过将来、又改回来了：下次执行排到了很久以后，重新排。
func replan(tasks []*schedTask, now time.Time) (moved bool) {
	for _, t := range tasks {
		if t.NextRunAt == nil {
			continue
		}
		if c, err := parseCron(t.CronExpr); err == nil {
			if n := c.next(now); !n.IsZero() && *t.NextRunAt > n.Unix() {
				t.NextRunAt, moved = i64p(n.Unix()), true
			}
		}
	}
	return
}

// closeLostRuns 面板在脚本执行中途重启过：把停在「执行中」的任务记成失败。
func (s *Server) closeLostRuns() {
	schedMu.Lock()
	defer schedMu.Unlock()
	for _, t := range s.loadTasks() {
		if t.LastStat == nil || *t.LastStat != "running" || schedInFl[t.ID] {
			continue
		}
		why, now := "执行中途面板重启了，不知道有没有跑完", time.Now().Unix()
		s.setTask(t.ID, func(x *schedTask) { x.LastStat, x.LastError = strp("failed"), strp(why) })
		run := schedRun{ID: randHex(8), TaskID: t.ID, TaskName: t.Name, Type: t.Type, Status: "failed", TriggerSource: "schedule", Error: why, CreatedAt: now}
		if t.LastRunAt != nil {
			run.StartedAt = *t.LastRunAt
		}
		s.addRun(run)
	}
}

// stopNodeTasks 删除节点时，停用绑在它上面的脚本任务。
func (s *Server) stopNodeTasks(sid string) {
	schedMu.Lock()
	defer schedMu.Unlock()
	tasks, n := s.loadTasks(), 0
	for _, t := range tasks {
		if t.Type == "agent_script" && t.Enabled && t.Params["sid"] == sid {
			t.Enabled, t.NextRunAt, t.LastError = false, nil, strp("节点已删除，任务已停用")
			n++
		}
	}
	if n > 0 {
		_ = s.saveTasks(tasks)
		s.log.Info("节点已删除，停用绑在它上面的定时脚本", "sid", sid, "count", n, "source", "system")
	}
}

// taskGone 没找到要改的任务：任务列表没读出来的，不能说成不存在。
func (s *Server) taskGone(w http.ResponseWriter) {
	if s.store.ReadFailed("sched.tasks") {
		legacyFail(w, 503, "DB_READ_FAILED", dbDownText)
		return
	}
	legacyFail(w, 404, "NOT_FOUND", "任务不存在")
}

// startRun 起一次执行（同一任务同时只跑一个）。
func (s *Server) startRun(t schedTask, trigger string) (*schedRun, error) {
	schedMu.Lock()
	if schedInFl[t.ID] {
		schedMu.Unlock()
		return nil, errors.New("该任务正在执行")
	}
	now := time.Now().Unix()
	run := &schedRun{ID: randHex(8), TaskID: t.ID, TaskName: t.Name, Type: t.Type, Status: "running", TriggerSource: trigger, StartedAt: now, CreatedAt: now}
	schedInFl[t.ID] = true
	for id, j := range schedJobs {
		if j.FinishedAt > 0 && now-j.FinishedAt > 3600 {
			delete(schedJobs, id)
		}
	}
	schedJobs[run.ID] = run
	if t.Type == "agent_script" { // 先记下「执行中」，中途重启也能看出这次没跑完
		s.setTask(t.ID, func(x *schedTask) { x.LastRunAt, x.LastStat, x.LastError = i64p(now), strp("running"), nil })
	}
	schedMu.Unlock()
	go s.runTask(t, trigger, run)
	return run, nil
}

// RunScheduler 每 30 秒检查一次到点的任务。
func (s *Server) RunScheduler(ctx context.Context) {
	s.closeLostRuns()
	tk := time.NewTicker(30 * time.Second)
	defer tk.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tk.C:
		}
		for _, t := range s.dueTasks(time.Now()) {
			_, _ = s.startRun(t, "schedule")
		}
	}
}

// dueTasks 现在到点该跑的任务，并记下它们的下一次。
func (s *Server) dueTasks(now time.Time) []schedTask {
	schedMu.Lock()
	defer schedMu.Unlock()
	back := schedLastTik == 0 || now.Unix() < schedLastTik-300
	schedLastTik = now.Unix()
	tasks := s.loadTasks()
	moved := back && replan(tasks, now)
	due, changed := s.planDue(tasks, now)
	if (changed || moved) && s.saveTasks(tasks) != nil {
		return nil // 下一次记不下来（硬盘满了）：先不跑，不然每半分钟都会再跑一遍；存得进去了马上补上
	}
	return due
}

// ---------- 路由 ----------

func (s *Server) schedRoutes(a func(string, http.HandlerFunc)) {
	const base = "/api/admin/scheduled-tasks"
	s.schedRunRoutes(a)
	a("GET "+base, func(w http.ResponseWriter, r *http.Request) {
		limit, _ := strconv.Atoi(r.URL.Query().Get("runLimit"))
		if limit <= 0 || limit > 200 {
			limit = 200
		}
		lack := unread()
		schedMu.Lock()
		tasks := s.loadTasks()
		inFl := len(schedInFl)
		lastTick := schedLastTik
		schedMu.Unlock()
		runs, err := s.loadRuns(limit)
		counts, err1 := s.runCounts()
		stats, err2 := s.runStats(time.Now().Unix() - 86400)
		tv := []map[string]any{}
		due := 0
		for _, t := range tasks {
			v := taskView(t)
			v["runCount"] = counts[t.ID]
			tv = append(tv, v)
			if t.Enabled && t.NextRunAt != nil && *t.NextRunAt <= time.Now().Unix() {
				due++
			}
		}
		names := map[string]string{}
		list, err3 := s.store.Servers()
		for _, v := range list {
			names[v.SID] = v.Name
		}
		davOn, nodes := s.webdavCfg().on(), s.scriptNodes()
		if errors.Join(err, err1, err2, err3) != nil || lack() || s.store.ReadFailed("sched.tasks") { // 没读全：不能显示成没有任务、没有节点
			legacyFail(w, 503, "DB_READ_FAILED", dbDownText)
			return
		}
		legacyOK(w, map[string]any{"tasks": tv, "runs": runs, "runStats": stats, "taskTypes": taskTypes,
			"taskTypeOptions": map[string]any{"database_backup": map[string]any{"webdavEnabled": davOn},
				"agent_script": map[string]any{"nodes": nodes, "serverNames": names, "available": true}},
			"scheduler": map[string]any{"running": true, "inFlight": inFl > 0, "paused": false, "intervalMs": 30000, "maxPerTick": 20,
				"lastTickAt": lastTick, "dueCount": due, "oldestDueAt": nil, "backlogLagSec": 0, "inFlightTasks": inFl,
				"lastRunSummary": map[string]any{"processed": 0, "completed": 0, "failed": 0, "skipped": 0, "queued": 0}},
			"timezone": "Asia/Shanghai"})
	})
	a("GET "+base+"/cron/validate", func(w http.ResponseWriter, r *http.Request) {
		expr := strings.Join(strings.Fields(r.URL.Query().Get("expr")), " ")
		c, err := parseCron(expr)
		if err != nil {
			legacyFail(w, 400, "INVALID_CRON", "Cron 表达式无效："+err.Error())
			return
		}
		var next any
		if n := c.next(time.Now()); !n.IsZero() {
			next = n.Unix()
		}
		legacyOK(w, map[string]any{"expr": expr, "valid": true, "nextRunAt": next})
	})
	a("POST "+base, func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Type     string         `json:"type"`
			Name     string         `json:"name"`
			Enabled  bool           `json:"enabled"`
			CronExpr string         `json:"cronExpr"`
			Params   map[string]any `json:"params"`
		}
		if err := readJSON(r, &body); err != nil {
			legacyFail(w, 400, "INVALID_BODY", "参数不正确")
			return
		}
		body.CronExpr = strings.Join(strings.Fields(body.CronExpr), " ")
		params, err := validateTask(body.Type, strings.TrimSpace(body.Name), body.CronExpr, body.Params)
		if err != nil {
			legacyFail(w, 400, "INVALID_TASK", err.Error())
			return
		}
		now := time.Now()
		t := &schedTask{ID: "task-" + randHex(6), Type: body.Type, Name: strings.TrimSpace(body.Name), Enabled: body.Enabled,
			CronExpr: body.CronExpr, Params: params, CreatedAt: now.Unix(), UpdatedAt: now.Unix()}
		t.plan(now)
		schedMu.Lock()
		tasks := s.loadTasks()
		if body.Type == "database_backup" {
			for _, x := range tasks {
				if x.Type == "database_backup" {
					schedMu.Unlock()
					legacyFail(w, 409, "TASK_EXISTS", "已有数据库定时备份任务，请直接编辑")
					return
				}
			}
		}
		if len(tasks) >= 50 {
			schedMu.Unlock()
			legacyFail(w, 400, "TOO_MANY", "最多 50 个定时任务")
			return
		}
		err = s.saveTasks(append(tasks, t))
		schedMu.Unlock()
		if err != nil {
			legacyFail(w, 500, "SAVE_FAILED", "保存失败")
			return
		}
		s.audit(r, "scheduled_task_created", map[string]any{"id": t.ID, "name": t.Name})
		legacyOK(w, taskView(t))
	})
	a("PATCH "+base+"/{id}", func(w http.ResponseWriter, r *http.Request) {
		var body map[string]json.RawMessage
		if err := readJSON(r, &body); err != nil {
			legacyFail(w, 400, "INVALID_BODY", "参数不正确")
			return
		}
		schedMu.Lock()
		defer schedMu.Unlock()
		tasks := s.loadTasks()
		var t *schedTask
		for _, x := range tasks {
			if x.ID == r.PathValue("id") {
				t = x
			}
		}
		if t == nil {
			s.taskGone(w)
			return
		}
		nt := *t
		if v, okk := body["name"]; okk {
			_ = json.Unmarshal(v, &nt.Name)
			nt.Name = strings.TrimSpace(nt.Name)
		}
		if v, okk := body["enabled"]; okk {
			_ = json.Unmarshal(v, &nt.Enabled)
		}
		if v, okk := body["cronExpr"]; okk {
			_ = json.Unmarshal(v, &nt.CronExpr)
			nt.CronExpr = strings.Join(strings.Fields(nt.CronExpr), " ")
		}
		params := nt.Params
		if v, okk := body["params"]; okk {
			params = nil
			_ = json.Unmarshal(v, &params)
		} else {
			// 已保存的参数是规范化后的，转回请求格式再校验
			b, _ := json.Marshal(nt.Params)
			params = nil
			_ = json.Unmarshal(b, &params)
		}
		p, err := validateTask(nt.Type, nt.Name, nt.CronExpr, params)
		if err != nil {
			legacyFail(w, 400, "INVALID_TASK", err.Error())
			return
		}
		nt.Params = p
		nt.UpdatedAt = time.Now().Unix()
		nt.plan(time.Now())
		*t = nt
		if err := s.saveTasks(tasks); err != nil {
			legacyFail(w, 500, "SAVE_FAILED", "保存失败")
			return
		}
		s.audit(r, "scheduled_task_updated", map[string]any{"id": t.ID, "name": t.Name, "enabled": t.Enabled})
		legacyOK(w, taskView(t))
	})
	a("DELETE "+base+"/{id}", func(w http.ResponseWriter, r *http.Request) {
		schedMu.Lock()
		defer schedMu.Unlock()
		tasks := s.loadTasks()
		out := tasks[:0]
		found := false
		for _, x := range tasks {
			if x.ID == r.PathValue("id") {
				found = true
				continue
			}
			out = append(out, x)
		}
		if !found {
			s.taskGone(w)
			return
		}
		if err := s.saveTasks(out); err != nil {
			legacyFail(w, 500, "SAVE_FAILED", "删除失败，请重试")
			return
		}
		s.dropRuns(out)
		s.audit(r, "scheduled_task_deleted", map[string]any{"id": r.PathValue("id")})
		legacyOK(w, map[string]any{"deleted": true})
	})
	a("POST "+base+"/{id}/run-now", func(w http.ResponseWriter, r *http.Request) {
		schedMu.Lock()
		var t *schedTask
		for _, x := range s.loadTasks() {
			if x.ID == r.PathValue("id") {
				t = x
			}
		}
		schedMu.Unlock()
		if t == nil {
			s.taskGone(w)
			return
		}
		run, err := s.startRun(*t, "manual")
		if err != nil {
			legacyFail(w, 409, "TASK_RUNNING", err.Error())
			return
		}
		s.audit(r, "scheduled_task_run", map[string]any{"id": t.ID, "name": t.Name})
		schedMu.Lock()
		job := *run
		schedMu.Unlock()
		legacyOK(w, map[string]any{"jobId": run.ID, "job": job})
	})
	a("GET "+base+"/jobs/{id}", func(w http.ResponseWriter, r *http.Request) {
		schedMu.Lock()
		j := schedJobs[r.PathValue("id")]
		var v schedRun
		if j != nil {
			v = *j
		}
		schedMu.Unlock()
		if j == nil {
			legacyFail(w, 404, "NOT_FOUND", "任务执行记录不存在或已过期")
			return
		}
		legacyOK(w, v)
	})
}
