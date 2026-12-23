// Package collector 采集本机指标，输出与前端一致的 protocol.Stat。
package collector

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"math"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/shirou/gopsutil/v4/cpu"
	"github.com/shirou/gopsutil/v4/disk"
	"github.com/shirou/gopsutil/v4/host"
	"github.com/shirou/gopsutil/v4/load"
	"github.com/shirou/gopsutil/v4/mem"
	gnet "github.com/shirou/gopsutil/v4/net"
	"github.com/shirou/gopsutil/v4/process"
	"github.com/shirou/gopsutil/v4/sensors"

	"nodelux/internal/protocol"
)

type Collector struct {
	cpuModel   string
	cores      int
	coresLog   int
	lastNetAt  time.Time
	conns      protocol.Connections
	connsAt    time.Time
	disk       *protocol.DiskSummary
	fullest    *protocol.FullestDisk
	diskList   []protocol.DiskItem
	diskAt     time.Time
	lastIO     [2]uint64
	lastIOAt   time.Time
	temps      []protocol.TempSensor
	tempsAt    time.Time
	hostname   string
	lastIOOps  uint64
	lastIOTime uint64
	ioPrev     map[string]disk.IOCountersStat
	devPrev    map[string]protocol.InOut
	retrans    *protocol.TCPRetrans
	retransAt  time.Time
	lastSegs   [2]uint64
	procs      *protocol.TopProcesses
	procsAt    time.Time
	procCPU    map[int32]float64
	procCPUAt  time.Time

	hostInfo host.InfoStat // 系统名、内核等不常变的信息
	hostAt   time.Time
	uplinks  map[string]bool // 自动模式下计入流量的网卡
	uplinkAt time.Time
	uplinkOf string
	netTot   protocol.InOut // 上次读到的合计、计入的网卡和选择方式
	netSel   []string
	netSrc   string

	mu        sync.Mutex // 被动模式新旧连接交替时可能同时采集
	devMu     sync.Mutex
	manualDev []string // 主控下发的手动网卡列表
}

// SetDevices 设置手动计入流量的网卡（空表示自动）。
func (c *Collector) SetDevices(devs []string) {
	c.devMu.Lock()
	c.manualDev = append([]string(nil), devs...)
	c.devMu.Unlock()
}

func New() *Collector {
	c := &Collector{netSrc: "auto"}
	c.cpuModel = cpuModel()
	c.cores, _ = cpu.Counts(false)
	c.coresLog, _ = cpu.Counts(true)
	if c.cores == 0 {
		c.cores = c.coresLog
	}
	_, _ = cpu.Percent(0, true) // 预热，下次调用才有差值
	return c
}

// cpuModel CPU 型号。MIPS 路由器的 /proc/cpuinfo 里没有「model name」，用芯片名（system type）。
func cpuModel() string {
	if infos, err := cpu.Info(); err == nil && len(infos) > 0 {
		if m := strings.TrimSpace(infos[0].ModelName); m != "" {
			return m
		}
	}
	b, _ := os.ReadFile("/proc/cpuinfo")
	return chipName(string(b))
}

// chipName 从 /proc/cpuinfo 里找芯片名，按有用程度依次看这几项。
func chipName(info string) string {
	for _, key := range []string{"system type", "Hardware", "cpu model"} {
		for _, l := range strings.Split(info, "\n") {
			if k, v, ok := strings.Cut(l, ":"); ok && strings.TrimSpace(k) == key && strings.TrimSpace(v) != "" {
				return strings.TrimSpace(v)
			}
		}
	}
	return ""
}

// 读网卡和硬盘的累计值，测试时换成假数据。
var (
	netCounters  = func() ([]gnet.IOCountersStat, error) { return gnet.IOCounters(true) }
	diskCounters = func() (map[string]disk.IOCountersStat, error) { return disk.IOCounters() }
)

// 虚拟网卡和隧道不计入流量，避免重复统计（面板的 skipIfaceName 要跟着改）。
func skipIface(name string) bool {
	for _, p := range []string{"lo", "docker", "veth", "br-", "virbr", "vnet", "tun", "tap", "cni", "flannel", "cali", "kube", "ifb", "wg", "zt",
		"utun", "warp", "CloudflareWARP", "tailscale", "Tailscale", "sit", "gre", "ip6tnl", "he-ipv6"} {
		if strings.HasPrefix(name, p) {
			return true
		}
	}
	return false
}

