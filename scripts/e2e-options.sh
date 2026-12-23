#!/usr/bin/env bash
# 后台开关和选项是否真的起作用：独立实例（端口 18130），本机 Webhook 接收器（端口 18131）。
set -u
B=http://127.0.0.1:18130
D=/tmp/nlx-opt
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: ${3:0:400}"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
get()  { curl -s -b $J "$@"; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)" 2>/dev/null; }
waitfor(){ for i in $(seq 1 $2); do grep -q "$1" $D/hook.log 2>/dev/null && return 0; sleep 1; done; return 1; }

pkill -f "listen :18130" 2>/dev/null; pkill -f "nlx-opt" 2>/dev/null; sleep 1
rm -rf $D; mkdir -p $D/data/agents; cp /opt/nodelux/data/agents/* $D/data/agents/
/opt/nodelux/nodelux-panel serve --listen :18130 --data $D/data > $D/panel.log 2>&1 &
cat > $D/hook.py <<'PY'
import http.server,sys
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        b=self.rfile.read(int(self.headers.get('Content-Length',0)))
        open(sys.argv[1],'ab').write(b+b'\n'); self.send_response(200); self.end_headers()
    def log_message(self,*a): pass
http.server.HTTPServer(('127.0.0.1',18131),H).serve_forever()
PY
(exec -a nlx-opt-hook python3 $D/hook.py $D/hook.log) &
sleep 2
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
CSRF=$(get $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
TOK=$(post -d '{"validityMinutes":30}' $B/api/admin/v1/node-enrollments | grep -oE '"token":"[^"]+"' | cut -d'"' -f4)
A=$D/data/agents/nodelux-agent-linux-amd64
$A register --panel $B --key "$TOK" --config $D/agent.json >/dev/null 2>&1; SA=$(grep -oE '"sid": "[a-z0-9]+"' $D/agent.json | cut -d'"' -f4)
# 切换上报地址后探针会退出，由服务管理器拉起；这里用循环代替
(while :; do (exec -a nlx-opt-agent $A run --config $D/agent.json >> $D/agent.log 2>&1); sleep 1; [[ -d $D && ! -e $D/stop ]] || break; done) &
sleep 5
N=$B/api/admin/v1/notification
check "准备好面板和探针" '[[ -n $CSRF && -n $SA ]]' "$SA $(tail -3 $D/agent.log)"

echo "== 1 流量周期预览"
prev(){ post -d "$1" $B/admin/servers/$SA/traffic-preview; }
R1=$(prev '{"resetDay":1,"resetMinute":0,"traffic_cycle":"monthly","traffic_cycle_source":"independent"}'); R2=$(prev '{"resetDay":1,"resetMinute":600,"traffic_cycle":"monthly","traffic_cycle_source":"independent"}')
check "预览用的是表单里的新值" '[[ $R1 == *success*true* && $R1 != "$R2" ]]' "$R1 / $R2"

echo "== 2 轮换密钥与上报间隔"
R=$(post -d '{}' $B/admin/servers/$SA/rotate-api-key); check "生成新的通信密钥" '[[ $(echo "$R" | grep -oE "[0-9a-f]{48}" | wc -l) -ge 1 ]]' "$R"
R=$(post -d '{"data":{"agentConfig":{"reportInterval":99}}}' $B/admin/servers/$SA/edit); check "超范围的上报间隔被拒" '[[ $R == *"1 到 60"* ]]' "$R"
R=$(post -d '{"data":{"agentConfig":{"reportInterval":5}}}' $B/admin/servers/$SA/edit); check "单台设置上报间隔" '[[ $R == *success*true* ]]' "$R"
sleep 12; R=$(get $B/ | grep -oE '"sampleIntervalMs":[0-9]+' | head -1 | cut -d: -f2); check "探针改为每 5 秒上报" '[[ $R == 5000 ]]' "$R"

echo "== 3 切换上报地址"
SW=$B/api/admin/servers/$SA/report-server-rollout
R=$(post -d '{"reportServer":"ftp://x"}' $SW/preflight); check "地址格式不对被拒" '[[ $R == *INVALID_URL* ]]' "$R"
R=$(post -d '{"reportServer":"http://127.0.0.1:1"}' $SW/commit); check "下发连不上的地址" '[[ $R == *'"'"'"delivered":true'"'"'* ]]' "$R"
sleep 12; check "连不上时探针保留原地址" 'grep -q "127.0.0.1:18130" $D/agent.json' "$(grep panel $D/agent.json)"
R=$(get $B/api/admin/v1/servers/overview); check "服务器列表里写明没切成和原因" '[[ $R == *'"'"'"status":"failed"'"'"'* && $R == *连不上新地址* ]]' "$(echo "$R" | grep -o '"reportSwitch":.*' | head -c 300)"
R=$(post -d '{"reportServer":"http://localhost:18130"}' $SW/commit); check "下发能连上的新地址" '[[ $R == *'"'"'"delivered":true'"'"'* ]]' "$R"
for i in $(seq 1 25); do grep -q "localhost:18130" $D/agent.json && break; sleep 1; done
check "探针切到新地址" 'grep -q "localhost:18130" $D/agent.json' "$(grep panel $D/agent.json; tail -3 $D/agent.log)"
sleep 6; R=$(tail -40 $D/panel.log); check "在新地址重新连上" '[[ $R == *节点已切换上报地址* ]]' "$R"
R=$(get $B/api/admin/v1/servers/overview); check "切完后列表里的提示消失" '[[ $R == *'"'"'"reportSwitch":null'"'"'* && $R != *连不上新地址* ]]' "$(echo "$R" | grep -o '"reportSwitch":.*' | head -c 300)"

echo "== 4 通知内容、渠道与系统提醒"
R=$(get $N/alert-rules/message-catalog); check "自定义内容目录" '[[ $R == *stats-cpu* && $R == *service-status* && $R == *mtr-route-change* && $R == *builtin:node-status* ]]' "$R"
R=$(get "$N/alert-rules?limit=200"); check "有系统提醒规则" '[[ $R == *system-notice* && $R == *storageCapacity* ]]' "$R"
post -d '{"name":"本地","enabled":true,"url":"http://127.0.0.1:18131/","method":"POST","headers":{"Content-Type":"application/json"},"body_template":"{\"t\":\"{{title}}\",\"m\":\"{{message}}\"}","timeout":5000,"retry_count":1,"rate_limit":100}' $N/webhook/config >/dev/null
post -d '{"defaultChannels":[],"sourceDisplay":"none","doNotDisturb":{"enabled":false,"start":"23:00","end":"08:00","days":[]}}' $N/policy >/dev/null
rule(){ post -d "{\"name\":\"$1\",\"type\":\"stats\",\"scope\":{\"mode\":\"$2\",\"sids\":[\"$SA\"],\"excludeSids\":[]},\"signal\":{\"metric\":\"$3\"},\"condition\":$4,\"suppression\":{\"consecutiveHits\":1},\"actions\":$5}" $N/alert-rules; }
R=$(rule 内存 all mem '{"thresholds":[0]}' '{"channelMode":"add","channels":["webhook"],"message":{"triggered":{"icon":"📌","title":"自定义标题 {{服务器}}","body":"{{metric}} 到了 {{当前值}}"}}}')
check "「加发」和自定义内容保存下来" '[[ $R == *'"'"'"channelMode":"add"'"'"'* && $R == *自定义标题* ]]' "$R"
check "发出去的是自定义内容" 'waitfor "📌 自定义标题" 40 && grep -q "内存 到了" $D/hook.log' "$(tail -2 $D/hook.log)"
R=$(rule 太长 all mem '{"thresholds":[0]}' "{\"message\":{\"triggered\":{\"title\":\"$(printf 'x%.0s' $(seq 1 90))\"}}}"); check "过长的内容被拒" '[[ $R == *INVALID_RULE* || $R == *太长* ]]' "$R"
rule 全部硬盘 all disk '{"thresholds":[0]}' '{"channelMode":"only","channels":["webhook"]}' >/dev/null
check "硬盘按盘通知并写明挂载点" 'waitfor "硬盘（/" 40' "$(tail -2 $D/hook.log)"
C0=$(grep -c "CPU达到" $D/hook.log); rule 全部CPU all cpu '{"thresholds":[0]}' '{"channelMode":"only","channels":["webhook"]}' >/dev/null
R=$(rule 单台CPU sids cpu '{"thresholds":[0]}' '{"channelMode":"only","channels":["webhook"]}'); sleep 25
C1=$(grep -c "CPU达到" $D/hook.log); check "指定服务器的规则接管，不重复通知" '[[ $((C1-C0)) -le 2 && $((C1-C0)) -ge 1 ]]' "$C0 $C1"

echo "== 5 图表标记与时间轴"
R=$(get "$B/api/stats/$SA/chart-events?range=24h"); check "图表上有告警标记" '[[ $(echo "$R" | J1 "len(d[\"data\"][\"alerts\"])") -ge 1 && $R == *threshold* ]]' "$R"
R=$(curl -s "$B/api/stats/$SA/chart-events?range=24h"); check "访客看不到告警标记" '[[ $(echo "$R" | J1 "len(d[\"data\"][\"alerts\"])") == 0 ]]' "$R"
for r in 7d:event 30d:day 90d:day; do R=$(get "$B/api/admin/v1/dashboard/timeline?view=lanes&range=${r%:*}&resolution=auto"); check "在线状态 ${r%:*}" '[[ $(echo "$R" | J1 "d[\"data\"][\"resolution\"]") == ${r#*:} && $(echo "$R" | J1 "d[\"data\"][\"summary\"][\"totalHosts\"]") == 1 ]]' "$R"; done

echo "== 6 前台导航"
pers(){ post -d "{\"personalization\":{\"navigation\":$1}}" $B/api/admin/personalization; }
home(){ curl -s $B/ | grep -oE '"navigation":\{.*' | head -c 3000; }
check "默认不显示服务状态" '[[ $(home) != */service-status* && $(home) == */network-quality* ]]' "$(home)"
R=$(post -X PUT -d '{"service_status_show_in_home_nav":true}' $B/api/admin/monitor/status-page-settings); check "监控设置里打开状态页入口" '[[ $R == *'"'"'nav":true'"'"'* && $(home) == */service-status* ]]' "$R"
pers '{"scrollBehavior":"scroll","public":{"order":["link:a","service-status","network-quality"],"links":[{"id":"link:a","text":"我的博客","url":"https://example.com/","icon":"link","newWindow":true,"visibility":"all"}]}}' >/dev/null
H=$(curl -s $B/); check "自定义链接和顺序" '[[ $(echo "$H" | grep -bo "我的博客" | head -1 | cut -d: -f1) -lt $(echo "$H" | grep -bo "\"网络质量\"" | head -1 | cut -d: -f1) ]]' "$(home)"
check "滚动方式" '[[ $H == *'"'"'"scroll":"scroll"'"'"'* ]]' ""
pers '{"public":{"items":{"network-quality":"admin","service-status":"admin"}}}' >/dev/null
R=$(curl -s $B/api/network-quality/overview); C=$(curl -s -o /dev/null -w %{http_code} $B/network-quality); C2=$(curl -s -o /dev/null -w %{http_code} $B/api/service-status)
check "设为仅管理员后访客打不开" '[[ $R == *NAV_ADMIN_ONLY* && $C == 302 && $C2 == 403 ]]' "$R $C $C2"
C=$(get -o /dev/null -w %{http_code} $B/network-quality); check "管理员照常能打开" '[[ $C == 200 ]]' "$C"
check "访客页面不影响首页" '[[ $(curl -s -o /dev/null -w %{http_code} $B/) == 200 ]]' ""
nav(){ post -X PUT -d "{\"service_status_show_in_home_nav\":$1}" $B/api/admin/monitor/status-page-settings; }
R=$(nav true); R2=$(nav false); C=$(curl -s -o /dev/null -w %{http_code} $B/api/service-status)
check "状态页入口打开再关掉，恢复成原来的仅管理员" '[[ $R == *'"'"'nav_mode":"all"'"'"'* && $R2 == *'"'"'nav_mode":"admin"'"'"'* && $C == 403 ]]' "$R $R2 $C"

