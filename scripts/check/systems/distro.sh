#!/usr/bin/env bash
# 在真虚拟机里从头到尾装一遍：出错提示 → 面板直装版 → 普通账号装探针 → 重启 → root 装探针 → 数据核对 → nlxa → 升级和换回
# → 重启 → 重装 → 卸载干净 → Docker 版。用法：distro.sh <系统名> <程序包目录> [序号]
# 系统名写 local：直接装在这台机器上（ARM 真机用），不能重启的几项跳过
set -u
HERE=$(cd "$(dirname "$0")" && pwd); . "$HERE/lib.sh"
D=$1; PKG=$(realpath "$2"); IDX=${3:-1}; DOCKER=${DOCKER:-1}; MEM=1024; LOCAL=0; HOSTIP=10.0.2.2
UC=https://cloud-images.ubuntu.com; DC=https://cloud.debian.org/images/cloud; RK=https://dl.rockylinux.org/pub/rocky; AL=https://repo.almalinux.org/almalinux
FD=https://dl.fedoraproject.org/pub/fedora/linux/releases; SU=https://download.opensuse.org/distribution/leap; OC=https://mirrors.tencent.com/opencloudos
last(){ curl -fsSL --retry 3 "$1" | grep -oE "$2" | sort -V | tail -1; }   # 网页里符合的名字，取最新的一个
fast(){ # 同一个文件在几个镜像站都有：各下载几秒，打印最快的那个地址
  local u v b=0 r=$1; for u in "$@"; do v=$(curl -fsSL -r 0-30000000 -m 8 -o /dev/null -w '%{speed_download}' "$u" 2>/dev/null); v=${v%.*}; echo "    $((${v:-0}/1024)) KB/s $u" >&2; if (( ${v:-0} > b )); then b=$v; r=$u; fi; done; echo "$r"; }
case "$D" in
  debian11) IMG=$DC/bullseye/latest/debian-11-genericcloud-amd64.qcow2; MEM=512 ;;
  debian12) IMG=$DC/bookworm/latest/debian-12-genericcloud-amd64.qcow2; MEM=512 ;;
  debian13) IMG=$DC/trixie/latest/debian-13-genericcloud-amd64.qcow2; MEM=512 ;;
  ubuntu20) IMG=$UC/focal/current/focal-server-cloudimg-amd64.img; MEM=512 ;;
  ubuntu22) IMG=$UC/jammy/current/jammy-server-cloudimg-amd64.img ;;
  ubuntu24) IMG=$UC/noble/current/noble-server-cloudimg-amd64.img ;;
  ubuntu26) IMG=$UC/resolute/current/resolute-server-cloudimg-amd64.img ;;
  centos7)  IMG=https://cloud.centos.org/centos/7/images/CentOS-7-x86_64-GenericCloud-2009.qcow2 ;;
  rocky8|rocky9|rocky10) v=${D#rocky}; IMG=$RK/$v/images/x86_64/Rocky-$v-GenericCloud-Base.latest.x86_64.qcow2; MEM=1536 ;;
  alma8|alma9|alma10)    v=${D#alma};  IMG=$AL/$v/cloud/x86_64/images/AlmaLinux-$v-GenericCloud-latest.x86_64.qcow2; MEM=1536 ;;
  fedora)   IMG=$FD/45/Cloud/x86_64/images/Fedora-Cloud-Base-Generic-45-1.4.x86_64.qcow2; MEM=1536 ;;
  leap15)   IMG=$SU/15.6/appliances/openSUSE-Leap-15.6-Minimal-VM.x86_64-Cloud.qcow2 ;;
  leap16)   IMG=$SU/16.0/appliances/Leap-16.0-Minimal-VM.x86_64-Cloud.qcow2 ;;
  arch)     IMG=https://geo.mirror.pkgbuild.com/images/latest/Arch-Linux-x86_64-cloudimg.qcow2 ;;
  amzn2023) IMG=https://cdn.amazonlinux.com/al2023/os-images/latest/kvm/$(curl -fsSL https://cdn.amazonlinux.com/al2023/os-images/latest/kvm/ | grep -oE 'al2023-kvm[A-Za-z0-9._-]*x86_64\.xfs\.gpt\.qcow2' | head -1) ;;
  openeuler22|openeuler24) v=$([[ $D == openeuler22 ]] && echo 22.03 || echo 24.03)-LTS-SP4; u=openEuler-$v/virtual_machine_img/x86_64/openEuler-$v-x86_64.qcow2.xz; MEM=1536; VM_NOSEED=1
    SUM=$(curl -fsSL -m 60 --retry 3 "https://repo.openeuler.org/$u.sha256sum" | cut -c1-64)   # 官方站下载慢，从镜像站下载，用官方的校验值核对
    IMG=$(fast https://repo.openeuler.org/$u https://mirrors.aliyun.com/openeuler/$u https://mirrors.huaweicloud.com/openeuler/$u https://mirrors.tuna.tsinghua.edu.cn/openeuler/$u https://mirror.sjtu.edu.cn/openeuler/$u https://mirrors.dotsrc.org/openeuler/$u) ;;
  anolis8)  IMG=https://mirrors.openanolis.cn/anolis/8.10/isos/GA/x86_64/AnolisOS-8.10-x86_64-ANCK.qcow2; MEM=1536; VM_NOSEED=1 ;;
  anolis23) IMG=https://mirrors.openanolis.cn/anolis/23.5/isos/GA/x86_64/AnolisOS-23.5-x86_64.qcow2; MEM=1536; VM_NOSEED=1 ;;
  opencloud8) u=$OC/8/images/x86_64/; IMG=$u$(last "$u" 'OpenCloudOS-GenericCloud-8[0-9.]*-[0-9.]*\.x86_64\.qcow2'); MEM=1536 ;;
  opencloud9) u=$OC/9/images/qcow2/x86_64/; u=$u$(last "$u" '2[0-9]{7}\.[0-9]+')/; IMG=$u$(last "$u" 'OpenCloudOS-GenericCloud-9[0-9.]*-[0-9.]*\.x86_64\.qcow2'); MEM=1536 ;;
  oracle9)  IMG=$(last https://yum.oracle.com/oracle-linux-templates.html 'https://[^"<>]*/OL9U[0-9]+_x86_64-kvm-b[0-9]+\.qcow2'); MEM=1536 ;;
  alinux3)  IMG=$(last https://mirrors.aliyun.com/alinux/3/image/ 'https://[^"<> ]*/aliyun_3_x64_20G_nocloud_alibase_[0-9]+\.qcow2'); MEM=1536 ;;
  local) LOCAL=1; HOSTIP=127.0.0.1; MEM=$(free -m | awk '/^Mem/{print $2}') ;;
  *) echo "不认识的系统：$D"; exit 2 ;;
