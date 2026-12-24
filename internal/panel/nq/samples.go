package nq

import (
	"database/sql"
	"maps"
	"math"
	"sort"
	"strings"
	"sync"
	"time"

	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

// Latest 某节点对某目标最近一轮的结果。
type Latest struct {
	At          int64
	Sent, Recv  int
	Avg         *float64
	StatusCode  int
	FailureKind string
	Error       string
	Address     string
}

func (l *Latest) Loss() float64 {
	if l.Sent == 0 {
		return 100
	}
	return float64(l.Sent-l.Recv) / float64(l.Sent) * 100
}

func (l *Latest) SuccessRate() float64 {
	if l.Sent == 0 {
		return 0
	}
	return float64(l.Recv) / float64(l.Sent)
}

// LatestFor 最近结果（tid -> sid）。
func (e *Engine) LatestFor(tid string) map[string]*Latest {
	e.latMu.RLock()
	defer e.latMu.RUnlock()
	out := map[string]*Latest{}
	for k, v := range e.latest[tid] {
		c := *v
		out[k] = &c
	}
	return out
}

// LatestOf 一台节点对一个目标的最近结果，没有就是 nil。
func (e *Engine) LatestOf(tid, sid string) *Latest {
	e.latMu.RLock()
	defer e.latMu.RUnlock()
	l := e.latest[tid][sid]
	if l == nil {
		return nil
	}
	c := *l
	return &c
}

// mergeMinute 探测间隔不到一分钟时，同一分钟的几轮合在一起，不能后一轮盖掉前一轮（会漏掉丢包）。
const mergeMinute = ` ON CONFLICT(sid,tid,ts) DO UPDATE SET
	avg=CASE WHEN nq_m.avg IS NULL THEN excluded.avg WHEN excluded.avg IS NULL THEN nq_m.avg
		ELSE (nq_m.avg*nq_m.recv+excluded.avg*excluded.recv)/(nq_m.recv+excluded.recv) END,
	min=CASE WHEN nq_m.min IS NULL OR excluded.min<nq_m.min THEN COALESCE(excluded.min,nq_m.min) ELSE nq_m.min END,
	max=CASE WHEN nq_m.max IS NULL OR excluded.max>nq_m.max THEN COALESCE(excluded.max,nq_m.max) ELSE nq_m.max END,
	loss=(nq_m.loss*nq_m.sent+excluded.loss*excluded.sent)/(nq_m.sent+excluded.sent),
	lossmax=CASE WHEN excluded.lossmax>nq_m.lossmax THEN excluded.lossmax ELSE nq_m.lossmax END,
	jit=COALESCE(excluded.jit,nq_m.jit), sent=nq_m.sent+excluded.sent, recv=nq_m.recv+excluded.recv`

// notApplicable 这台节点本来就测不了这个目标（没有 IPv6、目标没有该类地址、探针没有 Ping 权限）：不算丢包，也不告警。
// oldNoV6：0.3.6 及更早的探针分不出「没有 IPv6」，而这台节点也没有 IPv6 地址，按报错内容判断。
func notApplicable(t *Target, r protocol.ProbeResult, oldNoV6 bool) string {
	v6 := t.AddressFamily == "ipv6" || strings.Contains(r.Address, ":")
	switch {
	case r.Recv > 0:
		return ""
	case r.FailureKind == "no_ipv6":
		return "节点没有 IPv6"
	case r.FailureKind == "family":
		return "目标没有该类地址"
	case oldNoV6 && v6 && (r.FailureKind == "unreachable" || strings.Contains(r.Error, "network is unreachable") || strings.Contains(r.Error, "cannot assign requested address")):
		return "节点没有 IPv6"
	case t.TestType == "ping" && strings.Contains(r.Error, "socket: permission denied"):
		return "探针没有 Ping 权限，需要用 root 安装"
	case t.TestType == "ping" && strings.Contains(r.Error, "socket: operation not permitted"): // 已经是 root，但在容器里被限制了
		return "容器没有 Ping 权限，需要加上 NET_RAW"
	}
	return ""
}

// setNA 记下（why 为空时取消）「不适用」；返回是不是刚变成不适用。
func (e *Engine) setNA(tid, sid, why string) bool {
	e.latMu.Lock()
	defer e.latMu.Unlock()
	if why == "" {
		delete(e.na[tid], sid)
		return false
	}
	if e.na == nil {
		e.na = map[string]map[string]string{}
	}
	if e.na[tid] == nil {
		e.na[tid] = map[string]string{}
	}
	fresh := e.na[tid][sid] == ""
	e.na[tid][sid] = why
	delete(e.latest[tid], sid)
	return fresh
}

// NotApplicable 目标对哪些节点不适用，以及原因。
func (e *Engine) NotApplicable(tid string) map[string]string {
	e.latMu.RLock()
	defer e.latMu.RUnlock()
	return maps.Clone(e.na[tid])
}

// dropDead 以前把「不适用」记成了一直 100% 丢包：从没成功过的，把这些假记录删掉。
func (e *Engine) dropDead(sid, tid string) {
	var got sql.NullInt64
	if e.db.QueryRow(`SELECT SUM(recv) FROM nq_h WHERE sid=? AND tid=?`, sid, tid).Scan(&got) != nil || got.Int64 > 0 {
		return
	}
	if e.db.QueryRow(`SELECT SUM(recv) FROM nq_m WHERE sid=? AND tid=?`, sid, tid).Scan(&got) != nil || got.Int64 > 0 {
		return
	}
	for _, tb := range []string{"nq_m", "nq_5m", "nq_h", "nq_d"} {
		_, _ = e.db.Exec(`DELETE FROM `+tb+` WHERE sid=? AND tid=?`, sid, tid)
	}
	e.forgetHourly()
}

// Ingest 写入探针一轮的结果。
func (e *Engine) Ingest(sid string, rep protocol.ProbeReport, oldNoV6 bool) {
	ts := rep.Round / 60 * 60
	var na []string
	defer func() { // 写在 Rollback 前面，等事务结束了才轮到它：数据库只有一个连接，事务还占着就去清会一直等下去，整个面板跟着卡住
		for _, tid := range na {
			e.dropDead(sid, tid)
		}
	}()
	tx, err := e.db.Begin()
	if err != nil {
		e.log.Warn("nq write", "err", err)
		return
	}
	defer tx.Rollback()
	for _, r := range rep.Results {
		t := e.Target(r.ID)
		if t == nil || !e.Applies(t, sid) { // 没让这台测的不收：HTTP 监控的可用率是几台合在一起算的，不能被别的节点改掉
			continue
		}
		if why := notApplicable(t, r, oldNoV6); why != "" {
			if e.setNA(r.ID, sid, why) {
				na = append(na, r.ID)
			}
			continue
		}
		e.setNA(r.ID, sid, "")
		if r.Sent <= 0 {
			continue
		}
		l := &Latest{At: r.At, Sent: r.Sent, Recv: r.Recv, Avg: r.Avg, StatusCode: r.StatusCode, FailureKind: r.FailureKind, Error: r.Error, Address: r.Address}
		e.latMu.Lock()
		if e.latest[r.ID] == nil {
			e.latest[r.ID] = map[string]*Latest{}
		}
		e.latest[r.ID][sid] = l
		e.latMu.Unlock()
		loss := l.Loss()
		var avg, mn, mx any
		if r.Avg != nil {
			avg, mn, mx = *r.Avg, *r.Avg, *r.Avg
			if r.Min != nil && r.Max != nil {
				mn, mx = *r.Min, *r.Max
			}
		}
		// 抖动：与上一分钟平均延迟的差值
		var jit any
		if r.Avg != nil {
			var prev sql.NullFloat64
			_ = tx.QueryRow(`SELECT avg FROM nq_m WHERE sid=? AND tid=? AND ts<? ORDER BY ts DESC LIMIT 1`, sid, r.ID, ts).Scan(&prev)
			if prev.Valid {
				jit = math.Abs(*r.Avg - prev.Float64)
			}
		}
		if _, err := tx.Exec(`INSERT INTO nq_m(sid,tid,ts,avg,min,max,loss,lossmax,jit,sent,recv) VALUES(?,?,?,?,?,?,?,?,?,?,?)`+mergeMinute,
			sid, r.ID, ts, avg, mn, mx, loss, loss, jit, r.Sent, r.Recv); err != nil {
			e.log.Warn("nq write", "err", err)
			return
		}
		if t.TestType == "http" {
			ok := 0
			if r.Recv > 0 {
				ok = 1
			}
			var lat float64
			n := 0
			if r.Avg != nil {
				lat, n = *r.Avg, 1
			}
			if _, err := tx.Exec(`INSERT INTO nq_http(tid,ts,ok,fail,lat_sum,lat_n) VALUES(?,?,?,?,?,?)
				ON CONFLICT(tid,ts) DO UPDATE SET ok=nq_http.ok+excluded.ok, fail=nq_http.fail+excluded.fail, lat_sum=nq_http.lat_sum+excluded.lat_sum, lat_n=nq_http.lat_n+excluded.lat_n`,
				r.ID, ts, ok, 1-ok, lat, n); err != nil {
				e.log.Warn("nq write", "err", err)
				return
			}
		}
	}
	if err := tx.Commit(); err != nil {
		e.log.Warn("nq write", "err", err)
	}
}

// ---------- 汇总 ----------

// Row 一个时间桶的统计。
type Row struct {
	SID, TID   string
	TS         int64
	Avg        *float64
	Min, Max   *float64
	Loss       *float64
	LossMax    *float64
	Jit        *float64
	Sent, Recv int
}

// Gran 粒度：表名、桶长（秒）、保留天数。
type Gran struct {
	Name   string
	Table  string
	Bucket int64
	Keep   int
}

var (
	GranM  = Gran{"m", "nq_m", 60, 3}
	Gran5m = Gran{"5m", "nq_5m", 300, 8}
	GranH  = Gran{"h", "nq_h", 3600, 32}
	GranD  = Gran{"d", "nq_d", 86400, 90}
	Grans  = map[string]Gran{"m": GranM, "5m": Gran5m, "h": GranH, "d": GranD}

	keepMu   sync.RWMutex
	keepDays = map[string]int{}
)

// SetKeep 设置各粒度保留天数（后台"数据保留"里改）。
func SetKeep(m map[string]int) {
	keepMu.Lock()
	defer keepMu.Unlock()
	for k, v := range m {
		if v > 0 {
			keepDays[k] = v
		}
	}
}

// KeepDays 某粒度当前的保留天数。
func KeepDays(g Gran) int {
	keepMu.RLock()
	defer keepMu.RUnlock()
	if v, ok := keepDays[g.Name]; ok {
		return v
	}
	return g.Keep
}

// bucketStart 桶起点；按天的桶以北京时间零点为界。
func bucketStart(ts, b int64) int64 {
	if b >= 86400 {
		return (ts+8*3600)/86400*86400 - 8*3600
	}
	return ts / b * b
}

func fp(v sql.NullFloat64) *float64 {
	if !v.Valid {
		return nil
	}
	x := v.Float64
	return &x
}

func (e *Engine) scan(table string, where string, args ...any) ([]Row, error) {
	rows, err := e.db.Query(`SELECT sid,tid,ts,avg,min,max,loss,lossmax,jit,sent,recv FROM `+table+` WHERE `+where+` ORDER BY ts`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Row
	for rows.Next() {
		var r Row
		var avg, mn, mx, loss, lm, jit sql.NullFloat64
		if err := rows.Scan(&r.SID, &r.TID, &r.TS, &avg, &mn, &mx, &loss, &lm, &jit, &r.Sent, &r.Recv); err != nil {
			return nil, err
		}
		r.Avg, r.Min, r.Max, r.Loss, r.LossMax, r.Jit = fp(avg), fp(mn), fp(mx), fp(loss), fp(lm), fp(jit)
		out = append(out, r)
	}
	return out, rows.Err()
}

// merge 把多条更细的记录合成一条（延迟按成功次数加权）。
func merge(sid, tid string, ts int64, in []Row) Row {
	out := Row{SID: sid, TID: tid, TS: ts}
	var latW, latSum, lossSum, jitSum float64
	var lossN, jitN int
	for _, r := range in {
		out.Sent += r.Sent
		out.Recv += r.Recv
		if r.Avg != nil {
			w := float64(max(r.Recv, 1))
			latSum += *r.Avg * w
			latW += w
		}
		if r.Min != nil && (out.Min == nil || *r.Min < *out.Min) {
			v := *r.Min
			out.Min = &v
		}
		if r.Max != nil && (out.Max == nil || *r.Max > *out.Max) {
			v := *r.Max
			out.Max = &v
		}
		if r.Loss != nil {
			lossSum += *r.Loss
			lossN++
		}
		lm := r.LossMax
		if lm == nil {
			lm = r.Loss
		}
		if lm != nil && (out.LossMax == nil || *lm > *out.LossMax) {
			v := *lm
			out.LossMax = &v
		}
		if r.Jit != nil {
			jitSum += *r.Jit
			jitN++
		}
	}
	if latW > 0 {
		v := latSum / latW
		out.Avg = &v
	}
	if lossN > 0 {
		v := lossSum / float64(lossN)
		out.Loss = &v
	}
	if jitN > 0 {
		v := jitSum / float64(jitN)
		out.Jit = &v
	}
	return out
}

// group 按桶合并。
func group(in []Row, b int64) []Row {
	type key struct {
		sid, tid string
		ts       int64
	}
	m := map[key][]Row{}
	var keys []key
	for _, r := range in {
		k := key{r.SID, r.TID, bucketStart(r.TS, b)}
		if _, ok := m[k]; !ok {
			keys = append(keys, k)
		}
		m[k] = append(m[k], r)
	}
	out := make([]Row, 0, len(keys))
	for _, k := range keys {
		out = append(out, merge(k.sid, k.tid, k.ts, m[k]))
	}
	sort.Slice(out, func(i, j int) bool { return out[i].TS < out[j].TS })
	return out
}

// Watermark 某粒度（5m / h / d）已经汇总到什么时间。
func (e *Engine) Watermark(name string) int64 { return e.watermark(Gran{Name: name}) }

func (e *Engine) watermark(g Gran) int64 {
	var wm int64
	e.GetKV("wm."+g.Name, &wm)
	return wm
}

// 主键是 (sid,tid,ts)：不写明 tid 的话，数据库要把这个节点的全部历史翻一遍才能按时间筛
const bySidTids = " AND tid IN (SELECT id FROM nq_targets)"

// Fetch 取某粒度的数据；尚未汇总的最近一段从分钟表现算，保证最新。
func (e *Engine) Fetch(g Gran, sid, tid string, from, to int64) ([]Row, error) {
	cond := "ts>=? AND ts<?"
	args := []any{}
	if sid != "" {
		cond += " AND sid=?"
	}
	if tid != "" {
		cond += " AND tid=?"
	} else if sid != "" {
		cond += bySidTids
	}
	mk := func(a, b int64) []any {
		x := []any{a, b}
		if sid != "" {
			x = append(x, sid)
		}
		if tid != "" {
			x = append(x, tid)
		}
		return x
	}
	_ = args
	if g.Name == "m" {
		return e.scan("nq_m", cond, mk(from, to)...)
	}
	wm := e.watermark(g)
	var out []Row
	if wm > from {
		r, err := e.scan(g.Table, cond, mk(from, min(wm, to))...)
		if err != nil {
			return nil, err
		}
		out = r
	}
	if wm < to {
		tail, err := e.scan("nq_m", cond, mk(max(wm, bucketStart(from, g.Bucket)), to)...)
		if err != nil {
			return nil, err
		}
		for _, r := range group(tail, g.Bucket) {
			if r.TS >= from-g.Bucket {
				out = append(out, r)
			}
		}
	}
	return out, nil
}

// Rollup 把已经结束的桶写进汇总表（每分钟调用一次）。
func (e *Engine) Rollup() {
	now := time.Now().Unix()
	for _, g := range []Gran{Gran5m, GranH, GranD} {
		wm := e.watermark(g)
		if wm == 0 {
			if e.unread.Check("wm."+g.Name) != nil { // 是没读出来，不是从没汇总过：从头再来的话，剩半天的分钟数据会盖掉早就汇总好的那一天
				continue
			}
			var first sql.NullInt64
			_ = e.db.QueryRow(`SELECT MIN(ts) FROM nq_m`).Scan(&first)
			if !first.Valid {
				continue
			}
			wm = bucketStart(first.Int64, g.Bucket)
		}
		if wm > now { // 系统时间跳到过将来、又改回来了：不退回来的话，要等到那一天图表才会再更新
			wm = bucketStart(now, g.Bucket)
			if g.Bucket < 86400 { // 刚改回来的那一格多半已经过完了；按天的不能退，昨天的分钟数据可能不全
				wm -= g.Bucket
			}
			if err := e.SetKV("wm."+g.Name, wm); err != nil {
				continue
			}
			e.forgetHourly()
		}
		end := bucketStart(now-90, g.Bucket) // 留 90 秒给晚到的上报
		if end <= wm {
			continue
		}
		if err := e.rollup(g, wm, end); err != nil {
			e.log.Warn("nq rollup", "err", err)
			continue
		}
		_ = e.SetKV("wm."+g.Name, end)
	}
}

// rollup 一台节点一台节点地汇总：按天汇总时要读一整天的分钟数据，全部节点一起读会占很多内存。
func (e *Engine) rollup(g Gran, from, to int64) error {
	rows, err := e.db.Query(`SELECT DISTINCT sid FROM nq_m WHERE ts>=? AND ts<?`, from, to)
	if err != nil {
		return err
	}
	var sids []string
	for rows.Next() {
		var sid string
		if err := rows.Scan(&sid); err != nil {
			rows.Close()
			return err
		}
		sids = append(sids, sid)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, sid := range sids {
		in, err := e.scan("nq_m", "ts>=? AND ts<? AND sid=?"+bySidTids, from, to, sid)
		if err != nil {
			return err
		}
		tx, err := e.db.Begin()
		if err != nil {
			return err
		}
		for _, r := range group(in, g.Bucket) {
			if _, err := tx.Exec(`INSERT OR REPLACE INTO `+g.Table+`(sid,tid,ts,avg,min,max,loss,lossmax,jit,sent,recv) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
				r.SID, r.TID, r.TS, ptr(r.Avg), ptr(r.Min), ptr(r.Max), ptr(r.Loss), ptr(r.LossMax), ptr(r.Jit), r.Sent, r.Recv); err != nil {
				_ = tx.Rollback()
				return err
			}
		}
		if err := tx.Commit(); err != nil {
			return err
		}
	}
	return nil
}

func ptr(p *float64) any {
	if p == nil {
		return nil
	}
	return *p
}

// Cleanup 按保留天数删除旧数据。数据多时要几分钟，不能占着每分钟的汇总。
func (e *Engine) Cleanup() {
	e.purging.Lock()
	defer e.purging.Unlock()
	now := time.Now().Unix()
	for _, g := range []Gran{GranM, Gran5m, GranH, GranD} {
		if _, err := store.Prune(e.db, g.Table, "ts", now-int64(KeepDays(g))*86400); err != nil {
			e.log.Warn("nq cleanup", "err", err)
		}
	}
	if _, err := store.Prune(e.db, "nq_http", "ts", now-91*86400); err != nil {
		e.log.Warn("nq cleanup", "err", err)
	}
}

// Run 后台：每分钟汇总，每 6 小时清理。
func (e *Engine) Run(stop <-chan struct{}) {
	t := time.NewTicker(time.Minute)
	defer t.Stop()
	e.Rollup() // 停机好几天再启动时，停机前那天的分钟数据已经过了保留天数：先汇总再清理，不然那天的数据就没了
	go func() {
		e.purge()
		e.Cleanup()
	}()
	last := time.Now()
	for {
		select {
		case <-stop:
			return
		case <-t.C:
			e.catchUp()
			e.Rollup()
			if time.Since(last) > 6*time.Hour {
				go e.Cleanup()
				last = time.Now()
			}
		}
	}
}
