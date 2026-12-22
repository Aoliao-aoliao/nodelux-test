// Package metrics 保存节点历史指标，供详情页图表使用。
//
// 分三层，越久越粗：
//   - 15 秒点：内存环形缓冲，最近 2 小时（10 分钟 / 1 小时视图）
//   - 1 分钟点：SQLite metrics_m，保留 3 天（24 小时视图）
//   - 1 小时点：SQLite metrics_h，含均值与峰值，保留 90 天（7/30/60 天视图）
//
// 另外按小时记账流量（traffic_hourly），用于月流量、今日流量和流量统计图；
// 每小时记一次各分区用量（disk_h），用于硬盘使用率历史。
package metrics

import (
	"nodelux/internal/panel/store"
	"database/sql"
	"fmt"
	"log/slog"
	"math"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"nodelux/internal/protocol"
)

// Fields 与前端 /bandwidth/history 的字段名一致。
var Fields = []string{"cpu", "mem", "swap", "ibw", "obw", "load1", "load5", "load15", "disk_r", "disk_w", "tcp", "tcp_est", "temp"}

const nf = 13

var fieldIdx = func() map[string]int {
	m := map[string]int{}
	for i, f := range Fields {
		m[f] = i
	}
	return m
}()

type vec [nf]float64

func nanVec() vec {
	var v vec
	for i := range v {
		v[i] = math.NaN()
	}
	return v
}

type acc struct {
	start int64 // 桶起点（毫秒）
	sum   vec
	cnt   [nf]int
}

func (a *acc) add(v vec) {
	for i, x := range v {
		if !math.IsNaN(x) {
			a.sum[i] += x
			a.cnt[i]++
		}
	}
}

func (a *acc) avg() vec {
	out := nanVec()
	for i := range out {
		if a.cnt[i] > 0 {
			out[i] = a.sum[i] / float64(a.cnt[i])
		}
	}
	return out
}

type point struct {
	ts int64
	v  vec
}

type node struct {
	ring      []point // 15 秒点
	a15, aMin *acc
	lastUp    uint64
	lastNet   protocol.InOut
	lastDevs  map[string]protocol.InOut // 每块网卡上次的累计值
	hasNet    bool
	pendIn    uint64 // 尚未写库的流量增量
	pendOut   uint64
	diskHour  int64 // 上次记录分区用量的整点
}

const ringMax = 480 // 2 小时

type Recorder struct {
	db  *sql.DB
	log *slog.Logger
	loc *time.Location

	// Split 节点的流量重置时刻落在一小时中的第几分钟（0 = 整点）
	Split func(sid string) int

	mu    sync.Mutex
	nodes map[string]*node

	// 保留天数（0 用默认值）；状态事件 -1 表示永久保留
	keepMinDays, keepHourDays, keepEventDays atomic.Int64
}

// SetRetention 设置分钟级、小时级负载和状态事件的保留天数（eventDays=0 表示永久）。
func (r *Recorder) SetRetention(minDays, hourDays, eventDays int) {
	r.keepMinDays.Store(int64(minDays))
	r.keepHourDays.Store(int64(hourDays))
	if eventDays == 0 {
		eventDays = -1
	}
	r.keepEventDays.Store(int64(eventDays))
}

func keepOr(v *atomic.Int64, def int64) int64 {
	if n := v.Load(); n != 0 {
		return n
	}
	return def
}

func init() { store.RegisterSchema(schema) }