// autoIfaces 自动模式下该算哪些网卡，30 秒重新看一次（网卡增减时立即重新看）。
func (c *Collector) autoIfaces(list []gnet.IOCountersStat, now time.Time) map[string]bool {
	var names []string
	for _, n := range list {
		if n.Name != "lo" && !skipIface(n.Name) {
			names = append(names, n.Name)
		}
	}
	if runtime.GOOS == "darwin" || runtime.GOOS == "freebsd" {
		names = dropStacked(names)
	}
	sort.Strings(names)
	key := strings.Join(names, ",")
	if c.uplinks == nil || key != c.uplinkOf || now.Sub(c.uplinkAt) > 30*time.Second {
		c.uplinks, c.uplinkOf, c.uplinkAt = pickIfaces("/sys/class/net", names), key, now
	}
	return c.uplinks
}

// dropStacked macOS 和 FreeBSD 没有 /sys 能看网卡之间的关系，按名字去掉叠在物理网卡上面的（网桥、聚合、VLAN、虚拟机用的），
// 不然同一份流量会算两遍。全是这类网卡时（FreeBSD 的 jail 里只有 epair）不去掉。
func dropStacked(names []string) []string {
	out := slices.DeleteFunc(slices.Clone(names), func(n string) bool {
		if strings.Contains(n, ".") { // em0.100 这样的 VLAN
			return true
		}
		return slices.ContainsFunc([]string{"bridge", "lagg", "bond", "vlan", "epair", "vmenet", "feth"}, func(p string) bool { return strings.HasPrefix(n, p) })
	})
	if len(out) == 0 {
		return names
	}
	return out
}

// pickIfaces 去掉叠在别的网卡上面的网卡（网桥、绑定、VLAN 等），同一份流量只算一次。
// 有物理网卡时只算物理网卡；没有的（容器等）去掉叠加的，其余都算。
func pickIfaces(root string, names []string) map[string]bool {
	exists := func(p ...string) bool {
		_, err := os.Stat(filepath.Join(append([]string{root}, p...)...))
		return err == nil
	}
	master := func(n string) string {
		p, err := os.Readlink(filepath.Join(root, n, "master"))
		if err != nil {
			return ""
		}
		return filepath.Base(p)
	}
	lowers := func(n string) (out []string) {
		es, _ := os.ReadDir(filepath.Join(root, n))
		for _, e := range es {
			if l, ok := strings.CutPrefix(e.Name(), "lower_"); ok {
				out = append(out, l)
			}
		}
		return out
	}
	phys, rest := map[string]bool{}, map[string]bool{}
	in := map[string]bool{}
	for _, n := range names {
		in[n] = true
	}
	for _, n := range names {
		stacked, inList := false, false
		for _, l := range lowers(n) {
			stacked = stacked || master(l) != n // 下层归自己管的（云主机的加速网卡）不算叠加，自己的计数已包含下层
			inList = inList || in[l]
		}
		if !inList {
			rest[n] = true
		}
		if exists(n, "device") && !stacked {
			if m := master(n); m == "" || !exists(m, "device") { // 归另一块物理网卡管的，流量已算在那块上
				phys[n] = true
			}
		}
	}
	if len(phys) > 0 {
		return phys
	}
	return rest
}

// netTotals 计入流量的网卡合计，同时返回每块网卡（不含 lo）的累计与速率、计入的网卡、选择方式。
func (c *Collector) netTotals(sec float64, now time.Time) (protocol.InOut, map[string]protocol.NetDevice, []string, string) {
	var t protocol.InOut
	list, err := netCounters()
	if err != nil { // 这次没读到：沿用上次的累计，速度按 0。报 0 的话，面板会以为计数器清零了，把开机以来的流量重算一遍
		devs := make(map[string]protocol.NetDevice, len(c.devPrev))
		for n, v := range c.devPrev {
			devs[n] = protocol.NetDevice{Total: v}
		}
		return c.netTot, devs, c.netSel, c.netSrc
	}
	c.lastNetAt = now
	c.devMu.Lock()
	manual := map[string]bool{}
	for _, d := range c.manualDev {
		manual[d] = true
	}
	wanted := len(c.manualDev) > 0
	c.devMu.Unlock()
	if len(manual) > 0 { // 手动列表里一个都不存在时退回自动
		hit := false
		for _, n := range list {
			if manual[n.Name] {
				hit = true
				break
			}
		}
		if !hit {
			manual = nil
		}
	}
	source := "auto"
	if len(manual) > 0 {
		source = "manual"
	} else if wanted {
		source = "auto-fallback"
	}
	auto := c.autoIfaces(list, now)
	devs := map[string]protocol.NetDevice{}
	var counted []string
	prev := c.devPrev
	c.devPrev = map[string]protocol.InOut{}
	for _, n := range list {
		if n.Name == "lo" {
			continue
		}
		cur := protocol.InOut{In: n.BytesRecv, Out: n.BytesSent}
		d := protocol.NetDevice{Total: cur}
		if p, ok := prev[n.Name]; ok && sec > 0 && cur.In >= p.In && cur.Out >= p.Out {
			d.Delta = protocol.InOut{In: uint64(float64(cur.In-p.In) / sec), Out: uint64(float64(cur.Out-p.Out) / sec)}
		}
		c.devPrev[n.Name] = cur
		devs[n.Name] = d
		if len(manual) > 0 {
			if !manual[n.Name] {
				continue
			}
		} else if !auto[n.Name] {
			continue
		}
		counted = append(counted, n.Name)
		t.In += n.BytesRecv
		t.Out += n.BytesSent
	}
	c.netTot, c.netSel, c.netSrc = t, counted, source
	return t, devs, counted, source
}

