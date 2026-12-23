package main

// 演示站模拟节点：nodelux-agent simulate --panel http://127.0.0.1:8093 --file sim.json
// sim.json 由 `nodelux-panel demo-seed` 生成。每台节点开一条真实的探针连接，按机器配置模拟上报
// 资源、流量和网络质量，面板按普通节点处理（首页、详情、网络质量、账单都有数据）。
// 只给公开演示站用；不执行任何面板下发的脚本、升级或真实探测。

import (
	"context"
	"encoding/json"
	"fmt"
	"hash/fnv"
	"log/slog"
	"math"
	"math/rand/v2"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/coder/websocket"

	"nodelux/internal/agent/tasks"
	"nodelux/internal/protocol"
)

type simNode struct {
	SID             string  `json:"sid"`
	APIKey          string  `json:"apiKey"`
	Name            string  `json:"name"`
	Region          string  `json:"region"`
	Platform        string  `json:"platform"`
	PlatformVersion string  `json:"platformVersion"`
	CPUModel        string  `json:"cpuModel"`
	Cores           int     `json:"cores"`
	MemGB           int     `json:"memGB"`
	DiskGB          int     `json:"diskGB"`
	CPUBase         float64 `json:"cpuBase"`
	MemBase         float64 `json:"memBase"`
	DiskUsed        float64 `json:"diskUsed"`
	Mbps            float64 `json:"mbps"`
	UptimeDays      int     `json:"uptimeDays"`
	IPv4            string  `json:"ipv4"`
	Offline         bool    `json:"offline"`
}