const schema = `
CREATE TABLE IF NOT EXISTS metrics_m (
  sid TEXT NOT NULL, ts INTEGER NOT NULL,
  cpu REAL, mem REAL, swap REAL, ibw REAL, obw REAL, load1 REAL, load5 REAL, load15 REAL,
  disk_r REAL, disk_w REAL, tcp REAL, tcp_est REAL, temp REAL,
  PRIMARY KEY (sid, ts)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS metrics_h (
  sid TEXT NOT NULL, ts INTEGER NOT NULL,
  cpu REAL, mem REAL, swap REAL, ibw REAL, obw REAL, load1 REAL, load5 REAL, load15 REAL,
  disk_r REAL, disk_w REAL, tcp REAL, tcp_est REAL, temp REAL,
  cpu_max REAL, mem_max REAL, swap_max REAL, ibw_max REAL, obw_max REAL, load1_max REAL, load5_max REAL, load15_max REAL,
  disk_r_max REAL, disk_w_max REAL, tcp_max REAL, tcp_est_max REAL, temp_max REAL,
  PRIMARY KEY (sid, ts)) WITHOUT ROWID;
DROP TABLE IF EXISTS traffic_daily;
CREATE TABLE IF NOT EXISTS traffic_hourly (
  sid TEXT NOT NULL, ts INTEGER NOT NULL, rx INTEGER NOT NULL DEFAULT 0, tx INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (sid, ts)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS disk_h (
  sid TEXT NOT NULL, mount TEXT NOT NULL, ts INTEGER NOT NULL, used INTEGER, total INTEGER, avail INTEGER,
  PRIMARY KEY (sid, mount, ts)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS node_events (
  sid TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL,
  PRIMARY KEY (sid, kind, at)) WITHOUT ROWID;
`

// Location 流量按北京时间切日、切月（与演示站一致）。
func Location() *time.Location {
	if l, err := time.LoadLocation("Asia/Shanghai"); err == nil {
		return l
	}
	return time.FixedZone("UTC+8", 8*3600)
}

func New(db *sql.DB, log *slog.Logger) (*Recorder, error) {
	if _, err := db.Exec(schema); err != nil {
		return nil, fmt.Errorf("metrics schema: %w", err)
	}
	return &Recorder{db: db, log: log, loc: Location(), nodes: map[string]*node{}}, nil
}

func pct(used, total uint64) float64 {
	if total == 0 {
		return math.NaN()
	}
	return float64(used) / float64(total) * 100
}

func toVec(st *protocol.Stat) vec {
	v := nanVec()
	v[0] = st.CPU.Multi * 100
	v[1] = st.Mem.Virtual.UsedPercent
	v[2] = pct(st.Mem.Swap.Used, st.Mem.Swap.Total)
	if st.Mem.Swap.Total == 0 {
		v[2] = 0
	}
	v[3], v[4] = float64(st.Net.Delta.In), float64(st.Net.Delta.Out)
	if d := st.Diagnostics; d != nil && d.LoadStatus != nil {
		v[5], v[6], v[7] = st.Load[0], st.Load[1], st.Load[2]
	}
	if st.DiskIO != nil {
		v[8], v[9] = float64(st.DiskIO.Delta.Read), float64(st.DiskIO.Delta.Write)
	}
	v[10], v[11] = float64(st.Net.Connections.TCPTotal), float64(st.Net.Connections.TCPEstablished)
	if d := st.Diagnostics; d != nil && d.TemperatureSensors != nil {
		best := math.NaN()
		for _, t := range d.TemperatureSensors.Items {
			if math.IsNaN(best) || t.Temperature > best {
				best = t.Temperature
			}
		}
		v[12] = best
	}
	return v
}


