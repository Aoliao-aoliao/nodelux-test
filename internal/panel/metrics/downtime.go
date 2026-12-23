package metrics

// 面板停着（重启、升级、整台机器休眠）的时段：这时节点在不在线没人知道，算没有数据，不算每台都掉线。
// 记在 node_events 里，节点编号留空：alive 是面板最近一次打卡的时间，down、up 是一次停机的开始和结束。
const (
	beatGap = 2 * 60000 // 离上次打卡超过这么久，算停过
	backIn  = 3 * 60000 // 面板恢复后，这么久之内连回来的节点算正常
)

// beat 每分钟打一次卡；中间断过就记一次停机。
func (r *Recorder) beat(now int64) {
	var last int64
	if r.db.QueryRow(`SELECT COALESCE(MAX(at),0) FROM node_events WHERE sid='' AND kind='alive'`).Scan(&last) != nil {
		return
	}
	if last > now+beatGap { // 系统时间跳到过将来、又改回来了：记到将来去的停机、掉线都不是真的，留着的话到那一天之前都算没有数据
		_, _ = r.db.Exec(`DELETE FROM node_events WHERE kind<>'alive' AND at>?`, now+beatGap)
	}
	if last > 0 && now-last > beatGap {
		_, _ = r.db.Exec(`INSERT OR IGNORE INTO node_events(sid,kind,at) VALUES('','down',?),('','up',?)`, last, now)
	}
	if last == 0 {
		_, _ = r.db.Exec(`INSERT OR IGNORE INTO node_events(sid,kind,at) VALUES('','alive',?)`, now)
		return
	}
	_, _ = r.db.Exec(`UPDATE node_events SET at=? WHERE sid='' AND kind='alive'`, now)
}

// panelDown [from, to) 里面板停着的时段，按时间排好。
func (r *Recorder) panelDown(from, to int64) (list []Span) {
	rows, err := r.db.Query(`SELECT u.at, COALESCE((SELECT MAX(d.at) FROM node_events d WHERE d.sid='' AND d.kind='down' AND d.at<u.at),0)
		FROM node_events u WHERE u.sid='' AND u.kind='up' AND u.at>? ORDER BY u.at`, from)
	if err != nil {
		return nil
	}
	defer rows.Close()
	for rows.Next() {
		var x Span
		if rows.Scan(&x.To, &x.From) == nil && x.From > 0 && x.From < to {
			list = append(list, x)
		}
	}
	return list
}

// skipPanelDown 把面板停着的部分从掉线里拿出来，改算没有数据。停机前后都不在线的节点，仍算一直掉线。
func skipPanelDown(off, unk, down []Span) ([]Span, []Span) {
	for _, d := range down {
		var keep []Span
		for _, x := range off {
			before, after := x.From < d.From-backIn, x.To > d.To+backIn
			if x.To <= d.From || x.From >= d.To || before && after {
				keep = append(keep, x)
				continue
			}
			a, b := x.From, x.To // 没有数据的部分
			if before {
				a = d.From
				keep = append(keep, Span{From: x.From, To: a})
			}
			if after {
				b = d.To
				keep = append(keep, Span{From: b, To: x.To, Open: x.Open})
			}
			unk = append(unk, Span{From: a, To: b})
		}
		off = keep
	}
	return off, unk
}
