#!/usr/bin/env bash
# 人机验证端到端测试：独立实例（端口 18113），假 Turnstile 校验接口（端口 18114）。
set -u
B=http://127.0.0.1:18113
D=/tmp/nlx-cap
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
csrf() { CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4); }
# 解 Cap 题：$1 = 出题接口返回的 JSON，输出 redeem 请求体；$2=bad 时故意给错答案
solve() { python3 $D/solve.py "$1" "${2:-}"; }
# 走完整个 Cap 流程拿验证凭证：$1 = 接口前缀，其余是给 curl 的参数
captoken() { local p=$1; shift; local c; c=$(curl -s "$@" -X POST $p/challenge -H "Content-Type: application/json" -d '{"capChallengeCount":5,"capChallengeDifficulty":2}'); curl -s "$@" -X POST $p/redeem -H "Content-Type: application/json" -d "$(solve "$c")" | J1 'd.get("token","")'; }
login() { curl -s -c $D/lj -b $D/lj -H "Content-Type: application/json" -d "{\"originalPassword\":\"${2:-Test-Pass-123}\"${1:+,\"captchaToken\":\"$1\"}}" $B/login; }

pkill -f "listen :18113" 2>/dev/null; pkill -f "nlx-cap-ts" 2>/dev/null; sleep 0.5
rm -rf $D; mkdir -p $D/data
cat > $D/solve.py <<'PY'
import json,sys,hashlib
d=json.loads(sys.argv[1]); t=d["token"]; ch=d["challenge"]
def prng(seed,n):
    h=2166136261
    for c in seed.encode():
        h^=c; h=(h+((h<<1)+(h<<4)+(h<<7)+(h<<8)+(h<<24)))&0xffffffff
    out=""
    while len(out)<n:
        h^=(h<<13)&0xffffffff; h^=h>>17; h^=(h<<5)&0xffffffff
        out+="%08x"%h
    return out[:n]
sol=[]
for i in range(1,ch["c"]+1):
    salt=prng(t+str(i),ch["s"]); target=prng(t+str(i)+"d",ch["d"]); n=0
    while not hashlib.sha256((salt+str(n)).encode()).hexdigest().startswith(target): n+=1
    if len(sys.argv)>2 and sys.argv[2]=="bad" and i==1:
        # 错误答案：往后找一个确实不满足条件的数（满足条件的数不止一个，不能简单 +1）
        n+=1
        while hashlib.sha256((salt+str(n)).encode()).hexdigest().startswith(target): n+=1
    sol.append(n)
print(json.dumps({"token":t,"solutions":sol}))
PY
cat > $D/ts.py <<'PY'
import http.server,urllib.parse
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        f=urllib.parse.parse_qs(self.rfile.read(int(self.headers.get('Content-Length',0))).decode())
        ok=f.get('secret',[''])[0]=='ts-secret' and f.get('response',[''])[0].startswith('good')
        self.send_response(200); self.send_header('Content-Type','application/json'); self.end_headers()
        self.wfile.write(b'{"success":true}' if ok else b'{"success":false,"error-codes":["invalid-input-response"]}')
    def log_message(self,*a): pass