// Add 记录一次采样。at 为面板收到的时间。
func (r *Recorder) Add(sid string, st *protocol.Stat, at time.Time) {
	ms := at.UnixMilli()
	v := toVec(st)
	r.mu.Lock()
	n := r.nodes[sid]
	if n == nil {
		n = &node{}
		r.nodes[sid] = n
	}
	// 15 秒桶
	b15 := ms / 15000 * 15000
	if n.a15 != nil && n.a15.start != b15 {
		n.ring = append(n.ring, point{n.a15.start, n.a15.avg()})
		if len(n.ring) > ringMax {
			n.ring = append(n.ring[:0], n.ring[len(n.ring)-ringMax:]...)
		}
		n.a15 = nil
	}
	if n.a15 == nil {
		n.a15 = &acc{start: b15}
	}
	n.a15.add(v)
	// 1 分钟桶
	var flushMin *point
	bm := ms / 60000 * 60000
	if n.aMin != nil && n.aMin.start != bm {
		flushMin = &point{n.aMin.start, n.aMin.avg()}
		n.aMin = nil
	}
	if n.aMin == nil {
		n.aMin = &acc{start: bm}
	}
	n.aMin.add(v)
	// 重启检测：开机时长变短
	var reboot int64
	if n.lastUp > 0 && st.Uptime+60 < n.lastUp {
		reboot = ms - int64(st.Uptime)*1000
	}
	n.lastUp = st.Uptime
	var diskRec []protocol.DiskItem
	if h := ms / 3600000 * 3600000; h != n.diskHour && len(st.Disks) > 0 {
		n.diskHour = h
		diskRec = st.Disks
	}
	// 流量记账：累计计数器的增量；计数器变小说明重启过，从 0 算起
	tot := st.Net.Total
	if n.hasNet {
		din, dout := n.traffic(&st.Net)
		// 单次增量超过 1 TB 视为异常，丢弃
		if din < 1<<40 && dout < 1<<40 {
			n.pendIn += din
			n.pendOut += dout
		}
	}
	n.lastNet, n.hasNet, n.lastDevs = tot, true, nil
	if len(st.Net.Devices) > 0 {
		n.lastDevs = make(map[string]protocol.InOut, len(st.Net.Devices))
		for k, d := range st.Net.Devices {
			n.lastDevs[k] = d.Total
		}
	}
	var tin, tout uint64
	if flushMin != nil {
		tin, tout = n.pendIn, n.pendOut
		n.pendIn, n.pendOut = 0, 0
	}
	r.mu.Unlock()

	if flushMin != nil {
		r.writeMinute(sid, *flushMin, tin, tout, time.UnixMilli(flushMin.ts))
	}
	if reboot > 0 {
		_, _ = r.db.Exec(`INSERT OR IGNORE INTO node_events(sid,kind,at) VALUES(?,?,?)`, sid, "reboot", reboot/60000*60000)
	}
	h := ms / 3600000 * 3600000
	for _, d := range diskRec {
		_, _ = r.db.Exec(`INSERT OR REPLACE INTO disk_h(sid,mount,ts,used,total,avail) VALUES(?,?,?,?,?,?)`,
			sid, d.Mount, h, int64(d.Used), int64(d.Total), int64(d.Free))
	}
}

// traffic 这次上报比上次多了多少流量。按计入的网卡逐块算：换统计网卡、网卡消失或新出现时，合计值会跳变，但不是真的流量。
func (n *node) traffic(cur *protocol.Net) (in, out uint64) {
	step := func(now, last uint64) uint64 {
		if now >= last {
			return now - last
		}
		return now // 计数器变小说明重新开始计数，从 0 算起
	}
	if sel := cur.DeviceSelection; sel != nil && len(cur.Devices) > 0 && n.lastDevs != nil {
		for _, name := range strings.Split(sel.Selected, ",") {
			d, ok := cur.Devices[name]
			last, had := n.lastDevs[name]
			if ok && had {
				in += step(d.Total.In, last.In)
				out += step(d.Total.Out, last.Out)
			}
		}
		return in, out
	}
	return step(cur.Total.In, n.lastNet.In), step(cur.Total.Out, n.lastNet.Out)
}

// Disconnect 探针断开：把未满一分钟的流量记账写库，下次连上从新计数器开始。
func (r *Recorder) Disconnect(sid string) {
	r.mu.Lock()
	n := r.nodes[sid]
	var tin, tout uint64
	if n != nil {
		tin, tout = n.pendIn, n.pendOut
		n.pendIn, n.pendOut, n.hasNet = 0, 0, false
	}
	r.mu.Unlock()
	if tin+tout > 0 {
		r.addTraffic(sid, time.Now(), tin, tout)
	}
}

