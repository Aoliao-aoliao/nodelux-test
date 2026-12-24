#!/usr/bin/env bash
# 不能跑面板直装版的系统（Alpine、OpenWrt、FreeBSD）：面板跑在宿主机上，探针装进真虚拟机。
# 装 → 数据核对 → nlxa → 被结束后拉起 → 在线升级 → 真的重启 → 重装 → 卸载干净。用法：agentvm.sh <系统名> <程序包目录> [序号]
set -u
HERE=$(cd "$(dirname "$0")" && pwd); . "$HERE/lib.sh"
D=$1; PKG=$(realpath "$2"); IDX=${3:-1}; IDX=$((IDX+50)); MEM=512; CMPOPT=""
latest(){ curl -fsSL "$1" | grep -oE "$2" | sort -V | uniq | tail -1; }
OW=https://downloads.openwrt.org/releases; FB=https://download.freebsd.org/releases
case "$D" in
  alpine) U0=https://dl-cdn.alpinelinux.org/alpine/latest-stable/releases/cloud; IMG=$U0/$(latest $U0/ 'alpine-[0-9.]+-x86_64-cloudinit-r[0-9]+\.qcow2') ;;
  openwrt24|openwrt25) v=$(latest $OW/ "$([[ $D == openwrt24 ]] && echo '24\.10' || echo '25\.12')\.[0-9]+"); MEM=256
    t=$([[ $D == openwrt24 ]] && echo squashfs || echo ext4); IMG=$OW/$v/targets/x86/64/openwrt-$v-x86-64-generic-$t-combined.img.gz ;;
  freebsd14) v=$(latest $FB/CI-IMAGES/ '14\.[0-9]+-RELEASE'); IMG=$FB/CI-IMAGES/$v/amd64/Latest/$(latest $FB/CI-IMAGES/$v/amd64/Latest/ 'FreeBSD-14[A-Za-z0-9.-]*BASIC-CI-ufs\.raw\.xz') ;;
  freebsd15) v=$(latest $FB/VM-IMAGES/ '15\.[0-9]+-RELEASE'); IMG=$FB/VM-IMAGES/$v/amd64/Latest/FreeBSD-$v-amd64-BASIC-CLOUDINIT-zfs.qcow2.xz; MEM=1024 ;;
  openwrtmips) v=$(latest $OW/ '24\.10\.[0-9]+'); MEM=256; U0=$OW/$v/targets/malta/le; IMG=$U0/$(latest $U0/ 'openwrt-[0-9.]+-malta-le-rootfs-ext4\.img\.gz'); KIMG=$U0/$(latest $U0/ 'openwrt-[0-9.]+-malta-le-vmlinux\.elf') ;;
  *) echo "不认识的系统：$D"; exit 2 ;;
esac
echo "######## $D（内存 ${MEM}MB） $IMG"
vm_prepare; F=$(vm_image "$IMG") || { bad "下载系统镜像 $IMG"; done_; exit 1; }
K=$(cat "$VMROOT/key.pub"); SP=$((22000+IDX)); VM_SHELL=/bin/sh; VM_NET="-netdev user,id=n0,hostfwd=tcp:127.0.0.1:$SP-:22 -device virtio-net-pci,netdev=n0"   # 面板在宿主机上，不用转发 5555
case "$D" in
  alpine) VM_USERDATA='runcmd: [ "sed -i s/^root:!/root:*/ /etc/shadow", "sed -i s/^tester:!/tester:*/ /etc/shadow" ]' ;;
  openwrt*) VM_NOSEED=1; VM_DISK=1G; VM_NET="-netdev user,id=lan,net=192.168.1.0/24,dhcpstart=192.168.1.100,hostfwd=tcp:127.0.0.1:$SP-192.168.1.1:22 -device virtio-net-pci,netdev=lan -netdev user,id=wan -device virtio-net-pci,netdev=wan" ;;
esac
if [[ $D == openwrt* ]]; then # 登录 shell 会先打印欢迎横幅，这里不用它；PATH 和登录后的一样（下面会核对）
  G(){ S root@127.0.0.1 "$*" 2>&1; }