// tcpRetrans TCP 重传率（Linux /proc/net/snmp），10 秒算一次。
func (c *Collector) tcpRetrans(now time.Time) *protocol.TCPRetrans {
	if c.retrans != nil && now.Sub(c.retransAt) < 10*time.Second {
		return c.retrans
	}
	st, err := gnet.ProtoCounters([]string{"tcp"})
	if err != nil || len(st) == 0 {
		return &protocol.TCPRetrans{State: "unsupported"}
	}
	out, re := uint64(st[0].Stats["OutSegs"]), uint64(st[0].Stats["RetransSegs"])
	r := &protocol.TCPRetrans{State: "supported", RetransmitSegs: re, OutSegs: out}
	if !c.retransAt.IsZero() && out > c.lastSegs[0] && re >= c.lastSegs[1] {
		r.RatePct = float64(re-c.lastSegs[1]) / float64(out-c.lastSegs[0]) * 100
	} else if out > 0 {
		r.RatePct = float64(re) / float64(out) * 100
	}
	c.lastSegs, c.retransAt, c.retrans = [2]uint64{out, re}, now, r
	return r
}

// topProcesses 按 CPU 排前 5 的进程，15 秒刷新一次（遍历进程比较耗资源）。
func (c *Collector) topProcesses(now time.Time) *protocol.TopProcesses {
	if c.procs != nil && now.Sub(c.procsAt) < 15*time.Second {
		return c.procs
	}
	ps, err := process.Processes()
	if err != nil {
		return &protocol.TopProcesses{State: "unsupported"}
	}
	wall := now.Sub(c.procCPUAt).Seconds()
	prev := c.procCPU
	c.procCPU = make(map[int32]float64, len(ps))
	items := make([]protocol.Process, 0, len(ps))
	for _, p := range ps {
		t, err := p.Times()
		if err != nil {
			continue
		}
		total := t.User + t.System
		c.procCPU[p.Pid] = total
		cpuPct := 0.0
		if old, ok := prev[p.Pid]; ok && wall > 0 && total >= old {
			cpuPct = (total - old) / wall * 100
		}
		items = append(items, protocol.Process{PID: p.Pid, CPUPct: cpuPct})
	}
	c.procCPUAt = now
	sort.Slice(items, func(i, j int) bool { return items[i].CPUPct > items[j].CPUPct })
	if len(items) > 5 {
		items = items[:5]
	}
	for i := range items {
		p, err := process.NewProcess(items[i].PID)
		if err != nil {
			continue
		}
		items[i].Name, _ = p.Name()
		if m, err := p.MemoryPercent(); err == nil {
			items[i].MemPct = float64(m)
		}
		items[i].CPUPct = math.Round(items[i].CPUPct*100) / 100
		items[i].MemPct = math.Round(items[i].MemPct*100) / 100
	}
	c.procs, c.procsAt = &protocol.TopProcesses{State: "supported", Items: items}, now
	return c.procs
}

func (c *Collector) connections(now time.Time) protocol.Connections {
	if now.Sub(c.connsAt) < 10*time.Second {
		return c.conns
	}
	c.connsAt = now
	if r, ok := netstatConns(); ok {
		c.conns = r
		return r
	}
	var r protocol.Connections
	if tcp, err := gnet.Connections("tcp"); err == nil {
		r.TCPTotal = len(tcp)
		for _, x := range tcp {
			switch x.Status {
			case "ESTABLISHED":
				r.TCPEstablished++
			case "LISTEN":
				r.TCPListen++
			}
		}
	}
	if udp, err := gnet.Connections("udp"); err == nil {
		r.UDPTotal = len(udp)
	}
	c.conns = r
	return r
}