// Forget 删除节点时清掉内存和历史数据。
func (r *Recorder) Forget(sid string) {
	r.mu.Lock()
	delete(r.nodes, sid)
	r.mu.Unlock()
	for _, t := range []string{"metrics_m", "metrics_h", "traffic_hourly", "node_events", "disk_h"} {
		_, _ = r.db.Exec(`DELETE FROM `+t+` WHERE sid=?`, sid)
	}
}

func nullable(x float64) any {
	if math.IsNaN(x) || math.IsInf(x, 0) {
		return nil
	}
	return x
}

func (r *Recorder) writeMinute(sid string, p point, tin, tout uint64, at time.Time) {
	args := []any{sid, p.ts}
	for _, x := range p.v {
		args = append(args, nullable(x))
	}
	q := `INSERT OR REPLACE INTO metrics_m(sid,ts,` + strings.Join(Fields, ",") + `) VALUES(?,?` + strings.Repeat(",?", nf) + `)`
	if _, err := r.db.Exec(q, args...); err != nil {
		r.log.Warn("write metrics", "err", err)
	}
	if tin+tout > 0 {
		r.addTraffic(sid, at, tin, tout)
	}
}

func (r *Recorder) addTraffic(sid string, at time.Time, rx, tx uint64) {
	h := at.UnixMilli() / 3600000 * 3600000
	if r.Split != nil { // 重置时刻不在整点：这一小时从该分钟切成两条
		if m := int64(r.Split(sid)) * 60000; m > 0 && at.UnixMilli() >= h+m {
			h += m
		}
	}
	_, err := r.db.Exec(`INSERT INTO traffic_hourly(sid,ts,rx,tx) VALUES(?,?,?,?)
		ON CONFLICT(sid,ts) DO UPDATE SET rx=traffic_hourly.rx+excluded.rx, tx=traffic_hourly.tx+excluded.tx`, sid, h, int64(rx), int64(tx))
	if err != nil {
		r.log.Warn("write traffic", "err", err)
	}
}

// Run 后台任务：每 5 分钟汇总整点小时数据，每天清理过期数据。
func (r *Recorder) Run(stop <-chan struct{}) {
	t := time.NewTicker(5 * time.Minute)
	defer t.Stop()
	r.rollup()
	r.cleanup()
	lastClean := time.Now()
	for {
		select {
		case <-stop:
			return
		case <-t.C:
			r.rollup()
			if time.Since(lastClean) > 6*time.Hour {
				r.cleanup()
				lastClean = time.Now()
			}
		}
	}
}

func (r *Recorder) rollup() {
	var last int64
	_ = r.db.QueryRow(`SELECT COALESCE(MAX(ts),0) FROM metrics_h`).Scan(&last)
	from := last + 3600000
	if last == 0 {
		_ = r.db.QueryRow(`SELECT COALESCE(MIN(ts),0) FROM metrics_m`).Scan(&from)
		if from == 0 {
			return
		}
		from = from / 3600000 * 3600000
	}
	to := time.Now().UnixMilli() / 3600000 * 3600000 // 只汇总已经结束的小时
	if from >= to {
		return
	}
	var cols, aggs []string
	for _, f := range Fields {
		cols = append(cols, f)
		aggs = append(aggs, "AVG("+f+")")
	}
	for _, f := range Fields {
		cols = append(cols, f+"_max")
		aggs = append(aggs, "MAX("+f+")")
	}
	q := `INSERT OR REPLACE INTO metrics_h(sid,ts,` + strings.Join(cols, ",") + `)
		SELECT sid, (ts/3600000)*3600000 AS h, ` + strings.Join(aggs, ",") + `
		FROM metrics_m WHERE ts >= ? AND ts < ? GROUP BY sid, h`
	if _, err := r.db.Exec(q, from, to); err != nil {
		r.log.Warn("rollup", "err", err)
	}
}

