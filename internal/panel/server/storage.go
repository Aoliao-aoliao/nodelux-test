package server

import (
	"context"
	"database/sql"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"nodelux/internal/panel/nq"
	"nodelux/internal/panel/store"
)

// 数据保留策略、存储占用、清理/压缩任务。字段名和输出格式跟前端一致。

type retDomains map[string]map[string]any

func defaultRetention() retDomains {
	return retDomains{
		"tcping":           {"minute_days": 3, "minute_5m_days": 8, "hour_days": 32, "day_days": 90},
		"load":             {"load_minute_days": 3, "load_hour_days": 91},
		"audit":            {"audit_log_days": 90},
		"notificationLogs": {"notification_event_days": 60, "notification_delivery_days": 60},
		"agentTasks":       {"agent_task_rollup_days": 7},
		"statusEvents":     {"status_event_days": 365},
		"disk":             {"hourly_days": 365, "daily_forever": true, "readOnly": true},
	}
}

// 各字段允许的范围（和前端表单一致）
var retRange = map[string][2]int{
	"minute_days": {1, 30}, "minute_5m_days": {7, 60}, "hour_days": {7, 365}, "day_days": {30, 365},
	"agent_task_rollup_days": {1, 30}, "load_minute_days": {1, 30}, "load_hour_days": {7, 365},
	"audit_log_days": {7, 365}, "notification_event_days": {7, 365}, "notification_delivery_days": {7, 365},
	"status_event_days": {0, 3650},
}

var retMu sync.Mutex // 保留策略「读-改-写」

func (s *Server) retention() retDomains {
	d := defaultRetention()
	var saved map[string]map[string]int
	found, err := s.store.GetSetting("storage.retention", &saved)
	if err != nil { // 读不到用户设的天数：都按最长的算，宁可晚删
		for _, kv := range d {
			for k := range kv {
				if rg, known := retRange[k]; known {
					kv[k] = rg[1]
				}
			}
		}
		d["statusEvents"]["status_event_days"] = 0
		return d
	}
	if found {
		for dom, kv := range saved {
			for k, v := range kv {
				if _, okk := d[dom]; okk {
					if _, known := retRange[k]; known {
						d[dom][k] = v
					}
				}
			}
		}
	}
	return d
}

func (d retDomains) int(dom, k string) int {
	switch v := d[dom][k].(type) {
	case int:
		return v
	case float64:
		return int(v)
	}
	return 0
}

func (d retDomains) flat() map[string]any {
	out := map[string]any{}
	for dom, kv := range d {
		if dom == "disk" {
			out["disk"] = kv
			continue
		}
		for k, v := range kv {
			out[k] = v
		}
	}
	return out
}

// applyRetention 把保留天数同步给监控和网络质量模块。
func (s *Server) applyRetention() {
	d := s.retention()
	if s.metrics != nil {
		s.metrics.SetRetention(d.int("load", "load_minute_days"), d.int("load", "load_hour_days"), d.int("statusEvents", "status_event_days"))
	}
	nq.SetKeep(map[string]int{"m": d.int("tcping", "minute_days"), "5m": d.int("tcping", "minute_5m_days"),
		"h": d.int("tcping", "hour_days"), "d": d.int("tcping", "day_days")})
}

// ---------- 清理规则 ----------

type cleanRule struct {
	Label, Key, Table, Col string
	Ms                     bool // 时间列是毫秒
	Days                   int  // <=0 表示不清理
}

func (s *Server) cleanRules() []cleanRule {
	d := s.retention()
	return []cleanRule{
		{"分钟级网络质量", "tcping_m", "nq_m", "ts", false, d.int("tcping", "minute_days")},
		{"5 分钟级网络质量", "tcping_5m", "nq_5m", "ts", false, d.int("tcping", "minute_5m_days")},
		{"小时级网络质量", "tcping_h", "nq_h", "ts", false, d.int("tcping", "hour_days")},
		{"日级网络质量", "tcping_d", "nq_d", "ts", false, d.int("tcping", "day_days")},
		{"服务监控记录", "nq_http", "nq_http", "ts", false, 91},
		{"分钟级负载", "load_m", "metrics_m", "ts", true, d.int("load", "load_minute_days")},
		{"小时级负载", "load_h", "metrics_h", "ts", true, d.int("load", "load_hour_days")},
		{"在线状态事件", "status_events", "node_events", "at", true, d.int("statusEvents", "status_event_days")},
		{"审计日志", "audit_logs", "audit_logs", "created_at", true, d.int("audit", "audit_log_days")},
		{"告警事件", "notify_events", "notify_events", "created_at", false, d.int("notificationLogs", "notification_event_days")},
		{"通知投递记录", "notify_deliveries", "notify_deliveries", "created_at", false, d.int("notificationLogs", "notification_delivery_days")},
		{"磁盘小时记录", "disk_h", "disk_h", "ts", true, 365},
		{"节点任务记录", "agent_tasks", "agent_tasks", "created_at", false, d.int("agentTasks", "agent_task_rollup_days")},
	}
}