esac
echo "######## $D（内存 ${MEM}MB）"
if [[ $LOCAL == 1 ]]; then local_prepare || { bad "本机没准备好"; done_; exit 1; }
else
  echo "    镜像：$IMG"; vm_prepare; F=$(vm_image "$IMG") || { bad "下载系统镜像 $IMG"; done_; exit 1; }
  [[ -z ${SUM:-} ]] || [[ $(sha256sum "$VMROOT/img/$(basename "$IMG")") == "$SUM "* ]] || { bad "系统镜像和官方的校验值对不上：$IMG"; done_; exit 1; }
  [[ -z ${VM_NOSEED:-} ]] || F=$(vm_inject "$F") || { bad "登录钥匙写不进系统镜像"; done_; exit 1; }
  [[ $D != @(amzn2023|opencloud*|oracle9|alinux3) ]] || VM_USERDATA="runcmd:
  - mkdir -p /root/.ssh; echo '$(cat "$VMROOT/key.pub")' > /root/.ssh/authorized_keys; chmod 700 /root/.ssh; chmod 600 /root/.ssh/authorized_keys; restorecon -R /root/.ssh; sed -i '/^PermitRootLogin/d' /etc/ssh/sshd_config; echo 'PermitRootLogin prohibit-password' >> /etc/ssh/sshd_config; systemctl restart sshd"   # 这几个系统默认不让 root 用钥匙登录
  vm_boot "$D" "$IDX" "$F" "$MEM" || { bad "虚拟机起不来"; done_; exit 1; }
