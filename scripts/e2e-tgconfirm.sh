#!/usr/bin/env bash
# Telegram 一键确认登录端到端测试：独立实例（端口 18124），假 Telegram 接口（端口 18125，支持按钮点击）。
set -u
B=http://127.0.0.1:18124
D=/tmp/nlx-tgc
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
csrf() { CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4); }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
lastcode() { sleep ${1:-1}; grep -oE '验证码：?[0-9]{6}' $D/tg.log | tail -1 | grep -oE '[0-9]{6}'; }
nonce()    { grep -oE 'nlx2fa:ok:[0-9a-f]+' $D/tg.log | tail -1 | cut -d: -f3; }
click()    { curl -s -d "{\"chat\":$1,\"data\":\"$2\"}" http://127.0.0.1:18125/_click >/dev/null; }
# 新浏览器登录：输入密码 → 拿到两步验证临时凭证
login()    { rm -f $D/jar2; curl -s -c $D/jar2 -b $D/jar2 -H "Content-Type: application/json" -A "TestBrowser/1.0" -d '{"originalPassword":"Test-Pass-123"}' $B/login; }
status()   { curl -s -c $D/jar2 -b $D/jar2 -H "Content-Type: application/json" -d "{\"tempToken\":\"$1\",\"rememberDevice\":false}" $B/verify-2fa/status; }
waitst()   { for i in $(seq 1 12); do R=$(status $1); [[ $R == *pending* ]] || { echo "$R"; return; }; sleep 0.5; done; echo "$R"; }

pkill -f "listen :18124" 2>/dev/null; pkill -f "nlx-tgc-mock" 2>/dev/null; sleep 0.5
rm -rf $D; mkdir -p $D/data
cat > $D/tg.py <<'PY'
import http.server, json, sys, threading, time
LOG = sys.argv[1]; lock = threading.Lock(); queue = []; uid = [100]; mid = [0]
def log(s):
    with lock: open(LOG, "a", encoding="utf-8").write(s.replace("\n", " ") + "\n")
class H(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def reply(self, obj):
        b = json.dumps(obj).encode()
        self.send_response(200); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        m = self.path.rsplit("/", 1)[-1]
        if m == "_click":  # 测试控制：模拟用户点按钮
            with lock:
                uid[0] += 1
                queue.append({"update_id": uid[0], "callback_query": {"id": "cb%d" % uid[0], "data": body["data"], "from": {"id": body["chat"]},
                    "message": {"message_id": 1, "text": "原消息", "chat": {"id": body["chat"]}}}})
            return self.reply({"ok": True})
        if m == "sendMessage":
            mid[0] += 1
            log("SEND " + body.get("text", "") + " MARKUP " + json.dumps(body.get("reply_markup", {}), ensure_ascii=False))
            return self.reply({"ok": True, "result": {"message_id": mid[0]}})
        if m == "getUpdates":
            off = body.get("offset", 0); end = time.time() + min(body.get("timeout", 0), 3)
            while True:
                with lock:
                    if off == -1: res = queue[-1:]
                    else: res = [u for u in queue if u["update_id"] >= off]
                if res or time.time() >= end: break
                time.sleep(0.1)
            return self.reply({"ok": True, "result": res})
        log(m.upper() + " " + json.dumps(body, ensure_ascii=False))
        return self.reply({"ok": True, "result": True})
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(("127.0.0.1", 18125), H).serve_forever()
PY
(exec -a nlx-tgc-mock python3 $D/tg.py $D/tg.log) &
( /opt/nodelux/nodelux-panel serve --listen :18124 --data $D/data > $D/panel.log 2>&1 & )
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
csrf
CS=$(post -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password | grep -oE "[0-9a-f]{64}")
post -H "X-CSRF-Token: $CS" -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password >/dev/null
curl -s -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login >/dev/null; csrf
post -d '{"enabled":true,"token":"123456:TEST","chatIds":["10001"],"webhook":false,"baseApiUrl":"http://127.0.0.1:18125"}' $B/api/admin/v1/notification/telegram/config >/dev/null
post -d '{"secret":"Test-Pass-123"}' $B/api/admin/v1/auth/reauth >/dev/null
post -d '{}' $B/api/admin/v1/auth/second-factor/telegram/actions/start-enable >/dev/null; C=$(lastcode 1)
R=$(post -d "{\"code\":\"$C\"}" $B/api/admin/v1/auth/second-factor/telegram/actions/confirm-enable)
check "准备：开启 Telegram 两步验证" '[[ $R == *success\":true* ]]' "$R"

echo "== 1 确认消息"
R=$(login); TT=$(echo "$R" | J1 'd["data"]["tempToken"]')
check "输入密码后要求两步验证，方式含 Telegram" '[[ $R == *requireTwoFactor* && $R == *telegram* && -n $TT ]]' "$R"
sleep 1; L=$(grep SEND $D/tg.log | tail -1)
check "消息带「是我 / 不是我」按钮和验证码" '[[ $L == *"✅ 是我"* && $L == *"❌ 不是我"* && $L == *nlx2fa:ok:* && $L == *验证码* ]]' "${L:0:300}"
check "消息里显示登录 IP 和浏览器" '[[ $L == *127.0.0.1* && $L == *TestBrowser/1.0* ]]' "${L:0:300}"
check "消息里的时间是北京时间，也写明了" '[[ $L == *"时间：$(TZ=Asia/Shanghai date +%Y-%m-%d) "*"（北京时间）"* ]]' "${L:0:300}"
check "登录页轮询：等待中，已发送" '[[ $(status $TT) == *pending* && $(status $TT) == *"\"sent\":true"* ]]' "$(status $TT)"
check "登录页是新版（会轮询等待「是我」确认）" '[[ $(curl -s $B/login) == *'"'"'"page":"login"'"'"'* && $(grep -rl "verify-2fa/status" /opt/nodelux-src/web/dist/_nlx/next/) ]]' ""

echo "== 2 点「是我」"
N=$(nonce); click 999 "nlx2fa:ok:$N"; sleep 4
check "别的聊天点按钮 → 无权限，不会登录" '[[ $(grep ANSWERCALLBACKQUERY $D/tg.log | tail -1) == *没有权限* && $(status $TT) == *pending* ]]' "$(tail -2 $D/tg.log)"
click 10001 "nlx2fa:ok:ffffffffffffffffffffffff"; sleep 4
check "伪造的按钮编号 → 已过期或已处理" '[[ $(grep ANSWERCALLBACKQUERY $D/tg.log | tail -1) == *已过期或已处理* && $(status $TT) == *pending* ]]' "$(tail -2 $D/tg.log)"
click 10001 "nlx2fa:ok:$N"; R=$(waitst $TT)
check "点「是我」→ 登录页自动登录成功" '[[ $R == *"\"accessToken\":\"cookie\""* && $(curl -s -o /dev/null -w "%{http_code}" -b $D/jar2 $B/admin/servers) == 200 ]]' "$R"
for i in $(seq 1 20); do [[ $(grep EDITMESSAGETEXT $D/tg.log | tail -1) == *已确认登录* ]] && break; sleep 0.5; done   # 面板先放行登录，再改这条消息
check "Telegram 里提示已确认，按钮被去掉" '[[ $(grep ANSWERCALLBACKQUERY $D/tg.log | tail -1) == *已确认* && $(grep EDITMESSAGETEXT $D/tg.log | tail -1) == *已确认登录* && $(grep EDITMESSAGETEXT $D/tg.log | tail -1) == *"\"inline_keyboard\": []"* ]]' "$(tail -2 $D/tg.log)"
check "同一个临时凭证不能再用" '[[ $(status $TT) == *expired* ]]' "$(status $TT)"

echo "== 3 点「不是我」"
R=$(login); TT=$(echo "$R" | J1 'd["data"]["tempToken"]'); sleep 1; N=$(nonce); C=$(lastcode 0)
click 10001 "nlx2fa:no:$N"; R=$(waitst $TT)
check "点「不是我」→ 登录页提示被拒绝" '[[ $R == *denied* ]]' "$R"
R=$(curl -s -b $D/jar2 -H "Content-Type: application/json" -d "{\"tempToken\":\"$TT\",\"code\":\"$C\"}" $B/verify-2fa)
check "拒绝后验证码也作废" '[[ $R == *"\"success\":false"* ]]' "$R"
AL=$(curl -s -b $J "$B/api/admin/audit/logs?page=1&pageSize=100")
check "确认和拒绝都记审计日志" '[[ $AL == *telegram_login_confirm* && $AL == *telegram_login_denied* ]]' "${AL:0:300}"

echo "== 4 验证码登录照常可用"
R=$(login); TT=$(echo "$R" | J1 'd["data"]["tempToken"]'); sleep 1; N=$(nonce); C=$(lastcode 0)
R=$(curl -s -c $D/jar2 -b $D/jar2 -H "Content-Type: application/json" -d "{\"tempToken\":\"$TT\",\"code\":\"$C\"}" $B/verify-2fa)
check "输入验证码登录" '[[ $R == *accessToken* ]]' "$R"
click 10001 "nlx2fa:ok:$N"; sleep 4
check "已用验证码登录后，再点按钮无效" '[[ $(grep ANSWERCALLBACKQUERY $D/tg.log | tail -1) == *已过期或已处理* ]]' "$(tail -1 $D/tg.log)"
R=$(login); TT=$(echo "$R" | J1 'd["data"]["tempToken"]'); sleep 1; N1=$(nonce)
sleep 30; curl -s -b $D/jar2 -H "Content-Type: application/json" -d "{\"tempToken\":\"$TT\",\"channel\":\"telegram\"}" $B/verify-2fa/send >/dev/null; sleep 1; N2=$(nonce)
click 10001 "nlx2fa:ok:$N1"; sleep 4
check "重新发送后旧按钮作废" '[[ $N1 != $N2 && $(status $TT) == *pending* ]]' "$N1 $N2"
click 10001 "nlx2fa:ok:$N2"; R=$(waitst $TT)
check "新按钮有效" '[[ $R == *accessToken* ]]' "$R"

pkill -f "listen :18124" 2>/dev/null; pkill -f "nlx-tgc-mock" 2>/dev/null
rm -rf $D
echo "结果：通过 $PASS，失败 $FAILN"