func (c cleanRule) cut(now time.Time) int64 {
	t := now.AddDate(0, 0, -c.Days)
	if c.Ms {
		return t.UnixMilli()
	}
	return t.Unix()
}

func fmtInt(n int64) string {
	s := fmt.Sprint(n)
	var b strings.Builder
	for i, c := range s {
		if i > 0 && (len(s)-i)%3 == 0 {
			b.WriteByte(',')
		}
		b.WriteRune(c)
	}
	return b.String()
}

// runCleanup 按保留策略清理；dry 只统计。输出文字格式前端会解析。log 为 nil 是后台自动清理：不用数有多少行，直接删。
func (s *Server) runCleanup(dry bool, log func(string)) (int64, error) {
	now := time.Now()
	var total int64
	var ro *sql.DB
	if log != nil {
		db, done := s.readDB()
		defer done()
		ro = db
	}
	for _, c := range s.cleanRules() {
		if c.Days <= 0 {
			continue
		}
		if log != nil {
			var cand, all int64
			if err := ro.QueryRow(`SELECT count(*), COALESCE(SUM(CASE WHEN `+c.Col+` < ? THEN 1 ELSE 0 END),0) FROM `+c.Table, c.cut(now)).Scan(&all, &cand); err != nil {
				continue // 表不存在
			}
			log(fmt.Sprintf("📊 清理 %s (%s)\n  保留期限: %d 天\n  待删除记录: %s\n  表内记录: %s\n", c.Label, c.Key, c.Days, fmtInt(cand), fmtInt(all)))
			total += cand
			if cand == 0 || dry {
				continue
			}
		}
		n, err := store.Prune(s.store.DB, c.Table, c.Col, c.cut(now))
		if err != nil && log != nil {
			return total, fmt.Errorf("清理 %s 失败：%w", c.Label, err)
		}
		if err != nil {
			s.log.Warn("cleanup", "table", c.Table, "err", err)
		}
		if log == nil {
			total += n
		}
	}
	if log == nil {
		return total, nil
	}
	if dry {
		log(fmt.Sprintf("候选记录总数: %s\n", fmtInt(total)))
	} else {
		log(fmt.Sprintf("删除记录总数: %s\n", fmtInt(total)))
	}
	return total, nil
}

// readDB 只读、单独的一个连接：数全表的行数、算占用这类要翻整张表的查询用它，不占面板唯一的主连接。用完调 done。
// PostgreSQL 直接用主连接。
func (s *Server) readDB() (db *sql.DB, done func()) {
	if s.store.IsPG() {
		return s.store.DB, func() {}
	}
	db, err := sql.Open("sqlite", "file:"+filepath.Join(s.store.Dir, "nodelux.db")+"?mode=ro&_pragma=busy_timeout(5000)")
	if err != nil {
		return s.store.DB, func() {}
	}
	db.SetMaxOpenConns(1)
	return db, func() { _ = db.Close() }
}

func (s *Server) dbBytes() int64 {
	var n int64
	if s.store.IsPG() {
		_ = s.store.DB.QueryRow(`SELECT pg_database_size(current_database())`).Scan(&n)
		return n
	}
	for _, suf := range []string{"", "-wal"} {
		if fi, err := os.Stat(s.dbPath() + suf); err == nil {
			n += fi.Size()
		}
	}
	return n
}

func mb(n int64) string { return fmt.Sprintf("%.1f MB", float64(n)/(1<<20)) }