fi
if [[ $D == openwrtmips ]]; then # 小端 MIPS 路由器：整机模拟（没有 KVM，慢一些）
  command -v qemu-system-mipsel >/dev/null || sudo apt-get install -y -qq qemu-system-mips >/dev/null; K0=$(vm_image "$KIMG") || { bad "下载内核 $KIMG"; done_; exit 1; }
  vm_boot(){ N=$1; W=$VMROOT/$N; mkdir -p "$W"; PP=$((15500+$2)); qemu-img create -q -f qcow2 -b "$3" -F raw "$W/disk.qcow2" 512M
    qemu-system-mipsel -M malta -m "$4" -kernel "$K0" -append "root=/dev/sda rootwait console=ttyS0" -drive "file=$W/disk.qcow2,if=ide,format=qcow2,cache=unsafe" ${VM_NET//virtio-net-pci/pcnet} \
      -display none -serial "file:$W/console.log" -monitor "unix:$W/mon.sock,server,nowait" -daemonize -pidfile "$W/pid"; }
fi
if [[ $D == freebsd* ]]; then # 第一次开机时执行：允许 root 用钥匙登录
  vm_seed(){ printf '#!/bin/sh\nmkdir -p /root/.ssh; echo "%s" > /root/.ssh/authorized_keys; chmod 700 /root/.ssh; chmod 600 /root/.ssh/authorized_keys\necho "PermitRootLogin yes" >> /etc/ssh/sshd_config\nsysrc sshd_enable=YES; service sshd restart || service sshd start\n' "$K" > "$W/user-data"
    printf 'instance-id: i-1\nlocal-hostname: vm-%s\n' "$N" > "$W/meta-data"; genisoimage -quiet -output "$W/seed.img" -volid cidata -joliet -rock "$W/user-data" "$W/meta-data"; }
fi
vm_boot "$D" "$IDX" "$F" "$MEM" $([[ $D == openwrtmips ]] || echo "-uuid $(cat /proc/sys/kernel/random/uuid)") || { bad "虚拟机起不来"; done_; exit 1; }
trap 'vm_kill; kill ${PANEL:-} 2>/dev/null' EXIT
J=$W/jar; PP=$((15500+IDX)); B=http://127.0.0.1:$PP; BG=http://10.0.2.2:$PP; 
V1=$(J1 "d['stable']" < "$PKG/releases/manifest.json"); V2=$(J1 "d['dev']" < "$PKG/releases/manifest.json"); A1=$(sed -n 's/^var Version = "\(.*\)"/\1/p' "$HERE/../../../internal/protocol/protocol.go")
panel(){ [[ -z ${PANEL:-} ]] || { kill "$PANEL"; wait "$PANEL" 2>/dev/null; }; mkdir -p "$W/$1" "$W/data"; tar xzf "$PKG/releases/$1/nodelux-$1-linux-amd64.tar.gz" -C "$W/$1"; mkdir -p "$W/data/agents"; cp -f "$W/$1"/agents/* "$W/data/agents/"
  "$W/$1/nodelux-panel" serve --listen "127.0.0.1:$PP" --data "$W/data" >> "$W/panel.log" 2>&1 & PANEL=$!; wait_http "$B/health" 30; }
panel "$V1"; api_login "$("$W/$V1/nodelux-panel" login --data "$W/data" | grep -oE '[A-Z0-9]{4}-[A-Z0-9]{4}')"; api_password || { bad "面板没准备好"; tail "$W/panel.log"; done_; exit 1; }
vm_wait 150 || { bad "虚拟机没有启动成功（SSH 连不上）"; console 4000; done_; exit 1; }
TOK=$(enroll); URL=$BG/nodelux/install-nodelux-agent.sh; CMD="curl -fsSL $URL | bash -s -- '$TOK' '$BG' active-report"
procs(){ G 'if command -v pgrep >/dev/null; then pgrep -f "[n]odelux-agent run"; else for p in /proc/[0-9]*; do case "$(tr "\000" " " < $p/cmdline 2>/dev/null)" in */nodelux-agent\ run*) echo ${p#/proc/};; esac; done; fi' | tr '\n' ' '; }
newpid(){ local i p; for i in $(seq 1 "${2:-30}"); do p=$(procs); [[ -n $p && $p != "$1" ]] && return 0; sleep 1; done; return 1; }

echo "== 0 系统"
[[ $D != openwrt* ]] || check "登录后的 PATH 和这里测试用的一样" '[[ $(G ". /etc/profile >/dev/null 2>&1; echo \$PATH") == "$(G "echo \$PATH")" ]]' "$(G '. /etc/profile; echo $PATH')"
G 'cat /etc/openwrt_release 2>/dev/null | grep -E "RELEASE|TARGET"; grep PRETTY /etc/os-release; uname -a; echo "PATH=$PATH"; df -h 2>/dev/null || df; free 2>/dev/null; for c in bash curl wget uclient-fetch fetch sudo opkg apk pkg crontab pgrep pkill lsof logread; do command -v $c >/dev/null 2>&1 && printf "有 %s；" $c || printf "缺 %s；" $c; done; echo; cat /proc/mounts 2>/dev/null | grep -vE "proc|sysfs|cgroup|devpts" || mount' | sed 's/^/    /'

echo "== 1 装探针"
R=$(G "$CMD"); echo "    什么都没装时直接运行安装命令：$(tr '\n' ' ' <<<"$R" | cut -c1-300)"
case "$D" in
  alpine) R=$(G 'apk add bash curl') ;;
  openwrt24|openwrtmips) R=$(G 'opkg update && opkg install bash curl') ;;
  openwrt25) R=$(G 'opkg update && opkg install bash curl'); echo "    文档写的 opkg 命令：$(tail -2 <<<"$R" | tr '\n' ' ')"; R=$(G 'apk update && apk add bash curl') ;;
  freebsd*) R=$(G 'env ASSUME_ALWAYS_YES=yes pkg install -y bash curl') ;;
