#!/usr/bin/env bash
# 远程 MCP 浏览器授权（OAuth）端到端测试：独立实例（端口 18126）。模拟 claude.ai 等客户端的完整流程。
set -u
B=http://127.0.0.1:18126
D=/tmp/nlx-oauth
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
csrf() { CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4); }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
mcp()  { curl -s -H "Authorization: Bearer $1" -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"status","arguments":{}}}' $B/mcp; }
hdr()  { curl -s -o /dev/null -D - "$@"; }
loc()  { hdr "$@" | grep -i '^location:' | tr -d '\r' | cut -d' ' -f2-; }
qp()   { python3 -c "import sys,urllib.parse as u; print(u.parse_qs(u.urlparse(sys.argv[1]).query).get(sys.argv[2],[''])[0])" "$1" "$2"; }
enc()  { python3 -c "import sys,urllib.parse as u; print(u.quote(sys.argv[1],safe=''))" "$1"; }
# 授权页上的 csrf
pcsrf(){ curl -s -b $J "$1" | grep -oE 'name="csrf" value="[0-9a-f]+"' | cut -d'"' -f4; }

pkill -f "listen :18126" 2>/dev/null; sleep 0.5
rm -rf $D; mkdir -p $D/data
( /opt/nodelux/nodelux-panel serve --listen :18126 --data $D/data > $D/panel.log 2>&1 & )
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
csrf
CS=$(post -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password | grep -oE "[0-9a-f]{64}")
post -H "X-CSRF-Token: $CS" -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password >/dev/null
curl -s -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login >/dev/null; csrf

R=$(post -X PUT -d '{"enabled":true}' $B/api/admin/v1/mcp/settings)
check "启用远程 MCP 前要再验证身份" '[[ $R == *REAUTH_REQUIRED* ]]' "$R"
post -d '{"secret":"Test-Pass-123"}' $B/api/admin/v1/auth/reauth >/dev/null
post -X PUT -d '{"enabled":true}' $B/api/admin/v1/mcp/settings >/dev/null
TK=$(post -d '{"name":"t"}' $B/api/admin/v1/mcp/tokens | J1 'd["data"]["token"]')
post -X PUT -d '{"enabled":false}' $B/api/admin/v1/mcp/settings >/dev/null
RU="https://claude.ai/api/mcp/auth_callback"
VER=$(python3 -c "import secrets;print(secrets.token_urlsafe(48))")
CH=$(python3 -c "import sys,hashlib,base64;print(base64.urlsafe_b64encode(hashlib.sha256(sys.argv[1].encode()).digest()).rstrip(b'=').decode())" "$VER")

echo "== 1 未启用"
R=$(curl -s -d '{"redirect_uris":["'$RU'"]}' $B/oauth/register)
check "远程 MCP 没开时不能注册" '[[ $R == *access_denied* ]]' "$R"
post -X PUT -d '{"enabled":true}' $B/api/admin/v1/mcp/settings >/dev/null

echo "== 2 发现"
H=$(hdr -X POST $B/mcp)
check "/mcp 未授权 401 并指明授权元数据地址" '[[ $H == *" 401"* && $H == *resource_metadata=* && $H == *oauth-protected-resource* ]]' "$H"
R=$(curl -s $B/.well-known/oauth-protected-resource)
check "资源元数据指向本面板" '[[ $R == *"\"resource\":\"$B/mcp\""* && $R == *authorization_servers* ]]' "$R"
R=$(curl -s $B/.well-known/oauth-authorization-server)
check "授权服务器元数据：S256、公开客户端、注册端点" '[[ $R == *S256* && $R == *registration_endpoint* && $R == *"\"none\""* && $R == *refresh_token* ]]' "$R"
check "元数据允许跨域读取" '[[ $(hdr $B/.well-known/oauth-authorization-server) == *"Access-Control-Allow-Origin: *"* ]]' ""