// vacuum 压缩数据库（占主连接，期间其他读写会等）。
func (s *Server) vacuum(log func(string)) error {
	before := s.dbBytes()
	log("🔧 优化数据库\n")
	if s.store.IsPG() {
		// PostgreSQL：VACUUM FULL 会锁表，这里用普通 VACUUM（回收空间供复用）+ 更新统计
		if _, err := s.store.DB.Exec(`VACUUM ANALYZE`); err != nil {
			return err
		}
	} else {
		if _, err := s.store.DB.Exec(`VACUUM`); err != nil {
			return s.roomErr(err)
		}
		_, _ = s.store.DB.Exec(`PRAGMA wal_checkpoint(TRUNCATE)`)
	}
	after := s.dbBytes()
	freed := before - after
	if freed < 0 {
		freed = 0
	}
	log(fmt.Sprintf("优化前总占用: %.1f MB\n优化后总占用: %.1f MB\n✅ 压缩完成：%s → %s，回收 %s\n", float64(before)/(1<<20), float64(after)/(1<<20), mb(before), mb(after), mb(freed)))
	return nil
}

// ---------- 任务 ----------

type storageJob struct {
	ID          string `json:"id"`
	Kind        string `json:"kind"`
	Status      string `json:"status"`
	Output      string `json:"output"`
	ErrorOutput string `json:"errorOutput"`
	StartedAt   int64  `json:"startedAt"`
	FinishedAt  int64  `json:"finishedAt,omitempty"`
}

var (
	stMu   sync.Mutex
	stJobs = map[string]*storageJob{}
	stRun  sync.Mutex
)

func (s *Server) startStorageJob(kind string, fn func(log func(string)) (map[string]any, error)) *storageJob {
	j := &storageJob{ID: randHex(8), Kind: kind, Status: "queued", StartedAt: time.Now().Unix()}
	stMu.Lock()
	for id, o := range stJobs {
		if o.FinishedAt > 0 && time.Now().Unix()-o.FinishedAt > 3600 {
			delete(stJobs, id)
		}
	}
	stJobs[j.ID] = j
	stMu.Unlock()
	go func() {
		stRun.Lock()
		defer stRun.Unlock()
		stMu.Lock()
		j.Status = "running"
		stMu.Unlock()
		log := func(line string) {
			stMu.Lock()
			j.Output += line
			stMu.Unlock()
		}
		hist, err := fn(log)
		stMu.Lock()
		j.FinishedAt = time.Now().Unix()
		if err != nil {
			j.Status, j.ErrorOutput = "failed", whyText(err)
		} else {
			j.Status = "completed"
		}
		stMu.Unlock()
		if hist != nil && err == nil {
			s.addStorageHistory(hist)
		}
	}()
	return j
}

func (s *Server) addStorageHistory(e map[string]any) {
	var list []map[string]any
	_, _ = s.store.GetSetting("storage.history", &list)
	e["timestamp"] = time.Now().UnixMilli()
	list = append([]map[string]any{e}, list...)
	if len(list) > 30 {
		list = list[:30]
	}
	_ = s.store.SetSetting("storage.history", list)
}

// ---------- 占用统计 ----------

var tableKey = map[string]string{"nq_m": "tcping_m", "nq_5m": "tcping_5m", "nq_h": "tcping_h", "nq_d": "tcping_d",
	"metrics_m": "load_m", "metrics_h": "load_h", "node_events": "status_events"}

var categoryTables = []struct {
	ID     string
	Tables []string
}{
	{"network", []string{"tcping_m", "tcping_5m", "tcping_h", "tcping_d", "nq_http"}},
	{"load", []string{"load_m", "load_h"}},
	{"logs", []string{"audit_logs", "notify_events", "notify_deliveries"}},
	{"history", []string{"status_events", "disk_h", "traffic_hourly"}},
	{"tasks", []string{"agent_tasks"}},
	{"probes", []string{"mtr_snapshots", "mtr_changes", "unlock_reports"}},
}

var (
	tsMu    sync.Mutex
	tsCache map[string]int64
	tsAt    time.Time
)

