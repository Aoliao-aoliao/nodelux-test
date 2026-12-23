package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"hash/fnv"
	"math"
	"math/rand/v2"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/coder/websocket"

	"nodelux/internal/protocol"
)

// fleet 一个进程里的全部模拟探针和它们的统计。
type fleet struct {
	url   string
	list  []*sim
	t0    time.Time
	fixed int64 // 面板下发之前用的上报间隔（毫秒）

	connected, dials, dialErr, drops, stats, probes, sendErr, rejected atomic.Int64

	mu       sync.Mutex
	rtt      []time.Duration // 心跳来回：包括面板处理完这条连接前面排队消息的时间
	reasons  map[string]int
	fullAt   time.Time // 最近一次全部连上的时刻
	lastDown time.Time
}

type sim struct {
	f    *fleet
	n    node
	rnd  *rand.Rand
	idx  int
	off  atomic.Bool // 控制口让它离线
	kick atomic.Pointer[context.CancelFunc]

	cpu, mem, in, out float64
	totIn, totOut     uint64
	boot              time.Time
}

func newSim(f *fleet, i int, n node) *sim {
	h := fnv.New64a()
	h.Write([]byte(n.SID))
	r := rand.New(rand.NewPCG(h.Sum64(), 7))
	return &sim{f: f, n: n, idx: i, rnd: r, cpu: 0.05 + r.Float64()*0.4, mem: 0.2 + r.Float64()*0.5, in: 1e5 + r.Float64()*3e6, out: 1e5 + r.Float64()*1e6,
		boot: time.Now().Add(-time.Duration(10+r.IntN(200)) * 24 * time.Hour), totIn: uint64(r.Int64N(5e12)), totOut: uint64(r.Int64N(2e12))}
}

func (s *sim) walk(v, step, lo, hi float64) float64 {
	return math.Max(lo, math.Min(hi, v+(s.rnd.Float64()*2-1)*step))
}

func r3(v float64) float64 { return math.Round(v*1000) / 1000 }

