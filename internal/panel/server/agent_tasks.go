package server

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

// 面板 → 探针的一次性任务（MTR、流媒体检测）。任务记在 agent_tasks 表，
// 探针回 task_result 后按类型入库（mtr_snapshots / unlock_reports）。

const taskMinAgent = "0.2.0"

// verGE 比较 a.b.c 版本号。
func verGE(v, want string) bool {
	pa, pb := strings.Split(strings.TrimPrefix(v, "v"), "."), strings.Split(want, ".")
	for i := 0; i < 3; i++ {
		var x, y int
		if i < len(pa) {
			x, _ = strconv.Atoi(strings.SplitN(pa[i], "-", 2)[0])
		}
		if i < len(pb) {
			y, _ = strconv.Atoi(pb[i])
		}
		if x != y {
			return x > y
		}
	}
	return true
}

// taskSupport 节点能否执行一次性任务；不能时给出原因。
func (s *Server) taskSupport(v *store.Server) (bool, string) {
	if v.AgentVersion == "" {
		return false, "Agent 尚未连接过面板"
	}
	if !verGE(v.AgentVersion, taskMinAgent) {
		return false, "Agent 版本过低（" + v.AgentVersion + "），需要 " + taskMinAgent + " 及以上，请重新安装 Agent"
	}
	if s.agent(v.SID) == nil {
		return false, "节点离线"
	}
	return true, ""
}

type taskRow struct {
	ID, SID, Kind, Status, Error, Source string
	Params, Result                       json.RawMessage
	CreatedAt, StartedAt, FinishedAt     int64
	ExpireAt                             int64
}

const taskCols = `id,sid,kind,params,status,COALESCE(result,''),error,source,created_at,started_at,finished_at,expire_at`

func scanTask(sc interface{ Scan(...any) error }) (*taskRow, error) {
	var t taskRow
	var p, r string
	if err := sc.Scan(&t.ID, &t.SID, &t.Kind, &p, &t.Status, &r, &t.Error, &t.Source, &t.CreatedAt, &t.StartedAt, &t.FinishedAt, &t.ExpireAt); err != nil {
		return nil, err
	}
	t.Params = json.RawMessage(p)
	if r != "" {
		t.Result = json.RawMessage(r)
	}
	// 超时没回来的按过期处理
	if (t.Status == "queued" || t.Status == "running") && t.ExpireAt > 0 && time.Now().Unix() > t.ExpireAt {
		t.Status, t.Error = "expired", "探针未在规定时间内返回结果"
	}
	return &t, nil
}

func (s *Server) getTask(id string) (*taskRow, error) {
	return scanTask(s.store.DB.QueryRow(`SELECT `+taskCols+` FROM agent_tasks WHERE id=?`, id))
}

// latestTask 节点某类任务最近一条。IPv4、IPv6 会在同一秒各下发一条，还没跑完的优先：
// 都跑完才算完，页面才不会提前停止刷新，也不会在还有一条没跑完时又下发一次。
func (s *Server) latestTask(sid, kind string) *taskRow {
	t, err := scanTask(s.store.DB.QueryRow(`SELECT `+taskCols+` FROM agent_tasks WHERE sid=? AND kind=? ORDER BY created_at DESC, (finished_at=0) DESC, rowid DESC LIMIT 1`, sid, kind))
	if err != nil {
		return nil
	}
	return t
}

// dispatchTask 记录并下发任务。节点不在线或不支持时直接返回错误。
func (s *Server) dispatchTask(v *store.Server, kind string, params any, source string, timeoutSec int) (*taskRow, error) {
	if okk, why := s.taskSupport(v); !okk {
		return nil, errors.New(why)
	}
	raw, _ := json.Marshal(params)
	now := time.Now().Unix()
	t := &taskRow{ID: randHex(10), SID: v.SID, Kind: kind, Params: raw, Status: "running", Source: source,
		CreatedAt: now, StartedAt: now, ExpireAt: now + int64(timeoutSec) + 30}
	if _, err := s.store.DB.Exec(`INSERT INTO agent_tasks(id,sid,kind,params,status,source,created_at,started_at,expire_at) VALUES(?,?,?,?,?,?,?,?,?)`,
		t.ID, t.SID, kind, string(raw), t.Status, source, now, now, t.ExpireAt); err != nil {
		return nil, err
	}
	a := s.agent(v.SID)
	if a == nil || a.Send("task", protocol.AgentTask{ID: t.ID, Kind: kind, Params: raw, TimeoutSec: timeoutSec}) != nil {
		s.finishTask(t.ID, "failed", nil, "下发到节点失败")
		return nil, errors.New("下发到节点失败")
	}
	return t, nil
}

