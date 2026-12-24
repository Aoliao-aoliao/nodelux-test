package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

// 流媒体与 AI 服务解锁检测：配置（检测分组 + Cron）、黑名单、手动/定时检测、报告。

var unlockGroups = []map[string]string{
	{"id": "globe", "label": "跨国平台"}, {"id": "sea", "label": "东南亚"}, {"id": "na", "label": "北美"}, {"id": "ai", "label": "AI 平台"},
}

// 服务 ID → 分组（和探针里的列表一致）
var unlockCatalog = map[string]string{"globe:9": "globe", "globe:6": "globe", "globe:1": "globe", "globe:21": "globe", "globe:12": "globe",
	"globe:14": "globe", "sea:1": "sea", "globe:16": "globe", "na:17": "na", "globe:13": "globe", "ai:1": "ai", "ai:2": "ai", "ai:4": "ai", "ai:3": "ai"}

type unlockPlan struct {
	Groups   []string `json:"groups"`
	Enabled  bool     `json:"enabled"`
	CronExpr string   `json:"cronExpr"`
	SavedAt  int64    `json:"savedAt"`
}

var unlockMu sync.Mutex

func (s *Server) unlockPlans() map[string]*unlockPlan {
	m := map[string]*unlockPlan{}
	_, _ = s.store.GetSetting("unlock.plans", &m)
	return m
}

func (s *Server) unlockBlacklist() map[string]bool {
	m := map[string]bool{}
	_, _ = s.store.GetSetting("unlock.blacklist", &m)
	return m
}

func validGroups(g []string) []string {
	var out []string
	seen := map[string]bool{}
	for _, x := range g {
		for _, ug := range unlockGroups {
			if ug["id"] == x && !seen[x] {
				out = append(out, x)
				seen[x] = true
			}
		}
	}
	return out
}

func servicesFor(groups []string) []string {
	want := map[string]bool{}
	for _, g := range groups {
		want[g] = true
	}
	var out []string
	for id, g := range unlockCatalog {
		if want[g] {
			out = append(out, id)
		}
	}
	return out
}

// runUnlock 下发检测：IPv4 一定测；节点有 IPv6 地址时再测一次 IPv6。
func (s *Server) runUnlock(v *store.Server, source string) error {
	plan := s.unlockPlans()[v.SID]
	groups := []string{"globe"}
	if plan != nil && len(plan.Groups) > 0 {
		groups = plan.Groups
	}
	params := map[string]any{"services": servicesFor(groups), "family": "ipv4", "groups": groups}
	if _, err := s.dispatchTask(v, "unlock", params, source, 180); err != nil {
		return err
	}
	if v.IPv6 != "" {
		params6 := map[string]any{"services": servicesFor(groups), "family": "ipv6", "groups": groups}
		_, _ = s.dispatchTask(v, "unlock", params6, source, 180)
	}
	return nil
}

var unlockStatuses = map[string]bool{"unlocked": true, "restricted": true, "blocked": true, "failed": true, "network_error": true,
	"unknown": true, "ipv6_unsupported": true, "banned": true}

// cleanUnlock 整理探针报上来的结果（会公开显示）：只收认识的服务，每个一条，状态和文字都限定范围
func cleanUnlock(in []protocol.UnlockService) []protocol.UnlockService {
	out := []protocol.UnlockService{}
	seen := map[string]bool{}
	for _, x := range in {
		g, known := unlockCatalog[x.ID]
		if !known || seen[x.ID] {
			continue
		}
		seen[x.ID] = true
		x.Group = g
		x.Name = cutUTF8(safeText(x.Name), 60)
		x.Reason = cutUTF8(safeText(x.Reason), 200)
		x.Region = safeText(x.Region)
		if len(x.Region) > 8 {
			x.Region = ""
		}
		if !unlockStatuses[x.Status] {
			x.Status = "unknown"
		}
		out = append(out, x)
	}
	return out
}