// stat 一次采样，字段和 Linux 上的真探针一样全（消息大小要接近真实）。
func (s *sim) stat(sec float64) protocol.Stat {
	s.cpu, s.mem = s.walk(s.cpu, 0.05, 0.01, 0.98), s.walk(s.mem, 0.01, 0.05, 0.95)
	s.in, s.out = s.walk(s.in, 4e5, 1e3, 2e7), s.walk(s.out, 2e5, 1e3, 1e7)
	s.totIn += uint64(s.in * sec)
	s.totOut += uint64(s.out * sec)
	single := make([]float64, s.n.Cores)
	for i := range single {
		single[i] = r3(s.walk(s.cpu, 0.1, 0, 1))
	}
	memTotal, diskTotal := uint64(s.n.Cores)<<30, uint64(s.n.Cores)*40<<30
	used, dUsed := uint64(float64(memTotal)*s.mem), uint64(float64(diskTotal)*0.42)
	load := s.cpu * float64(s.n.Cores)
	now := time.Now()
	up := uint64(now.Sub(s.boot).Seconds())
	inode := &protocol.Inodes{Total: 5242880, Used: 412345, Free: 4830535, UsedPercent: 7.864856}
	root := protocol.DiskItem{Device: "/dev/vda1", Mount: "/", FSType: "ext4", Used: dUsed, Total: diskTotal, Free: diskTotal - dUsed, Percent: 42.1234567, Inodes: inode}
	efi := protocol.DiskItem{Device: "/dev/vda15", Mount: "/boot/efi", FSType: "vfat", Used: 6186496, Total: 109422592, Free: 103236096, Percent: 5.6537721}
	show := func(i int, d protocol.DiskItem) protocol.DiskDisplay {
		x := protocol.DiskDisplay{Device: d.Device, Mount: d.Mount, FSType: d.FSType, Total: d.Total, Used: d.Used, Free: d.Free, Available: d.Free, Percent: d.Percent, Idx: i, Raw: &d}
		if d.Inodes != nil {
			x.Inodes = d.Inodes
		}
		return x
	}
	psi := func() *protocol.Pressure {
		return &protocol.Pressure{State: "supported", SomeAvg10: r3(s.rnd.Float64()), SomeAvg60: 0.21, SomeAvg300: 0.13, SomeTotal: up * 1131, FullAvg10: 0.02, FullAvg60: 0.01, FullTotal: up * 77}
	}
	procs := make([]protocol.Process, 5)
	for i := range procs {
		procs[i] = protocol.Process{Name: []string{"nginx", "mysqld", "node", "dockerd", "sshd"}[i], PID: int32(700 + i*311), CPUPct: r3(s.cpu * 20 / float64(i+1)), MemPct: 3.21}
	}
	io := protocol.DiskIODelta{Read: uint64(s.rnd.IntN(200000)), Write: uint64(s.rnd.IntN(900000)), ReadIOPS: 3.5, WriteIOPS: 21.5, IOPS: 25, AwaitMs: r3(s.rnd.Float64() * 3)}
	ioTot := protocol.DiskIOTotal{ReadBytes: up * 40000, WriteBytes: up * 400000, ReadCount: up * 3, WriteCount: up * 20, ReadTimeMs: up * 2, WriteTimeMs: up * 9}
	eth := protocol.NetDevice{Delta: protocol.InOut{In: uint64(s.in), Out: uint64(s.out)}, Total: protocol.InOut{In: s.totIn, Out: s.totOut}}
	dk := protocol.NetDevice{Total: protocol.InOut{In: 120034, Out: 998877}}
	mv := protocol.MemInfo{Used: used, Total: memTotal, UsedPercent: r3(s.mem * 100), Available: memTotal - used}
	return protocol.Stat{
		CPU:  protocol.CPU{Multi: r3(s.cpu), Single: single, Model: "Intel(R) Xeon(R) Gold 6248R CPU @ 3.00GHz", Cores: s.n.Cores, CoresLogical: s.n.Cores},
		Load: [3]float64{r3(load), r3(load * .9), r3(load * .8)},
		Mem:  protocol.Mem{Virtual: mv, Swap: protocol.MemInfo{Used: 52428800, Total: 1073741824, UsedPercent: 4.88, Available: 1021313024}},
		Net: protocol.Net{Delta: eth.Delta, Total: eth.Total, Connections: protocol.Connections{TCPTotal: 40 + s.rnd.IntN(60), TCPEstablished: 12 + s.rnd.IntN(30), TCPListen: 9, UDPTotal: 6},
			Devices: map[string]protocol.NetDevice{"eth0": eth, "docker0": dk}, DeviceSelection: &protocol.DeviceSelection{Source: "auto", Selected: "eth0"}},
		Host: protocol.Host{Hostname: s.n.Name, Uptime: up, BootTime: uint64(s.boot.Unix()), Procs: 131, OS: "linux", Platform: "debian", PlatformFamily: "debian",
			PlatformVersion: "12.7", KernelVersion: "6.1.0-28-amd64", KernelArch: "x86_64", VirtualizationSystem: "kvm", VirtualizationRole: "guest"},
		Uptime: up, Disk: &protocol.DiskBasic{Used: dUsed, Total: diskTotal, Free: diskTotal - dUsed, UsedPercent: 42.12, Inodes: inode},
		Disks: []protocol.DiskItem{root, efi}, DisksDisplay: []protocol.DiskDisplay{show(0, root), show(1, efi)}, DisksOther: []protocol.DiskDisplay{},
		DiskSummary: &protocol.DiskSummary{Total: diskTotal, Used: dUsed, Free: diskTotal - dUsed, UsedPercent: 42.12, Source: "aggregate_disks"},
		FullestDisk: &protocol.FullestDisk{Mount: "/", Percent: 42.12, Used: dUsed, Total: diskTotal, Free: diskTotal - dUsed, MountID: hashHex(s.n.SID) + hashHex("m")},
		DiskIO:      &protocol.DiskIO{Delta: io, Total: ioTot, Devices: map[string]protocol.DiskIODevice{"vda": {Delta: io, Total: ioTot}}},
		Diagnostics: &protocol.Diagnostics{
			LoadStatus: &protocol.LoadStatus{CPU: protocol.LoadItem{State: "supported", Label: "load1", Value: r3(load), Detail: fmt.Sprintf("Load Avg: %.2f, %.2f, %.2f", load, load*.9, load*.8)},
				IO: &protocol.LoadItem{State: "supported", Label: "await", Unit: "ms", Value: io.AwaitMs}, Memory: &protocol.LoadItem{State: "supported", Label: "used", Unit: "%", Value: mv.UsedPercent}},
			TemperatureSensors: &protocol.TempSensors{State: "unavailable", Message: "temperature sensors not found", Items: []protocol.TempSensor{}},
			TCPRetrans:         &protocol.TCPRetrans{State: "supported", RatePct: 0.42, RetransmitSegs: 88123, OutSegs: 20812345},
			TopProcesses:       &protocol.TopProcesses{State: "supported", Items: procs},
			FanSensors:         &protocol.SensorState{Items: []any{}, State: "unavailable", Message: "fan sensors not found"},
			GPU:                &protocol.SensorState{Items: []any{}, State: "unsupported", Message: "nvidia-smi is not available"},
			Pressure:           map[string]*protocol.Pressure{"cpu": psi(), "io": psi(), "memory": psi()}},
		ObservedAt: now.UnixMilli(), Version: "nodelux-agent-v" + protocol.Version, Capabilities: []string{"load_status", "proc_top5", "tcp_retran", "psi"},
	}
}

