#!/usr/bin/env bash
# Nodelux Telegram / 邮件两步验证端到端测试：独立实例（端口 18095），假 Telegram 接口（端口 18096）。
set -u
B=http://127.0.0.1:18095
D=/tmp/nlx-2fa
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
csrf() { CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4); }
lastcode() { sleep ${1:-2}; grep -oE '验证码：[0-9]{6}' $D/tg.log | tail -1 | grep -oE '[0-9]{6}'; }
login() { curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"originalPassword\":\"Test-Pass-123\",\"rememberDevice\":${1:-false}}" $B/login; }

pkill -f "listen :18095" 2>/dev/null; pkill -f "nlx-2fa-tg" 2>/dev/null; sleep 1
rm -rf $D; mkdir -p $D/data
cat > $D/tg.py <<'PY'
import http.server,sys,json
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        b=self.rfile.read(int(self.headers.get('Content-Length',0)))
        try: t=json.loads(b).get('text','')
        except Exception: t=''
        open(sys.argv[1],'a',encoding='utf-8').write(t.replace('\n',' ')+'\n')
        self.send_response(200); self.send_header('Content-Type','application/json'); self.end_headers(); self.wfile.write(b'{"ok":true}')
    def log_message(self,*a): pass
http.server.HTTPServer(('127.0.0.1',18096),H).serve_forever()
PY
(exec -a nlx-2fa-tg python3 $D/tg.py $D/tg.log) &
/opt/nodelux/nodelux-panel serve --listen :18095 --data $D/data > $D/panel.log 2>&1 &
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
csrf
CS=$(post -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password | grep -oE "[0-9a-f]{64}")
post -H "X-CSRF-Token: $CS" -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password >/dev/null
login >/dev/null; csrf
check "准备：设置密码并登录" '[[ -n $CSRF ]]' ""

echo "== 1 渠道未配置"
R=$(curl -s -b $J $B/api/admin/v1/auth/second-factor); check "默认未开启、Telegram 不可用" '[[ $R == *'"'"'"anyEnabled":false'"'"'* && $R == *需先在通知设置中启用* ]]' "$R"
R=$(post -d '{}' $B/api/admin/v1/auth/second-factor/telegram/actions/start-enable); check "开启两步验证要先验证身份" '[[ $R == *REAUTH_REQUIRED* ]]' "$R"
post -d '{"secret":"Test-Pass-123"}' $B/api/admin/v1/auth/reauth >/dev/null
R=$(post -d '{}' $B/api/admin/v1/auth/second-factor/telegram/actions/start-enable); check "渠道没配好不能开启" '[[ $R == *SEND_FAILED* ]]' "$R"
R=$(post -X PUT -d '{"loginPolicy":"new_device"}' $B/api/admin/v1/auth/second-factor); check "没开 2FA 不能改策略" '[[ $R == *TWO_FACTOR_DISABLED* ]]' "$R"
R=$(post -d '{}' $B/api/admin/v1/auth/second-factor/sms/actions/start-enable); check "不支持的方式" '[[ $R == *NOT_FOUND* ]]' "$R"

echo "== 2 开启 Telegram 验证码"
post -d '{"enabled":true,"token":"123456:TEST","chatIds":["10001"],"webhook":false,"baseApiUrl":"http://127.0.0.1:18096"}' $B/api/admin/v1/notification/telegram/config >/dev/null
R=$(post -d '{}' $B/api/admin/v1/auth/second-factor/telegram/actions/start-enable); C=$(lastcode 1)
check "发出开启验证码" '[[ $R == *pending* && -n $C ]]' "$R"
R=$(post -d '{"code":"000000"}' $B/api/admin/v1/auth/second-factor/telegram/actions/confirm-enable); check "错误验证码不能开启" '[[ $R == *INVALID_CODE* ]]' "$R"
R=$(post -d "{\"code\":\"$C\"}" $B/api/admin/v1/auth/second-factor/telegram/actions/confirm-enable)
BK=$(echo "$R" | J1 "d['data']['backupCodes'][0]")
check "正确验证码开启，并返回备用码" '[[ $R == *'"'"'"state":"enabled"'"'"'* && -n $BK ]]' "$R"
R=$(post -d "{\"code\":\"$C\"}" $B/api/admin/v1/auth/second-factor/telegram/actions/confirm-enable); check "开启验证码只能用一次" '[[ $R == *INVALID_CODE* ]]' "$R"
R=$(curl -s -b $J $B/api/admin/v1/auth/second-factor); check "状态显示已开启、8 个备用码" '[[ $R == *'"'"'"anyEnabled":true'"'"'* && $R == *'"'"'"backupCodes":8'"'"'* && $R == *'"'"'"deliverable":true'"'"'* ]]' "$R"
R=$(curl -s -b $J "$B/api/admin/audit/logs?pageSize=50"); check "写入审计" '[[ $R == *2fa_enabled* ]]' ""

