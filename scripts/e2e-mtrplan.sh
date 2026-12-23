#!/usr/bin/env bash
# Nodelux 路由监控方案端到端测试：独立实例（端口 18093）。
set -u
B=http://127.0.0.1:18093
D=/tmp/nlx-plan
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
nsch() { curl -s -b $J $B/api/admin/v1/servers/$1/mtr/schedules | J1 "len([x for x in (d['data'] if isinstance(d['data'],list) else d['data'].get('items',d['data'].get('schedules',[]))) if x.get('policyId')=='$2'])"; }

pkill -f "listen :18093" 2>/dev/null; sleep 1
rm -rf $D; mkdir -p $D/data
/opt/nodelux/nodelux-panel serve --listen :18093 --data $D/data > $D/panel.log 2>&1 &
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
G1=$(post -d '{"name":"亚太"}' $B/admin/groups/add | grep -oE '"id":"g-[0-9a-f]+"' | head -1 | cut -d'"' -f4)
SA=$(post -d '{"name":"a"}' $B/admin/servers/add | grep -oE '"sid":"[a-z0-9]+"' | cut -d'"' -f4)
SB=$(post -d '{"name":"b"}' $B/admin/servers/add | grep -oE '"sid":"[a-z0-9]+"' | cut -d'"' -f4)
SC=$(post -d '{"name":"c"}' $B/admin/servers/add | grep -oE '"sid":"[a-z0-9]+"' | cut -d'"' -f4)
post -d "{\"group_ids\":[\"$G1\"]}" $B/admin/servers/$SA/update-group >/dev/null
post -d "{\"group_ids\":[\"$G1\"]}" $B/admin/servers/$SB/update-group >/dev/null
check "准备：1 个分组、3 台节点" '[[ -n $G1 && -n $SA && -n $SB && -n $SC ]]' ""
T2='[{"host":"bj-ct-v4.ip.zstaticcdn.com","label":"北京电信","addressFamily":"auto"},{"host":"sh-cu-v4.ip.zstaticcdn.com","label":"上海联通","addressFamily":"auto"}]'

echo "== 1 校验"
R=$(curl -s -b $J $B/api/admin/v1/mtr/policies); check "默认列表为空且有预设" '[[ $R == *'"'"'"items":[]'"'"'* && $R == *tri-isp-core* ]]' "$(echo $R | head -c 200)"
R=$(post -d '{"targets":[],"scope":{"mode":"all"}}' $B/api/admin/v1/mtr/policies); check "没有目标被拒" '[[ $R == *1–20* ]]' "$R"
R=$(post -d '{"targets":[{"host":"bad host!"}],"scope":{"mode":"all"}}' $B/api/admin/v1/mtr/policies); check "目标地址校验" '[[ $R == *目标地址无效* ]]' "$R"
R=$(post -d "{\"targets\":$T2,\"mtrCount\":30,\"scope\":{\"mode\":\"all\"}}" $B/api/admin/v1/mtr/policies); check "次数范围校验" '[[ $R == *1\ 到\ 20* ]]' "$R"
R=$(post -d "{\"targets\":$T2,\"scope\":{\"mode\":\"dynamic\"}}" $B/api/admin/v1/mtr/policies); check "动态范围必须选条件" '[[ $R == *至少选择* ]]' "$R"
R=$(post -d "{\"name\":\"<x>\",\"targets\":$T2,\"scope\":{\"mode\":\"all\"}}" $B/api/admin/v1/mtr/policies); check "名称防注入" '[[ $R == *INVALID_POLICY* ]]' "$R"

