#!/usr/bin/env bash
# 前后台域名分离端到端测试：独立实例（端口 18122）。用 Host 头模拟从不同域名访问（经本机反向代理 + HTTPS）。
set -u
B=http://127.0.0.1:18122
D=/tmp/nlx-split
J=$D/jar
FRONT=www.example.com
BACK=www.example.org
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
# 经反向代理从某个域名访问（HTTPS）
# curl 带自定义 Host 时按那个域名匹配 Cookie，所以这里直接带上登录 Cookie
ck()   { awk '!/^#/ || /^#HttpOnly_/ {n=split($0,a,"\t"); if(n>=7) printf "%s=%s; ", a[6], a[7]}' $J; }
via()  { local h=$1; shift; curl -s -H "Cookie: $(ck)" -H "Host: $h" -H "X-Forwarded-Proto: https" -H "X-Real-IP: 9.9.9.9" "$@"; }
code() { local h=$1; shift; curl -s -o /dev/null -w "%{http_code}" -H "Cookie: $(ck)" -H "Host: $h" -H "X-Forwarded-Proto: https" -H "X-Real-IP: 9.9.9.9" "$@"; }
act()  { via $BACK -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" -d "$2" $B/api/admin/security/domain-split/$1; }
csrf() { CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4); }

pkill -f "listen :18122" 2>/dev/null; sleep 0.5
rm -rf $D; mkdir -p $D/data
( /opt/nodelux/nodelux-panel serve --listen :18122 --data $D/data > $D/panel.log 2>&1 & )
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
csrf
CS=$(curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password | grep -oE "[0-9a-f]{64}")
curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CS" -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password >/dev/null
curl -s -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login >/dev/null; csrf
check "准备：管理员登录" '[[ -n $CSRF ]]' ""

