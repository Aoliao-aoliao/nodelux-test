package server

import (
	"encoding/json"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"nodelux/internal/panel/store"
)

func addRows(t *testing.T, s *Server, table, sid string, from, to time.Time, step time.Duration) {
	t.Helper()
	for x := from; x.Before(to); x = x.Add(step) {
		if _, err := s.store.DB.Exec(`INSERT INTO `+table+`(sid,ts,cpu) VALUES(?,?,1)`, sid, x.UnixMilli()); err != nil {
			t.Fatal(err)
		}
	}
}

// 每天在线率：新加的节点不拉低以前的，当天还没汇总的小时不算掉线，一小时的掉线也算得出来。
func TestUptimeByDay(t *testing.T) {
	s := fullServer(t)
	now, start := cn("2026-06-10 08:30"), cn("2026-06-08 00:00")
	addRows(t, s, "metrics_h", "old", start.AddDate(0, 0, -3), cn("2026-06-10 08:00"), time.Hour)
	addRows(t, s, "metrics_h", "new", cn("2026-06-10 06:00"), cn("2026-06-10 08:00"), time.Hour)
	for _, sid := range []string{"old", "new"} {
		addRows(t, s, "metrics_m", sid, cn("2026-06-10 08:00"), now, time.Minute)
	}
	if _, err := s.store.DB.Exec(`INSERT INTO node_events(sid,kind,at) VALUES('old','offline',?),('old','online',?)`,
		cn("2026-06-08 10:00").UnixMilli(), cn("2026-06-08 11:00").UnixMilli()); err != nil {
		t.Fatal(err)
	}
	up, down := s.uptimeByDay([]string{"old", "new", "没有数据"}, start, now, 3)
	const h = int64(3600)
	if up[0] != 23*h || down[0] != h {
		t.Errorf("第一天只有老节点，掉线 1 小时：%d %d", up[0], down[0])
	}
	if up[1] != 24*h || down[1] != 0 {
		t.Errorf("第二天全天在线：%d %d", up[1], down[1])
	}
	if up[2] != 11*h || down[2] != 0 {
		t.Errorf("今天 8.5 + 2.5 小时，都在线：%d %d", up[2], down[2])
	}
}

// 时间轴放大到节点接入之前：要返回「没有数据」，不能当成在线。
func TestTimelineBeforeJoin(t *testing.T) {
	s := fullServer(t)
	now := time.Now()
	saveNode(t, s, &store.Server{SID: "new", Status: 1})
	addRows(t, s, "metrics_m", "new", now.Add(-time.Hour).Truncate(time.Minute), now, time.Minute)
	type lane struct {
		Unknown  []struct{ From, To int64 } `json:"unknownSegments"`
		Coverage struct {
			UnknownSeconds int64
			Rate           *float64
		}
	}
	get := func(q string) []lane {
		w := httptest.NewRecorder()
		s.apiDashboardTimeline(w, httptest.NewRequest("GET", "/x?"+q, nil))
		var out struct{ Data struct{ Lanes []lane } }
		if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		return out.Data.Lanes
	}
	if l := get("range=7d"); len(l) != 0 {
		t.Errorf("一直正常的节点不用列出来：%+v", l)
	}
	from := now.Unix() - 3*3600
	l := get("range=7d&resolution=event&from=" + strconv.FormatInt(from, 10) + "&to=" + strconv.FormatInt(from+3600, 10))
	if len(l) != 1 || len(l[0].Unknown) != 1 || l[0].Unknown[0].From != from || l[0].Coverage.UnknownSeconds != 3600 || l[0].Coverage.Rate != nil {
		t.Errorf("接入之前应该是没有数据：%+v", l)
	}
}