esac
check "装好 bash 和 curl" '[[ $(G "command -v bash && command -v curl" | wc -l) -eq 2 ]]' "$R"
USID=""
if [[ $D == alpine || $D == freebsd* ]]; then # 先用普通账号装（没有 systemd，靠 cron 开机自启），后面 root 装时应该自动停用它
  if [[ $D == freebsd* ]]; then G 'pw useradd tester -m -s /bin/sh; id tester'; U(){ G "cd /; su tester -c $(printf %q "$*")"; }; fi   # 不用 su -l：登录时系统会打印一段小贴士
  R=$(U "$CMD"); echo "$R" | sed 's/^/    | /'; check "普通账号安装完成，写明功能受限" '[[ $R == *安装完成* && $R == *不是\ root* ]]' "$R"
  USID=$(U 'cat ~/.nodelux/agent.json' | J1 "d['sid']" 2>/dev/null); check "普通账号的探针上线" 'wait_online "$USID" 60' "$(U 'tail -5 ~/.nodelux/agent.log')"
  if [[ $D == alpine ]]; then # 云镜像里 cron 默认没开
    check "cron 没开：写明重启后不会自己起来，怎么打开" '[[ $R == *没看到系统的定时服务* && $R == *rc-update\ add\ crond* && $R != *开机由\ cron* ]]' "$R"
    G 'rc-update add crond; rc-service crond start' >/dev/null; R=$(U "$CMD")
  fi
  check "cron 开着：写明开机由 cron 拉起，不多出提醒" '[[ $R == *开机由\ cron\ 拉起* && $R != *没看到* && $(procs | wc -w) -eq 1 ]]' "$(procs) $R"
  vm_reboot
  check "重启后普通账号的探针自己起来" 'wait_online "$USID" 120' "$(U 'crontab -l; tail -5 ~/.nodelux/agent.log') $(G 'ps aux | grep -i cron')"
