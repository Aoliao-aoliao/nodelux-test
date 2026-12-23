#!/usr/bin/env bash
# GitHub 登录端到端测试：独立实例（端口 18115），假 GitHub（端口 18116）。
# 假 GitHub：授权码 c-<id>-<用户名> 换令牌 t-<id>-<用户名>，再用令牌读用户。
set -u
B=http://127.0.0.1:18115
D=/tmp/nlx-gh
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
csrf() { CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4); }
state(){ echo "$1" | grep -oE 'state=[0-9a-f]+' | cut -d= -f2; }
# 模拟 GitHub 跳回面板：$1 state，$2 授权码，其余 curl 参数（cookie）
cb()   { local s=$1 c=$2; shift 2; curl -s "$@" "$B/github/callback?code=$c&state=$s"; }

pkill -f "listen :18115" 2>/dev/null; pkill -f "nlx-gh-mock" 2>/dev/null; sleep 0.5
rm -rf $D; mkdir -p $D/data
cat > $D/gh.py <<'PY'
import http.server,urllib.parse,json
class H(http.server.BaseHTTPRequestHandler):
    def out(self,code,obj):
        self.send_response(code); self.send_header('Content-Type','application/json'); self.end_headers(); self.wfile.write(json.dumps(obj).encode())
    def do_POST(self):
        f=urllib.parse.parse_qs(self.rfile.read(int(self.headers.get('Content-Length',0))).decode())
        g=lambda k:f.get(k,[''])[0]
        if self.path=='/login/oauth/access_token' and g('client_secret')=='gh-secret-0123456789abcdef' and g('code').startswith('c-') and g('redirect_uri').endswith('/github/callback'):
            return self.out(200,{"access_token":"t-"+g('code')[2:],"token_type":"bearer"})
        self.out(200,{"error":"bad_verification_code"})
    def do_GET(self):
        a=self.headers.get('Authorization','')
        if self.path=='/user' and a.startswith('Bearer t-'):
            _,i,l=a[7:].split('-',2); return self.out(200,{"id":int(i),"login":l})
        self.out(401,{"message":"Bad credentials"})
    def log_message(self,*a): pass
