#!/usr/bin/env bash
# 演示模式端到端测试：独立实例（端口 18111，NODELUX_DEMO=1，演示密码 demo-pass）。
set -u
B=http://127.0.0.1:18111
D=/tmp/nlx-demo
J=$D/jar; V=$D/vjar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
csrf() { CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4); }
vcsrf(){ VC=$(curl -s -b $V $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4); }
vget() { curl -s -b $V "$@"; }
vcode(){ curl -s -o /dev/null -w "%{http_code}" -b $V "$@"; }
vpost(){ curl -s -o /dev/null -w "%{http_code}" -b $V -H "Content-Type: application/json" -H "X-CSRF-Token: $VC" "$@"; }

pkill -f "listen :18111" 2>/dev/null; sleep 0.5
rm -rf $D; mkdir -p $D/data
( NODELUX_DEMO=1 NODELUX_DEMO_PASSWORD=demo-pass /opt/nodelux/nodelux-panel serve --listen :18111 --data $D/data > $D/panel.log 2>&1 & )
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
csrf
CS=$(post -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password | grep -oE "[0-9a-f]{64}")
post -H "X-CSRF-Token: $CS" -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password >/dev/null
curl -s -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login >/dev/null; csrf
# 管理员准备数据：一个节点、一个接入令牌、Telegram 机器人令牌
SID=$(post -d '{"name":"演示节点","status":1}' $B/admin/servers/add | grep -oE '"sid":"[a-z0-9]+"' | cut -d'"' -f4)
E=$(post -d '{"validityMinutes":30}' $B/api/admin/v1/node-enrollments); TOK=$(echo "$E" | grep -oE '"token":"[^"]+"' | cut -d'"' -f4); EID=$(echo "$E" | grep -oE '"id":"[^"]+"' | cut -d'"' -f4)
post -d '{"enabled":false,"token":"987654:SECRET-BOT-TOKEN","chatIds":["10001"],"webhook":false}' $B/api/admin/v1/notification/telegram/config >/dev/null
check "准备：管理员登录、建节点和接入令牌" '[[ -n $CSRF && -n $SID && -n $TOK ]]' "$E"

echo "== 1 进入演示后台"
logins(){ curl -s -b $J "$B/api/admin/audit/logs?eventGroup=all&eventType=login_success" | grep -oE '"total":[0-9]+' | tail -1; }
N0=$(logins)
H=$(curl -s -D - -o /dev/null -c $V $B/demo)
check "/demo 一键进入后台" '[[ $H == *"302"* && $H == *"Location: /admin"* ]]' "$H"
L=$(curl -s $B/login)
check "登录页给出一键进入演示后台，不显示重置命令" '[[ $L == *"\"demoEntry\":\"/demo\""* && $L != *"nlx reset-password"* ]]' "${L:0:200}"
P=$(vget $B/admin/servers)
check "后台页面能打开，显示演示横幅（demoMode）" '[[ $P == *"\"demoMode\":true"* ]]' "${P:0:200}"
check "能看节点列表" '[[ $(vcode $B/api/admin/v1/servers/overview) == 200 && $(vget $B/api/admin/v1/servers/overview) == *$SID* ]]' ""
curl -s -c $D/v2 -b $D/v2 -H "Content-Type: application/json" -d '{"originalPassword":"demo-pass"}' $B/login >/dev/null
check "登录页输演示密码也能进，且同样是演示会话" '[[ $(curl -s -b $D/v2 $B/admin/servers) == *"\"demoMode\":true"* ]]' ""
check "进演示后台不记成管理员登录" '[[ -n $N0 && $(logins) == "$N0" ]]' "$N0 $(logins)"
check "管理员会话不显示演示横幅" '[[ $(curl -s -b $J $B/admin/servers) == *"\"demoMode\":false"* ]]' ""
check "演示会话的后台菜单里没有已经下线的页面" '[[ $(curl -s -b $D/v2 $B/admin/servers) != *"\"id\":\"license-management\""* ]]' ""

