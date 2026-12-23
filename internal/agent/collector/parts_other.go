//go:build !darwin && !freebsd

package collector

import "github.com/shirou/gopsutil/v4/disk"

// partitions 这台机器自己的硬盘挂载点（Linux 上库里已经去掉了网络盘）。
func partitions() ([]disk.PartitionStat, error) { return disk.Partitions(false) }
