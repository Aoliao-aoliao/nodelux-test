#!/usr/bin/env bash
# 起一个临时面板 + 真探针，造一些数据，给 crawl.js 点。用法：seed.sh <程序目录>
set -u; BIN=$1; B=http://127.0.0.1:18140; D=/tmp/nlx-ui; J=$D/jar; mkdir -p $D/data/agents
cp $BIN/nodelux-agent-linux-amd64 $D/data/agents/
NODELUX_DEBUG_FIELDS=1 $BIN/nodelux-panel serve --listen :18140 --data $D/data > $D/panel.log 2>&1 &
python3 -c "
import http.server, socketserver
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(s): s.rfile.read(int(s.headers.get('Content-Length',0))); s.send_response(200); s.end_headers()
    def do_GET(s): s.send_response(200); s.end_headers(); s.wfile.write(b'ok')
    def log_message(s,*a): pass
class S(http.server.ThreadingHTTPServer):
    def server_bind(s): socketserver.TCPServer.server_bind(s); s.server_name, s.server_port = s.server_address  # 不反查主机名：mac 会因此弹出「允许查找本地网络上的设备」
S(('127.0.0.1',18141),H).serve_forever()" &
for i in $(seq 1 30); do curl -s $B/health | grep -q ok && break; sleep 1; done
CODE=$($BIN/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -o /dev/null -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code
csrf(){ CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4); }
p(){ local r; r=$(curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" -d "$2" ${3:+-X $3} $B$1); [[ $r == *'"success":true'* ]] || echo "SEED $1 -> ${r:0:200}" >&2; echo "$r"; }
csrf; p /admin/change-password '{"newPassword":"Test-Pass-123"}' >/dev/null
rm -f $J; curl -s -o /dev/null -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login; csrf
TOK=$(p /api/admin/v1/node-enrollments '{"validityMinutes":60}' | grep -oE '"token":"[^"]+"' | cut -d'"' -f4)
A=$D/data/agents/nodelux-agent-linux-amd64; $A register --panel $B --key "$TOK" --config $D/agent.json >/dev/null 2>&1
SID=$(grep -oE '"sid": "[a-z0-9]+"' $D/agent.json | cut -d'"' -f4)
(while :; do ${AGENT_SUDO:-} $A run --config $D/agent.json >> $D/agent.log 2>&1; sleep 1; done) &
for n in 香港机 东京机 离线机; do p /admin/servers/add "{\"name\":\"$n\",\"status\":1,\"data\":{\"ssh\":{\"host\":\"127.0.0.9\"}}}" >/dev/null; done
p /admin/groups/add '{"name":"亚太"}' >/dev/null
p /admin/servers/$SID/edit '{"traffic_limit":1000000000000,"traffic_alert_percent":80,"expire_time":1803340799,"data":{"billing":{"price":12,"currency":"USD","cycle":"monthly"}}}' >/dev/null
p /api/admin/monitor/regions '{"name":"国内探测","description":""}' >/dev/null
p /api/admin/monitor/targets '{"name":"上海电信","host":"127.0.0.1","port":18141,"test_type":"tcping","address_family":"auto","mode":"all","auto_assign":"all","node_ids":[],"isp":"telecom","description":""}' >/dev/null
p /api/admin/monitor/targets '{"name":"本机网页","test_type":"http","mode":"all","auto_assign":"all","node_ids":[],"description":"示例","probe_config":{"version":2,"enabled":true,"url":"http://127.0.0.1:18141/","method":"GET","bodyType":"json","expectedStatus":[],"assertion":{"operator":"","value":""},"followRedirects":true,"publicStatusEnabled":true}}' >/dev/null
p /admin/merchants/add '{"name":"示例商家","admin_url":"https://example.com/admin","aff_url":"https://example.com/?aff=1"}' >/dev/null
p /api/admin/v1/stats-share-tokens "{\"sid\":\"$SID\",\"expiresInSec\":86400,\"remark\":\"测试分享\"}" >/dev/null
p /api/admin/scheduled-tasks "{\"type\":\"agent_script\",\"name\":\"脚本任务\",\"enabled\":false,\"cronExpr\":\"0 3 * * *\",\"params\":{\"sid\":\"$SID\",\"script\":\"echo hi\",\"timeoutSec\":30}}" >/dev/null
p /api/admin/v1/notification/email/config '{"enabled":false,"host":"127.0.0.1","port":2525,"secure":false,"auth_user":"","from_name":"","from_address":"a@example.com","default_to":["b@example.com"],"default_cc":[],"default_bcc":[],"rate_limit_per_min":60}' >/dev/null
p /api/admin/v1/notification/webhook/config '{"name":"本地","enabled":true,"url":"http://127.0.0.1:18141/hook","method":"POST","headers":{},"body_template":"{\"t\":\"{{title}}\"}","timeout":5000}' >/dev/null
p /api/admin/v1/notification/alert-rules '{"name":"CPU 测试","type":"stats","scope":{"mode":"all","excludeSids":[]},"signal":{"metric":"cpu"},"condition":{"thresholds":[0]},"suppression":{"consecutiveHits":1},"actions":{"channelMode":"only","channels":["webhook"]}}' >/dev/null
p /admin/ssh_scripts/add '{"id":"","name":"我的脚本","category":"deploy","tags":"a,b","content":"echo ${NAME}","variables":[{"name":"NAME","description":"名字","default":"x"}],"examples":[]}' >/dev/null
p /admin/ssh_scripts/add '{"id":"","name":"查看负载","category":"deploy","tags":"","content":"uptime","variables":[],"examples":[]}' >/dev/null
p /api/admin/personalization '{"personalization":{"assetPreview":{"enabled":true,"guestVisible":true},"themeSettings":{"themes":{"orbit":{"enabled":true}}}}}' >/dev/null
p /api/admin/v1/auth/second-factor/reminder/actions/snooze '{}' >/dev/null   # 提醒弹窗会挡住页面
sleep 75   # 攒一点图表数据
grep -E "panic|level=ERROR" $D/panel.log | head
echo "SID=$SID"