// tableSizes 每张表（含索引）占的字节，用只读连接查 dbstat，缓存 10 分钟。
func (s *Server) tableSizes(force bool) (map[string]int64, time.Time) {
	tsMu.Lock()
	defer tsMu.Unlock()
	if !force && tsCache != nil && time.Since(tsAt) < 10*time.Minute {
		return tsCache, tsAt
	}
	db, done := s.readDB()
	defer done()
	q := `SELECT m.tbl_name, SUM(d.pgsize) FROM dbstat d JOIN sqlite_master m ON m.name = d.name GROUP BY m.tbl_name`
	if s.store.IsPG() {
		q = `SELECT relname, pg_total_relation_size(relid) FROM pg_catalog.pg_statio_user_tables`
	}
	rows, err := db.Query(q)
	if err != nil {
		return nil, time.Time{}
	}
	out := map[string]int64{}
	for rows.Next() {
		var n string
		var sz int64
		if rows.Scan(&n, &sz) == nil {
			if k, okk := tableKey[n]; okk {
				n = k
			}
			out[n] += sz
		}
	}
	rows.Close()
	tsCache, tsAt = out, time.Now()
	return out, tsAt
}

func (s *Server) storageStatus(statsOnly bool) map[string]any {
	d := s.retention()
	size := s.dbBytes()
	th := s.storageThresholds()
	out := map[string]any{"dbSizeBytes": size, "dbSizeMb": float64(size) / (1 << 20), "warningThresholdMb": th["warningThresholdMb"],
		"growthPerDayMb": s.growthPerDay(), "storageBackend": s.store.Kind, "warnings": []any{}}
	if !statsOnly {
		rec := defaultRetention()["tcping"]
		out["retention"] = d.flat()
		out["retentionDomains"] = d
		out["recommendationDomains"] = map[string]any{"tcping": rec}
		out["recommendation"] = rec
		var n int
		_ = s.store.DB.QueryRow(`SELECT count(*) FROM servers`).Scan(&n)
		out["serverCount"] = n
	}
	sizes, at := s.tableSizes(false)
	if sizes == nil {
		out["tableStatsState"], out["tableStats"], out["storageCategories"], out["tableStatsUpdatedAt"] = "unavailable", nil, nil, nil
		return out
	}
	var total, used int64
	for _, v := range sizes {
		total += v
	}
	cats := []map[string]any{}
	for _, c := range categoryTables {
		tb := map[string]int64{}
		var sum int64
		for _, t := range c.Tables {
			tb[t] = sizes[t]
			sum += sizes[t]
		}
		used += sum
		cats = append(cats, map[string]any{"id": c.ID, "sizeBytes": sum, "tables": tb})
	}
	sort.SliceStable(cats, func(a, b int) bool { return cats[a]["sizeBytes"].(int64) > cats[b]["sizeBytes"].(int64) })
	out["tableStatsState"] = "ready"
	out["tableStatsUpdatedAt"] = at.UnixMilli()
	out["tableStats"] = sizes
	out["storageCategories"] = map[string]any{"totalBytes": total, "otherBytes": max(0, total-used), "categories": cats}
	return out
}

func (s *Server) storageThresholds() map[string]any {
	v := map[string]any{"warningThresholdMb": 500, "growthWarningMbPerDay": 50, "warningCooldownMinutes": 60}
	for _, r := range s.rulesCached() { // 预警线在通知管理的「系统提醒」里设置
		if builtinKey(r) == "system-notice" {
			p := mm(mm(r["condition_json"])["params"])
			for k := range v {
				if f := fnum(p[k], 0); f > 0 {
					v[k] = f
				}
			}
		}
	}
	return v
}

// 每天记一次库大小，用来算增长趋势。
func (s *Server) recordDBSize() {
	m := map[string]int64{}
	_, _ = s.store.GetSetting("storage.size_hist", &m)
	m[time.Now().In(cst).Format("2006-01-02")] = s.dbBytes()
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for len(keys) > 14 {
		delete(m, keys[0])
		keys = keys[1:]
	}
	_ = s.store.SetSetting("storage.size_hist", m)
}

func (s *Server) growthPerDay() any {
	m := map[string]int64{}
	_, _ = s.store.GetSetting("storage.size_hist", &m)
	if len(m) < 2 {
		return nil
	}
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	a, _ := time.Parse("2006-01-02", keys[0])
	b, _ := time.Parse("2006-01-02", keys[len(keys)-1])
	days := b.Sub(a).Hours() / 24
	if days < 1 {
		return nil
	}
	return float64(m[keys[len(keys)-1]]-m[keys[0]]) / (1 << 20) / days
}