fi
trap 'vm_kill; kill "$(cat "$W/site.pid" 2>/dev/null)" 2>/dev/null' EXIT
J=$W/jar; B=http://127.0.0.1:$PP; BG=http://$HOSTIP:$PP; SITE=http://$HOSTIP:$((18200+IDX))
site_start "$PKG" $((18200+IDX)) "$SITE" || { bad "临时下载源没起来"; cat "$W/site.log"; done_; exit 1; }
A1=$(sed -n 's/^var Version = "\(.*\)"/\1/p' "$HERE/../../../internal/protocol/protocol.go")
vm_wait 120 || { bad "虚拟机没有启动成功"; console 4000; vm_autopsy 2>&1; done_; exit 1; }
for i in $(seq 1 10); do [[ $(G 'cloud-init status --wait >/dev/null 2>&1; echo 好了') == *好了 ]] && break; sleep 3; done   # 开机的最后一步可能重启 sshd，等它做完再开始
AR=$(G uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/')
booted(){ # 名称 条件 失败时打印的内容：重启后才有意义的检查
  if [[ $LOCAL == 1 ]]; then skip "$1（GitHub 的机器不能重启）"; else check "$@"; fi; }
# 普通账号 tester：有的系统 cloud-init 没建出来，自己建
G 'id tester >/dev/null 2>&1 || useradd -m -s /bin/bash tester; H=$(getent passwd tester | cut -d: -f6); mkdir -p $H/.ssh; cp /root/.ssh/authorized_keys $H/.ssh/; chown -R tester: $H/.ssh; chmod 700 $H/.ssh; chmod 600 $H/.ssh/authorized_keys; command -v restorecon >/dev/null && restorecon -R $H/.ssh; mkdir -p /etc/sudoers.d; echo "tester ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/tester; chmod 440 /etc/sudoers.d/tester' >/dev/null
[[ $(U 'id -un') == tester ]] || bad "测试用的普通账号没建好：$(U id)"

echo "== 0 系统"
G '. /etc/os-release; echo "$PRETTY_NAME，内核 $(uname -r)"; systemctl --version | head -1; ldd --version 2>&1 | head -1; bash --version | head -1; curl --version | head -1; echo "SELinux：$(getenforce 2>/dev/null || echo 没有)，cgroup：$(stat -fc %T /sys/fs/cgroup)，PATH=$PATH"; free -m | sed -n 1,3p; df -h / | tail -1
for c in curl wget tar gzip sha256sum ss crontab ldconfig sudo firewall-cmd docker podman pgrep pkill; do command -v $c >/dev/null 2>&1 || printf "缺 %s；" $c; done; echo' | sed 's/^/    /'
pm(){ G "if command -v apt-get >/dev/null; then apt-get update -qq >/dev/null 2>&1; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq $* >/dev/null 2>&1; elif command -v dnf >/dev/null; then dnf install -y -q $* >/dev/null 2>&1; elif command -v yum >/dev/null; then yum install -y -q $* >/dev/null 2>&1; elif command -v zypper >/dev/null; then zypper -n -q in $* >/dev/null 2>&1; elif command -v pacman >/dev/null; then pacman -Sy --noconfirm $* >/dev/null 2>&1; fi; command -v ${1##* } >/dev/null && echo 已装上 || echo 没装上"; }
[[ $D != centos7 ]] || G 'sed -i "s/^mirrorlist/#mirrorlist/; s|^#baseurl=http://mirror.centos.org|baseurl=http://vault.centos.org|" /etc/yum.repos.d/*.repo'
nat(){ G "curl -fsSL $SITE/install-native.sh | bash -s -- $*"; }
left(){ G 'ls -d /etc/systemd/system/nodelux.service /usr/local/bin/nlx /usr/local/bin/nodelux 2>/dev/null; pgrep -xa nodelux-panel'; }
G command -v curl >/dev/null || { R=$(nat); echo "    没有 curl 时：$R"; pm curl; }
# 软件源第一次连不上：放一个假的 dnf 在前面，第一次直接失败，后面交给真的
G command -v tar >/dev/null || { G 'dnf makecache || dnf makecache' >/dev/null 2>&1
  G 'D=$(command -v dnf) && printf "#!/bin/sh\n[ -e /root/.dnf1 ] || { touch /root/.dnf1; exit 1; }\nexec $D \"\$@\"\n" > /usr/local/sbin/dnf && chmod +x /usr/local/sbin/dnf'
  R=$(nat); [[ -n $(G 'ls /root/.dnf1') ]] || R="假的 dnf 没被用到 $R"; G 'rm -f /usr/local/sbin/dnf /root/.dnf1'
  check "系统自带没有 tar：写明正在装，第一次没装上会再试，面板照样装好" '[[ $R != 假的* && $R == *正在从系统软件源安装\ tar*安装完成* && -n $(G "command -v tar") ]]' "$R"; G 'nlx uninstall; rm -rf /opt/nodelux' >/dev/null; }

echo "== 1 出错提示"
R=$(U "curl -fsSL $SITE/install-native.sh | bash"); check "普通账号运行：写明要用 root" '[[ $R == *请用\ root\ 运行* && -z $(left) ]]' "$R"
# 包管理器也一起藏起来：不然软件源里有更新的 tar 时会真的装回来
G 'for c in tar dnf yum apt-get; do T=$(command -v $c) && mv "$T" "$T.off" && echo "$T" >> /root/.t; done'; R=$(nat); G 'while read -r T; do mv "$T.off" "$T"; done < /root/.t; rm -f /root/.t'
check "没有 tar、也自动装不上：写明需要 tar，什么都没装" '[[ $R == *需要\ tar*先自己装上* && -z $(left) ]]' "$R"
mv "$W/rel/manifest.json" "$W/rel/m.off"; R=$(nat); mv "$W/rel/m.off" "$W/rel/manifest.json"
check "拿不到最新版本号：写明稍后再试，什么都没装" '[[ $R == *获取最新版本号失败* && -z $(left) ]]' "$R"
G 'mkdir -p /mnt/small && mount -t tmpfs -o size=30m tmpfs /mnt/small'; R=$(nat --install-dir=/mnt/small/nodelux)
check "硬盘不够：说清楚，什么都没装" '[[ $R == *磁盘空间不足* && $R != *安装完成* && -z $(left) ]]' "$R"; G 'umount /mnt/small'
G '$(command -v sshd || echo /usr/sbin/sshd) -p 5555 -o PidFile=/tmp/x.pid'; R=$(nat --ip)
check "端口被占：写明端口被占、换一个，不说安装完成" '[[ $R == *端口\ 5555\ 已被别的程序占用* && $R != *安装完成* ]]' "$R"
G 'kill $(cat /tmp/x.pid) 2>/dev/null || pkill -f "sshd.*-p 5555"'

echo "== 2 面板直装版"
G 'echo "127.0.0.1 api.ipify.org" >> /etc/hosts' >/dev/null   # 查不到公网 IP 的机器：也要装完，给出登录码
R=$(nat --ip); G 'sed "/api.ipify.org/d" /etc/hosts > /tmp/h && cat /tmp/h > /etc/hosts' >/dev/null; check "按提示处理后重新运行：装好，给出访问地址和登录码" '[[ ( $R == *安装完成* || $R == *已升级* ) && $R == *首次登录码* && $R == *访问地址* ]]' "$R"
[[ $R == *首次登录码* ]] || { echo "---- 面板没装好，看服务状态"; G 'systemctl status nodelux --no-pager -l | head -20; journalctl -u nodelux -n 20 --no-pager'; }
check "服务在跑，开机自启" '[[ $(G "systemctl is-active nodelux; systemctl is-enabled nodelux" | tr "\n" " ") == "active enabled " ]]' "$(G systemctl status nodelux --no-pager)"
if ! wait_http "$B/health" 15; then # 系统防火墙开着（Oracle Linux 默认就开）：提示里要有放行的命令，照着运行就能打开
  echo "    从外面连不上，系统防火墙：$(G 'firewall-cmd --state; firewall-cmd --list-all' | tr '\n' ' ')"
  C=$(grep -oE '(firewall-cmd|ufw) .*5555/tcp.*' <<<"$R" | head -1); G "${C:-firewall-cmd --add-port=5555/tcp --permanent && firewall-cmd --reload}" >/dev/null
  check "系统防火墙开着：给出放行的命令，照着运行后从外面能打开" '[[ -n $C ]] && wait_http "$B/health" 10' "$C $R"
fi
CODE=$(grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}" <<<"$R" | head -1); [[ -n $CODE ]] || CODE=$(G "/opt/nodelux/nodelux-panel login --data /opt/nodelux/data" | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
api_login "$CODE" && api_password; check "登录码能进后台，设好密码能重新登录" '[[ -n $CSRF ]]' "$CODE"
check "nlx status / logs / ip / restart / stop / start 都能用" '[[ $(G nlx status) == *nodelux* && $(G nlx logs 5 | wc -l) -ge 1 && $(G nlx ip) == *已允许* && $(G "nlx restart && nlx stop && nlx start && echo 好了") == *好了* ]]' "$(G 'nlx status; nlx ip; nlx restart; nlx stop; nlx start')"
R=$(U 'sudo nlx ip'); check "普通账号 sudo nlx 能用" '[[ $R == *已允许* ]]' "$R"
[[ $(G getenforce 2>/dev/null) != Enforcing ]] || echo "    SELinux 域：$(G 'ps -eZ | grep nodelux-panel' | tr -s ' ')"

echo "== 3 普通账号装探针，重启后自己起来"
wait_http "$B/health" 20; TOK=$(enroll)
R=$(U "curl -fsSL $BG/nodelux/install-nodelux-agent.sh | bash -s -- '$TOK' '$BG' active-report"); UR=$R; check "普通账号：装在自己目录下，提示功能受限" '[[ $R == *安装完成* && $R == *不是\ root* ]]' "$R"
USID=$(U 'cat ~/.nodelux/agent.json' | J1 "d['sid']" 2>/dev/null); UM=$(U 'sh ~/.nodelux/service.sh manager'); check "上线（管理方式 $UM）" 'wait_online "$USID" 40' "$(U 'tail -5 ~/.nodelux/agent.log; systemctl --user status nodelux-agent --no-pager' | tail -15)"
[[ $LOCAL == 1 ]] || vm_reboot; RB=$?; booted "机器真的重启了一次" '[[ $RB == 0 ]]' "$(console 1500)"
booted "重启后面板自己起来" 'wait_http "$B/health" 60' "$(G 'systemctl status nodelux --no-pager; journalctl -b -u nodelux -n 20 --no-pager')"
if [[ $UR == *没法开启开机自启* ]]; then echo "    安装时已写明：重启后要登录一次才会运行"; U 'systemctl --user start nodelux-agent' >/dev/null
elif [[ $UR == *重启后要手动运行* ]]; then   # openEuler 上普通账号用不了 systemd 和定时任务
  grep '重启后要手动运行' <<<"$UR" | sed 's/^/    | /'; echo "    普通账号运行 crontab：$(U 'crontab -l 2>&1; ls -l /etc/cron.allow /etc/cron.deny 2>&1' | tr '\n' ' ')"
  U "$(grep -o 'sh /[^ ]*service.sh start' <<<"$UR" | head -1)" >/dev/null; booted "没法自启：安装时写明了重启后要运行的命令，照着运行能上线" 'wait_online "$USID" 60' "$UR"
else booted "重启后普通账号的探针自己起来（没有登录过）" 'wait_online "$USID" 60' "$UR $(G 'ps aux | grep [n]odelux-agent; loginctl list-users; systemctl status "user@$(id -u tester)" --no-pager | tail -15; crontab -l -u tester; journalctl -b --no-pager | grep -iE "nodelux|tester" | tail')"; fi

echo "== 4 root 装探针"
ACMD="curl -fsSL $BG/nodelux/install-nodelux-agent.sh | bash -s -- '$TOK' '$BG' active-report"
G 'mkdir -p /mnt/small; mount -t tmpfs -o size=3m tmpfs /mnt/small'; R=$(G "export TMPDIR=/mnt/small; $ACMD"); G 'umount /mnt/small; mount -t tmpfs -o size=3m tmpfs /usr/local/bin'; R2=$(G "$ACMD"); G 'umount /usr/local/bin'
check "临时目录、安装目录写不下：都写明空间不足，什么都没装" '[[ $R == *空间不足* && $R2 == *空间不足* && $R$R2 != *安装完成* && -z $(G "ls -d /etc/nodelux /usr/local/bin/nodelux-agent* /etc/systemd/system/nodelux-agent* 2>/dev/null") ]]' "$R ---- $R2"
R=$(G "$ACMD"); check "root 安装完成，自动停用普通账号那个" '[[ $R == *安装完成* && $R == *已停用账号\ tester* ]]' "$R"
SID=$(G cat /etc/nodelux/agent.json | J1 "d['sid']" 2>/dev/null); check "上线，只剩一个探针在跑" 'wait_online "$SID" 40 && [[ $(G "pgrep -xc nodelux-agent") == 1 ]]' "$(G 'pgrep -xa nodelux-agent; systemctl status nodelux-agent --no-pager; journalctl -u nodelux-agent -n 10 --no-pager')"
[[ $(G getenforce 2>/dev/null) != Enforcing ]] || echo "    SELinux 域：$(G 'ps -eZ | grep nodelux-agent' | tr -s ' ')"
R=$(U "curl -fsSL $BG/nodelux/install-nodelux-agent.sh | bash -s -- '$TOK' '$BG' active-report"); check "已有系统级探针时普通账号再装：拦下并说明" '[[ $R == *已经装了系统级探针* ]]' "$R"
for i in 1 2 3; do sleep 12; stat_of "$SID" > "$W/stat.json"; S root@127.0.0.1 sh -s < "$HERE/snap.sh" > "$W/snap.txt"; python3 "$HERE/compare.py" "$W/stat.json" "$W/snap.txt" > "$W/cmp.txt"
  ! tail -1 "$W/cmp.txt" | grep -q "失败 0" || break; echo "    刚开机，系统还在下载、对时，两边取数差了几秒：$(sed -n 's/^ *FAIL */ /p' "$W/cmp.txt" | tr -d '\n')"; done; cat "$W/cmp.txt" # 三次都对不上才算
check "数据和系统命令对得上" 'tail -1 "$W/cmp.txt" | grep -q "失败 0"' "$(grep FAIL "$W/cmp.txt")"

echo "== 5 nlxa"
R=$(G nlxa status --json); check "nlxa status --json：systemd、运行中" '[[ $(J1 "d[\"service\"][\"manager\"]+str(d[\"service\"][\"running\"])" <<<"$R") == systemdTrue ]]' "$R"
check "nlxa status / logs / help" '[[ $(G nlxa status) == *运行中* && $(G nlxa logs) == *已连接面板* && $(G nlxa help) == *uninstall* ]]' "$(G 'nlxa status; nlxa logs | tail -3')"
R=$(G 'nlxa exec on && nlxa auto-upgrade off && nlxa public-ip off && nlxa public-ip on && nlxa exec off && nlxa restart'); check "nlxa 各开关和重启" '[[ $R == *已允许* && $R == *已关闭自动升级* && $R == *已关闭上报* && $R == *已禁止* && $R == *已重启* ]]' "$R"
R=$(G 'nlxa mode passive 9999; sleep 2; ss -ltn 2>/dev/null | grep -c ":9999 "; nlxa mode active'); check "nlxa mode 切被动再切回主动" '[[ $R == *监听\ 9999* && $R == *$'"'\n1\n'"'* && $R == *已切回主动模式* ]] && wait_online "$SID" 30' "$R"
R=$(U 'sudo nlxa status'); check "普通账号 sudo nlxa 能用" '[[ $R == *运行中* ]]' "$R"

R=$(runscript "$SID" 'echo run-$((6*7))'); check "没允许时，面板下发的脚本不执行" '[[ $R != *run-42* && $R == *允许* ]]' "$R"
R=$(G nlxa exec on); wait_online "$SID" 40; R=$(runscript "$SID" 'echo run-$((6*7)); id -u; echo x > /root/.nx-check && cat /root/.nx-check && rm -f /root/.nx-check; systemctl is-active nodelux-agent'); check "nlxa exec on 后能在节点上运行脚本" '[[ $R == *run-42* && $R == *active* && $R == *exitCode\":\ 0[,}]* ]]' "$R"
G nlxa exec off >/dev/null; wait_online "$SID" 40
echo "== 6 升级"
site_stable "$V2"; R=$(G nlx update); check "nlx update 升到 $V2" '[[ $R == *已升级到\ $V2* && $(curl -s "$B/health") == *$V2* ]]' "$R"
wait_online "$SID" 60; T=200; R=$(post -X POST "$B/admin/servers/$SID/probe-upgrade"); T=90
check "面板下发探针在线升级 $A1 → $V2" '[[ $R == *"已升级到 v$V2"* && $(G nodelux-agent version) == $V2 ]] && wait_ver "$SID" "$V2" 40' "$R $(G 'journalctl -u nodelux-agent -n 10 --no-pager')"
mkdir -p "$W/bad/agents" "$W/rel/9.9.8"; printf '#!/bin/sh\necho 起不来; exit 1\n' > "$W/bad/nodelux-panel"; chmod 755 "$W/bad/nodelux-panel"; touch "$W/bad/agents/x"
(cd "$W/rel/9.9.8" && tar czf nodelux-9.9.8-linux-$AR.tar.gz -C "$W/bad" nodelux-panel agents && sha256sum nodelux-9.9.8-linux-$AR.tar.gz > nodelux-9.9.8-linux-$AR.tar.gz.sha256)
t0=$SECONDS; R=$(G nlx update --image-tag=9.9.8); t0=$((SECONDS-t0)); check "新版本起不来：自动换回原来的版本，不用等很久（$t0 秒）" '[[ $R == *已换回原来的版本* && $(curl -s "$B/health") == *$V2* && $t0 -lt 90 ]]' "$R"

echo "== 7 重启、重装"
[[ $LOCAL == 1 ]] || vm_reboot; booted "重启后面板和探针都自己起来" 'wait_http "$B/health" 60 && wait_online "$SID" 60' "$(G 'systemctl --failed --no-pager; journalctl -b -u nodelux -u nodelux-agent -n 30 --no-pager')"
NB=$(nodes); R=$(nat); R2=$(G "curl -fsSL $BG/nodelux/install-nodelux-agent.sh | bash -s -- '$TOK' '$BG' active-report")
check "面板、探针重新运行安装：都成功，节点没有多出来" '[[ $R == *已升级* && $R2 == *安装完成* && $(nodes) == "$NB" && $(G cat /etc/nodelux/agent.json | J1 "d[\"sid\"]") == "$SID" ]] && wait_online "$SID" 40' "$NB → $(nodes) $R $R2"
if [[ $(G firewall-cmd --state 2>/dev/null) == running ]]; then # 开着 firewalld：被动模式要放行端口
  R=$(G "${ACMD/active-report/passive 9999}"); C=$(grep -oE "firewall-cmd --permanent --add-rich-rule=.*" <<<"$R"); R2=$(G "$(sed 's/面板IP/10.0.2.2/' <<<"$C")")
  check "被动模式安装：系统防火墙开着，给出放行的命令，照着运行没有报错" '[[ -n $C && $R2 == *success* && $(G "firewall-cmd --list-rich-rules") == *10.0.2.2*9999* ]]' "$R ---- $R2"; G "$ACMD" >/dev/null; wait_online "$SID" 40
fi

echo "== 8 卸载"
R=$(G nlxa uninstall --yes); check "nlxa uninstall：进程、服务、文件都没了" '[[ $R == *已卸载* && -z $(G "pgrep -xa nodelux-agent; ls -d /etc/nodelux /usr/local/bin/nlxa /usr/local/bin/nodelux-agent* /etc/systemd/system/nodelux-agent* /etc/systemd/system/*/nodelux-agent* /var/log/nodelux-agent* /home/tester/.nodelux /home/tester/.config/systemd/user/*nodelux* 2>/dev/null; crontab -l -u tester 2>/dev/null | grep nodelux") ]]' "$R $(G 'pgrep -xa nodelux-agent; ls -d /etc/nodelux /usr/local/bin/nlxa /usr/local/bin/nodelux-agent* /etc/systemd/system/*nodelux-agent* /home/tester/.nodelux 2>/dev/null')"
R=$(G nlx uninstall); check "nlx uninstall：服务和命令没了，数据还在" '[[ $R == *已卸载* && -z $(left) && -n $(G "ls /opt/nodelux/data/nodelux.db") && $(G "systemctl is-active nodelux") != active && -z $(G "ls /etc/systemd/system/*/nodelux* 2>/dev/null") ]]' "$R $(left)"
G 'rm -rf /opt/nodelux'; R=$(G 'find / -xdev -iname "*nodelux*" -not -path "/proc/*" -not -path "/var/log/journal/*" -not -path "/home/runner/*" -not -path "/mnt/vm/*" 2>/dev/null; ls -d /usr/local/bin/nlx* /usr/bin/nlx* 2>/dev/null'); check "机器上没有留下我们的文件" '[[ -z $R ]]' "$R"
if [[ $(G getenforce 2>/dev/null) == Enforcing ]]; then R=$(G 'ausearch -m avc,user_avc -ts yesterday 2>/dev/null | grep -i nodelux | head -5'); check "SELinux 没有拦过我们的程序" '[[ -z $R ]]' "$R"; fi

if [[ $DOCKER == 1 ]]; then
echo "== 9 Docker 版"
site_stable "$V1"; dk(){ G "curl -fsSL $SITE/install.sh | bash -s -- $*"; }
G 'firewall-cmd --permanent --remove-port=5555/tcp && firewall-cmd --reload' >/dev/null   # 前面放行过的去掉，看 Docker 版用不用放行
block(){ G "sed -i '/#nx\$/d' /etc/hosts; [ -z '$1' ] || echo '127.0.0.1 $1 #nx' >> /etc/hosts; sleep 3" >/dev/null; }   # 让这几个网站连不上；有的系统过两秒才重新读 hosts
if ! G 'command -v docker' >/dev/null; then # GitHub 的机器自带 Docker，不测这项
  block "get.docker.com download.docker.com mirrors.aliyun.com"; R=$(dk --ip); C=$(grep -oE 'curl -fsSL [^|]*/install-native.sh \| bash.*' <<<"$R")
  R2=$(G "${C:-false}"); check "Docker 装不上：给出直装版的完整命令，照着运行能装好" '[[ $R == *Docker\ 安装失败* && $C == *--ip && $R2 == *安装完成* && $R2 == *访问地址* ]]' "$R ---- $R2"; G 'nlx uninstall; rm -rf /opt/nodelux' >/dev/null
fi
if [[ $D == @(openeuler*|anolis*|opencloud*|alinux3|amzn2023) ]]; then # Docker 官方脚本不认识的系统，连不上 Docker 官网时从镜像装
  block "get.docker.com download.docker.com"; R=$(dk --ip); check "连不上 Docker 官网：从镜像装好" '[[ $R == *安装完成* && $R == *首次登录码* && $(G "docker compose version") == *v[2-9]* ]] && wait_http "$B/health" 20' "$R"
  G 'nlx uninstall --purge-data --yes; systemctl stop docker docker.socket containerd; dnf remove -y -q $(rpm -qa | grep -E "^(docker-|containerd)"); rm -rf /var/lib/docker /var/lib/containerd /etc/docker /etc/yum.repos.d/docker*' >/dev/null
fi
block ""; t0=$SECONDS; R=$(dk --ip); echo "    用时 $((SECONDS-t0)) 秒"
if [[ $R == *Docker*安装失败* ]]; then
  case "$D" in arch|leap*) ok "Docker 官方脚本不支持这个系统：写明可以用直装版，或者自己装好 Docker" ;; *) bad "没有 Docker 时自动装好" ;; esac; echo "    $(tail -c 700 <<<"$R")"
  echo "    用系统软件源装 Docker：$(pm docker-ce docker-compose-plugin docker 2>/dev/null; G 'command -v apt-get >/dev/null && ! command -v docker >/dev/null && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends docker-ce docker-ce-cli containerd.io docker-compose-plugin >/dev/null 2>&1; command -v dnf >/dev/null && ! command -v docker >/dev/null && { dnf install -y -q dnf-plugins-core; dnf config-manager --add-repo https://download.docker.com/linux/centos/docker-ce.repo; dnf install -y -q docker-ce docker-ce-cli containerd.io docker-compose-plugin; } >/dev/null 2>&1; command -v dnf >/dev/null && ! command -v docker >/dev/null && { dnf install -y -q docker; mkdir -p /usr/local/lib/docker/cli-plugins; curl -fsSL -o /usr/local/lib/docker/cli-plugins/docker-compose https://github.com/docker/compose/releases/latest/download/docker-compose-linux-x86_64; chmod 755 /usr/local/lib/docker/cli-plugins/docker-compose; } >/dev/null 2>&1; command -v zypper >/dev/null && for p in docker docker-compose docker-compose-switch; do zypper -n -q in $p 2>&1 | tail -1; done; command -v pacman >/dev/null && pacman -Sy --noconfirm docker docker-compose >/dev/null 2>&1; docker --version; docker compose version')"
  R=$(dk --ip)
