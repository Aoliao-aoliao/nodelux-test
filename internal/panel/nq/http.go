package nq

import (
	"fmt"
	"slices"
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
	mu   sync.Mutex
	m    map[string]map[int64]HTTPSum
	down map[string]*httpDown
}

func (e *Engine) forgetHTTPDays() {
	e.days.mu.Lock()
	e.days.m, e.days.down = nil, nil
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

// HTTPDown 一次故障：连续几轮都没有多数节点访问成功（和可用率的算法一样）。
type HTTPDown struct {
	Start int64
	End   int64 // 恢复的时间；0 = 还没恢复
	Last  int64 // 最后一轮失败的时间
	Lost  bool  // 故障期间断了检测数据，End 只算到最后一轮失败，之后怎样不知道
}

// httpDown 一个目标的故障记录；upto 之前的已经算过，不用每次从 90 天前读起。
type httpDown struct {
	upto int64
	list []HTTPDown
}

// add 按时间顺序加一轮；两轮隔得超过 gap 秒，就当中间没有数据，不能算一直在故障。
func (d *httpDown) add(ts int64, bad bool, every, gap int64) {
	d.lose(ts, every, gap)
	n := len(d.list) - 1
	open := n >= 0 && d.list[n].End == 0
	switch {
	case bad && open:
		d.list[n].Last = ts
	case bad:
		d.list = append(d.list, HTTPDown{Start: ts, Last: ts})
	case open:
		d.list[n].End = ts
	}
}

func (d *httpDown) lose(now, every, gap int64) {
	if n := len(d.list) - 1; n >= 0 && d.list[n].End == 0 && now-d.list[n].Last > gap {
		d.list[n].End, d.list[n].Lost = d.list[n].Last+every, true
	}
}

// HTTPDowns 最近 90 天的故障，旧的在前。
func (e *Engine) HTTPDowns(tid string, now int64) []HTTPDown {
	every := max(60, e.Interval())
	gap := max(600, 3*every)
	from := bucketStart(now, 86400) - 89*86400
	done := (now - 600) / 60 * 60 // 这之前的不会再变
	e.days.mu.Lock()
	defer e.days.mu.Unlock()
	d := e.days.down[tid]
	if d == nil {
		d = &httpDown{upto: from}
	}
	if d.upto < done {
		next := &httpDown{upto: done, list: slices.Clone(d.list)}
		if e.readDown(next, tid, d.upto, done, every, gap) != nil {
			return slices.Clone(d.list)
		}
		for len(next.list) > 0 && next.list[0].End > 0 && next.list[0].End < from {
			next.list = next.list[1:]
		}
		if e.days.down == nil {
			e.days.down = map[string]*httpDown{}
		}
		d = next
		e.days.down[tid] = d
	}
	cur := &httpDown{list: slices.Clone(d.list)}
	_ = e.readDown(cur, tid, d.upto, now-90, every, gap) // 留 90 秒给晚到的上报：一轮里有的节点先报、有的后报
	cur.lose(now, every, gap)
	return cur.list
}

// readDown 只取失败的轮次和每次故障后的第一轮；这一段的第一轮也要，上一段末尾可能还在故障。
func (e *Engine) readDown(d *httpDown, tid string, from, to, every, gap int64) error {
	const bad = `CASE WHEN ok<fail THEN 1 ELSE 0 END`
	rows, err := e.db.Query(`SELECT ts, bad FROM (SELECT ts, `+bad+` AS bad, LAG(`+bad+`) OVER (ORDER BY ts) AS prev
		FROM nq_http WHERE tid=? AND ts>=? AND ts<?) AS r WHERE bad=1 OR prev=1 OR prev IS NULL ORDER BY ts`, tid, from, to)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var ts, b int64
		if err := rows.Scan(&ts, &b); err != nil {
			return err
		}
		d.add(ts, b == 1, every, gap)
	}
	return rows.Err()
}
