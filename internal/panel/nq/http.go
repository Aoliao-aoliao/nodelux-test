package nq

import (
	"fmt"
	"sync"
	"time"
)

// HTTPRound 一分钟内所有节点对一个 HTTP 目标的投票。
type HTTPRound struct {
	TS       int64
	OK, Fail int
	LatSum   float64
	LatN     int
}

// HTTPRecent 最近的若干轮，新的在前。
func (e *Engine) HTTPRecent(tid string, from int64, limit int) []HTTPRound {
	rows, err := e.db.Query(`SELECT ts,ok,fail,lat_sum,lat_n FROM nq_http WHERE tid=? AND ts>=? ORDER BY ts DESC LIMIT ?`, tid, from, limit)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []HTTPRound
	for rows.Next() {
		var r HTTPRound
		if rows.Scan(&r.TS, &r.OK, &r.Fail, &r.LatSum, &r.LatN) == nil {
			out = append(out, r)
		}
	}
	return out
}

// HTTPSum 一段时间内一个 HTTP 目标的合计。一轮里多数节点正常就算这一轮正常。
type HTTPSum struct {
	Obs, OK, Fail int // 轮数、正常、失败
	Partial, Down int // 只有部分节点失败、所有节点都失败
	LatSum        float64
	LatN          int
}

// Add 合并另一段。
func (a *HTTPSum) Add(b HTTPSum) {
	a.Obs, a.OK, a.Fail = a.Obs+b.Obs, a.OK+b.OK, a.Fail+b.Fail
	a.Partial, a.Down = a.Partial+b.Partial, a.Down+b.Down
	a.LatSum, a.LatN = a.LatSum+b.LatSum, a.LatN+b.LatN
}

type httpDays struct {
	mu sync.Mutex
	m  map[string]map[int64]HTTPSum
}

func (e *Engine) forgetHTTPDays() {
	e.days.mu.Lock()
	e.days.m = nil
	e.days.mu.Unlock()
}

// HTTPSums 按 step 秒一段汇总 [from, to)，键是每段的起点（按天的以北京时间零点为界）。
// 服务状态页一次要 90 天、每个服务十几万行，所以已经过完的日子只算一次。
func (e *Engine) HTTPSums(tid string, from, to, step int64) map[int64]HTTPSum {
	if step != 86400 {
		out, _ := e.httpSums(tid, from, to, step)
		return out
	}
	done := min(bucketStart(time.Now().Unix()-600, step), to) // 刚过零点时可能还有晚到的结果
	out := map[int64]HTTPSum{}
	e.days.mu.Lock()
	defer e.days.mu.Unlock()
	if e.days.m == nil {
		e.days.m = map[string]map[int64]HTTPSum{}
	}
	days := e.days.m[tid]
	if days == nil || len(days) > 400 {
		days = map[int64]HTTPSum{}
		e.days.m[tid] = days
	}
	first := bucketStart(from, step)
	for d := first; d < done; d += step {
		if _, ok := days[d]; ok {
			continue
		}
		got, err := e.httpSums(tid, d, done, step)
		if err != nil {
			return out
		}
		for x := d; x < done; x += step {
			days[x] = got[x]
		}
		break
	}
	for d := first; d < done; d += step {
		if days[d].Obs > 0 {
			out[d] = days[d]
		}
	}
	if rest := max(first, done); rest < to {
		got, _ := e.httpSums(tid, rest, to, step)
		for k, v := range got {
			out[k] = v
		}
	}
	return out
}

func (e *Engine) httpSums(tid string, from, to, step int64) (map[int64]HTTPSum, error) {
	rows, err := e.db.Query(fmt.Sprintf(`SELECT (ts+28800)/%d*%d-28800, COUNT(*),
		SUM(CASE WHEN ok>0 AND ok>=fail THEN 1 ELSE 0 END), SUM(CASE WHEN ok>0 AND fail>0 THEN 1 ELSE 0 END),
		SUM(CASE WHEN ok=0 THEN 1 ELSE 0 END), SUM(lat_sum), SUM(lat_n)
		FROM nq_http WHERE tid=? AND ts>=? AND ts<? GROUP BY 1`, step, step), tid, from, to)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]HTTPSum{}
	for rows.Next() {
		var b int64
		var s HTTPSum
		if err := rows.Scan(&b, &s.Obs, &s.OK, &s.Partial, &s.Down, &s.LatSum, &s.LatN); err != nil {
			return nil, err
		}
		s.Fail = s.Obs - s.OK
		out[b] = s
	}
	return out, rows.Err()
}
