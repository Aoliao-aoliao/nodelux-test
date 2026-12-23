package main

import (
	"math"
	"os"
	"path"
	"strconv"
	"strings"
)

const (
	memSoftMin = 96 << 20
	memSoftMax = 1 << 30
)

// softMemory 面板内存的软上限：机器（或容器）内存的三分之一，最少 96MB，最多 1GB。超过它就更勤快地回收。
// 不能一律 96MB：几百台节点时常驻的数据就有这么多，会一直在回收，CPU 全耗在这上面。
func softMemory(total int64) int64 {
	return min(max(total/3, memSoftMin), memSoftMax)
}

// machineMemory 这台机器能给面板用多少内存：物理内存，和所在容器、服务的限制里最小的。读不到返回 0。
func machineMemory(root string) int64 {
	total := int64(math.MaxInt64)
	read := func(p string) string {
		b, _ := os.ReadFile(path.Join(root, p))
		return strings.TrimSpace(string(b))
	}
	take := func(p string) { // 没限制时写的是 max，或者一个大得离谱的数
		if n, err := strconv.ParseInt(read(p), 10, 64); err == nil && n > 0 {
			total = min(total, n)
		}
	}
	for _, l := range strings.Split(read("/proc/meminfo"), "\n") {
		if f := strings.Fields(l); len(f) >= 2 && f[0] == "MemTotal:" {
			if kb, err := strconv.ParseInt(f[1], 10, 64); err == nil {
				total = kb << 10
			}
		}
	}
	for _, l := range strings.Split(read("/proc/self/cgroup"), "\n") {
		f := strings.SplitN(l, ":", 3)
		if len(f) < 3 {
			continue
		}
		base, file := "/sys/fs/cgroup", "memory.max"
		if f[1] != "" { // 旧版 cgroup：每种资源各一棵树
			if !strings.Contains(","+f[1]+",", ",memory,") {
				continue
			}
			base, file = base+"/memory", "memory.limit_in_bytes"
		}
		for dir := path.Clean("/" + f[2]); ; dir = path.Dir(dir) { // 上级的限制也算数
			take(base + dir + "/" + file)
			if dir == "/" {
				break
			}
		}
	}
	if total == math.MaxInt64 {
		return 0
	}
	return total
}
