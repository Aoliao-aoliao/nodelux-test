package server

import (
	"encoding/json"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"nodelux/internal/panel/nq"
	"nodelux/internal/panel/store"
)

func TestBoard(t *testing.T) {
	s := fullServer(t)
	for i, id := range []string{"a", "priv"} {
		if err := s.store.SaveServer(&store.Server{SID: id, Name: id, Status: i + 1, APIKey: id}); err != nil {
			t.Fatal(err)
		}
	}
	tg := &nq.Target{Name: "电信", Host: "192.0.2.1", Port: 80, TestType: "tcping", Mode: "all", ISP: "telecom"}
	if err := s.nq.SaveTarget(tg, nil); err != nil {
		t.Fatal(err)
	}
	end := time.Now().Unix()/3600*3600 - 7200
	spec := boardSpec{3600, 24, nq.Gran5m, 3600, end - 86400, end}
	put := func(sid string, slot, i int64, avg, loss float64) {
		t.Helper()
		if _, err := s.store.DB.Exec(`INSERT INTO nq_5m(sid,tid,ts,avg,min,max,loss,lossmax,jit,sent,recv) VALUES(?,?,?,?,?,?,?,?,2,20,20)`,
			sid, tg.ID, spec.start+slot*3600+i*300, avg, avg-1, avg+10, loss, loss); err != nil {
			t.Fatal(err)
		}
	}
	for slot := int64(0); slot < 5; slot++ {
		put("a", slot, 0, 50, 0)
		put("a", slot, 1, 60, 0)
	}
	put("a", 5, 0, 200, 0)
	put("a", 6, 0, 50, 4)
	put("a", 7, 0, 50, 20)
	put("priv", 0, 0, 50, 0)
	if err := s.nq.SetKV("wm.5m", end+3600); err != nil {
		t.Fatal(err)
	}
	c := s.board(spec)["a"][tg.ID]
	if c == nil || c.health != "00000123"+"----------------" {
		t.Fatalf("每格的状态不对：%+v", c)
	}
	if v := shown(c.slot[0][0], r1); v != 55.0 {
		t.Errorf("第一格平均延迟 %v，应为 55", v)
	}
	if lat, loss, jit, mx := shown(c.all[0], r1), shown(c.all[1], r3), shown(c.all[2], r1), shown(c.max, r1); lat != 65.4 || loss != 1.846 || jit != 2.0 || mx != 210.0 {
		t.Errorf("整段：延迟 %v 丢包 %v 抖动 %v 最高 %v", lat, loss, jit, mx)
	}
	if shown(c.slot[20][0], r1) != nil {
		t.Error("没有数据的格子应该是空的")
	}
	put("a", 8, 0, 50, 0)
	if h := s.board(spec)["a"][tg.ID].health; h[8] != '-' {
		t.Error("过去的窗口算过一次就该用现成的")
	}
	s.nq.ForgetNode("priv")
	if d := s.board(spec); d["a"][tg.ID].health[8] != '0' || len(d["priv"]) != 0 {
		t.Error("删过数据以后要重新算")
	}

	get := func(view string, admin bool) map[string]any {
		t.Helper()
		w := httptest.NewRecorder()
		if view == "board" {
			s.nqBoard(w, admin, "24h", spec)
		} else {
			s.nqSlots(w, admin, "24h", spec)
		}
		var out struct {
			Data map[string]any `json:"data"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		return out.Data
	}
	for _, view := range []string{"board", "slots"} {
		if v, a := len(get(view, false)["nodes"].([]any)), len(get(view, true)["nodes"].([]any)); v != 1 || a != 2 {
			t.Errorf("%s：访客看到 %d 台，管理员 %d 台", view, v, a)
		}
	}
	n := get("board", true)["nodes"].([]any)
	if priv := mm(n[1]); priv["h"] != "------------------------" || len(priv["c"].([]any)[0].([]any)) != 9 {
		t.Errorf("没有数据的节点：%v", priv)
	}
}

// 停用的节点重新启用：以前的数据马上看得到，不用等窗口往前走。
func TestBoardReenabled(t *testing.T) {
	s := fullServer(t)
	v := &store.Server{SID: "a", Status: 0}
	saveNode(t, s, v)
	tg := &nq.Target{Name: "电信", Host: "192.0.2.1", Port: 80, TestType: "tcping", Mode: "all"}
	mustDo(t, s.nq.SaveTarget(tg, nil))
	spec, _ := specFor("7d", time.Now().Unix()-7200)
	if _, err := s.store.DB.Exec(`INSERT INTO nq_h(sid,tid,ts,avg,loss,sent,recv) VALUES('a',?,?,50,0,20,20)`, tg.ID, spec.start); err != nil {
		t.Fatal(err)
	}
	mustDo(t, s.nq.SetKV("wm.h", spec.end))
	nodes := func() []any {
		w := httptest.NewRecorder()
		s.nqBoard(w, true, "7d", spec)
		var out struct{ Data struct{ Nodes []any } }
		mustDo(t, json.Unmarshal(w.Body.Bytes(), &out))
		return out.Data.Nodes
	}
	if n := nodes(); len(n) != 0 {
		t.Fatalf("停用的节点不该显示：%v", n)
	}
	v.Status = 1
	saveNode(t, s, v)
	n := nodes()
	if len(n) != 1 || mm(n[0])["h"].(string)[0] != '0' {
		t.Errorf("启用后应该看得到以前的数据：%v", n)
	}
}

// 刚过整点时，页面上还是上一个小时的总览：回看要的每格数据，窗口要和它对得上，不然页面不用。
func TestSlotsWindow(t *testing.T) {
	s := fullServer(t)
	now := time.Now().Unix()
	for rng, ago := range map[string]int64{"1h": 60, "6h": 300, "24h": 300, "7d": 3600, "30d": 3600} {
		board, _ := specFor(rng, now-ago)
		d := mm(do(s.apiNQOverview, "GET", "/api/network-quality/nodes-overview?view=slots&timeRange="+rng+"&end="+strconv.FormatInt(board.end, 10), "")["data"])
		if fnum(d["start"], 0) != float64(board.start) || fnum(d["end"], 0) != float64(board.end) {
			t.Errorf("%s：总览是 %d～%d，回看是 %v～%v", rng, board.start, board.end, d["start"], d["end"])
		}
	}
}

// 有人在看的时间范围提前算好；没人看的、算得快的不算
func TestWarmBoards(t *testing.T) {
	s := fullServer(t)
	now := time.Now()
	entry := func(rng string) *boardEntry {
		spec, _ := specFor(rng, now.Unix())
		return s.boards.m[boardKey{spec.gran.Name, spec.slotSec, spec.start, spec.end}]
	}
	s.boards.saw("24h", now.Add(-30*time.Minute))
	s.boards.saw("7d", now.Add(-2*time.Hour))
	s.boards.saw("1h", now)
	s.warmBoards(now)
	if e := entry("24h"); e == nil || e.data == nil {
		t.Error("半小时前有人看过，应该提前算好")
	}
	if entry("7d") != nil || entry("30d") != nil || entry("1h") != nil {
		t.Error("很久没人看的、算得快的不用提前算")
	}

	// 窗口刚结束：先用现成的；过了 90 秒再算最后一次
	for _, x := range []struct {
		ago  int64
		same bool
	}{{30, true}, {boardLate + 30, false}} {
		end := now.Unix() - x.ago
		spec := boardSpec{3600, 24, nq.Gran5m, 3600, end - 86400, end}
		s.board(spec)
		e := s.boards.m[boardKey{spec.gran.Name, spec.slotSec, spec.start, spec.end}]
		e.at, e.full = now.Add(-time.Minute), false
		at := e.at
		s.board(spec)
		if (e.at == at) != x.same || e.full == x.same {
			t.Errorf("窗口结束 %d 秒：用现成的 %v，应为 %v", x.ago, e.at == at, x.same)
		}
	}
}

// 按节点概览（公开接口）：节点和目标多时每条曲线合并得粗一点，指标照样按全部数据算。
func TestLegacyOverview(t *testing.T) {
	s := fullServer(t)
	defer func(n int) { legacyPoints = n }(legacyPoints)
	now := time.Now().Unix()
	wm := now / 300 * 300
	var tids []string
	for _, n := range []string{"电信", "联通"} {
		tg := &nq.Target{Name: n, Host: "192.0.2.1", Port: 80, TestType: "tcping", Mode: "all"}
		if err := s.nq.SaveTarget(tg, nil); err != nil {
			t.Fatal(err)
		}
		tids = append(tids, tg.ID)
	}
	for _, id := range []string{"a", "b"} {
		if err := s.store.SaveServer(&store.Server{SID: id, Name: id, Status: 1, APIKey: id}); err != nil {
			t.Fatal(err)
		}
		for i := int64(1); i <= 240; i++ {
			for k, tid := range tids {
				if _, err := s.store.DB.Exec(`INSERT INTO nq_5m(sid,tid,ts,avg,min,max,loss,lossmax,jit,sent,recv) VALUES(?,?,?,?,1,300,0,0,2,20,20)`, id, tid, wm-i*300, 100*(k+1)); err != nil {
					t.Fatal(err)
				}
			}
		}
	}
	if err := s.nq.SetKV("wm.5m", wm); err != nil {
		t.Fatal(err)
	}
	get := func() (points int, over bool, avg []any) {
		t.Helper()
		w := httptest.NewRecorder()
		s.legacyOverview(w, httptest.NewRequest("GET", "/api/network-quality/nodes-overview?timeRange=24h", nil), false)
		var out struct {
			Data struct {
				Nodes []struct {
					Targets []struct {
						Metrics   map[string]any
						ChartData struct {
							Times    []string
							Sampling struct{ BudgetExceeded bool }
						}
					}
				}
			}
		}
		if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		for _, n := range out.Data.Nodes {
			for _, x := range n.Targets {
				points += len(x.ChartData.Times)
				over = over || x.ChartData.Sampling.BudgetExceeded
				avg = append(avg, x.Metrics["avgLatency"])
			}
		}
		return
	}
	n, over, avg := get()
	if n != 4*240 || over || len(avg) != 4 || avg[0] != 100.0 || avg[1] != 200.0 {
		t.Errorf("数据不多时原样给：%d 个点，超了 %v，平均 %v", n, over, avg)
	}
	legacyPoints = 200
	n, over, avg = get()
	if n > 4*52 || n < 4*30 || !over || len(avg) != 4 || avg[0] != 100.0 || avg[1] != 200.0 {
		t.Errorf("超出总数时合并：%d 个点，超了 %v，平均 %v", n, over, avg)
	}
}
