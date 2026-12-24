#!/usr/bin/env bash
# 接收外部消息端到端测试：独立实例（端口 18164），假 Telegram（18165）作为通知渠道。
set -u
B=http://127.0.0.1:18164
D=/tmp/nlx-inbound
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
csrf() { CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4); }
I=$B/api/admin/v1/notification/inbound
det()  { curl -s -b $J $I/endpoints/$1; }
code() { curl -s -o $D/last -w "%{http_code}" "$@"; }
mark() { M=$(wc -l < $D/tg.log); }
since(){ tail -n +$((M+1)) $D/tg.log; }
waitfor() { for i in $(seq 1 ${2:-40}); do since | grep -q -- "$1" && return 0; sleep 0.25; done; return 1; }
lastmsg() { det $1 | J1 "d['data']['recentMessages'][0]['$2']"; }
sqlx() { python3 -c "import sqlite3,sys; c=sqlite3.connect('$D/data/nodelux.db'); c.execute(sys.argv[1]); c.commit()" "$1"; }

pkill -f "listen :18164" 2>/dev/null; pkill -f "nlx-inb-mock" 2>/dev/null; sleep 0.5
rm -rf $D; mkdir -p $D/data; touch $D/tg.log $D/last
cat > $D/tg.py <<'PY'
import http.server, json, sys
LOG = sys.argv[1]
class H(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        m = self.path.rsplit("/", 1)[-1]
        if m == "sendMessage":
            open(LOG, "a", encoding="utf-8").write("SEND " + body.get("text", "").replace("\n", " ") + "\n")
        res = {"message_id": 1} if m == "sendMessage" else ([] if m == "getUpdates" else True)
        b = json.dumps({"ok": True, "result": res}).encode()
        self.send_response(200); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(("127.0.0.1", 18165), H).serve_forever()
PY
(exec -a nlx-inb-mock python3 $D/tg.py $D/tg.log) &
( /opt/nodelux/nodelux-panel serve --listen :18164 --data $D/data > $D/panel.log 2>&1 & )
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
csrf
CS=$(post -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password | grep -oE "[0-9a-f]{64}")
post -H "X-CSRF-Token: $CS" -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password >/dev/null
curl -s -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login >/dev/null; csrf
post -d '{"enabled":true,"token":"123456:TEST","chatIds":["10001"],"webhook":false,"baseApiUrl":"http://127.0.0.1:18165"}' $B/api/admin/v1/notification/telegram/config >/dev/null
post -d '{"defaultChannels":["telegram"],"doNotDisturb":{"enabled":false,"start":"23:00","end":"08:00","days":[]}}' $B/api/admin/v1/notification/policy >/dev/null
SID=$(post -d '{"name":"备份机","status":1}' $B/admin/servers/add | grep -oE '"sid":"[a-z0-9]+"' | cut -d'"' -f4)
sleep 11  # 等通知引擎建好内置规则
check "准备：管理员登录、Telegram 渠道、一台节点" '[[ -n $CSRF && -n $SID ]]' ""

echo "== 1 入口管理"
RULES=$(curl -s -b $J $B/api/admin/v1/notification/alert-rules)
check "内置规则里有「接收消息」「心跳超时」（默认启用）" '[[ $(echo "$RULES" | J1 "sorted(r[\"name\"] for r in d[\"data\"] if r[\"source_id\"].startswith(\"inbound\") and r[\"enabled\"])") == "['"'"'心跳超时'"'"', '"'"'接收消息'"'"']" ]]' "${RULES:0:300}"
R=$(curl -s -b $J $I/sources)
check "接收类型：通用 JSON、宝塔面板、定时任务" '[[ $R == *通用\ JSON* && $R == *宝塔面板* && $R == *定时任务* ]]' "$R"
check "不认识的类型 → 400" '[[ $(post -d "{\"name\":\"x\",\"kind\":\"webhook\",\"source\":\"zabbix\"}" $I/endpoints) == *INVALID_ENDPOINT* ]]' ""
check "名称不能为空" '[[ $(post -d "{\"name\":\" \",\"kind\":\"webhook\",\"source\":\"json\"}" $I/endpoints) == *INVALID_ENDPOINT* ]]' ""
R=$(post -d '{"name":"数据库备份","kind":"webhook","source":"json"}' $I/endpoints)
EP=$(echo "$R" | J1 'd["data"]["id"]'); ADDR=$(echo "$R" | J1 'd["data"]["address"]')
check "新建通用 JSON 入口：返回专属地址，状态等待首条" '[[ -n $EP && $ADDR == http*/api/inbound/nlxin_* && $R == *"\"status\":\"pending\""* && $R == *"\"enabled\":true"* ]]' "$R"
R=$(curl -s -b $J $I/endpoints)
check "列表里有这个入口，带来源名称和发送渠道" '[[ $R == *数据库备份* && $R == *"\"sourceLabel\":\"通用 JSON\""* && $R == *"\"allowed\":true"* && $R == *telegram* && $R != *nlxin_* ]]' "${R:0:400}"
check "数据库里不存地址明文" '! python3 -c "import sqlite3; c=sqlite3.connect(\"$D/data/nodelux.db\"); print(c.execute(\"SELECT token_hash||token_enc FROM inbound_endpoints\").fetchall())" | grep -q "${ADDR##*/}"' ""

echo "== 2 Webhook 推送"
check "GET → 405" '[[ $(code $ADDR) == 405 ]]' "$(cat $D/last)"
check "地址不对 → 404" '[[ $(code -X POST -d "{}" $B/api/inbound/nlxin_bad) == 404 ]]' ""
mark
C=$(code -X POST -H "Content-Type: application/json" -d '{"title":"数据库备份失败","content":"上传对象存储失败","level":"critical","host":"db1"}' $ADDR)
check "推送一条 → 200 已接收" '[[ $C == 200 && $(cat $D/last) == *delivered* ]]' "$C $(cat $D/last)"
check "按「接收消息」规则发到 Telegram（标题、正文、来源）" 'waitfor "数据库备份失败.*上传对象存储失败.*来源：数据库备份"' "$(since)"
sleep 1; R=$(det $EP) # 状态按实际投递结果显示，等它写进记录
check "入口状态变为正常，记下最近接收时间和条数" '[[ $R == *"\"status\":\"ok\""* && $R == *"\"messageCount\":1"* && $(echo "$R" | J1 "d[\"data\"][\"lastReceivedAt\"] is not None") == True ]]' "${R:0:300}"
check "消息记录：级别、状态、其余字段" '[[ $(echo "$R" | J1 "(lambda m: (m[\"level\"],m[\"status\"],m[\"extra\"]))(d[\"data\"][\"recentMessages\"][0])") == "('"'"'critical'"'"', '"'"'delivered'"'"', {'"'"'host'"'"': '"'"'db1'"'"'})" ]]' "$R"
check "详情里有原文样本" '[[ $R == *sample* && $R == *对象存储* ]]' ""
mark
code -X POST -H "Content-Type: application/json" -d '{"title":"数据库备份失败","content":"上传对象存储失败","level":"critical"}' $ADDR >/dev/null; sleep 2
check "60 秒内同标题同内容 → 合并，不重复发" '[[ $(lastmsg $EP status) == merged && -z $(since) ]]' "$(since)"
C=$(code -X POST -d 'title=表单消息&msg=来自表单' -H "Content-Type: application/x-www-form-urlencoded" $ADDR)
check "支持表单格式；msg 也算正文" '[[ $C == 200 && $(lastmsg $EP summary) == 来自表单 ]]' "$C $(cat $D/last)"
code -X POST -d '{"message":"只有正文","level":"warn"}' $ADDR >/dev/null
check "没标题时标题为「消息」；warn 记为 warning" '[[ $(lastmsg $EP title) == 消息 && $(lastmsg $EP level) == warning ]]' ""
C=$(code -X POST -d '{"foo":1}' $ADDR)
check "没有标题和内容 → 400，记为已拒收" '[[ $C == 400 && $(lastmsg $EP status) == dropped && $(lastmsg $EP statusReason) == invalid_payload ]]' "$C"
C=$(code -X POST -H "Content-Type: application/json" -d 'not json' $ADDR)
check "不是 JSON → 400" '[[ $C == 400 && $(lastmsg $EP statusReason) == invalid_json && $(det $EP) == *not\ json* ]]' "$C"
head -c 70000 /dev/zero | tr '\0' 'a' > $D/big
C=$(code -X POST --data-binary @$D/big $ADDR)
check "超过 64 KB → 413" '[[ $C == 413 ]]' "$C"
LONG=$(python3 -c "print('长'*1500)")
code -X POST -d "{\"title\":\"$LONG\",\"content\":\"$LONG\"}" $ADDR >/dev/null
check "标题截到 200 字、正文截到 1000 字" '[[ $(lastmsg $EP title | wc -m) -le 201 && $(lastmsg $EP summary | wc -m) -le 1001 ]]' ""

echo "== 3 带 key 的告警与恢复"
mark
code -X POST -d '{"title":"磁盘快满","content":"/data 95%","level":"warning","key":"disk-data"}' $ADDR >/dev/null
check "带 key → 告警" 'waitfor "磁盘快满" && [[ $(lastmsg $EP kind) == firing && $(lastmsg $EP bizKey) == disk-data ]]' "$(since)"
mark; code -X POST -d '{"title":"磁盘快满","content":"/data 96%","level":"warning","key":"disk-data"}' $ADDR >/dev/null; sleep 2
check "同 key 未恢复 → 只计次数，不重复发" '[[ $(lastmsg $EP status) == merged && $(lastmsg $EP statusReason) == incident_open && -z $(since) ]]' "$(since)"
mark; code -X POST -d '{"title":"磁盘已恢复","content":"/data 60%","key":"disk-data","status":"resolved"}' $ADDR >/dev/null
check "status=resolved → 发恢复通知" 'waitfor "✅ 磁盘已恢复" && sleep 1 && [[ $(lastmsg $EP kind) == resolved && $(lastmsg $EP status) == delivered ]]' "$(since)"
mark; code -X POST -d '{"title":"磁盘已恢复","key":"disk-data","status":"resolved"}' $ADDR >/dev/null; sleep 2
check "没有对应告警的恢复不发送" '[[ $(lastmsg $EP statusReason) == no_open_incident && -z $(since) ]]' "$(since)"

echo "== 4 宝塔面板"
R=$(post -d '{"name":"宝塔","kind":"webhook","source":"baota"}' $I/endpoints); BT=$(echo "$R" | J1 'd["data"]["id"]'); BA=$(echo "$R" | J1 'd["data"]["address"]')
code -X POST -H "Content-Type: application/json" -d '{"title":"网站到期提醒","msg":"example.com 7 天后到期"}' $BA >/dev/null
check "宝塔：标题含「到期」等词按警告级别" '[[ $(lastmsg $BT level) == warning && $(lastmsg $BT summary) == *example.com* ]]' ""
code -X POST -H "Content-Type: application/json" -d '{"title":"宝塔测试消息","msg":"ok"}' $BA >/dev/null
code -X POST -H "Content-Type: application/json" -d '{"title":"宝塔测试消息","msg":"ok"}' $BA >/dev/null
sleep 1; check "宝塔：其余按普通级别；连续测试消息合并为 1 条" '[[ $(det $BT | J1 "[m[\"status\"] for m in d[\"data\"][\"recentMessages\"]][:2]") == "['"'"'merged'"'"', '"'"'delivered'"'"']" && $(det $BT | J1 "d[\"data\"][\"recentMessages\"][1][\"level\"]") == info ]]' "$(det $BT | head -c 400)"

echo "== 5 停用、重新生成、规则开关、限流、删除"
R=$(post -X PATCH -d '{"enabled":false}' $I/endpoints/$EP)
check "停用入口 → 推送返回 404" '[[ $R == *"\"status\":\"disabled\""* && $(code -X POST -d "{\"title\":\"x\"}" $ADDR) == 404 ]]' "$R"
post -X PATCH -d '{"enabled":true}' $I/endpoints/$EP >/dev/null
check "重新启用 → 恢复接收" '[[ $(code -X POST -d "{\"title\":\"启用后\"}" $ADDR) == 200 ]]' ""
R=$(post -d '{}' $I/endpoints/$EP/actions/regenerate-token); NADDR=$(echo "$R" | J1 'd["data"]["address"]')
check "重新生成地址：旧地址立即失效，新地址可用" '[[ $NADDR != $ADDR && $(code -X POST -d "{\"title\":\"x1\"}" $ADDR) == 404 && $(code -X POST -d "{\"title\":\"新地址\"}" $NADDR) == 200 ]]' "$R"
check "改名" '[[ $(post -X PATCH -d "{\"name\":\"备份告警\"}" $I/endpoints/$EP) == *备份告警* ]]' ""
RID=$(echo "$RULES" | J1 "[r['id'] for r in d['data'] if r['source_id']=='inbound-webhook:builtin'][0]")
post -d '{}' $B/api/admin/v1/notification/alert-rules/$RID/actions/disable >/dev/null; sleep 1
mark; code -X POST -d '{"title":"规则关了"}' $NADDR >/dev/null; sleep 2
check "「接收消息」规则停用 → 仍接收但不发送，列表显示原因" '[[ $(lastmsg $EP statusReason) == BUILTIN_RULE_DISABLED && -z $(since) && $(det $EP) == *"\"reason\":\"BUILTIN_RULE_DISABLED\""* ]]' "$(since)"
post -d '{}' $B/api/admin/v1/notification/alert-rules/$RID/actions/enable >/dev/null
R=$(post -d '{"name":"限流","kind":"webhook","source":"json"}' $I/endpoints); RL=$(echo "$R" | J1 'd["data"]["address"]'); RLID=$(echo "$R" | J1 'd["data"]["id"]')
for i in $(seq 1 60); do curl -s -o /dev/null -X POST -d "{\"title\":\"t$i\"}" $RL; done
check "单入口每分钟 60 次，超过 → 429" '[[ $(code -X POST -d "{\"title\":\"t61\"}" $RL) == 429 ]]' "$(cat $D/last)"
AU=$(curl -s -b $J "$B/api/admin/audit/logs?page=1&pageSize=100")
check "新建、修改、重新生成都记审计" '[[ $AU == *notification_inbound_endpoint_created* && $AU == *notification_inbound_endpoint_updated* && $AU == *notification_inbound_token_regenerated* ]]' ""
curl -s -b $J -X DELETE -H "X-CSRF-Token: $CSRF" $I/endpoints/$RLID >/dev/null
check "删除入口 → 地址作废、记录删除" '[[ $(code -X POST -d "{\"title\":\"x\"}" $RL) == 404 && $(det $RLID) == *NOT_FOUND* && $(python3 -c "import sqlite3; print(sqlite3.connect(\"$D/data/nodelux.db\").execute(\"SELECT COUNT(*) FROM inbound_messages WHERE endpoint_id=?\",(\"$RLID\",)).fetchone()[0])") == 0 ]]' ""

echo "== 6 定时任务心跳"
check "截止时间格式不对 → 400" '[[ $(post -d "{\"name\":\"x\",\"kind\":\"heartbeat\",\"schedule\":{\"type\":\"daily\",\"time\":\"25:00\"},\"graceSec\":900}" $I/endpoints) == *INVALID_ENDPOINT* ]]' ""
HT=$(TZ=Asia/Shanghai date -d '+12 hours' +%H:%M)   # 截止时间离现在 12 小时：正好在截止后的宽限时间里上报，算的是刚过去的这一次，下次截止不会往后挪
R=$(post -d "{\"name\":\"每日备份\",\"kind\":\"heartbeat\",\"sid\":null,\"schedule\":{\"type\":\"daily\",\"time\":\"$HT\"},\"graceSec\":900}" $I/endpoints)
HB=$(echo "$R" | J1 'd["data"]["id"]'); HA=$(echo "$R" | J1 'd["data"]["address"]')
DUE=$(echo "$R" | J1 'd["data"]["dueAt"]')
check "新建心跳入口：给出上报命令，下次截止是 UTC+8 的那个时间" '[[ $R == *"curl -fsS '"'"'http"* && $R == *"\"status\":\"pending\""* && $(python3 -c "import datetime;t=datetime.datetime.fromtimestamp($DUE/1000,datetime.timezone(datetime.timedelta(hours=8)));print(t.strftime(\"%H:%M\"))") == "$HT" ]]' "$R"
check "心跳接受 GET 上报" '[[ $(code $HA) == 200 ]]' "$(cat $D/last)"
R=$(det $HB)
check "上报后状态正常，最近 7 次上报里有记录（按时）" '[[ $R == *"\"status\":\"ok\""* && $(echo "$R" | J1 "[(m[\"kind\"],m[\"statusReason\"]) for m in d[\"data\"][\"recentHeartbeats\"]]") == "[('"'"'heartbeat'"'"', '"'"'ontime'"'"')]" ]]' "$R"
check "上报后，下次截止顺延一天" '[[ $(det $HB | J1 "d[\"data\"][\"dueAt\"]") -gt $DUE ]]' ""
check "其他请求方法 → 405" '[[ $(code -X PUT $HA) == 405 ]]' ""
NOW=$(date +%s%3N)
sqlx "UPDATE inbound_endpoints SET due_at=$((NOW-1200000)) WHERE id='$HB'"
mark
check "超过截止 + 宽限没上报 → 发 1 条超时告警" 'waitfor "定时任务超时未上报：每日备份" 80 && [[ $(det $HB) == *"\"status\":\"missed\""* ]]' "$(since) $(det $HB | head -c 300)"
sleep 11
check "超时告警只发一次" '[[ $(since | grep -c 定时任务超时未上报) == 1 ]]' "$(since)"
mark; code -X POST $HA >/dev/null
check "下次上报 → 发恢复通知，状态回到正常" 'waitfor "定时任务恢复上报：每日备份" && [[ $(det $HB) == *"\"status\":\"ok\""* ]]' "$(since)"
R=$(det $HB)
check "记录里有超时和恢复" '[[ $(echo "$R" | J1 "[m[\"kind\"] for m in d[\"data\"][\"recentMessages\"]]") == "['"'"'recovered'"'"', '"'"'missed'"'"']" && $(echo "$R" | J1 "d[\"data\"][\"recentHeartbeats\"][0][\"statusReason\"]") == late ]]' "$R"
R=$(post -X PATCH -d '{"name":"每小时同步","sid":null,"schedule":{"type":"interval","everySec":3600},"graceSec":600}' $I/endpoints/$HB)
check "改成每隔 1 小时：从现在起算下一个截止" '[[ $(echo "$R" | J1 "abs(d[\"data\"][\"dueAt\"]/1000 - __import__(\"time\").time() - 3600) < 60") == True && $R == *"\"graceSec\":600"* ]]' "$R"
R=$(post -d "{\"name\":\"关联节点\",\"kind\":\"heartbeat\",\"sid\":\"$SID\",\"schedule\":{\"type\":\"interval\",\"everySec\":3600},\"graceSec\":900}" $I/endpoints)
HB2=$(echo "$R" | J1 'd["data"]["id"]')
sqlx "UPDATE inbound_endpoints SET due_at=$((NOW-1200000)) WHERE id='$HB2'"
mark; sleep 12
R=$(det $HB2)
check "关联服务器状态未知 → 暂缓判定，不报超时" '[[ $R == *"\"status\":\"paused\""* && $R == *"\"hbState\":\"waiting\""* && -z $(since | grep 关联节点) ]]' "$R"
check "关联的服务器不存在 → 400" '[[ $(post -X PATCH -d "{\"sid\":\"nosuch\"}" $I/endpoints/$HB2) == *INVALID_ENDPOINT* ]]' ""
check "日志里没有入口地址令牌" '! grep -q "nlxin_" $D/panel.log' ""

pkill -f "listen :18164" 2>/dev/null; pkill -f "nlx-inb-mock" 2>/dev/null
echo
echo "结果：通过 $PASS，失败 $FAILN"
[[ $FAILN == 0 ]]
