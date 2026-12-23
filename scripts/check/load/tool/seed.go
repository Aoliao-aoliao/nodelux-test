package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"hash/fnv"
	"log/slog"
	"os"
	"time"

	"nodelux/internal/panel/nq"
	"nodelux/internal/panel/store"

	_ "nodelux/internal/panel/metrics" // 登记指标表
)

// node 一台模拟节点。
type node struct {
	SID   string `json:"sid"`
	Key   string `json:"key"`
	Name  string `json:"name"`
	IPv4  string `json:"ipv4"`
	Cores int    `json:"cores"`
}

func hashHex(s string) string {
	h := fnv.New64a()
	h.Write([]byte(s))
	return fmt.Sprintf("%016x", h.Sum64())
}

var (
	seedGroups = []string{"国内", "亚太", "北美", "欧洲", "备用"}
	seedLocs   = []string{"CN", "HK", "JP", "SG", "US", "DE", "GB", "NL", "KR", "FR"}
	seedISP    = []string{"telecom", "unicom", "mobile"}
	seedISPZh  = map[string]string{"telecom": "电信", "unicom": "联通", "mobile": "移动"}
)

// seed 直接往数据库里建节点和监控目标（面板还没启动时用）。
func seed(args []string) {
	fs := flag.NewFlagSet("seed", flag.ExitOnError)
	data := fs.String("data", "", "数据目录")
	nodes := fs.Int("nodes", 50, "节点数")
	targets := fs.Int("targets", 10, "监控目标数（其中 http 个数见 -http）")
	web := fs.Int("http", 2, "HTTP 服务检测数，另外算")
	out := fs.String("out", "nodes.json", "节点清单")
	_ = fs.Parse(args)
	st, err := store.Open(*data)
	must(err)
	defer st.DB.Close()
	now := time.Now()
	for i, g := range seedGroups {
		_, err := st.DB.Exec(`INSERT INTO groups(id,name,top,is_default,created_at) VALUES(?,?,?,0,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name`,
			fmt.Sprintf("g%d", i), g, 10-i, now.UnixMilli())
		must(err)
	}
	var list []node
	for i := range *nodes {
		n := node{SID: fmt.Sprintf("load%06d", i), Key: hashHex(fmt.Sprint("key-a-", i)) + hashHex(fmt.Sprint("key-b-", i)), Name: fmt.Sprintf("%s-%03d", seedGroups[i%5], i),
			IPv4: fmt.Sprintf("11.%d.%d.%d", i/65536, i/256%256, i%256), Cores: []int{1, 1, 2, 2, 4, 8}[i%6]}
		v := &store.Server{SID: n.SID, Name: n.Name, Status: 1, APIKey: n.Key, TrafficReset: 1 + i%28, Platform: "unix", Host: n.IPv4,
			GroupIDs: []string{fmt.Sprintf("g%d", i%5)}, LocationCode: seedLocs[i%len(seedLocs)], TrafficLimit: 2 << 40, AgentVersion: "0.3.7",
			ExpireTime: now.AddDate(0, 0, 20+i%300).Unix(), CreatedAt: now.AddDate(0, 0, -120).UnixMilli() + int64(i),
			Tags: []store.Tag{{ID: "t1", Name: "生产", Color: "#ef4444", Icon: "warning"}, {ID: fmt.Sprintf("t%d", 2+i%4), Name: "线路", Color: "#3b82f6", Icon: "web"}}}
		v.Data, _ = json.Marshal(map[string]any{"billing": map[string]any{"price": 10 + i%90, "currency": "CNY", "cycle": "monthly", "billingMode": "fixed"}})
		must(st.SaveServer(v))
		list = append(list, n)
	}
	eng, err := nq.New(st.DB, slog.New(slog.NewTextHandler(os.Stderr, nil)))
	must(err)
	if len(eng.Targets()) == 0 {
		rg := &nq.Region{Name: "国内三网"}
		must(eng.SaveRegion(rg))
		for i := range *targets {
			isp := seedISP[i%3]
			t := &nq.Target{Name: fmt.Sprintf("%s%02d", seedISPZh[isp], i/3+1), RegionID: rg.ID, Host: fmt.Sprintf("10.9.%d.%d", i/250, i%250+1), Port: 80,
				Mode: "all", TestType: "tcping", AddressFamily: "auto", ISP: isp}
			if i%5 == 4 {
				t.TestType, t.Port = "ping", 0
			}
			must(eng.SaveTarget(t, nil))
		}
		for i := range *web {
			t := &nq.Target{Name: fmt.Sprintf("网站%d", i+1), Mode: "all", TestType: "http", AddressFamily: "auto",
				ProbeConfig: map[string]any{"version": 2, "enabled": true, "url": fmt.Sprintf("http://10.9.200.%d/", i+1), "method": "GET", "bodyType": "json",
					"expectedStatus": []int{}, "assertion": map[string]any{"operator": "", "value": ""}, "followRedirects": true, "publicStatusEnabled": true}}
			must(eng.SaveTarget(t, nil))
		}
	}
	b, _ := json.Marshal(list)
	must(os.WriteFile(*out, b, 0o600))
	fmt.Printf("已建 %d 台节点、%d 个网络目标、%d 个网站检测\n", *nodes, *targets, *web)
}

func readNodes(path string) []node {
	b, err := os.ReadFile(path)
	must(err)
	var list []node
	must(json.Unmarshal(b, &list))
	return list
}