// probe 一个目标一轮的结果：延迟按节点和目标固定，晚高峰和随机抖动，偶尔丢包。
func (s *sim) probe(t protocol.ProbeTask, count int) protocol.ProbeResult {
	h := fnv.New32a()
	h.Write([]byte(s.n.SID + "|" + t.ID))
	base := 20 + float64(h.Sum32()%180)
	r := protocol.ProbeResult{ID: t.ID, At: time.Now().Unix(), Sent: max(count, 1), Address: t.Host}
	if t.Type == "http" {
		r.Sent = 1
	}
	r.Recv = r.Sent
	switch x := s.rnd.Float64(); {
	case x < 0.002:
		r.Recv = 0
	case x < 0.02 && r.Sent > 1:
		r.Recv--
	}
	if r.Recv == 0 {
		r.FailureKind, r.Error = "timeout", "连接超时"
		return r
	}
	a := math.Round(base*(1+s.rnd.Float64()*0.1)*100) / 100
	lo, hi := math.Round(a*0.93*100)/100, math.Round(a*1.2*100)/100
	r.Avg, r.Min, r.Max = &a, &lo, &hi
	if t.Type == "http" {
		r.StatusCode = 200
	}
	return r
}

func (s *sim) hello() protocol.Hello {
	no := false
	return protocol.Hello{Version: protocol.Version, Hostname: s.n.Name, MachineID: "load-" + s.n.SID, OS: "linux", Arch: "amd64", Platform: "debian", PlatformVersion: "12.7",
		Kernel: "6.1.0-28-amd64", Virtualization: "kvm", CPUModel: "Intel(R) Xeon(R) Gold 6248R CPU @ 3.00GHz", CPUCores: s.n.Cores, IPv4: s.n.IPv4, Panel: strings.TrimSuffix("http"+strings.TrimPrefix(s.f.url, "ws"), "/api/agent/ws"),
		Features: []string{protocol.FeatureUpgrade, protocol.FeaturePanelSwitch, protocol.FeatureDiag, protocol.FeaturePassive, protocol.FeatureExec}, AllowExec: &no}
}

