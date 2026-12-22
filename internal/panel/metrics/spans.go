package metrics

import (
	"cmp"
	"slices"
)

// Span 一段掉线或没有数据的时间（毫秒）。
type Span struct {
	From, To int64
	Open     bool // 到现在还没恢复
}

// Spans [from, to)（毫秒）内的掉线区间、没有数据的区间和重启时刻。
// 近期按分钟数据算，更早的按小时数据加上当时记下来的掉线算；接入前、或数据已被清理的时段算没有数据。
func (r *Recorder) Spans(sid string, from, to, createdAt int64, online bool) (off, unk []Span, reboots []int64) {
	var minM, minH int64
	_ = r.db.QueryRow(`SELECT COALESCE(MIN(ts),0) FROM metrics_m WHERE sid=?`, sid).Scan(&minM)
	_ = r.db.QueryRow(`SELECT COALESCE(MIN(ts),0) FROM metrics_h WHERE sid=?`, sid).Scan(&minH)
	first := minM
	if minH > 0 && (first == 0 || minH < first) {
		first = minH
	}
	start := max(from, createdAt)
	if first == 0 {
		return nil, []Span{{From: from, To: to}}, nil
	}
	start = min(max(start, first), to)
	if start > from {
		unk = append(unk, Span{From: from, To: start})
	}
	end := start
	scan := func(table string, a, b, step int64) {
		rows, err := r.db.Query(`SELECT ts FROM `+table+` WHERE sid=? AND ts>=? AND ts<? ORDER BY ts`, sid, a, b)
		if err != nil {
			return
		}
		defer rows.Close()
		for rows.Next() {
			var t int64
			if rows.Scan(&t) != nil {
				continue
			}
			if t-end > 2*step {
				off = append(off, Span{From: end, To: t})
			}
			end = max(end, t+step)
		}
	}
	cut := start
	if minM == 0 {
		cut = to
	} else if minM > start {
		cut = min((minM+3599999)/3600000*3600000, to)
	}
	if cut > start {
		scan("metrics_h", start/3600000*3600000, cut, 3600000)
	}
	if cut < to {
		scan("metrics_m", cut/60000*60000, to, 60000)
	}
	if !online && to-end > 120000 {
		off = append(off, Span{From: end, To: to, Open: true})
	}
	if rows, err := r.db.Query(`SELECT e.at, COALESCE((SELECT MAX(o.at) FROM node_events o WHERE o.sid=e.sid AND o.kind='offline' AND o.at<e.at),0)
		FROM node_events e WHERE e.sid=? AND e.kind='online' AND e.at>?`, sid, start); err == nil {
		for rows.Next() {
			var back, lost int64
			if rows.Scan(&back, &lost) == nil && lost > 0 && lost < to {
				off = append(off, Span{From: max(lost, start), To: min(back, to)})
			}
		}
		rows.Close()
	}
	off = mergeSpans(off)
	if rows, err := r.db.Query(`SELECT at FROM node_events WHERE sid=? AND kind='reboot' AND at>=? AND at<? ORDER BY at`, sid, from, to); err == nil {
		defer rows.Close()
		for rows.Next() {
			var t int64
			if rows.Scan(&t) == nil {
				reboots = append(reboots, t)
			}
		}
	}
	if len(off) > 0 {
		off, unk = skipPanelDown(off, unk, r.panelDown(from, to))
	}
	return
}

// mergeSpans 按时间排好，重叠的并成一段。
func mergeSpans(list []Span) []Span {
	slices.SortFunc(list, func(a, b Span) int { return cmp.Compare(a.From, b.From) })
	out := list[:0]
	for _, x := range list {
		if n := len(out); n > 0 && x.From <= out[n-1].To {
			out[n-1].To, out[n-1].Open = max(out[n-1].To, x.To), out[n-1].Open || x.Open
			continue
		}
		out = append(out, x)
	}
	return out
}