// netstatConns macOS 和 FreeBSD 用系统自带的 netstat 数连接：lsof 只列得出查得到进程的（普通用户只有自己的），FreeBSD 还不自带。
func netstatConns() (r protocol.Connections, ok bool) {
	if runtime.GOOS != "darwin" && runtime.GOOS != "freebsd" {
		return r, false
	}
	list := func(proto string) (string, bool) {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		out, err := exec.CommandContext(ctx, "netstat", "-an", "-p", proto).Output()
		return string(out), err == nil
	}
	tcp, ok1 := list("tcp")
	udp, ok2 := list("udp")
	if !ok1 || !ok2 {
		return r, false
	}
	r.TCPTotal, r.TCPEstablished, r.TCPListen = countNetstat(tcp, "tcp")
	r.UDPTotal, _, _ = countNetstat(udp, "udp")
	return r, true
}

// countNetstat 数 netstat -an 输出里某种协议的连接：总数、已建立、监听。
func countNetstat(out, proto string) (total, established, listen int) {
	for _, l := range strings.Split(out, "\n") {
		f := strings.Fields(l) // tcp4  0  0  本机地址  对方地址  状态
		if len(f) < 5 || !strings.HasPrefix(f[0], proto) {
			continue
		}
		total++
		if slices.Contains(f[5:], "ESTABLISHED") {
			established++
		} else if slices.Contains(f[5:], "LISTEN") {
			listen++
		}
	}
	return
}

// 虚拟文件系统、光盘和只读镜像不算硬盘（它们一直显示 100%）；nullfs 是 FreeBSD 上把已有目录再挂一次（jail 常用），算进来就重复了。
var skipFS = map[string]bool{"tmpfs": true, "devtmpfs": true, "overlay": true, "squashfs": true, "iso9660": true, "nsfs": true, "autofs": true,
	"devfs": true, "fdescfs": true, "procfs": true, "linprocfs": true, "linsysfs": true, "cdfs": true, "cd9660": true, "udf": true, "erofs": true, "nullfs": true, "unionfs": true}

// skipPart 不算硬盘的挂载点。macOS 上除系统盘外的只读卷是安装镜像之类的，也不算。
func skipPart(goos string, p disk.PartitionStat) bool {
	return skipFS[strings.ToLower(p.Fstype)] || strings.HasPrefix(p.Mountpoint, "/snap") ||
		goos == "darwin" && p.Mountpoint != "/" && slices.Contains(p.Opts, "ro")
}

// withRoot 一个能算的分区都没有时（OpenVZ、OpenWrt 的系统盘不在分区列表里），就看根目录。
func withRoot(goos string, parts []disk.PartitionStat) []disk.PartitionStat {
	if goos != "linux" || slices.ContainsFunc(parts, func(p disk.PartitionStat) bool { return !skipPart(goos, p) }) {
		return parts
	}
	return append(parts, disk.PartitionStat{Device: "rootfs", Mountpoint: "/", Fstype: "rootfs"})
}

// diskPool 几个卷共用剩余空间时，返回它们所在的池（ZFS 存储池、macOS 的 APFS 容器）；不共用的返回空。
func diskPool(p disk.PartitionStat) string {
	switch p.Fstype {
	case "zfs":
		pool, _, _ := strings.Cut(p.Device, "/")
		return pool
	case "apfs": // /dev/disk3s1s1 和 /dev/disk3s5 都在 disk3 里
		if s, ok := strings.CutPrefix(p.Device, "/dev/disk"); ok {
			n, _, _ := strings.Cut(s, "s")
			return "disk" + n
		}
	}
	return ""
}