fi
if [[ $R == *Docker\ 没有运行* ]]; then # 刚装的 Docker 带来了新内核的模块，正在跑的还是旧内核：要重启机器
  check "刚装好的 Docker 启动不了：写明要重启机器再试" '[[ $R == *重启* ]]' "$(tail -3 <<<"$R")"
  echo "    Docker 起不来：$(G 'journalctl -u docker -n 60 --no-pager | grep -iE "level=(error|fatal)|failed to start" | tail -3; uname -r; rpm -q kernel-core kernel-modules-extra 2>/dev/null' | tr '\n' ' ' | cut -c1-1500)"
  [[ $LOCAL == 1 ]] || vm_reboot; echo "    重启机器后：$(G 'uname -r; systemctl is-active docker')"; R=$(dk --ip)
fi
if [[ $R == *Docker*安装失败* ]]; then skip "Docker 版（这个系统的软件源装不上 Docker）"
else check "Docker 版装好，给出登录码" '[[ $R == *安装完成* && $R == *首次登录码* ]]' "$R $(G 'docker ps -a; docker logs --tail 20 nodelux')"; fi
if [[ $R == *安装完成* ]]; then
  echo "    $(G 'docker --version; docker info 2>/dev/null | grep -iE "security|selinux|cgroup|storage" ' | tr '\n' ' ')"
  R=$(U 'sudo nlx version'); check "Docker 版：普通账号 sudo nlx 能用" '[[ $R == "$V1" ]]' "$R"
  check "从外面能打开；nlx status 正常" 'wait_http "$B/health" 20 && [[ $(G nlx status) == *运行正常* ]]' "$(G nlx status)"
  [[ $LOCAL == 1 ]] || vm_reboot; booted "重启后容器自己起来" 'wait_http "$B/health" 90' "$(G 'systemctl is-enabled docker; docker ps -a; docker logs --tail 20 nodelux')"
  site_stable "$V2"; R=$(G nlx update); check "nlx update 升到 $V2" '[[ $R == *已升级到\ $V2* && $(curl -s "$B/health") == *$V2* ]]' "$R"
  R=$(G nlx uninstall --purge-data --yes); check "卸载并删除数据：容器、镜像、目录、命令都没了" '[[ $R == *删除全部数据* && -z $(G "docker ps -aq; docker images -q nodelux/nodelux; ls -d /opt/nodelux /usr/local/bin/nlx /usr/bin/nlx /etc/systemd/system/nodelux* 2>/dev/null") ]]' "$R $(G 'docker ps -a; docker images; ls -d /opt/nodelux /usr/local/bin/nlx')"
  G 'mkdir -p /mnt/small; mount -t tmpfs -o size=3m tmpfs /mnt/small'; R=$(G "export TMPDIR=/mnt/small; curl -fsSL $SITE/install.sh | bash"); G 'umount /mnt/small'
  mv "$W/rel/manifest.json" "$W/rel/m.off"; R2=$(dk); mv "$W/rel/m.off" "$W/rel/manifest.json"; check "Docker 版拿不到最新版本号：写明稍后再试" '[[ $R2 == *获取最新版本号失败* && $R2 != *安装完成* ]]' "$R2"
  check "Docker 版硬盘不够：说清楚，什么都没装" '[[ $R == *磁盘空间不足* && $R != *安装完成* && -z $(G "docker ps -aq; ls -d /opt/nodelux /usr/local/bin/nlx 2>/dev/null") ]]' "$R"
  if [[ $(G getenforce 2>/dev/null) == Enforcing ]]; then # openSUSE 的 Docker 默认就开着 SELinux 支持，别的系统也有人会打开
    G 'docker info 2>/dev/null | grep -qi selinux || { mkdir -p /etc/docker; echo "{\"selinux-enabled\":true}" > /etc/docker/daemon.json; systemctl restart docker; }'
    R=$(dk --ip); check "Docker 开着 SELinux 支持：容器照样能读写数据目录" '[[ $(G "docker info 2>/dev/null") == *selinux* && $R == *安装完成* ]] && wait_http "$B/health" 20' "$R $(G 'docker info 2>&1 | grep -A8 -i security; docker logs --tail 5 nodelux; ls -dZ /opt/nodelux/data')"
    echo "    数据目录的标签：$(G 'ls -dZ /opt/nodelux/data')"; G nlx uninstall --purge-data --yes >/dev/null
  fi
  if [[ $D == ubuntu* || $D == debian* || $D == fedora ]]; then # 系统软件源里的 Docker 不带 Compose：脚本能补上就补上，补不上要说清楚怎么办
    G 'docker ps -aq | xargs -r docker rm -f; systemctl stop docker docker.socket containerd; rm -rf /etc/apt/sources.list.d/docker* /etc/yum.repos.d/docker*
      if command -v apt-get; then export DEBIAN_FRONTEND=noninteractive; apt-get purge -y -qq $(dpkg -l | awk "/^ii +(docker-|containerd)/{print \$2}"); rm -rf /var/lib/docker; apt-get update -qq; apt-get install -y -qq docker.io
      else dnf remove -y -q $(rpm -qa | grep -E "^(docker-|containerd)"); rm -rf /var/lib/docker /etc/docker; dnf install -y -q docker; systemctl start docker; fi' >/dev/null
    echo "    系统自带的 Docker：$(G 'docker --version; docker compose version; apt-cache policy docker-compose-v2 docker-compose 2>/dev/null | grep -E "^docker|Candidate"; rpm -q moby-engine 2>/dev/null' | tr '\n' ' ')"
    if ! G 'command -v docker' >/dev/null; then skip "系统自带的 Docker（软件源里装不上了：$(G 'apt-get install -y -qq docker.io 2>&1 | grep -m1 404' | cut -c1-160)）"; R=""; else R=$(dk --ip); fi
    if [[ -z $R ]]; then :
    elif [[ $D == debian11 || $D == debian12 ]]; then check "系统自带的 Docker 没有新版 Compose：写明换官方版或用直装版，照着用直装版能装好" '[[ $R == *换成官方版\ Docker* && $R != *安装完成* && $(G "$(grep -oE "curl -fsSL [^|]*/install-native.sh \| bash.*" <<<"$R")") == *安装完成* ]]' "$R"; G 'nlx uninstall; rm -rf /opt/nodelux' >/dev/null
    else check "系统自带的 Docker 没有 Compose：自动补上，装好" '[[ $R == *安装完成* && $R == *首次登录码* ]] && wait_http "$B/health" 20' "$R"; echo "    补上的：$(G 'docker compose version')"; G nlx uninstall --purge-data --yes >/dev/null; fi
  fi
fi; fi
echo "######## $D 内存：$(G 'free -m | sed -n 2p; dmesg | grep -ci "out of memory"' | tr '\n' ' ')"
done_