func (s *Server) ingestUnlock(t *taskRow, raw json.RawMessage) {
	var res protocol.UnlockResult
	if json.Unmarshal(raw, &res) != nil {
		return
	}
	var p struct {
		Groups []string `json:"groups"`
	}
	_ = json.Unmarshal(t.Params, &p)
	services := cleanUnlock(res.Services)
	sv, _ := json.Marshal(services)
	gr, _ := json.Marshal(p.Groups)
	fam := "ipv4"
	if res.Family == "ipv6" {
		fam = "ipv6"
	}
	_, _ = s.store.DB.Exec(`INSERT INTO unlock_reports(id,sid,family,groups,services,checked_at) VALUES(?,?,?,?,?,?)`,
		t.ID, t.SID, fam, string(gr), string(sv), time.Now().UnixMilli())
	// 每台每协议只留最近 30 份
	_, _ = s.store.DB.Exec(`DELETE FROM unlock_reports WHERE sid=? AND family=? AND id NOT IN (SELECT id FROM unlock_reports WHERE sid=? AND family=? ORDER BY checked_at DESC LIMIT 30)`,
		t.SID, fam, t.SID, fam)
}

type unlockReport struct {
	ID        string                   `json:"id"`
	Family    string                   `json:"family"`
	Groups    []string                 `json:"groups"`
	Services  []protocol.UnlockService `json:"services"`
	CheckedAt int64                    `json:"checkedAt"`
}

func (s *Server) unlockReports(sid, family string, limit int) []unlockReport {
	q := `SELECT id,family,groups,services,checked_at FROM unlock_reports WHERE sid=?`
	args := []any{sid}
	if family != "" {
		q += ` AND family=?`
		args = append(args, family)
	}
	rows, err := s.store.DB.Query(q+` ORDER BY checked_at DESC LIMIT ?`, append(args, limit)...)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []unlockReport
	for rows.Next() {
		var r unlockReport
		var g, sv string
		if rows.Scan(&r.ID, &r.Family, &g, &sv, &r.CheckedAt) == nil {
			_ = json.Unmarshal([]byte(g), &r.Groups)
			_ = json.Unmarshal([]byte(sv), &r.Services)
			if r.Groups == nil {
				r.Groups = []string{}
			}
			out = append(out, r)
		}
	}
	return out
}

func famLabel(f string) string {
	if f == "ipv6" {
		return "IPv6"
	}
	return "IPv4"
}

func reportSummary(r *unlockReport) map[string]any {
	if r == nil {
		return nil
	}
	st := map[string]int{}
	for _, x := range r.Services {
		st[x.Status]++
	}
	return map[string]any{"id": r.ID, "family": famLabel(r.Family), "groups": r.Groups, "services": r.Services,
		"checkedAt": r.CheckedAt, "serviceCount": len(r.Services), "statuses": st}
}

func attemptView(t *taskRow) map[string]any {
	if t == nil {
		return nil
	}
	st := t.Status
	if st == "expired" {
		st = "failed"
	}
	return map[string]any{"id": t.ID, "status": st, "startedAt": t.StartedAt, "finishedAt": t.FinishedAt, "error": t.Error, "source": t.Source}
}

// unlockFamilies 每种协议的最近一次检测，加上之前的几次（history 含最新一次在内的份数）。
func (s *Server) unlockFamilies(sid string, history int) []map[string]any {
	out := []map[string]any{}
	for _, f := range []string{"ipv4", "ipv6"} {
		if rs := s.unlockReports(sid, f, history); len(rs) > 0 {
			hist := []map[string]any{}
			for i := range rs[1:] {
				hist = append(hist, reportSummary(&rs[i+1]))
			}
			out = append(out, map[string]any{"family": famLabel(f), "report": reportSummary(&rs[0]), "history": hist})
		}
	}
	return out
}