func (c *Collector) disks(now time.Time) (*protocol.DiskSummary, *protocol.FullestDisk) {
	if c.disk != nil && now.Sub(c.diskAt) < 30*time.Second {
		return c.disk, c.fullest
	}
	c.diskAt = now
	parts, err := partitions()
	if err != nil {
		return c.disk, c.fullest
	}
	seen, pools := map[string]bool{}, map[string]bool{}
	c.diskList = c.diskList[:0]
	var sum protocol.DiskSummary
	var full *protocol.FullestDisk
	for _, p := range withRoot(runtime.GOOS, parts) {
		if skipPart(runtime.GOOS, p) || seen[p.Device] {
			continue
		}
		u, err := disk.Usage(p.Mountpoint)
		if err != nil || u.Total == 0 {
			continue
		}
		seen[p.Device] = true
		it := protocol.DiskItem{Device: p.Device, Mount: p.Mountpoint, FSType: p.Fstype, Used: u.Used, Total: u.Total, Free: u.Free,
			Percent: u.UsedPercent}
		if u.InodesTotal > 0 {
			it.Inodes = &protocol.Inodes{Total: u.InodesTotal, Used: u.InodesUsed, Free: u.InodesFree, UsedPercent: u.InodesUsedPercent}
		}
		c.diskList = append(c.diskList, it)
		free := u.Free
		if pool := diskPool(p); pool != "" { // 同一个池里的卷共用剩余空间，只算一次
			if pools[pool] {
				free = 0
			}
			pools[pool] = true
			sum.Total += u.Used + free
		} else {
			sum.Total += u.Total
		}
		sum.Used += u.Used
		sum.Free += free
		if full == nil || u.UsedPercent > full.Percent {
			h := sha256.Sum256([]byte(p.Device + "|" + p.Mountpoint))
			full = &protocol.FullestDisk{Mount: p.Mountpoint, Percent: u.UsedPercent, Used: u.Used, Total: u.Total, Free: u.Free,
				MountID: base64.RawURLEncoding.EncodeToString(h[:])}
		}
	}
	if sum.Total > 0 {
		sum.UsedPercent = float64(sum.Used) / float64(sum.Total) * 100
		sum.Source = "aggregate_disks"
		c.disk = &sum
	}
	c.fullest = full
	return c.disk, c.fullest
}

// diskIO 物理盘读写速度、IOPS、平均延迟，以及累计值（含每块盘）。
func (c *Collector) diskIO(now time.Time) *protocol.DiskIO {
	m, err := diskCounters()
	if err != nil || len(m) == 0 {
		return nil
	}
	sec := 0.0
	if !c.lastIOAt.IsZero() {
		sec = now.Sub(c.lastIOAt).Seconds()
	}
	delta := func(cur, prev disk.IOCountersStat) protocol.DiskIODelta {
		var d protocol.DiskIODelta
		if sec <= 0 || cur.ReadBytes < prev.ReadBytes || cur.WriteBytes < prev.WriteBytes || cur.ReadCount < prev.ReadCount || cur.WriteCount < prev.WriteCount {
			return d
		}
		d.Read = uint64(float64(cur.ReadBytes-prev.ReadBytes) / sec)
		d.Write = uint64(float64(cur.WriteBytes-prev.WriteBytes) / sec)
		rOps, wOps := cur.ReadCount-prev.ReadCount, cur.WriteCount-prev.WriteCount
		d.ReadIOPS = math.Round(float64(rOps)/sec*100) / 100
		d.WriteIOPS = math.Round(float64(wOps)/sec*100) / 100
		d.IOPS = math.Round(float64(rOps+wOps)/sec*100) / 100
		ops, t, old := rOps+wOps, cur.ReadTime+cur.WriteTime, prev.ReadTime+prev.WriteTime
		if ops > 0 && t > old { // 累计耗时会从头计数，变小时按 0
			d.AwaitMs = math.Round(float64(t-old)/float64(ops)*100) / 100
		}
		return d
	}
	out := &protocol.DiskIO{Devices: map[string]protocol.DiskIODevice{}}
	var sum, prevSum disk.IOCountersStat
	for name, v := range m {
		if skipBlock(name) {
			continue
		}
		// 只算整盘（sda、vda、nvme0n1），跳过分区（sda1、nvme0n1p1），避免重复计数
		if isPartition(name, m) {
			continue
		}
		prev, had := c.ioPrev[name]
		dev := protocol.DiskIODevice{Total: ioTotal(v)}
		if had {
			dev.Delta = delta(v, prev)
		}
		out.Devices[name] = dev
		sum.ReadBytes += v.ReadBytes
		sum.WriteBytes += v.WriteBytes
		sum.ReadCount += v.ReadCount
		sum.WriteCount += v.WriteCount
		sum.ReadTime += v.ReadTime
		sum.WriteTime += v.WriteTime
		if had {
			prevSum.ReadBytes += prev.ReadBytes
			prevSum.WriteBytes += prev.WriteBytes
			prevSum.ReadCount += prev.ReadCount
			prevSum.WriteCount += prev.WriteCount
			prevSum.ReadTime += prev.ReadTime
			prevSum.WriteTime += prev.WriteTime
		} else {
			prevSum = sum // 新出现的盘这一轮不算速度
		}
	}
	first := c.lastIOAt.IsZero()
	c.ioPrev = m
	c.lastIOAt = now
	out.Total = ioTotal(sum)
	if first {
		return nil
	}
	out.Delta = delta(sum, prevSum)
	return out
}

