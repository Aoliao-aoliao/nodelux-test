package collector

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/shirou/gopsutil/v4/disk"
	gnet "github.com/shirou/gopsutil/v4/net"

	"nodelux/internal/protocol"
)

// 光盘、虚拟文件系统、macOS 的只读镜像不算硬盘；系统盘和数据盘要算。
func TestSkipPart(t *testing.T) {
	for _, c := range []struct {
		goos, fs, mount, opt string
		skip                 bool
	}{
		{"linux", "ext4", "/", "rw", false},
		{"linux", "xfs", "/data", "ro", false},
		{"linux", "erofs", "/img", "ro", true},
		{"windows", "NTFS", "C:", "rw", false},
		{"windows", "CDFS", "D:", "ro", true},
		{"windows", "UDF", "E:", "ro", true},
		{"freebsd", "zfs", "/", "rw", false},
		{"freebsd", "devfs", "/dev", "rw", true},
		{"freebsd", "nullfs", "/jails/www/usr/ports", "rw", true},
		{"darwin", "devfs", "/dev", "rw", true},
		{"darwin", "apfs", "/", "ro", false},
		{"darwin", "apfs", "/System/Volumes/Data", "rw", false},
		{"darwin", "apfs", "/Volumes/Installer", "ro", true},
	} {
		if got := skipPart(c.goos, disk.PartitionStat{Fstype: c.fs, Mountpoint: c.mount, Opts: []string{c.opt}}); got != c.skip {
			t.Errorf("%s %s %s：跳过=%v，应该是 %v", c.goos, c.fs, c.mount, got, c.skip)
		}
	}
}

func TestDiskPool(t *testing.T) {
	for _, c := range []struct{ fs, dev, want string }{
		{"zfs", "rpool/ROOT/pve-1", "rpool"},
		{"zfs", "tank", "tank"},
		{"apfs", "/dev/disk3s1s1", "disk3"},
		{"apfs", "/dev/disk3s5", "disk3"},
		{"apfs", "/dev/disk1s2", "disk1"},
		{"apfs", "/dev/sda2", ""},
		{"hfs", "/dev/disk4s1", ""},
		{"ext4", "/dev/sda1", ""},
	} {
		if got := diskPool(disk.PartitionStat{Fstype: c.fs, Device: c.dev}); got != c.want {
			t.Errorf("%s %s：%q，应该是 %q", c.fs, c.dev, got, c.want)
		}
	}
}

// 软 RAID 的读写只算物理盘；累计耗时变小时延迟按 0，不能变成天文数字。
func TestDiskIO(t *testing.T) {
	defer func(f func() (map[string]disk.IOCountersStat, error)) { diskCounters = f }(diskCounters)
	io := func(bytes, ops, ms uint64) disk.IOCountersStat {
		return disk.IOCountersStat{ReadBytes: bytes, ReadCount: ops, ReadTime: ms}
	}
	list := map[string]disk.IOCountersStat{"sda": io(1000, 10, 100), "sda1": io(1000, 10, 100), "sdb": io(1000, 10, 100), "md0": io(1000, 10, 100), "zd0": io(1000, 10, 100)}
	diskCounters = func() (map[string]disk.IOCountersStat, error) { return list, nil }
	c, now := &Collector{}, time.Now()
	c.diskIO(now)
	list = map[string]disk.IOCountersStat{"sda": io(3000, 20, 200), "sda1": io(3000, 20, 200), "sdb": io(3000, 20, 50), "md0": io(3000, 20, 200), "zd0": io(3000, 20, 200)}
	got := c.diskIO(now.Add(2 * time.Second))
	if len(got.Devices) != 2 || got.Delta.Read != 2000 {
		t.Fatalf("算了 %d 块盘，合计每秒读 %d，应该是 2 块、2000", len(got.Devices), got.Delta.Read)
	}
	if a, b := got.Devices["sda"].Delta.AwaitMs, got.Devices["sdb"].Delta.AwaitMs; a != 10 || b != 0 {
		t.Fatalf("延迟 sda=%v sdb=%v，应该是 10 和 0", a, b)
	}
}