func (r *Recorder) cleanup() {
	now := time.Now()
	day := int64(24 * time.Hour / time.Millisecond)
	_, _ = r.db.Exec(`DELETE FROM metrics_m WHERE ts < ?`, now.UnixMilli()-keepOr(&r.keepMinDays, 3)*day)
	_, _ = r.db.Exec(`DELETE FROM metrics_h WHERE ts < ?`, now.UnixMilli()-keepOr(&r.keepHourDays, 91)*day)
	if ev := keepOr(&r.keepEventDays, 91); ev > 0 {
		_, _ = r.db.Exec(`DELETE FROM node_events WHERE at < ?`, now.UnixMilli()-ev*day)
	}
	_, _ = r.db.Exec(`DELETE FROM traffic_hourly WHERE ts < ?`, now.AddDate(-2, 0, 0).UnixMilli())
	_, _ = r.db.Exec(`DELETE FROM disk_h WHERE ts < ?`, now.AddDate(-1, 0, 0).UnixMilli())
}

// ---------- 查询 ----------

// Ranges 支持的时间范围。
var Ranges = map[string]time.Duration{
	"10min": 10 * time.Minute, "1h": time.Hour, "24h": 24 * time.Hour,
	"7d": 7 * 24 * time.Hour, "30d": 30 * 24 * time.Hour, "60d": 60 * 24 * time.Hour, "90d": 90 * 24 * time.Hour,
}

// History 返回 {timestamps, <field>: [...]}，空值为 null。
func (r *Recorder) History(sid, rng string, fields []string) (map[string]any, error) {
	dur, ok := Ranges[rng]
	if !ok {
		return nil, fmt.Errorf("bad range")
	}
	var base []string
	var wantMax []string
	for _, f := range fields {
		if strings.HasSuffix(f, "_max") {
			if _, ok := fieldIdx[strings.TrimSuffix(f, "_max")]; ok {
				wantMax = append(wantMax, f)
			}
		} else if _, ok := fieldIdx[f]; ok {
			base = append(base, f)
		}
	}
	if len(base) == 0 && len(wantMax) == 0 {
		base = []string{"ibw", "obw"}
	}
	now := time.Now().UnixMilli()
	from := now - dur.Milliseconds()
	out := map[string]any{}
	ts := []int64{}
	cols := map[string][]any{}
	for _, f := range append(append([]string{}, base...), wantMax...) {
		cols[f] = []any{}
	}
	push := func(t int64, get func(string) any) {
		ts = append(ts, t)
		for f := range cols {
			cols[f] = append(cols[f], get(f))
		}
	}
	switch {
	case dur <= time.Hour:
		r.mu.Lock()
		var ring []point
		if n := r.nodes[sid]; n != nil {
			ring = append(ring, n.ring...)
		}
		r.mu.Unlock()
		first := now
		for _, p := range ring {
			if p.ts >= from {
				first = p.ts
				break
			}
		}
		// 面板重启后内存点不足，用分钟点补前面一段
		if err := r.queryRows("metrics_m", sid, from, first, base, push); err != nil {
			return nil, err
		}
		for _, p := range ring {
			if p.ts < from {
				continue
			}
			pp := p
			push(p.ts, func(f string) any {
				v := pp.v[fieldIdx[f]]
				return round(nullable(v))
			})
		}
	case dur <= 24*time.Hour:
		if err := r.queryRows("metrics_m", sid, from, now, base, push); err != nil {
			return nil, err
		}
	default:
		if err := r.queryRows("metrics_h", sid, from, now, append(append([]string{}, base...), wantMax...), push); err != nil {
			return nil, err
		}
	}
	out["timestamps"] = ts
	for f, c := range cols {
		out[f] = c
	}
	return out, nil
}

func round(v any) any {
	if f, ok := v.(float64); ok {
		return math.Round(f*1000) / 1000
	}
	return v
}