// skipBlock 内存盘，以及叠在物理盘上面的设备（LVM、软 RAID、缓存盘、ZFS 卷）：读写已经算在物理盘上。
func skipBlock(name string) bool {
	for _, p := range []string{"loop", "ram", "dm-", "zram", "md", "bcache", "drbd", "zd"} {
		if strings.HasPrefix(name, p) {
			return true
		}
	}
	return false
}

func ioTotal(v disk.IOCountersStat) protocol.DiskIOTotal {
	return protocol.DiskIOTotal{ReadBytes: v.ReadBytes, WriteBytes: v.WriteBytes, ReadCount: v.ReadCount, WriteCount: v.WriteCount,
		ReadTimeMs: v.ReadTime, WriteTimeMs: v.WriteTime}
}

// isPartition sda1 / vda2 / nvme0n1p1 这类分区名（其整盘也在列表里时）。
func isPartition(name string, all map[string]disk.IOCountersStat) bool {
	base := strings.TrimRight(name, "0123456789")
	if base == name {
		return false
	}
	if _, ok := all[base]; ok {
		return true
	}
	if strings.HasSuffix(base, "p") {
		if _, ok := all[strings.TrimSuffix(base, "p")]; ok {
			return true
		}
	}
	return false
}

// pressure 读 Linux PSI；不支持的系统返回 unsupported。
func pressure() map[string]*protocol.Pressure {
	out := map[string]*protocol.Pressure{}
	for _, k := range []string{"cpu", "io", "memory"} {
		b, err := os.ReadFile("/proc/pressure/" + k)
		if err != nil {
			out[k] = &protocol.Pressure{State: "unsupported", Message: "pressure stall information not available"}
			continue
		}
		p := &protocol.Pressure{State: "supported"}
		for _, line := range strings.Split(strings.TrimSpace(string(b)), "\n") {
			f := strings.Fields(line)
			if len(f) < 5 {
				continue
			}
			var a10, a60, a300 float64
			var tot uint64
			fmt.Sscanf(f[1], "avg10=%g", &a10)
			fmt.Sscanf(f[2], "avg60=%g", &a60)
			fmt.Sscanf(f[3], "avg300=%g", &a300)
			fmt.Sscanf(f[4], "total=%d", &tot)
			if f[0] == "some" {
				p.SomeAvg10, p.SomeAvg60, p.SomeAvg300, p.SomeTotal = a10, a60, a300, tot
			} else if f[0] == "full" {
				p.FullAvg10, p.FullAvg60, p.FullAvg300, p.FullTotal = a10, a60, a300, tot
			}
		}
		out[k] = p
	}
	return out
}

// temperatures 读传感器温度，30 秒刷新一次；VPS 通常没有传感器。
func (c *Collector) temperatures(now time.Time) []protocol.TempSensor {
	if !c.tempsAt.IsZero() && now.Sub(c.tempsAt) < 30*time.Second {
		return c.temps
	}
	c.tempsAt = now
	c.temps = c.temps[:0]
	list, _ := sensors.SensorsTemperatures()
	for _, t := range list {
		if t.Temperature > 0 && t.Temperature < 150 {
			c.temps = append(c.temps, protocol.TempSensor{SensorKey: t.SensorKey, Temperature: float64(int(t.Temperature*10)) / 10})
		}
	}
	return c.temps
}

func round3(v float64) float64 { return float64(int(v*1000+0.5)) / 1000 }

// host 系统信息。系统名、内核等 10 分钟才重新读一次（有的系统每读一次都要启动外部命令），开机时长和进程数每次更新。
func (c *Collector) host(now time.Time) (host.InfoStat, bool) {
	if c.hostAt.IsZero() || now.Sub(c.hostAt) > 10*time.Minute {
		h, err := host.Info()
		if err != nil {
			return c.hostInfo, !c.hostAt.IsZero()
		}
		c.hostInfo, c.hostAt = *h, now
		if up := procUptime(); up > 0 {
			c.hostInfo.Uptime = up
		}
		return c.hostInfo, true
	}
	if up := procUptime(); up > 0 {
		c.hostInfo.Uptime = up
	} else if up, err := host.Uptime(); err == nil {
		c.hostInfo.Uptime = up
	}
	if ps, err := process.Pids(); err == nil {
		c.hostInfo.Procs = uint64(len(ps))
	}
	return c.hostInfo, true
}