echo "== 3 登录要验证码"
rm -f $J; R=$(login); TT=$(echo "$R" | J1 "d['data']['tempToken']"); C=$(lastcode 2)
check "密码正确后要求两步验证，方式含 telegram" '[[ $R == *requireTwoFactor* && $R == *telegram* && -n $TT ]]' "$R"
check "自动把验证码发到 Telegram" '[[ -n $C ]]' ""
P=$(curl -s $B/login); check "登录页是新版登录页（两步验证在页面内完成）" '[[ $P == *'"'"'"page":"login"'"'"'* && $P == *'"'"'"mode":"form"'"'"'* ]]' ""
R=$(curl -s -b $J -c $J -H "Content-Type: application/json" -d "{\"tempToken\":\"$TT\",\"channel\":\"telegram\"}" $B/verify-2fa/send); check "30 秒内不能重发" '[[ $R == *TOO_FREQUENT* ]]' "$R"
R=$(curl -s -b $J -c $J -H "Content-Type: application/json" -d "{\"tempToken\":\"$TT\",\"code\":\"111111\"}" $B/verify-2fa); check "错误验证码被拒" '[[ $R == *INVALID_CODE* ]]' "$R"
R=$(curl -s -b $J -c $J -H "Content-Type: application/json" -d "{\"tempToken\":\"$TT\",\"code\":\"$C\"}" $B/verify-2fa); check "Telegram 验证码登录成功" '[[ $R == *accessToken* ]]' "$R"
R=$(curl -s -b $J $B/status); check "已登录" '[[ $R == *'"'"'"authenticated":true'"'"'* ]]' "$R"
rm -f $J; R=$(login); TT=$(echo "$R" | J1 "d['data']['tempToken']")
R=$(curl -s -b $J -c $J -H "Content-Type: application/json" -d "{\"tempToken\":\"$TT\",\"code\":\"$BK\",\"useBackupCode\":true}" $B/verify-2fa); check "备用码也能登录" '[[ $R == *accessToken* ]]' "$R"
csrf

echo "== 4 仅新设备 + 记住浏览器"
R=$(post -d '{}' $B/api/admin/v1/auth/second-factor/backup-codes/actions/regenerate); check "重新生成备用码要先验证身份" '[[ $R == *REAUTH_REQUIRED* ]]' "$R"
R=$(post -X PUT -d '{"loginPolicy":"new_device"}' $B/api/admin/v1/auth/second-factor); check "改登录策略要先验证身份" '[[ $R == *REAUTH_REQUIRED* ]]' "$R"
post -d '{"secret":"Test-Pass-123"}' $B/api/admin/v1/auth/reauth >/dev/null
R=$(post -X PUT -d '{"loginPolicy":"new_device"}' $B/api/admin/v1/auth/second-factor); check "改为仅新设备" '[[ $R == *new_device* ]]' "$R"
cp $J $D/jar0; rm -f $J
R=$(login true); TT=$(echo "$R" | J1 "d['data']['tempToken']"); C=$(lastcode 2)
R=$(curl -s -b $J -c $J -H "Content-Type: application/json" -d "{\"tempToken\":\"$TT\",\"code\":\"$C\"}" $B/verify-2fa)
check "勾选记住设备验证后发了记住浏览器的 Cookie" '[[ $R == *accessToken* ]] && grep -q nodelux_td $J' "$R"
grep nodelux_td $J > $D/td; sed -i '/nodelux_sid/d' $J
R=$(login true); check "同一浏览器再登录免两步验证" '[[ $R == *accessToken* && $R != *requireTwoFactor* ]]' "$R"
csrf; R=$(curl -s -b $J $B/api/admin/v1/auth/second-factor); check "列出 1 个记住的浏览器" '[[ $(echo $R | J1 "len(d[\"data\"][\"trustedDevices\"])") == 1 ]]' "$R"
R=$(curl -s -X DELETE -b $J -c $J -H "X-CSRF-Token: $CSRF" $B/api/admin/v1/auth/second-factor/trusted-devices); check "清除记住的浏览器" '[[ $R == *'"'"'"trustedDevices":[]'"'"'* ]]' "$R"
cat $D/td >> $J; sed -i '/nodelux_sid/d' $J
R=$(login true); check "清除后同一浏览器又要验证" '[[ $R == *requireTwoFactor* ]]' "$R"
rm -f $J; cat $D/jar0 > $J; csrf
R=$(post -X PUT -d '{"loginPolicy":"bad"}' $B/api/admin/v1/auth/second-factor); check "无效策略被拒" '[[ $R == *INVALID_POLICY* ]]' "$R"

echo "== 5 首选方式 / 备用码 / 关闭"
R=$(post -X PUT -d '{"preferredMethod":"email"}' $B/api/admin/v1/auth/second-factor/preferred-method); check "未开启的方式不能设为首选" '[[ $R == *METHOD_NOT_ENABLED* ]]' "$R"
R=$(post -X PUT -d '{"preferredMethod":"telegram"}' $B/api/admin/v1/auth/second-factor/preferred-method); check "设置首选方式" '[[ $R == *'"'"'"preferredMethod":"telegram"'"'"'* ]]' "$R"
post -d '{"secret":"Test-Pass-123"}' $B/api/admin/v1/auth/reauth >/dev/null
R=$(post -d '{}' $B/api/admin/v1/auth/second-factor/backup-codes/actions/regenerate); check "验证后重新生成 8 个备用码" '[[ $(echo $R | J1 "len(d[\"backupCodes\"])") == 8 ]]' "$R"
R=$(post -d '{}' $B/api/admin/v1/auth/second-factor/telegram/actions/disable); check "关闭 Telegram 验证码" '[[ $R == *'"'"'"anyEnabled":false'"'"'* && $R == *'"'"'"backupCodes":0'"'"'* ]]' "$R"
rm -f $J; R=$(login); check "全部关闭后登录不再要验证码" '[[ $R == *accessToken* && $R != *requireTwoFactor* ]]' "$R"
R=$(curl -s $B/api/admin/v1/auth/second-factor); C=$(curl -s -o /dev/null -w %{http_code} $B/api/admin/v1/auth/second-factor); check "未登录不能看设置" '[[ $C == 401 ]]' "$C"
check "Token 没出现在日志里" '! grep -q "123456:TEST" $D/panel.log' ""

pkill -f "listen :18095"; pkill -f "nlx-2fa-tg"
echo "结果：通过 $PASS，失败 $FAILN"
rm -rf $D