func (f *fleet) reason(err error) {
	k := "其它"
	var ce websocket.CloseError
	switch {
	case errors.As(err, &ce):
		k = fmt.Sprintf("关闭码 %d %s", ce.Code, ce.Reason)
	case strings.Contains(err.Error(), "refused"):
		k = "连接被拒绝"
	case strings.Contains(err.Error(), "deadline") || strings.Contains(err.Error(), "timeout"):
		k = "超时"
	case strings.Contains(err.Error(), "status code"):
		k = err.Error()[max(0, len(err.Error())-40):]
	case strings.Contains(err.Error(), "EOF") || strings.Contains(err.Error(), "reset"):
		k = "对方断开"
	}
	f.mu.Lock()
	f.reasons[k]++
	f.mu.Unlock()
}

// session 一次连接：和真探针同样的首包、上报、心跳、超时。
func (s *sim) session(ctx context.Context) error {
	f := s.f
	f.dials.Add(1)
	dctx, dc := context.WithTimeout(ctx, 15*time.Second)
	c, resp, err := websocket.Dial(dctx, f.url, &websocket.DialOptions{HTTPHeader: http.Header{"Authorization": {"Bearer " + s.n.Key}}})
	dc()
	if err != nil {
		f.dialErr.Add(1)
		if resp != nil && resp.StatusCode >= 400 {
			f.rejected.Add(1)
		}
		return err
	}
	defer c.CloseNow()
	c.SetReadLimit(4 << 20)
	sctx, stop := context.WithCancel(ctx)
	defer stop()
	s.kick.Store(&stop)
	var wmu sync.Mutex
	var seq uint64
	send := func(t string, d any) error {
		raw, _ := json.Marshal(d)
		wmu.Lock()
		defer wmu.Unlock()
		seq++
		b, _ := json.Marshal(protocol.Envelope{T: t, Seq: seq, TS: time.Now().UnixMilli(), D: raw})
		wctx, wc := context.WithTimeout(sctx, 10*time.Second)
		defer wc()
		err := c.Write(wctx, websocket.MessageText, b)
		if err != nil {
			f.sendErr.Add(1)
		}
		return err
	}
	if err := send("hello", s.hello()); err != nil {
		return err
	}
	if int(f.connected.Add(1)) == len(f.list) {
		f.mu.Lock()
		f.fullAt = time.Now()
		f.mu.Unlock()
	}
	defer func() {
		f.connected.Add(-1)
		f.drops.Add(1)
		f.mu.Lock()
		f.lastDown = time.Now()
		f.mu.Unlock()
	}()
	interval, probeCfg, errc := make(chan int, 4), make(chan protocol.ProbeConfig, 4), make(chan error, 1)
	var pingAt atomic.Int64
	go func() {
		for {
			rctx, rc := context.WithTimeout(sctx, 100*time.Second) // 真探针：100 秒没收到面板的消息就重连
			_, msg, err := c.Read(rctx)
			rc()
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
				if json.Unmarshal(env.D, &cf) == nil && cf.IntervalMs > 0 {
					interval <- cf.IntervalMs
				}
			case "probes":
				var pc protocol.ProbeConfig
				if json.Unmarshal(env.D, &pc) == nil {
					probeCfg <- pc
				}
			case "pong":
				if at := pingAt.Swap(0); at > 0 {
					f.mu.Lock()
					f.rtt = append(f.rtt, time.Duration(time.Now().UnixNano()-at))
					f.mu.Unlock()
				}
			case "ping":
				_ = send("pong", nil)
			case "task":
				var t protocol.AgentTask
				if json.Unmarshal(env.D, &t) == nil {
					go func() { _ = send("task_result", s.task(t)) }()
				}
			}
		}
	}()
	go func() { // 每轮探测：整分钟对齐，一轮要几秒
		var pc protocol.ProbeConfig
		for {
			iv := time.Duration(max(pc.IntervalSec, 10)) * time.Second
			wait := time.Until(time.Now().Truncate(iv).Add(iv)) + time.Duration(2500+s.rnd.IntN(4000))*time.Millisecond
			select {
			case <-sctx.Done():
				return
			case pc = <-probeCfg:
				continue
			case <-time.After(wait):
			}
			if len(pc.Tasks) == 0 {
				continue
			}
			rep := protocol.ProbeReport{Round: time.Now().Truncate(iv).Unix()}
			for _, t := range pc.Tasks {
				rep.Results = append(rep.Results, s.probe(t, pc.Count))
			}
			if send("probe", rep) == nil {
				f.probes.Add(1)
			}
		}
	}()
	iv := f.fixed
	tk := time.NewTicker(time.Duration(iv) * time.Millisecond)
	defer tk.Stop()
	ping := time.NewTicker(30 * time.Second)
	defer ping.Stop()
	first := time.After(time.Duration(s.idx*37%1000) * time.Millisecond)
	push := func() error {
		if err := send("stat", s.stat(float64(iv)/1000)); err != nil {
			return err
		}
		f.stats.Add(1)
		return nil
	}
	for {
		select {
		case <-sctx.Done():
			return errors.New("被控制口断开")
		case err := <-errc:
			return err
		case n := <-interval:
			iv = int64(n)
			tk.Reset(time.Duration(iv) * time.Millisecond)
		case <-ping.C:
			if pingAt.CompareAndSwap(0, time.Now().UnixNano()) {
				if err := send("ping", nil); err != nil {
					return err
				}
			}
		case <-first:
			if err := push(); err != nil {
				return err
			}
		case <-tk.C:
			if err := push(); err != nil {
				return err
			}
		}
	}
}