// procUptime 从 /proc/uptime 读开机秒数，读不到返回 0。容器里只有这里是容器自己的，系统调用给的是宿主机的。
func procUptime() uint64 {
	if runtime.GOOS != "linux" {
		return 0
	}
	b, _ := os.ReadFile("/proc/uptime")
	return parseUptime(string(b))
}

func parseUptime(s string) uint64 {
	s, _, _ = strings.Cut(strings.TrimSpace(s), " ")
	v, err := strconv.ParseFloat(s, 64)
	if err != nil || v < 0 {
		return 0
	}
	return uint64(v)
}

func swapInfo(total, free uint64) protocol.MemInfo {
	free = min(free, total)
	m := protocol.MemInfo{Used: total - free, Total: total, Available: free}
	if total > 0 {
		m.UsedPercent = float64(int(float64(m.Used)/float64(total)*10000)) / 100
	}
	return m
}

// Collect 采集一次。
func (c *Collector) Collect() protocol.Stat {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := time.Now()
	var st protocol.Stat
	st.CPU.Model, st.CPU.Cores, st.CPU.CoresLogical = c.cpuModel, c.cores, c.coresLog
	if per, err := cpu.Percent(0, true); err == nil && len(per) > 0 {
		var total float64
		st.CPU.Single = make([]float64, len(per))
		for i, p := range per {
			st.CPU.Single[i] = round3(p / 100)
			total += p
		}
		st.CPU.Multi = round3(total / float64(len(per)) / 100)
	}
	st.Diagnostics = &protocol.Diagnostics{}
	if l, err := load.Avg(); err == nil {
		st.Load = [3]float64{l.Load1, l.Load5, l.Load15}
		ls := &protocol.LoadStatus{}
		ls.CPU = protocol.LoadItem{State: "supported", Label: "load1", Value: l.Load1,
			Detail: fmt.Sprintf("Load Avg: %.2f, %.2f, %.2f", l.Load1, l.Load5, l.Load15)}
		st.Diagnostics.LoadStatus = ls
	}
	if ts := c.temperatures(now); len(ts) > 0 {
		st.Diagnostics.TemperatureSensors = &protocol.TempSensors{State: "supported", Items: ts}
	} else {
		st.Diagnostics.TemperatureSensors = &protocol.TempSensors{State: "unavailable", Message: "temperature sensors not found", Items: []protocol.TempSensor{}}
	}
	st.Diagnostics.FanSensors = &protocol.SensorState{Items: []any{}, State: "unavailable", Message: "fan sensors not found"}
	st.Diagnostics.GPU = &protocol.SensorState{Items: []any{}, State: "unsupported", Message: "nvidia-smi is not available"}
	if runtime.GOOS == "linux" {
		st.Diagnostics.Pressure = pressure()
	}
	st.DiskIO = c.diskIO(now)
	if ls := st.Diagnostics.LoadStatus; ls != nil && st.DiskIO != nil {
		ls.IO = &protocol.LoadItem{State: "supported", Label: "await", Unit: "ms", Value: st.DiskIO.Delta.AwaitMs}
	}
	st.Diagnostics.TCPRetrans = c.tcpRetrans(now)
	st.Diagnostics.TopProcesses = c.topProcesses(now)
	st.ObservedAt = now.UnixMilli()
	if v, err := mem.VirtualMemory(); err == nil {
		st.Mem.Virtual = protocol.MemInfo{Used: v.Used, Total: v.Total, UsedPercent: float64(int(v.UsedPercent*100)) / 100, Available: v.Available}
		if ls := st.Diagnostics.LoadStatus; ls != nil {
			ls.Memory = &protocol.LoadItem{State: "supported", Label: "used", Unit: "%", Value: st.Mem.Virtual.UsedPercent}
		}
		if runtime.GOOS == "linux" { // 容器自己的 Swap 只有 /proc/meminfo 里有，系统调用给的是宿主机的
			st.Mem.Swap = swapInfo(v.SwapTotal, v.SwapFree)
		}
	}
	if runtime.GOOS != "linux" {
		if s, err := mem.SwapMemory(); err == nil {
			st.Mem.Swap = protocol.MemInfo{Used: s.Used, Total: s.Total, UsedPercent: float64(int(s.UsedPercent*100)) / 100, Available: s.Free}
		}
	}
	var secNet float64
	if !c.lastNetAt.IsZero() {
		secNet = now.Sub(c.lastNetAt).Seconds()
	}
	tot, devs, counted, source := c.netTotals(secNet, now)
	st.Net.Total = tot
	st.Net.Devices = devs
	st.Net.DeviceSelection = &protocol.DeviceSelection{Source: source, Selected: strings.Join(counted, ",")}
	for _, n := range counted { // 逐块网卡相加：换了统计网卡，速率也不会跳变
		st.Net.Delta.In += devs[n].Delta.In
		st.Net.Delta.Out += devs[n].Delta.Out
	}
	st.Net.Connections = c.connections(now)
	if h, ok := c.host(now); ok {
		st.Host = protocol.Host{Hostname: h.Hostname, Platform: h.Platform, PlatformVersion: h.PlatformVersion, Uptime: h.Uptime,
			BootTime: h.BootTime, Procs: h.Procs, OS: h.OS, PlatformFamily: h.PlatformFamily, KernelVersion: h.KernelVersion,
			KernelArch: h.KernelArch, VirtualizationSystem: h.VirtualizationSystem, VirtualizationRole: h.VirtualizationRole}
		st.Uptime = h.Uptime
	}
	st.DiskSummary, st.FullestDisk = c.disks(now)
	st.DisksOther = []protocol.DiskDisplay{}
	if d := st.DiskSummary; d != nil {
		st.Disk = &protocol.DiskBasic{Used: d.Used, Total: d.Total, Free: d.Free, UsedPercent: float64(int(d.UsedPercent*100)) / 100}
		if len(c.diskList) > 0 {
			st.Disk.Inodes = c.diskList[0].Inodes
		}
	}
	st.Disks = append([]protocol.DiskItem(nil), c.diskList...)
	for i, d := range c.diskList {
		pct := float64(d.Used) / float64(d.Total) * 100
		raw := d
		dd := protocol.DiskDisplay{Device: d.Device, Mount: d.Mount, FSType: d.FSType, Total: d.Total,
			Used: d.Used, Free: d.Free, Available: d.Free, Percent: pct, Idx: i, IsAlert: pct >= 90, Raw: &raw}
		if d.Inodes != nil {
			dd.Inodes = d.Inodes
		}
		st.DisksDisplay = append(st.DisksDisplay, dd)
	}
	st.Version = "nodelux-agent-v" + protocol.Version
	st.Capabilities = []string{"load_status", "proc_top5", "tcp_retran"}
	if st.Diagnostics.Pressure != nil {
		st.Capabilities = append(st.Capabilities, "psi")
	}
	return st
}

