package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestMachineMemory(t *testing.T) {
	const gb = int64(1) << 30
	for name, c := range map[string]struct {
		files map[string]string
		want  int64
	}{
		"没有限制":     {map[string]string{"proc/meminfo": "MemTotal:        2097152 kB\nMemFree: 1 kB", "proc/self/cgroup": "0::/", "sys/fs/cgroup/memory.max": "max"}, 2 * gb},
		"服务限了 1GB": {map[string]string{"proc/meminfo": "MemTotal: 16777216 kB", "proc/self/cgroup": "0::/system.slice/panel.service", "sys/fs/cgroup/system.slice/panel.service/memory.max": "1073741824", "sys/fs/cgroup/system.slice/memory.max": "max"}, gb},
		"上级限得更小":   {map[string]string{"proc/meminfo": "MemTotal: 16777216 kB", "proc/self/cgroup": "0::/a/b", "sys/fs/cgroup/a/b/memory.max": "2147483648", "sys/fs/cgroup/a/memory.max": "536870912"}, gb / 2},
		"旧版容器":     {map[string]string{"proc/meminfo": "MemTotal: 16777216 kB", "proc/self/cgroup": "5:cpu,cpuacct:/x\n4:memory:/docker/1", "sys/fs/cgroup/memory/memory.limit_in_bytes": "536870912"}, gb / 2},
		"旧版没限制":    {map[string]string{"proc/meminfo": "MemTotal: 1048576 kB", "proc/self/cgroup": "4:memory:/", "sys/fs/cgroup/memory/memory.limit_in_bytes": "9223372036854771712"}, gb},
		"读不到":      {nil, 0},
	} {
		root := t.TempDir()
		for p, s := range c.files {
			f := filepath.Join(root, p)
			_ = os.MkdirAll(filepath.Dir(f), 0o755)
			if err := os.WriteFile(f, []byte(s+"\n"), 0o644); err != nil {
				t.Fatal(err)
			}
		}
		if got := machineMemory(root); got != c.want {
			t.Errorf("%s：%d，应为 %d", name, got, c.want)
		}
	}
	for total, want := range map[int64]int64{0: 96 << 20, 256 << 20: 96 << 20, 768 << 20: 256 << 20, 16 << 30: 1 << 30} {
		if got := softMemory(total); got != want {
			t.Errorf("%d MB 的机器：%d，应为 %d", total>>20, got, want)
		}
	}
}
