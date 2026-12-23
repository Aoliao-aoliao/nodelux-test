package nq

import (
	"database/sql"
	"sync"
	"time"
)

// HourSum 一个目标在某小时内各 5 分钟点的合计，用来算平均延迟和平均丢包。
type HourSum struct {
	LatSum, LossSum float64
	LatN, LossN     int64
}

func (h *HourSum) Add(o *HourSum) {
	h.LatSum += o.LatSum
	h.LatN += o.LatN
	h.LossSum += o.LossSum
	h.LossN += o.LossN
}

func mean(sum float64, n int64) *float64 {
	if n == 0 {
		return nil
	}
	v := sum / float64(n)
	return &v
}

func (h *HourSum) Lat() *float64  { return mean(h.LatSum, h.LatN) }
func (h *HourSum) Loss() *float64 { return mean(h.LossSum, h.LossN) }

// Hourly 目标 ID → 小时起点 → 合计。返回的内容是共用的，只能读。
type Hourly map[string]map[int64]*HourSum

const hourlyTTL = 30 * time.Second

type hourlyEntry struct {
	mu   sync.Mutex
	from int64
	done int64 // 早于这一刻的整点都已经汇总完，不会再变
	at   time.Time
	val  Hourly
}

type hourlyCache struct {
	mu   sync.Mutex
	gen  int64
	m    map[string]*hourlyEntry
	stat map[string]*hourStatEntry
}

// HourlySums 某节点从 from（整点）到 to 的合计，口径和 Fetch(Gran5m) 一样。
// 首页每次刷新都要全部节点的 24 小时数据，所以由数据库直接合计，并缓存半分钟；同一节点同时只查一次。
// 已经过完的小时不会再变，沿用上次算好的，每次只查最近这一小时。
func (e *Engine) HourlySums(sid string, from, to int64) (Hourly, error) {
	e.hourly.mu.Lock()
	if e.hourly.m == nil {
		e.hourly.m = map[string]*hourlyEntry{}
	}
	c := e.hourly.m[sid]
	if c == nil {
		c = &hourlyEntry{}
		e.hourly.m[sid] = c
	}
	e.hourly.mu.Unlock()
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.val != nil && c.from == from && time.Since(c.at) < hourlyTTL {
		return c.val, nil
	}
	start := from
	if c.val != nil && c.from <= from {
		start = max(from, c.done)
	}
	v, done, err := e.hourlySums(sid, start, to)
	if err != nil {
		return nil, err
	}
	if start > from {
		for tid, m := range c.val {
			for h, x := range m {
				if h < from || h >= start {
					continue
				}
				if v[tid] == nil {
					v[tid] = map[int64]*HourSum{}
				}
				v[tid][h] = x
			}
		}
	}
	c.from, c.done, c.at, c.val = from, done, time.Now(), v
	return v, nil
}

// forgetHourly 节点或目标的数据被删除后不再用旧的合计。
func (e *Engine) forgetHourly() {
	e.hourly.mu.Lock()
	e.hourly.m, e.hourly.stat = nil, nil
	e.hourly.gen++
	e.hourly.mu.Unlock()
}

// DataGen 每删一次历史数据加一：缓存了历史数据的地方看它变没变。
func (e *Engine) DataGen() int64 {
	e.hourly.mu.Lock()
	defer e.hourly.mu.Unlock()
	return e.hourly.gen
}

// HourStat 首页上的数字：延迟是近 1 小时的平均，丢包取上一个完整小时（刚接入、还没有完整小时的，用这一小时到现在的）。
type HourStat struct{ Lat, Loss HourSum }

type hourStatEntry struct {
	mu  sync.Mutex
	at  time.Time
	val map[string]*HourStat
}

// HourStats 一台节点各目标的 HourStat，缓存 30 秒。返回的内容是共用的，只能读。
func (e *Engine) HourStats(sid string, now int64) map[string]*HourStat {
	e.hourly.mu.Lock()
	if e.hourly.stat == nil {
		e.hourly.stat = map[string]*hourStatEntry{}
	}
	c := e.hourly.stat[sid]
	if c == nil {
		c = &hourStatEntry{}
		e.hourly.stat[sid] = c
	}
	e.hourly.mu.Unlock()
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.val != nil && time.Since(c.at) < hourlyTTL {
		return c.val
	}
	hour := now / 3600 * 3600
	rows, err := e.Fetch(Gran5m, sid, "", hour-3600, now+1)
	if err != nil {
		return c.val
	}
	out, partial := map[string]*HourStat{}, map[string]*HourSum{}
	for _, r := range rows {
		h := out[r.TID]
		if h == nil {
			h = &HourStat{}
			out[r.TID], partial[r.TID] = h, &HourSum{}
		}
		if r.Avg != nil && r.TS >= (now-3600)/300*300 {
			h.Lat.LatSum += *r.Avg
			h.Lat.LatN++
		}
		if r.Loss != nil {
			to := &h.Loss
			if r.TS >= hour {
				to = partial[r.TID]
			}
			to.LossSum += *r.Loss
			to.LossN++
		}
	}
	for tid, h := range out {
		if h.Loss.LossN == 0 {
			h.Loss = *partial[tid]
		}
	}
	c.at, c.val = time.Now(), out
	return out
}

// hourlySums 查库合计；done 是早于哪个整点的数据都已经汇总完。
func (e *Engine) hourlySums(sid string, from, to int64) (out Hourly, done int64, err error) {
	out = Hourly{}
	add := func(tid string, hour int64, h *HourSum) {
		m := out[tid]
		if m == nil {
			m = map[int64]*HourSum{}
			out[tid] = m
		}
		if m[hour] == nil {
			m[hour] = &HourSum{}
		}
		m[hour].Add(h)
	}
	wm := e.watermark(Gran5m)
	if wm > from {
		rows, err := e.db.Query(`SELECT tid, ts/3600*3600, SUM(avg), COUNT(avg), SUM(loss), COUNT(loss) FROM nq_5m WHERE sid=? AND ts>=? AND ts<?`+bySidTids+` GROUP BY 1, 2`, sid, from, min(wm, to))
		if err != nil {
			return nil, 0, err
		}
		defer rows.Close()
		for rows.Next() {
			var tid string
			var hour int64
			var lat, loss sql.NullFloat64
			var h HourSum
			if err := rows.Scan(&tid, &hour, &lat, &h.LatN, &loss, &h.LossN); err != nil {
				return nil, 0, err
			}
			h.LatSum, h.LossSum = lat.Float64, loss.Float64
			add(tid, hour, &h)
		}
		if err := rows.Err(); err != nil {
			return nil, 0, err
		}
		rows.Close()
	}
	if wm < to {
		tail, err := e.Fetch(Gran5m, sid, "", max(wm, from), to)
		if err != nil {
			return nil, 0, err
		}
		for _, r := range tail {
			var h HourSum
			if r.Avg != nil {
				h.LatSum, h.LatN = *r.Avg, 1
			}
			if r.Loss != nil {
				h.LossSum, h.LossN = *r.Loss, 1
			}
			add(r.TID, r.TS/3600*3600, &h)
		}
	}
	return out, min(wm, to) / 3600 * 3600, nil
}