fi
CSH=":"; [[ $D != freebsd14 ]] || CSH="pw usermod root -s /bin/csh"   # FreeBSD 13 及更早的 root 默认用 csh：这台上装的时候换成它，顺便验证
R=$(G "$CSH; $CMD; grep ^root: /etc/passwd; ${CSH/csh/sh}"); echo "$R" | sed 's/^/    | /'; check "安装完成" '[[ $R == *安装完成* ]]' "$R"
[[ -z $USID ]] || check "自动停用普通账号的探针" '[[ $R == *已停用账号\ tester* && -z $(U "ls -d ~/.nodelux 2>/dev/null; crontab -l 2>/dev/null | grep nodelux") && $(procs | wc -w) -eq 1 ]]' "$(procs) $(U 'ls -d ~/.nodelux; crontab -l')"
SID=$(G cat /etc/nodelux/agent.json | J1 "d['sid']" 2>/dev/null); check "上线" 'wait_online "$SID" 60' "$(procs) $(G 'tail -5 /var/log/nodelux-agent.log; logread -e nodelux | tail -5')"
sleep 12; stat_of "$SID" > "$W/stat.json"; S root@127.0.0.1 sh -s < "$HERE/snap.sh" > "$W/snap.txt"
python3 "$HERE/compare.py" "$W/stat.json" "$W/snap.txt" | tee "$W/cmp.txt"; check "数据和系统命令对得上" 'tail -1 "$W/cmp.txt" | grep -q "失败 0"' "$(grep FAIL "$W/cmp.txt")"

if [[ $D == freebsd* ]]; then # 网卡聚合：地址挪到 lagg0 上，同一份流量 vtnet0 和 lagg0 都会计数（重启后恢复原样）
  G 'echo "ifconfig lagg0 create; ifconfig vtnet0 inet 10.0.2.15 delete; ifconfig lagg0 laggproto failover laggport vtnet0 inet 10.0.2.15/24 up; route delete default; route add default 10.0.2.2" > /tmp/l.sh; nohup sh /tmp/l.sh >/tmp/l.log 2>&1 &' >/dev/null; sleep 6
  G "for i in 1 2 3 4 5 6; do curl -s -o /dev/null $BG/nodelux/agent/nodelux-agent-linux-amd64; done" >/dev/null; sleep 12
  stat_of "$SID" > "$W/stat.json"; S root@127.0.0.1 sh -s < "$HERE/snap.sh" > "$W/snap.txt"; python3 "$HERE/compare.py" "$W/stat.json" "$W/snap.txt" net=vtnet0 > "$W/cmp.txt"; grep 流量 "$W/cmp.txt"
  check "网卡聚合：同一份流量只算一次" '[[ -s $W/cmp.txt ]] && ! grep -q "FAIL.*流量" "$W/cmp.txt"' "$(G 'ifconfig lagg0; cat /tmp/l.log')"
  # 网络盘和重复挂载（nullfs）：不算进这台机器的硬盘；网络盘断线时读容量会卡住，探针不能跟着停报
  R=$(G 'mkdir -p /nx/share /nx/nfs /nx/null; echo "/nx/share -maproot=root localhost" > /etc/exports; for s in rpcbind mountd nfsd; do service $s onestart >/dev/null 2>&1; done; sleep 2; mount -t nfs -o nfsv3 localhost:/nx/share /nx/nfs; mount_nullfs /usr /nx/null; mount | grep /nx/')
  check "挂上网络盘和重复挂载" '[[ $R == *"/nx/nfs (nfs"* && $R == *"/nx/null (nullfs"* ]]' "$R"; sleep 45
  stat_of "$SID" > "$W/stat.json"; S root@127.0.0.1 sh -s < "$HERE/snap.sh" > "$W/snap.txt"; python3 "$HERE/compare.py" "$W/stat.json" "$W/snap.txt" net=vtnet0 > "$W/cmp.txt"; grep -E "硬盘总量|硬盘已用|各卷" "$W/cmp.txt"
  check "网络盘、重复挂载不算进硬盘" '[[ -s $W/cmp.txt ]] && ! grep -q "FAIL.*硬盘" "$W/cmp.txt"' "$R"
  G 'service nfsd onestop' >/dev/null; sleep 75; check "网络盘断线后探针照常上报" 'reporting "$SID"' "$(procs) $(G 'procstat -kk -a 2>/dev/null | grep nodelux | head -5')"
  G 'service nfsd onestart; sleep 2; umount -f /nx/nfs; umount /nx/null; rm -rf /nx /etc/exports' >/dev/null; wait_online "$SID" 60
