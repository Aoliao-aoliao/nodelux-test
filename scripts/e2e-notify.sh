#!/usr/bin/env bash
# Nodelux 告警与通知端到端测试：独立实例（端口 18084），本机 Webhook 接收器（端口 18099）。
set -u
B=http://127.0.0.1:18084
D=/tmp/nlx-nt
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
waitfor(){ for i in $(seq 1 $2); do grep -q "$1" $D/hook.log 2>/dev/null && return 0; sleep 1; done; return 1; }

pkill -f "listen :18084" 2>/dev/null; pkill -f "nlx-nt/agent" 2>/dev/null; pkill -f "nlx-nt-hook" 2>/dev/null; sleep 1
rm -rf $D; mkdir -p $D/data/agents
cp /opt/nodelux/data/agents/* $D/data/agents/
/opt/nodelux/nodelux-panel serve --listen :18084 --data $D/data > $D/panel.log 2>&1 &
STARTED=$(date +%s)
cat > $D/hook.py <<'PY'
import http.server,sys
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        b=self.rfile.read(int(self.headers.get('Content-Length',0)))
        open(sys.argv[1],'ab').write(b+b'\n'); self.send_response(200); self.end_headers(); self.wfile.write(b'ok')
    def log_message(self,*a): pass
http.server.HTTPServer(('127.0.0.1',18099),H).serve_forever()
PY
(exec -a nlx-nt-hook python3 $D/hook.py $D/hook.log) &
sleep 2

CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
E=$(post -d '{"validityMinutes":30}' $B/api/admin/v1/node-enrollments); TOK=$(echo "$E" | grep -oE '"token":"[^"]+"' | cut -d'"' -f4)
A=$D/data/agents/nodelux-agent-linux-amd64
$A register --panel $B --key "$TOK" --config $D/agent.json >/dev/null 2>&1; SA=$(grep -oE '"sid": "[a-z0-9]+"' $D/agent.json | cut -d'"' -f4)
(exec -a nlx-nt/agent $A run --config $D/agent.json > $D/agent.log 2>&1) &
sleep 3

echo "== 1 规则与渠道配置"
C=$(curl -s -o /dev/null -w %{http_code} $B/api/admin/v1/notification/alert-rules); check "未登录不能读规则" '[[ $C == 401 ]]' "$C"
R=$(curl -s -b $J "$B/api/admin/v1/notification/alert-rules?limit=200&offset=0" | J1 "','.join(r['name'] for r in d['data'])")
check "内置规则已建好" '[[ $R == *掉线与恢复* && $R == *登录与安全* && $R == *续费提醒* && $R == *流量提醒* && $R == *状态汇总* ]]' "$R"
R=$(post -d '{"name":"本地","enabled":true,"url":"http://127.0.0.1:18099/hook/secret-key","method":"POST","headers":{"Content-Type":"application/json"},"body_template":"{\"title\":\"{{title}}\",\"message\":\"{{message}}\"}","timeout":5000}' $B/api/admin/v1/notification/webhook/config)
WH=$(echo "$R" | J1 "d['data']['id']"); check "保存 Webhook" '[[ -n $WH ]]' "$R"
R=$(curl -s -b $J $B/api/admin/v1/notification/webhook/configs); check "列表里地址打码" '[[ $R == *masked_url* && $R != *secret-key* ]]' "$R"
R=$(post -d '{"name":"x","url":"file:///etc/passwd"}' $B/api/admin/v1/notification/webhook/config); check "非 http 地址被拒" '[[ $R == *INVALID_WEBHOOK* ]]' "$R"
R=$(post -d "{\"webhook_id\":\"$WH\"}" $B/api/admin/v1/notification/webhook/test); check "Webhook 测试发送成功" '[[ $R == *测试成功* ]] && waitfor 测试通知 5' "$R"
R=$(post -d '{"enabled":false,"token":"123456:SECRET_tok","chatIds":["10001"," 10001 ","10002"],"webhook":false,"baseApiUrl":""}' $B/api/admin/v1/notification/telegram/config)
R2=$(curl -s -b $J $B/api/admin/v1/notification/telegram/config)
check "Telegram Token 保存后不回传" '[[ $R2 == *'"'"'"hasToken":true'"'"'* && $R2 != *SECRET_tok* && $R2 == *'"'"'["10001","10002"]'"'"'* ]]' "$R2"
R=$(post -d '{"enabled":true,"keepToken":true,"chatIds":["1"],"baseApiUrl":"https://proxy.example.com"}' $B/api/admin/v1/notification/telegram/config); check "改 API 地址必须重填 Token（防止 Token 发到新地址）" '[[ $R == *TOKEN_REQUIRED* ]]' "$R"
R=$(post -d '{"enabled":true,"host":"smtp.example.com","port":465,"secure":true,"from_address":"bad","default_to":["a@example.com"]}' $B/api/admin/v1/notification/email/config); check "邮箱格式校验" '[[ $R == *INVALID_EMAIL* ]]' "$R"
R=$(post -d '{"enabled":true,"host":"smtp.example.com","port":465,"secure":true,"auth_user":"u","auth_pass":"PW_secret","from_address":"a@example.com","default_to":["b@example.com"]}' $B/api/admin/v1/notification/email/config)
R2=$(curl -s -b $J $B/api/admin/v1/notification/email/config); check "邮件密码保存后不回传" '[[ $R2 == *'"'"'"has_pass":true'"'"'* && $R2 != *PW_secret* ]]' "$R2"
post -d '{"enabled":false,"host":"","from_address":"","default_to":[]}' $B/api/admin/v1/notification/email/config >/dev/null
R=$(post -d '{"defaultChannels":["webhook","bogus"],"sourceDisplay":"name","doNotDisturb":{"enabled":false,"start":"23:00","end":"08:00","days":[0,1,2,3,4,5,6]}}' $B/api/admin/v1/notification/policy)
check "保存通知设置（过滤未知渠道）" '[[ $R == *'"'"'["webhook"]'"'"'* ]]' "$R"

G=1000000000
traf(){ post -d "{\"traffic_limit\":$((1000*G)),\"traffic_alert_percent\":80,\"traffic_calibration_value\":$(($1*G))}" $B/admin/servers/$SA/edit; }
R=$(traf 850); check "设置流量上限并校准到 85%" '[[ $R == *success* ]]' "$R"

echo "== 2 性能告警"
R=$(post -d '{"name":"CPU 测试","type":"stats","scope":{"mode":"all","excludeSids":[]},"signal":{"metric":"cpu"},"condition":{"thresholds":[0]},"suppression":{"consecutiveHits":1,"cooldownSec":0,"dedupSec":0},"actions":{"channelMode":"only","channels":["webhook"]}}' $B/api/admin/v1/notification/alert-rules)
RID=$(echo "$R" | J1 "d['data']['id']"); check "创建 CPU 规则" '[[ -n $RID ]]' "$R"
check "CPU 超阈值后 Webhook 收到告警" 'waitfor CPU达到告警线 25' "$(tail -2 $D/hook.log)"
R=$(curl -s -b $J "$B/api/admin/v1/notifications/incidents?range=24h")
check "通知记录：告警中且 Webhook 已送达" '[[ $(echo "$R" | J1 "[i for i in d[\"data\"][\"incidents\"] if i[\"ruleId\"]==\"$RID\"][0][\"state\"]") == firing && $R == *'"'"'"status":"success"'"'"'* ]]' "$R"
EVID=$(echo "$R" | J1 "[i for i in d['data']['incidents'] if i['ruleId']=='$RID'][0]['id']")
R=$(curl -s -b $J $B/api/admin/v1/notifications/events/$EVID); check "投递详情" '[[ $R == *'"'"'"channel":"webhook"'"'"'* && $R == *SENT* ]]' "$R"
R=$(curl -s -b $J $B/api/admin/v1/notification/alert-rules/$RID/runtime-targets); check "当前超限节点" '[[ $R == *$SA* && $R == *indicators* ]]' "$R"
R=$(post -X PUT -d '{"condition":{"thresholds":[99999]}}' $B/api/admin/v1/notification/alert-rules/$RID); check "修改阈值" '[[ $R == *99999* ]]' "$R"
R=$(post -d '{"name":"","type":"stats","signal":{"metric":"cpu"},"condition":{"thresholds":[]}}' $B/api/admin/v1/notification/alert-rules); check "缺阈值的规则被拒" '[[ $R == *INVALID_RULE* ]]' "$R"
R=$(post -d '{"name":"x","type":"evil"}' $B/api/admin/v1/notification/alert-rules); check "未知规则类型被拒" '[[ $R == *INVALID_TYPE* ]]' "$R"

echo "== 2b 流量提醒"
check "自带的流量提醒按节点的预警比例触发" 'waitfor "流量用量达到 80%" 75' "$(tail -2 $D/hook.log)"
R=$(post -d "{\"name\":\"单独流量\",\"type\":\"traffic-threshold\",\"scope\":{\"mode\":\"sids\",\"sids\":[\"$SA\"]},\"signal\":{\"metric\":\"traffic.ratio\",\"period\":\"billing\"},\"condition\":{\"thresholds\":[90]},\"actions\":{\"channelMode\":\"default\"}}" $B/api/admin/v1/notification/alert-rules)
RT=$(echo "$R" | J1 "d['data']['id']"); check "给节点单独建流量规则" '[[ -n $RT ]]' "$R"
traf 1001 >/dev/null; check "流量用完再提醒一次" 'waitfor "流量已用完" 75' "$(tail -2 $D/hook.log)"
sleep 3; check "有单独规则时，自带规则不重复提醒" '[[ $(grep -c "流量已用完" $D/hook.log) == 1 ]]' "$(grep -c "流量已用完" $D/hook.log)"
post -X POST -d '{}' $B/api/admin/v1/notification/alert-rules/$RT/actions/disable >/dev/null

echo "== 3 节点静默"
R=$(post -X PUT -d '{"mute_minutes":60}' $B/api/admin/v1/notification/nodes/$SA/settings); check "静默 60 分钟" '[[ $R == *mute_until* ]]' "$R"
R=$(curl -s -b $J "$B/api/admin/v1/notification/nodes/settings?sids=$SA"); check "读取静默状态" '[[ $R == *$SA* ]]' "$R"
post -X PUT -d '{"condition":{"thresholds":[0]}}' $B/api/admin/v1/notification/alert-rules/$RID >/dev/null
sleep 14
R=$(curl -s -b $J $B/api/admin/v1/notifications/deliveries); check "静默期间不发送（记为跳过）" '[[ $R == *MUTED* ]]' "$(echo $R | head -c 300)"
R=$(post -X PUT -d '{"mute_minutes":0}' $B/api/admin/v1/notification/nodes/$SA/settings); check "非法静默时长被拒" '[[ $R == *INVALID_MINUTES* ]]' "$R"
post -X PUT -d '{"clear_mute":true}' $B/api/admin/v1/notification/nodes/$SA/settings >/dev/null
check "静默结束后仍在告警会补发" 'waitfor CPU仍在告警 25' "$(tail -2 $D/hook.log)"
R=$(curl -s -b $J "$B/api/admin/v1/notification/alert-rules?limit=200&offset=0" | J1 "[r['runtime']['firing'] for r in d['data'] if r['id']=='$RID'][0]"); check "规则列表显示正在告警的台数" '[[ $R == 1 ]]' "$R"
R=$(post -X PUT -d "{\"scope\":{\"sids\":[\"$SA\"]}}" $B/api/admin/v1/notification/alert-rules/$RID | J1 "sorted(d['data']['scope_json'])"); check "改范围时整体替换（不留旧的分组和排除名单）" '[[ $R == "['"'"'sids'"'"']" ]]' "$R"
R=$(post -d '{}' $B/api/admin/v1/notification/alert-rules/$RT/actions/preview); check "预览流量规则按实际用量计算" '[[ $R == *已用* && $R == *明细* ]]' "$R"
check "预览写明本周期已经提醒过" '[[ $R == *本周期已提醒过* ]]' "$R"
R=$(post -d '{"channelMode":"x"}' $B/api/admin/v1/notification/alert-rules/$RID/actions/test); check "测试发送" '[[ $R == *测试通知已发送* ]]' "$R"

echo "== 4 免打扰暂存与补发"
post -d '{"defaultChannels":["webhook"],"doNotDisturb":{"enabled":true,"start":"00:00","end":"23:59","days":[0,1,2,3,4,5,6]}}' $B/api/admin/v1/notification/policy >/dev/null
R=$(post -d '{"name":"内存测试","type":"stats","scope":{"mode":"all"},"signal":{"metric":"mem"},"condition":{"thresholds":[0]},"actions":{"channelMode":"default"}}' $B/api/admin/v1/notification/alert-rules)
R2=$(echo "$R" | J1 "d['data']['id']"); sleep 14
R=$(curl -s -b $J $B/api/admin/v1/notifications/deliveries); check "免打扰时段暂存" '[[ $R == *'"'"'"status":"held"'"'"'* ]]' "$(echo $R | head -c 300)"
post -d '{"defaultChannels":["webhook"],"doNotDisturb":{"enabled":false,"start":"00:00","end":"23:59","days":[]}}' $B/api/admin/v1/notification/policy >/dev/null
check "免打扰结束后补发" 'waitfor 免打扰补发 75' "$(tail -2 $D/hook.log)"
post -X POST -d '{}' $B/api/admin/v1/notification/alert-rules/$R2/actions/disable >/dev/null
post -X POST -d '{}' $B/api/admin/v1/notification/alert-rules/$RID/actions/disable >/dev/null

echo "== 4b 没有可用渠道时触发，渠道打开后补发"
hook(){ post -d "{\"id\":\"$WH\",\"name\":\"本地\",\"enabled\":$1,\"url\":\"http://127.0.0.1:18099/hook/secret-key\",\"method\":\"POST\",\"headers\":{\"Content-Type\":\"application/json\"},\"body_template\":\"{\\\"title\\\":\\\"{{title}}\\\",\\\"message\\\":\\\"{{message}}\\\"}\",\"timeout\":5000}" $B/api/admin/v1/notification/webhook/config; }
R=$(hook false); N=$(grep -c 内存 $D/hook.log)
post -X POST -d '{}' $B/api/admin/v1/notification/alert-rules/$R2/actions/enable >/dev/null
sleep 14
R=$(curl -s -b $J $B/api/admin/v1/notifications/stats)
check "没有可用渠道时不发，统计里写明没发出去" '[[ $(grep -c 内存 $D/hook.log) == $N && $R == *'"'"'"channelReady":false'"'"'* && $(echo "$R" | J1 "d[\"data\"][\"unsentEvents\"]>0") == True ]]' "$(echo $R | tail -c 300)"
hook true >/dev/null
check "渠道打开后，还没解除的告警补发一次" 'waitfor 内存仍在告警 25' "$(tail -2 $D/hook.log)"
post -X POST -d '{}' $B/api/admin/v1/notification/alert-rules/$R2/actions/disable >/dev/null

echo "== 5 登录与安全"
post -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password >/dev/null
rm -f $J; curl -s -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login >/dev/null
CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
for i in 1 2 3; do curl -s -H "Content-Type: application/json" -d '{"originalPassword":"wrong"}' $B/login >/dev/null; done
check "连续登录失败通知" 'waitfor 后台登录失败 8' "$(tail -2 $D/hook.log)"
R=$(curl -s -X POST -H "Content-Type: application/json" -d '{}' $B/send-login-path); check "获取登录入口（回复不透露渠道配置）" '[[ $R == *如果已配置* ]]' "$R"
R=$(post -d '{}' $B/send-login-path); check "管理员点「发送入口」：没发时说明原因" '[[ $R == *请先启用动态登录入口* ]]' "$R"
BID=$(curl -s -b $J "$B/api/admin/v1/notification/alert-rules" | J1 "[r['id'] for r in d['data'] if r['name']=='掉线与恢复'][0]")
R=$(curl -s -b $J -c $J -X DELETE -H "X-CSRF-Token: $CSRF" $B/api/admin/v1/notification/alert-rules/$BID); check "内置规则不能删除" '[[ $R == *BUILTIN_RULE* ]]' "$R"
R=$(curl -s -b $J -c $J -X DELETE -H "X-CSRF-Token: $CSRF" $B/api/admin/v1/notification/alert-rules/$R2); check "删除自定义规则" '[[ $R == *已删除* ]]' "$R"

echo "== 6 掉线与恢复"
post -X PUT -d '{"condition":{"events":{"serverOffline":true},"params":{"offlineDelaySec":5}}}' $B/api/admin/v1/notification/alert-rules/$BID >/dev/null
pkill -f "nlx-nt/agent"
W=$(( 90 - ($(date +%s) - STARTED) )); [[ $W -gt 0 ]] && sleep $W
check "节点离线通知" 'waitfor "离线\"" 70' "$(tail -2 $D/hook.log)"
(exec -a nlx-nt/agent $A run --config $D/agent.json > $D/agent.log 2>&1) &
check "节点恢复在线通知" 'waitfor 恢复在线 30' "$(tail -2 $D/hook.log)"
R=$(curl -s -b $J "$B/api/admin/v1/notifications/incidents?range=24h" | J1 "[i['state'] for i in d['data']['incidents'] if i['category']=='availability'][0]")
check "离线记录合并为一次（已恢复）" '[[ $R == resolved ]]' "$R"
R=$(curl -s -b $J $B/api/admin/v1/notifications/stats); check "投递统计" '[[ $R == *totalsByChannelStatus* && $R == *webhook* && $R == *'"'"'"channelReady":true'"'"'* ]]' "$(echo $R | head -c 200)"

echo "== 7 审计与运行日志"
R=$(curl -s -b $J "$B/api/admin/audit/logs?eventGroup=auth&page=1&pageSize=50&includeCounts=1")
check "审计：登录失败与改密码已记录" '[[ $R == *login_failure* && $R == *password_changed* && $R == *groupCounts* ]]' "$(echo $R | head -c 300)"
R=$(curl -s -b $J "$B/api/admin/audit/logs?eventGroup=security&page=1&pageSize=50"); check "审计：Webhook 配置变更已记录" '[[ $R == *notification_webhook_config_upserted* ]]' "$(echo $R | head -c 200)"
R=$(curl -s -b $J "$B/api/admin/audit/export?eventGroup=all&format=csv"); check "审计导出 CSV" '[[ $R == *login_failure* ]]' "$(echo $R | head -c 200)"
R=$(curl -s -b $J $B/api/admin/v1/logs/stats); check "日志文件列表" '[[ $R == *system.log* && $R == *lifecycle* ]]' "$(echo $R | head -c 300)"
R=$(curl -s -b $J "$B/api/admin/v1/logs/entries?hours=24&levels=ERROR,WARN,INFO&limit=200"); check "原始日志记录" '[[ $R == *agent\ online* || $R == *"agent online"* ]]' "$(echo $R | head -c 300)"
R=$(curl -s -b $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" -d '{"filePath":"../../etc/passwd"}' $B/api/admin/v1/logs/file-content); check "日志文件读取不能越出日志目录" '[[ $R == *NOT_FOUND* ]]' "$R"
R=$(curl -s -b $J "$B/api/admin/v1/logs/files/download?name=..%2Fnodelux.db" -o /dev/null -w %{http_code}); check "日志下载不能越出日志目录" '[[ $R == 404 ]]' "$R"
R=$(curl -s -b $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" -d '{"filePath":"system.log","limit":20}' $B/api/admin/v1/logs/file-content); check "读取日志文件内容" '[[ $R == *timestamp* ]]' "$(echo $R | head -c 200)"
curl -s -b $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" -d '{"filePath":"system.log"}' $B/api/admin/v1/logs/actions/rotate >/dev/null
R=$(curl -s -b $J $B/api/admin/v1/logs/stats); check "手动归档的文件还在列表里，也有最近一次清理时间" '[[ $R == *'"'"'"name":"system-20'"'"'* && $R == *'"'"'"deletedCount":'"'"'* ]]' "$(echo $R | head -c 400)"
R=$(curl -s -b $J "$B/api/admin/v1/logs/support-bundle?hours=24"); check "排障文件有运行环境和问题汇总，没有 IP" '[[ $R == *运行环境* && $R == *问题汇总* && $R != *127.0.0.1* ]]' "$(echo "$R" | head -5)"
C=$(curl -s -o /dev/null -w %{http_code} $B/api/admin/v1/logs/stats); check "未登录不能看日志" '[[ $C == 401 ]]' "$C"

pkill -f "nlx-nt/agent"; pkill -f "nlx-nt-hook"; pkill -f "listen :18084"
echo "结果：通过 $PASS，失败 $FAILN"
rm -rf $D