// 新插一块硬盘：它自己这一轮不算速度，别的盘照常算进合计。
func TestDiskIONewDisk(t *testing.T) {
	defer func(f func() (map[string]disk.IOCountersStat, error)) { diskCounters = f }(diskCounters)
	var list map[string]disk.IOCountersStat
	diskCounters = func() (map[string]disk.IOCountersStat, error) { return list, nil }
	now := time.Now()
	for range 50 { // 每次先算哪块盘不一定，多跑几遍
		c := &Collector{}
		list = map[string]disk.IOCountersStat{"sda": {ReadBytes: 1000, WriteBytes: 500}, "sdb": {ReadBytes: 1000}}
		c.diskIO(now)
		list = map[string]disk.IOCountersStat{"sda": {ReadBytes: 3000, WriteBytes: 900}, "sdb": {ReadBytes: 3000}, "sdc": {ReadBytes: 9000, WriteBytes: 9000}}
		got := c.diskIO(now.Add(2 * time.Second))
		if n := got.Devices["sdc"].Delta.Read; got.Delta.Read != 2000 || got.Delta.Write != 200 || n != 0 {
			t.Fatalf("合计每秒读 %d、写 %d，新盘读 %d，应该是 2000、200、0", got.Delta.Read, got.Delta.Write, n)
		}
	}
}

// 读网卡失败一次：累计沿用上次的、速度为 0；恢复后按两次成功读取的间隔算速度。
func TestNetTotalsKeepLast(t *testing.T) {
	defer func(f func() ([]gnet.IOCountersStat, error)) { netCounters = f }(netCounters)
	var in uint64
	var fail error
	netCounters = func() ([]gnet.IOCountersStat, error) {
		return []gnet.IOCountersStat{{Name: "test0", BytesRecv: in}}, fail
	}
	c, start := New(), time.Now()
	c.SetDevices([]string{"test0"})
	read := func(sec int) (protocol.InOut, protocol.NetDevice, []string) {
		now, gap := start.Add(time.Duration(sec)*time.Second), 0.0
		if !c.lastNetAt.IsZero() {
			gap = now.Sub(c.lastNetAt).Seconds()
		}
		tot, devs, sel, _ := c.netTotals(gap, now)
		return tot, devs["test0"], sel
	}
	in = 1000
	read(0)
	fail = errors.New("读取失败")
	if tot, d, sel := read(1); tot.In != 1000 || d.Total.In != 1000 || d.Delta.In != 0 || len(sel) != 1 {
		t.Fatalf("失败时合计 %d、网卡 %+v、计入 %v，应该沿用上次的", tot.In, d, sel)
	}
	in, fail = 5000, nil
	if tot, d, _ := read(2); tot.In != 5000 || d.Delta.In != 2000 {
		t.Fatalf("恢复后合计 %d、速度 %d，应该是 5000、2000", tot.In, d.Delta.In)
	}
}

func TestSkipIface(t *testing.T) {
	for n, want := range map[string]bool{"eth0": false, "ens18": false, "venet0": false, "en0": false, "Local Area Connection": false,
		"warp": true, "CloudflareWARP": true, "tailscale0": true, "utun3": true, "sit0": true, "wg0": true} {
		if got := skipIface(n); got != want {
			t.Errorf("%s：跳过=%v，应该是 %v", n, got, want)
		}
	}
}

func TestParseUptime(t *testing.T) {
	for s, want := range map[string]uint64{"350735.47 234388.90\n": 350735, "12.03 0.00": 12, "": 0, "x": 0, "-5 1": 0} {
		if got := parseUptime(s); got != want {
			t.Errorf("%q：%d，应该是 %d", s, got, want)
		}
	}
}