fi

echo "== 2 nlxa（照安装完成时的提示输入）"
R=$(G nlxa status); check "登录后直接输入 nlxa status 能用" '[[ $R == *运行中* ]]' "$R"
X=$(G 'command -v nlxa || ls /usr/local/bin/nlxa'); R=$(G "$X status --json"); echo "    管理方式：$(J1 "d['service']" <<<"$R")"; check "status --json：运行中" '[[ $(J1 "d[\"service\"][\"running\"]" <<<"$R") == True ]]' "$R"
P=$(procs); R=$(G "$X restart"); check "restart" '[[ $R == *已重启* ]] && newpid "$P" && wait_online "$SID" 40' "$R"
R=$(G "$X auto-upgrade off && $X public-ip off && $X public-ip on"); check "开关" '[[ $R == *已关闭自动升级，* && $R == *已打开上报* ]] && wait_online "$SID" 40' "$R"
R=$(G "$X exec on"); echo "    exec on：$R"
if [[ $D == freebsd* ]]; then check "exec on：写明只有 Linux 支持" '[[ $R == *只有\ Linux* ]]' "$R"
else wait_online "$SID" 40; R=$(runscript "$SID" 'echo run-$((6*7)); id -u; uname -s'); check "exec on 后能在节点上运行脚本" '[[ $R == *run-42* && $R == *Linux* && $R == *exitCode\":\ 0[,}]* ]]' "$R"; fi
R=$(G "$X logs"); if [[ $D == openwrt* ]]; then echo "    logs：$(tail -2 <<<"$R" | tr '\n' ' ')"; R=$(G 'logread -e nodelux'); check "logread -e nodelux 有内容" '[[ $R == *已连接面板* ]]' "$R"; else check "logs 有内容" '[[ $R == *已连接面板* ]]' "$R"; fi
R=$(G "$X mode passive 9999; sleep 2; curl -s -m 5 http://127.0.0.1:9999/nodelux/challenge; $X mode active"); check "被动、主动切换" '[[ $R == *nonce* && $R == *已切回主动模式* ]] && wait_online "$SID" 40' "$R"
P=$(procs); G "kill -9 $P" >/dev/null; check "探针意外退出后自动拉起" 'newpid "$P" $([[ $D == freebsd* ]] && echo 340 || echo 40) && wait_online "$SID" 40' "$P → $(procs) $(G 'crontab -l')"   # FreeBSD 用 cron 管，最多等 5 分钟
[[ -n $(procs) ]] || { G "$X restart" >/dev/null; wait_online "$SID" 40; }