echo "== 3 注册"
R=$(curl -s -d '{"redirect_uris":["http://evil.example/cb"],"client_name":"x"}' $B/oauth/register)
check "非 https 回调地址被拒" '[[ $R == *invalid_redirect_uri* ]]' "$R"
R=$(curl -s -d '{"redirect_uris":["'$RU'"],"client_name":"x","token_endpoint_auth_method":"client_secret_basic"}' $B/oauth/register)
check "机密客户端被拒（只支持公开客户端）" '[[ $R == *invalid_client_metadata* ]]' "$R"
R=$(curl -s -d '{"redirect_uris":["'$RU'"],"client_name":"Claude <b>"}' $B/oauth/register)
CID=$(echo "$R" | J1 'd["client_id"]')
check "注册成功拿到 client_id，不发密钥" '[[ $CID == nlxc_* && $R != *client_secret* ]]' "$R"
R=$(curl -s -d '{"redirect_uris":["http://127.0.0.1:33418/callback"],"client_name":"Desktop"}' $B/oauth/register)
check "本机 http 回调允许（桌面客户端）" '[[ $R == *client_id* ]]' "$R"

echo "== 4 授权页"
AU="$B/oauth/authorize?response_type=code&client_id=$CID&redirect_uri=$(enc $RU)&state=st123&code_challenge=$CH&code_challenge_method=S256"
L=$(loc "$AU")
check "没登录 → 跳登录页并带回跳地址" '[[ $L == /login?redirect=*oauth%2Fauthorize* ]]' "$L"
R=$(curl -s -b $J "$B/oauth/authorize?response_type=code&client_id=$CID&redirect_uri=$(enc https://evil.example/cb)&code_challenge=$CH&code_challenge_method=S256")
check "回调地址不一致 → 只报错不跳转" '[[ $R == *回调地址和注册时不一致* ]]' "${R:0:200}"
L=$(loc -b $J "$B/oauth/authorize?response_type=code&client_id=$CID&redirect_uri=$(enc $RU)&state=s")
check "没有 PKCE → 回调报 invalid_request" '[[ $L == $RU?*error=invalid_request* ]]' "$L"
R=$(curl -s -b $J "$AU")
check "已登录 → 显示授权页（客户端名已过滤、权限说明）" '[[ $R == *"Claude ＜b＞"* && $R == *工具权限* && $R == *管理员能力* && $R == *https://claude.ai* ]]' "${R:0:300}"
check "授权页禁止嵌入" '[[ $(hdr -b $J "$AU") == *"X-Frame-Options: DENY"* ]]' ""
PC=$(pcsrf "$AU")
FORM="client_id=$CID&redirect_uri=$(enc $RU)&state=st123&code_challenge=$CH&code_challenge_method=S256"
R=$(curl -s -b $J -H "Origin: $B" -d "$FORM&csrf=bad&decision=allow" $B/oauth/authorize)
check "csrf 不对 → 拒绝" '[[ $R == *请求无效* ]]' "${R:0:200}"
R=$(curl -s -b $J -H "Origin: https://evil.example" -d "$FORM&csrf=$PC&decision=allow" $B/oauth/authorize)
check "跨站提交 → 拒绝" '[[ $R == *请求无效* ]]' "${R:0:200}"
L=$(loc -b $J -H "Origin: $B" -d "$FORM&csrf=$PC&decision=deny" $B/oauth/authorize)
check "点拒绝 → 回调 access_denied 并带 state" '[[ $L == *error=access_denied* && $L == *state=st123* ]]' "$L"
L=$(loc -b $J -H "Origin: $B" -d "$FORM&csrf=$PC&decision=allow" $B/oauth/authorize)
AC=$(qp "$L" code)
check "点允许 → 回调带授权码、state、iss" '[[ $L == $RU?* && -n $AC && $L == *state=st123* && $L == *iss=* ]]' "$L"
# 另一个浏览器：登录了但最近没验证过身份
J2=$D/jar2
curl -s -c $J2 -b $J2 -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login >/dev/null
R=$(curl -s -b $J2 "$AU"); PC2=$(echo "$R" | grep -oE 'name="csrf" value="[0-9a-f]+"' | cut -d'"' -f4)
check "最近没验证过身份 → 授权页要求填密码（验证过的不用）" '[[ $R == *name=\"secret\"* && $(curl -s -b $J "$AU") != *name=\"secret\"* ]]' "${R:0:200}"
R=$(curl -s -b $J2 -H "Origin: $B" -d "$FORM&csrf=$PC2&decision=allow&secret=wrong" $B/oauth/authorize)
check "密码不对 → 不给授权码" '[[ $R == *不正确* ]]' "${R:0:200}"
L2=$(loc -b $J2 -H "Origin: $B" -d "$FORM&csrf=$PC2&decision=allow&secret=Test-Pass-123" $B/oauth/authorize)
check "密码正确 → 给授权码" '[[ -n $(qp "$L2" code) ]]' "$L2"