func (r *Recorder) queryRows(table, sid string, from, to int64, fields []string, push func(int64, func(string) any)) error {
	if len(fields) == 0 {
		fields = []string{"cpu"}
	}
	rows, err := r.db.Query(`SELECT ts,`+strings.Join(fields, ",")+` FROM `+table+` WHERE sid=? AND ts>=? AND ts<? ORDER BY ts`, sid, from, to)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		vals := make([]sql.NullFloat64, len(fields))
		dst := []any{new(int64)}
		for i := range vals {
			dst = append(dst, &vals[i])
		}
		if err := rows.Scan(dst...); err != nil {
			return err
		}
		m := map[string]any{}
		for i, f := range fields {
			if vals[i].Valid {
				m[f] = math.Round(vals[i].Float64*1000) / 1000
			} else {
				m[f] = nil
			}
		}
		push(*dst[0].(*int64), func(f string) any { return m[f] })
	}
	return rows.Err()
}

// Offline 离线区间：由历史点之间的空档推出（空档超过 3 分钟算一次离线）。
type Offline struct {
	From    int64 `json:"from"`
	To      int64 `json:"to"`
	Ongoing bool  `json:"ongoing"`
	Brief   bool  `json:"brief"`
}

func (r *Recorder) Events(sid, rng string, online bool) (offline []Offline, reboots []int64, err error) {
	dur, ok := Ranges[rng]
	if !ok {
		return nil, nil, fmt.Errorf("bad range")
	}
	now := time.Now().UnixMilli()
	from := now - dur.Milliseconds()
	table, step := "metrics_m", int64(60000)
	if dur > 72*time.Hour {
		table, step = "metrics_h", 3600000
	}
	rows, err := r.db.Query(`SELECT ts FROM `+table+` WHERE sid=? AND ts>=? ORDER BY ts`, sid, from)
	if err != nil {
		return nil, nil, err
	}
	var prev int64
	for rows.Next() {
		var t int64
		_ = rows.Scan(&t)
		if prev > 0 && t-prev > 3*step {
			offline = append(offline, Offline{From: prev + step, To: t, Brief: t-prev < 10*60000})
		}
		prev = t
	}
	rows.Close()
	if prev > 0 && !online && now-prev > 2*step {
		offline = append(offline, Offline{From: prev + step, To: now, Ongoing: true})
	}
	rs, err := r.db.Query(`SELECT at FROM node_events WHERE sid=? AND kind='reboot' AND at>=? ORDER BY at`, sid, from)
	if err == nil {
		for rs.Next() {
			var t int64
			_ = rs.Scan(&t)
			reboots = append(reboots, t)
		}
		rs.Close()
	}
	if offline == nil {
		offline = []Offline{}
	}
	if reboots == nil {
		reboots = []int64{}
	}
	return offline, reboots, nil
}

// Traffic 周期内流量（含尚未写库的增量）。
type Traffic struct {
	In, Out           uint64
	TodayIn, TodayOut uint64
}

func (r *Recorder) todayStart(now time.Time) int64 {
	t := now.In(r.loc)
	return time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, r.loc).UnixMilli()
}

// Usage 统计 [start, now) 的流量。
func (r *Recorder) Usage(sid string, start time.Time) Traffic {
	return r.UsageAll(map[string]time.Time{sid: start})[sid]
}

// UsageAll 一次查出全部节点的周期流量，避免首页每个节点查一次库。
func (r *Recorder) UsageAll(starts map[string]time.Time) map[string]Traffic {
	out := map[string]Traffic{}
	if len(starts) == 0 {
		return out
	}
	now := time.Now()
	earliest := now
	for _, s := range starts {
		if s.Before(earliest) {
			earliest = s
		}
	}
	today := r.todayStart(now)
	rows, err := r.db.Query(`SELECT sid, ts, rx, tx FROM traffic_hourly WHERE ts>=?`, earliest.UnixMilli())
	if err == nil {
		for rows.Next() {
			var sid string
			var ts, rx, tx int64
			_ = rows.Scan(&sid, &ts, &rx, &tx)
			st, ok := starts[sid]
			if !ok {
				continue
			}
			t := out[sid]
			if ts >= st.UnixMilli() {
				t.In += uint64(rx)
				t.Out += uint64(tx)
			}
			if ts >= today {
				t.TodayIn += uint64(rx)
				t.TodayOut += uint64(tx)
			}
			out[sid] = t
		}
		rows.Close()
	}
	r.mu.Lock()
	for sid, n := range r.nodes {
		if _, ok := starts[sid]; !ok {
			continue
		}
		t := out[sid]
		t.In += n.pendIn
		t.Out += n.pendOut
		t.TodayIn += n.pendIn
		t.TodayOut += n.pendOut
		out[sid] = t
	}
	r.mu.Unlock()
	return out
}