echo "== 2 动态范围（按分组）"
R=$(post -d "{\"name\":\"亚太三网\",\"targets\":$T2,\"intervalType\":\"daily\",\"mtrCount\":5,\"enabled\":true,\"scope\":{\"mode\":\"dynamic\",\"groupIds\":[\"$G1\"],\"tags\":[],\"tagMatch\":\"any\",\"countries\":[],\"sids\":[],\"excludeSids\":[]},\"dryRun\":true}" $B/api/admin/v1/mtr/policies)
check "预览：覆盖 2 台、新增 4 条、不落库" '[[ $R == *'"'"'"matchedNodeCount":2'"'"'* && $R == *'"'"'"willCreate":4'"'"'* && $(curl -s -b $J $B/api/admin/v1/mtr/policies) == *'"'"'"items":[]'"'"'* ]]' "$R"
R=$(post -d "{\"name\":\"亚太三网\",\"targets\":$T2,\"intervalType\":\"daily\",\"mtrCount\":5,\"enabled\":true,\"scope\":{\"mode\":\"dynamic\",\"groupIds\":[\"$G1\"]}}" $B/api/admin/v1/mtr/policies)
PID=$(echo "$R" | J1 "d['data']['id']"); check "创建方案" '[[ -n $PID && $R == *'"'"'"created":4'"'"'* ]]' "$R"
check "分组内节点生成受管计划" '[[ $(nsch $SA $PID) == 2 && $(nsch $SB $PID) == 2 && $(nsch $SC $PID) == 0 ]]' "$(nsch $SA $PID)/$(nsch $SB $PID)/$(nsch $SC $PID)"
R=$(curl -s -b $J $B/api/admin/v1/servers/$SA/mtr/schedules); check "计划显示所属方案" '[[ $R == *亚太三网* ]]' "$(echo $R | head -c 300)"
R=$(curl -s -b $J $B/api/admin/v1/mtr/policies); check "列表显示覆盖数和待测" '[[ $R == *'"'"'"matchedNodeCount":2'"'"'* && $R == *'"'"'"noResult":4'"'"'* ]]' "$(echo $R | head -c 300)"
R=$(curl -s -b $J "$B/api/admin/v1/mtr/nodes?policyId=$PID"); check "节点列表按方案筛选" '[[ $(echo $R | J1 "len(d[\"data\"][\"items\"])") == 2 && $R == *亚太三网* ]]' "$(echo $R | head -c 200)"

echo "== 3 修改与停用"
R=$(post -X PUT -d '{"mtrCount":8,"intervalType":"hourly"}' $B/api/admin/v1/mtr/policies/$PID); check "修改频率和次数" '[[ $R == *'"'"'"updated":4'"'"'* ]]' "$R"
R=$(curl -s -b $J $B/api/admin/v1/servers/$SA/mtr/schedules); check "计划跟着更新" '[[ $R == *'"'"'"mtrCount":8'"'"'* && $R == *hourly* ]]' ""
R=$(post -X PUT -d '{"enabled":false}' $B/api/admin/v1/mtr/policies/$PID); R=$(curl -s -b $J $B/api/admin/v1/servers/$SA/mtr/schedules)
check "停用方案后计划停用" '[[ $R != *'"'"'"enabled":true'"'"'* ]]' ""
post -X PUT -d '{"enabled":true}' $B/api/admin/v1/mtr/policies/$PID >/dev/null
R=$(post -X PUT -d '{"targets":[{"host":"bj-ct-v4.ip.zstaticcdn.com","label":"北京电信"}]}' $B/api/admin/v1/mtr/policies/$PID); check "减少目标会移除多余计划" '[[ $R == *'"'"'"removed":2'"'"'* && $(nsch $SA $PID) == 1 ]]' "$R"

echo "== 4 绑定节点 / 排除"
R=$(post -d "{\"policyIds\":[\"$PID\"],\"sids\":[\"$SC\"],\"mode\":\"add\",\"dryRun\":true}" $B/api/admin/v1/mtr/policies/actions/bind-nodes); check "加入分组外节点前先说会变成固定名单，不落库" '[[ $R == *'"'"'"becomesFixed":true'"'"'* && $(nsch $SC $PID) == 0 ]]' "$R"
R=$(post -d "{\"policyIds\":[\"$PID\"],\"sids\":[\"$SC\"],\"mode\":\"add\"}" $B/api/admin/v1/mtr/policies/actions/bind-nodes); check "把分组外节点加入方案" '[[ $R == *'"'"'"updatedPolicies":1'"'"'* && $(nsch $SC $PID) == 1 ]]' "$R"
R=$(post -d "{\"policyIds\":[\"$PID\"],\"sids\":[\"$SA\"],\"mode\":\"remove\"}" $B/api/admin/v1/mtr/policies/actions/bind-nodes); check "从方案移出节点" '[[ $(nsch $SA $PID) == 0 && $(nsch $SB $PID) == 1 ]]' "$R"
R=$(post -d "{\"policyIds\":[\"nope\"],\"sids\":[\"$SA\"],\"mode\":\"add\"}" $B/api/admin/v1/mtr/policies/actions/bind-nodes); check "不存在的方案" '[[ $R == *POLICY_NOT_FOUND* ]]' "$R"