// Hello 首包信息。
func Hello(version string) protocol.Hello {
	h := protocol.Hello{Version: version, OS: runtime.GOOS, Arch: runtime.GOARCH, Features: []string{protocol.FeatureUpgrade, protocol.FeaturePanelSwitch, protocol.FeatureDiag, protocol.FeaturePassive}}
	if runtime.GOOS == "linux" { // 只有 Linux 节点能运行面板下发的脚本
		h.Features = append(h.Features, protocol.FeatureExec)
	}
	if hi, err := host.Info(); err == nil {
		h.Hostname, h.Platform, h.PlatformVersion, h.Kernel = hi.Hostname, hi.Platform, hi.PlatformVersion, hi.KernelVersion
		h.Virtualization = hi.VirtualizationSystem
		h.MachineID = hi.HostID
	}
	h.CPUModel = cpuModel()
	h.CPUCores, _ = cpu.Counts(true)
	h.IPv4, h.IPv6 = outboundIP("udp4", "1.1.1.1:53"), outboundIP("udp6", "[2606:4700:4700::1111]:53")
	return h
}

// OutboundIPs 本机出口网卡的 IPv4 / IPv6（内网地址返回空）
func OutboundIPs() (string, string) {
	return outboundIP("udp4", "1.1.1.1:53"), outboundIP("udp6", "[2606:4700:4700::1111]:53")
}

// outboundIP 取本机出口网卡地址（不发包，只做路由选择）。
func outboundIP(network, addr string) string {
	c, err := net.DialTimeout(network, addr, 2*time.Second)
	if err != nil {
		return ""
	}
	defer c.Close()
	ip := c.LocalAddr().(*net.UDPAddr).IP
	if ip.IsPrivate() || ip.IsLoopback() || ip.IsLinkLocalUnicast() {
		return ""
	}
	return ip.String()
}
