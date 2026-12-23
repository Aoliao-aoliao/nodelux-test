#!/usr/bin/env bash
# 看看测试机器的环境、有哪些系统镜像可以下载。
set -u
uname -a; id; nproc; free -m 2>/dev/null; df -h / /mnt 2>/dev/null; ls -l /dev/kvm 2>/dev/null
if [[ $(uname -s) == Darwin ]]; then
  sw_vers; sysctl hw.memsize hw.ncpu hw.physicalcpu machdep.cpu.brand_string vm.swapusage kern.boottime
  launchctl managername; launchctl managerpid; launchctl print "gui/$(id -u)" | head -30; launchctl print system | head -10
  mount; df -k; netstat -ibdnW; ifconfig -a; vm_stat; memory_pressure | tail -5; top -l 1 -n 0
  which lsof pkill pgrep curl bash brew; bash --version | head -1; /bin/bash --version | head -1
  ping -c 2 -t 5 1.1.1.1; traceroute -m 5 -w 1 1.1.1.1; sudo -n true && echo "sudo 可用"
  lsof -a -n -P -i tcp | wc -l; sudo lsof -a -n -P -i tcp | wc -l; netstat -an -p tcp | wc -l; netstat -an -p udp | wc -l
  csrutil status; ls -la /usr/local /usr/local/bin | head -20; cat /etc/passwd | tail -3
  exit 0
fi
ls -l /dev/kvm; grep -c -E 'vmx|svm' /proc/cpuinfo; lscpu | head -20
ping -c 2 -W 3 1.1.1.1; docker version --format '{{.Server.Version}}'; docker compose version; systemctl --version | head -1
l(){ echo "== $1"; curl -fsSL --max-time 30 "$1" | grep -oE "$2" | sort -u | tail -"${3:-12}"; }
[[ $(uname -m) == x86_64 ]] || exit 0
for v in bullseye bookworm trixie; do l https://cloud.debian.org/images/cloud/$v/latest/ 'debian-1[0-9]-generic(cloud)?-amd64\.qcow2'; done
for v in focal jammy noble resolute; do l https://cloud-images.ubuntu.com/$v/current/ "$v-server-cloudimg-amd64\.img"; done
l https://cloud.centos.org/centos/7/images/ 'CentOS-7-x86_64-GenericCloud(-20[0-9]+)?\.qcow2'
for v in 8 9 10; do l https://dl.rockylinux.org/pub/rocky/$v/images/x86_64/ "Rocky-$v-GenericCloud[A-Za-z.-]*latest\.x86_64\.qcow2"; done
for v in 8 9 10; do l https://repo.almalinux.org/almalinux/$v/cloud/x86_64/images/ "AlmaLinux-$v-GenericCloud[A-Za-z.-]*latest\.x86_64[a-z_0-9]*\.qcow2"; done
l https://dl.fedoraproject.org/pub/fedora/linux/releases/ 'href="[0-9]+/' 5
for v in 43 44 45; do l https://dl.fedoraproject.org/pub/fedora/linux/releases/$v/Cloud/x86_64/images/ 'Fedora-Cloud-Base-Generic[A-Za-z0-9._-]*\.qcow2'; done
l https://download.opensuse.org/distribution/leap/ 'href="[^"]*[0-9.]+/' 6
for v in 15.6 16.0 16.1; do l https://download.opensuse.org/distribution/leap/$v/appliances/ '[A-Za-z]*-?Leap-[0-9.]+-Minimal-VM\.x86_64-[A-Za-z0-9._-]*Cloud[A-Za-z0-9._-]*\.qcow2'; done
l https://geo.mirror.pkgbuild.com/images/latest/ 'Arch-Linux-x86_64-[a-z]*[0-9.]*\.qcow2'
curl -sIL --max-time 20 https://cdn.amazonlinux.com/al2023/os-images/latest/kvm/ | grep -iE '^(HTTP|location)'; l https://cdn.amazonlinux.com/al2023/os-images/latest/kvm/ 'al2023-kvm[A-Za-z0-9._-]*\.qcow2'
curl -sIL --max-time 20 https://cdn.amazonlinux.com/al2023/os-images/latest/ | grep -iE '^(HTTP|location)'
l https://dl-cdn.alpinelinux.org/alpine/ 'href="v3\.[0-9]+/' 4; l https://dl-cdn.alpinelinux.org/alpine/latest-stable/releases/cloud/ 'nocloud_alpine-[0-9.]+-x86_64-[a-z0-9-]*\.qcow2"'
l https://downloads.openwrt.org/releases/ 'href="[0-9][0-9.]+/' 12
l https://download.freebsd.org/releases/VM-IMAGES/ 'href="[0-9A-Za-z.-]+/' 12; l https://download.freebsd.org/releases/CI-IMAGES/ 'href="[0-9A-Za-z.-]+/' 12
for v in 13.5 14.3 14.4 15.0 15.1; do for d in VM CI; do l https://download.freebsd.org/releases/$d-IMAGES/$v-RELEASE/amd64/Latest/ 'FreeBSD-[A-Za-z0-9.-]*(qcow2|raw)\.(xz|zst)' 20; done; done