echo "== 5 换令牌"
R=$(curl -s -d "grant_type=authorization_code&code=$AC&client_id=$CID&redirect_uri=$(enc $RU)&code_verifier=wrongwrongwrongwrongwrongwrongwrongwrongwrong" $B/oauth/token)
check "PKCE 不对 → invalid_grant" '[[ $R == *invalid_grant* ]]' "$R"
R=$(curl -s -d "grant_type=authorization_code&code=$AC&client_id=$CID&redirect_uri=$(enc $RU)&code_verifier=$VER" $B/oauth/token)
check "授权码失败一次即作废（防暴力猜 verifier）" '[[ $R == *invalid_grant* ]]' "$R"
L=$(loc -b $J -H "Origin: $B" -d "$FORM&csrf=$PC&decision=allow" $B/oauth/authorize); AC=$(qp "$L" code)
R=$(curl -s -d "grant_type=authorization_code&code=$AC&client_id=nlxc_other&redirect_uri=$(enc $RU)&code_verifier=$VER" $B/oauth/token)
check "别的 client_id 用不了" '[[ $R == *invalid_grant* ]]' "$R"
L=$(loc -b $J -H "Origin: $B" -d "$FORM&csrf=$PC&decision=allow" $B/oauth/authorize); AC=$(qp "$L" code)
R=$(curl -s -d "grant_type=authorization_code&code=$AC&client_id=$CID&redirect_uri=$(enc $RU)&code_verifier=$VER" $B/oauth/token)
AT=$(echo "$R" | J1 'd.get("access_token","")'); RT=$(echo "$R" | J1 'd.get("refresh_token","")')
check "正确换到访问令牌和刷新令牌" '[[ $AT == nlx_mcp_oa_* && $RT == nlx_mcr_* && $R == *"\"expires_in\":3600"* ]]' "$R"
R=$(curl -s -d "grant_type=authorization_code&code=$AC&client_id=$CID&redirect_uri=$(enc $RU)&code_verifier=$VER" $B/oauth/token)
check "授权码只能用一次" '[[ $R == *invalid_grant* ]]' "$R"

echo "== 6 调用 MCP"
R=$(mcp $AT)
check "用 OAuth 令牌调 status 工具成功" '[[ $R == *result* && $R != *error* ]]' "${R:0:200}"
R=$(curl -s -b $J $B/api/admin/v1/mcp)
GID=$(echo "$R" | J1 'd["data"]["oauthGrants"][0]["id"]')
check "后台列出已授权客户端（含最近使用 IP）" '[[ $R == *"Claude ＜b＞"* && $R == *lastIp* && -n $GID ]]' "${R:0:400}"
check "伪造令牌无效" '[[ $(mcp nlx_mcp_oa_0000) == *无效* ]]' ""

