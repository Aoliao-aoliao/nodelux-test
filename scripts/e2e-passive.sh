#!/usr/bin/env bash
# 被动模式端到端测试：独立面板（端口 18132）+ 真实探针（被动监听 18133 / 18134）。
set -u
B=http://127.0.0.1:18132
D=/tmp/nlx-passive
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
csrf() { CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4); }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
cfg()  { curl -s -b $J $B/api/admin/servers/$SID/agent-config; }
mode() { cfg | J1 'd["data"]["effectiveMode"], d["data"]["runtimeStatus"]["controlPlane"]["connected"]'; }
# 等到 mode 输出为期望值（最多 40 秒）
waitm(){ for i in $(seq 1 40); do [[ "$(mode)" == "$1" ]] && return 0; sleep 1; done; return 1; }
apid() { pgrep -f "$D/bin/nodelux-agent run" | head -1; }
startagent(){ ( cd $D && nohup $D/bin/nodelux-agent run --config $D/agent.json >> $D/agent.log 2>&1 & ); sleep 1; }
listening(){ ss -ltn | grep -q ":$1 "; }

pkill -f "listen :18132" 2>/dev/null; pkill -f "$D/bin/nodelux-agent" 2>/dev/null; sleep 1
rm -rf $D; mkdir -p $D/data/agents $D/bin
cp /opt/nodelux/data/agents/* $D/data/agents/
cp $D/data/agents/nodelux-agent-linux-amd64 $D/bin/nodelux-agent
( /opt/nodelux/nodelux-panel serve --listen :18132 --data $D/data > $D/panel.log 2>&1 & )
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
csrf
CS=$(post -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password | grep -oE "[0-9a-f]{64}")
post -H "X-CSRF-Token: $CS" -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password >/dev/null
curl -s -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login >/dev/null; csrf

echo "== 1 安装脚本"
S=$(curl -s $B/nodelux/install.sh)
check "安装脚本认识 passive 参数并传给探针" '[[ $S == *"passive)"* && $S == *"--listen \"\$LISTEN\""* && $S == *"放行"* ]]' ""
printf '%s' "$S" > $D/install.sh; bash -n $D/install.sh
check "安装脚本语法正确" '[[ $? == 0 ]]' ""

echo "== 2 被动模式注册"
TOK=$(post -d '{"validityMinutes":30}' $B/api/admin/v1/node-enrollments | grep -oE '"token":"[^"]+"' | cut -d'"' -f4)
R=$($D/bin/nodelux-agent register --panel $B --key "$TOK" --config $D/agent.json --listen 18133)
check "注册时提示放行端口" '[[ $R == *"18133"* && $R == *放行* ]]' "$R"
check "探针配置里记下监听端口" '[[ $(J1 "d[\"listen\"]" < $D/agent.json) == 18133 ]]' "$(cat $D/agent.json)"
SID=$(J1 'd["sid"]' < $D/agent.json)
R=$(curl -s -b $J $B/api/admin/v1/servers/$SID/detail)
check "面板记为被动模式、端口 18133" '[[ $(echo "$R" | J1 "d[\"data\"][\"server\"][\"data\"][\"api\"][\"mode\"], d[\"data\"][\"server\"][\"data\"][\"api\"][\"port\"]") == "False 18133" ]]' "${R:0:300}"
check "节点列表显示被动" '[[ $(curl -s -b $J $B/api/admin/v1/servers/overview) == *"\"agentMode\":\"被动\""* || $(curl -s -b $J $B/admin/servers) == *"被动"* ]]' ""
post -d '{"data":{"api":{"mode":false,"port":18133,"host":"127.0.0.1"}}}' $B/admin/servers/$SID/edit >/dev/null

echo "== 3 面板连探针"
startagent
check "探针在 18133 端口监听" 'sleep 1; listening 18133' "$(tail -3 $D/agent.log)"
check "面板主动连上探针（被动模式在线）" 'waitm "passive True"' "$(mode) $(tail -3 $D/panel.log)"
R=$(cfg); check "编辑页显示实际运行的模式和端口" '[[ $(echo "$R" | J1 "d[\"data\"][\"application\"][\"status\"], d[\"data\"][\"application\"][\"effectiveMode\"], d[\"data\"][\"application\"][\"observed\"][\"apiPort\"]") == "applied passive 18133" ]]' "${R:0:600}"
sleep 3
check "收到监控数据" '[[ $(curl -s $B/api/allnode_status | J1 "d[\"data\"][\"$SID\"][\"stat\"][\"cpu\"] is not None" 2>/dev/null) == True ]]' "$(curl -s $B/api/allnode_status | head -c 300)"

echo "== 4 握手安全"
N=$(curl -s http://127.0.0.1:18133/nodelux/challenge)
KEY=$(J1 'd["apiKey"]' < $D/agent.json)
check "随机数接口不泄露密钥" '[[ $N == *nonce* && $N != *$KEY* ]]' "$N"
NN=$(echo "$N" | J1 'd["nonce"]')
WSH=(-H "Connection: Upgrade" -H "Upgrade: websocket" -H "Sec-WebSocket-Version: 13" -H "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==")
R=$(curl -s -o /dev/null -w "%{http_code}" --max-time 2 "${WSH[@]}" -H "X-Nodelux-Nonce: $NN" -H "X-Nodelux-Auth: 00" http://127.0.0.1:18133/nodelux/ws)
check "签名不对 → 拒绝" '[[ $R == 401 ]]' "$R"
R=$(curl -s -o /dev/null -w "%{http_code}" --max-time 2 "${WSH[@]}" -H "Authorization: Bearer $KEY" http://127.0.0.1:18133/nodelux/ws)
check "直接带密钥（不签名）→ 拒绝" '[[ $R == 401 ]]' "$R"
check "被拒后面板连接不受影响" 'waitm "passive True"' "$(mode)"
SIG=$(python3 -c "import hmac,hashlib,sys;print(hmac.new(sys.argv[1].encode(),b'nodelux-passive:'+sys.argv[2].encode(),hashlib.sha256).hexdigest())" "$KEY" "$NN")
R=$(curl -s -o /dev/null -w "%{http_code}" --max-time 2 "${WSH[@]}" -H "X-Nodelux-Nonce: 00000000$(echo "$NN" | cut -c9-)" -H "X-Nodelux-Auth: $SIG" http://127.0.0.1:18133/nodelux/ws)
check "改动过的随机数 → 拒绝" '[[ $R == 401 ]]' "$R"
R=$(curl -s -o /dev/null -w "%{http_code}" --max-time 2 "${WSH[@]}" -H "X-Nodelux-Nonce: $NN" -H "X-Nodelux-Auth: $SIG" http://127.0.0.1:18133/nodelux/ws)
check "正确签名第一次 → 通过" '[[ $R == 101 ]]' "$R"
R=$(curl -s -o /dev/null -w "%{http_code}" --max-time 2 "${WSH[@]}" -H "X-Nodelux-Nonce: $NN" -H "X-Nodelux-Auth: $SIG" http://127.0.0.1:18133/nodelux/ws)
check "同一个随机数和签名重放 → 拒绝" '[[ $R == 401 ]]' "$R"
check "面板自动重新连上" 'waitm "passive True"' "$(mode)"

echo "== 5 预检"
R=$(post -d '{"desiredMode":"active"}' $B/api/admin/servers/$SID/mode-switch/preflight)
check "切主动预检通过" '[[ $R == *预检通过* && $R == *探针版本支持切换* ]]' "$R"
R=$(post -d '{"desiredMode":"passive"}' $B/api/admin/servers/$SID/mode-switch/preflight)
check "被动预检显示连接地址和放行提示" '[[ $R == *127.0.0.1:18133* && $R == *放行* ]]' "$R"

echo "== 6 被动 → 主动"
P1=$(apid)
R=$(post -X PUT -d '{"desiredMode":"active"}' $B/api/admin/servers/$SID/agent-config)
check "保存切换" '[[ $R == *已保存* ]]' "$R"
check "探针改为主动上报并重新在线" 'waitm "active True"' "$(mode) $(tail -5 $D/agent.log)"
check "探针配置去掉监听端口、端口已关闭" '[[ $(J1 "d.get(\"listen\",0)" < $D/agent.json) == 0 ]] && ! listening 18133' "$(cat $D/agent.json)"
check "探针是原地重启（同一进程号）" '[[ $(apid) == $P1 ]]' "$P1 $(apid)"
check "节点列表显示主动" '[[ $(curl -s -b $J $B/api/admin/v1/servers/$SID/detail | J1 "d[\"data\"][\"server\"][\"data\"][\"api\"][\"mode\"]") == True ]]' ""

echo "== 7 主动 → 被动（换端口）：面板不能远程开端口，要在节点上用 nlxa 切"
R=$(post -X PUT -d '{"desiredMode":"passive","port":18134}' $B/api/admin/servers/$SID/agent-config)
sleep 6
R=$(cfg); check "编辑页看得出节点还没切过来" '[[ $(echo "$R" | J1 "d[\"data\"][\"application\"][\"status\"], d[\"data\"][\"application\"][\"effectiveMode\"]") == "pending active" ]]' "${R:0:600}"
check "面板没有远程切被动（探针仍主动、没开端口）" '[[ $(J1 "d.get(\"listen\",0)" < $D/agent.json) == 0 ]] && ! listening 18134' "$(cat $D/agent.json)"
R=$(post -d '{"targetMode":"passive","port":18134}' $B/api/admin/servers/$SID/mode-switch/preflight)
check "预检给出本机切换命令" '[[ $R == *"nlxa mode passive 18134"* ]]' "$R"
ln -sf $D/bin/nodelux-agent $D/bin/nlxa
R=$(NODELUX_AGENT_CONFIG=$D/agent.json $D/bin/nlxa mode passive 70000 2>&1); check "nlxa 端口超范围被拒" '[[ $R == *1～65535* ]]' "$R"
R=$(NODELUX_AGENT_CONFIG=$D/agent.json $D/bin/nlxa mode passive 18134 2>&1); check "nlxa 提醒后台也要改成被动" '[[ $R == *后台的通信模式也要改成被动* ]]' "$R"
check "nlxa 在本机写入被动端口" '[[ $(J1 "d[\"listen\"]" < $D/agent.json) == 18134 ]]' "$(cat $D/agent.json)"
pkill -f "$D/bin/nodelux-agent run"; sleep 1; startagent
check "探针改为被动，面板连上新端口" 'waitm "passive True"' "$(mode) $(tail -5 $D/agent.log)"
check "探针监听 18134" 'listening 18134 && [[ $(J1 "d[\"listen\"]" < $D/agent.json) == 18134 ]]' "$(cat $D/agent.json)"
check "切换写入审计" '[[ $(curl -s -b $J "$B/api/admin/audit/logs?page=1&pageSize=50") == *agent_mode_change* ]]' ""

echo "== 8 探针离线时切换，上线后补发"
pkill -f "$D/bin/nodelux-agent run"; sleep 2
post -X PUT -d '{"desiredMode":"active"}' $B/api/admin/servers/$SID/agent-config >/dev/null
check "离线时只保存设置" '[[ $(cfg | J1 "d[\"data\"][\"desiredMode\"]") == active ]]' ""
startagent
check "探针还在旧端口监听，面板照旧连上并通知它改为主动" 'waitm "active True"' "$(mode) $(tail -5 $D/agent.log)"
check "最终探针配置为主动" '[[ $(J1 "d.get(\"listen\",0)" < $D/agent.json) == 0 ]]' "$(cat $D/agent.json)"

echo "== 9 停用 / 参数校验"
R=$(post -X PUT -d '{"desiredMode":"passive","port":70000}' $B/api/admin/servers/$SID/agent-config)
check "端口超范围被拒" '[[ $R == *INVALID_PORT* ]]' "$R"
R=$(post -X PUT -d '{"desiredMode":"xx"}' $B/api/admin/servers/$SID/agent-config)
check "未知模式被拒" '[[ $R == *INVALID_MODE* ]]' "$R"
check "运行日志没有报错" '[[ $(grep -ciE "panic|fatal" $D/panel.log $D/agent.log | awk -F: "{s+=\$2} END {print s}") == 0 ]]' "$(grep -iE "panic|fatal" $D/*.log | head -3)"

echo "== 10 已发布的旧版：面板先更新，被动模式的旧探针照常连上，能在线升级；面板换回旧版也连得上"
panel(){ pkill -f "listen :18132"; sleep 1; ( $1 serve --listen :18132 --data $D/old/data > $D/panel-$2.log 2>&1 & ); for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done; }
over(){ curl -s -b $J $B/api/admin/servers/active-probes/status | python3 -c "import json,sys; print(next((x.get('agentVersion') or '' for x in json.load(sys.stdin)['data']['servers'] if x['sid']=='$SID'),''))" 2>/dev/null; }
waitver(){ for i in $(seq 1 60); do [[ $(over) == "$1" ]] && return 0; sleep 1; done; return 1; }
pkill -f "$D/bin/nodelux-agent run"; PUB=$(cat /opt/nodelux/agent-sign.pub 2>/dev/null); NEWV=$(/opt/nodelux/data/agents/nodelux-agent-linux-amd64 version)
if python3 "$(dirname "$0")/check/oldver.py" 0.1.5 $D/real "$PUB"; then
  mkdir -p $D/old/data/agents; cp $D/real/agents/* $D/old/data/agents/; cp $D/real/agents/nodelux-agent-linux-amd64 $D/bin/nodelux-agent; rm -f $J
  panel $D/real/nodelux-panel old
  CODE=$($D/real/nodelux-panel login --data $D/old/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
  curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null; csrf
  CS=$(post -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password | grep -oE "[0-9a-f]{64}")
  post -H "X-CSRF-Token: $CS" -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password >/dev/null
  lg(){ curl -s -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login >/dev/null; csrf; }; lg
  TOK=$(post -d '{"validityMinutes":30}' $B/api/admin/v1/node-enrollments | grep -oE '"token":"[^"]+"' | cut -d'"' -f4)
  rm -f $D/agent.json; R=$($D/bin/nodelux-agent register --panel $B --key "$TOK" --config $D/agent.json --listen 18133); SID=$(J1 'd["sid"]' < $D/agent.json)
  post -d '{"data":{"api":{"mode":false,"port":18133,"host":"127.0.0.1"}}}' $B/admin/servers/$SID/edit >/dev/null; startagent
  check "旧面板 + 旧探针 0.3.7：连上" 'waitver 0.3.7' "$R $(over) $(tail -3 $D/panel-old.log)"
  cp /opt/nodelux/data/agents/* $D/old/data/agents/; panel /opt/nodelux/nodelux-panel new; lg
  check "面板更新后：旧探针照常连上" 'waitm "passive True" && waitver 0.3.7' "$(mode) $(over) $(tail -3 $D/panel-new.log)"
  R=$(post -X POST $B/admin/servers/$SID/probe-upgrade); check "在线升级到 $NEWV" '[[ $R == *"已升级到 v$NEWV"* ]] && waitver $NEWV' "$R $(over)"
  check "升级后重新连上，数据是加密的" 'waitm "passive True" && [[ $(grep 面板已连接 $D/agent.log | tail -1) == *encrypted=true* ]]' "$(grep 面板已连接 $D/agent.log | tail -3)"
  panel $D/real/nodelux-panel back; lg
  check "面板换回旧版：新探针照样连得上" 'waitm "passive True"' "$(mode) $(tail -3 $D/panel-back.log)"
else bad "取已发布的 0.1.5 :: 没取到"; fi

pkill -f "listen :18132" 2>/dev/null; pkill -f "$D/bin/nodelux-agent" 2>/dev/null
rm -rf $D
echo "结果：通过 $PASS，失败 $FAILN"
