#!/bin/sh
# 打出系统自己看到的数字，给 compare.py 和探针上报的对比。每段以 "@@名字" 开头，在要核对的机器上运行。
PATH=$PATH:/usr/local/sbin:/usr/local/bin:/usr/sbin:/sbin; export PATH LC_ALL=C
s(){ echo "@@$1"; }
s uname; uname -s; uname -r; uname -m
s hostname; hostname 2>/dev/null || cat /proc/sys/kernel/hostname
s date; date +%s
case "$(uname -s)" in
Linux)
  s os; cat /etc/os-release 2>/dev/null
  s uptime; cat /proc/uptime
  s loadavg; cat /proc/loadavg
  s meminfo; cat /proc/meminfo
  s ncpu; grep -c '^processor' /proc/cpuinfo
  s cpumodel; sed -n 's/^model name[^:]*: *//p' /proc/cpuinfo | head -1
  s mounts; cat /proc/self/mountinfo
  s df; df -P -k 2>/dev/null
  s dfi; df -P -i / 2>/dev/null
  s netdev; cat /proc/net/dev
  s ifaces; for i in /sys/class/net/*; do n=${i##*/}; echo "$n dev=$([ -e "$i/device" ] && echo 1 || echo 0) master=$(basename "$(readlink "$i/master" 2>/dev/null)" 2>/dev/null)"; done
  s tcp; cat /proc/net/tcp /proc/net/tcp6 2>/dev/null | grep -vc local_address; cat /proc/net/tcp /proc/net/tcp6 2>/dev/null | awk '$4=="01"' | wc -l; cat /proc/net/tcp /proc/net/tcp6 2>/dev/null | awk '$4=="0A"' | wc -l
  s udp; cat /proc/net/udp /proc/net/udp6 2>/dev/null | grep -vc local_address
  s procs; ls -d /proc/[0-9]* | wc -l
  s diskstats; cat /proc/diskstats
  s virt; systemd-detect-virt 2>/dev/null || echo unknown ;;
Darwin)
  s os; sw_vers
  s uptime; sysctl -n kern.boottime
  s loadavg; sysctl -n vm.loadavg
  s mem; sysctl -n hw.memsize; vm_stat; sysctl -n vm.swapusage
  s ncpu; sysctl -n hw.logicalcpu
  s cpumodel; sysctl -n machdep.cpu.brand_string
  s mounts; mount
  s df; df -P -k
  s netdev; netstat -ibn
  s tcp; netstat -an -p tcp | grep -c '^tcp'; netstat -an -p tcp | grep -c ESTABLISHED; netstat -an -p tcp | grep -c LISTEN
  s udp; netstat -an -p udp | grep -c '^udp'
  s procs; ps -A -o pid= | wc -l ;;
FreeBSD)
  s os; cat /etc/os-release 2>/dev/null
  s uptime; sysctl -n kern.boottime
  s loadavg; sysctl -n vm.loadavg
  s mem; sysctl hw.physmem vm.stats.vm.v_page_size vm.stats.vm.v_free_count vm.stats.vm.v_inactive_count vm.stats.vm.v_laundry_count vm.stats.vm.v_active_count vm.stats.vm.v_wire_count; swapinfo -k; top -b -d 1 0 2>/dev/null | grep -E '^(Mem|Swap|ARC)'
  s ncpu; sysctl -n hw.ncpu
  s cpumodel; sysctl -n hw.model
  s mounts; mount -p
  s df; df -P -k
  s zpool; zpool list -Hp 2>/dev/null
  s netdev; netstat -ibnW
  s tcp; netstat -an -p tcp | grep -c '^tcp'; netstat -an -p tcp | grep -c ESTABLISHED; netstat -an -p tcp | grep -c LISTEN
  s udp; netstat -an -p udp | grep -c '^udp'
  s procs; ps -ax -o pid= | wc -l ;;
esac
s end