echo "== 3 探测"
post -d '{"name":"tcp","host":"10.0.2.2","port":'$PP',"test_type":"tcping","address_family":"auto","mode":"all","auto_assign":"all","node_ids":[]}' "$B/api/admin/monitor/targets" >/dev/null
post -d '{"name":"ping","host":"10.0.2.2","test_type":"ping","address_family":"auto","mode":"all","auto_assign":"all","node_ids":[]}' "$B/api/admin/monitor/targets" >/dev/null
post -d '{"name":"web","test_type":"http","mode":"all","auto_assign":"all","node_ids":[],"probe_config":{"version":2,"enabled":true,"url":"'$BG'/health","method":"GET","bodyType":"json","expectedStatus":[],"assertion":{"operator":"","value":""},"followRedirects":true,"timeoutSec":10,"publicStatusEnabled":true}}' "$B/api/admin/monitor/targets" >/dev/null
post -d '{"name":"https","test_type":"http","mode":"all","auto_assign":"all","node_ids":[],"probe_config":{"version":2,"enabled":true,"url":"https://example.com/","method":"GET","bodyType":"json","expectedStatus":[],"assertion":{"operator":"","value":""},"followRedirects":true,"timeoutSec":10,"publicStatusEnabled":true}}' "$B/api/admin/monitor/targets" >/dev/null
sleep 65; R=$(get "$B/api/admin/monitor/targets"); echo "$R" | python3 -c "import json,sys; [print('    ', t['test_type'], t['name'], t['display_status'], t.get('display_text'), t.get('latest_avg_time')) for t in json.load(sys.stdin)['data']]"
mtr(){ local t i r; t=$(post -d "{\"host\":\"$1\",\"count\":3}" "$B/api/admin/v1/servers/$SID/mtr/diagnose" | J1 "d['data']['taskId']"); for i in $(seq 1 60); do r=$(get "$B/api/admin/v1/servers/$SID/manual-diagnosis/tasks/$t"); [[ $r =~ \"status\":\"(done|failed|canceled|expired)\" ]] && break; sleep 1; done; echo "$r"; }
hops(){ J1 "' → '.join(str(h.get('host'))+'('+str(h.get('avgMs'))+')' for h in ((d['data'].get('result') or {}).get('hops') or [])) or d['data'].get('error')" <<<"$1"; }
echo "    到公网的路由（虚拟机的网络是模拟的，只作参考）：$(hops "$(mtr 1.1.1.1)")"
R=$(mtr 10.0.2.2); check "路由检测能用：$(hops "$R")" '[[ $(J1 "d[\"data\"][\"result\"][\"reached\"]" <<<"$R") == True ]]' "$R"
R=$(get "$B/api/admin/monitor/targets"); check "TCPing、Ping、HTTP、HTTPS 都有数据" '[[ $(J1 "all((t.get(\"latest_avg_time\") or 0)>0 for t in d[\"data\"])" <<<"$R") == True ]]' "$(echo "$R" | cut -c1-600)"

echo "== 4 在线升级、重启、重装"
panel "$V2"; api_pwlogin; wait_online "$SID" 90; F=$W/data/agents/nodelux-agent-$(G uname -s | tr A-Z a-z)-$([[ $D == openwrtmips ]] && echo mipsle || echo amd64)
up(){ T=200 post -X POST "$B/admin/servers/$SID/probe-upgrade"; }; keep(){ [[ $(agent_ver "$SID") == "$A1" && $(G /usr/local/bin/nodelux-agent version) == "$A1" ]] && wait_online "$SID" 40; }
cp "$F" "$W/ok.bin"; cp "$F.sig" "$W/ok.sig"; cp "$PKG/broken/$(basename "$F")" "$PKG/broken/$(basename "$F").sig" "$W/data/agents/"
R=$(up); check "签名对、但新版本运行不了：拒绝升级，旧版本继续跑" '[[ $R == *试运行失败* ]] && keep' "$R"; cp "$W/ok.bin" "$F"; cp "$W/ok.sig" "$F.sig"
if [[ $D == openwrt* ]]; then # 路由器存储小：写满了也要说清楚，原来的探针继续跑
  G 'dd if=/dev/zero of=/nx-fill bs=4096 2>/dev/null; sync; df / | tail -1' | sed 's/^/    存储写满：/'
  R=$(up); check "存储满了在线升级：写明空间不足，旧版本继续跑" '[[ $R == *空间不足* ]] && keep' "$R"
  R=$(G "$CMD"); check "存储满了重新安装：写明空间不足，旧版本继续跑" '[[ $R == *空间不足* && $R != *安装完成* ]] && keep' "$R"; G 'rm -f /nx-fill; sync'
fi
R=$(up); check "面板下发在线升级 $A1 → $V2" '[[ $R == *"已升级到 v$V2"* ]] && wait_ver "$SID" "$V2" 60' "$R"
vm_reboot; RB=$?; check "机器真的重启了一次" '[[ $RB == 0 ]]' "$(console 1500)"
check "重启后探针自己起来，还是新版本" 'wait_online "$SID" 120 && [[ $(agent_ver "$SID") == "$V2" ]]' "$(procs) $(G 'crontab -l; ls /etc/rc.d 2>/dev/null | grep nodelux; rc-status 2>/dev/null; tail -5 /var/log/nodelux-agent.log')"
NB=$(nodes); R=$(G "$CMD"); SID2=$(G cat /etc/nodelux/agent.json | J1 "d['sid']")
if [[ $D == openwrtmips ]]; then echo "    路由器没有固定的机器编号，重启后重装会算成新节点：$SID → $SID2，节点数 $NB → $(nodes)"; SID=$SID2; check "重装成功" '[[ $R == *安装完成* ]] && wait_online "$SID" 60 && [[ $(procs | wc -w) -eq 1 ]]' "$(procs) $R"
else check "重装：成功，还是原来的节点" '[[ $R == *安装完成* && $(nodes) == "$NB" && $SID2 == "$SID" ]] && wait_online "$SID" 60 && [[ $(procs | wc -w) -eq 1 ]]' "$NB → $(nodes) $(procs) $R"; fi

echo "== 5 卸载"
R=$(G "$X uninstall --yes"); sleep 1; check "nlxa uninstall：进程、服务、文件都没了" '[[ $R == *已卸载* && -z $(procs) ]]' "$R $(procs)"
R=$(G 'find / -iname "*nodelux*" -not -path "/proc/*" -not -path "/sys/*" 2>/dev/null; find /usr /etc -name "nlxa*" 2>/dev/null; crontab -l 2>/dev/null | grep nodelux'); check "机器上没有留下我们的文件" '[[ -z $R ]]' "$R"
G "$CMD" >/dev/null; R=$(G "curl -fsSL $URL | bash -s -- uninstall"); sleep 1; R2=$(G 'find / -iname "*nodelux*" -not -path "/proc/*" -not -path "/sys/*" 2>/dev/null; crontab -l 2>/dev/null | grep nodelux'); check "用脚本卸载：也干净" '[[ $R == *已卸载* && -z $(procs) && -z $R2 ]]' "$R $(procs) $R2"
if [[ $D == alpine ]]; then
  echo "== 6 面板"; python3 "$HERE/../fakegh.py" --listen "127.0.0.1:$((18200+IDX))" --site-url "http://10.0.2.2:$((18200+IDX))" --releases "$PKG/releases" >/dev/null 2>&1 & wait_http "http://127.0.0.1:$((18200+IDX))/health" 20; SITE=http://10.0.2.2:$((18200+IDX))
  R=$(G "curl -fsSL $SITE/install-native.sh | bash"); check "直装版：写明需要 systemd" '[[ $R == *需要\ systemd* ]]' "$R"
  R=$(G "curl -fsSL $SITE/install.sh | bash"); echo "    Docker 版（没装 Docker）：$(tail -3 <<<"$R" | tr '\n' ' ')"
  R=$(G "apk add docker docker-cli-compose >/dev/null && rc-update add docker default && rc-service docker start; sleep 3; echo 127.0.0.1 api.ipify.org >> /etc/hosts; curl -fsSL $SITE/install.sh | bash -s -- --ip"); check "先装好 Docker：Docker 版能装，查不到公网 IP 时也给出登录码" '[[ $R == *安装完成* && $R == *访问地址* && $R == *首次登录码* ]]' "$R"
  R=$(G nlx status); check "nlx status" '[[ $R == *运行正常* ]]' "$R"
  R=$(G nlx auto-update on); R2=$(G nlx auto-update); check "没有 systemd 时打开自动更新：写明开不了，面板照常运行" '[[ $R == *没有\ systemd* && $R2 == *关闭* && $(G nlx status) == *运行正常* ]]' "$R ---- $R2"; vm_reboot; sleep 20; R=$(G nlx status); check "重启后面板自己起来" '[[ $R == *运行正常* ]]' "$R"
  R=$(G nlx update --image-tag=dev); check "nlx update 升到 $V2" '[[ $R == *已升级到\ $V2* && $(G nlx version) == "$V2" && $(G nlx status) == *运行正常* ]]' "$R"
  R=$(G nlx uninstall --purge-data --yes); check "卸载并删除数据：容器、镜像、目录、命令都没了" '[[ $R == *删除全部数据* && -z $(G "docker ps -aq; docker images -q nodelux/nodelux; ls -d /opt/nodelux /usr/local/bin/nlx /usr/bin/nlx 2>/dev/null") ]]' "$R $(G 'docker ps -a; docker images; ls -d /opt/nodelux /usr/local/bin/nlx')"
fi
check "面板日志没有报错" '! grep -E "level=ERROR|panic" "$W/panel.log"' "$(grep -E "level=ERROR|panic" "$W/panel.log" | head -5)"
done_