// RunStorage 后台：启动 10 分钟后、之后每 6 小时按策略清理（不压缩），每天记一次库大小。
func (s *Server) RunStorage(ctx context.Context) {
	s.applyRetention()
	t := time.NewTimer(10 * time.Minute) // 经常重启的面板也要能清到
	defer t.Stop()
	s.recordDBSize()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			stRun.Lock()
			_, _ = s.runCleanup(false, nil)
			stRun.Unlock()
			s.recordDBSize()
			rsMu.Lock()
			gcRestore()
			rsMu.Unlock()
			dropPreviousDB(s.cfg.DataDir, time.Now())
			if s.davError() == "" {
				s.retryDavDeletes()
			}
			t.Reset(6 * time.Hour)
		}
	}
}

// ---------- 路由 ----------

func (s *Server) storageRoutes(a func(string, http.HandlerFunc)) {
	a("GET /api/storage/status", func(w http.ResponseWriter, r *http.Request) {
		legacyOK(w, s.storageStatus(r.URL.Query().Get("statsOnly") == "1"))
	})
	a("GET /api/storage/thresholds", func(w http.ResponseWriter, r *http.Request) { legacyOK(w, s.storageThresholds()) })
	a("GET /api/storage/history", func(w http.ResponseWriter, r *http.Request) {
		var list []map[string]any
		_, _ = s.store.GetSetting("storage.history", &list)
		if list == nil {
			list = []map[string]any{}
		}
		if len(list) > 10 {
			list = list[:10]
		}
		legacyOK(w, map[string]any{"entries": list})
	})
	a("GET /api/storage/retention", func(w http.ResponseWriter, r *http.Request) {
		d := s.retention()
		legacyOK(w, map[string]any{"retentionDomains": d, "retention": d.flat()})
	})
	a("PUT /api/storage/retention", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Domains map[string]map[string]float64 `json:"domains"`
		}
		if err := readJSON(r, &body); err != nil || len(body.Domains) == 0 {
			legacyFail(w, 400, "INVALID_BODY", "参数不正确")
			return
		}
		retMu.Lock()
		defer retMu.Unlock()
		var saved map[string]map[string]int
		if _, err := s.store.GetSetting("storage.retention", &saved); err != nil {
			legacyFail(w, 500, "SAVE_FAILED", "保存失败，请重试")
			return
		}
		if saved == nil {
			saved = map[string]map[string]int{}
		}
		def := defaultRetention()
		for dom, kv := range body.Domains {
			if _, okk := def[dom]; !okk || dom == "disk" {
				legacyFail(w, 400, "INVALID_DOMAIN", "未知的保留类别："+dom)
				return
			}
			for k, v := range kv {
				rg, known := retRange[k]
				if _, inDom := def[dom][k]; !known || !inDom {
					legacyFail(w, 400, "INVALID_FIELD", "未知的保留字段："+k)
					return
				}
				n := int(v)
				if float64(n) != v || n < rg[0] || n > rg[1] {
					legacyFail(w, 400, "OUT_OF_RANGE", fmt.Sprintf("%s 需为 %d–%d 的整数", k, rg[0], rg[1]))
					return
				}
				if saved[dom] == nil {
					saved[dom] = map[string]int{}
				}
				saved[dom][k] = n
			}
		}
		if err := s.store.SetSetting("storage.retention", saved); err != nil {
			legacyFail(w, 500, "SAVE_FAILED", "保存失败")
			return
		}
		s.applyRetention()
		s.audit(r, "retention_updated", map[string]any{"domains": body.Domains})
		d := s.retention()
		legacyOK(w, map[string]any{"retentionDomains": d, "retention": d.flat()})
	})
	a("POST /api/storage/cleanup", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			DryRun bool `json:"dryRun"`
		}
		_ = readJSON(r, &body)
		dry := body.DryRun
		j := s.startStorageJob("cleanup", func(log func(string)) (map[string]any, error) {
			before := s.dbBytes()
			n, err := s.runCleanup(dry, log)
			if err != nil || dry {
				if dry {
					return map[string]any{"mode": "dry-run", "candidates": n}, err
				}
				return nil, err
			}
			if err := s.vacuum(log); err != nil {
				return nil, err
			}
			s.tableSizes(true)
			return map[string]any{"mode": "cleanup", "deleted": n, "freedMb": float64(max(0, before-s.dbBytes())) / (1 << 20)}, nil
		})
		if !dry {
			s.audit(r, "storage_cleanup", nil)
		}
		legacyOK(w, map[string]any{"jobId": j.ID})
	})
	a("POST /api/storage/optimize", func(w http.ResponseWriter, r *http.Request) {
		j := s.startStorageJob("optimize", func(log func(string)) (map[string]any, error) {
			before := s.dbBytes()
			if err := s.vacuum(log); err != nil {
				return nil, err
			}
			s.tableSizes(true)
			return map[string]any{"mode": "optimize-only", "freedMb": float64(max(0, before-s.dbBytes())) / (1 << 20)}, nil
		})
		s.audit(r, "storage_optimize", nil)
		legacyOK(w, map[string]any{"jobId": j.ID})
	})
	a("POST /api/storage/checkpoint", func(w http.ResponseWriter, r *http.Request) {
		if s.store.IsPG() {
			legacyOK(w, map[string]any{"message": "PostgreSQL 不需要回收临时文件"})
			return
		}
		if _, err := s.store.DB.Exec(`PRAGMA wal_checkpoint(TRUNCATE)`); err != nil {
			legacyFail(w, 500, "CHECKPOINT_FAILED", "回收失败")
			return
		}
		legacyOK(w, map[string]any{"message": "已回收临时文件空间"})
	})
	a("GET /api/storage/jobs/{id}", func(w http.ResponseWriter, r *http.Request) {
		stMu.Lock()
		j := stJobs[r.PathValue("id")]
		var v storageJob
		if j != nil {
			v = *j
		}
		stMu.Unlock()
		if j == nil {
			legacyFail(w, 404, "NOT_FOUND", "任务不存在或已过期")
			return
		}
		legacyOK(w, v)
	})
	a("POST /api/admin/cleanup-expired", func(w http.ResponseWriter, r *http.Request) {
		now := time.Now().Unix()
		var n int64
		for _, q := range []struct {
			sql string
			arg any
		}{
			{`DELETE FROM sessions WHERE expires_at < ?`, now},
			{`DELETE FROM enrollments WHERE expires_at > 0 AND expires_at < ?`, now},
			{`DELETE FROM audit_logs WHERE created_at < ?`, time.Now().AddDate(0, 0, -s.retention().int("audit", "audit_log_days")).UnixMilli()},
		} {
			res, err := s.store.DB.Exec(q.sql, q.arg)
			if err != nil {
				legacyFail(w, 500, "CLEANUP_FAILED", "清理失败："+whyText(err))
				return
			}
			c, _ := res.RowsAffected()
			n += c
		}
		s.audit(r, "expired_records_cleaned", map[string]any{"deleted": n})
		writeJSON(w, 200, map[string]any{"success": true, "status": 1, "message": fmt.Sprintf("已清理 %d 条过期记录", n), "deletedCount": n})
	})
	a("GET /api/admin/config/health", func(w http.ResponseWriter, r *http.Request) {
		ad, _ := s.adminAuth()
		entry := GetLoginEntry(s.store)
		checks := map[string]any{
			"adminPassword": map[string]any{"exists": ad != nil && ad.PasswordHash != "", "secure": ad != nil && ad.PasswordHash != "",
				"message": map[bool]string{true: "已设置", false: "未设置"}[ad != nil && ad.PasswordHash != ""]},
			"twoFactor": map[string]any{"secure": ad.anyTwoFA(),
				"message": map[bool]string{true: "已开启", false: "未开启（建议开启）"}[ad.anyTwoFA()]},
			"loginPath": map[string]any{"exists": true, "valid": true,
				"message": map[bool]string{true: "动态入口已开启", false: "使用默认 /login"}[entry.Enabled]},
			"rateLimit": map[string]any{"maxAttempts": 5, "valid": true, "message": "已开启"},
		}
		st := "healthy"
		if !ad.anyTwoFA() {
			st = "warning"
		}
		writeJSON(w, 200, map[string]any{"success": true, "health": map[string]any{
			"config":   map[string]any{"status": "healthy", "initialized": true, "lastUpdated": time.Now().UTC().Format(time.RFC3339)},
			"security": map[string]any{"status": st, "checks": checks, "timestamp": time.Now().UnixMilli()}}})
	})
}
