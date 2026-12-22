#!/usr/bin/env bash
# Nodelux 手动诊断（TCPing / iperf3）端到端测试：独立实例（端口 18097）+ 真实探针 + 本机临时 iperf3 服务端（127.0.0.1:15202）。
set -u
B=http://127.0.0.1:18097
D=/tmp/nlx-diag
J=$D/jar
IP=15202
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
# 等任务结束，输出最终 JSON
poll() { local R; for i in $(seq 1 ${2:-40}); do R=$(curl -s -b $J $B/api/admin/v1/servers/$SID/manual-diagnosis/tasks/$1)
  [[ $R =~ \"status\":\"(done|failed|canceled|expired)\" ]] && { echo "$R"; return; }; sleep 1; done; echo "$R"; }
startdiag() { post -d "$2" $B/api/admin/v1/servers/$SID/$1/diagnose; }
tid() { echo "$1" | J1 "d['data']['taskId']"; }
apid() { pgrep -f "$D/bin/nodelux-agent run" | head -1; }

pkill -f "listen :18097" 2>/dev/null; pkill -f "$D/bin/nodelux-agent" 2>/dev/null; sleep 1
rm -rf $D; mkdir -p $D/data/agents $D/bin
cp /opt/nodelux/data/agents/* $D/data/agents/
cp $D/data/agents/nodelux-agent-linux-amd64 $D/bin/nodelux-agent
iperf3 -s -B 127.0.0.1 -p $IP >/dev/null 2>&1 & IPID=$!
/opt/nodelux/nodelux-panel serve --listen :18097 --data $D/data > $D/panel.log 2>&1 &
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
TOK=$(post -d '{"validityMinutes":30}' $B/api/admin/v1/node-enrollments | grep -oE '"token":"[^"]+"' | cut -d'"' -f4)
$D/bin/nodelux-agent register --panel $B --key "$TOK" --config $D/agent.json >/dev/null
SID=$(grep -oE '"sid": "[a-z0-9]+"' $D/agent.json | cut -d'"' -f4)
( cd $D && nohup $D/bin/nodelux-agent run --config $D/agent.json > $D/agent.log 2>&1 & )
for i in $(seq 1 30); do curl -s -b $J $B/api/admin/v1/servers/$SID/mtr/capabilities | grep -q '"agentSupport":true' && break; sleep 1; done
check "准备：探针上线、iperf3 服务端在听" '[[ -n $SID ]] && ss -ltn | grep -q 127.0.0.1:$IP' ""

echo "== 1 TCPing"
R=$(startdiag tcping '{"host":"127.0.0.1","port":18097,"count":3,"timeout":2}'); T=$(tid "$R")
R=$(poll $T); check "连得上的端口：3/3 成功" '[[ $(echo $R | J1 "d[\"data\"][\"result\"][\"successful\"]") == 3 && $R == *avg_time* ]]' "$R"
R=$(startdiag tcping '{"host":"127.0.0.1","port":1,"count":2,"timeout":2}'); R=$(poll $(tid "$R"))
check "关着的端口：0 成功，错误写明被拒绝" '[[ $(echo $R | J1 "d[\"data\"][\"result\"][\"successful\"]") == 0 && $R == *refused* ]]' "$R"
R=$(poll $(tid "$(startdiag tcping '{"host":"localhost","port":18097,"count":2,"timeout":2,"addressFamily":"dual"}')")); check "双栈：IPv4、IPv6 各测一遍" '[[ $R == *"\"dual\":true"* && $R == *"\"ipv4\":"* && $R == *"\"ipv6\":"* ]]' "$R"
R=$(poll $(tid "$(startdiag tcping '{"host":"127.0.0.1","port":18097,"count":2,"timeout":2,"addressFamily":"ipv6"}')")); check "目标没有 IPv6：说清楚" '[[ $R == *TCPING_TARGET_FAMILY_UNAVAILABLE* ]]' "$R"
R=$(startdiag tcping '{"host":"bad host","port":80,"count":3}'); check "目标格式校验" '[[ $R == *INVALID_TARGET* ]]' "$R"
R=$(startdiag tcping '{"host":"1.1.1.1","port":0,"count":3}'); check "端口范围校验" '[[ $R == *INVALID_PORT* ]]' "$R"
R=$(startdiag tcping '{"host":"1.1.1.1","port":80,"count":101}'); check "次数范围校验" '[[ $R == *INVALID_COUNT* ]]' "$R"

echo "== 2 iperf3 测速"
R=$(startdiag iperf3 "{\"host\":\"127.0.0.1\",\"port\":$IP,\"time\":3,\"parallel\":1,\"protocol\":\"tcp\"}"); R=$(poll $(tid "$R"))
check "TCP 3 秒：成功、3 段明细、有带宽/流量/重传" '[[ $(echo $R | J1 "d[\"data\"][\"result\"][\"success\"] and len(d[\"data\"][\"result\"][\"stats\"])==3 and d[\"data\"][\"result\"][\"total\"][\"bitrate\"]>0 and d[\"data\"][\"result\"][\"total\"][\"transfer\"]>0 and \"retr\" in d[\"data\"][\"result\"][\"total\"]") == True ]]' "$R"
echo "  （TCP 带宽 $(echo $R | J1 "round(d['data']['result']['total']['bitrate'])") Mbps）"
R=$(startdiag iperf3 "{\"host\":\"127.0.0.1\",\"port\":$IP,\"time\":2,\"parallel\":4,\"protocol\":\"tcp\"}"); R=$(poll $(tid "$R"))
check "4 线程并行成功" '[[ $(echo $R | J1 "d[\"data\"][\"result\"][\"success\"]") == True ]]' "$R"
R=$(startdiag iperf3 "{\"host\":\"127.0.0.1\",\"port\":$IP,\"time\":2,\"parallel\":1,\"protocol\":\"tcp\",\"reverse\":true}"); R=$(poll $(tid "$R"))
check "反向（下载）成功" '[[ $(echo $R | J1 "d[\"data\"][\"result\"][\"success\"]") == True ]]' "$R"
R=$(startdiag iperf3 "{\"host\":\"127.0.0.1\",\"port\":$IP,\"time\":2,\"parallel\":1,\"protocol\":\"udp\"}"); R=$(poll $(tid "$R"))
check "UDP 成功且不带重传" '[[ $(echo $R | J1 "d[\"data\"][\"result\"][\"success\"] and d[\"data\"][\"result\"][\"protocol\"]==\"udp\" and \"retr\" not in d[\"data\"][\"result\"][\"total\"]") == True ]]' "$R"

echo "== 3 参数与出错"
R=$(startdiag iperf3 "{\"host\":\"127.0.0.1\",\"port\":$IP,\"time\":90,\"parallel\":1}"); check "超过 60 秒不确认被拒" '[[ $R == *CONFIRM_REQUIRED* ]]' "$R"
R=$(startdiag iperf3 "{\"host\":\"127.0.0.1\",\"port\":$IP,\"time\":5,\"parallel\":11}"); check "并行数上限 10" '[[ $R == *INVALID_PARALLEL* ]]' "$R"
R=$(startdiag iperf3 "{\"host\":\"127.0.0.1\",\"port\":$IP,\"time\":0,\"parallel\":1}"); check "时长至少 1 秒" '[[ $R == *INVALID_TIME* ]]' "$R"
R=$(startdiag iperf3 '{"host":"","port":5201,"time":5,"parallel":1}'); check "没填服务器地址" '[[ $R == *INVALID_TARGET* ]]' "$R"
R=$(startdiag iperf3 '{"host":"127.0.0.1","port":15999,"time":2,"parallel":1}'); R=$(poll $(tid "$R"))
check "连不上服务端：失败并说明原因" '[[ $R == *'"'"'"status":"failed"'"'"'* && $R == *iperf3* ]]' "$(echo $R | J1 "d['data']['error']")"
echo "  （错误：$(echo $R | J1 "d['data']['error']")）"

echo "== 4 中途取消"
R=$(startdiag iperf3 "{\"host\":\"127.0.0.1\",\"port\":$IP,\"time\":30,\"parallel\":1}"); T=$(tid "$R")
sleep 4; CL=$(pgrep -f "iperf3 -c 127.0.0.1 -p $IP" | wc -l)
check "测速进行中（节点上有 iperf3 客户端进程）" '[[ $CL -ge 1 ]]' "$CL"
R=$(post -d '{}' $B/api/admin/v1/servers/$SID/manual-diagnosis/tasks/$T/cancel); check "取消请求成功" '[[ $R == *canceled* ]]' "$R"
sleep 3; R=$(poll $T 3)
check "任务状态变为已取消" '[[ $R == *'"'"'"status":"canceled"'"'"'* ]]' "$R"
check "节点上的 iperf3 客户端已被停掉" '[[ $(pgrep -f "iperf3 -c 127.0.0.1 -p $IP" | wc -l) == 0 ]]' "$(pgrep -fa "iperf3 -c")"
sleep 2; R=$(startdiag iperf3 "{\"host\":\"127.0.0.1\",\"port\":$IP,\"time\":2,\"parallel\":1}"); R=$(poll $(tid "$R"))
check "取消后可以马上再测" '[[ $(echo $R | J1 "d[\"data\"][\"result\"][\"success\"]") == True ]]' "$R"
R=$(post -d '{}' $B/api/admin/v1/servers/nosuchsid/manual-diagnosis/tasks/$T/cancel); check "不能取消别的节点的任务" '[[ $R == *NOT_FOUND* ]]' "$R"

echo "== 5 权限、审计、旧探针"
C=$(curl -s -o /dev/null -w %{http_code} -X POST -H "Content-Type: application/json" -d '{}' $B/api/admin/v1/servers/$SID/iperf3/diagnose); check "未登录不能发起" '[[ $C == 401 ]]' "$C"
R=$(curl -s -b $J "$B/api/admin/audit/logs?limit=100"); check "写入审计" '[[ $R == *iperf3_diagnose* && $R == *tcping_diagnose* ]]' ""
OLD=$(ls /usr/local/bin/nodelux-agent.old 2>/dev/null)
if [[ -n $OLD && $($OLD version) == 0.3.0 ]]; then
  pkill -f "$D/bin/nodelux-agent run"; sleep 1; cp $OLD $D/bin/nodelux-agent
  ( cd $D && nohup $D/bin/nodelux-agent run --config $D/agent.json > $D/agent.log 2>&1 & )
  for i in $(seq 1 30); do curl -s -b $J $B/api/admin/v1/servers/$SID/mtr/capabilities | grep -q '"agentSupport":true' && break; sleep 1; done; sleep 2
  R=$(startdiag tcping '{"host":"127.0.0.1","port":18097,"count":1}'); check "0.3.0 旧探针提示先升级" '[[ $R == *AGENT_OUTDATED* ]]' "$R"
else
  echo "  （跳过：没有 0.3.0 旧探针可用）"
fi

kill $IPID 2>/dev/null; pkill -f "listen :18097"; pkill -f "$D/bin/nodelux-agent"; sleep 1
check "收尾：临时 iperf3 服务端已关" '! ss -ltn | grep -q 127.0.0.1:$IP' ""
echo "结果：通过 $PASS，失败 $FAILN"
rm -rf $D