echo "== 7 刷新"
R=$(curl -s -d "grant_type=refresh_token&refresh_token=$RT&client_id=$CID" $B/oauth/token)
AT2=$(echo "$R" | J1 'd.get("access_token","")'); RT2=$(echo "$R" | J1 'd.get("refresh_token","")')
check "刷新拿到新令牌" '[[ -n $AT2 && $AT2 != $AT && $RT2 != $RT ]]' "$R"
check "旧访问令牌作废、新的可用" '[[ $(mcp $AT) == *无效* && $(mcp $AT2) == *result* ]]' ""
R=$(curl -s -d "grant_type=refresh_token&refresh_token=$RT&client_id=$CID" $B/oauth/token)
check "刚换掉的刷新令牌马上重试 → 给回同一对，授权不作废" '[[ $R == *"$AT2"* && $R == *"$RT2"* && $(mcp $AT2) == *result* ]]' "$R"
R=$(curl -s -d "grant_type=refresh_token&refresh_token=$RT2&client_id=$CID" $B/oauth/token)
AT2=$(echo "$R" | J1 'd.get("access_token","")')
R=$(curl -s -d "grant_type=refresh_token&refresh_token=$RT&client_id=$CID" $B/oauth/token)
check "更早的旧刷新令牌不能再用" '[[ $R == *invalid_grant* ]]' "$R"
check "更早的旧刷新令牌被重复使用 → 整个授权作废（凭证重放保护），新令牌也失效" '[[ $R == *已被使用过* && $(curl -s -b $J $B/api/admin/v1/mcp | J1 "len(d[\"data\"][\"oauthGrants\"])") == 0 && $(mcp $AT2) == *无效* ]]' "$R"
check "重放写入审计" '[[ $(curl -s -b $J "$B/api/admin/audit/logs?page=1&pageSize=50") == *mcp_credential_replayed* ]]' ""
# 重新授权一次，给后面的撤销测试用
L=$(loc -b $J -H "Origin: $B" -d "$FORM&csrf=$PC&decision=allow" $B/oauth/authorize); AC=$(qp "$L" code)
R=$(curl -s -d "grant_type=authorization_code&code=$AC&client_id=$CID&redirect_uri=$(enc $RU)&code_verifier=$VER" $B/oauth/token)
AT2=$(echo "$R" | J1 'd.get("access_token","")'); RT2=$(echo "$R" | J1 'd.get("refresh_token","")')
R=$(curl -s -d "grant_type=refresh_token&refresh_token=$RT2&client_id=$CID" $B/oauth/token)
AT2=$(echo "$R" | J1 'd.get("access_token","")'); RT2=$(echo "$R" | J1 'd.get("refresh_token","")')
GID=$(curl -s -b $J $B/api/admin/v1/mcp | J1 'd["data"]["oauthGrants"][0]["id"]')
check "正常刷新后仍是同一条授权" '[[ $(curl -s -b $J $B/api/admin/v1/mcp | J1 "len(d[\"data\"][\"oauthGrants\"])") == 1 && $(mcp $AT2) == *result* ]]' ""

echo "== 8 撤销 / 关闭"
post -X PUT -d '{"enabled":false}' $B/api/admin/v1/mcp/settings >/dev/null
check "关闭远程 MCP 后令牌不能用" '[[ $(mcp $AT2) == *未启用* ]]' "$(mcp $AT2)"
post -X PUT -d '{"enabled":true}' $B/api/admin/v1/mcp/settings >/dev/null
R=$(post -X DELETE $B/api/admin/v1/mcp/oauth-grants/$GID)
check "后台撤销授权" '[[ $R == *已撤销* && $(mcp $AT2) == *无效* ]]' "$R"
R=$(curl -s -d "grant_type=refresh_token&refresh_token=$RT2&client_id=$CID" $B/oauth/token)
check "撤销后刷新令牌也失效" '[[ $R == *invalid_grant* ]]' "$R"
check "审计记录授权 / 拒绝 / 撤销" '[[ $(curl -s -b $J "$B/api/admin/audit/logs?page=1&pageSize=50") == *mcp_oauth_grant* && $(curl -s -b $J "$B/api/admin/audit/logs?page=1&pageSize=50") == *mcp_oauth_denied* && $(curl -s -b $J "$B/api/admin/audit/logs?page=1&pageSize=50") == *mcp_oauth_revoke* ]]' ""
L=$(loc -b $J -H "Origin: $B" -d "$FORM&csrf=$PC&decision=allow" $B/oauth/authorize); AC=$(qp "$L" code)
R=$(curl -s -d "grant_type=authorization_code&code=$AC&client_id=$CID&redirect_uri=$(enc $RU)&code_verifier=$VER" $B/oauth/token)
AT3=$(echo "$R" | J1 'd.get("access_token","")')
curl -s -d "token=$AT3" $B/oauth/revoke >/dev/null
check "客户端主动撤销（RFC 7009）" '[[ $(mcp $AT3) == *无效* ]]' ""
check "MCP Token 照常可用（老方式不受影响）" '[[ $(mcp $TK) == *result* ]]' "$(mcp $TK)"
for i in $(seq 1 10); do curl -s -d '{"redirect_uris":["'$RU'"]}' $B/oauth/register >/dev/null; done
check "注册限流" '[[ $(curl -s -d "{\"redirect_uris\":[\"$RU\"]}" $B/oauth/register) == *slow_down* ]]' ""

pkill -f "listen :18126" 2>/dev/null
rm -rf $D
echo "结果：通过 $PASS，失败 $FAILN"
