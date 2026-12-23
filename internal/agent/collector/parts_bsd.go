//go:build darwin || freebsd

package collector

import (
	"github.com/shirou/gopsutil/v4/disk"
	"golang.org/x/sys/unix"
)

// partitions 这台机器自己的硬盘挂载点。库里的函数会等每个盘都答复，挂着的网络盘断线时一直卡住，探针就停报了；
// 而且会把网络盘的容量也算进来。这里只问系统已经知道的，跳过网络盘（和 Linux 上一致）。
func partitions() ([]disk.PartitionStat, error) {
	n, err := unix.Getfsstat(nil, unix.MNT_NOWAIT)
	if err != nil {
		return nil, err
	}
	fs := make([]unix.Statfs_t, n+8) // 多留几个位置：两次调用之间可能又挂上了盘
	if n, err = unix.Getfsstat(fs, unix.MNT_NOWAIT); err != nil {
		return nil, err
	}
	var out []disk.PartitionStat
	for i := range fs[:min(n, len(fs))] {
		s := &fs[i]
		if s.Flags&unix.MNT_LOCAL == 0 {
			continue
		}
		opt := "rw"
		if s.Flags&unix.MNT_RDONLY != 0 {
			opt = "ro"
		}
		out = append(out, disk.PartitionStat{Device: unix.ByteSliceToString(s.Mntfromname[:]), Mountpoint: unix.ByteSliceToString(s.Mntonname[:]),
			Fstype: unix.ByteSliceToString(s.Fstypename[:]), Opts: []string{opt}})
	}
	return out, nil
}