http.server.HTTPServer(('127.0.0.1',18114),H).serve_forever()
PY
(exec -a nlx-cap-ts python3 $D/ts.py) &
( NODELUX_TURNSTILE_VERIFY_URL=http://127.0.0.1:18114/ /opt/nodelux/nodelux-panel serve --listen :18113 --data $D/data > $D/panel.log 2>&1 & )
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
csrf
CS=$(post -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password | grep -oE "[0-9a-f]{64}")
post -H "X-CSRF-Token: $CS" -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password >/dev/null
curl -s -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login >/dev/null; csrf
check "准备：管理员登录" '[[ -n $CSRF ]]' ""
TP=$B/api/admin/security/captcha-cap-test

echo "== 1 默认关闭"
R=$(curl -s -b $J $B/api/admin/security/captcha-settings)
check "默认没开、用 Cap、5 秒超时" '[[ $R == *"\"enabled\":false"* && $R == *"\"provider\":\"cap\""* && $R == *"\"hasSecretKey\":false"* ]]' "$R"
check "登录页不显示验证组件，直接能登录" '[[ $(curl -s $B/login) != *cap-widget* && $(login) == *accessToken* ]]' ""
check "Cap 组件文件能下载（含 wasm）" '[[ $(curl -s -o /dev/null -w "%{http_code}" $B/vendor/cap/cap.min.js) == 200 && $(curl -s -o /dev/null -w "%{http_code} %{content_type}" $B/vendor/cap/cap_wasm_bg.wasm) == "200 application/wasm" && $(curl -s -o /dev/null -w "%{http_code}" $B/vendor/cap/) == 404 ]]' ""

echo "== 2 开启前必须测试"
R=$(post -d '{"enabled":true,"provider":"cap"}' $B/api/admin/security/captcha-settings)
check "没测试不能开启" '[[ $R == *CAPTCHA_TEST_REQUIRED* ]]' "$R"
check "测试接口要登录" '[[ $(curl -s -o /dev/null -w "%{http_code}" -X POST $TP/challenge) == 401 ]]' ""
C=$(post -X POST $TP/challenge -d '{"capChallengeCount":5,"capChallengeDifficulty":2}')
check "测试区出题用设置页的参数" '[[ $(echo "$C" | J1 "d[\"challenge\"][\"c\"],d[\"challenge\"][\"d\"]") == "5 2" ]]' "$C"
R=$(post -X POST $TP/redeem -d "$(solve "$C" bad)")
check "答案错误：不通过" '[[ $R == *"\"success\":false"* ]]' "$R"
R=$(post -X POST $TP/redeem -d "$(solve "$C")")
check "同一道题不能再交一次" '[[ $R == *"\"success\":false"* ]]' "$R"
T=$(captoken $TP -b $J -H "X-CSRF-Token: $CSRF")
R=$(post -d "{\"provider\":\"cap\",\"captchaToken\":\"$T\"}" $B/api/admin/security/captcha-test)
TK=$(echo "$R" | J1 'd.get("enableTicket","")')
check "解对题 → 测试通过，拿到启用凭证" '[[ -n $T && -n $TK ]]' "$R"
R=$(post -d "{\"provider\":\"cap\",\"captchaToken\":\"$T\"}" $B/api/admin/security/captcha-test)
check "验证凭证只能用一次" '[[ $R == *CAPTCHA_TEST_FAILED* ]]' "$R"
R=$(post -d "{\"enabled\":true,\"provider\":\"cap\",\"capChallengeCount\":5,\"capChallengeDifficulty\":2,\"captchaEnableTicket\":\"$TK\"}" $B/api/admin/security/captcha-settings)
check "带启用凭证 → 开启成功" '[[ $R == *"\"enabled\":true"* && $(curl -s -b $J $B/api/admin/security/captcha-settings) == *"\"capChallengeDifficulty\":2"* ]]' "$R"
R=$(post -d '{"enabled":true,"provider":"turnstile","turnstileSiteKey":"x","turnstileSecretKey":"y","captchaEnableTicket":"'$TK'"}' $B/api/admin/security/captcha-settings)
check "启用凭证用过就作废，换服务要重新测" '[[ $R == *CAPTCHA_TEST_REQUIRED* ]]' "$R"
R=$(post -d '{"enabled":true,"capChallengeCount":9999,"capChallengeDifficulty":2}' $B/api/admin/security/captcha-settings)
check "参数超范围会被限制（数量最多 500）" '[[ $R == *"\"capChallengeCount\":500"* ]]' "$R"
post -d '{"enabled":true,"capChallengeCount":5,"capChallengeDifficulty":2}' $B/api/admin/security/captcha-settings >/dev/null

echo "== 3 登录要过 Cap"
P=$(curl -s $B/login)
check "登录页显示 Cap 组件" '[[ $P == *'"'"'"provider":"cap"'"'"'* && $P == *'"'"'"endpoint":"/api/captcha/cap/"'"'"'* ]]' ""
check "不过验证 → 提示先完成人机验证" '[[ $(login) == *CAPTCHA_REQUIRED* ]]' ""
check "乱填凭证 → 不通过" '[[ $(login "fake:token") == *CAPTCHA_FAILED* ]]' ""
T=$(captoken $B/api/captcha/cap)
check "过了验证 → 登录成功" '[[ -n $T && $(login "$T") == *accessToken* ]]' "$T"
check "凭证只能登录一次" '[[ $(login "$T") == *CAPTCHA_FAILED* ]]' ""
check "测试区的凭证不能用来登录" '[[ $(login "$(captoken $TP -b $J -H "X-CSRF-Token: $CSRF")") == *CAPTCHA_FAILED* ]]' ""
T=$(captoken $B/api/captcha/cap)
check "过了验证但密码错 → 密码错误" '[[ $(login "$T" wrong) == *INVALID_PASSWORD* ]]' ""

echo "== 4 Turnstile"
R=$(post -d '{"provider":"turnstile","turnstileSiteKey":"0xSITE","turnstileSecretKey":"ts-secret","captchaToken":"bad-1"}' $B/api/admin/security/captcha-test)
check "Turnstile 校验不过 → 测试失败" '[[ $R == *CAPTCHA_TEST_FAILED* ]]' "$R"
R=$(post -d '{"provider":"turnstile","turnstileSiteKey":"0xSITE","turnstileSecretKey":"ts-secret","captchaToken":"good-1"}' $B/api/admin/security/captcha-test); TK=$(echo "$R" | J1 'd.get("enableTicket","")')
R=$(post -d "{\"enabled\":true,\"provider\":\"turnstile\",\"turnstileSiteKey\":\"0xSITE\",\"turnstileSecretKey\":\"ts-secret\",\"captchaEnableTicket\":\"$TK\"}" $B/api/admin/security/captcha-settings)
check "测试通过 → 切到 Turnstile" '[[ $R == *"\"provider\":\"turnstile\""* ]]' "$R"
R=$(curl -s -b $J $B/api/admin/security/captcha-settings)
check "设置里只显示“已填密钥”，不回传密钥" '[[ $R == *"\"hasSecretKey\":true"* && $R != *ts-secret* ]]' "$R"
P=$(curl -s $B/login)
check "登录页换成 Turnstile 组件" '[[ $P == *'"'"'"siteKey":"0xSITE"'"'"'* && $P != *'"'"'"provider":"cap"'"'"'* ]]' ""
check "Turnstile 通过 → 登录成功；不通过 → 失败" '[[ $(login good-2) == *accessToken* && $(login bad-2) == *CAPTCHA_FAILED* ]]' ""
pkill -f "nlx-cap-ts"; sleep 0.5
check "连不上 Cloudflare（默认拒绝）→ 登录不了" '[[ $(login good-3) == *CAPTCHA_FAILED* ]]' ""
post -d '{"failurePolicy":"fail-open"}' $B/api/admin/security/captcha-settings >/dev/null
check "改成“连不上时放行” → 能登录" '[[ $(login good-4) == *accessToken* ]]' ""
check "验证组件也加载不出来，没有凭证 → 能登录" '[[ $(login) == *accessToken* ]]' ""
(exec -a nlx-cap-ts python3 $D/ts.py) & sleep 1
check "Cloudflare 其实连得上 → 没有凭证不让登录" '[[ $(login) == *CAPTCHA_REQUIRED* ]]' ""

echo "== 5 关闭"
R=$(post -d '{"enabled":false}' $B/api/admin/security/captcha-settings)
check "关闭不需要测试，关了直接能登录" '[[ $R == *"\"enabled\":false"* && $(login) == *accessToken* && $(curl -s $B/login) != *cf-turnstile* ]]' "$R"
check "没登录不能改设置" '[[ $(curl -s -o /dev/null -w "%{http_code}" -H "Content-Type: application/json" -d "{\"enabled\":false}" $B/api/admin/security/captcha-settings) == 401 ]]' ""

echo "== 6 救援命令"
R=$(post -d '{"provider":"turnstile","turnstileSiteKey":"0xSITE","turnstileSecretKey":"ts-secret","captchaToken":"good-5"}' $B/api/admin/security/captcha-test); TK=$(echo "$R" | J1 'd.get("enableTicket","")')
post -d "{\"enabled\":true,\"provider\":\"turnstile\",\"turnstileSiteKey\":\"0xSITE\",\"turnstileSecretKey\":\"ts-secret\",\"captchaEnableTicket\":\"$TK\"}" $B/api/admin/security/captcha-settings >/dev/null
check "重新打开 → 没有凭证不让登录" '[[ $(login) == *CAPTCHA_REQUIRED* && $(/opt/nodelux/nodelux-panel rescue --data $D/data status) == *"人机验证：开启"* ]]' "$R"
R=$(echo "Test-Pass-123" | /opt/nodelux/nodelux-panel rescue --data $D/data set-password 2>&1)
check "重置密码时一起关掉，并说清楚" '[[ $R == *已重置管理员密码* && $R == *人机验证也关掉了* && $(/opt/nodelux/nodelux-panel rescue --data $D/data status) == *"人机验证：关闭"* ]]' "$R"
curl -s -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login >/dev/null; csrf
R=$(curl -s -b $J $B/api/admin/security/captcha-settings)
check "不用验证就能登录，填过的密钥还在" '[[ -n $CSRF && $R == *"\"enabled\":false"* && $R == *"\"provider\":\"turnstile\""* && $R == *"\"hasSecretKey\":true"* ]]' "$R"

pkill -f "listen :18113" 2>/dev/null; pkill -f "nlx-cap-ts" 2>/dev/null
rm -rf $D
echo "结果：通过 $PASS，失败 $FAILN"
