//go:build linux

package collector

import (
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// 网卡写法：名字[*][<上级][>下层+下层]，* 表示有物理设备。
func TestPickIfaces(t *testing.T) {
	for _, c := range []struct{ name, in, want string }{
		{"普通 VPS", "eth0*", "eth0"},
		{"两块独立网卡", "eth0* eth1*", "eth0 eth1"},
		{"Proxmox 网桥", "eno1*<vmbr0 vmbr0>eno1 fwbr100i0>fwln100i0 fwln100i0<fwbr100i0 fwpr100p0<vmbr0", "eno1"},
		{"双网卡绑定", "eth0*<bond0 eth1*<bond0 bond0>eth0+eth1", "eth0 eth1"},
		{"VLAN", "eth0* eth0.100>eth0", "eth0"},
		{"路由器交换口（DSA）", "eth0* lan1*>eth0 lan2*>eth0", "eth0"},
		{"拨号上网", "eth0* ppp0", "eth0"},
		{"云主机加速网卡", "eth0*>enP1 enP1*<eth0", "eth0"},
		{"容器里没有物理网卡", "eth0", "eth0"},
		{"容器里的网桥", "eth0<br0 br0>eth0", "eth0"},
	} {
		root := t.TempDir()
		var names []string
		link := func(p ...string) {
			if err := os.Symlink("../"+strings.TrimPrefix(p[len(p)-1], "lower_"), filepath.Join(append([]string{root}, p[:len(p)-1]...)...)); err != nil {
				t.Fatal(err)
			}
		}
		for _, f := range strings.Fields(c.in) {
			f, low, _ := strings.Cut(f, ">")
			f, up, _ := strings.Cut(f, "<")
			n := strings.TrimSuffix(f, "*")
			names = append(names, n)
			_ = os.MkdirAll(filepath.Join(root, n), 0o755)
			if n != f {
				_ = os.Mkdir(filepath.Join(root, n, "device"), 0o755)
			}
			if up != "" {
				link(n, "master", up)
			}
			for _, l := range strings.Split(low, "+") {
				if l != "" {
					link(n, "lower_"+l, l)
				}
			}
		}
		got := slices.Sorted(maps.Keys(pickIfaces(root, names)))
		if strings.Join(got, " ") != c.want {
			t.Errorf("%s：算了 %v，应该是 %s", c.name, got, c.want)
		}
	}
}

func TestCollectOnce(t *testing.T) {
	c := New()
	c.Collect()
	st := c.Collect()
	if st.Host.Hostname == "" || st.Uptime == 0 || st.Mem.Virtual.Total == 0 || st.Host.Procs == 0 {
		t.Fatalf("采集不完整：%+v", st.Host)
	}
}
