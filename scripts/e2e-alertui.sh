#!/usr/bin/env bash
# 照着文档配一次 Telegram，再让节点掉线，看告警到底收不收得到：面板（18270）+ 假 Telegram（18271）+ 真探针 + 真浏览器。
set -u
B=http://127.0.0.1:18270
D=/tmp/nlx-aui
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
get()  { curl -s -b $J "$@"; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
csrf() { CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4); }
waitfor(){ for i in $(seq 1 $2); do grep -q "$1" $D/tg.log && return 0; sleep 1; done; return 1; }
N=$B/api/admin/v1/notification
if ! { command -v google-chrome && command -v npm; } >/dev/null; then echo "  跳过：这台机器没有 Chrome"; echo "结果：通过 0，失败 0"; exit 0; fi

stop() { pkill -f "nlx-aui" 2>/dev/null; pkill -f "listen 127.0.0.1:18270" 2>/dev/null; sleep 0.5; }
stop; rm -rf $D; mkdir -p $D/data/agents; touch $D/tg.log; cp /opt/nodelux/data/agents/* $D/data/agents/
cat > $D/tg.py <<'PY'
import http.server, json, sys
class H(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        keys = [k["text"] + "=" + k["url"] for row in body.get("reply_markup", {}).get("inline_keyboard", []) for k in row]
        if self.path.endswith("/sendMessage"): open(sys.argv[1], "a", encoding="utf-8").write(" ".join([body.get("text", "").replace("\n", " ")] + keys) + "\n")
        b = json.dumps({"ok": True, "result": {"message_id": 1}}).encode()
        self.send_response(200); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(("127.0.0.1", 18271), H).serve_forever()
PY
(exec -a nlx-aui-tg python3 $D/tg.py $D/tg.log) &
/opt/nodelux/nodelux-panel serve --listen 127.0.0.1:18270 --data $D/data > $D/panel.log 2>&1 &
STARTED=$(date +%s)
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null; csrf
post -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password >/dev/null
rm -f $J; curl -s -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login >/dev/null; csrf
post -d '{}' $B/api/admin/v1/auth/second-factor/reminder/actions/snooze >/dev/null   # 「建议开启 2FA」的提醒 1.5 秒后弹出来，会挡住要点的按钮
TOK=$(post -d '{"validityMinutes":30}' $B/api/admin/v1/node-enrollments | grep -oE '"token":"[^"]+"' | cut -d'"' -f4)
A=$D/data/agents/nodelux-agent-linux-amd64; $A register --panel $B --key "$TOK" --config $D/agent.json >/dev/null 2>&1
agent(){ (exec -a nlx-aui-agent $A run --config $D/agent.json > $D/agent.log 2>&1) & }
agent; sleep 3
BID=$(get "$N/alert-rules" | J1 "[r['id'] for r in d['data'] if r['name']=='掉线与恢复'][0]")
post -X PUT -d '{"condition":{"events":{"serverOffline":true},"params":{"offlineDelaySec":5}}}' $N/alert-rules/$BID >/dev/null
post -d '{"site":{"url":"https://status.example.com"}}' $B/admin/setting >/dev/null
HERE=$(cd "$(dirname "$0")" && pwd); mkdir -p $D/pw; (cd $D/pw && npm init -y >/dev/null 2>&1; npm i -s playwright-core@1.49 >/dev/null 2>&1)
ui() { R=$(NODE_PATH=$D/pw/node_modules node $HERE/ui-crawl/notify-setup.js $B Test-Pass-123 http://127.0.0.1:18271 $1 2>&1); echo "$R"; }

echo "== 1 第一次配置：填好、点测试，不碰启用开关"
R=$(get $N/telegram/config; get $N/email/config); check "没保存过时，Telegram 和邮件的启用开关默认是开的" '[[ $(grep -o "\"enabled\":true" <<<"$R" | wc -l) == 2 ]]' "$R"
ui first; check "页面上一步步配好" '[[ $R == *全部正常* ]]' "见上面的「不对」"
check "测试消息收到了" 'waitfor 测试通知 5' "$(cat $D/tg.log)"
W=$(( 90 - ($(date +%s) - STARTED) )); [[ $W -gt 0 ]] && sleep $W
pkill -f nlx-aui-agent; check "节点掉线，Telegram 真的收到提醒" 'waitfor "离线" 70' "$(cat $D/tg.log)"
check "通知里的时间写明是北京时间" '[[ $(cat $D/tg.log) == *离线*时间：20*（北京时间）* ]]' "$(cat $D/tg.log)"
R=$(grep 服务器离线通知 $D/tg.log | tail -1); echo "  收到的是：$R"
check "掉线通知带服务器的名字、配置、流量限额和状态" '[[ $R == *"<b>🔴 🔴 🔴 服务器离线通知</b>"*服务器：*配置：*C\ /\ *G*流量限额：不限*状态：已离线* ]]' "$R"
check "下面有打开面板和这台服务器的按钮" '[[ $R == *"进入面板=https://status.example.com "*"服务器详情=https://status.example.com/stats/"* ]]' "$R"

echo "== 2 关掉启用"
ui off; check "页面说清楚告警发不出去" '[[ $R == *全部正常* ]]' "见上面的「不对」"
: > $D/tg.log; agent; sleep 20
check "关掉后确实不发" '[[ ! -s $D/tg.log ]]' "$(cat $D/tg.log)"
R=$(get $N/telegram/config); check "关掉的开关保存住了" '[[ $R == *"\"enabled\":false"* && $R == *"\"hasToken\":true"* ]]' "$R"
check "面板日志没有报错" '! grep -qE "level=ERROR|panic" $D/panel.log' "$(grep -E 'level=ERROR|panic' $D/panel.log | head -3)"
stop; rm -rf $D
echo "结果：通过 $PASS，失败 $FAILN"
[[ $FAILN == 0 ]]
