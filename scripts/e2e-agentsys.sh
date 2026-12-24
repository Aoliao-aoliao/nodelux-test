#!/usr/bin/env bash
# 探针多系统安装测试：临时面板（18260）+ 容器模拟各系统（测试时临时开 Docker，测完关掉并取消开机启动）。
#   1 脚本地址（.sh / .ps1，面板、特殊网络反代路径、官网）、安装包（armv6 / mipsle / windows）
#   2 非 root 用户：装在 ~/.nodelux（cron 或 systemd --user）
#   3 Alpine（OpenRC）  4 没有服务管理器（cron 兜底）  5 Unraid（插件 + U 盘持久化）  6 OpenWrt（procd）
#   7 Windows 安装脚本语法（PowerShell 解析）  8 nlx 被占用时管理命令改名
set -u
B=http://127.0.0.1:18260
D=/tmp/nlx-agentsys
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print(($1))"; }
code() { curl -s -o /dev/null -w "%{http_code}" "$@"; }
enroll(){ post -d '{"validityMinutes":30}' $B/api/admin/v1/node-enrollments | grep -oE '"token":"[^"]+"' | cut -d'"' -f4; }
online(){ curl -s -b $J $B/api/allnode_status | python3 -c "import json,sys; d=json.load(sys.stdin); print(sum(1 for v in d['data'].values() if isinstance(v.get('stat'),dict) and not v['stat'].get('offline')))" 2>/dev/null; }
waiton(){ for i in $(seq 1 30); do [[ $(online) -ge $1 ]] && return 0; sleep 1; done; return 1; }
C()    { docker exec "$@"; }
CN="nlx-sys-alpine nlx-sys-plain nlx-sys-unraid nlx-sys-openwrt nlx-sys-pwsh"

