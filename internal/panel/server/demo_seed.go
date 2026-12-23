package server

// 演示站的模拟节点（只给公开演示站用）：
//   nodelux-panel demo-seed --data <数据目录> [--replace] > sim.json
// 按固定清单建 15 台节点（地区、分组、标签、到期时间、价格），输出每台的通信密钥和机器配置，
// 交给 `nodelux-agent simulate --file sim.json` 模拟上报，页面上的数据走的是真实上报流程。
// 重复执行不会重复建：已有的演示节点只更新资料，通信密钥保持不变。

import (
	"encoding/json"
	"log/slog"
	"time"

	"nodelux/internal/panel/nq"
	"nodelux/internal/panel/store"
)

// DemoSimNode 一台模拟节点：通信密钥 + 模拟用的机器配置。
type DemoSimNode struct {
	SID             string  `json:"sid"`
	APIKey          string  `json:"apiKey"`
	Name            string  `json:"name"`
	Region          string  `json:"region"` // cn / hk / jp / sg / us / eu：决定到三网的延迟
	Platform        string  `json:"platform"`
	PlatformVersion string  `json:"platformVersion"`
	CPUModel        string  `json:"cpuModel"`
	Cores           int     `json:"cores"`
	MemGB           int     `json:"memGB"`
	DiskGB          int     `json:"diskGB"`
	CPUBase         float64 `json:"cpuBase"`  // 平时的 CPU 占用（0~1）
	MemBase         float64 `json:"memBase"`  // 平时的内存占用（0~1）
	DiskUsed        float64 `json:"diskUsed"` // 磁盘已用比例
	Mbps            float64 `json:"mbps"`     // 平时的下行带宽（上行约一半）
	UptimeDays      int     `json:"uptimeDays"`
	IPv4            string  `json:"ipv4"`
	Offline         bool    `json:"offline"` // 演示"离线节点"：不连面板
}

type demoTag struct{ id, name, color, icon string }

var demoTags = map[string]demoTag{
	"prod":      {"demo-tag-prod", "生产", "#ef4444", "warning"},
	"web":       {"demo-tag-web", "建站", "#3b82f6", "web"},
	"relay":     {"demo-tag-relay", "中转", "#8b5cf6", "network"},
	"media":     {"demo-tag-media", "流媒体", "#ec4899", "star"},
	"ddos":      {"demo-tag-ddos", "高防", "#f97316", "security"},
	"dedicated": {"demo-tag-dedicated", "独立服务器", "#0ea5e9", "server"},
	"storage":   {"demo-tag-storage", "存储备份", "#10b981", "storage"},
	"backup":    {"demo-tag-backup", "备用", "#64748b", "cloud"},
	"test":      {"demo-tag-test", "测试", "#f59e0b", "science"},
}

var demoGroups = []struct{ id, name string }{
	{"demo-group-cn", "国内"}, {"demo-group-asia", "亚太"}, {"demo-group-na", "北美"},
	{"demo-group-eu", "欧洲"}, {"demo-group-edge", "备用与测试"},
}

type demoDef struct {
	n                 DemoSimNode
	group, loc, cycle string
	tags              []string
	expireDays        int
	price             float64
}

const (
	cpuXeon  = "Intel(R) Xeon(R) Gold 6248R CPU @ 3.00GHz"
	cpuEpyc  = "AMD EPYC 7543 32-Core Processor"
	cpuE5    = "Intel(R) Xeon(R) CPU E5-2680 v4 @ 2.40GHz"
	cpuRyzen = "AMD Ryzen 9 7950X 16-Core Processor"
)

