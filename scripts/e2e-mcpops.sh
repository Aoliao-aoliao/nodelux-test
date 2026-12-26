#!/usr/bin/env bash
# 远程 MCP 操作能力端到端测试：工具权限、执行命令、读写文件、安全输入、修改类工具、调用记录、新网段。
#   独立面板（端口 18152）+ 真实探针（允许运行脚本，命令经探针执行，不需要 SSH）。
set -u
B=http://127.0.0.1:18152
D=/tmp/nlx-mcpops
J=$D/jar
F=/tmp/nlx-mcpops-files
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
put()  { curl -s -b $J -X PUT -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
JS()   { python3 -c "import json,sys; print(json.dumps(sys.stdin.read()))"; }
csrf() { CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4); }
rpc()  { curl -s -H "Content-Type: application/json" -H "Authorization: Bearer $TK" ${IPH:+-H "X-Real-IP: $IPH"} -d "$1" $B/mcp; }
call() { rpc "{\"jsonrpc\":\"2.0\",\"id\":9,\"method\":\"tools/call\",\"params\":{\"name\":\"$1\",\"arguments\":${2:-{\}}}}"; }
SC()   { J1 "d['result'].get('structuredContent') or d['result']['content'][0]['text']"; } # 工具结果
ERR()  { J1 "d['result']['isError']"; }
SQ()   { python3 -c "import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); print(c.execute(sys.argv[2]).fetchone()[0])" $D/data/nodelux.db "$1"; }
tools(){ rpc '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' | J1 "' '.join(t['name'] for t in d['result']['tools'])"; }