// Bucket 一段时间的流量。
type Bucket struct {
	Start, End int64 // 毫秒
	In, Out    uint64
}

// TrafficBuckets 按给定边界（毫秒，升序，len = 桶数+1）汇总流量；未写库的增量算进当前小时。
func (r *Recorder) TrafficBuckets(sid string, bounds []int64) []Bucket {
	out := make([]Bucket, len(bounds)-1)
	for i := range out {
		out[i] = Bucket{Start: bounds[i], End: bounds[i+1]}
	}
	if len(out) == 0 {
		return out
	}
	find := func(ts int64) int {
		for i := len(out) - 1; i >= 0; i-- {
			if ts >= out[i].Start && ts < out[i].End {
				return i
			}
		}
		return -1
	}
	rows, err := r.db.Query(`SELECT ts, rx, tx FROM traffic_hourly WHERE sid=? AND ts>=? AND ts<?`, sid, bounds[0], bounds[len(bounds)-1])
	if err == nil {
		for rows.Next() {
			var ts, rx, tx int64
			_ = rows.Scan(&ts, &rx, &tx)
			if i := find(ts); i >= 0 {
				out[i].In += uint64(rx)
				out[i].Out += uint64(tx)
			}
		}
		rows.Close()
	}
	r.mu.Lock()
	if n := r.nodes[sid]; n != nil {
		if i := find(time.Now().UnixMilli()); i >= 0 {
			out[i].In += n.pendIn
			out[i].Out += n.pendOut
		}
	}
	r.mu.Unlock()
	return out
}

// DiskPoint 某分区某整点的用量。
type DiskPoint struct {
	T                  int64 `json:"t"`
	Used, Total, Avail int64
}

// DiskHistory 各分区每小时用量，since 为毫秒（0 表示全部）。
func (r *Recorder) DiskHistory(sid string, since int64) (map[string][]DiskPoint, []string) {
	rows, err := r.db.Query(`SELECT mount, ts, used, total, avail FROM disk_h WHERE sid=? AND ts>=? ORDER BY mount, ts`, sid, since)
	out := map[string][]DiskPoint{}
	var order []string
	if err != nil {
		return out, order
	}
	defer rows.Close()
	for rows.Next() {
		var m string
		var p DiskPoint
		_ = rows.Scan(&m, &p.T, &p.Used, &p.Total, &p.Avail)
		if _, ok := out[m]; !ok {
			order = append(order, m)
		}
		out[m] = append(out[m], p)
	}
	return out, order
}

// Loc 记账时区。
func (r *Recorder) Loc() *time.Location { return r.loc }

// LoadSummary 闲置判定用：since（毫秒）以来有小时数据的天数、小时数、平均 CPU / 内存，以及这段时间的总流量（字节）。
func (r *Recorder) LoadSummary(sid string, since int64) (days, hours int, cpu, mem float64, traffic int64) {
	rows, err := r.db.Query(`SELECT ts, cpu, mem FROM metrics_h WHERE sid=? AND ts>=?`, sid, since)
	if err != nil {
		return
	}
	seen := map[string]bool{}
	n := 0
	for rows.Next() {
		var ts int64
		var c, m sql.NullFloat64
		if rows.Scan(&ts, &c, &m) != nil || !c.Valid {
			continue
		}
		seen[time.UnixMilli(ts).In(r.loc).Format("2006-01-02")] = true
		cpu += c.Float64
		mem += m.Float64
		n++
	}
	rows.Close()
	if n > 0 {
		cpu, mem = cpu/float64(n), mem/float64(n)
	}
	_ = r.db.QueryRow(`SELECT COALESCE(SUM(rx+tx),0) FROM traffic_hourly WHERE sid=? AND ts>=?`, sid, since).Scan(&traffic)
	return len(seen), n, cpu, mem, traffic
}