var demoDefs = []demoDef{
	{DemoSimNode{SID: "demo-01", Name: "北京 BGP 01", Region: "cn", Platform: "ubuntu", PlatformVersion: "22.04", CPUModel: cpuXeon, Cores: 4, MemGB: 8, DiskGB: 80, CPUBase: .14, MemBase: .31, DiskUsed: .31, Mbps: 10, UptimeDays: 33, IPv4: "203.0.113.11"}, "demo-group-cn", "CN", "monthly", []string{"prod", "web"}, 4, 88},
	{DemoSimNode{SID: "demo-02", Name: "上海 电信 CN2", Region: "cn", Platform: "debian", PlatformVersion: "12.7", CPUModel: cpuXeon, Cores: 2, MemGB: 4, DiskGB: 60, CPUBase: .22, MemBase: .42, DiskUsed: .46, Mbps: 12, UptimeDays: 34, IPv4: "203.0.113.12"}, "demo-group-cn", "CN", "monthly", []string{"prod", "relay"}, 11, 120},
	{DemoSimNode{SID: "demo-03", Name: "广州 移动 02", Region: "cn", Platform: "ubuntu", PlatformVersion: "24.04", CPUModel: cpuEpyc, Cores: 4, MemGB: 8, DiskGB: 100, CPUBase: .18, MemBase: .37, DiskUsed: .38, Mbps: 8, UptimeDays: 35, IPv4: "203.0.113.13"}, "demo-group-cn", "CN", "quarterly", []string{"web"}, 17, 168},
	{DemoSimNode{SID: "demo-04", Name: "香港 CN2 GIA", Region: "hk", Platform: "debian", PlatformVersion: "12.7", CPUModel: cpuEpyc, Cores: 2, MemGB: 2, DiskGB: 40, CPUBase: .27, MemBase: .55, DiskUsed: .52, Mbps: 14, UptimeDays: 36, IPv4: "203.0.113.14"}, "demo-group-asia", "HK", "monthly", []string{"prod", "relay"}, 26, 150},
	{DemoSimNode{SID: "demo-05", Name: "东京 原生 IP", Region: "jp", Platform: "debian", PlatformVersion: "12.7", CPUModel: cpuEpyc, Cores: 2, MemGB: 4, DiskGB: 50, CPUBase: .12, MemBase: .34, DiskUsed: .40, Mbps: 9, UptimeDays: 37, IPv4: "203.0.113.15"}, "demo-group-asia", "JP", "monthly", []string{"media"}, 44, 45},
	{DemoSimNode{SID: "demo-06", Name: "新加坡 优化线路", Region: "sg", Platform: "ubuntu", PlatformVersion: "22.04", CPUModel: cpuXeon, Cores: 2, MemGB: 2, DiskGB: 40, CPUBase: .16, MemBase: .48, DiskUsed: .44, Mbps: 11, UptimeDays: 38, IPv4: "203.0.113.16"}, "demo-group-asia", "SG", "monthly", []string{"relay"}, 59, 40},
	{DemoSimNode{SID: "demo-07", Name: "洛杉矶 9929", Region: "us", Platform: "debian", PlatformVersion: "12.7", CPUModel: cpuEpyc, Cores: 4, MemGB: 8, DiskGB: 100, CPUBase: .2, MemBase: .4, DiskUsed: .35, Mbps: 13, UptimeDays: 39, IPv4: "198.51.100.17"}, "demo-group-na", "US", "yearly", []string{"relay", "media"}, 89, 420},
	{DemoSimNode{SID: "demo-08", Name: "纽约 高防", Region: "us", Platform: "ubuntu", PlatformVersion: "22.04", CPUModel: cpuRyzen, Cores: 8, MemGB: 32, DiskGB: 960, CPUBase: .25, MemBase: .5, DiskUsed: .47, Mbps: 6, UptimeDays: 40, IPv4: "198.51.100.18"}, "demo-group-na", "US", "monthly", []string{"prod", "ddos"}, 119, 680},
	{DemoSimNode{SID: "demo-09", Name: "达拉斯 独服", Region: "us", Platform: "debian", PlatformVersion: "11.11", CPUModel: cpuE5, Cores: 8, MemGB: 32, DiskGB: 2000, CPUBase: .36, MemBase: .52, DiskUsed: .49, Mbps: 12, UptimeDays: 41, IPv4: "198.51.100.19"}, "demo-group-na", "US", "monthly", []string{"dedicated", "storage"}, 179, 520},
	{DemoSimNode{SID: "demo-10", Name: "法兰克福 存储", Region: "eu", Platform: "debian", PlatformVersion: "12.7", CPUModel: cpuXeon, Cores: 4, MemGB: 8, DiskGB: 1000, CPUBase: .38, MemBase: .57, DiskUsed: .92, Mbps: 7, UptimeDays: 42, IPv4: "198.51.100.20"}, "demo-group-eu", "DE", "yearly", []string{"storage"}, 239, 360},
	{DemoSimNode{SID: "demo-11", Name: "阿姆斯特丹 01", Region: "eu", Platform: "ubuntu", PlatformVersion: "24.04", CPUModel: cpuEpyc, Cores: 2, MemGB: 4, DiskGB: 80, CPUBase: .44, MemBase: .58, DiskUsed: .54, Mbps: 9, UptimeDays: 43, IPv4: "198.51.100.21"}, "demo-group-eu", "NL", "monthly", []string{"web"}, 299, 25},
	{DemoSimNode{SID: "demo-12", Name: "伦敦 流媒体", Region: "eu", Platform: "debian", PlatformVersion: "12.7", CPUModel: cpuXeon, Cores: 2, MemGB: 2, DiskGB: 30, CPUBase: .2, MemBase: .65, DiskUsed: .56, Mbps: 11, UptimeDays: 44, IPv4: "198.51.100.22"}, "demo-group-eu", "GB", "monthly", []string{"media"}, 349, 28},
	{DemoSimNode{SID: "demo-13", Name: "香港 备用", Region: "hk", Platform: "debian", PlatformVersion: "12.7", CPUModel: cpuXeon, Cores: 1, MemGB: 1, DiskGB: 20, CPUBase: .3, MemBase: .31, DiskUsed: .58, Mbps: 12, UptimeDays: 45, IPv4: "203.0.113.23"}, "demo-group-edge", "HK", "monthly", []string{"backup"}, 13, 15},
	{DemoSimNode{SID: "demo-14", Name: "大阪 测试机", Region: "jp", Platform: "ubuntu", PlatformVersion: "24.04", CPUModel: cpuEpyc, Cores: 1, MemGB: 1, DiskGB: 25, CPUBase: .27, MemBase: .32, DiskUsed: .61, Mbps: 10, UptimeDays: 46, IPv4: "203.0.113.24"}, "demo-group-edge", "JP", "monthly", []string{"test"}, 34, 12},
	{DemoSimNode{SID: "demo-15", Name: "圣何塞 备用", Region: "us", Platform: "debian", PlatformVersion: "12.7", CPUModel: cpuXeon, Cores: 1, MemGB: 1, DiskGB: 20, CPUBase: .1, MemBase: .3, DiskUsed: .3, Mbps: 5, UptimeDays: 12, IPv4: "198.51.100.25", Offline: true}, "demo-group-edge", "US", "monthly", []string{"backup"}, 74, 18},
}

