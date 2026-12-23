package server

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"testing"
	"time"

	"nodelux/internal/panel/nq"
	"nodelux/internal/panel/store"
)

// 公开接口「按节点概览」和「单个监控目标详情」：数值、筛选、粒度、时间都和文档写的一致。
func TestPublicNetworkAPI(t *testing.T) {
	s := persServer(t)
	saveNode(t, s, &store.Server{SID: "a", Name: "香港-01", Status: 1, LocationCode: "HK"})
	saveNode(t, s, &store.Server{SID: "b", Name: "东京", Status: 1, LocationCode: "JP"})
	saveNode(t, s, &store.Server{SID: "p", Name: "私有的", Status: 2, LocationCode: "US"})
	target := func(name, typ, mode string, nodes ...string) string {
		x := &nq.Target{Name: name, Host: name + ".example", Port: 443, TestType: typ, Mode: mode, ProbeConfig: map[string]any{"url": "https://" + name + ".example/"}}
		mustDo(t, s.nq.SaveTarget(x, nodes))
		return x.ID
	}
	good, dead := target("good", "tcping", "all"), target("dead", "ping", "all")
	target("web", "http", "all")
	target("只给私有节点", "tcping", "specific", "p")
	day := time.Now().In(tzCN)
	noon := time.Date(day.Year(), day.Month(), day.Day(), 12, 0, 0, 0, tzCN).AddDate(0, 0, -1) // 昨天中午，一定在过去
	ins := func(sid, tid string, at time.Time, avg any, loss float64, sent, recv int) {
		_, err := s.store.DB.Exec(`INSERT INTO nq_m(sid,tid,ts,avg,min,max,loss,lossmax,jit,sent,recv) VALUES(?,?,?,?,?,?,?,?,?,?,?)`, sid, tid, at.Unix()/60*60, avg, avg, avg, loss, loss, nil, sent, recv)
		mustDo(t, err)
	}
	now := time.Now()
	for i := 1; i <= 10; i++ { // 最近 10 分钟：一条正常，一条完全不通
		ins("a", good, now.Add(-time.Duration(i)*time.Minute), 40.0, 0, 8, 8)
		ins("a", dead, now.Add(-time.Duration(i)*time.Minute), nil, 100, 8, 0)
	}
	ins("a", good, noon, 80.0, 50, 8, 4)
	call := func(q string) (int, map[string]any) {
		w := httptest.NewRecorder()
		s.apiNQOverview(w, httptest.NewRequest("GET", "/api/network-quality/nodes-overview?"+q, nil))
		var r map[string]any
		mustDo(t, json.Unmarshal(w.Body.Bytes(), &r))
		return w.Code, mm(r["data"])
	}
	list := func(v any) (out []map[string]any) {
		for _, x := range v.([]any) {
			out = append(out, mm(x))
		}
		return
	}
	eq := func(what string, got, want any) {
		t.Helper()
		if fmt.Sprint(got) != fmt.Sprint(want) {
			t.Errorf("%s：%v，应该是 %v", what, got, want)
		}
	}

	_, d := call("timeRange=1h&series=packetloss,range")
	ns := list(d["nodes"])
	if len(ns) != 2 {
		t.Fatalf("访客应该看到 2 台公开节点：%v", ns)
	}
	a := ns[0]
	if a["nodeId"] != "a" {
		a = ns[1]
	}
	ts := list(a["targets"])
	eq("目标数（不含 HTTP 和别的节点的）", len(ts), 2)
	eq("正常线路", fmt.Sprint(mm(ts[0]["metrics"])["avgLatency"], mm(ts[0]["metrics"])["packetLoss"], mm(ts[0]["metrics"])["availability"]), "40 0 100")
	eq("不通的线路", fmt.Sprint(mm(ts[1]["metrics"])["avgLatency"], mm(ts[1]["metrics"])["packetLoss"], mm(ts[1]["metrics"])["availability"]), "<nil> 100 0")
	eq("节点平均延迟不被不通的线路拉低", mm(a["nodeMetrics"])["avgLatency"], 40)
	eq("节点可用率", mm(a["nodeMetrics"])["avgAvailability"], 50)
	eq("总平均延迟", mm(d["summary"])["avgLatency"], 40)
	eq("组合数", mm(d["summary"])["totalTargets"], 4)
	c := mm(ts[0]["chartData"])
	eq("曲线点数", fmt.Sprint(len(c["times"].([]any)), len(c["latencies"].([]any)), len(c["packetLoss"].([]any)), len(c["minLatencies"].([]any))), "10 10 10 10")
	if at, err := time.Parse(time.RFC3339, c["times"].([]any)[9].(string)); err != nil || at.Unix() != now.Add(-time.Minute).Unix()/60*60 {
		t.Errorf("最后一个点的时间：%v", c["times"])
	}

	_, d = call("timeRange=30d")
	for _, n := range list(d["nodes"]) {
		if n["nodeId"] != "a" {
			continue
		}
		for _, x := range list(n["targets"]) {
			if x["targetId"] != good {
				continue
			}
			tm := mm(x["chartData"])["times"].([]any)
			at, err := time.Parse(time.RFC3339, tm[0].(string))
			if err != nil || at.In(tzCN).Format("01-02 15:04") != noon.Format("01-02")+" 00:00" {
				t.Errorf("按天的点应该标在当天 0 点（%s）：%v", noon.Format("01-02"), tm)
			}
			eq("没要丢包就不带", len(mm(x["chartData"])["packetLoss"].([]any)), 0)
		}
	}
	_, d = call("timeRange=1h&maxPoints=2")
	for _, n := range list(d["nodes"]) {
		for _, x := range list(n["targets"]) {
			if k := len(mm(x["chartData"])["times"].([]any)); k > 3 {
				t.Errorf("限 2 个点，返回了 %d 个", k)
			}
		}
	}
	for q, want := range map[string]int{"region=hk": 1, "region=US": 0, "q=香港": 1, "status=online": 0, "status=offline": 2, "groupId=default": 2, "groupId=none": 0} {
		if _, d = call(q); len(list(d["nodes"])) != want {
			t.Errorf("%s：%d 台，应该是 %d", q, len(list(d["nodes"])), want)
		}
	}
	for q, want := range map[string]string{"timeRange=24h": "5m", "timeRange=24h&granularity=m": "m", "timeRange=7d": "h", "timeRange=7d&granularity=m": "h", "timeRange=30d&granularity=h": "d"} {
		if _, d = call(q); mm(d["granularityMeta"])["effectiveGranularity"] != want {
			t.Errorf("%s 的粒度：%v，应该是 %s", q, mm(d["granularityMeta"])["effectiveGranularity"], want)
		}
	}
	if code, _ := call("timeRange=2h"); code != 400 {
		t.Errorf("不支持的时间范围应该返回 400：%d", code)
	}

	one := func(id, q string) (int, map[string]any) {
		r := httptest.NewRequest("GET", "/api/network-quality/target/"+id+"?"+q, nil)
		r.SetPathValue("id", id)
		w := httptest.NewRecorder()
		s.apiLegacyTarget(w, r)
		var x map[string]any
		mustDo(t, json.Unmarshal(w.Body.Bytes(), &x))
		return w.Code, mm(x["data"])
	}
	_, d = one(good, "sid=a&timeRange=1h")
	raw := list(d["rawData"])
	eq("单个目标的原始点", fmt.Sprint(len(raw), raw[0]["avg_time"], raw[0]["success_rate"]), "10 40 1")
	eq("单个目标的汇总", fmt.Sprintf("%v %v %v %d", mm(d["metrics"])["avgLatency"], mm(d["target"])["name"], mm(d["target"])["test_type"], len(mm(d["chartData"])["packetLoss"].([]any))), "40 good tcping 10")
	_, d = one(good, "sid=a&timeRange=30d&granularity=h")
	eq("30 天可以看每小时", d["granularity"], "h")
	eq("昨天中午那一小时丢了一半", list(d["rawData"])[0]["success_rate"], 0.5)
	for _, q := range []string{"", "sid=p", "sid=none"} {
		if code, _ := one(good, q); code != 404 {
			t.Errorf("「%s」应该返回 404：%d", q, code)
		}
	}
	if code, _ := one("none", "sid=a"); code != 404 {
		t.Errorf("不存在的目标应该返回 404：%d", code)
	}
}
