package nq

import "database/sql"

// SlotSum 网络质量总览里一格（或一段时间）内各条记录的合计。
type SlotSum struct {
	HourSum
	JitSum float64
	JitN   int64
	Max    *float64
}

func (a *SlotSum) Add(o *SlotSum) {
	a.HourSum.Add(&o.HourSum)
	a.JitSum += o.JitSum
	a.JitN += o.JitN
	if o.Max != nil && (a.Max == nil || *o.Max > *a.Max) {
		a.Max = o.Max
	}
}

func (a *SlotSum) Jit() *float64 { return mean(a.JitSum, a.JitN) }

// Empty 这段时间没有数据。
func (a *SlotSum) Empty() bool { return a.LatN == 0 && a.LossN == 0 }

// Slots 一个目标从起点开始每一格的合计；Peak 只算晚高峰（北京时间 20–24 点）。
type Slots struct {
	Slot []SlotSum
	Peak SlotSum
}

// Slots 一台节点各目标在 [start, end) 里每 step 秒一格的合计，共 n 格，口径和 Fetch 一样。
// 由数据库直接合计：30 天的总览每条线路有 720 行，全部节点的行一起读进内存，小机器会内存不够。
func (e *Engine) Slots(g Gran, sid string, start, end, step int64, n int) (map[string]*Slots, error) {
	out := map[string]*Slots{}
	add := func(tid string, i int64, peak bool, x *SlotSum) {
		if i < 0 || i >= int64(n) {
			return
		}
		s := out[tid]
		if s == nil {
			s = &Slots{Slot: make([]SlotSum, n)}
			out[tid] = s
		}
		s.Slot[i].Add(x)
		if peak {
			s.Peak.Add(x)
		}
	}
	wm := end // 分钟数据不用汇总，全在一张表里
	if g.Name != GranM.Name {
		wm = min(e.watermark(g), end)
	}
	if wm > start {
		rows, err := e.db.Query(`SELECT tid, (ts-?)/?, CASE WHEN (ts+28800)%86400>=72000 THEN 1 ELSE 0 END, SUM(avg), COUNT(avg), SUM(loss), COUNT(loss), SUM(jit), COUNT(jit), MAX(max)
			FROM `+g.Table+` WHERE sid=? AND ts>=? AND ts<?`+bySidTids+` GROUP BY 1, 2, 3`, start, step, sid, start, wm)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var tid string
			var i, peak int64
			var lat, loss, jit, mx sql.NullFloat64
			var x SlotSum
			if err := rows.Scan(&tid, &i, &peak, &lat, &x.LatN, &loss, &x.LossN, &jit, &x.JitN, &mx); err != nil {
				return nil, err
			}
			x.LatSum, x.LossSum, x.JitSum, x.Max = lat.Float64, loss.Float64, jit.Float64, fp(mx)
			add(tid, i, peak == 1, &x)
		}
		if err := rows.Err(); err != nil {
			return nil, err
		}
		rows.Close()
	}
	if wm < end { // 还没汇总的最近一段
		tail, err := e.Fetch(g, sid, "", max(wm, start), end)
		if err != nil {
			return nil, err
		}
		for _, r := range tail {
			if r.TS < start || r.TS >= end {
				continue
			}
			var x SlotSum
			if r.Avg != nil {
				x.LatSum, x.LatN = *r.Avg, 1
			}
			if r.Loss != nil {
				x.LossSum, x.LossN = *r.Loss, 1
			}
			if r.Jit != nil {
				x.JitSum, x.JitN = *r.Jit, 1
			}
			x.Max = r.Max
			add(r.TID, (r.TS-start)/step, (r.TS+8*3600)%86400 >= 20*3600, &x)
		}
	}
	return out, nil
}