func (s *Server) unlockNodeView(v *store.Server, plans map[string]*unlockPlan, black map[string]bool) map[string]any {
	sup, why := s.taskSupport(v)
	online := s.agent(v.SID) != nil
	ns := "offline"
	if online {
		ns = "online"
	}
	var plan any
	if p := plans[v.SID]; p != nil {
		pv := map[string]any{"groups": p.Groups, "enabled": p.Enabled, "cronExpr": p.CronExpr, "nextRunAt": nil}
		if c, err := parseCron(p.CronExpr); err == nil && p.Enabled {
			if n := c.next(time.Now()); !n.IsZero() {
				pv["nextRunAt"] = n.Unix()
			}
		}
		plan = pv
	}
	var rep any
	if rs := s.unlockReports(v.SID, "ipv4", 1); len(rs) > 0 {
		rep = reportSummary(&rs[0])
	} else if rs := s.unlockReports(v.SID, "", 1); len(rs) > 0 {
		rep = reportSummary(&rs[0])
	}
	return map[string]any{"id": v.SID, "name": v.Name, "mode": modeName(v), "online": online, "nodeStatus": ns, "supported": sup,
		"overLimitFrozen": false, "unsupportedReason": why, "excluded": black[v.SID], "plan": plan,
		"lastAttempt": attemptView(s.latestTask(v.SID, "unlock")), "report": rep, "families": s.unlockFamilies(v.SID, 1),
		"ipv6UpgradeRequired": false}
}

// unlockDue 到点该检测的节点，取出来就记为跑过。离线的先不取也不记，连回来后再补这一次。
func (s *Server) unlockDue(now time.Time) []string {
	unlockMu.Lock()
	defer unlockMu.Unlock()
	black := s.unlockBlacklist()
	last := map[string]int64{}
	if _, err := s.store.GetSetting("unlock.last_sched", &last); err != nil { // 读不到上次的时间，跑了会变成全部重测
		s.log.Warn("读取流媒体检测时间失败", "err", err)
		return nil
	}
	var due []string
	for sid, p := range s.unlockPlans() {
		if !p.Enabled || black[sid] || s.agent(sid) == nil {
			continue
		}
		c, err := parseCron(p.CronExpr)
		if err != nil {
			continue
		}
		from := max(last[sid], p.SavedAt)
		if from == 0 || from > now.Unix()+60 { // 记在将来的，是系统时间跳过以后又改回来了：照它算要等到那一天才会再测
			from = now.Add(-time.Minute).Unix()
		}
		if n := c.next(time.Unix(from, 0)); !n.IsZero() && !n.After(now) {
			due = append(due, sid)
			last[sid] = now.Unix()
		}
	}
	if len(due) > 0 {
		if err := s.store.SetSetting("unlock.last_sched", last); err != nil { // 没记下来就先不跑，不然每分钟都会再跑一次
			s.log.Warn("保存流媒体检测时间失败", "err", err)
			return nil
		}
	}
	return due
}

// RunUnlockScheduler 每分钟检查到点的自动检测。
func (s *Server) RunUnlockScheduler(ctx context.Context) {
	tk := time.NewTicker(time.Minute)
	defer tk.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tk.C:
		}
		s.pruneTasks()
		if !s.pluginEnabled("streaming-unlock") { // 插件停用：不再定时检测
			continue
		}
		for _, sid := range s.unlockDue(time.Now()) {
			if v, err := s.store.Server(sid); err == nil {
				if err := s.runUnlock(v, "schedule"); err != nil {
					s.log.Info("流媒体定时检测跳过", "sid", sid, "reason", err.Error(), "source", "system")
				}
			}
		}
	}
}

