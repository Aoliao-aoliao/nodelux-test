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
	at   time.Time
	val  Hourly
}

type hourlyCache struct {
	mu sync.Mutex
	m  map[string]*hourlyEntry
}

// HourlySums 某节点从 from（整点）到 to 的合计，口径和 Fetch(Gran5m) 一样。
// 首页每次刷新都要全部节点的 24 小时数据，所以由数据库直接合计，并缓存半分钟；同一节点同时只查一次。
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
	v, err := e.hourlySums(sid, from, to)
	if err != nil {
		return nil, err
	}
	c.from, c.at, c.val = from, time.Now(), v
	return v, nil
}

// forgetHourly 节点或目标的数据被删除后不再用旧的合计。
func (e *Engine) forgetHourly() {
	e.hourly.mu.Lock()
	e.hourly.m = nil
	e.hourly.mu.Unlock()
}

func (e *Engine) hourlySums(sid string, from, to int64) (Hourly, error) {
	out := Hourly{}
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
			return nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var tid string
			var hour int64
			var lat, loss sql.NullFloat64
			var h HourSum
			if err := rows.Scan(&tid, &hour, &lat, &h.LatN, &loss, &h.LossN); err != nil {
				return nil, err
			}
			h.LatSum, h.LossSum = lat.Float64, loss.Float64
			add(tid, hour, &h)
		}
		if err := rows.Err(); err != nil {
			return nil, err
		}
		rows.Close()
	}
	if wm < to {
		tail, err := e.Fetch(Gran5m, sid, "", max(wm, from), to)
		if err != nil {
			return nil, err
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
	return out, nil
}