cleanup(){
  docker rm -f $CN >/dev/null 2>&1
  kill $(pgrep -f "listen 0.0.0.0:18260") 2>/dev/null
  id nlxsysu >/dev/null 2>&1 && { pkill -u nlxsysu 2>/dev/null; crontab -r -u nlxsysu 2>/dev/null; userdel -r nlxsysu >/dev/null 2>&1; }
}
cleanup; rm -rf $D; mkdir -p $D/data/agents
cp /opt/nodelux/data/agents/* $D/data/agents/
( /opt/nodelux/nodelux-panel serve --listen 0.0.0.0:18260 --data $D/data > $D/panel.log 2>&1 & )
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
check "准备：临时面板、管理员" '[[ -n $CSRF && -n $(enroll) ]]' ""

echo "== 1 脚本与安装包"
S1=$(curl -s $B/nodelux/install-nodelux-agent.sh)
check "面板提供 install-nodelux-agent.sh，旧地址 install.sh 也还在" '[[ $S1 == *"自动识别"* && $(curl -s $B/nodelux/install.sh) == "$S1" ]]' ""
check "面板提供 Windows 脚本 install-nodelux-agent.ps1" '[[ $(curl -s $B/nodelux/install-nodelux-agent.ps1) == *"function Install-NodeluxAgent"* && $(curl -s $B/nodelux/install-nodelux-agent.ps1) == *"function Uninstall-NodeluxAgent"* ]]' ""
check "特殊网络（反代）路径也能取到两个脚本" '[[ $(curl -s -H "X-Nodelux-Enroll: x" $B/api/agent/download/script/install-nodelux-agent.sh) == "$S1" && $(curl -s $B/api/agent/download/script/install-nodelux-agent.ps1) == *Install-NodeluxAgent* ]]' ""
check "后台生成命令用的脚本地址以 install-nodelux-agent.sh 结尾（Windows 命令由它推出 .ps1）" '[[ $(curl -s -b $J $B/api/admin/autodiscovery/config | J1 "d[\"data\"][\"installScriptUrl\"]") == "$B/nodelux/install-nodelux-agent.sh" ]]' "$(curl -s -b $J $B/api/admin/autodiscovery/config | head -c 300)"
loc(){ curl -s -o /dev/null -w "%{http_code} %{redirect_url}" "$@"; }; AI=internal/agentinstall; RAW=https://raw.githubusercontent.com/Aoliao-aoliao/nodelux/main/$AI
check "官网的老地址转到 GitHub 上的两个脚本，和面板提供的一样" '[[ $(loc http://127.0.0.1:8092/scripts/install-nodelux-agent.sh) == "302 $RAW/install.sh" && $(cat /opt/nodelux-src/$AI/install.sh) == "$S1" && $(loc http://127.0.0.1:8092/scripts/install-nodelux-agent.ps1) == "302 $RAW/install.ps1" && $(cat /opt/nodelux-src/$AI/install.ps1) == *"function Install-NodeluxAgent"* ]]' "$(loc http://127.0.0.1:8092/scripts/install-nodelux-agent.sh) $(loc http://127.0.0.1:8092/scripts/install-nodelux-agent.ps1)"
check "新安装包可下载：armv6 / mipsle / windows" '[[ $(code $B/nodelux/agent/nodelux-agent-linux-armv6) == 200 && $(code $B/nodelux/agent/nodelux-agent-linux-mipsle) == 200 && $(code $B/nodelux/agent/nodelux-agent-windows-amd64.exe) == 200 ]]' ""
GV=$(/usr/local/go/bin/go version -m $D/data/agents/nodelux-agent-linux-armv6 2>/dev/null; /usr/local/go/bin/go version -m $D/data/agents/nodelux-agent-linux-mipsle 2>/dev/null)
check "armv6 用 GOARM=6、mipsle 用软浮点编译" '[[ $GV == *"GOARM=6"* && $GV == *"GOMIPS=softfloat"* ]]' ""
check "Windows 包是 PE 可执行文件" '[[ $(head -c 2 $D/data/agents/nodelux-agent-windows-amd64.exe) == MZ ]]' ""

echo "== 2 非 root 用户"
useradd -m -s /bin/bash nlxsysu
K=$(enroll); N0=$(online)
OUT=$(runuser -l nlxsysu -c "curl -fsSL $B/nodelux/install-nodelux-agent.sh | bash -s -- '$K' '$B' 'active-report'" 2>&1)
check "非 root：提示装在当前用户下" '[[ $OUT == *"不是 root"* && $OUT == *"安装完成"* ]]' "${OUT: -400}"
check "文件在 ~/.nodelux，没有碰系统目录" '[[ -x /home/nlxsysu/.nodelux/nodelux-agent && -f /home/nlxsysu/.nodelux/agent.json && -f /home/nlxsysu/.nodelux/service.sh && ! -e /usr/local/bin/nlxa.nlxtest ]]' "$(ls -la /home/nlxsysu/.nodelux)"
M=$(runuser -l nlxsysu -c "sh ~/.nodelux/service.sh manager")
check "开机自启方式：systemd --user 或 cron" '[[ $M == cron || $M == systemd-user ]]' "$M"
check "用户级探针上线" 'waiton $((N0+1))' "$(online)"
check "以普通用户身份运行" '[[ $(ps -o user= -p $(pgrep -u nlxsysu -f "nodelux-agent run" | head -1) 2>/dev/null) == nlxsysu ]]' "$(pgrep -a -f 'nodelux-agent run')"
runuser -l nlxsysu -c "sh ~/.nodelux/service.sh restart" >/dev/null 2>&1; sleep 2
check "service.sh 能重启" 'runuser -l nlxsysu -c "sh ~/.nodelux/service.sh status"' ""
OUT=$(runuser -l nlxsysu -c "curl -fsSL $B/nodelux/install-nodelux-agent.sh | bash -s -- uninstall" 2>&1); sleep 1
check "用户级卸载：进程停了、目录删了" '[[ $OUT == *"已卸载"* && ! -e /home/nlxsysu/.nodelux && -z $(pgrep -u nlxsysu -f "nodelux-agent run") ]]' "$OUT"
check "卸载没碰到系统级探针" 'systemctl is-active --quiet nodelux-agent' ""
pkill -u nlxsysu 2>/dev/null; userdel -r nlxsysu >/dev/null 2>&1

echo "== 容器准备（临时开 Docker）"
systemctl start docker
for img in alpine:3.22 debian:stable-slim; do docker pull -q $img >/dev/null 2>&1; done
check "Docker 已临时开启，镜像就绪" '[[ $(docker images -q alpine:3.22) != "" && $(docker images -q debian:stable-slim) != "" ]]' ""

echo "== 3 Alpine（OpenRC）"
docker run -d --init --name nlx-sys-alpine --network host alpine:3.22 sleep infinity >/dev/null
C nlx-sys-alpine sh -c 'apk add -q bash curl openrc >/dev/null 2>&1; mkdir -p /run/openrc; touch /run/openrc/softlevel; echo "rc_provide=\"loopback net\"" >> /etc/rc.conf'
K=$(enroll); N0=$(online)
OUT=$(C nlx-sys-alpine bash -c "curl -fsSL $B/nodelux/install-nodelux-agent.sh | bash -s -- '$K' '$B' 'active-report'" 2>&1)
check "识别成 OpenRC，写了 /etc/init.d 服务并加入开机" '[[ $OUT == *"rc-service nodelux-agent status"* && $(C nlx-sys-alpine sh -c "ls /etc/runlevels/default/") == *nodelux-agent* ]]' "${OUT: -400}"
check "Alpine 探针上线" 'waiton $((N0+1))' "$(online)"
check "nlxa status：服务管理 openrc、运行中" '[[ $(C nlx-sys-alpine nlxa status --json | J1 "d[\"service\"][\"manager\"], d[\"service\"][\"running\"]") == "('"'"'openrc'"'"', True)" ]]' "$(C nlx-sys-alpine nlxa status --json)"
check "nlxa restart 走 OpenRC" '[[ $(C nlx-sys-alpine nlxa restart 2>&1) == *已重启* ]]' "$(C nlx-sys-alpine nlxa restart 2>&1)"
OUT=$(C nlx-sys-alpine nlxa uninstall --yes 2>&1)
check "nlxa uninstall：服务、程序、配置都删了" '[[ $OUT == *已卸载* && -z $(C nlx-sys-alpine sh -c "ls /etc/init.d/nodelux-agent /etc/runlevels/default/nodelux-agent /usr/local/bin/nodelux-agent /etc/nodelux 2>/dev/null") ]]' "$OUT"

echo "== 4 没有服务管理器（cron 兜底）"
docker run -d --init --name nlx-sys-plain --network host debian:stable-slim sleep infinity >/dev/null
C nlx-sys-plain sh -c 'apt-get -qq update >/dev/null 2>&1; apt-get -qq install -y curl procps >/dev/null 2>&1'
K=$(enroll); N0=$(online)
OUT=$(C nlx-sys-plain bash -c "curl -fsSL $B/nodelux/install-nodelux-agent.sh | bash -s -- '$K' '$B'" 2>&1)
check "没有 systemd / OpenRC：后台运行，提示重启后的办法" '[[ $OUT == *"安装完成，探针在后台运行"* && $OUT == *"crontab"* ]]' "${OUT: -400}"
check "被动模式提示放行端口" '[[ $OUT == *"放行该端口"* ]]' ""
check "探针在跑（被动模式监听 9999）" '[[ -n $(C nlx-sys-plain pgrep -f "nodelux-agent run") ]]' ""
check "nlxa status：服务管理 cron" '[[ $(C nlx-sys-plain nlxa status --json | J1 "d[\"service\"][\"manager\"], d[\"service\"][\"running\"]") == "('"'"'cron'"'"', True)" ]]' "$(C nlx-sys-plain nlxa status --json)"
P1=$(C nlx-sys-plain pgrep -f "nodelux-agent run"); C nlx-sys-plain nlxa restart >/dev/null 2>&1; sleep 2; P2=$(C nlx-sys-plain pgrep -f "nodelux-agent run")
check "nlxa restart 走 service.sh（换了进程）" '[[ -n $P2 && $P1 != $P2 ]]' "$P1 $P2"
OUT=$(C nlx-sys-plain bash -c "curl -fsSL $B/nodelux/install-nodelux-agent.sh | bash -s -- uninstall" 2>&1); sleep 1
check "脚本卸载：进程停了、文件删了" '[[ $OUT == *已卸载* && -z $(C nlx-sys-plain pgrep -f "nodelux-agent run") && -z $(C nlx-sys-plain sh -c "ls /etc/nodelux /usr/local/bin/nlxa 2>/dev/null") ]]' "$OUT"
# 重装、换账号、精简系统。runin：第一个参数是 docker exec 的选项，后面是安装脚本的参数；PRE 先执行
runin(){ local o="$1"; shift; C $o nlx-sys-plain bash -c "${PRE:-}curl -fsSL $B/nodelux/install-nodelux-agent.sh | bash -s -- $*" 2>&1; }
agents(){ C nlx-sys-plain pgrep -fc "nodelux-agent run"; }
NU="-u nlxu -e HOME=/home/nlxu"
C nlx-sys-plain useradd -m -s /bin/bash nlxu; N0=$(online)
OUT=$(runin "$NU" "$(enroll)" $B active-report); P1=$(C nlx-sys-plain pgrep -u nlxu -f "nodelux-agent run")
OUT=$(runin "" "$(enroll)" $B active-report); sleep 1
check "普通账号装过再用 root 装：旧的停掉、删掉，只剩一个探针" '[[ -n $P1 && $OUT == *"已停用账号 nlxu"* && $(agents) == 1 && -z $(C nlx-sys-plain pgrep -u nlxu -f "nodelux-agent run") && -z $(C nlx-sys-plain ls -d /home/nlxu/.nodelux 2>/dev/null) ]] && waiton $((N0+1))' "$P1 $OUT"
OUT=$(runin "$NU" "$(enroll)" $B active-report)
check "已有系统级探针：普通账号再装会被拦下" '[[ $OUT == *已经装了系统级探针* && $(agents) == 1 ]]' "$OUT"
OUT=$(runin "" nlx_expired $B active-report); sleep 1
check "安装授权无效时重装：没装成，原来的探针重新跑起来" '[[ $OUT == *已把原来的探针重新启动* && $(agents) == 1 && -z $(C nlx-sys-plain ls /usr/local/bin/nodelux-agent.tmp 2>/dev/null) ]] && waiton $((N0+1))' "$OUT"
P1=$(C nlx-sys-plain pgrep -f "nodelux-agent run"); OUT=$(PRE="cp(){ return 1; }; export -f cp; " runin "" "$(enroll)" $B active-report)
check "磁盘满、写不进程序：说明原因，正在跑的探针没停过" '[[ $OUT == *磁盘空间不足* && $OUT != *安装完成* && $(C nlx-sys-plain pgrep -f "nodelux-agent run") == $P1 ]]' "$OUT"
C nlx-sys-plain sh -c 'mkdir -p /tmp/up; cp /usr/local/bin/nodelux-agent /tmp/up/my-agent; echo "0000  other" > /tmp/up/SHA256SUMS'
OUT=$(runin "-e NODELUX_AGENT_FILE=/tmp/up/my-agent" "$(enroll)" $B active-report)
check "手动上传、文件改过名：提示跳过校验，照样装完" '[[ $OUT == *跳过校验* && $OUT == *安装完成* && $(agents) == 1 ]]' "$OUT"
C nlx-sys-plain sh -c "cd /usr/bin; mv pkill pkill.off; mv pgrep pgrep.off"
C nlx-sys-plain nlxa restart >/dev/null 2>&1; C nlx-sys-plain nlxa restart >/dev/null 2>&1; OUT=$(runin "" "$(enroll)" $B active-report); sleep 1
C nlx-sys-plain sh -c "cd /usr/bin; mv pgrep.off pgrep; mv pkill.off pkill"
check "没有 pgrep / pkill 的精简系统：重启、重装后还是一个探针" '[[ $OUT == *安装完成* && $(agents) == 1 ]]' "$(C nlx-sys-plain pgrep -af nodelux-agent) $OUT"
C nlx-sys-plain touch /usr/local/bin/nodelux-agent.old; runin "" uninstall >/dev/null; sleep 1
check "卸载：在线升级留下的旧版本和日志也删了" '[[ $(agents) == 0 && -z $(C nlx-sys-plain sh -c "ls -d /usr/local/bin/nodelux-agent* /usr/local/bin/nlxa /etc/nodelux /var/log/nodelux-agent.log 2>/dev/null") ]]' ""
runin "$NU" "$(enroll)" $B active-report >/dev/null; P1=$(agents); OUT=$(runin "-e SUDO_USER=nlxu" uninstall); sleep 1
check "普通账号装的，用 sudo 卸载：也能卸干净" '[[ $P1 == 1 && $OUT == *已卸载* && $(agents) == 0 && -z $(C nlx-sys-plain ls -d /home/nlxu/.nodelux 2>/dev/null) ]]' "$P1 $OUT"

echo "== 5 Unraid（模拟）"
docker run -d --init --name nlx-sys-unraid --network host debian:stable-slim sleep infinity >/dev/null
C nlx-sys-unraid sh -c 'apt-get -qq update >/dev/null 2>&1; apt-get -qq install -y curl procps >/dev/null 2>&1; echo "version=\"7.0.0\"" > /etc/unraid-version; mkdir -p /boot/config/plugins'
K=$(enroll); N0=$(online)
OUT=$(C nlx-sys-unraid bash -c "curl -fsSL $B/nodelux/install-nodelux-agent.sh | bash -s -- '$K' '$B' 'active-report'" 2>&1)
check "识别成 Unraid：装成插件" '[[ $OUT == *"Plugins"* && -n $(C nlx-sys-unraid ls /boot/config/plugins/nodelux-agent.plg) ]]' "${OUT: -400}"
check "程序和配置放在 U 盘，/etc/nodelux 链过去" '[[ -n $(C nlx-sys-unraid ls /boot/config/plugins/nodelux-agent/nodelux-agent /boot/config/plugins/nodelux-agent/agent.json) && $(C nlx-sys-unraid readlink /etc/nodelux) == /boot/config/plugins/nodelux-agent ]]' ""
docker cp nlx-sys-unraid:/boot/config/plugins/nodelux-agent.plg $D/agent.plg >/dev/null
check "插件文件是合法 XML，有安装和卸载两步" '[[ $(python3 -c "import xml.etree.ElementTree as E;r=E.parse(\"$D/agent.plg\").getroot();print(r.tag,len(r.findall(\"FILE\")),[f.get(\"Method\") for f in r.findall(\"FILE\")])" 2>&1) == "PLUGIN 2 [None, '"'"'remove'"'"']" ]]' "$(python3 -c "import xml.etree.ElementTree as E;E.parse('$D/agent.plg')" 2>&1 | tail -1)"
check "Unraid 探针上线，nlxa 能用" 'waiton $((N0+1)) && [[ $(C nlx-sys-unraid nlxa status --json | J1 "d[\"service\"][\"manager\"]") == unraid ]]' "$(C nlx-sys-unraid nlxa status --json)"
# 模拟重启：内存里的文件没了，跑插件的安装步骤
C nlx-sys-unraid sh -c 'pkill -f "nodelux-agent run"; rm -rf /usr/local/bin/nodelux-agent /usr/local/bin/nlxa /etc/nodelux'; sleep 1
python3 -c "import xml.etree.ElementTree as E;r=E.parse('$D/agent.plg').getroot();print([f for f in r.findall('FILE') if not f.get('Method')][0].find('INLINE').text)" > $D/boot.sh
docker cp $D/boot.sh nlx-sys-unraid:/tmp/boot.sh >/dev/null; C nlx-sys-unraid bash /tmp/boot.sh >/dev/null 2>&1; sleep 2
check "模拟重启：插件把探针拷回来并启动" '[[ -n $(C nlx-sys-unraid pgrep -f "nodelux-agent run") && -n $(C nlx-sys-unraid ls /usr/local/bin/nlxa) ]]' ""
# 模拟在线升级：内存盘里换成另一份程序再重启，U 盘上的要跟着换
C nlx-sys-unraid sh -c 'cp /usr/local/bin/nodelux-agent /tmp/a; printf x >> /tmp/a; mv -f /tmp/a /usr/local/bin/nodelux-agent; nlxa restart' >/dev/null 2>&1; sleep 3
check "在线升级后写回 U 盘，重启 Unraid 不会变回旧版" 'C nlx-sys-unraid cmp -s /usr/local/bin/nodelux-agent /boot/config/plugins/nodelux-agent/nodelux-agent' "$(C nlx-sys-unraid sh -c 'ls -l /usr/local/bin/nodelux-agent /boot/config/plugins/nodelux-agent/; tail -5 /var/log/nodelux-agent.log')"
C nlx-sys-unraid nlxa uninstall --yes >/dev/null 2>&1; sleep 1
check "卸载：插件文件和 U 盘目录都删了" '[[ -z $(C nlx-sys-unraid sh -c "ls /boot/config/plugins/ 2>/dev/null") && -z $(C nlx-sys-unraid pgrep -f "nodelux-agent run") ]]' "$(C nlx-sys-unraid ls /boot/config/plugins/)"

echo "== 6 OpenWrt（procd）"
if docker pull -q openwrt/rootfs:x86-64-openwrt-24.10 >/dev/null 2>&1; then
  docker run -d --name nlx-sys-openwrt --network host openwrt/rootfs:x86-64-openwrt-24.10 /sbin/init >/dev/null 2>&1; sleep 5
  C nlx-sys-openwrt sh -c 'mkdir -p /var/lock; opkg update >/dev/null 2>&1; opkg install bash curl >/dev/null 2>&1'
  K=$(enroll); N0=$(online)
  OUT=$(C nlx-sys-openwrt bash -c "curl -fsSL $B/nodelux/install-nodelux-agent.sh | bash -s -- '$K' '$B' 'active-report'" 2>&1)
  check "识别成 OpenWrt：procd 服务并开机自启" '[[ $OUT == *"OpenWrt"* && -n $(C nlx-sys-openwrt sh -c "ls /etc/rc.d/ | grep nodelux-agent") && $(C nlx-sys-openwrt cat /etc/init.d/nodelux-agent) == *USE_PROCD=1* ]]' "${OUT: -500}"
  check "OpenWrt 探针上线（procd 拉起）" 'waiton $((N0+1))' "$(online) $(C nlx-sys-openwrt sh -c 'ps w | grep nodelux | grep -v grep')"
  check "nlxa status：procd" '[[ $(C nlx-sys-openwrt nlxa status --json | J1 "d[\"service\"][\"manager\"]") == procd ]]' "$(C nlx-sys-openwrt nlxa status --json 2>&1 | head -c 300)"
  C nlx-sys-openwrt nlxa uninstall --yes >/dev/null 2>&1
  check "OpenWrt 卸载干净" '[[ -z $(C nlx-sys-openwrt sh -c "ls /etc/init.d/nodelux-agent /etc/nodelux 2>/dev/null; ls /etc/rc.d | grep nodelux") ]]' ""
else
  bad "OpenWrt 镜像拉不下来，这部分没测"
fi

echo "== 7 Windows 安装脚本"
if docker pull -q mcr.microsoft.com/powershell:latest >/dev/null 2>&1; then
  curl -s $B/nodelux/install-nodelux-agent.ps1 > $D/install.ps1
  R=$(docker run --rm -v $D:/w mcr.microsoft.com/powershell:latest pwsh -NoProfile -Command '$e=$null;[void][System.Management.Automation.Language.Parser]::ParseFile("/w/install.ps1",[ref]$null,[ref]$e); if($e.Count){$e|%{$_.Message}}else{"PARSE-OK"}; . /w/install.ps1; (Get-Command Install-NodeluxAgent).Parameters.Keys -join ","' 2>&1)
  check "PowerShell 能解析，定义了安装函数和参数" '[[ $R == *PARSE-OK* && $R == *RegistrationKey* && $R == *ServerUrl* && $R == *Mode* && $R == *Port* ]]' "$R"
  R=$(docker run --rm -v $D:/w mcr.microsoft.com/powershell:latest pwsh -NoProfile -Command '. /w/install.ps1; try { Install-NodeluxAgent -RegistrationKey k -ServerUrl "ftp://x" -Mode passive } catch { $_.Exception.Message }' 2>&1)
  check "参数检查：只认 x86_64 / 地址要 http(s)（非 Windows 环境里先拦下）" '[[ $R == *"x86_64"* || $R == *"http"* ]]' "$R"
else
  bad "PowerShell 镜像拉不下来，这部分没测"
fi

echo "== 8 nlx 被占用时改名"
mkdir -p $D/dsbin/usr/local/bin
sed -n '/^# 管理命令默认叫 nlx/,/^\[ "\$DSN" = nlx \]/p' /opt/nodelux-src/install.sh | sed "s#/usr/local/bin#$D/dsbin/usr/local/bin#g" > $D/pick.sh
pick(){ (PATH="$1:/usr/bin:/bin"; die(){ echo "DIE $*"; exit 1; }; info(){ :; }; source $D/pick.sh; echo "$DSN"); }
mkdir -p $D/other; printf '#!/bin/sh\necho other\n' > $D/other/nlx; chmod +x $D/other/nlx
check "nlx 没被占用：叫 nlx" '[[ $(pick /nonexistent) == nlx ]]' "$(pick /nonexistent)"
check "nlx 被别的程序占用：改叫 nodelux" '[[ $(pick $D/other) == nodelux ]]' "$(pick $D/other)"
printf '#!/usr/bin/env bash\n# Nodelux 管理命令（Docker 版，安装脚本生成）\n' > $D/dsbin/usr/local/bin/nodelux
check "以前已经改名装过：沿用 nodelux" '[[ $(pick $D/other) == nodelux ]]' ""
rm -f $D/dsbin/usr/local/bin/nodelux; printf '#!/bin/sh\n' > $D/other/nodelux; chmod +x $D/other/nodelux
check "nlx、nodelux 都被占：叫 nodelux-ctl" '[[ $(pick $D/other) == nodelux-ctl ]]' "$(pick $D/other)"
printf '#!/bin/sh\n' > $D/other/nodelux-ctl; chmod +x $D/other/nodelux-ctl
check "全被占：明确报错" '[[ $(pick $D/other) == *"都被别的程序占用"* ]]' "$(pick $D/other)"

echo "== 收尾"
cleanup
docker rmi -f alpine:3.22 debian:stable-slim openwrt/rootfs:x86-64-openwrt-24.10 mcr.microsoft.com/powershell:latest >/dev/null 2>&1
systemctl stop docker docker.socket 2>/dev/null; systemctl disable docker docker.socket >/dev/null 2>&1
check "Docker 已关闭、不开机启动；真实节点探针还在跑" '! systemctl is-active --quiet docker && [[ $(systemctl is-enabled docker 2>/dev/null) != enabled ]] && systemctl is-active --quiet nodelux-agent' "$(systemctl is-active docker) $(systemctl is-enabled docker)"
rm -rf $D
echo "结果：通过 $PASS，失败 $FAILN"
