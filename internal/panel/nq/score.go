package nq

import (
	"math"
	"time"
)

// Scores 各节点最近 days 天的网络质量分（0–100）：先按每个监控目标的平均丢包和延迟打分，再取平均。
func (e *Engine) Scores(days int) map[string]float64 {
	from := time.Now().Unix() - int64(days)*86400
	type key struct{ sid, tid string }
	type avg struct{ loss, lat, n, latN float64 }
	sum := map[key]*avg{}
	read := func(table string, from, to int64) {
		rows, err := e.db.Query(`SELECT sid,tid,SUM(loss),COUNT(loss),SUM(avg),COUNT(avg) FROM `+table+` WHERE ts>=? AND ts<? GROUP BY sid,tid`, from, to)
		if err != nil {
			e.log.Warn("nq scores", "err", err)
			return
		}
		defer rows.Close()
		w := 1.0
		if table == "nq_h" { // 今天还没汇总成一天的部分按小时算，一小时占 1/24
			w = 1.0 / 24
		}
		for rows.Next() {
			var k key
			var ls, lt *float64
			var ln, tn float64
			if rows.Scan(&k.sid, &k.tid, &ls, &ln, &lt, &tn) != nil {
				continue
			}
			a := sum[k]
			if a == nil {
				a = &avg{}
				sum[k] = a
			}
			if ls != nil {
				a.loss, a.n = a.loss+*ls*w, a.n+ln*w
			}
			if lt != nil {
				a.lat, a.latN = a.lat+*lt*w, a.latN+tn*w
			}
		}
	}
	day := e.watermark(GranD) // 这之前的已经按天汇总
	read("nq_d", from, day)
	read("nq_h", max(from, day), math.MaxInt32)
	total, n := map[string]float64{}, map[string]float64{}
	for k, a := range sum {
		if a.n == 0 {
			continue
		}
		lat := 0.0
		if a.latN > 0 {
			lat = a.lat / a.latN
		}
		total[k.sid] += Score(a.loss/a.n, lat)
		n[k.sid]++
	}
	out := map[string]float64{}
	for sid, t := range total {
		out[sid] = math.Round(t/n[sid]*10) / 10
	}
	return out
}

// Score 丢包每 1% 扣 4 分；延迟超过 150ms 后每 20ms 扣 1 分，最多扣 20 分。
func Score(loss, lat float64) float64 {
	return max(0, 100-loss*4-min(20, max(0, lat-150)/20))
}