echo "== 5 全部节点 + 动态同步 + 批量"
R=$(post -d "{\"name\":\"全网\",\"targets\":[{\"host\":\"gd-cm-v4.ip.zstaticcdn.com\",\"label\":\"广东移动\"}],\"scope\":{\"mode\":\"all\"}}" $B/api/admin/v1/mtr/policies)
P2=$(echo "$R" | J1 "d['data']['id']"); check "全部节点方案" '[[ $R == *'"'"'"matchedNodeCount":3'"'"'* ]]' "$R"
R=$(post -d '{"targets":[{"host":"gd-cm-v4.ip.zstaticcdn.com"}],"scope":{"mode":"all"},"dryRun":true}' $B/api/admin/v1/mtr/policies); check "已有相同目标：预览写明几个被跳过" '[[ $R == *'"'"'"willSkip":3'"'"'* && $R == *3\ 个被跳过* ]]' "$R"
SD=$(post -d '{"name":"d"}' $B/admin/servers/add | grep -oE '"sid":"[a-z0-9]+"' | cut -d'"' -f4)
check "新节点暂未覆盖（等定期同步）" '[[ $(nsch $SD $P2) == 0 ]]' ""
post -X PUT -d '{}' $B/api/admin/v1/mtr/policies/$P2 >/dev/null
check "再次保存方案后新节点被覆盖" '[[ $(nsch $SD $P2) == 1 ]]' ""
R=$(post -d "{\"action\":\"disable\",\"sids\":[\"$SB\",\"$SC\"]}" $B/api/admin/v1/mtr/schedules/batch); check "批量停用" '[[ $R == *'"'"'"updatedCount":4'"'"'* ]]' "$R"
post -X PUT -d '{"mtrCount":6}' $B/api/admin/v1/mtr/policies/$P2 >/dev/null
R=$(curl -s -b $J $B/api/admin/v1/servers/$SB/mtr/schedules); check "方案再保存不会把单独停用的计划打开" '[[ $R != *'"'"'"enabled":true'"'"'* ]]' ""
R=$(post -d "{\"action\":\"delete\",\"sids\":[\"$SD\"],\"retainHistory\":true}" $B/api/admin/v1/mtr/schedules/batch); check "批量清理" '[[ $R == *'"'"'"deletedCount":1'"'"'* ]]' "$R"

echo "== 6 删除"
R=$(curl -s -b $J -c $J -H "X-CSRF-Token: $CSRF" -X DELETE "$B/api/admin/v1/mtr/policies/$PID?retainHistory=true&dryRun=true"); check "删除预览" '[[ $R == *'"'"'"willRemove":2'"'"'* && $(nsch $SB $PID) == 1 ]]' "$R"
R=$(curl -s -b $J -c $J -H "X-CSRF-Token: $CSRF" -X DELETE "$B/api/admin/v1/mtr/policies/$PID?retainHistory=true"); check "删除方案并移除受管计划" '[[ $R == *已删除* && $(nsch $SB $PID) == 0 && $(nsch $SC $PID) == 0 ]]' "$R"
check "其他方案不受影响" '[[ $(nsch $SA $P2) == 1 ]]' ""
post -d '{}' $B/admin/servers/$SA/del >/dev/null
check "删除节点会一并删掉它的路由计划" '[[ $(nsch $SA $P2) == 0 ]]' "$(nsch $SA $P2)"
R=$(curl -s "$B/api/admin/audit/logs?pageSize=100" -b $J); check "写入审计" '[[ $R == *mtr_policy_created* && $R == *mtr_policy_deleted* ]]' ""
C=$(curl -s -o /dev/null -w %{http_code} $B/api/admin/v1/mtr/policies); check "未登录不能看" '[[ $C == 401 ]]' "$C"

pkill -f "listen :18093"
kill $(pgrep -f "listen 127.0.0.1:18193") 2>/dev/null
echo "结果：通过 $PASS，失败 $FAILN"
rm -rf $D
