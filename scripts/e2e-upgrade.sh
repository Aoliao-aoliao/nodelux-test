#!/usr/bin/env bash
# Nodelux 探针升级端到端测试：独立实例（端口 18090）+ 用旧版本号编译的真实探针。
set -u
B=http://127.0.0.1:18090
D=/tmp/nlx-up
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
post() { curl -s --max-time 60 -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
ver()  { curl -s -b $J $B/api/admin/servers/active-probes/status | J1 "next((x.get('agentVersion') or '') for x in d['data']['servers'] if x['sid']=='$SID')"; }
apid() { pgrep -f "$D/bin/nodelux-agent run" | head -1; }
startagent(){ ( cd $D && nohup $D/bin/nodelux-agent run --config $D/agent.json > $D/agent.log 2>&1 & ); }
waitver(){ for i in $(seq 1 40); do V=$(ver); [[ $V == "$1" ]] && return 0; sleep 1; done; return 1; }

pkill -f "listen :18090" 2>/dev/null; pkill -f "$D/bin/nodelux-agent" 2>/dev/null; sleep 1
rm -rf $D; mkdir -p $D/data/agents $D/bin
OLDREAL=$(ls /usr/local/bin/nodelux-agent.bak-0.2.0 2>/dev/null || echo /usr/local/bin/nodelux-agent); cp $OLDREAL $D/old-0.2.0
cp /opt/nodelux/data/agents/* $D/data/agents/
NEWV=$($D/data/agents/nodelux-agent-linux-amd64 version)
PUB=$(cat /opt/nodelux/agent-sign.pub 2>/dev/null)   # CI 用测试签名钥匙
(export PATH=$PATH:/usr/local/go/bin; cd /opt/nodelux-src && CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.version=0.2.9 ${PUB:+-X main.agentSignPub=$PUB}" -o $D/old-0.2.9 ./cmd/agent) || { echo "编译旧版本失败"; exit 1; }
/opt/nodelux/nodelux-panel serve --listen :18090 --data $D/data > $D/panel.log 2>&1 &
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
TOK=$(post -d '{"validityMinutes":30}' $B/api/admin/v1/node-enrollments | grep -oE '"token":"[^"]+"' | cut -d'"' -f4)
cp $D/old-0.2.9 $D/bin/nodelux-agent
$D/bin/nodelux-agent register --panel $B --key "$TOK" --config $D/agent.json >/dev/null
SID=$(grep -oE '"sid": "[a-z0-9]+"' $D/agent.json | cut -d'"' -f4)
startagent

echo "== 1 版本信息"
R=$(curl -s -b $J $B/admin/settings/agent-releases); check "最新版本是 $NEWV" '[[ $R == *"\"latestVersion\":\"$NEWV\""* ]]' "$R"
check "旧探针 0.2.9 上线" 'waitver 0.2.9' "$(ver)"

echo "== 2 在线升级"
P1=$(apid)
R=$(post -X POST $B/admin/servers/$SID/probe-upgrade); check "升级成功" '[[ $R == *"已升级到 v$NEWV"* && $R == *'"'"'"method":"agent"'"'"'* ]]' "$R"
check "节点以新版本重新连上" 'waitver $NEWV' "$(ver)"
check "可执行文件已替换" '[[ $($D/bin/nodelux-agent version) == $NEWV ]]' "$($D/bin/nodelux-agent version)"
check "保留了旧版本" '[[ $($D/bin/nodelux-agent.old version) == 0.2.9 ]]' ""
check "原地重启（进程号不变）" '[[ -n $P1 && $(apid) == $P1 ]]' "$P1 -> $(apid)"
R=$(post -X POST $B/admin/servers/$SID/probe-upgrade); check "已是最新时不重复升级" '[[ $R == *ALREADY_LATEST* ]]' "$R"
R=$(curl -s "$B/api/admin/audit/logs?pageSize=50" -b $J); check "写入审计" '[[ $R == *agent_upgrade* ]]' ""

echo "== 3 坏安装包被拒"
pkill -f "$D/bin/nodelux-agent run"; sleep 1; cp $D/old-0.2.9 $D/bin/nodelux-agent; startagent; waitver 0.2.9
cp $D/data/agents/nodelux-agent-linux-amd64 $D/good.bin
printf '#!/bin/sh\necho 6.6.6\n' > $D/data/agents/nodelux-agent-linux-amd64; chmod +x $D/data/agents/nodelux-agent-linux-amd64
R=$(post -X POST $B/admin/servers/$SID/probe-upgrade); check "坏安装包被拒（签名或试运行不过）" '[[ $R == *试运行失败* || $R == *签名校验失败* ]]' "$R"
check "探针继续用旧版本运行" '[[ $($D/bin/nodelux-agent version) == 0.2.9 && $(ver) == 0.2.9 && -n $(apid) ]]' "$(ver)"
cp $D/good.bin $D/data/agents/nodelux-agent-linux-amd64

echo "== 4 自动升级"
R=$(post -d '{"autoUpgradeEnabled":true}' $B/api/admin/servers/active-probes/strategy); check "开启自动升级" '[[ $R == *'"'"'"autoUpgradeEnabled":true'"'"'* ]]' "$R"
pkill -f "$D/bin/nodelux-agent run"; sleep 1; cp $D/old-0.2.9 $D/bin/nodelux-agent; startagent
check "旧探针连上后自动升到新版本" 'waitver $NEWV' "$(ver) $(tail -3 $D/agent.log)"
post -d '{"autoUpgradeEnabled":false}' $B/api/admin/servers/active-probes/strategy >/dev/null

echo "== 5 已经发布出去的探针（当时的安装脚本和代码）装成系统服务，再在线升级"
# 前面几节的「旧探针」是新代码改了个版本号；这里才是用户机器上真正在跑的那几版
live(){ curl -s -b $J $B/api/allnode_status | J1 "(lambda s: isinstance(s, dict) and not s.get('offline'))(d['data']['$SID'].get('stat'))"; }
real(){ systemctl cat nodelux-agent 2>/dev/null | grep '^ExecStart' | grep -qv 'sleep infinity'; }   # sleep：测试机上占位的服务
pkill -f "$D/bin/nodelux-agent run"; sleep 1
if [[ $(id -u) != 0 || ! -d /run/systemd/system ]] || real; then echo "  （要 root 和 systemd，机器上也不能已经装了探针，跳过这一节）"; else
systemctl disable --now nodelux-agent >/dev/null 2>&1; rm -f /etc/systemd/system/nodelux-agent.service; systemctl daemon-reload
for T in v0.1.1 v0.1.2; do
  rm -rf $D/src; git clone -q --depth 1 -b $T https://github.com/Aoliao-aoliao/nodelux.git $D/src 2>&1 | grep -v "detached\|^$" | head -3
  (export PATH=$PATH:/usr/local/go/bin; cd $D/src && CGO_ENABLED=0 go build -trimpath -ldflags "-s -w ${PUB:+-X main.agentSignPub=$PUB}" -o $D/old-$T ./cmd/agent) || { bad "$T 的探针编译 :: 没编译成"; continue; }
  OV=$($D/old-$T version); K=$(post -d '{"validityMinutes":30}' $B/api/admin/v1/node-enrollments | grep -oE '"token":"[^"]+"' | cut -d'"' -f4)
  R=$(NODELUX_AGENT_FILE=$D/old-$T bash $D/src/internal/agentinstall/install.sh "$K" "$B" active-report 2>&1); SID=$(grep -oE '"sid": "[a-z0-9]+"' /etc/nodelux/agent.json | cut -d'"' -f4)
  check "$T 的探针 $OV 用当时的脚本装好，连上新面板" '[[ -n $SID ]] && waitver $OV' "$(ver) $R"
  R=$(post -X POST $B/admin/servers/$SID/probe-upgrade); check "$OV 在线升级成功" '[[ $R == *"已升级到 v$NEWV"* ]]' "$R"
  check "以新版本重新连上，照常上报" 'waitver $NEWV && sleep 5 && [[ $(live) == True && $(/usr/local/bin/nodelux-agent version) == $NEWV ]]' "$(ver) $(live) $(journalctl -u nodelux-agent -n 5 --no-pager -o cat 2>&1)"
  systemctl restart nodelux-agent; sleep 4; check "重启服务后还是新版本，nlxa 命令能用" 'waitver $NEWV && [[ $(systemctl is-active nodelux-agent) == active && $(nlxa status 2>&1) == *"$NEWV"* ]]' "$(ver) $(nlxa status 2>&1 | head -5)"
  R=$(curl -fsSL $B/nodelux/install-nodelux-agent.sh | bash -s -- uninstall 2>&1); sleep 1; check "新脚本能把它卸干净" '! real && [[ ! -e /etc/nodelux && ! -e /usr/local/bin/nodelux-agent && -z $(pgrep -f "nodelux-agent run") ]]' "$R $(ls /etc/nodelux /usr/local/bin/nodelux-agent* 2>&1) $(pgrep -af "nodelux-agent run")"
done; fi

echo "== 6 不支持在线升级时"
if [[ ! -f /usr/local/bin/nodelux-agent.bak-0.2.0 ]]; then echo "  （没有真正的旧版 0.2.0 探针，跳过这一节）"; else
pkill -f "$D/bin/nodelux-agent run"; sleep 1; cp $D/old-0.2.0 $D/bin/nodelux-agent; startagent; waitver $($D/old-0.2.0 version)
R=$(post -X POST $B/admin/servers/$SID/probe-upgrade); check "旧探针且没有 SSH：给出原因" '[[ $R == *不支持在线升级* && $R == *SSH_CONFIG_MISSING* ]]' "$R"
pkill -f "$D/bin/nodelux-agent run"; sleep 2
R=$(post -X POST $B/admin/servers/$SID/probe-upgrade); check "离线且没有 SSH：给出原因" '[[ $R == *节点不在线* ]]' "$R"
fi
C=$(curl -s -o /dev/null -w %{http_code} -X POST $B/admin/servers/$SID/probe-upgrade); check "未登录不能升级" '[[ $C == 401 || $C == 403 ]]' "$C"

pkill -f "$D/bin/nodelux-agent"; pkill -f "listen :18090"
echo "结果：通过 $PASS，失败 $FAILN"
rm -rf $D
