#!/usr/bin/env bash
# Nodelux 路由检测（MTR）/ 流媒体检测 端到端测试：独立实例（端口 18086）+ 真实探针。
set -u
B=http://127.0.0.1:18086
D=/tmp/nlx-rt
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }

pkill -f "listen :18086" 2>/dev/null; pkill -f "nlx-rt/agent" 2>/dev/null; sleep 1
rm -rf $D; mkdir -p $D/data/agents
cp /opt/nodelux/data/agents/* $D/data/agents/
/opt/nodelux/nodelux-panel serve --listen :18086 --data $D/data > $D/panel.log 2>&1 &
sleep 2
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
E=$(post -d '{"validityMinutes":30}' $B/api/admin/v1/node-enrollments); TOK=$(echo "$E" | grep -oE '"token":"[^"]+"' | cut -d'"' -f4)
A=$D/data/agents/nodelux-agent-linux-amd64
echo "探针版本：$($A version 2>&1 | head -1)"
$A register --panel $B --key "$TOK" --config $D/agent.json >/dev/null 2>&1; SA=$(grep -oE '"sid": "[a-z0-9]+"' $D/agent.json | cut -d'"' -f4)
(exec -a nlx-rt/agent $A run --config $D/agent.json > $D/agent.log 2>&1) &
sleep 4

echo "== 1 MTR 手动检测"
R=$(post -d '{"host":"1.1.1.1","count":3}' $B/api/admin/v1/servers/$SA/mtr/diagnose); TID=$(echo "$R" | J1 "d['data']['taskId']")
check "发起检测" '[[ $R == *'"'"'"mode":"task"'"'"'* && -n $TID ]]' "$R"
for i in $(seq 1 40); do R=$(curl -s -b $J $B/api/admin/v1/servers/$SA/manual-diagnosis/tasks/$TID); echo "$R" | grep -qE '"status":"(done|failed|expired)"' && break; sleep 2; done
check "探针返回路由结果" '[[ $R == *'"'"'"status":"done"'"'"'* && $R == *hops* ]]' "$(echo $R | head -c 300)"
N=$(echo "$R" | J1 "len(d['data']['result']['hops'])"); RE=$(echo "$R" | J1 "d['data']['result']['reached']")
check "到达 1.1.1.1（跳数 $N）" '[[ $RE == True && $N -ge 1 ]]' "reached=$RE hops=$N"
check "跳点有归属信息（ASN）" '[[ $R == *'"'"'"asn":"AS'"'"'* ]]' "$(echo $R | head -c 400)"
R=$(curl -s -b $J "$B/api/admin/v1/servers/$SA/mtr/snapshots/board?triggerType=manual"); check "手动快照出现在看板" '[[ $R == *1.1.1.1* && $R == *destinationReached* ]]' "$(echo $R | head -c 300)"
R=$(post -d '{"host":"bad host;rm","count":3}' $B/api/admin/v1/servers/$SA/mtr/diagnose); check "非法目标被拒" '[[ $R == *INVALID_TARGET* ]]' "$R"
R=$(post -d '{"host":"1.1.1.1"}' $B/api/admin/v1/servers/nosuch/mtr/diagnose); check "不存在的节点" '[[ $R == *NOT_FOUND* ]]' "$R"

echo "== 2 MTR 定时计划"
R=$(post -d '{"targetHost":"8.8.8.8","addressFamily":"auto","intervalType":"daily","mtrCount":3,"enabled":true}' $B/api/admin/v1/servers/$SA/mtr/schedules)
SID2=$(echo "$R" | J1 "d['data']['id']"); check "创建计划（立即测一次）" '[[ -n $SID2 ]]' "$R"
R=$(post -d '{"targetHost":"8.8.8.8","addressFamily":"auto","intervalType":"daily","mtrCount":3}' $B/api/admin/v1/servers/$SA/mtr/schedules); check "重复目标被拒" '[[ $R == *DUPLICATE_TARGET* ]]' "$R"
R=$(post -d '{"targetHost":"9.9.9.9","intervalType":"yearly","mtrCount":3}' $B/api/admin/v1/servers/$SA/mtr/schedules); check "周期校验" '[[ $R == *INVALID_SCHEDULE* ]]' "$R"
for i in $(seq 1 40); do R=$(curl -s -b $J "$B/api/admin/v1/servers/$SA/mtr/snapshots/board"); echo "$R" | grep -q '"targetHost":"8.8.8.8"' && echo "$R" | grep -q snapshotId && break; sleep 2; done
check "定时计划结果进看板" '[[ $R == *snapshotId* && $R == *8.8.8.8* ]]' "$(echo $R | head -c 300)"
R=$(curl -s "$B/api/servers/$SA/mtr/snapshots/board"); check "路由监控默认只给管理员看" '[[ $R == *NAV_ADMIN_ONLY* ]]' "$(echo $R | head -c 300)"
curl -s -o /dev/null -b $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" -d '{"personalization":{"navigation":{"node":{"items":{"mtr-monitor":"all"}}}}}' $B/api/admin/personalization
R=$(curl -s "$B/api/servers/$SA/mtr/snapshots/board"); check "公开看板：跳点 IP 打码" '[[ $R == *8.8.*.** && $R != *'"'"'"hopIp":"8.8.8.8"'"'"'* ]]' "$(echo $R | head -c 300)"
R=$(curl -s -b $J $B/api/admin/v1/servers/$SA/mtr/schedules); check "计划列表含上次结果" '[[ $R == *lastResultAt* && $R == *complete* ]]' "$(echo $R | head -c 300)"
R=$(post -X PUT -d '{"targetHost":"8.8.8.8"}' $B/api/admin/v1/servers/$SA/mtr/default-target); R=$(curl -s -b $J $B/api/admin/v1/servers/$SA/mtr/default-target); check "设为默认展示" '[[ $R == *'"'"'"targetHost":"8.8.8.8"'"'"'* ]]' "$R"
R=$(curl -s -b $J $B/api/admin/v1/mtr/nodes); check "节点列表显示已配置" '[[ $R == *'"'"'"scheduleCount":1'"'"'* ]]' "$(echo $R | head -c 300)"
R=$(post -d '{"name":"谷歌","host":"8.8.8.8","port":443,"test_type":"tcping","address_family":"ipv4","mode":"all"}' $B/api/admin/monitor/targets); MT=$(echo "$R" | J1 "d['data']['id']")
R=$(curl -s -b $J "$B/api/admin/v1/servers/$SA/mtr/nearest?at=$(date +%s)&targetId=$MT"); check "延迟图查同期路由：找到同一地址的快照" '[[ $(echo $R | J1 "(lambda x: x[\"targetHost\"]+str(x[\"matched\"])+str(bool(x[\"before\"])))(d[\"data\"][\"items\"][0])") == 8.8.8.8TrueTrue ]]' "$(echo $R | head -c 300)"
N=$B/api/admin/v1/notification/alert-rules
R=$(post -d "{\"name\":\"谷歌线路变更\",\"type\":\"mtr-route-change\",\"scope\":{\"mode\":\"specific\",\"sids\":[\"$SA\"]},\"signal\":{\"scheduleId\":\"$SID2\",\"targetHost\":\"8.8.8.8\"},\"condition\":{},\"suppression\":{},\"actions\":{}}" $N); check "给这个计划建专属告警" '[[ $R == *谷歌线路变更* ]]' "$R"
R=$(post -X PUT -d '{"targetHost":"1.1.1.1","addressFamily":"ipv4","intervalType":"daily","mtrCount":3}' $B/api/admin/v1/servers/$SA/mtr/schedules/$SID2); check "改检测目标会停用专属告警：先问一声" '[[ $R == *MTR_LINKED_RULES_CONFIRM_REQUIRED* && $R == *谷歌线路变更* ]]' "$R"
FP=$(echo "$R" | J1 "__import__('json').dumps(d['data']['linkedRules'])")
R=$(post -X PUT -d "{\"targetHost\":\"1.1.1.1\",\"addressFamily\":\"ipv4\",\"intervalType\":\"daily\",\"mtrCount\":3,\"confirmDisableLinkedRules\":$FP}" $B/api/admin/v1/servers/$SA/mtr/schedules/$SID2); NID=$(echo "$R" | J1 "d['data']['id']")
check "确认后改好，历史分开记" '[[ $R == *1.1.1.1* && -n $NID && $NID != $SID2 ]]' "$R"; SID2=$NID
R=$(curl -s -b $J "$N?limit=200&offset=0" | J1 "[r['enabled'] for r in d['data'] if r['name']=='谷歌线路变更']"); check "专属告警已停用" '[[ $R == "[False]" ]]' "$R"
R=$(post -X PUT -d '{"enabled":false}' $B/api/admin/v1/servers/$SA/mtr/schedules/$SID2); check "暂停计划" '[[ $R == *'"'"'"enabled":false'"'"'* ]]' "$R"
R=$(post -X DELETE "$B/api/admin/v1/servers/$SA/mtr/schedules/$SID2?retainHistory=true"); check "删除计划" '[[ $R == *已删除* ]]' "$R"

echo "== 3 流媒体检测"
R=$(curl -s -b $J $B/api/admin/streaming-unlock/nodes); check "节点支持检测" '[[ $R == *'"'"'"supported":true'"'"'* ]]' "$(echo $R | head -c 300)"
R=$(post -d "{\"ids\":[\"$SA\"],\"plan\":{\"groups\":[\"globe\",\"ai\"],\"enabled\":true,\"cronExpr\":\"0 */6 * * *\"}}" $B/api/admin/streaming-unlock/plans); check "保存检测配置" '[[ $R == *'"'"'"success":true'"'"'* ]]' "$R"
R=$(post -d "{\"ids\":[\"$SA\"],\"plan\":{\"groups\":[\"evil\"],\"enabled\":true,\"cronExpr\":\"0 */6 * * *\"}}" $B/api/admin/streaming-unlock/plans); check "未知分组被拒" '[[ $R == *INVALID_GROUPS* ]]' "$R"
R=$(curl -s -b $J "$B/api/admin/streaming-unlock/schedule-preview?cronExpr=0%20*/6%20*%20*%20*"); check "下次执行预览" '[[ $R == *nextRunAt* ]]' "$R"
R=$(post -X POST $B/api/admin/streaming-unlock/nodes/$SA/run); check "手动检测" '[[ $R == *已提交* ]]' "$R"
R=$(post -X POST $B/api/admin/streaming-unlock/nodes/$SA/run); check "检测进行中不能重复提交" '[[ $R == *已有检测在进行* ]]' "$R"
for i in $(seq 1 60); do R=$(curl -s $B/api/servers/$SA/streaming-unlock); echo "$R" | grep -q '"checkedAt"' && break; sleep 2; done
check "公开页拿到检测报告" '[[ $R == *Netflix* && $R == *ChatGPT* && $R == *checkedAt* ]]' "$(echo $R | head -c 300)"
echo "    结果：$(echo "$R" | J1 "' '.join(x['name']+'='+x['status']+('('+x['region']+')' if x.get('region') else '') for x in d['data']['report']['services'])")"
R=$(curl -s -b $J $B/api/admin/streaming-unlock/nodes); check "后台显示已完成与可用数" '[[ $R == *serviceCount* && $R == *'"'"'"status":"done"'"'"'* ]]' "$(echo $R | head -c 400)"
SB=$(post -d '{"name":"二号","status":1}' $B/admin/servers/add | grep -oE '"sid":"[a-z0-9]+"' | cut -d'"' -f4)
post -d "{\"ids\":[\"$SB\"],\"remove\":[\"$SA\"],\"plan\":{\"groups\":[\"globe\"],\"enabled\":true,\"cronExpr\":\"0 */6 * * *\"}}" $B/api/admin/streaming-unlock/plans >/dev/null; R=$(curl -s -b $J $B/api/admin/streaming-unlock/nodes)
check "编辑方案时取消勾选的节点不再定时检测" '[[ $(echo "$R" | python3 -c "import json,sys; d=json.load(sys.stdin)[\"data\"]; d=d if isinstance(d,list) else d.get(\"nodes\") or d.get(\"items\"); print([bool(x[\"plan\"]) for x in sorted(d,key=lambda x:x[\"id\"]!=\"$SA\")])") == "[False, True]" ]]' "$(echo $R | head -c 400)"
R=$(post -X PATCH -d "{\"changes\":[{\"sid\":\"$SA\",\"excluded\":true}]}" $B/api/admin/streaming-unlock/blacklist); R=$(post -X POST $B/api/admin/streaming-unlock/nodes/$SA/run); check "黑名单节点不能检测" '[[ $R == *黑名单* ]]' "$R"
post -X PATCH -d "{\"changes\":[{\"sid\":\"$SA\",\"excluded\":false}]}" $B/api/admin/streaming-unlock/blacklist >/dev/null
R=$(post -X PATCH -d "{\"ids\":[\"$SB\"],\"enabled\":false}" $B/api/admin/streaming-unlock/enabled); check "关闭自动检测" '[[ $R == *'"'"'"success":true'"'"'* ]]' "$R"
C=$(curl -s -o /dev/null -w %{http_code} $B/api/admin/streaming-unlock/nodes); check "未登录不能看后台" '[[ $C == 401 ]]' "$C"
R=$(curl -s $B/api/admin/v1/servers/$SA/manual-diagnosis/tasks/$TID -o /dev/null -w %{http_code}); check "未登录不能看任务" '[[ $R == 401 ]]' "$R"

check "面板没有报错" '! grep -qE "level=ERROR|panic" $D/panel.log' "$(grep -E "level=ERROR|panic" $D/panel.log | head -3)"
pkill -f "nlx-rt/agent"; pkill -f "listen :18086"
echo "结果：通过 $PASS，失败 $FAILN"
rm -rf $D