func simulate(panel, file string) {
	log := slog.New(slog.NewTextHandler(os.Stderr, nil))
	b, err := os.ReadFile(file)
	if err != nil {
		log.Error("读取模拟清单失败", "err", err)
		os.Exit(1)
	}
	var nodes []simNode
	if err := json.Unmarshal(b, &nodes); err != nil || len(nodes) == 0 {
		log.Error("模拟清单无效", "file", file)
		os.Exit(1)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	wsURL := "ws" + strings.TrimPrefix(strings.TrimRight(panel, "/"), "http") + "/api/agent/ws"
	var wg sync.WaitGroup
	for i, n := range nodes {
		if n.Offline || n.APIKey == "" {
			continue
		}
		wg.Add(1)
		go func(n simNode, delay time.Duration) {
			defer wg.Done()
			select { // 错开连接，别一起涌进来
			case <-ctx.Done():
				return
			case <-time.After(delay):
			}
			sim := newSim(n)
			for ctx.Err() == nil {
				err := sim.session(ctx, wsURL)
				if ctx.Err() != nil {
					return
				}
				log.Warn("模拟节点断开，稍后重连", "node", n.Name, "err", err)
				select {
				case <-ctx.Done():
				case <-time.After(5 * time.Second):
				}
			}
		}(n, time.Duration(i)*300*time.Millisecond)
	}
	log.Info("模拟节点已启动", "count", len(nodes))
	wg.Wait()
}

type sim struct {
	n        simNode
	rnd      *rand.Rand
	cpu, mem float64
	in, out  float64 // 当前速率（字节/秒）
	totIn    uint64
	totOut   uint64
	boot     time.Time
	disk     float64
}

func newSim(n simNode) *sim {
	h := fnv.New64a()
	h.Write([]byte(n.SID))
	r := rand.New(rand.NewPCG(h.Sum64(), uint64(time.Now().UnixNano())))
	up := time.Duration(n.UptimeDays) * 24 * time.Hour
	avg := n.Mbps * 125000 * 0.6 // 开机以来的平均速率按六成算
	return &sim{n: n, rnd: r, cpu: n.CPUBase, mem: n.MemBase, disk: n.DiskUsed,
		boot:  time.Now().Add(-up),
		totIn: uint64(avg * up.Seconds()), totOut: uint64(avg * 0.55 * up.Seconds())}
}

// walk 在基准值附近随机游走
func (s *sim) walk(cur, base, step, lo, hi float64) float64 {
	cur += (base-cur)*0.15 + (s.rnd.Float64()*2-1)*step
	return math.Max(lo, math.Min(hi, cur))
}

func (s *sim) hello() protocol.Hello {
	return protocol.Hello{Version: version, Hostname: s.n.Name, MachineID: "demo-" + s.n.SID, OS: "linux", Arch: "amd64",
		Platform: s.n.Platform, PlatformVersion: s.n.PlatformVersion, Kernel: "6.1.0-28-amd64", Virtualization: "kvm",
		CPUModel: s.n.CPUModel, CPUCores: s.n.Cores, IPv4: s.n.IPv4, Features: []string{protocol.FeatureDiag}}
}

func (s *sim) stat(intervalMs int) protocol.Stat {
	sec := float64(intervalMs) / 1000
	s.cpu = s.walk(s.cpu, s.n.CPUBase, 0.04, 0.01, 0.97)
	s.mem = s.walk(s.mem, s.n.MemBase, 0.008, 0.05, 0.95)
	bw := s.n.Mbps * 125000
	s.in = s.walk(s.in, bw, bw*0.18, bw*0.05, bw*3)
	s.out = s.walk(s.out, bw*0.55, bw*0.1, bw*0.03, bw*2)
	s.totIn += uint64(s.in * sec)
	s.totOut += uint64(s.out * sec)
	single := make([]float64, s.n.Cores)
	for i := range single {
		single[i] = math.Max(0, math.Min(1, s.cpu+(s.rnd.Float64()*2-1)*0.08))
	}
	memTotal := uint64(s.n.MemGB) << 30
	memUsed := uint64(float64(memTotal) * s.mem)
	swapTotal := uint64(min(s.n.MemGB, 4)) << 30
	swapUsed := uint64(float64(swapTotal) * 0.03)
	diskTotal := uint64(s.n.DiskGB) << 30
	diskUsed := uint64(float64(diskTotal) * s.disk)
	pct := func(u, t uint64) float64 {
		if t == 0 {
			return 0
		}
		return math.Round(float64(u)/float64(t)*10000) / 100
	}
	load := s.cpu * float64(s.n.Cores)
	up := uint64(time.Since(s.boot).Seconds())
	l1, l5, l15 := math.Round(load*100)/100, math.Round(load*0.9*100)/100, math.Round(load*0.8*100)/100
	// 诊断项与硬盘读写：和真实探针一样上报，节点详情的平均负载、硬盘读写、温度图才有数据
	rd := uint64(math.Max(0, s.in*0.02*(1+(s.rnd.Float64()*2-1)*0.5)))
	wr := uint64(math.Max(0, s.out*0.06*(1+(s.rnd.Float64()*2-1)*0.5)))
	iops := math.Round((float64(rd+wr)/4096/8)*10) / 10
	diag := &protocol.Diagnostics{LoadStatus: &protocol.LoadStatus{
		CPU: protocol.LoadItem{State: "supported", Label: "load1", Value: l1, Detail: fmt.Sprintf("Load Avg: %.2f, %.2f, %.2f", l1, l5, l15)},
		IO:  &protocol.LoadItem{State: "supported", Label: "await", Unit: "ms", Value: math.Round((0.6+s.rnd.Float64())*10) / 10}}}
	if s.n.Cores >= 8 { // 独立服务器有温度传感器
		t := math.Round((36+s.cpu*30+s.rnd.Float64()*2)*10) / 10
		diag.TemperatureSensors = &protocol.TempSensors{State: "supported", Items: []protocol.TempSensor{{SensorKey: "coretemp_packageid0_input", Temperature: t}}}
	} else {
		diag.TemperatureSensors = &protocol.TempSensors{State: "unavailable", Message: "temperature sensors not found", Items: []protocol.TempSensor{}}
	}
	return protocol.Stat{
		Diagnostics: diag,
		DiskIO:      &protocol.DiskIO{Delta: protocol.DiskIODelta{Read: rd, Write: wr, IOPS: iops, AwaitMs: diag.LoadStatus.IO.Value}},
		CPU:         protocol.CPU{Multi: math.Round(s.cpu*1000) / 1000, Single: single, Model: s.n.CPUModel, Cores: s.n.Cores},
		Load:        [3]float64{l1, l5, l15},
		Mem: protocol.Mem{
			Virtual: protocol.MemInfo{Used: memUsed, Total: memTotal, UsedPercent: pct(memUsed, memTotal), Available: memTotal - memUsed},
			Swap:    protocol.MemInfo{Used: swapUsed, Total: swapTotal, UsedPercent: pct(swapUsed, swapTotal), Available: swapTotal - swapUsed},
		},
		Net: protocol.Net{Delta: protocol.InOut{In: uint64(s.in), Out: uint64(s.out)}, Total: protocol.InOut{In: s.totIn, Out: s.totOut},
			Connections: protocol.Connections{TCPTotal: 20 + s.rnd.IntN(40), TCPEstablished: 6 + s.rnd.IntN(20), TCPListen: 3, UDPTotal: 5}},
		Host: protocol.Host{Hostname: s.n.Name, Uptime: up, BootTime: uint64(s.boot.Unix()), OS: "linux", Platform: s.n.Platform,
			PlatformFamily: "debian", PlatformVersion: s.n.PlatformVersion, KernelArch: "x86_64", VirtualizationSystem: "kvm", VirtualizationRole: "guest"},
		Uptime:      up,
		Disk:        &protocol.DiskBasic{Used: diskUsed, Total: diskTotal, Free: diskTotal - diskUsed, UsedPercent: pct(diskUsed, diskTotal)},
		Disks:       []protocol.DiskItem{{Device: "/dev/vda1", Mount: "/", FSType: "ext4", Used: diskUsed, Total: diskTotal, Free: diskTotal - diskUsed, Percent: pct(diskUsed, diskTotal)}},
		DisksOther:  []protocol.DiskDisplay{},
		DiskSummary: &protocol.DiskSummary{Total: diskTotal, Used: diskUsed, Free: diskTotal - diskUsed, UsedPercent: pct(diskUsed, diskTotal), Source: "aggregate_disks"},
		FullestDisk: &protocol.FullestDisk{Mount: "/", Percent: pct(diskUsed, diskTotal), Used: diskUsed, Total: diskTotal, Free: diskTotal - diskUsed, MountID: "/"},
		ObservedAt:  time.Now().UnixMilli(),
		Version:     version,
	}
}

// regionBase 到国内三网的基础延迟（毫秒）
var regionBase = map[string]float64{"cn": 18, "hk": 38, "jp": 62, "sg": 78, "us": 158, "eu": 205}

// latency 某个探测目标的模拟延迟：地区基础值 + 目标固定偏差 + 晚高峰 + 抖动；偶尔丢包。
func (s *sim) latency(target string) (ms float64, lost bool) {
	h := fnv.New32a()
	h.Write([]byte(s.n.SID + "|" + target))
	base := regionBase[s.n.Region]
	if base == 0 {
		base = 120
	}
	base += float64(h.Sum32()%30) - 8
	hr := time.Now().In(time.FixedZone("CST", 8*3600)).Hour()
	peak := hr >= 20 && hr <= 23
	if peak {
		base *= 1.12
	}
	ms = math.Max(1, base*(1+(s.rnd.Float64()*2-1)*0.06))
	lossP := 0.004
	if peak {
		lossP = 0.015
	}
	return math.Round(ms*100) / 100, s.rnd.Float64() < lossP
}

func (s *sim) probeResult(t protocol.ProbeTask, count int) protocol.ProbeResult {
	if count <= 0 {
		count = 3
	}
	target := t.Host
	if t.HTTP != nil {
		target = t.HTTP.URL
	}
	r := protocol.ProbeResult{ID: t.ID, At: time.Now().Unix(), Sent: count, Address: s.n.IPv4}
	var sum, mn, mx float64
	for i := 0; i < count; i++ {
		ms, lost := s.latency(target)
		if lost {
			continue
		}
		r.Recv++
		sum += ms
		if r.Recv == 1 || ms < mn {
			mn = ms
		}
		if ms > mx {
			mx = ms
		}
	}
	if r.Recv == 0 {
		r.FailureKind, r.Error = "timeout", "timeout"
		return r
	}
	avg := math.Round(sum/float64(r.Recv)*100) / 100
	r.Avg, r.Min, r.Max = &avg, &mn, &mx
	if t.Type == "http" {
		r.StatusCode = 200
	}
	return r
}

// task 一次性任务：MTR 和流媒体检测给出模拟结果，其余（诊断等）说明是演示节点。
func (s *sim) task(t protocol.AgentTask) protocol.AgentTaskResult {
	out := protocol.AgentTaskResult{ID: t.ID, Status: "done"}
	var res any
	switch t.Kind {
	case "mtr":
		var p protocol.MTRParams
		_ = json.Unmarshal(t.Params, &p)
		res = s.mtr(p)
	case "unlock":
		var p protocol.UnlockParams
		_ = json.Unmarshal(t.Params, &p)
		res = s.unlock(p)
	default:
		out.Status, out.Error = "failed", "演示节点不执行真实检测"
		return out
	}
	out.Result, _ = json.Marshal(res)
	return out
}

func (s *sim) mtr(p protocol.MTRParams) protocol.MTRResult {
	now := time.Now()
	hops := 6 + s.rnd.IntN(6)
	end, _ := s.latency(p.Host)
	res := protocol.MTRResult{Target: p.Host, Address: p.Host, Family: "ipv4", Reached: true, Started: now.Add(-20 * time.Second).UnixMilli(), Finished: now.UnixMilli()}
	cnt := max(p.Count, 1)
	for i := 1; i <= hops; i++ {
		h := protocol.MTRHop{Hop: i, Sent: cnt, Recv: cnt}
		if i == 3 && s.rnd.IntN(3) == 0 {
			h.Host, h.Recv, h.Loss = "*", 0, 100
			res.Hops = append(res.Hops, h)
			continue
		}
		v := math.Round((end*float64(i)/float64(hops)+s.rnd.Float64()*2)*100) / 100
		best, worst, sd := math.Round(v*0.95*100)/100, math.Round(v*1.1*100)/100, math.Round(v*0.03*100)/100
		h.Host = fmt.Sprintf("10.%d.%d.%d", i, s.rnd.IntN(255), 1+s.rnd.IntN(250))
		if i == hops {
			h.Host = p.Host
		}
		h.Last, h.Avg, h.Best, h.Worst, h.StdDev = &v, &v, &best, &worst, &sd
		res.Hops = append(res.Hops, h)
	}
	return res
}

func (s *sim) unlock(p protocol.UnlockParams) protocol.UnlockResult {
	want := map[string]bool{}
	for _, id := range p.Services {
		want[id] = true
	}
	region := map[string]string{"cn": "", "hk": "HK", "jp": "JP", "sg": "SG", "us": "US", "eu": "DE"}[s.n.Region]
	res := protocol.UnlockResult{Family: "ipv4", CheckedAt: time.Now().Unix()}
	for _, sv := range tasks.ServiceCatalog() {
		if len(want) > 0 && !want[sv.ID] {
			continue
		}
		h := fnv.New32a()
		h.Write([]byte(s.n.SID + sv.ID))
		switch {
		case region == "":
			sv.Status, sv.Reason = "blocked", "所在地区不提供服务"
		case h.Sum32()%5 == 0:
			sv.Status = "restricted"
		default:
			sv.Status, sv.Region = "unlocked", region
		}
		res.Services = append(res.Services, sv)
	}
	return res
}

func (s *sim) session(ctx context.Context, url string) error {
	dctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	c, _, err := websocket.Dial(dctx, url, &websocket.DialOptions{HTTPHeader: http.Header{"Authorization": {"Bearer " + s.n.APIKey}}})
	cancel()
	if err != nil {
		return err
	}
	defer c.CloseNow()
	c.SetReadLimit(4 << 20)
	var seq uint64
	var mu sync.Mutex
	send := func(t string, d any) error {
		mu.Lock()
		defer mu.Unlock()
		seq++
		raw, _ := json.Marshal(d)
		b, _ := json.Marshal(protocol.Envelope{T: t, Seq: seq, TS: time.Now().UnixMilli(), D: raw})
		wctx, wc := context.WithTimeout(ctx, 10*time.Second)
		defer wc()
		return c.Write(wctx, websocket.MessageText, b)
	}
	if err := send("hello", s.hello()); err != nil {
		return err
	}
	sctx, scancel := context.WithCancel(ctx)
	defer scancel()
	interval := make(chan int, 1)
	probes := make(chan protocol.ProbeConfig, 1)
	errc := make(chan error, 1)
	go func() {
		for {
			_, msg, err := c.Read(sctx)
			if err != nil {
				errc <- err
				return
			}
			var env protocol.Envelope
			if json.Unmarshal(msg, &env) != nil {
				continue
			}
			switch env.T {
			case "config":
				var cf protocol.Config
				if json.Unmarshal(env.D, &cf) == nil && cf.IntervalMs >= 1000 {
					select {
					case interval <- cf.IntervalMs:
					default:
					}
				}
			case "probes":
				var pc protocol.ProbeConfig
				if json.Unmarshal(env.D, &pc) == nil {
					select {
					case <-probes:
					default:
					}
					probes <- pc
				}
			case "probe_run":
				var pr protocol.ProbeRun
				if json.Unmarshal(env.D, &pr) == nil {
					go func() {
						_ = send("probe_run_result", protocol.ProbeRunResult{ReqID: pr.ReqID, Result: s.probeResult(pr.Task, pr.Count)})
					}()
				}
			case "task":
				var t protocol.AgentTask
				if json.Unmarshal(env.D, &t) == nil {
					go func() {
						time.Sleep(time.Duration(2+s.rnd.IntN(4)) * time.Second)
						_ = send("task_result", s.task(t))
					}()
				}
			case "ping":
				_ = send("pong", nil)
			}
		}
	}()
	go func() { // 网络质量：按面板下发的间隔每轮上报
		var pc protocol.ProbeConfig
		var tick <-chan time.Time
		var t *time.Ticker
		for {
			select {
			case <-sctx.Done():
				if t != nil {
					t.Stop()
				}
				return
			case pc = <-probes:
				if t != nil {
					t.Stop()
				}
				iv := max(pc.IntervalSec, 10)
				t = time.NewTicker(time.Duration(iv) * time.Second)
				tick = t.C
			case <-tick:
				if len(pc.Tasks) == 0 {
					continue
				}
				rep := protocol.ProbeReport{Round: time.Now().Unix()}
				for _, task := range pc.Tasks {
					rep.Results = append(rep.Results, s.probeResult(task, pc.Count))
				}
				_ = send("probe", rep)
			}
		}
	}()
	iv := 2000
	tk := time.NewTicker(time.Duration(iv) * time.Millisecond)
	defer tk.Stop()
	for {
		select {
		case <-ctx.Done():
			c.Close(websocket.StatusNormalClosure, "")
			return ctx.Err()
		case err := <-errc:
			return err
		case n := <-interval:
			iv = n
			tk.Reset(time.Duration(iv) * time.Millisecond)
		case <-tk.C:
			if err := send("stat", s.stat(iv)); err != nil {
				return err
			}
		}
	}
}