echo "== 1 配置与预检"
R=$(curl -s -b $J $B/api/admin/security/domain-split)
check "默认未启用，源站地址默认本机端口" '[[ $R == *"\"enabled\":false"* && $R == *"127.0.0.1:18122"* ]]' "$R"
R=$(act save '{"frontendDomain":"https://WWW.Example.com/","backendDomain":"www.example.org","sourceOrigin":""}')
check "保存草稿（自动去掉 https:// 和大写）" '[[ $R == *"\"success\":true"* && $R == *"\"publicDomain\":\"www.example.com\""* && $R == *"\"enabled\":false"* ]]' "$R"
R=$(act save '{"frontendDomain":"bad domain","backendDomain":"x.com"}')
check "域名格式不对 → 拒绝" '[[ $R == *"\"success\":false"* && $R == *格式不对* ]]' "$R"
R=$(act save '{"frontendDomain":"a.com","backendDomain":"b.com","sourceOrigin":"evil"}')
check "源站地址格式不对 → 拒绝" '[[ $R == *"\"success\":false"* && $R == *地址:端口* ]]' "$R"
R=$(curl -s -b $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" -d "{\"frontendDomain\":\"$FRONT\",\"backendDomain\":\"$BACK\"}" $B/api/admin/security/domain-split/enable)
check "不是从后台域名访问 → 不能启用（防止锁死）" '[[ $R == *"\"success\":false"* && $R == *请先用后台域名打开后台* && $(curl -s -b $J $B/api/admin/security/domain-split) == *"\"enabled\":false"* ]]' "${R:0:300}"
R=$(curl -s -H "Cookie: $(ck)" -H "Host: $BACK" -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" -d "{\"frontendDomain\":\"$FRONT\",\"backendDomain\":\"$BACK\"}" $B/api/admin/security/domain-split/precheck)
check "后台没走 HTTPS → 预检不通过" '[[ $R == *"\"success\":false"* && $R == *"没有通过 HTTPS"* ]]' "${R:0:300}"
R=$(act precheck "{\"frontendDomain\":\"$FRONT\",\"backendDomain\":\"$BACK\"}")
check "从后台域名 + HTTPS 访问 → 预检全部通过（含域名解析）" '[[ $R == *"\"success\":true"* && $(echo "$R" | J1 "all(c[\"passed\"] for c in d[\"data\"][\"checks\"]) and len(d[\"data\"][\"checks\"])==5") == True ]]' "${R:0:400}"
R=$(act snippets "{\"frontendDomain\":\"$FRONT\",\"backendDomain\":\"$BACK\"}")
check "生成反代片段：Nginx（前台拦后台路径）、宝塔、Caddy" '[[ $R == *"server_name $FRONT"* && $R == *"return 404"* && $R == *panelFrontendNginx* && $R == *"respond @admin 404"* && $R == *"reverse_proxy 127.0.0.1:18122"* && $R == *"Host \$http_host;"* ]]' "${R:0:300}"

echo "== 2 启用后"
R=$(act enable "{\"frontendDomain\":\"$FRONT\",\"backendDomain\":\"$BACK\"}")
check "启用" '[[ $R == *"\"success\":true"* && $R == *"\"enabled\":true"* ]]' "${R:0:300}"
check "前台域名：后台页面、登录页、管理接口、MCP、AI 分析都 404" '[[ $(code $FRONT $B/admin/servers) == 404 && $(code $FRONT $B/login) == 404 && $(code $FRONT $B/api/admin/security/domain-split) == 404 && $(code $FRONT -X POST $B/mcp) == 404 && $(code $FRONT $B/api/analytics/snapshot) == 404 ]]' ""
check "前台域名：首页、节点详情、网络质量正常，且不显示登录入口" '[[ $(code $FRONT $B/) == 200 && $(code $FRONT $B/network-quality) == 200 && $(via $FRONT $B/) == *'"'"'"canLogin":false'"'"'* ]]' ""
check "后台域名：后台正常；首页有入口（登录后显示“后台”，没登录显示“登录”）" '[[ $(code $BACK $B/admin/servers) == 200 && $(via $BACK $B/) == *'"'"'"admin":true'"'"'* && $(curl -s -H "Host: $BACK" -H "X-Forwarded-Proto: https" -H "X-Real-IP: 9.9.9.9" $B/) == *'"'"'"canLogin":true'"'"'* ]]' ""
check "用 IP 直接访问（经代理）：后台 404" '[[ $(code 203.0.113.10:18122 $B/admin/servers) == 404 && $(code 203.0.113.10 $B/login) == 404 ]]' ""
check "前台域名伪造 X-Forwarded-Host 也进不了后台" '[[ $(code $FRONT -H "X-Forwarded-Host: $BACK" $B/login) == 404 && $(code nope.example.com -H "X-Forwarded-Host: $BACK" $B/login) == 404 ]]' ""
check "本机直连（SSH 隧道应急）：后台可用" '[[ $(curl -s -o /dev/null -w "%{http_code}" -b $J $B/admin/servers) == 200 ]]' ""
check "伪装成本机但经过代理 → 仍然 404" '[[ $(curl -s -o /dev/null -w "%{http_code}" -b $J -H "X-Real-IP: 9.9.9.9" $B/admin/servers) == 404 ]]' ""
check "探针上报路径不受影响" '[[ $(code $FRONT $B/api/agent/ws) != 404 ]]' ""
R=$(act save '{"frontendDomain":"www.example.com","backendDomain":"nope.invalid"}')
check "已启用时把后台域名改成别的 → 需要重新预检，拒绝" '[[ $R == *"\"success\":false"* && $(curl -s -b $J $B/api/admin/security/domain-split) == *"\"adminDomain\":\"$BACK\""* ]]' "${R:0:300}"
check "审计日志有记录" '[[ $(curl -s -b $J "$B/api/admin/audit/logs?page=1&pageSize=50") == *domain_split_enable* ]]' ""

echo "== 3 关闭与应急恢复"
R=$(act disable '{}')
check "关闭分离 → 前台域名又能进后台" '[[ $R == *"\"enabled\":false"* && $(code $FRONT $B/login) != 404 ]]' "${R:0:200}"
act enable "{\"frontendDomain\":\"$FRONT\",\"backendDomain\":\"$BACK\"}" >/dev/null
check "再次启用" '[[ $(code $FRONT $B/login) == 404 ]]' ""
/opt/nodelux/nodelux-panel reset-admin --data $D/data >/dev/null 2>&1; sleep 3.5
check "命令行 reset-admin 会自动关闭分离（几秒内生效，不用重启）" '[[ $(code $FRONT $B/login) != 404 ]]' ""

pkill -f "listen :18122" 2>/dev/null
rm -rf $D
echo "结果：通过 $PASS，失败 $FAILN"