echo "== 7 三网回程线路"
NOW=$(date +%s)
sqlite3 $D/data/nodelux.db "INSERT INTO mtr_snapshots(id,sid,target_key,target_host,label,family,trigger_type,schedule_id,address,reached,endpoint_avg,endpoint_loss,route_hash,hops,created_at) VALUES('x1','$SA','sch:1','1.1.1.1','上海电信','auto','schedule','1','1.1.1.1',1,10,0,'h','[{\"hop\":1,\"host\":\"202.97.1.1\",\"asn\":\"AS4134\"}]',$NOW),('x2','$SA','sch:2','1.1.1.2','北京电信','auto','schedule','2','1.1.1.2',1,10,0,'h','[{\"hop\":1,\"host\":\"59.43.1.1\",\"asn\":\"AS4809\"}]',$((NOW-60)))"
sleep 61
isp(){ get "$B/api/admin/servers/$SA/isp-targets"; }
R=$(isp); check "多条线路自动选最好的" '[[ $R == *auto-best* && $(echo "$R" | J1 "d[\"data\"][\"routeEffective\"][\"telecom\"][\"label\"]") == "CN2 GIA" ]]' "$R"

echo "== 8 数据库下载提醒"
post -d '{"defaultChannels":["webhook"]}' $N/policy >/dev/null
R=$(get $B/admin/db/backup.gz); check "太久没验证身份时要重新验证" '[[ $R == *REAUTH_REQUIRED* ]]' "${R:0:200}"
post -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password >/dev/null
rm -f $J; curl -s -o /dev/null -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login; CSRF=$(get $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
post -d '{"secret":"Test-Pass-123"}' $B/api/admin/v1/auth/reauth >/dev/null
C=$(get -o $D/dl.gz -w %{http_code} $B/admin/db/backup.gz); check "验证身份后可以下载" '[[ $C == 200 && $(gzip -t $D/dl.gz && echo ok) == ok ]]' "$C"
check "下载数据库会发安全通知" 'waitfor 数据库已被下载 15' "$(tail -1 $D/hook.log)"

echo "== 9 金额可见范围"
post -d '{"data":{"billing":{"price":88,"currency":"USD","cycle":"monthly","purchasePremium":{"amount":66,"currency":"CNY"}}}}' $B/admin/servers/$SA/edit >/dev/null
ap(){ post -d "{\"personalization\":{\"assetPreview\":$1}}" $B/api/admin/personalization >/dev/null; }
guest(){ curl -s $B/api/servers/billing; curl -s $B/api/stats/$SA/detail; }
R=$(get $B/api/stats/$SA/detail); check "节点详情页有价格和收机溢价（管理员）" '[[ $R == *'"'"'"price":88'"'"'* && $R == *purchasePremium* ]]' "$R"
ap '{"enabled":true,"guestVisible":false,"premiumGuestVisible":true}'; R=$(guest); check "不公开时访客看不到金额" '[[ $R != *'"'"'"price":88'"'"'* && $R != *purchasePremium* ]]' "$R"
ap '{"enabled":true,"guestVisible":true,"premiumGuestVisible":false}'; R=$(guest); check "公开金额后访客看得到价格、看不到溢价" '[[ $(echo "$R" | grep -o "\"price\":88" | wc -l) -ge 1 && $R != *purchasePremium* ]]' "$R"
ap '{"enabled":true,"guestVisible":true,"premiumGuestVisible":true}'; R=$(guest); check "再公开收机溢价" '[[ $R == *purchasePremium* ]]' "$R"
R=$(get $B/api/admin/v1/security/context); check "开关状态读得回来" '[[ $(echo "$R" | J1 "d[\"data\"][\"guestVisible\"][\"purchasePremium\"]") == True ]]' "$R"
ap '{"enabled":false,"guestVisible":true,"premiumGuestVisible":true}'; R=$(guest); check "资产预览关掉后访客看不到金额" '[[ $R != *'"'"'"price":88'"'"'* ]]' "$R"

echo "== 10 通知日志设置"
R=$(get $N/logs/mode); check "默认只记摘要" '[[ $(echo "$R" | J1 "d[\"data\"][\"email\"][\"mode\"]+d[\"data\"][\"webhook\"][\"mode\"]") == summarysummary ]]' "$R"
R=$(post -d '{"channel":"webhook","mode":"full","ttlSeconds":600}' $N/logs/mode); check "只给 Webhook 开全文" '[[ $(echo "$R" | J1 "d[\"data\"][\"email\"][\"mode\"]+d[\"data\"][\"webhook\"][\"mode\"]") == summaryfull ]]' "$R"
get -o /dev/null $B/admin/db/backup.gz; for i in $(seq 1 15); do grep -q "通知全文" $D/panel.log && break; sleep 1; done
check "全文写进面板日志" 'grep "通知全文" $D/panel.log | grep -q body=' "$(tail -3 $D/panel.log)"

echo "== 11 Agent 能力检测"
R=$(post -d '{}' $B/admin/servers/$SA/capabilities); check "正常的探针：上报、Ping、TCPing 都可用" '[[ $(echo "$R" | J1 "[(d.get(\"data\") or d)[k][\"available\"] for k in (\"stat\",\"ping\",\"tcping\")]") == "[True, True, True]" ]]' "$R"
SO=$(post -d '{"name":"没接探针","status":1,"data":{}}' $B/admin/servers/add | grep -oE '"sid":"[a-z0-9]+"' | head -1 | cut -d'"' -f4)
R=$(post -d '{}' $B/admin/servers/$SO/capabilities); check "没接探针的节点：说明探针不在线" '[[ $R == *探针不在线* ]]' "$SO $R"

echo "== 12 关闭动态登录入口"
/opt/nodelux/nodelux-panel login-path --data $D/data random >/dev/null
post -d '{"allowRandomize":false}' $B/admin/login-path/config >/dev/null
R=$(post -d '{"newPath":"/login","reason":"disabled"}' $B/admin/login-path); check "关闭不再报错" '[[ $R == *success*true* && $R == *'"'"'"currentPath":"/login"'"'"'* ]]' "$R"

echo "== 13 统计数字是真的"
R=$(get $B/api/admin/security/stats); check "今日登录次数" '[[ $(echo "$R" | J1 "d[\"todayLogins\"]") -ge 1 ]]' "$R"
curl -s -o /dev/null -H "Content-Type: application/json" -d '{"originalPassword":"wrong-pass"}' $B/login
R=$(get $B/api/admin/security/stats); check "登录失败次数" '[[ $(echo "$R" | J1 "d[\"failedAttempts\"]") -ge 1 ]]' "$R"
R=$(get $B/api/admin/nodes/stats); [[ $R == *abnormal* ]] || R=$(get $B/admin/dashboard); check "控制台「异常」数是正在告警的节点" '[[ $(echo "$R" | grep -oE "\"abnormal\":[0-9]+" | head -1) == "\"abnormal\":1" ]]' "$(echo "$R" | grep -oE "\"abnormal\":[0-9]+" | head -1)"
echo "== 14 单台节点的三网锁定和线路名称"
isp(){ post -X PUT -d "$1" $B/api/admin/servers/$SA/isp-targets; }
line(){ post -d "{\"name\":\"$1\",\"host\":\"127.0.0.1\",\"port\":$2,\"test_type\":\"tcping\",\"address_family\":\"auto\",\"mode\":\"all\",\"node_ids\":[],\"isp\":\"$3\",\"description\":\"\"}" $B/api/admin/monitor/targets | J1 "d[\"data\"][\"id\"]"; }   # 锁定的线路要真的在测，不然不算锁定
T1=$(line 锁定电信 18133 telecom); T2=$(line 锁定联通 18134 unicom)
isp "{\"telecom\":[\"$T1\"]}" >/dev/null; isp "{\"unicom\":[\"$T2\"]}" >/dev/null; isp '{"routes":{"telecom":"测试线路"}}' >/dev/null; isp '{"routes":{"mobile":"CMI"}}' >/dev/null
R=$(get $B/api/admin/servers/$SA/isp-targets); check "逐个改运营商，互不覆盖" '[[ -n $T1 && -n $T2 && $(echo "$R" | J1 "[d[\"data\"][\"overrides\"][\"telecom\"],d[\"data\"][\"overrides\"][\"unicom\"],d[\"data\"][\"routeOverrides\"][\"telecom\"],d[\"data\"][\"routeOverrides\"][\"mobile\"]]") == *$T1*$T2*测试线路*CMI* ]]' "$T1 $T2 $R"
isp '{"telecom":[],"unicom":[],"mobile":[]}' >/dev/null; isp '{"routes":{"telecom":null}}' >/dev/null
R=$(get $B/api/admin/servers/$SA/isp-targets); check "恢复跟随全站 / 自动识别" '[[ $(echo "$R" | J1 "sum(map(len,d[\"data\"][\"overrides\"].values()))") == 0 && $R != *测试线路* && $R == *CMI* ]]' "$R"
G=$B/api/admin/monitor/isp-display-targets; post -X PUT -d '{"telecom":["g1"]}' $G >/dev/null; post -X PUT -d '{"mobile":["g2"]}' $G >/dev/null
R=$(get $G); check "全站三网展示目标" '[[ $(echo "$R" | J1 "[d[\"data\"][\"global\"][\"telecom\"],d[\"data\"][\"global\"][\"mobile\"]]") == *g1*g2* ]]' "${R:0:300}"
H=$(get $B/api/stats/$SA/detail | grep -oE '"hostname":"[^"]+"' | head -1); R=$(curl -s $B/api/stats/$SA/detail; curl -s $B/api/stats)
check "主机名只有管理员看得到" '[[ -n "$H" && $R != *'"'"'"hostname":"'"'"'* ]]' "$H"

check "面板没有报错" '! grep -E "panic|level=ERROR" $D/panel.log' "$(grep -E "panic|level=ERROR" $D/panel.log | head -3)"

touch $D/stop; pkill -f "nlx-opt-agent"; pkill -f "nlx-opt-hook"; pkill -f "listen :18130"
echo "结果：通过 $PASS，失败 $FAILN"