// DayAgg 一天（记账时区）里所有指定节点的汇总。
type DayAgg struct {
	Rx, Tx       int64   // 流量字节
	HasTraffic   bool
	CPU, Mem     float64 // 小时平均值之和
	LoadN        int     // 有负载数据的小时数（所有节点合计）
}

// DailyAgg 从 since（毫秒）起按天汇总负载和流量。
func (r *Recorder) DailyAgg(sids []string, since int64) map[string]*DayAgg {
	out := map[string]*DayAgg{}
	if len(sids) == 0 {
		return out
	}
	want := map[string]bool{}
	for _, s := range sids {
		want[s] = true
	}
	day := func(ts int64) *DayAgg {
		k := time.UnixMilli(ts).In(r.loc).Format("2006-01-02")
		d := out[k]
		if d == nil {
			d = &DayAgg{}
			out[k] = d
		}
		return d
	}
	if rows, err := r.db.Query(`SELECT sid, ts, cpu, mem FROM metrics_h WHERE ts>=?`, since); err == nil {
		for rows.Next() {
			var sid string
			var ts int64
			var c, m sql.NullFloat64
			if rows.Scan(&sid, &ts, &c, &m) != nil || !want[sid] || !c.Valid {
				continue
			}
			d := day(ts)
			d.CPU += c.Float64
			d.Mem += m.Float64
			d.LoadN++
		}
		rows.Close()
	}
	if rows, err := r.db.Query(`SELECT sid, ts, rx, tx FROM traffic_hourly WHERE ts>=?`, since); err == nil {
		for rows.Next() {
			var sid string
			var ts, rx, tx int64
			if rows.Scan(&sid, &ts, &rx, &tx) != nil || !want[sid] {
				continue
			}
			d := day(ts)
			d.Rx += rx
			d.Tx += tx
			d.HasTraffic = true
		}
		rows.Close()
	}
	return out
}

// Uptime 估算 [from, to)（毫秒）内的在线 / 掉线 / 未知秒数：有数据点的分钟（或小时）算在线，
// 空档超过 3 个步长算一次掉线；节点接入前算未知。分钟数据覆盖不到 from 时改用小时数据。
func (r *Recorder) Uptime(sid string, from, to, createdAt int64, online bool) (on, off, unk int64, outages int, ongoing bool) {
	table, step := "metrics_m", int64(60000)
	var minTs int64
	_ = r.db.QueryRow(`SELECT COALESCE(MIN(ts),0) FROM metrics_m WHERE sid=?`, sid).Scan(&minTs)
	if minTs == 0 || minTs > from+3*step {
		table, step = "metrics_h", 3600000
	}
	start := from
	if createdAt > start {
		unk += (min(createdAt, to) - start) / 1000
		start = createdAt
	}
	if start >= to {
		return
	}
	rows, err := r.db.Query(`SELECT ts FROM `+table+` WHERE sid=? AND ts>=? AND ts<? ORDER BY ts`, sid, start-step, to)
	if err != nil {
		unk += (to - start) / 1000
		return
	}
	defer rows.Close()
	prev := start - step
	for rows.Next() {
		var t int64
		if rows.Scan(&t) != nil {
			continue
		}
		if t < start-step {
			continue
		}
		gap := t - prev
		if gap > 3*step {
			off += (gap - step) / 1000
			outages++
		} else if gap > step {
			on += (gap - step) / 1000
		}
		seg := step
		if t+seg > to {
			seg = to - t
		}
		if t < start {
			seg -= start - t
		}
		if seg > 0 {
			on += seg / 1000
		}
		prev = t
	}
	tail := to - (prev + step)
	if tail > 0 {
		if !online && tail > 2*step {
			off += tail / 1000
			outages++
			ongoing = true
		} else {
			on += tail / 1000
		}
	}
	return
}