pkill -f "listen :18152" 2>/dev/null; pkill -f "$D/agent" 2>/dev/null; sleep 0.5
rm -rf $D $F; mkdir -p $D/data/agents $F; cp /opt/nodelux/data/agents/* $D/data/agents/
( /opt/nodelux/nodelux-panel serve --listen :18152 --data $D/data > $D/panel.log 2>&1 & )
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
csrf
CS=$(post -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password | grep -oE "[0-9a-f]{64}")
post -H "X-CSRF-Token: $CS" -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password >/dev/null
curl -s -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login >/dev/null; csrf
ET=$(post -d '{"validityMinutes":30}' $B/api/admin/v1/node-enrollments | grep -oE '"token":"[^"]+"' | cut -d'"' -f4)
cp $D/data/agents/nodelux-agent-linux-amd64 $D/agent
$D/agent register --panel $B --key "$ET" --config $D/agent.json --allow-exec >/dev/null 2>&1
SA=$(J1 'd["sid"]' < $D/agent.json)
( cd $D; nohup $D/agent run --config $D/agent.json > $D/agent.log 2>&1 < /dev/null & )
SB=$(post -d "{\"name\":\"没有执行通道\",\"status\":1,\"expire_time\":$(( $(date +%s) + 10*86400 ))}" $B/admin/servers/add | grep -oE '"sid":"[a-z0-9]+"' | cut -d'"' -f4)
post -d '{"secret":"Test-Pass-123"}' $B/api/admin/v1/auth/reauth >/dev/null
R=$(post -d '{"name":"Claude Code"}' $B/api/admin/v1/mcp/tokens); TK=$(echo "$R" | J1 'd["data"]["token"]'); TID=$(echo "$R" | J1 'd["data"]["id"]')
put -d '{"enabled":true}' $B/api/admin/v1/mcp/settings >/dev/null
for i in $(seq 1 20); do curl -s $B/api/allnode_status | grep -q '"cpu"' && break; sleep 1; done
# 「允许运行脚本」是探针连上以后另外报的一条，比第一份监控数据晚一点到：等它到了再查，不然偶尔查早了
for i in $(seq 1 20); do EX=$(curl -s -b $J $B/admin/servers/$SA/agent-exec | J1 'd["data"]["state"]' 2>/dev/null); [[ $EX == on ]] && break; sleep 1; done
check "准备：探针在线（允许运行脚本）、MCP 已启用" '[[ $TK == nlx_mcp_* && -n $SA && -n $SB && $EX == on ]]' "运行脚本的状态：${EX:-没读到}"

echo "== 1 工具权限"
R=$(curl -s -b $J $B/api/admin/v1/mcp)
check "8 类权限，执行命令 / 读写文件默认开，删除节点默认关" '[[ $(echo "$R" | J1 "[(g[\"id\"],g[\"enabled\"]) for g in d[\"data\"][\"toolGroups\"] if g[\"id\"] in (\"terminal\",\"files\",\"node_delete\")]") == "[('"'"'terminal'"'"', True), ('"'"'files'"'"', True), ('"'"'node_delete'"'"', False)]" ]]' "${R:0:400}"
T=$(tools); check "工具列表含执行命令、文件、修改类，不含删除节点" '[[ $T == *run_command* && $T == *write_file* && $T == *update_server* && $T != *delete_server* ]]' "$T"
R=$(call delete_server "{\"sid\":\"$SB\"}"); check "删除节点默认被拦截" '[[ $(echo "$R" | ERR) == True && $R == *已拦截* ]]' "$R"
put -d '{"toolGroups":{"terminal":false}}' $B/api/admin/v1/mcp/settings >/dev/null
R=$(call run_command "{\"sid\":\"$SA\",\"command\":\"echo hi\"}")
check "全局关掉「执行命令」：立即拦截" '[[ $R == *已拦截* && $R == *执行命令* ]]' "$R"
check "关掉后工具列表不再列出" '[[ $(tools) != *run_command* ]]' ""
put -d '{"toolGroups":{"terminal":true}}' $B/api/admin/v1/mcp/settings >/dev/null
R=$(put -d '{"toolGroups":{"files":false}}' $B/api/admin/v1/mcp/credentials/tokens/$TID/tool-groups)
check "单个客户端自定义：关掉读写文件" '[[ $(echo "$R" | J1 "d[\"data\"][\"toolGroups\"][\"files\"], d[\"data\"][\"toolGroups\"][\"terminal\"]") == "False True" ]]' "$R"
R=$(call read_file "{\"sid\":\"$SA\",\"path\":\"/etc/hostname\"}"); check "自定义权限生效（读文件被拦截）" '[[ $R == *已拦截* ]]' "$R"
put -d '{"toolGroups":{"files":true}}' $B/api/admin/v1/mcp/settings >/dev/null
R=$(call read_file "{\"sid\":\"$SA\",\"path\":\"/etc/hostname\"}"); check "已自定义的客户端不随全局开关变化" '[[ $R == *已拦截* ]]' "$R"
R=$(put -d '{"mode":"default"}' $B/api/admin/v1/mcp/credentials/tokens/$TID/tool-groups)
check "改回默认权限" '[[ $(echo "$R" | J1 "d[\"data\"][\"toolGroups\"]") == None ]]' "$R"
post -d '{"webssh_enabled":false}' $B/admin/setting >/dev/null
R=$(call run_command "{\"sid\":\"$SA\",\"command\":\"echo hi\"}")
check "安全访问关掉「网页终端与命令执行」：命令和文件一起停用" '[[ $R == *网页终端与命令执行* && $(curl -s -b $J $B/api/admin/v1/mcp | J1 "[g[\"blockedByWebssh\"] for g in d[\"data\"][\"toolGroups\"] if g[\"id\"]==\"files\"][0]") == True ]]' "$R"
post -d '{"webssh_enabled":true}' $B/admin/setting >/dev/null

echo "== 1b 编号里夹带路径不能绕过权限"
R=$(call upgrade_agents "{\"sids\":[\"$SB/del?\"]}")
check "升级探针时夹带删除路径：节点还在" '[[ $R != *"\"ok\":true"* && $(SQ "SELECT COUNT(*) FROM servers WHERE sid='"'"'$SB'"'"'") == 1 ]]' "$R"
R=$(call renew_server "{\"sid\":\"../../../admin/servers/$SB/del?\",\"period\":\"1m\"}")
check "续费时夹带上级路径：节点还在" '[[ $(echo "$R" | ERR) == True && $(SQ "SELECT COUNT(*) FROM servers WHERE sid='"'"'$SB'"'"'") == 1 ]]' "$R"
for i in $(seq 1 60); do tools >/dev/null & done; wait $(jobs -p | tail -60) 2>/dev/null
check "60 个客户端同时列工具，面板不崩" '[[ $(curl -s $B/health) == *ok* && $(tools) == *run_command* ]]' "$(tail -3 $D/panel.log)"
R=$(call run_command "{\"sids\":[\"$SA\",\"nope\"],\"command\":\"touch $F/partial\"}"); sleep 1
check "多台里有一台不存在：一台都不执行" '[[ $(echo "$R" | ERR) == True && ! -e $F/partial ]]' "$R"

echo "== 2 执行命令"
R=$(call run_command "{\"sid\":\"$SA\",\"command\":\"echo mcp-\$((6*7)); id -u\"}")
check "经探针执行（没配 SSH 也行），返回输出和退出码" '[[ $R == *mcp-42* && $R == *"\"exitCode\":0"* && $R == *"\"via\":\"agent\""* && $R == *"\"status\":\"done\""* ]]' "$R"
R=$(call run_command "{\"sid\":\"$SA\",\"command\":\"exit 7\"}"); check "非 0 退出码如实返回" '[[ $R == *"\"exitCode\":7"* ]]' "$R"
R=$(call run_command "{\"sid\":\"$SA\",\"command\":\"sleep 5; echo never\",\"timeoutMs\":1500}"); check "超时会结束命令" '[[ $R == *超时* && $R != *never\\n* ]]' "$R"
R=$(call run_command "{\"sid\":\"$SB\",\"command\":\"echo x\"}"); check "没 SSH、没允许运行脚本的节点说明原因" '[[ $R == *nlxa\ exec\ on* ]]' "$R"
R=$(call run_command "{\"sid\":\"$SA\",\"command\":\"sleep 40; echo late\"}")
JID=$(echo "$R" | grep -oE 'cmd_[0-9a-f]{16}' | head -1)
check "超过 30 秒转后台，返回 jobId" '[[ -n $JID && $R == *running* && $R == *command_output* ]]' "$R"
put -d '{"terminalConcurrency":1,"terminalQueue":0,"terminalCredentialConcurrency":1,"terminalCredentialQueue":0}' $B/api/admin/v1/mcp/settings >/dev/null
check "队列可以设成 0" '[[ $(curl -s -b $J $B/api/admin/v1/mcp | J1 "d[\"data\"][\"settings\"][\"terminalQueue\"]") == 0 ]]' ""
R=$(call run_command "{\"sid\":\"$SA\",\"command\":\"echo x\"}")
check "并发 / 队列上限：前一条还在跑时排队已满" '[[ $R == *排队已满* ]]' "$R"
put -d '{"terminalConcurrency":12,"terminalQueue":20,"terminalCredentialConcurrency":8,"terminalCredentialQueue":10}' $B/api/admin/v1/mcp/settings >/dev/null
R=$(call command_output "{\"jobId\":\"$JID\"}"); check "凭 jobId 查询状态" '[[ $R == *running* ]]' "$R"
R=$(call cancel_command "{\"jobId\":\"$JID\"}"); check "取消命令" '[[ $R == *已取消* ]]' "$R"
sleep 1; R=$(call command_output "{\"jobId\":\"$JID\"}"); check "取消后状态为 cancelled，节点上的进程已结束" '[[ $R == *cancelled* ]] && ! pgrep -f "sleep 40" >/dev/null' "$R"
R=$(call run_command "{\"sids\":[\"$SA\",\"$SB\"],\"command\":\"echo multi\"}")
check "多台并行：各自返回结果" '[[ $R == *multi* && $R == *nlxa\ exec\ on* ]]' "$R"

echo "== 3 读写文件"
R=$(call write_file "{\"sid\":\"$SA\",\"path\":\"$F/a.txt\",\"content\":\"hello 中文\"}")
check "写入新文件（没有旧文件不备份）" '[[ $R == *"\"ok\":true"* && $R != *backup* && $(cat $F/a.txt) == "hello 中文" ]]' "$R"
R=$(call read_file "{\"sid\":\"$SA\",\"path\":\"$F/a.txt\"}"); check "读取文本" '[[ $R == *"hello 中文"* && $R == *"\"encoding\":\"text\""* ]]' "$R"
for n in 1 2 3 4; do R=$(call write_file "{\"sid\":\"$SA\",\"path\":\"$F/a.txt\",\"content\":\"v$n\"}"); sleep 1.1; done
BK=$(echo "$R" | grep -oE '"backup":"[^"]+"' | cut -d'"' -f4)
check "覆盖前自动备份到 ~/.nodelux/file-backups/" '[[ $BK == /root/.nodelux/file-backups/* && $(cat "$BK") == v3 ]]' "$R"
check "每个文件只留最近 3 份备份" '[[ $(ls /root/.nodelux/file-backups/ | grep -c "_tmp_nlx-mcpops-files_a.txt") == 3 ]]' "$(ls /root/.nodelux/file-backups/)"
call write_file "{\"sid\":\"$SA\",\"path\":\"$F/a.txt\",\"content\":\"+tail\",\"append\":true}" >/dev/null
check "追加写入" '[[ $(cat $F/a.txt) == "v4+tail" ]]' "$(cat $F/a.txt)"
B64=$(head -c 300 /dev/urandom | base64 -w0); echo "$B64" | base64 -d > $D/bin.orig
call write_file "{\"sid\":\"$SA\",\"path\":\"$F/bin.dat\",\"content\":\"$B64\",\"encoding\":\"base64\"}" >/dev/null
check "上传二进制（base64）" 'cmp -s $D/bin.orig $F/bin.dat' ""
R=$(call read_file "{\"sid\":\"$SA\",\"path\":\"$F/bin.dat\"}"); check "下载二进制返回 base64" '[[ $R == *"\"encoding\":\"base64\""* && $R == *"${B64:0:20}"* ]]' "${R:0:200}"
head -c 700000 /dev/zero | tr '\0' x > $D/big.txt
printf '{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"write_file","arguments":{"sid":"%s","path":"%s/big.txt","content":%s}}}' "$SA" "$F" "$(JS < $D/big.txt)" > $D/big.json
R=$(curl -s -H "Content-Type: application/json" -H "Authorization: Bearer $TK" --data-binary @$D/big.json $B/mcp)
check "大文件（700KB）经探针写入" '[[ $(wc -c < $F/big.txt) == 700000 ]]' "${R:0:200}"
R=$(call read_file "{\"sid\":\"$SA\",\"path\":\"$F/big.txt\",\"maxBytes\":1000}"); check "分段读取：返回 nextOffset" '[[ $R == *"\"nextOffset\":1000"* && $R == *"\"size\":700000"* ]]' "${R:0:200}"
R=$(call list_files "{\"sid\":\"$SA\",\"path\":\"$F\"}"); check "列目录" '[[ $R == *a.txt* && $R == *bin.dat* && $R == *"\"type\":\"f\""* ]]' "${R:0:300}"
R=$(call read_file "{\"sid\":\"$SA\",\"path\":\"$F/none\"}"); check "文件不存在说明原因" '[[ $R == *文件不存在* ]]' "$R"
R=$(call read_file "{\"sid\":\"$SA\",\"path\":\"etc/passwd\"}"); check "相对路径被拒" '[[ $R == *绝对路径* ]]' "$R"

echo "== 4 安全输入"
R=$(call secure_input '{"purpose":"数据库密码","kind":"secret"}')
SID_=$(echo "$R" | grep -oE '"id":"[0-9a-f]{16}"' | cut -d'"' -f4); URL=$(echo "$R" | grep -oE '"url":"[^"]+"' | cut -d'"' -f4)
check "生成安全输入链接和代号" '[[ -n $SID_ && $URL == $B/secure-input/$SID_ && $R == *"{{secure:$SID_}}"* ]]' "$R"
check "没登录打开链接 → 去登录" '[[ $(curl -s -o /dev/null -w "%{http_code}" $URL) == 302 ]]' ""
R=$(call run_command "{\"sid\":\"$SA\",\"command\":\"echo {{secure:$SID_}}\"}"); check "还没填写时不执行" '[[ $R == *还没在浏览器里填写* ]]' "$R"
P=$(curl -s -b $J $URL); PC=$(echo "$P" | grep -oE 'name="csrf" value="[0-9a-f]+"' | cut -d'"' -f4)
check "登录后打开：填写页（说明不会发给 AI）" '[[ $P == *数据库密码* && $P == *不会发给\ AI* && -n $PC ]]' "${P:0:200}"
R=$(curl -s -b $J -H "Origin: $B" --data-urlencode "csrf=bad" --data-urlencode "value=x" $URL); check "csrf 不对 → 拒绝" '[[ $R == *请求无效* ]]' ""
R=$(curl -s -b $J -H "Origin: $B" --data-urlencode "csrf=$PC" --data-urlencode "value=S3cr3t-pa55 x" $URL); check "提交" '[[ $R == *已提交* ]]' "${R:0:200}"
R=$(call secure_input_status "{\"id\":\"$SID_\"}"); check "AI 查询到已填写（拿不到值）" '[[ $R == *"\"filled\":true"* && $R != *S3cr3t* ]]' "$R"
R=$(call run_command "{\"sid\":\"$SA\",\"command\":\"printf '%s|' {{secure:$SID_}}; echo; echo -n {{secure:$SID_}} | wc -c\"}")
check "执行时替换成真实值（加了引号，空格也完整），输出遮回代号" '[[ $R == *"{{secure:$SID_}}|"* && $R == *13* && $R != *S3cr3t* ]]' "$R"
check "密码没有写进数据库和日志" '! grep -rqa "S3cr3t-pa55" $D/data $D/panel.log' ""

echo "== 5 修改类工具（经后台接口，审计写明来自 MCP）"
R=$(call update_server "{\"sid\":\"$SB\",\"name\":\"东京-已改名\",\"visibility\":\"private\"}")
check "修改节点" '[[ $(echo "$R" | ERR) == False && $(curl -s -b $J $B/api/admin/v1/servers/$SB/detail) == *东京-已改名* ]]' "$R"
R=$(call update_server "{\"sid\":\"$SB\",\"name\":\"bad<name>\"}"); check "后台的校验照样生效" '[[ $(echo "$R" | ERR) == True ]]' "$R"
R=$(call create_group '{"name":"MCP 分组"}'); check "新建分组" '[[ $(echo "$R" | ERR) == False ]]' "$R"
RID=$(call alert_rules | python3 -c "import json,sys,re; t=sys.stdin.read(); m=re.findall(r'\\\\?\"id\\\\?\":\\s*\\\\?\"([^\"\\\\]+)', t); print(m[0] if m else '')")
R=$(call set_alert_rule "{\"id\":\"$RID\",\"enabled\":false}"); check "停用告警规则" '[[ -n $RID && $R == *规则已停用* ]]' "$RID $R"
call set_alert_rule "{\"id\":\"$RID\",\"enabled\":true}" >/dev/null
R=$(call renew_server "{\"sid\":\"$SB\",\"period\":\"1m\"}"); check "节点续费" '[[ $(echo "$R" | ERR) == False ]]' "$R"
R=$(call network_diagnose "{\"sid\":\"$SA\",\"type\":\"tcping\",\"target\":\"127.0.0.1\",\"port\":18152}")
TASK=$(echo "$R" | grep -oE '\\?"taskId\\?":\s*\\?"[^"\\]+' | grep -oE '[A-Za-z0-9_-]+$' | head -1)
check "发起 TCPing 诊断" '[[ -n $TASK ]]' "$R"
for i in $(seq 1 15); do R=$(call diagnose_result "{\"sid\":\"$SA\",\"taskId\":\"$TASK\"}"); [[ $R == *succe* || $R == *done* || $R == *complet* ]] && break; sleep 1; done
check "查询诊断结果" '[[ $(echo "$R" | ERR) == False ]]' "${R:0:300}"
R=$(curl -s -b $J "$B/api/admin/audit/logs?page=1&pageSize=100")
check "审计日志写明来自 MCP 客户端" '[[ $R == *mcpClient* && $R == *Claude\ Code* && $R == *mcp_exec* && $R == *mcp_file_write* ]]' "${R:0:300}"
put -d '{"toolGroups":{"node_delete":true}}' $B/api/admin/v1/mcp/credentials/tokens/$TID/tool-groups >/dev/null
R=$(call delete_server "{\"sid\":\"$SB\"}"); check "单独开启「删除节点」后可以删除" '[[ $(echo "$R" | ERR) == False && $(curl -s -b $J $B/api/admin/v1/servers/$SB/detail) == *NOT_FOUND* ]]' "$R"

echo "== 6 调用记录 / 新网段"
R=$(curl -s -b $J $B/api/admin/v1/mcp/tokens/$TID/records)
check "调用记录：最近 20 条，含命令、文件、被拦截" '[[ $(echo "$R" | J1 "len(d[\"data\"][\"records\"])") == 20 && $R == *run_command* ]]' "${R:0:300}"
R=$(curl -s -b $J "$B/api/admin/v1/mcp/tokens/$TID/records?sid=$SA"); check "按服务器筛选" '[[ $(echo "$R" | J1 "all(x[\"sid\"]==\"$SA\" for x in d[\"data\"][\"records\"])") == True ]]' "${R:0:200}"
check "被拦截的调用记为已拦截" '[[ $(SQ "select count(*) from mcp_records where denied=1") -ge 3 ]]' "$(SQ "select count(*) from mcp_records where denied=1")"
Q="select count(*) from mcp_records where tool in ('status','servers','alert_rules')"
check "文件读取也记录，查看类工具（status 等）不记录" '[[ $(SQ "select group_concat(distinct tool) from mcp_records") == *read_file* && $(SQ "$Q") == 0 ]]' "$(SQ "select group_concat(distinct tool) from mcp_records")"
IPH=203.0.113.9; call status >/dev/null; IPH=
R=$(curl -s -b $J $B/api/admin/v1/mcp)
check "从新网段使用：列表标「新网段」" '[[ $(echo "$R" | J1 "d[\"data\"][\"tokens\"][0][\"newNetwork\"], d[\"data\"][\"tokens\"][0][\"lastIp\"]") == "True 203.0.113.9" ]]' "${R:0:300}"
check "新网段写入审计（并发登录与安全通知）" '[[ $(curl -s -b $J "$B/api/admin/audit/logs?page=1&pageSize=100") == *mcp_new_network* ]]' ""

echo "== 7 撤销"
R=$(post -X DELETE $B/api/admin/v1/mcp/tokens/$TID); check "撤销凭据" '[[ $R == *已撤销* ]]' "$R"
check "撤销后立即失效" '[[ $(call status) == *无效或已失效* ]]' ""
check "运行日志没有报错" '[[ $(grep -ciE "panic|fatal" $D/panel.log $D/agent.log | awk -F: "{s+=\$2} END {print s}") == 0 ]]' "$(grep -iE "panic|fatal" $D/*.log | head -3)"

pkill -f "listen :18152" 2>/dev/null; pkill -f "$D/agent" 2>/dev/null
rm -f /root/.nodelux/file-backups/_tmp_nlx-mcpops-files_*
rm -rf $D $F
echo "结果：通过 $PASS，失败 $FAILN"
