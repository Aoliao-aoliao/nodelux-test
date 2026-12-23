package server

import (
	"fmt"
	"time"

	"nodelux/internal/panel/store"
)

// 流量周期：每月清零（重置日 + 时刻）、跟随账单（以到期日为边界）、其他周期（起始日 + 季 / 年 / 自定义天数）、累计不清零。

// addMonths 加减整月；目标月没有这一天时取当月最后一天（1 月 31 日 + 1 月 = 2 月 28 日）。
func addMonths(t time.Time, n int) time.Time {
	t = t.In(tzCN)
	y, m, d := t.Date()
	last := time.Date(y, m+time.Month(n)+1, 0, 0, 0, 0, 0, tzCN).Day()
	return time.Date(y, m+time.Month(n), min(d, last), t.Hour(), t.Minute(), t.Second(), 0, tzCN)
}

// expireSec 到期时间（秒）；早期数据可能是毫秒。
func expireSec(v *store.Server) int64 {
	if v.ExpireTime > 1e12 {
		return v.ExpireTime / 1000
	}
	return v.ExpireTime
}

// daysLeft 离到期还有几天，按北京时间的日历日算：今天到期是 0，过期是负数。
func daysLeft(exp, now int64) int {
	const day, cn = 86400, 8 * 3600
	return int((exp+cn)/day - (now+cn)/day)
}

// trafficPeriod 每月 resetDay 日的第 minute 分钟（UTC+8）为一个周期。
func trafficPeriod(now time.Time, resetDay, minute int) (start, end time.Time) {
	if resetDay < 1 || resetDay > 31 {
		resetDay = 1
	}
	// 29~31 号在小月按当月最后一天算
	at := func(y int, m time.Month) time.Time {
		last := time.Date(y, m+1, 0, 0, 0, 0, 0, tzCN).Day()
		return time.Date(y, m, min(resetDay, last), 0, minute, 0, 0, tzCN)
	}
	t := now.In(tzCN)
	start = at(t.Year(), t.Month())
	if t.Before(start) {
		start = at(t.Year(), t.Month()-1)
	}
	return start, at(start.Year(), start.Month()+1)
}

// unitBase 节点的流量单位进制：1000（1 TB = 1000 GB）或 1024。
func unitBase(v *store.Server) float64 {
	t, _ := v.Data2("traffic")
	if f, _ := bnum(t, "unitBase"); f == 1000 {
		return 1000
	}
	return 1024
}

type trafficWin struct {
	Start, End time.Time // 累计不清零时 End 为零值
	Kind       string    // monthly / quarterly / … / custom / one_time
	Days       int       // custom 的天数
	Minute     int       // monthly 的重置时刻（当天第几分钟）
}

func (w trafficWin) endUnix() int64 {
	if w.End.IsZero() {
		return 0
	}
	return w.End.Unix()
}

func (w trafficWin) label(resetDay int) string {
	switch w.Kind {
	case "monthly":
		return fmt.Sprintf("每月 %d 日 %02d:%02d · UTC+8", resetDay, w.Minute/60, w.Minute%60)
	case "one_time":
		return "累计统计，不清零"
	}
	return w.Start.In(tzCN).Format("2006-01-02") + " 至 " + w.End.Add(-time.Second).In(tzCN).Format("2006-01-02")
}

// trafficWindow 节点在 now 这一刻所处的流量周期。
func trafficWindow(v *store.Server, now time.Time) trafficWin {
	t, _ := v.Data2("traffic")
	num := func(m map[string]any, k string) int64 { f, _ := bnum(m, k); return int64(f) }
	cycle, _ := t["cycle"].(string)
	days, anchor := num(t, "periodDays"), num(t, "anchorTime")
	if t["cycleSource"] == "billing" {
		b := v.Billing()
		cycle, _ = b["cycle"].(string)
		days, anchor = num(b, "periodDays"), expireSec(v)
		if anchor%60 == 59 { // 到期时间存的是当天 23:59:59，下一秒才是新周期
			anchor++
		}
	}
	if cycle == "one_time" || cycle == "once" {
		return trafficWin{Start: time.Unix(0, 0), Kind: "one_time"}
	}
	months := cycleMonths[cycle]
	if months <= 1 && cycle != "custom" || cycle == "custom" && (days < 1 || days > 36500) || anchor <= 0 || anchor > 1e11 {
		// 每月清零；跟随账单但没填到期时间时也按月
		w := trafficWin{Kind: "monthly", Minute: int(min(max(num(t, "resetMinute"), 0), 1439))}
		w.Start, w.End = trafficPeriod(now, v.TrafficReset, w.Minute)
		return w
	}
	a := time.Unix(anchor, 0)
	w := trafficWin{Kind: cycle}
	at := func(k int) time.Time { return addMonths(a, k*months) }
	if t["cycleSource"] == "billing" { // 和账期同一天开始：先把到期日挪几期，再取第二天。拿第二天去挪会差一天（4 月 30 日 → 5 月 1 日 → 2 月 1 日，账期是 1 月 31 日开始）
		exp := time.Unix(expireSec(v), 0).In(tzCN)
		day, gap := expireDay(v.Billing(), exp), a.Sub(exp)
		at = func(k int) time.Time { return shiftMonths(exp, k*months, day).Add(gap) }
	}
	k := int(now.Sub(a).Hours() / 24 / 31 / float64(max(months, 1)))
	if cycle == "custom" {
		w.Days = int(days)
		at = func(k int) time.Time { return time.Unix(anchor+int64(k)*days*86400, 0) }
		k = int((now.Unix() - anchor) / (days * 86400))
	}
	for at(k).After(now) {
		k--
	}
	for !at(k + 1).After(now) {
		k++
	}
	w.Start, w.End = at(k), at(k+1)
	return w
}

// trafficStart 本周期起点。
func trafficStart(v *store.Server, now time.Time) time.Time { return trafficWindow(v, now).Start }

// trafficSplit 流量按小时记账；重置时刻不在整点时，把那个小时从该分钟切开，新旧周期才分得准。
func (s *Server) trafficSplit(sid string) int {
	v, err := s.store.Server(sid)
	if err != nil {
		return 0
	}
	if w := trafficWindow(v, time.Now()); w.Kind == "monthly" {
		return w.Minute % 60
	}
	return 0
}