http.server.HTTPServer(('127.0.0.1',18116),H).serve_forever()
PY
(exec -a nlx-gh-mock python3 $D/gh.py) &
( NODELUX_GITHUB_OAUTH_BASE=http://127.0.0.1:18116 NODELUX_GITHUB_API_BASE=http://127.0.0.1:18116 /opt/nodelux/nodelux-panel serve --listen :18115 --data $D/data > $D/panel.log 2>&1 & )
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
csrf
CS=$(post -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password | grep -oE "[0-9a-f]{64}")
post -H "X-CSRF-Token: $CS" -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password >/dev/null
curl -s -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login >/dev/null; csrf
check "准备：管理员登录" '[[ -n $CSRF ]]' ""
pwlogin() { curl -s -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login; }

echo "== 1 未配置"
R=$(curl -s -b $J $B/api/admin/github/config)
check "默认未配置，给出回调地址" '[[ $R == *"\"configured\":false"* && $R == *"/github/callback"* ]]' "$R"
check "登录页没有 GitHub 按钮；GitHub 登录提示未配置" '[[ $(curl -s $B/login) != *github-login\"* && $(curl -s $B/github/login?popup=1) == *GITHUB_NOT_CONFIGURED* ]]' ""
R=$(post -d '{"passwordLoginDisabled":true}' $B/api/admin/security/auth-settings)
check "没有其他登录方式时不能关密码登录" '[[ $R == *NO_OTHER_LOGIN* ]]' "$R"

echo "== 2 填 OAuth 应用"
R=$(post -d '{"clientId":"Iv1.abcdef123456","clientSecret":"gh-secret-0123456789abcdef"}' $B/api/admin/github/config)
check "保存前要再验证身份" '[[ $R == *REAUTH_REQUIRED* ]]' "$R"
post -d '{"secret":"Test-Pass-123"}' $B/api/admin/v1/auth/reauth >/dev/null
R=$(post -d '{"clientId":"bad id!","clientSecret":"short"}' $B/api/admin/github/config)
check "格式不对拒绝" '[[ $R == *INVALID_CONFIG* ]]' "$R"
R=$(post -d '{"clientId":"Iv1.abcdef123456","clientSecret":"gh-secret-0123456789abcdef"}' $B/api/admin/github/config)
check "保存成功" '[[ $R == *"\"status\":1"* ]]' "$R"
R=$(curl -s -b $J $B/api/admin/github/config)
check "只显示打码的 Client ID，不回传 Secret" '[[ $R == *"\"configured\":true"* && $R == *"Iv1.****3456"* && $R != *gh-secret* ]]' "$R"
check "还没绑定：登录页仍没有 GitHub 按钮" '[[ $(curl -s $B/login) != *github-login\"* ]]' ""

echo "== 3 绑定"
R=$(curl -s -b $J $B/api/admin/github/bind/start); U=$(echo "$R" | J1 'd["data"]["authUrl"]')
check "开始绑定：跳 GitHub 授权页，带 client_id 和回调地址" '[[ $U == http://127.0.0.1:18116/login/oauth/authorize?* && $U == *client_id=Iv1.abcdef123456* && $U == *redirect_uri=http%3A%2F%2F127.0.0.1%3A18115%2Fgithub%2Fcallback* ]]' "$R"
S=$(state "$U")
R=$(cb $S c-1001-other)
check "换了浏览器（没有登录状态）不能完成绑定" '[[ $R == *github:bind:failed* && $R == *登录状态已变化* ]]' "${R:0:300}"
S=$(state "$(curl -s -b $J $B/api/admin/github/bind/start)")
R=$(cb $S c-1001-alice -b $J)
check "授权回来 → 绑定成功，通知设置页" '[[ $R == *github:bind:success* && $R == *alice* && $R == *postMessage* ]]' "${R:0:300}"
check "同一个授权不能再用" '[[ $(cb $S c-1001-alice -b $J) == *授权已过期或无效* ]]' ""
R=$(curl -s -b $J $B/api/admin/github/binding/status)
check "绑定状态：alice" '[[ $R == *"\"bound\":true"* && $R == *alice* && $R == *1001* ]]' "$R"

echo "== 4 GitHub 登录"
P=$(curl -s $B/login)
check "登录页出现“使用 GitHub 登录”" '[[ $P == *'"'"'"showGitHubButton":true'"'"'* ]]' ""
R=$(curl -s "$B/github/login?popup=1&rememberDevice=0"); S=$(state "$(echo "$R" | J1 'd["data"]["authUrl"]')")
R=$(cb $S c-2002-mallory -c $D/m)
check "别的 GitHub 账号登录不了" '[[ $R == *github:login:failed* && $R == *mallory* && $(curl -s -o /dev/null -w "%{http_code}" -b $D/m $B/api/admin/github/config) == 401 ]]' "${R:0:300}"
S=$(state "$(curl -s "$B/github/login?popup=1" | J1 'd["data"]["authUrl"]')")
R=$(cb $S c-1001-alice -c $D/g)
check "绑定的账号登录成功，能进后台" '[[ $R == *github:login:success* && $R == */admin/dashboard* && $(curl -s -o /dev/null -w "%{http_code}" -b $D/g $B/api/admin/github/config) == 200 ]]' "${R:0:300}"
check "伪造 / 过期的 state 不行" '[[ $(cb deadbeef c-1001-alice) == *授权已过期或无效* ]]' ""
S=$(state "$(curl -s "$B/github/login?popup=1" | J1 'd["data"]["authUrl"]')")
check "授权码无效（GitHub 换令牌失败）→ 登录失败" '[[ $(cb $S x-bad) == *确认身份失败* ]]' ""
S=$(state "$(curl -s "$B/github/login?popup=1" | J1 'd["data"]["authUrl"]')")
check "在 GitHub 上点了取消" '[[ $(curl -s "$B/github/callback?error=access_denied&state=$S") == *取消了授权* ]]' ""
R=$(cb x c-1 ); check "回调页里的内容做了转义" '[[ $R != *"<script>alert"* ]]' ""

echo "== 5 信任 GitHub 的两步验证"
check "默认信任" '[[ $(curl -s -b $J $B/api/admin/github/whitelist) == *"\"githubTrust2fa\":true"* ]]' ""
R=$(post -d '{"githubTrust2fa":false}' $B/api/admin/github/whitelist)
check "可以关掉" '[[ $R == *"\"githubTrust2fa\":false"* && $(curl -s -b $J $B/api/admin/github/whitelist) == *"\"githubTrust2fa\":false"* ]]' "$R"
post -d '{"githubTrust2fa":true}' $B/api/admin/github/whitelist >/dev/null

echo "== 6 关闭密码登录"
R=$(post -d '{"passwordLoginDisabled":true}' $B/api/admin/security/auth-settings)
check "绑好 GitHub 后可以关密码登录" '[[ $R == *"\"passwordLoginDisabled\":true"* && $(curl -s -b $J $B/api/admin/security/auth-settings) == *"\"passwordLoginDisabled\":true"* ]]' "$R"
check "密码登录被拒绝" '[[ $(pwlogin) == *PASSWORD_LOGIN_DISABLED* ]]' ""
R=$(post -d '{"clientId":"Iv1.abcdef123456","clientSecret":"wrong-secret-0123456789"}' $B/api/admin/github/config)
check "关着密码登录时改了 GitHub 配置 → 密码登录先恢复（填错了也进得来）" '[[ $R == *密码登录先恢复* && $(pwlogin) == *accessToken* ]]' "$R"
R=$(post -d '{"passwordLoginDisabled":true}' $B/api/admin/security/auth-settings)
check "新配置还没授权成功过，不能再关密码登录" '[[ $R == *重新授权绑定* ]]' "$R"
post -d '{"clientId":"Iv1.abcdef123456","clientSecret":"gh-secret-0123456789abcdef"}' $B/api/admin/github/config >/dev/null
S=$(state "$(curl -s "$B/github/login?popup=1" | J1 'd["data"]["authUrl"]')"); cb $S c-1001-alice -c $D/g2 >/dev/null
check "GitHub 登录成功一次后，密码登录又关上" '[[ $(pwlogin) == *PASSWORD_LOGIN_DISABLED* ]]' ""
check "登录页仍有 GitHub 登录，不显示密码框" '[[ $(curl -s $B/login) == *'"'"'"showGitHubButton":true'"'"'* && $(curl -s $B/login) == *'"'"'"passwordLoginDisabled":true'"'"'* ]]' ""
R=$(post -d '{}' $B/api/admin/github/binding/unbind)
check "关着密码登录时不能解绑（防止锁死）" '[[ $R == *PASSWORD_LOGIN_DISABLED* ]]' "$R"
post -d '{"passwordLoginDisabled":false}' $B/api/admin/security/auth-settings >/dev/null
check "重新开启后密码能登录" '[[ $(pwlogin) == *accessToken* ]]' ""
post -d '{"passwordLoginDisabled":true}' $B/api/admin/security/auth-settings >/dev/null
/opt/nodelux/nodelux-panel reset-admin --data $D/data >/dev/null 2>&1
check "命令行重置管理员后，密码登录自动恢复" '[[ $(curl -s $B/api/admin/github/config -o /dev/null -w "%{http_code}") == 401 && $(curl -s $B/login) != *"display:none!important"* ]]' ""

echo "== 7 重置和解绑"
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
rm -f $J; curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null; csrf
CS=$(post -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password | grep -oE "[0-9a-f]{64}")
post -H "X-CSRF-Token: $CS" -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password >/dev/null
curl -s -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login >/dev/null; csrf
R=$(curl -s -b $J $B/api/admin/github/binding/status)
check "命令行重置管理员后，GitHub 绑定也解除了，应用配置还在" '[[ $R == *"\"bound\":false"* && $(curl -s -b $J $B/api/admin/github/config) == *"\"configured\":true"* ]]' "$R"
post -d '{"secret":"Test-Pass-123"}' $B/api/admin/v1/auth/reauth >/dev/null
S=$(state "$(curl -s -b $J $B/api/admin/github/bind/start)"); R=$(cb $S c-1001-alice -b $J)
check "可以重新绑定" '[[ $R == *github:bind:success* ]]' "${R:0:300}"
R=$(post -d '{}' $B/api/admin/github/binding/unbind)
check "解绑成功，登录页的 GitHub 按钮消失" '[[ $R == *"\"status\":1"* && $(curl -s -b $J $B/api/admin/github/binding/status) == *"\"bound\":false"* && $(curl -s $B/login) != *github-login\"* ]]' "$R"
S=$(state "$(curl -s "$B/github/login?popup=1" | J1 'd["data"]["authUrl"]')")
check "解绑后 GitHub 登录提示先绑定" '[[ $(cb $S c-1001-alice) == *还没有绑定* ]]' ""
check "没登录不能看配置" '[[ $(curl -s -o /dev/null -w "%{http_code}" $B/api/admin/github/config) == 401 ]]' ""

pkill -f "listen :18115" 2>/dev/null; pkill -f "nlx-gh-mock" 2>/dev/null
rm -rf $D
echo "结果：通过 $PASS，失败 $FAILN"
