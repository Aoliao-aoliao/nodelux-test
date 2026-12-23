#!/usr/bin/env bash
# 远程 MCP 端到端测试：独立实例（端口 18117）+ 一个真探针，模拟 AI 客户端走 JSON-RPC。
set -u
B=http://127.0.0.1:18117
D=/tmp/nlx-mcp
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
csrf() { CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4); }
# rpc TOKEN '{"method":...}'：发一条 JSON-RPC
rpc()  { curl -s -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" -H "Authorization: Bearer $1" -d "$2" $B/mcp; }
code() { curl -s -o /dev/null -w "%{http_code}" -H "Content-Type: application/json" "$@"; }
call() { rpc "$TK" "{\"jsonrpc\":\"2.0\",\"id\":9,\"method\":\"tools/call\",\"params\":{\"name\":\"$1\",\"arguments\":${2:-{\}}}}"; }

pkill -f "listen :18117" 2>/dev/null; pkill -f "nlx-mcp/agent" 2>/dev/null; sleep 0.5
rm -rf $D; mkdir -p $D/data/agents; cp /opt/nodelux/data/agents/* $D/data/agents/
( /opt/nodelux/nodelux-panel serve --listen :18117 --data $D/data > $D/panel.log 2>&1 & )
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
csrf
CS=$(post -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password | grep -oE "[0-9a-f]{64}")
post -H "X-CSRF-Token: $CS" -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password >/dev/null
curl -s -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login >/dev/null; csrf
# 一台在线节点（真探针）+ 一台离线节点
E=$(post -d '{"validityMinutes":30}' $B/api/admin/v1/node-enrollments); ET=$(echo "$E" | grep -oE '"token":"[^"]+"' | cut -d'"' -f4)
A=$D/data/agents/nodelux-agent-linux-amd64
$A register --panel $B --key "$ET" --config $D/agent.json >/dev/null 2>&1; SA=$(grep -oE '"sid": "[a-z0-9]+"' $D/agent.json | cut -d'"' -f4)
(exec -a nlx-mcp/agent $A run --config $D/agent.json > $D/agent.log 2>&1) &
SB=$(post -d '{"name":"离线机-东京","status":1}' $B/admin/servers/add | grep -oE '"sid":"[a-z0-9]+"' | cut -d'"' -f4)
sleep 6
check "准备：管理员登录、一台在线一台离线" '[[ -n $CSRF && -n $SA && -n $SB ]]' ""

echo "== 1 后台设置"
R=$(curl -s -b $J $B/api/admin/v1/mcp)
check "默认关闭，接入端点是 /mcp，8 类工具权限（删除节点默认关）" '[[ $R == *"\"enabled\":false"* && $R == *"\"endpoint\":\"http://127.0.0.1:18117/mcp\""* && $(echo "$R" | J1 "len(d[\"data\"][\"toolGroups\"]), d[\"data\"][\"settings\"][\"toolGroups\"][\"node_delete\"]") == "8 False" ]]' "${R:0:300}"
R=$(post -d '{"name":"Claude"}' $B/api/admin/v1/mcp/tokens)
check "生成 Token 前要再验证身份" '[[ $R == *REAUTH_REQUIRED* ]]' "$R"
R=$(curl -s -b $J -X PUT -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" -d '{"enabled":true}' $B/api/admin/v1/mcp/settings)
check "启用前要再验证身份" '[[ $R == *REAUTH_REQUIRED* ]]' "$R"
post -d '{"secret":"Test-Pass-123"}' $B/api/admin/v1/auth/reauth >/dev/null
R=$(post -d '{"name":""}' $B/api/admin/v1/mcp/tokens); check "名称不能为空" '[[ $R == *INVALID_NAME* ]]' "$R"
R=$(post -d '{"name":"Claude"}' $B/api/admin/v1/mcp/tokens); TK=$(echo "$R" | J1 'd["data"]["token"]'); TID=$(echo "$R" | J1 'd["data"]["id"]')
check "生成 Token（nlx_mcp_ 开头）" '[[ $TK == nlx_mcp_* ]]' "$R"
R=$(curl -s -b $J $B/api/admin/v1/mcp)
check "列表只显示后 4 位，不回传明文" '[[ $R == *"\"tokenLast4\":\"${TK: -4}\""* && $R != *$TK* && $R == *idleExpiresAt* ]]' "${R:0:300}"
check "库里不存明文" '! grep -rqa "$TK" $D/data' ""
INIT='{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}'
R=$(rpc $TK "$INIT"); check "没启用时 AI 连不上" '[[ $R == *未启用* ]]' "$R"
R=$(curl -s -b $J -X PUT -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" -d '{"enabled":true,"readRatePerMinute":30}' $B/api/admin/v1/mcp/settings)
check "启用，设每分钟 30 次" '[[ $R == *"\"enabled\":true"* && $R == *"\"readRatePerMinute\":30"* ]]' "$R"

echo "== 2 鉴权"
check "不带 Token → 401" '[[ $(code -d "$INIT" $B/mcp) == 401 ]]' ""
check "错误 Token → 401" '[[ $(code -H "Authorization: Bearer nlx_mcp_0000" -d "$INIT" $B/mcp) == 401 ]]' ""
check "浏览器跨站调用（Origin 不同）→ 403" '[[ $(code -H "Authorization: Bearer $TK" -H "Origin: https://evil.example" -d "$INIT" $B/mcp) == 403 ]]' ""
check "后台登录 Cookie 不能代替 Token" '[[ $(code -b $J -d "$INIT" $B/mcp) == 401 ]]' ""
check "GET 不支持（405）" '[[ $(curl -s -o /dev/null -w "%{http_code}" -H "Authorization: Bearer $TK" $B/mcp) == 405 ]]' ""

echo "== 3 MCP 协议"
R=$(rpc $TK "$INIT")
check "initialize：协议版本、服务名、工具能力" '[[ $R == *"\"protocolVersion\":\"2025-06-18\""* && $R == *"\"name\":\"nodelux\""* && $R == *"\"tools\""* ]]' "$R"
check "旧版协议也能协商" '[[ $(rpc $TK "${INIT/2025-06-18/2024-11-05}") == *"\"protocolVersion\":\"2024-11-05\""* ]]' ""
check "通知不回复（202）" '[[ $(code -H "Authorization: Bearer $TK" -d "{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}" $B/mcp) == 202 ]]' ""
R=$(rpc $TK '{"jsonrpc":"2.0","id":2,"method":"tools/list"}')
check "工具列表：默认 35 个（删除节点默认关闭，不列出）" '[[ $(echo "$R" | J1 "len(d[\"result\"][\"tools\"]), \"delete_server\" in [t[\"name\"] for t in d[\"result\"][\"tools\"]]") == "35 False" ]]' "${R:0:300}"
check "ping" '[[ $(rpc $TK "{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"ping\"}") == *"\"result\":{}"* ]]' ""
check "不认识的方法 → -32601" '[[ $(rpc $TK "{\"jsonrpc\":\"2.0\",\"id\":4,\"method\":\"nope\"}") == *-32601* ]]' ""
check "坏 JSON → -32700" '[[ $(rpc $TK "not json") == *-32700* ]]' ""
R=$(rpc $TK '[{"jsonrpc":"2.0","id":5,"method":"ping"},{"jsonrpc":"2.0","method":"notifications/initialized"},{"jsonrpc":"2.0","id":6,"method":"ping"}]')
check "批量请求：只回有 id 的两条" '[[ $(echo "$R" | J1 "len(d)") == 2 ]]' "$R"

echo "== 4 工具"
R=$(call status)
check "status：2 台节点，1 在线 1 离线" '[[ $(echo "$R" | J1 "(lambda s:(s[\"nodes\"],s[\"online\"],s[\"offline\"]))(d[\"result\"][\"structuredContent\"])") == "(2, 1, 1)" ]]' "$R"
check "结果同时有文字版（给不认结构化结果的客户端）" '[[ $(echo "$R" | J1 "d[\"result\"][\"content\"][0][\"type\"]") == text ]]' ""
R=$(call servers)
check "servers：在线节点有 CPU / 内存 / 网速" '[[ $(echo "$R" | J1 "[s for s in d[\"result\"][\"structuredContent\"][\"servers\"] if s[\"online\"]][0].get(\"memPct\") is not None") == True ]]' "${R:0:400}"
check "servers 按在线状态筛选" '[[ $(call servers "{\"status\":\"offline\"}" | J1 "[s[\"name\"] for s in d[\"result\"][\"structuredContent\"][\"servers\"]]") == "['"'"'离线机-东京'"'"']" ]]' ""
check "servers 按关键字筛选" '[[ $(call servers "{\"keyword\":\"东京\"}" | J1 "d[\"result\"][\"structuredContent\"][\"count\"]") == 1 ]]' ""
R=$(call server "{\"sid\":\"$SA\"}")
check "server：详情有 CPU 型号、硬盘、系统信息" '[[ $(echo "$R" | J1 "sorted(k for k in (\"cpu\",\"memory\",\"host\",\"network\") if k in d[\"result\"][\"structuredContent\"])") == "['"'"'cpu'"'"', '"'"'host'"'"', '"'"'memory'"'"', '"'"'network'"'"']" ]]' "${R:0:400}"
check "server：不暴露节点密钥" '[[ $R != *apiKey* && $R != *$(grep -oE "\"apiKey\": \"[0-9a-f]+\"" $D/agent.json | cut -d"\"" -f4)* ]]' ""
R=$(call server '{"sid":"nope"}')
check "节点不存在 → 工具报错（isError）" '[[ $R == *"\"isError\":true"* && $R == *找不到节点* ]]' "$R"
check "alerts、groups 能用" '[[ $(call alerts "{\"hours\":48}") == *"\"hours\":48"* && $(call groups) == *"\"groups\""* ]]' ""
check "不认识的工具 → -32602" '[[ $(call rm_rf) == *-32602* ]]' ""

echo "== 5 限速、撤销"
for i in $(seq 1 40); do rpc $TK '{"jsonrpc":"2.0","id":1,"method":"ping"}' >/dev/null; done
R=$(rpc $TK '{"jsonrpc":"2.0","id":9,"method":"ping"}'); check "超过每分钟次数：报错带上请求编号和原因" '[[ $R == *"\"id\":9"* && $R == *频繁* && $R != *"\"result\""* ]]' "$R"
R=$(curl -s -b $J $B/api/admin/v1/mcp)
check "记录了最近使用时间和来源 IP" '[[ $(echo "$R" | J1 "d[\"data\"][\"tokens\"][0][\"lastIp\"]") == 127.0.0.1 ]]' "${R:0:300}"
R=$(curl -s -b $J -X DELETE -H "X-CSRF-Token: $CSRF" $B/api/admin/v1/mcp/tokens/$TID)
check "撤销 Token 后立即失效" '[[ $R == *success* && $(code -H "Authorization: Bearer $TK" -d "$INIT" $B/mcp) == 401 ]]' "$R"
check "没登录不能看 MCP 设置" '[[ $(curl -s -o /dev/null -w "%{http_code}" $B/api/admin/v1/mcp) == 401 ]]' ""

pkill -f "nlx-mcp/agent" 2>/dev/null; pkill -f "listen :18117" 2>/dev/null
rm -rf $D
echo "结果：通过 $PASS，失败 $FAILN"