func (s *Server) streamingRoutes(a func(string, http.HandlerFunc), m *http.ServeMux) {
	a("GET /api/admin/streaming-unlock/nodes", func(w http.ResponseWriter, r *http.Request) {
		lack := unread()
		list, err := s.store.Servers()
		plans, black := s.unlockPlans(), s.unlockBlacklist()
		nodes := []map[string]any{}
		for _, v := range list {
			if v.Status == 0 {
				continue
			}
			nodes = append(nodes, s.unlockNodeView(v, plans, black))
		}
		if err != nil || lack() { // 不能显示成一个计划都没有、一次都没检测过
			fail(w, 503, "DB_READ_FAILED", dbDownText)
			return
		}
		ok(w, map[string]any{"nodes": nodes, "groups": unlockGroups, "timezone": "Asia/Shanghai"})
	})
	a("GET /api/admin/streaming-unlock/nodes/{sid}/reports", func(w http.ResponseWriter, r *http.Request) {
		lack, out := unread(), []map[string]any{}
		for _, rep := range s.unlockReports(r.PathValue("sid"), "", 20) {
			rep := rep
			out = append(out, reportSummary(&rep))
		}
		if !lacking(w, lack) {
			ok(w, out)
		}
	})
	a("GET /api/admin/streaming-unlock/schedule-preview", func(w http.ResponseWriter, r *http.Request) {
		c, err := parseCron(r.URL.Query().Get("cronExpr"))
		if err != nil {
			fail(w, 400, "INVALID_CRON", "Cron 表达式无效："+err.Error())
			return
		}
		n := c.next(time.Now())
		if n.IsZero() { // 如 2 月 31 日
			fail(w, 400, "INVALID_CRON", "这个时间永远不会到，请检查日期")
			return
		}
		ok(w, map[string]any{"nextRunAt": n.Unix(), "timezone": "Asia/Shanghai"})
	})
	type idsBody struct {
		IDs    []string `json:"ids"`
		Remove []string `json:"remove"` // 编辑方案时取消勾选的节点：不再定时检测
		Plan   *struct {
			Groups   []string `json:"groups"`
			Enabled  *bool    `json:"enabled"` // 没传：原来有计划的节点保持原来的开关，新加的默认开
			CronExpr string   `json:"cronExpr"`
		} `json:"plan"`
		Enabled *bool `json:"enabled"`
		Changes []struct {
			SID      string `json:"sid"`
			Excluded bool   `json:"excluded"`
		} `json:"changes"`
	}
	// 节点不在了，和数据库这会儿读不到，要分开说
	noNode := func(err error) string {
		if errors.Is(err, store.ErrNotFound) {
			return "节点不存在"
		}
		return dbDownText
	}
	a("POST /api/admin/streaming-unlock/plans", func(w http.ResponseWriter, r *http.Request) {
		var b idsBody
		if readJSON(r, &b) != nil || b.Plan == nil || len(b.IDs) == 0 {
			fail(w, 400, "INVALID_BODY", "参数不正确")
			return
		}
		g := validGroups(b.Plan.Groups)
		if len(g) == 0 {
			fail(w, 400, "INVALID_GROUPS", "至少选择一个检测分组")
			return
		}
		cronExpr := strings.Join(strings.Fields(b.Plan.CronExpr), " ")
		if _, err := parseCron(cronExpr); err != nil {
			fail(w, 400, "INVALID_CRON", "Cron 表达式无效："+err.Error())
			return
		}
		unlockMu.Lock()
		plans := s.unlockPlans()
		out := []map[string]any{}
		for _, id := range b.IDs {
			if _, err := s.store.Server(id); err != nil {
				out = append(out, map[string]any{"sid": id, "success": false, "error": noNode(err)})
				continue
			}
			on := true
			if b.Plan.Enabled != nil {
				on = *b.Plan.Enabled
			} else if p := plans[id]; p != nil {
				on = p.Enabled
			}
			plans[id] = &unlockPlan{Groups: g, Enabled: on, CronExpr: cronExpr, SavedAt: time.Now().Unix()}
			out = append(out, map[string]any{"sid": id, "success": true})
		}
		for _, id := range b.Remove {
			if !slices.Contains(b.IDs, id) {
				delete(plans, id)
			}
		}
		err := s.store.SetSetting("unlock.plans", plans)
		unlockMu.Unlock()
		if saveFailed(w, err) {
			return
		}
		s.audit(r, "streaming_plan_saved", map[string]any{"ids": b.IDs, "groups": g, "cron": cronExpr})
		ok(w, out)
	})
	setEnabled := func(w http.ResponseWriter, r *http.Request) {
		var b idsBody
		if readJSON(r, &b) != nil || b.Enabled == nil {
			fail(w, 400, "INVALID_BODY", "参数不正确")
			return
		}
		unlockMu.Lock()
		plans := s.unlockPlans()
		out := []map[string]any{}
		for _, id := range b.IDs {
			p := plans[id]
			if p == nil {
				out = append(out, map[string]any{"sid": id, "success": false, "error": "尚未配置检测范围"})
				continue
			}
			p.Enabled, p.SavedAt = *b.Enabled, time.Now().Unix()
			out = append(out, map[string]any{"sid": id, "success": true})
		}
		err := s.store.SetSetting("unlock.plans", plans)
		unlockMu.Unlock()
		if saveFailed(w, err) {
			return
		}
		ok(w, out)
	}
	a("PATCH /api/admin/streaming-unlock/enabled", setEnabled)
	a("PUT /api/admin/streaming-unlock/enabled", setEnabled)
	setBlack := func(w http.ResponseWriter, r *http.Request) {
		var b idsBody
		if readJSON(r, &b) != nil {
			fail(w, 400, "INVALID_BODY", "参数不正确")
			return
		}
		unlockMu.Lock()
		black := s.unlockBlacklist()
		plans := s.unlockPlans()
		out := []map[string]any{}
		for _, c := range b.Changes {
			if c.Excluded {
				black[c.SID] = true
				if p := plans[c.SID]; p != nil {
					p.Enabled = false
				}
			} else {
				delete(black, c.SID)
			}
			out = append(out, map[string]any{"sid": c.SID, "success": true})
		}
		err := s.store.SetSetting("unlock.blacklist", black)
		if err == nil {
			err = s.store.SetSetting("unlock.plans", plans)
		}
		unlockMu.Unlock()
		if saveFailed(w, err) {
			return
		}
		ok(w, out)
	}
	a("PATCH /api/admin/streaming-unlock/blacklist", setBlack)
	a("PUT /api/admin/streaming-unlock/blacklist", setBlack)
	runOne := func(id string) error {
		v, err := s.store.Server(id)
		if err != nil {
			return errString(noNode(err))
		}
		if s.unlockBlacklist()[id] {
			return errString("节点在黑名单中")
		}
		if t := s.latestTask(id, "unlock"); t != nil && (t.Status == "running" || t.Status == "queued") {
			return errString("已有检测在进行")
		}
		return s.runUnlock(v, "manual")
	}
	a("POST /api/admin/streaming-unlock/nodes/{sid}/run", func(w http.ResponseWriter, r *http.Request) {
		if err := runOne(r.PathValue("sid")); err != nil {
			fail(w, 409, "RUN_FAILED", err.Error())
			return
		}
		okMsg(w, "已提交检测任务", map[string]any{"sid": r.PathValue("sid")})
	})
	a("POST /api/admin/streaming-unlock/runs", func(w http.ResponseWriter, r *http.Request) {
		var b idsBody
		_ = readJSON(r, &b)
		out := []map[string]any{}
		for _, id := range b.IDs {
			if err := runOne(id); err != nil {
				out = append(out, map[string]any{"sid": id, "success": false, "error": explain(409, err.Error())})
			} else {
				out = append(out, map[string]any{"sid": id, "success": true})
			}
		}
		ok(w, out)
	})
	// 公开：节点详情里的 IP 档案
	m.HandleFunc("GET /api/servers/{sid}/streaming-unlock", func(w http.ResponseWriter, r *http.Request) {
		v, err := s.visibleNode(r, r.PathValue("sid"))
		if err != nil {
			nodeErr(w, err)
			return
		}
		lack := unread()
		hist := s.unlockReports(v.SID, "ipv4", 7)
		if len(hist) == 0 {
			hist = s.unlockReports(v.SID, "", 7)
		}
		var rep any
		hv := []map[string]any{}
		for i := range hist {
			hv = append(hv, reportSummary(&hist[i]))
		}
		if len(hv) > 0 {
			rep = hv[0]
		}
		last := attemptView(s.latestTask(v.SID, "unlock"))
		if last != nil && s.currentSession(r) == nil {
			delete(last, "error") // 出错原因只给管理员看
			delete(last, "source")
		}
		families := s.unlockFamilies(v.SID, 7)
		if lacking(w, lack) { // 不能说成还没检测过
			return
		}
		ok(w, map[string]any{"report": rep, "history": hv, "families": families, "lastAttempt": last})
	})
}