// DemoSeed 建 / 更新演示节点，返回模拟上报要用的清单。replace=true 时删掉其余节点（演示站只留模拟节点）。
func DemoSeed(st *store.Store, replace bool) ([]DemoSimNode, error) {
	now := time.Now()
	for i, g := range demoGroups {
		if _, err := st.DB.Exec(`INSERT INTO groups(id,name,top,is_default,created_at) VALUES(?,?,?,0,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name`,
			g.id, g.name, int64(len(demoGroups)-i), now.UnixMilli()); err != nil {
			return nil, err
		}
	}
	if err := demoSeedProbes(st); err != nil {
		return nil, err
	}
	keep := map[string]bool{}
	var out []DemoSimNode
	y, m, d0 := now.In(cst).Date()
	day := time.Date(y, m, d0, 0, 0, 0, 0, cst) // 到期日按北京时间的那一天算
	for i, d := range demoDefs {
		n := d.n
		keep[n.SID] = true
		v, err := st.Server(n.SID)
		if err != nil || v == nil {
			v = &store.Server{SID: n.SID, APIKey: randHex(24), TrafficReset: 1, Platform: "unix",
				CreatedAt: now.Add(-time.Duration(n.UptimeDays) * 24 * time.Hour).UnixMilli()}
		}
		v.Name, v.Status, v.Top = n.Name, 1, int64(len(demoDefs)-i)
		v.ExpireTime = day.AddDate(0, 0, d.expireDays).Unix() + 86399
		v.GroupIDs, v.LocationCode = []string{d.group}, d.loc
		v.Tags = []store.Tag{}
		for _, k := range d.tags {
			t := demoTags[k]
			v.Tags = append(v.Tags, store.Tag{ID: t.id, Name: t.name, Color: t.color, Icon: t.icon})
		}
		data := map[string]any{}
		_ = json.Unmarshal(v.Data, &data)
		data["billing"] = map[string]any{"price": d.price, "currency": "CNY", "cycle": d.cycle, "billingMode": "fixed"}
		v.Data, _ = json.Marshal(data)
		if err := st.SaveServer(v); err != nil {
			return nil, err
		}
		n.APIKey = v.APIKey
		out = append(out, n)
	}
	if replace {
		all, err := st.Servers()
		if err != nil {
			return nil, err
		}
		for _, v := range all {
			if !keep[v.SID] {
				if err := st.DeleteServer(v.SID); err != nil {
					return nil, err
				}
			}
		}
	}
	return out, nil
}

// demoSeedProbes 三网测速目标（广东电信 / 联通 / 移动），全部节点都测。模拟节点按地区给出延迟。
func demoSeedProbes(st *store.Store) error {
	e, err := nq.New(st.DB, slog.Default())
	if err != nil {
		return err
	}
	if err := e.SaveRegion(&nq.Region{ID: "demo-nq-cn", Name: "国内三网", CreatedAt: time.Now().Unix()}); err != nil {
		return err
	}
	for i, t := range []struct{ id, name, host, isp string }{
		{"demo-nq-ct", "广东电信", "202.96.128.86", "telecom"},
		{"demo-nq-cu", "广东联通", "210.21.196.6", "unicom"},
		{"demo-nq-cm", "广东移动", "211.136.192.6", "mobile"},
	} {
		tg := &nq.Target{ID: t.id, RegionID: "demo-nq-cn", Name: t.name, Host: t.host, Port: 53, Mode: "all", TestType: "tcping",
			AddressFamily: "ipv4", ISP: t.isp, Sort: i + 1, CreatedAt: time.Now().Unix()}
		if old := e.Target(t.id); old != nil {
			tg.CreatedAt = old.CreatedAt
		}
		if err := e.SaveTarget(tg, nil); err != nil {
			return err
		}
	}
	return nil
}