func TestSwapInfo(t *testing.T) {
	if m := swapInfo(1000, 250); m.Used != 750 || m.Total != 1000 || m.UsedPercent != 75 || m.Available != 250 {
		t.Errorf("%+v", m)
	}
	if m := swapInfo(0, 0); m.Used != 0 || m.UsedPercent != 0 {
		t.Errorf("没有 Swap 时 %+v", m)
	}
}

// OpenVZ、OpenWrt 没有普通分区：改看根目录；有普通分区时不加。
func TestWithRoot(t *testing.T) {
	rom := disk.PartitionStat{Device: "/dev/root", Mountpoint: "/rom", Fstype: "squashfs"}
	ext := disk.PartitionStat{Device: "/dev/vda1", Mountpoint: "/", Fstype: "ext4"}
	for _, c := range []struct {
		goos string
		in   []disk.PartitionStat
		root bool
	}{{"linux", nil, true}, {"linux", []disk.PartitionStat{rom}, true}, {"linux", []disk.PartitionStat{rom, ext}, false}, {"windows", nil, false}} {
		out := withRoot(c.goos, c.in)
		if got := len(out) == len(c.in)+1 && out[len(out)-1].Mountpoint == "/"; got != c.root || !c.root && len(out) != len(c.in) {
			t.Errorf("%s %v：%v", c.goos, c.in, out)
		}
	}
}

func TestCountNetstat(t *testing.T) {
	mac := `Active Internet connections (including servers)
Proto Recv-Q Send-Q  Local Address          Foreign Address        (state)
tcp4       0      0  192.168.64.5.49301     20.85.130.105.443      ESTABLISHED
tcp6       0      0  *.22                   *.*                    LISTEN
tcp4       0      0  *.22                   *.*                    LISTEN
tcp4       0      0  127.0.0.1.49320        127.0.0.1.18160        TIME_WAIT
`
	if a, b, c := countNetstat(mac, "tcp"); a != 4 || b != 1 || c != 2 {
		t.Errorf("TCP 应为 4/1/2，得到 %d/%d/%d", a, b, c)
	}
	udp := `Active Internet connections (including servers)
Proto Recv-Q Send-Q Local Address          Foreign Address        (state)
udp4       0      0 *.514                  *.*
udp6       0      0 *.514                  *.*
udp46      0      0 *.5353                 *.*
`
	if a, _, _ := countNetstat(udp, "udp"); a != 3 {
		t.Errorf("UDP 应为 3，得到 %d", a)
	}
	if a, _, _ := countNetstat("", "tcp"); a != 0 {
		t.Errorf("没有输出应为 0，得到 %d", a)
	}
}

func TestChipName(t *testing.T) {
	mips := "system type\t\t: MediaTek MT7621 ver:1 eco:3\nmachine\t\t\t: Router\nprocessor\t\t: 0\ncpu model\t\t: MIPS 1004Kc V2.15\n"
	arm := "processor\t: 0\nBogoMIPS\t: 48.00\n\nHardware\t: BCM2835\n"
	for in, want := range map[string]string{mips: "MediaTek MT7621 ver:1 eco:3", arm: "BCM2835", "cpu model : MIPS 24Kc V0.0\n": "MIPS 24Kc V0.0", "": ""} {
		if got := chipName(in); got != want {
			t.Errorf("应为 %q，得到 %q", want, got)
		}
	}
}

func TestDropStacked(t *testing.T) {
	for in, want := range map[string]string{
		"en0 en1 bridge100 vmenet0 gif0": "en0 en1 gif0", // 苹果电脑开着虚拟机
		"igb0 igb1 lagg0 lagg0.10 vlan5": "igb0 igb1",    // FreeBSD 双网卡聚合 + VLAN
		"epair0b":                        "epair0b",      // jail 里只有它
		"vtnet0":                         "vtnet0",
	} {
		if got := strings.Join(dropStacked(strings.Fields(in)), " "); got != want {
			t.Errorf("%s：算了 %s，应该是 %s", in, got, want)
		}
	}
}
