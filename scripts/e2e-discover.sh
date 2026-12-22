#!/usr/bin/env bash
# Nodelux 自动发现 / 全局策略 / SSH 安装与定时脚本（无认证路径）端到端测试：独立实例（端口 18088）+ 真实探针。
set -u
B=http://127.0.0.1:18088
D=/tmp/nlx-dc
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }

pkill -f "listen :18088" 2>/dev/null; pkill -f "nlx-dc/agent" 2>/dev/null; sleep 1
rm -rf $D; mkdir -p $D/data/agents
cp /opt/nodelux/data/agents/* $D/data/agents/
/opt/nodelux/nodelux-panel serve --listen :18088 --data $D/data > $D/panel.log 2>&1 &
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
A=$D/data/agents/nodelux-agent-linux-amd64
enroll(){ post -d '{"validityMinutes":30}' $B/api/admin/v1/node-enrollments | grep -oE '"token":"[^"]+"' | cut -d'"' -f4; }
startagent(){ (exec -a nlx-dc/agent $A run --config $D/agent.json > $D/agent.log 2>&1) & }
waitonline(){ for i in $(seq 1 45); do R=$(curl -s -b $J $B/admin/autodiscovery/discovered); echo "$R" | grep -q '"offline":false' && return 0; sleep 2; done; return 1; }

echo "== 1 接入设置"
R=$(curl -s -b $J $B/api/admin/autodiscovery/config); check "默认不需要审批" '[[ $R == *'"'"'"requireApproval":false'"'"'* && $R == *install-nodelux-agent.sh* ]]' "$R"
R=$(post -d '{"defaultAgentPort":70000}' $B/api/admin/autodiscovery/config); check "端口校验" '[[ $R == *INVALID_PORT* ]]' "$R"
R=$(post -d '{"defaultGroup":"nosuch"}' $B/api/admin/autodiscovery/config); check "分组校验" '[[ $R == *INVALID_GROUP* ]]' "$R"
R=$(post -d '{"reportServerUrl":"javascript:x"}' $B/api/admin/autodiscovery/config); check "上报地址校验" '[[ $R == *INVALID_URL* ]]' "$R"
R=$(post -d '{"requireApproval":true,"enrollmentValidityMinutes":null,"defaultCommunicationMode":"active","defaultAgentPort":9999,"defaultGroup":"default","reportServerUrl":""}' $B/api/admin/autodiscovery/config)
check "开启审批并保存" '[[ $R == *'"'"'"requireApproval":true'"'"'* && $R == *'"'"'"enrollmentValidityMinutes":null'"'"'* ]]' "$R"

echo "== 2 待审核"
$A register --panel $B --key "$(enroll)" --config $D/agent.json >/dev/null 2>&1; SA=$(grep -oE '"sid": "[a-z0-9]+"' $D/agent.json | cut -d'"' -f4)
check "探针注册成功" '[[ -n $SA ]]' "no sid"
R=$(curl -s -b $J $B/admin/autodiscovery/pending); check "出现在待审核列表" '[[ $R == *$SA* && $R == *discoveryTime* ]]' "$(echo $R | head -c 300)"
R=$(curl -s -b $J $B/admin/autodiscovery/pending/$SA); check "待审核详情" '[[ $R == *'"'"'"system"'"'"'* && $R == *$SA* ]]' "$(echo $R | head -c 200)"
startagent; sleep 5
R=$(curl -s -b $J $B/admin/autodiscovery/pending); check "审批前探针不能上报" '[[ $R == *'"'"'"offline":true'"'"'* ]]' "$(echo $R | head -c 300)"
R=$(post -d '{"approved":true,"name":"审批后的名字"}' $B/admin/autodiscovery/approve/$SA); check "批准" '[[ $R == *已批准* ]]' "$R"
R=$(post -d '{"approved":true}' $B/admin/autodiscovery/approve/$SA); check "不能重复批准" '[[ $R == *NOT_FOUND* ]]' "$R"
check "批准后自动上线（探针自动重连）" 'waitonline' "$(curl -s -b $J $B/admin/autodiscovery/discovered | head -c 300)"
R=$(curl -s -b $J $B/admin/autodiscovery/discovered); check "已发现列表显示新名字" '[[ $R == *审批后的名字* ]]' "$(echo $R | head -c 200)"
R=$(post -d '{"name":"<b>"}' $B/admin/autodiscovery/approve/$SA); check "名称校验（非待审核也拒绝）" '[[ $R == *NOT_FOUND* || $R == *INVALID_NAME* ]]' "$R"

echo "== 3 拒绝 / 清理"
pkill -f "nlx-dc/agent"; sleep 1
R=$(post -X POST $B/admin/autodiscovery/delete/$SA); check "删除已发现节点" '[[ $R == *已删除* ]]' "$R"
$A register --panel $B --key "$(enroll)" --config $D/agent.json >/dev/null 2>&1; SB=$(grep -oE '"sid": "[a-z0-9]+"' $D/agent.json | cut -d'"' -f4)
R=$(post -X POST $B/admin/autodiscovery/reject/$SB); check "拒绝待审核节点" '[[ $R == *已拒绝* ]]' "$R"
R=$(curl -s -b $J $B/admin/servers); check "拒绝后节点被移除" '[[ $R != *$SB* ]]' "still there"
$A register --panel $B --key "$(enroll)" --config $D/agent.json >/dev/null 2>&1
R=$(post -X POST $B/admin/autodiscovery/clear-all-pending); check "全部拒绝" '[[ $(echo $R | J1 "d[\"count\"]") == 1 ]]' "$R"
post -d '{"requireApproval":false}' $B/api/admin/autodiscovery/config >/dev/null
$A register --panel $B --key "$(enroll)" --config $D/agent.json >/dev/null 2>&1; SC=$(grep -oE '"sid": "[a-z0-9]+"' $D/agent.json | cut -d'"' -f4)
R=$(curl -s -b $J $B/admin/autodiscovery/discovered); check "关闭审批后直接成为节点" '[[ $R == *$SC* ]]' "$(echo $R | head -c 200)"
R=$(post -X POST $B/admin/autodiscovery/clear-offline-discovered); check "刚接入未上线的节点不会被清理" '[[ $R == *'"'"'"notDeletedCount":1'"'"'* ]]' "$R"
C=$(curl -s -o /dev/null -w %{http_code} $B/admin/autodiscovery/pending); check "未登录不能看" '[[ $C == 401 ]]' "$C"

echo "== 4 全局策略 / 模式"
R=$(curl -s -b $J $B/api/admin/servers/active-probes/strategy); check "读取全局策略" '[[ $R == *reportInterval* ]]' "$R"
R=$(post -d '{"reportServer":"https://panel.example.com","autoUpgradeEnabled":true,"reportInterval":3}' $B/api/admin/servers/active-probes/strategy)
check "保存全局策略" '[[ $R == *panel.example.com* && $R == *'"'"'"autoUpgradeEnabled":true'"'"'* ]]' "$R"
R=$(post -d '{"reportInterval":0}' $B/api/admin/servers/active-probes/strategy); check "数值校验" '[[ $R == *INVALID_VALUE* ]]' "$R"
R=$(post -d '{"desiredMode":"passive"}' $B/api/admin/servers/$SC/mode-switch/preflight); check "被动模式预检给出原因（节点没 IP 时说明要先填地址）" '[[ $R == *'"'"'"ok":false'"'"'* && $R == *节点没有\ IP\ 地址* ]]' "$R"
R=$(post -d '{"desiredMode":"active"}' $B/api/admin/servers/$SC/mode-switch/preflight); check "主动模式预检通过" '[[ $R == *预检通过* ]]' "$R"

echo "== 5 SSH 安装 / 定时脚本（没有认证时）"
R=$(post -d '{}' $B/admin/servers/$SC/probe-install-ssh); check "SSH 安装：没认证时提示" '[[ $R == *SSH_CONFIG_MISSING* ]]' "$R"
R=$(post -d '{}' $B/admin/servers/$SC/remove); check "SSH 卸载：没认证时给出手动命令" '[[ $R == *SSH_CONFIG_MISSING* && $R == *uninstall* ]]' "$R"
R=$(post -d '{"sshAuthOverride":{"password":"x"}}' $B/admin/servers/$SC/probe-install-ssh); check "一次性认证被使用（节点无 SSH 服务时报连接错误）" '[[ $R == *SSH_FAILED* ]]' "$R"
R=$(post -d '{"field":"password"}' $B/admin/servers/$SC/reveal-secret); check "查看已保存密码需重新验证" '[[ $R == *REAUTH_REQUIRED* ]]' "$R"
R=$(curl -s -b $J $B/api/admin/scheduled-tasks); check "定时任务可选节点（无认证的不可选）" '[[ $R == *'"'"'"available":true'"'"'* && $R == *'"'"'"execDisabled":true'"'"'* ]]' "$(echo $R | head -c 300)"
R=$(post -d "{\"type\":\"agent_script\",\"name\":\"脚本任务\",\"enabled\":false,\"cronExpr\":\"0 3 * * *\",\"params\":{\"sid\":\"$SC\",\"script\":\"echo hi\",\"timeoutSec\":700}}" $B/api/admin/scheduled-tasks)
check "脚本超时范围校验" '[[ $R == *1–600* ]]' "$R"
R=$(post -d "{\"type\":\"agent_script\",\"name\":\"脚本任务\",\"enabled\":false,\"cronExpr\":\"0 3 * * *\",\"params\":{\"sid\":\"$SC\",\"script\":\"echo hi\",\"timeoutSec\":30}}" $B/api/admin/scheduled-tasks)
TID=$(echo "$R" | J1 "(d.get('data') or {}).get('id') or (d.get('data') or {}).get('task',{}).get('id','')"); check "创建节点脚本任务" '[[ -n $TID ]]' "$R"
post -X POST $B/api/admin/scheduled-tasks/$TID/run-now >/dev/null; sleep 3
R=$(curl -s -b $J $B/api/admin/scheduled-tasks); check "节点没允许运行脚本时执行失败并说明原因" '[[ $R == *还没收到这台机器的上报* ]]' "$(echo $R | grep -o 'lastError[^,]*' | head -2)"

pkill -f "nlx-dc/agent"; pkill -f "listen :18088"
echo "结果：通过 $PASS，失败 $FAILN"
rm -rf $D