func (s *Server) finishTask(id, status string, res json.RawMessage, e string) {
	var r any
	if res != nil {
		r = string(res)
	}
	_, _ = s.store.DB.Exec(`UPDATE agent_tasks SET status=?, result=?, error=?, finished_at=? WHERE id=?`, status, r, e, time.Now().Unix(), id)
}

const maxTaskResult = 1 << 20 // 最大的是测一小时带宽，约 300 KB

// taskResult 探针回报结果。只接受发给这个节点的任务。
func (s *Server) taskResult(sid string, raw json.RawMessage) {
	var r protocol.AgentTaskResult
	if json.Unmarshal(raw, &r) != nil || r.ID == "" {
		return
	}
	t, err := s.getTask(r.ID)
	if err != nil || t.SID != sid || t.FinishedAt > 0 && t.Status != "expired" { // 断线后补发的，过期了也收
		return
	}
	if len(r.Result) > maxTaskResult {
		r.Status, r.Result, r.Error = "failed", nil, "节点传回的结果太大，没有保存"
	}
	st := "done"
	if r.Status != "done" {
		st = "failed"
	}
	r.Error = cutUTF8(r.Error, 300)
	if st == "done" { // 先存结果再标记完成：页面一看到完成就会来取
		switch t.Kind {
		case "unlock":
			s.ingestUnlock(t, r.Result)
		case "mtr":
			s.ingestMTR(t, r.Result)
		}
	}
	s.finishTask(t.ID, st, r.Result, r.Error)
	if t.Kind == "mtr" && t.Source == "schedule" {
		var p mtrTaskParams
		if json.Unmarshal(t.Params, &p) == nil && p.ScheduleID != "" {
			s.scheduleDone(sid, p.ScheduleID, st == "done", r.Error)
		}
	}
}

// pruneTasks 按保留策略清理任务记录。
func (s *Server) pruneTasks() {
	days := s.retention().int("agentTasks", "agent_task_rollup_days")
	_, _ = s.store.DB.Exec(`DELETE FROM agent_tasks WHERE created_at < ?`, time.Now().AddDate(0, 0, -days).Unix())
}

// manual-diagnosis 任务查询（前端轮询）
func (s *Server) apiDiagTask(w http.ResponseWriter, r *http.Request) {
	t, err := s.getTask(r.PathValue("task"))
	if errors.Is(err, sql.ErrNoRows) || err == nil && t.SID != r.PathValue("sid") {
		fail(w, 404, "NOT_FOUND", "任务不存在")
		return
	}
	if err != nil {
		fail(w, 500, "INTERNAL", "读取任务失败", err)
		return
	}
	out := map[string]any{"taskId": t.ID, "kind": t.Kind, "status": t.Status, "error": t.Error, "expireAt": t.ExpireAt,
		"createdAt": t.CreatedAt, "finishedAt": t.FinishedAt}
	if t.Result != nil && t.Status == "done" {
		var res map[string]any
		_ = json.Unmarshal(t.Result, &res)
		if t.Kind == "mtr" {
			var mr protocol.MTRResult
			_ = json.Unmarshal(t.Result, &mr)
			out["hops"] = s.enrichHops(mr.Hops)
		}
		out["result"] = res
		if out["durationMs"] = res["durationMs"]; out["durationMs"] == nil && t.FinishedAt >= t.StartedAt { // 旧版探针不报耗时
			out["durationMs"] = (t.FinishedAt - t.StartedAt) * 1000
		}
	}
	if (t.Kind == "tcping" || t.Kind == "mtr") && strings.HasPrefix(t.Error, "目标没有 ") { // 界面据此给出「改用自动」
		out["errorCode"] = strings.ToUpper(t.Kind) + "_TARGET_FAMILY_UNAVAILABLE"
	}
	ok(w, out)
}
