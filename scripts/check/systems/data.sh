#!/usr/bin/env bash
# 数据准不准：在一台真虚拟机里造出各种硬盘和网卡（LVM、软 RAID、btrfs、ZFS、5TB 大盘、绑定网卡、网桥、VLAN、WireGuard、Docker、LXC），
# 每样都和系统命令对。用法：data.sh <程序包目录>
set -u
HERE=$(cd "$(dirname "$0")" && pwd); . "$HERE/lib.sh"
PKG=$(realpath "$1"); IDX=70; vm_prepare
F=$(vm_image https://cloud-images.ubuntu.com/noble/current/noble-server-cloudimg-amd64.img) || { bad "下载系统镜像"; done_; exit 1; }
X=(); mkdir -p "$VMROOT/data"; for i in 1 2 3 4 5 6 7 8; do qemu-img create -q -f qcow2 "$VMROOT/data/x$i.qcow2" 2G; X+=(-drive "file=$VMROOT/data/x$i.qcow2,if=none,id=x$i,format=qcow2,cache=unsafe" -device "virtio-blk-pci,drive=x$i,serial=x$i"); done
qemu-img create -q -f qcow2 "$VMROOT/data/big.qcow2" 5T; X+=(-drive "file=$VMROOT/data/big.qcow2,if=none,id=big,format=qcow2,cache=unsafe" -device "virtio-blk-pci,drive=big,serial=big")
for i in 1 2 3; do X+=(-netdev "user,id=e$i,net=10.9.0.0/24,host=10.9.0.2" -device "virtio-net-pci,netdev=e$i,mac=52:54:00:09:00:0$i"); done
VM_NET="-netdev user,id=n0,hostfwd=tcp:127.0.0.1:$((22000+IDX))-:22 -device virtio-net-pci,netdev=n0"   # 面板在宿主机上，不用转发 5555
vm_boot data $IDX "$F" 3072 "${X[@]}" || { bad "虚拟机起不来"; done_; exit 1; }
trap 'vm_kill; kill ${PANEL:-} ${SITE:-} 2>/dev/null' EXIT
J=$W/jar; B=http://127.0.0.1:$PP; BG=http://10.0.2.2:$PP; V1=$(J1 "d['stable']" < "$PKG/releases/manifest.json"); mkdir -p "$W/p" "$W/data"; tar xzf "$PKG/releases/$V1/nodelux-$V1-linux-amd64.tar.gz" -C "$W/p"; mkdir -p "$W/data/agents"; cp "$W/p"/agents/* "$W/data/agents/"
vm_wait 120 || { bad "虚拟机没有启动成功"; console 3000; done_; exit 1; }
"$W/p/nodelux-panel" serve --listen "127.0.0.1:$PP" --data "$W/data" > "$W/panel.log" 2>&1 & PANEL=$!
mkdir -p "$W/www"; head -c 60M /dev/urandom > "$W/www/f"; python3 -m http.server 18290 --bind 0.0.0.0 --directory "$W/www" >/dev/null 2>&1 & SITE=$!
wait_http "$B/health" 30; api_login "$("$W/p/nodelux-panel" login --data "$W/data" | grep -oE '[A-Z0-9]{4}-[A-Z0-9]{4}')"; api_password || { bad "面板没准备好"; done_; exit 1; }
G 'cloud-init status --wait >/dev/null 2>&1; true' >/dev/null
echo "== 0 准备"
G 'export DEBIAN_FRONTEND=noninteractive; apt-get update -qq; apt-get install -y -qq lvm2 mdadm btrfs-progs xfsprogs zfsutils-linux wireguard-tools docker.io lxc lxc-templates lxcfs xz-utils bridge-utils linux-modules-extra-$(uname -r) >/dev/null 2>&1; for c in lvcreate mdadm mkfs.btrfs mkfs.xfs zpool wg docker lxc-create; do command -v $c >/dev/null || echo "没装上 $c"; done; lsblk -dno NAME,SIZE,SERIAL | tr "\n" ";"; ls /sys/class/net | tr "\n" " "' | sed 's/^/    /'
TOK=$(enroll); inst(){ "$1" "curl -fsSL $BG/nodelux/install-nodelux-agent.sh | bash -s -- '$TOK' '$BG' active-report"; }
R=$(inst G); SID=$(G cat /etc/nodelux/agent.json | J1 "d['sid']"); wait_online "$SID" 40 || { bad "探针没上线 :: $R"; done_; exit 1; }
# 取一次上报和系统看到的，对比；$1 说明，$2 应该计入流量的网卡，其余给 compare.py。数还在变的时候，两边取数差一两秒就对不上：隔几秒再比，三次都不对才算
cmp_(){ local t=$1 n=$2 i; shift 2; for i in 1 2 3; do ((i == 1)) || sleep 6; stat_of "$SID" > "$W/stat.json"; S root@127.0.0.1 sh -s < "$HERE/snap.sh" > "$W/snap.txt"; python3 "$HERE/compare.py" "$W/stat.json" "$W/snap.txt" "net=$n" "$@" > "$W/cmp.txt"; ! tail -1 "$W/cmp.txt" | grep -q "失败 0" || break; done; grep -E "FAIL|硬盘|各卷|流量|Swap|数据核对" "$W/cmp.txt"; check "$t" 'tail -1 "$W/cmp.txt" | grep -q "失败 0"' "$(grep FAIL "$W/cmp.txt")"; }
val(){ stat_of "$SID" | J1 "$1"; }
MAIN=$(G "ip -o route get 10.0.2.2 | sed 's/.* dev \([^ ]*\).*/\1/'"); echo "    主网卡 $MAIN"; N1=$(G "ip -o link | sed -n 's/^[0-9]*: \([^:@]*\).*52:54:00:09:00:01.*/\1/p'"); N2=$(G "ip -o link | sed -n 's/^[0-9]*: \([^:@]*\).*52:54:00:09:00:02.*/\1/p'"); N3=$(G "ip -o link | sed -n 's/^[0-9]*: \([^:@]*\).*52:54:00:09:00:03.*/\1/p'")
sleep 8; cmp_ "刚装好：数据对得上" "$MAIN,$N1,$N2,$N3"

echo "== 1 硬盘：LVM、软 RAID、btrfs（两块盘镜像 + 子卷）、ZFS（镜像 + 三个数据集）、5TB 大盘、重复挂载"
R=$(G 'set -e; d(){ lsblk -dno NAME,SERIAL | awk -v s=$1 "\$2==s{print \"/dev/\"\$1}"; }
pvcreate -q $(d x1) $(d x2) >/dev/null; vgcreate -q vg0 $(d x1) $(d x2) >/dev/null; lvcreate -q -y -L 3G -n data vg0 >/dev/null; mkfs.ext4 -q /dev/vg0/data; mkdir -p /mnt/lvm; mount /dev/vg0/data /mnt/lvm
mdadm --create /dev/md0 --run --level=1 --raid-devices=2 --metadata=1.2 $(d x3) $(d x4) >/dev/null 2>&1; mkfs.xfs -q /dev/md0; mkdir -p /mnt/md; mount /dev/md0 /mnt/md
mkfs.btrfs -q -m raid1 -d raid1 $(d x5) $(d x6); mkdir -p /mnt/btrfs /mnt/sub; mount $(d x5) /mnt/btrfs; btrfs -q subvolume create /mnt/btrfs/sub >/dev/null; mount -o subvol=sub $(d x5) /mnt/sub
zpool create tank mirror $(d x7) $(d x8); zfs create tank/a; zfs create tank/b
mkfs.xfs -q $(d big); mkdir -p /mnt/big; mount $(d big) /mnt/big; mkdir -p /mnt/again; mount --bind /mnt/big /mnt/again
for p in /mnt/lvm /mnt/md /mnt/btrfs /mnt/sub /tank/a /tank/b /mnt/big; do dd if=/dev/urandom of=$p/f bs=1M count=150 status=none; done; sync; zpool sync; echo 好了')
check "建好各种硬盘并各写 150MB" '[[ $R == *好了* ]]' "$R"; G 'df -h | grep -E "mnt|tank"; cat /proc/mdstat | sed -n 2,3p' | sed 's/^/    /'
sleep 36; cmp_ "硬盘总量、已用和 df 对得上" "$MAIN,$N1,$N2,$N3"
check "大于 2TB 的盘按 5TB 算" '[[ $(val "any(x[\"mount\"]==\"/mnt/big\" and x[\"total\"]>4.9*2**40 for x in d[\"disks\"])") == True ]]' "$(val "[(x['mount'],x['total']) for x in d['disks']]")"
check "重复挂载、子卷只算一次" '[[ $(val "sum(1 for x in d[\"disks\"] if x[\"mount\"] in (\"/mnt/big\",\"/mnt/again\")), sum(1 for x in d[\"disks\"] if x[\"mount\"] in (\"/mnt/btrfs\",\"/mnt/sub\"))") == "1 1" ]]' "$(val "[x['mount'] for x in d['disks']]")"
check "读写只算物理盘（不含 md、dm、zd）" '[[ $(val "[k for k in d[\"diskio\"][\"devices\"] if not k.startswith((\"vd\",\"sr\",\"fd\"))]") == "[]" ]]' "$(val "list(d['diskio']['devices'])")"

echo "== 2 读写速度"
G '(for i in $(seq 1 30); do dd if=/dev/zero of=/mnt/md/w bs=1M count=20 oflag=direct conv=notrunc status=none; sleep 1; done) >/dev/null 2>&1 &' >/dev/null; sleep 12
# 探针报的是最近一两秒的速度，而这里写一下停一秒，单看一次会忽高忽低：取 8 次的平均
A=$(G 'cat /proc/diskstats; date +%s.%N'); V=0; for i in 1 2 3 4 5 6 7 8; do sleep 1.5; V=$((V + $(val "int(d['diskio']['delta'].get('write_bytes_per_sec') or 0)"))); done; V=$((V / 8)); C=$(G 'cat /proc/diskstats; date +%s.%N')
read -r W1 <<<"$(python3 - "$A" "$C" <<'PY'
import sys
def p(t): L=t.strip().split("\n"); return sum(int(l.split()[9])*512 for l in L[:-1] if l.split()[2].startswith("vd") and l.split()[2].isalpha()), float(L[-1])
a,b=p(sys.argv[1]),p(sys.argv[2]); print(int((b[0]-a[0])/(b[1]-a[1])))
PY
)"; check "写入速度：探针 $((V>>20)) MB/s，系统 $((W1>>20)) MB/s（软 RAID 两块盘都算）" '(( V > W1*6/10 && V < W1*15/10 ))' "$V $W1"

echo "== 3 网卡：绑定、网桥、VLAN、WireGuard、隧道、Docker"
R=$(G "set -e; ip link add bond0 type bond mode active-backup miimon 100; ip link set $N1 down; ip link set $N2 down; ip link set $N1 master bond0; ip link set $N2 master bond0; ip link set bond0 up; ip addr add 10.9.0.21/24 dev bond0
ip link add br0 type bridge; ip link set $N3 master br0; ip link set $N3 up; ip link set br0 up; ip addr add 10.9.0.23/32 dev br0
ip link add link bond0 name bond0.5 type vlan id 5; ip link set bond0.5 up; ip link add mv0 link bond0 type macvlan; ip link set mv0 up
ip link add wg0 type wireguard; ip addr add 10.77.0.1/24 dev wg0; ip link set wg0 up; ip tuntap add tun9 mode tun; ip link set tun9 up; ip link add vx0 type vxlan id 9 dstport 4789 dev bond0; ip link set vx0 up; ip link add dm0 type dummy; ip link set dm0 up; echo 好了")
check "建好绑定网卡、网桥、VLAN、macvlan、WireGuard、tun、vxlan、dummy" '[[ $R == *好了* ]]' "$R"
G 'for i in 1 2; do curl -s --interface bond0 -o /dev/null http://10.9.0.2:18290/f; done; ip route add 10.9.0.2/32 dev br0 src 10.9.0.23 2>/dev/null; curl -s -m 60 --interface br0 -o /dev/null http://10.9.0.2:18290/f; ip route del 10.9.0.2/32 dev br0 2>/dev/null; true' >/dev/null
sleep 5; cmp_ "绑定网卡和网桥：只算物理网卡，每份流量只算一次" "$MAIN,$N1,$N2,$N3"
G 'docker run -d --name w alpine sleep 600; docker exec w sh -c "wget -q -O /dev/null http://10.0.2.2:18290/f"' >/dev/null 2>&1; sleep 5; cmp_ "Docker 容器里下载：docker0、veth 不重复算" "$MAIN,$N1,$N2,$N3"
G 'curl -s --limit-rate 5M -o /dev/null http://10.0.2.2:18290/f &' >/dev/null 2>&1 & sleep 8; V=$(val "d['net']['delta']['in']"); check "下载速度：限速 5 MB/s，探针报 $(python3 -c "print(round($V/2**20,1))") MB/s" '(( V > 4*1048576 && V < 65*104857 ))' "$V"; wait $! 2>/dev/null

echo "== 4 CPU、内存、Swap"
G 'nohup sh -c "timeout 40 yes >/dev/null" >/dev/null 2>&1 &' >/dev/null; sleep 12; V=$(val "round(d['cpu']['multi']*100)"); check "两核里跑满一核：CPU 使用率 $V%（应该 50% 左右）" '(( V >= 45 && V <= 65 ))' "$V"
G 'fallocate -l 1G /swapfile; chmod 600 /swapfile; mkswap -q /swapfile; swapon /swapfile; modprobe zram num_devices=1; echo 512M > /sys/block/zram0/disksize && mkswap -q /dev/zram0 && swapon -p 100 /dev/zram0; python3 -c "
import time
x=bytearray(2600*2**20)
for i in range(0,len(x),4096): x[i]=1
time.sleep(90)" >/dev/null 2>&1 &' >/dev/null 2>&1 &
sleep 70; cmp_ "内存占满、Swap（文件 + zram）用上时：数字对得上" "$MAIN,$N1,$N2,$N3"; wait $! 2>/dev/null

echo "== 5 Docker 容器里装探针（限制 256MB 内存）"
G 'docker rm -f w; docker run -d --name c1 -m 256m --cpus 1 --hostname c1 debian:12 sleep 3600; docker exec c1 sh -c "apt-get update -qq; apt-get install -y -qq curl ca-certificates cron procps"' >/dev/null 2>&1
CIN(){ S root@127.0.0.1 "docker exec -i c1 bash -c $(printf %q "$*")" 2>&1; }; HS=$SID; NB=$(nodes)
R=$(inst CIN); check "容器里装好" '[[ $R == *安装完成* ]]' "$R"; SID=$(CIN 'cat /etc/nodelux/agent.json' | J1 "d['sid']"); check "上线，算一台新的，不顶掉宿主机" 'wait_online "$SID" 40 && [[ $SID != "$HS" && $(online "$HS") == 1 && $(nodes) == $((NB+1)) ]]' "$SID $HS $(nodes)"
sleep 12; echo "    容器里看到的内存：$(CIN "free -m | sed -n 2p; cat /sys/fs/cgroup/memory.max; uptime -s; df -h / | tail -1" | tr '\n' ' ')"; echo "    探针报的：$(val "round(d['mem']['virtual']['total']/2**20), d['uptime'], d['host'].get('virtualizationSystem'), d['disk'], d['net']['deviceSelection']")"
stat_of "$SID" > "$W/stat.json"; S root@127.0.0.1 "docker exec -i c1 sh -s" < "$HERE/snap.sh" > "$W/snap.txt" 2>/dev/null; python3 "$HERE/compare.py" "$W/stat.json" "$W/snap.txt" disk=no net=eth0 > "$W/cmp.txt"; check "和容器里的系统命令对得上" 'tail -1 "$W/cmp.txt" | grep -q "失败 0"' "$(grep FAIL "$W/cmp.txt")"

echo "== 6 LXC 容器里装探针（限制 512MB 内存、1 核）"
R=$(G 'lxc-create -n l1 -t download -- -d debian -r bookworm -a amd64 2>&1 | tail -3; printf "lxc.cgroup2.memory.max = 512M\nlxc.cgroup2.memory.swap.max = 0\nlxc.cgroup2.cpuset.cpus = 0\n" >> /var/lib/lxc/l1/config; systemctl enable --now lxcfs; iptables -I FORWARD -i lxcbr0 -j ACCEPT; iptables -I FORWARD -o lxcbr0 -j ACCEPT; lxc-start -n l1 && sleep 12 && lxc-attach -n l1 -- bash -c "apt-get update -qq; apt-get install -y -qq curl ca-certificates procps >/dev/null 2>&1; command -v curl"')
LIN(){ S root@127.0.0.1 "lxc-attach -n l1 -- env PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin bash -c $(printf %q "$*")" 2>&1; }
if [[ $R == */curl* ]]; then
  R=$(inst LIN); check "LXC 里装好（systemd）" '[[ $R == *安装完成* && $R == *systemctl* ]]' "$R"; SID=$(LIN 'cat /etc/nodelux/agent.json' | J1 "d['sid']"); wait_online "$SID" 40; sleep 12
  echo "    lxcfs：$(G 'systemctl is-active lxcfs; ls /var/lib/lxcfs/proc; ls /usr/share/lxc/config/common.conf.d; grep -v "^#" /var/lib/lxc/l1/config' | tr '\n' ' ')"
  echo "    容器里看到的：$(LIN "free -m | sed -n 2,3p; nproc; uptime -p; df -h / | tail -1" | tr '\n' ' ')"; echo "    探针报的：$(val "round(d['mem']['virtual']['total']/2**20), d['mem']['swap']['total'], d['cpu']['cores_logical'], d['uptime'], d['host'].get('virtualizationSystem'), d['disk']")"
  stat_of "$SID" > "$W/stat.json"; S root@127.0.0.1 "lxc-attach -n l1 -- sh -s" < "$HERE/snap.sh" > "$W/snap.txt" 2>/dev/null; python3 "$HERE/compare.py" "$W/stat.json" "$W/snap.txt" net=eth0 > "$W/cmp.txt"; check "和 LXC 里的系统命令对得上（内存、Swap、核数、开机时长都是容器自己的）" 'tail -1 "$W/cmp.txt" | grep -q "失败 0"' "$(grep FAIL "$W/cmp.txt")"
  R=$(G 'lxc-stop -n l1 -r; sleep 10; true'); check "容器重启后自己起来" 'wait_online "$SID" 60' "$R"
else skip "LXC 容器没建起来：$(tail -c 300 <<<"$R")"; fi
check "面板日志没有报错" '! grep -E "level=ERROR|panic" "$W/panel.log"' "$(grep -E "level=ERROR|panic" "$W/panel.log" | head -5)"
done_