func (s *sim) task(t protocol.AgentTask) protocol.AgentTaskResult {
	out := protocol.AgentTaskResult{ID: t.ID, Status: "done"}
	if t.Kind != "mtr" {
		out.Status, out.Error = "failed", "模拟节点不执行"
		return out
	}
	var p protocol.MTRParams
	_ = json.Unmarshal(t.Params, &p)
	now := time.Now()
	res := protocol.MTRResult{Target: p.Host, Address: p.Host, Family: "ipv4", Reached: true, Started: now.Add(-10 * time.Second).UnixMilli(), Finished: now.UnixMilli()}
	for i := 1; i <= 10; i++ {
		v := float64(i) * 7.3
		h := protocol.MTRHop{Hop: i, Host: fmt.Sprintf("11.%d.%d.%d", i, s.idx%250, i*3), Sent: 10, Recv: 10, Last: &v, Avg: &v, Best: &v, Worst: &v, StdDev: &v}
		if i == 10 {
			h.Host = p.Host
		}
		res.Hops = append(res.Hops, h)
	}
	out.Result, _ = json.Marshal(res)
	return out
}

// run 一直保持连接；断开后和真探针一样退避重连。
func (s *sim) run(ctx context.Context, delay time.Duration) {
	select {
	case <-ctx.Done():
		return
	case <-time.After(delay):
	}
	backoff := time.Second
	for ctx.Err() == nil {
		if s.off.Load() {
			time.Sleep(300 * time.Millisecond)
			backoff = time.Second
			continue
		}
		start := time.Now()
		err := s.session(ctx)
		if ctx.Err() != nil {
			return
		}
		if err != nil && !s.off.Load() {
			s.f.reason(err)
		}
		if time.Since(start) > time.Minute {
			backoff = time.Second
		}
		wait := backoff/2 + time.Duration(rand.Int64N(int64(backoff)))
		for end := time.Now().Add(wait); time.Now().Before(end) && !s.off.Load() && ctx.Err() == nil; {
			time.Sleep(min(200*time.Millisecond, time.Until(end)))
		}
		backoff = min(backoff*2, 60*time.Second)
	}
}

