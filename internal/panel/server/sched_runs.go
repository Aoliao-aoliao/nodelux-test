package server

// 定时任务的执行记录：一次一行，最多留 200 次。脚本输出可能很大，列表里不带，点开某一次才读。

import (
	"database/sql"
	"encoding/json"
	"errors"
	"maps"
	"net/http"

	"nodelux/internal/panel/store"
)

func init() {
	store.RegisterSchema(
		`CREATE TABLE IF NOT EXISTS sched_runs(id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL UNIQUE, task_id TEXT NOT NULL,
		data TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '')`,
		`CREATE INDEX IF NOT EXISTS sched_runs_task ON sched_runs(task_id, id)`)
}

// addRun 记一条执行记录。data 是列表用的（不带输出），有输出的完整内容另放 detail。
func (s *Server) addRun(r schedRun) {
	full, _ := json.Marshal(r)
	data, detail := string(full), ""
	if out, _ := r.AgentRun["output"].(string); out != "" {
		ar := maps.Clone(r.AgentRun)
		delete(ar, "output")
		ar["hasOutput"] = true
		r.AgentRun = ar
		b, _ := json.Marshal(r)
		data, detail = string(b), string(full)
	}
	if _, err := s.store.DB.Exec(`INSERT INTO sched_runs(run_id,task_id,data,detail) VALUES(?,?,?,?) ON CONFLICT(run_id) DO NOTHING`,
		r.ID, r.TaskID, data, detail); err != nil {
		s.log.Error("定时任务的执行记录没存进去", "task", r.TaskName, "err", err, "source", "system")
		return
	}
	_, _ = s.store.DB.Exec(`DELETE FROM sched_runs WHERE id NOT IN (SELECT id FROM sched_runs ORDER BY id DESC LIMIT 200)`)
}

// loadRuns 最近 n 次执行，新的在前，不带脚本输出。
func (s *Server) loadRuns(n int) ([]schedRun, error) {
	out := []schedRun{}
	rows, err := s.store.DB.Query(`SELECT data FROM sched_runs ORDER BY id DESC LIMIT ?`, n)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var d string
		var r schedRun
		if rows.Scan(&d) == nil && json.Unmarshal([]byte(d), &r) == nil {
			out = append(out, r)
		}
	}
	return out, rows.Err()
}

// moveRuns 旧版本把执行记录整个存在一行设置里，搬到表里。
func (s *Server) moveRuns() {
	var old []schedRun
	if found, err := s.store.GetSetting("sched.runs", &old); !found || err != nil {
		return
	}
	for i := len(old) - 1; i >= 0; i-- { // 原来新的在前
		s.addRun(old[i])
	}
	_ = s.store.DeleteSetting("sched.runs")
}

// runDetail 某一次执行的完整记录，带脚本输出。
func (s *Server) runDetail(where, id string) (json.RawMessage, error) {
	var data, detail string
	err := s.store.DB.QueryRow(`SELECT data,detail FROM sched_runs WHERE `+where+`=? ORDER BY id DESC LIMIT 1`, id).Scan(&data, &detail)
	return json.RawMessage(firstNonEmpty(detail, data)), err
}

func (s *Server) schedRunRoutes(a func(string, http.HandlerFunc)) {
	s.moveRuns()
	a("GET /api/admin/scheduled-tasks/runs/{id}", func(w http.ResponseWriter, r *http.Request) {
		v, err := s.runDetail("run_id", r.PathValue("id"))
		switch {
		case errors.Is(err, sql.ErrNoRows):
			legacyFail(w, 404, "NOT_FOUND", "这次执行的记录已经清理")
		case err != nil:
			legacyFail(w, 500, "DB_ERROR", "读取失败")
		default:
			legacyOK(w, v)
		}
	})
}

// mcpSchedList MCP 的「定时任务」：平时只有名称、周期和结果；脚本正文和最近一次输出里可能有密码，要有「执行命令」权限才给，并且打码。
func (s *Server) mcpSchedList(id string, full bool) (any, error) {
	schedMu.Lock()
	tasks := s.loadTasks()
	schedMu.Unlock()
	out := []any{}
	for _, t := range tasks {
		if id != "" && t.ID != id {
			continue
		}
		m := map[string]any{"id": t.ID, "name": t.Name, "type": t.Type, "typeLabel": typeLabel(t.Type), "enabled": t.Enabled, "cronExpr": t.CronExpr,
			"lastRunAt": t.LastRunAt, "nextRunAt": t.NextRunAt, "lastStatus": t.LastStat}
		if t.LastError != nil {
			m["lastError"] = maskCommandOutput(*t.LastError)
		}
		if t.Type == "agent_script" {
			m["sid"], m["timeoutSec"] = t.Params["sid"], t.Params["timeoutSec"]
			if id != "" && full {
				script, _ := t.Params["script"].(string)
				m["script"] = maskCommandOutput(script)
				var run schedRun
				if b, err := s.runDetail("task_id", id); err == nil && json.Unmarshal(b, &run) == nil {
					o, _ := run.AgentRun["output"].(string)
					m["lastOutput"], m["lastExitCode"], m["lastOutputTruncated"] = maskCommandOutput(o), run.AgentRun["exitCode"], run.AgentRun["truncated"]
				}
			} else if id != "" {
				m["note"] = "看脚本正文和输出需要「执行命令」权限"
			}
		}
		out = append(out, m)
	}
	if id != "" && len(out) == 0 {
		return nil, mcpError("找不到定时任务 " + id)
	}
	return map[string]any{"tasks": out, "timezone": "Asia/Shanghai"}, nil
}