echo "== 2 只读"
vcsrf
check "不能加节点、改设置、删节点" '[[ $(vpost -d "{\"name\":\"x\"}" $B/admin/servers/add) == 403 && $(vpost -d "{}" $B/api/admin/v1/notification/telegram/config) == 403 && $(vpost -X DELETE $B/api/admin/v1/servers/$SID) == 403 ]]' ""
R=$(curl -s -b $V -H "Content-Type: application/json" -H "X-CSRF-Token: $VC" -d '{"name":"x"}' $B/admin/servers/add)
check "拒绝时提示演示环境只读" '[[ $R == *DEMO_READONLY* && $R == *只读* ]]' "$R"
check "不能改密码、不能关掉访问控制" '[[ $(vpost -d "{\"newPassword\":\"hack-123456\"}" $B/admin/change-password) == 403 ]]' ""
check "节点还在（没被改动）" '[[ $(curl -s -b $J $B/api/admin/v1/servers/overview) == *$SID* && $(curl -s -b $J $B/api/admin/v1/servers/overview) != *\"x\"* ]]' ""

echo "== 3 危险入口关闭"
check "数据库备份下载 / 备份列表" '[[ $(vcode $B/admin/db/backup) == 403 && $(vcode $B/api/admin/database-backups) == 403 ]]' ""
check "终端票据、审计导出" '[[ $(vcode $B/api/admin/v1/auth/ws-ticket) == 403 && $(vcode $B/api/admin/audit/export) == 403 ]]' ""
check "审计日志、运行日志、排障文件（里面有别人的 IP）" '[[ $(vcode $B/api/admin/audit/logs) == 403 && $(vcode $B/api/admin/v1/logs/stats) == 403 && $(vcode "$B/api/admin/v1/logs/support-bundle?hours=24") == 403 ]]' ""
check "WebSocket（终端）连接" '[[ $(vcode -H "Upgrade: websocket" -H "Connection: Upgrade" $B/api/admin/v1/servers/$SID/webssh) == 403 ]]' ""
check "登录入口设置" '[[ $(vcode $B/admin/login-path/config) == 403 ]]' ""
check "Webhook 和接收入口的详情（里面有完整的推送、接收地址）" '[[ $(vcode $B/api/admin/v1/notification/webhook/config/x) == 403 && $(vcode $B/api/admin/v1/notification/inbound/endpoints/x) == 403 ]]' ""

echo "== 4 密钥打码"
R=$(vget $B/api/admin/v1/node-enrollments/$EID)
check "接入令牌：演示会话看不到" '[[ $R != *$TOK* ]]' "${R:0:300}"
R=$(vget $B/api/admin/v1/notification/telegram/config)
check "Telegram 机器人令牌打码" '[[ $R != *SECRET-BOT-TOKEN* ]]' "${R:0:300}"
AK=$(curl -s -b $J "$B/api/admin/v1/servers/$SID" | grep -oE '"(apiKey|api_key)":"[^"]+"' | head -1 | cut -d'"' -f4)
R=$(vget "$B/api/admin/v1/servers/$SID")
check "节点密钥打码（管理员能看到的，演示会话看不到）" '[[ -z $AK || $R != *$AK* ]]' "$AK"

echo "== 5 其他"
check "管理员不受影响：照常能加节点" '[[ -n $(post -d "{\"name\":\"管理员加的\",\"status\":1}" $B/admin/servers/add | grep -oE "\"sid\":\"[a-z0-9]+\"") ]]' ""
check "错误密码照样登录失败" '[[ $(curl -s -H "Content-Type: application/json" -d "{\"originalPassword\":\"wrong\"}" $B/login) == *INVALID_PASSWORD* ]]' ""
check "访客首页正常" '[[ $(curl -s -o /dev/null -w "%{http_code}" $B/) == 200 ]]' ""
curl -s -b $V -c $V -X POST $B/logout >/dev/null
check "演示会话能退出" '[[ $(vcode $B/api/admin/v1/servers/overview) == 401 ]]' ""
check "没开演示模式的面板：登录页没有演示入口" '[[ $(curl -s http://127.0.0.1:8080/login) != *"\"demoEntry\":\"/demo\""* ]]' ""
check "没开演示模式的面板：/demo 不存在，演示密码进不去" '[[ $(curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:8080/demo) == 404 && $(curl -s -H "Content-Type: application/json" -d "{\"originalPassword\":\"demo\"}" http://127.0.0.1:8080/login) != *accessToken* ]]' ""

pkill -f "listen :18111" 2>/dev/null
rm -rf $D
echo "结果：通过 $PASS，失败 $FAILN"