func (f *fleet) status(reset bool) map[string]any {
	f.mu.Lock()
	defer f.mu.Unlock()
	mx := time.Duration(0)
	for _, d := range f.rtt {
		mx = max(mx, d)
	}
	out := map[string]any{"总数": len(f.list), "在线": f.connected.Load(), "拨号": f.dials.Load(), "拨号失败": f.dialErr.Load(), "被拒绝": f.rejected.Load(), "断开": f.drops.Load(),
		"上报": f.stats.Load(), "探测轮": f.probes.Load(), "发送失败": f.sendErr.Load(), "心跳次数": len(f.rtt), "心跳p50": pct(f.rtt, .5), "心跳p95": pct(f.rtt, .95), "心跳最慢": float64(mx.Milliseconds()), "断开原因": f.reasons}
	if !f.fullAt.IsZero() {
		out["全部连上"] = f.fullAt.Unix()
	}
	if reset {
		f.rtt, f.reasons = nil, map[string]int{}
		for _, c := range []*atomic.Int64{&f.dials, &f.dialErr, &f.rejected, &f.drops, &f.stats, &f.probes, &f.sendErr} {
			c.Store(0)
		}
	}
	return out
}

func agents(args []string) {
	fs := flag.NewFlagSet("agents", flag.ExitOnError)
	panel := fs.String("panel", "http://127.0.0.1:18200", "面板地址")
	file := fs.String("nodes", "nodes.json", "节点清单")
	ctl := fs.String("ctl", "127.0.0.1:18210", "控制口")
	ramp := fs.Duration("ramp", 10*time.Second, "多长时间内陆续连上")
	first := fs.Int64("interval", 2000, "面板下发之前的上报间隔（毫秒）")
	_ = fs.Parse(args)
	list := readNodes(*file)
	f := &fleet{url: "ws" + strings.TrimPrefix(strings.TrimRight(*panel, "/"), "http") + "/api/agent/ws", t0: time.Now(), fixed: *first, reasons: map[string]int{}}
	for i, n := range list {
		f.list = append(f.list, newSim(f, i, n))
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	for i, s := range f.list {
		go s.run(ctx, *ramp*time.Duration(i)/time.Duration(len(f.list)))
	}
	num := func(r *http.Request, k string, def int) int {
		if v, err := strconv.Atoi(r.URL.Query().Get(k)); err == nil {
			return v
		}
		return def
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/status", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(f.status(r.URL.Query().Get("reset") == "1"))
	})
	// /down?from=0&n=100 让一批节点断开并保持离线；/up 恢复；/flap?n=50&sec=20 断开一会儿再连
	set := func(from, n int, off bool) {
		for i := from; i < min(from+n, len(f.list)); i++ {
			f.list[i].off.Store(off)
			if k := f.list[i].kick.Load(); off && k != nil {
				(*k)()
			}
		}
	}
	mux.HandleFunc("/down", func(w http.ResponseWriter, r *http.Request) {
		set(num(r, "from", 0), num(r, "n", len(f.list)), true)
		fmt.Fprintln(w, "ok")
	})
	mux.HandleFunc("/up", func(w http.ResponseWriter, r *http.Request) {
		set(num(r, "from", 0), num(r, "n", len(f.list)), false)
		fmt.Fprintln(w, "ok")
	})
	mux.HandleFunc("/flap", func(w http.ResponseWriter, r *http.Request) {
		from, n, sec := num(r, "from", 0), num(r, "n", len(f.list)), num(r, "sec", 20)
		set(from, n, true)
		time.AfterFunc(time.Duration(sec)*time.Second, func() { set(from, n, false) })
		fmt.Fprintln(w, "ok")
	})
	go func() { must(http.ListenAndServe(*ctl, mux)) }()
	fmt.Printf("模拟 %d 台探针 → %s\n", len(f.list), f.url)
	<-ctx.Done()
	time.Sleep(200 * time.Millisecond)
}
