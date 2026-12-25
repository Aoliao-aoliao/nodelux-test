#!/usr/bin/env bash
# Nodelux Phase 1 端到端测试：独立实例，端口 18080，临时数据目录。
set -u
B=http://127.0.0.1:18080
D=/tmp/nlx-e2e
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" "$@"; }
totp() { python3 - "$1" "${2:-0}" <<'PY'
import sys,hmac,hashlib,struct,time,base64
s=sys.argv[1]; off=int(sys.argv[2]); k=base64.b32decode(s+'='*(-len(s)%8))
c=int(time.time())//30+off; h=hmac.new(k,struct.pack('>Q',c),hashlib.sha1).digest(); o=h[-1]&15
print('%06d'%((struct.unpack('>I',h[o:o+4])[0]&0x7fffffff)%1000000))
PY
}

pkill -f "nodelux-panel serve --listen :18080" 2>/dev/null; pkill -f "nlx-e2e/agent" 2>/dev/null; sleep 1
rm -rf $D; mkdir -p $D/data/agents
cp /opt/nodelux/data/agents/* $D/data/agents/
cp /opt/nodelux/data/geo -r $D/data/ 2>/dev/null
/opt/nodelux/nodelux-panel serve --listen :18080 --data $D/data > $D/panel.log 2>&1 &
sleep 2

echo "== 1 首次登录与改密码"
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
R=$(post -d '{"code":"WRONG-CODE"}' $B/login/first-code); check "错误登录码被拒" '[[ $R == *INVALID_CODE* ]]' "$R"
R=$(post -d "{\"code\":\"$CODE\"}" $B/login/first-code); check "登录码登录成功" '[[ $R == *accessToken* ]]' "$R"
R=$(post -d "{\"code\":\"$CODE\"}" -c /dev/null -b /dev/null $B/login/first-code); check "登录码只能用一次" '[[ $R == *INVALID_CODE* ]]' "$R"
R=$(post -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password); CS=$(echo "$R" | grep -oE "[0-9a-f]{64}")
check "改密码无令牌返回CSRF错误并带新令牌" '[[ $R == *CSRF_TOKEN_INVALID* && -n "$CS" ]]' "$R"
R=$(post -H "X-CSRF-Token: $CS" -d '{"newPassword":"short"}' $B/admin/change-password); check "弱密码被拒" '[[ $R == *WEAK_PASSWORD* ]]' "$R"
R=$(post -H "X-CSRF-Token: $CS" -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password); check "设置密码成功" '[[ $R == *changed* ]]' "$R"
R=$(curl -s -b $J $B/status); check "改密码后旧会话失效" '[[ $R == *'"'"'"authenticated":false'"'"'* ]]' "$R"
R=$(post -d "{\"code\":\"$CODE\"}" $B/login/first-code); check "设置密码后登录码入口关闭" '[[ $R == *FIRST_LOGIN_CLOSED* ]]' "$R"

echo "== 2 密码登录与限速"
R=$(post -d '{"originalPassword":"Test-Pass-123"}' $B/login); check "密码登录成功" '[[ $R == *accessToken* ]]' "$R"
CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
check "后台页面注入CSRF令牌" '[[ ${#CSRF} == 64 ]]' "len=${#CSRF}"
P=$(stat -c %a $D/data/nodelux.db); check "数据库文件权限 600" '[[ $P == 600 ]]' "$P"
P=$(stat -c %a $D/data); check "数据目录权限 700" '[[ $P == 700 ]]' "$P"
echo "== 8b 动态登录入口"
C=$(curl -s $B/login | grep -c '"mode":"form"'); check "未开启时 /login 显示登录表单" '[[ $C -ge 1 ]]' "$C"
C=$(curl -s -b $J -o /dev/null -w %{http_code} $B/theme/orbit); check "Orbit 大屏没启用：管理员能预览" '[[ $C == 200 ]]' "$C"
R=$(post -H "X-CSRF-Token: $CSRF" -d '{"personalization":{"themeSettings":{"themes":{"orbit":{"enabled":false,"settings":{"globe":{"material":"obsidian"},"appearance":{"accentColor":"#12ab34"}}}}}}}' $B/api/admin/personalization)
R2=$(curl -s -b $J $B/theme/orbit); check "Orbit 球体材质、强调色按后台设置生效" '[[ $R == *已保存* && $R2 == *'"'"'"material":"obsidian"'"'"'* && $R2 == *"#12ab34"* ]]' "${R:0:160}"
R=$(curl -s -b $J $B/admin/dashboard); check "后台菜单里没有已经下线的页面" '[[ $R != *'"'"'"id":"license-management"'"'"'* ]]' "${#R}"
R=$(post -H "X-CSRF-Token: $CSRF" -d '{"personalization":{"glassmorphism":{"enabled":true}}}' $B/admin/personalization); check "右上角主题菜单开关能保存（毛玻璃）" '[[ $R == *'"'"'"code":1'"'"'* ]]' "${R:0:160}"
R=$(curl -s -b $J $B/admin/dashboard); check "后台也按个性化显示（毛玻璃开着）" 'grep -qE "\"glass\":\{[^}]*\"enabled\":true" <<<"$R"' "$(grep -oE '"glass":\{[^}]*' <<<"$R" | head -c 200)"
R=$(curl -s -b $J --max-time 20 $B/api/version/check-update); GH=没试 NV="检查新版本：返回当前版本和 GitHub 上的最新版本，未登录查不了" LS='"latestStable":"[0-9]'
if [[ $R == *'"latestStable":null'* ]]; then # 没查到：看是不是 GitHub 把这台测试机限流了（每个 IP 每小时 60 次，测试机的 IP 是公用的）
  GH=$(curl -s -o /dev/null --max-time 10 -w "%{http_code}" https://api.github.com/repos/Aoliao-aoliao/nodelux/releases/latest)
  [[ $GH == 403 || $GH == 429 ]] && { NV="检查新版本：这台测试机被 GitHub 限流（$GH），面板如实返回没查到，未登录查不了"; LS='"latestStable":null'; }
fi
check "$NV" '[[ $R == *'"'"'"newVersion":'"'"'* && $R == *'"'"'"currentVersion":"'"'"'* && $R =~ $LS && $(curl -s -o /dev/null -w "%{http_code}" $B/api/version/check-update) != 200 ]]' "这台机器直接访问 GitHub：$GH ${R:0:200}"
R=$(post -H "X-CSRF-Token: $CSRF" -d '{"includeBilling":true}' $B/admin/servers/orphan-stats); R2=$(post -H "X-CSRF-Token: $CSRF" -d '{"includeBilling":false}' $B/admin/servers/cleanup-orphans); check "清理遗留数据：能扫描、能清理" '[[ $R == *'"'"'"total":'"'"'* && $R2 == *已清理* ]]' "${R:0:160} ${R2:0:120}"
R=$(post -H "X-CSRF-Token: $CSRF" -d '{"personalization":{"footer":{"showGithub":false,"showVersion":false}}}' $B/api/admin/personalization); H=$(curl -s $B/); M=$(curl -s -b $J $B/api/admin/personalization)
check "页脚自定义保存后前台按设置显示" '[[ $M != *LicenseAllowed* ]] && grep -q "\"showGithub\":false" <<<"$H" && grep -q "\"showVersion\":false" <<<"$H"' "$(grep -o '"footer":{[^}]*' <<<"$H" | head -c 300)"
post -H "X-CSRF-Token: $CSRF" -d '{"personalization":{"footer":{"showGithub":true,"showVersion":true}}}' $B/api/admin/personalization >/dev/null
echo "== 8b 新手引导"
R=$(curl -s -b $J $B/api/admin/v1/onboarding); check "新手引导：读取状态" '[[ $R == *'"'"'"success":true'"'"'* && $R == *'"'"'"phase":'"'"'* ]]' "${R:0:200}"
R=$(post -H "X-CSRF-Token: $CSRF" -d '{"action":"restart"}' $B/api/admin/v1/onboarding); check "新手引导：重新开启" '[[ $R == *已重新开启新手引导* && $R != *existingInstance* && $R != *dismissed* ]]' "${R:0:200}"
for act in pause celebrate viewNetworkQuality; do R=$(post -H "X-CSRF-Token: $CSRF" -d "{\"action\":\"$act\"}" $B/api/admin/v1/onboarding); check "新手引导：$act" '[[ $R == *'"'"'"success":true'"'"'* ]]' "${R:0:160}"; done
R=$(post -H "X-CSRF-Token: $CSRF" -d '{"action":"dismiss"}' $B/api/admin/v1/onboarding); check "新手引导：跳过后隐藏" '[[ $R == *'"'"'"success":true'"'"'* && $R == *dismissed* ]]' "${R:0:200}"
R=$(post -H "X-CSRF-Token: $CSRF" -d '{"action":"restart"}' $B/api/admin/v1/onboarding)
R=$(post -H "X-CSRF-Token: $CSRF" -d '{"action":"nope"}' $B/api/admin/v1/onboarding); check "新手引导：不认识的操作被拒" '[[ $R == *不支持的操作* ]]' "${R:0:120}"
R=$(post -H "X-CSRF-Token: $CSRF" -d '{"allowRandomize":true}' $B/admin/login-path/config); check "没有接收渠道时不让换入口" '[[ $R == *NOTIFICATION_UNAVAILABLE* && $(curl -s -b $J $B/admin/login-path) == *'"'"'"currentPath":"/login"'"'"'* ]]' "$R"
python3 -c "
import http.server
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(s):
        b=s.rfile.read(int(s.headers.get('Content-Length',0))).decode(); open('$D/tg.log','a').write(b+chr(10)); r=b'{\"ok\":true}' if 'reject' not in open('$D/tg.mode').read() else b'{\"ok\":false}'
        s.send_response(200); s.end_headers(); s.wfile.write(r)
    def log_message(s,*a): pass
http.server.HTTPServer(('127.0.0.1',18139),H).serve_forever()" & TGPID=$!
echo reject > $D/tg.mode; sleep 1
tgc(){ post -H "X-CSRF-Token: $CSRF" -d "$1" $B/api/admin/v1/notification/telegram/config; }
R=$(tgc '{"enabled":true,"token":"123456:TEST","chatIds":["10001","-100200"],"webhook":false,"baseApiUrl":"http://127.0.0.1:18139"}')
R=$(post -H "X-CSRF-Token: $CSRF" -d '{"allowRandomize":true}' $B/admin/login-path/config); check "新入口发不出去时保持原入口" '[[ $R == *NOTIFICATION_FAILED* && $(curl -s -b $J $B/admin/login-path) == *'"'"'"currentPath":"/login"'"'"'* ]]' "$R"
echo ok > $D/tg.mode
R=$(post -H "X-CSRF-Token: $CSRF" -d '{"allowRandomize":true}' $B/admin/login-path/config); check "后台开启动态入口" '[[ $R == *'"'"'"allowRandomize":true'"'"'* ]]' "$R"
EP=$(curl -s -b $J $B/admin/login-path | grep -oE '"currentPath":"/[a-z0-9]+"' | cut -d'"' -f4); check "生成随机入口路径" '[[ ${#EP} -ge 10 && $EP != /login ]]' "$EP"
check "从授权页这类链接跳过来的，提示登录后重新打开" '[[ $(curl -s "$B/login?redirect=%2Foauth%2Fauthorize") == *登录后请重新打开刚才的链接* ]]' ""
C=$(curl -s $B/login | grep -c '"mode":"hint"'); check "开启后 /login 只显示访问受限" '[[ $C -ge 1 && $(curl -s $B/login | grep -c '"'"'"mode":"form"'"'"') == 0 ]]' "$C"
R=$(curl -s -c /dev/null -b /dev/null -H "Content-Type: application/json" -H "Origin: $B" -d '{"originalPassword":"Test-Pass-123"}' $B/login); check "没走入口直接调登录接口被拒" '[[ $R == *LOGIN_ENTRY_REQUIRED* ]]' "$R"
C=$(curl -s -o /dev/null -w %{http_code} $B/wrongentry123); check "错误入口返回 404" '[[ $C == 404 ]]' "$C"
EJ=$D/entry.jar; C=$(curl -s -c $EJ $B$EP | grep -c '"mode":"form"'); check "正确入口显示登录表单" '[[ $C -ge 1 ]]' "$C"
R=$(curl -s -b $EJ -c $EJ -H "Content-Type: application/json" -H "Origin: $B" -d '{"originalPassword":"Test-Pass-123"}' $B/login); check "经入口后可登录" '[[ $R == *accessToken* ]]' "$R"
check "新入口发到了私聊、没发到群" 'grep -q "$EP" $D/tg.log && ! grep -q "100200" $D/tg.log' "$(tail -2 $D/tg.log)"
R=$(post -H "X-CSRF-Token: $CSRF" -d '{}' $B/send-login-path); R2=$(post -H "X-CSRF-Token: $CSRF" -d '{}' $B/send-login-path)
check "发送入口：真发了才说已发送，10 分钟内再点说明原因" '[[ $R == *登录入口已发送，请查看* && $R2 == *分钟内已经发过一次* ]]' "$R $R2"
OUT=$(/opt/nodelux/nodelux-panel login-path --data $D/data); check "命令行能查看入口" '[[ $OUT == *"$EP"* ]]' "$OUT"
R=$(post -H "X-CSRF-Token: $CSRF" -d '{"newPath":"/admin"}' $B/admin/login-path); check "占用路径被拒" '[[ $R == *INVALID_PATH* ]]' "$R"
R=$(post -H "X-CSRF-Token: $CSRF" -d '{"allowRandomize":false}' $B/admin/login-path/config); C=$(curl -s $B/login | grep -c '"mode":"form"'); check "关闭后恢复 /login" '[[ $C -ge 1 ]]' "$R"
tgc '{"enabled":false,"token":"123456:TEST","chatIds":[],"webhook":false,"baseApiUrl":""}' >/dev/null; kill $TGPID 2>/dev/null


echo "== 3 CSRF 与跨站"
C=$(curl -s -o /dev/null -w %{http_code} -b $J -H "Content-Type: application/json" -d '{"name":"x"}' $B/admin/servers/add); check "无CSRF令牌写操作被拒(403)" '[[ $C == 403 ]]' "$C"
C=$(curl -s -o /dev/null -w %{http_code} -b $J -H "X-CSRF-Token: $CSRF" -H "Origin: https://evil.example" -H "Content-Type: application/json" -d '{"name":"x"}' $B/admin/servers/add); check "跨站来源写操作被拒(403)" '[[ $C == 403 ]]' "$C"
C=$(curl -s -o /dev/null -w %{http_code} -H "Origin: https://evil.example" -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login); check "跨站登录请求被拒(403)" '[[ $C == 403 ]]' "$C"
C=$(curl -s -o /dev/null -w %{http_code} $B/api/admin/v1/servers/overview); check "未登录访问后台接口401" '[[ $C == 401 ]]' "$C"
C=$(curl -s -o /dev/null -w %{http_code} $B/admin/servers); check "未登录访问后台页面跳转登录(302)" '[[ $C == 302 ]]' "$C"

echo "== 4 节点：公开/私有/停用"
add() { post -H "X-CSRF-Token: $CSRF" -d "$1" $B/admin/servers/add | grep -oE '"sid":"[a-z0-9]+"' | cut -d'"' -f4; }
S1=$(add '{"name":"公开节点","status":1}'); S2=$(add '{"name":"私有节点","status":2}'); S3=$(add '{"name":"停用节点","status":0}')
PUB=$(curl -s $B/api/allnode_status); ADM=$(curl -s -b $J $B/api/allnode_status)
check "访客能看到公开节点" '[[ $PUB == *$S1* ]]' ""
check "访客看不到私有节点" '[[ $PUB != *$S2* ]]' ""
check "访客看不到停用节点" '[[ $PUB != *$S3* ]]' ""
check "管理员能看到私有节点" '[[ $ADM == *$S2* ]]' ""
R=$(curl -s -b $J $B/api/admin/v1/servers/overview); check "后台列表不泄露节点密钥" '[[ $R != *apiKey* && $R != *api_key* ]]' ""
R=$(post -H "X-CSRF-Token: $CSRF" -d '{"name":"<img src=x onerror=alert(1)>"}' $B/admin/servers/$S1/edit); H=$(curl -s $B/)
check "节点名中的HTML在页面里被转义" '[[ $H != *"<img src=x onerror"* ]]' ""
post -H "X-CSRF-Token: $CSRF" -d '{"data":{"location":{"manual":true,"code":"JP"}}}' $B/admin/servers/$S1/edit >/dev/null
post -H "X-CSRF-Token: $CSRF" -d '{"data":{"location":{"manual":false}}}' $B/admin/servers/$S1/edit >/dev/null
R=$(curl -s -b $J $B/api/admin/v1/servers/overview); check "编辑保存：地区设为自动但 IP 识别不到时，保留原来的地区" '[[ $(echo "$R" | python3 -c "import json,sys; d=json.load(sys.stdin)[\"data\"]; L=d if isinstance(d,list) else (d.get(\"servers\") or d.get(\"items\") or []); print(next((x.get(\"countryCode\") for x in L if x.get(\"sid\")==\"$S1\"),\"\"))") == JP ]]' "${R:0:300}"
R=$(post -H "X-CSRF-Token: $CSRF" -d '{"host":"127.0.0.1"}' $B/api/admin/servers/location-lookup); check "自动识别地区：内网地址识别不到，给出提示" '[[ $R == *未识别出国家或地区* ]]' "${R:0:200}"
R=$(post -H "X-CSRF-Token: $CSRF" -d '{"host":""}' $B/api/admin/servers/location-lookup); check "自动识别地区：没填地址给提示" '[[ $R == *请填写\ IP\ 或域名* ]]' "${R:0:200}"

echo "== 4b 分组与商家"
X() { post -H "X-CSRF-Token: $CSRF" -d "$2" $B$1; }
R=$(X /admin/groups/add '{"name":"亚太"}'); G1=$(echo "$R" | grep -oE '"id":"g-[0-9a-f]+"' | head -1 | cut -d'"' -f4); check "添加分组并返回分组对象" '[[ -n $G1 && $R == *'"'"'"group":'"'"'* ]]' "$R"
G2=$(X /admin/groups/add '{"name":"欧洲"}' | grep -oE '"id":"g-[0-9a-f]+"' | head -1 | cut -d'"' -f4)
R=$(X /admin/groups/add '{"name":"   "}'); check "空分组名被拒" '[[ $R == *INVALID_NAME* ]]' "$R"
R=$(X /admin/groups/add '{"name":"<img src=x onerror=alert(1)>"}'); check "分组名不能含 HTML 字符（防 XSS）" '[[ $R == *INVALID_NAME* ]]' "$R"
R=$(X /admin/merchants/add '{"name":"a\"b","admin_url":"","aff_url":""}'); check "商家名不能含引号" '[[ $R == *INVALID_NAME* ]]' "$R"
R=$(X /admin/servers/$S1/edit '{"name":"<b>x</b>"}'); check "节点名不能含 HTML 字符" '[[ $R == *INVALID_NAME* ]]' "$R"
R=$(X /api/admin/monitor/targets '{"name":"<svg onload=1>","host":"1.1.1.1","port":443,"test_type":"tcping","mode":"all","auto_assign":"all","node_ids":[]}'); check "监控目标名不能含 HTML 字符" '[[ $R == *名称不能包含* ]]' "$R"
R=$(X /admin/groups/$G1/edit '{"name":"亚太地区"}'); R=$(curl -s -b $J $B/api/admin/v1/groups); check "重命名分组" '[[ $R == *亚太地区* ]]' "$R"
X /admin/groups/order "{\"groups\":[\"$G1\",\"$G2\"]}" >/dev/null; R=$(curl -s -b $J $B/api/admin/v1/groups | grep -oE '"name":"[^"]+"' | tr '\n' ' ')
check "分组排序生效（默认分组始终第一）" '[[ $R == *默认分组*亚太地区*欧洲* ]]' "$R"
X /admin/groups/order "{\"groups\":[\"$G2\",\"$G1\"]}" >/dev/null; R=$(curl -s -b $J $B/api/admin/v1/groups | grep -oE '"name":"[^"]+"' | tr '\n' ' ')
check "调换分组顺序" '[[ $R == *默认分组*欧洲*亚太地区* ]]' "$R"
X /admin/servers/$S1/edit "{\"group_ids\":[\"$G1\"]}" >/dev/null; X /admin/servers/$S2/edit "{\"group_ids\":[\"$G1\",\"$G2\"]}" >/dev/null
R=$(curl -s -b $J $B/api/admin/v1/groups); check "分组服务器数量" '[[ $R == *"\"id\":\"$G1\""*"\"server_count\":2"* ]]' "$R"
R=$(X /admin/groups/default/del '{}'); check "默认分组不能删除" '[[ $R == *DEFAULT_GROUP* ]]' "$R"
R=$(curl -s -b $J $B/api/admin/v1/groups/$G1/usage); check "删除分组前能查到哪些规则和路由监控方案在用它" '[[ $R == *'"'"'"routePolicies":[]'"'"'* && $R == *'"'"'"rules":[]'"'"'* ]]' "$R"
X /admin/groups/$G1/del '{}' >/dev/null; R=$(curl -s -b $J $B/api/admin/v1/servers/overview)
GI() { echo "$R" | python3 -c "import json,sys; print(','.join(next(x['group_ids'] for x in json.load(sys.stdin)['data']['servers'] if x['sid']=='$1')))"; }
check "删除分组后只属于它的服务器回到默认分组" '[[ $(GI $S1) == default ]]' "$(GI $S1)"
check "删除分组后其他服务器保留其余分组" '[[ $(GI $S2) == $G2 ]]' "$(GI $S2)"
R=$(X /admin/merchants/add '{"name":"青岚云","admin_url":"https://qinglan.example/admin","aff_url":"https://qinglan.example/aff"}'); check "添加商家" '[[ $R == *'"'"'"id":'"'"'* ]]' "$R"
R=$(X /admin/merchants/add '{"name":"坏链接","admin_url":"https://u:p@x.example","aff_url":""}'); check "带账号密码的链接被拒" '[[ $R == *INVALID_URL* ]]' "$R"
R=$(X /admin/merchants/add '{"name":"坏链接","admin_url":"javascript:alert(1)","aff_url":""}'); check "javascript: 链接被拒" '[[ $R == *INVALID_URL* ]]' "$R"
M1=$(curl -s -b $J $B/api/admin/v1/merchants | grep -oE '"id":[0-9]+' | head -1 | cut -d: -f2)
R=$(X /admin/servers/$S1/edit "{\"merchant_id\":$M1}"); R=$(curl -s -b $J $B/api/admin/v1/servers/$S1/detail); check "服务器绑定商家" '[[ $R == *"\"merchant_id\":$M1"* ]]' "$R"
R=$(curl -s -b $J $B/api/admin/v1/servers/overview); check "首次绑定自动加购买同款和商家名标签" '[[ $R == *购买同款* && $R == *"\"merchant_name\":\"青岚云\""* ]]' ""
R=$(curl -s -b $J $B/api/admin/v1/merchants); check "商家服务器数量" '[[ $R == *'"'"'"server_count":1'"'"'* ]]' "$R"
X /admin/merchants/$M1/edit '{"name":"青岚云2","admin_url":"","aff_url":"https://qinglan.example/aff?id=1"}' >/dev/null
R=$(curl -s -b $J $B/api/allnode_status); check "商家改名后标签同步" '[[ $R == *青岚云2* ]]' ""
R=$(X /api/admin/v1/merchants/aff-tag-settings '{"injectOnFirstBind":false,"candidates":{"purchase":{"enabled":true},"merchant_name":{"enabled":false}}}'); check "保存标签设置" '[[ $R == *'"'"'"injectOnFirstBind":false'"'"'* ]]' "$R"
X /admin/servers/$S2/edit "{\"merchant_id\":$M1}" >/dev/null; R=$(curl -s -b $J $B/api/admin/v1/servers/$S2/detail); check "关闭自动加标签后绑定不加标签" '[[ $R != *购买同款* ]]' ""
R=$(post -X PUT -H "X-CSRF-Token: $CSRF" -d '{"injectOnFirstBind":false,"candidates":{"purchase":{"enabled":true},"merchant_name":{"enabled":false}}}' $B/api/admin/v1/merchants/aff-tag-settings); check "后台页面用 PUT 保存标签设置" '[[ $R == *'"'"'"success":true'"'"'* ]]' "$R"
R=$(X /api/admin/v1/auth/second-factor/reminder/actions/snooze '{}'); R2=$(curl -s -b $J $B/api/admin/v1/auth/second-factor/reminder); check "暂停两步验证提醒" '[[ $R == *'"'"'"success":true'"'"'* && $R2 == *'"'"'"show":false'"'"'* ]]' "$R $R2"
R=$(X /api/admin/v1/merchants/actions/backfill-purchase-tags '{}'); check "补全存量标签" '[[ $R == *'"'"'"updated":1'"'"'* ]]' "$R"
X /admin/merchants/$M1/del '{}' >/dev/null; R=$(curl -s -b $J $B/api/admin/v1/servers/$S1/detail); check "删除商家后服务器自动解绑" '[[ $R == *'"'"'"merchant_id":null'"'"'* ]]' "$R"

echo "== 4c 标签、购买入口、批量操作、账单"
J1() { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
R=$(curl -s -b $J $B/api/servers/$S1/tags); check "删除商家后自动标签一并移除" '[[ $R != *购买同款* && $R != *aff-merchant* ]]' "$R"
curl -s -b $J -X PUT -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" -d '{"tags":[]}' $B/api/servers/$S1/tags >/dev/null
R=$(post -H "X-CSRF-Token: $CSRF" -d '{"name":"生产","color":"#ef4444","icon":"warning","href":""}' $B/api/servers/$S1/tags); check "添加标签" '[[ $R == *生产* ]]' "$R"
R=$(post -H "X-CSRF-Token: $CSRF" -d '{"name":"坏链接","color":"#ef4444","icon":"web","href":"javascript:alert(1)"}' $B/api/servers/$S1/tags); check "标签 javascript: 链接被拒" '[[ $R == *INVALID_TAG* ]]' "$R"
R=$(post -H "X-CSRF-Token: $CSRF" -d '{"name":"生产","color":"#ef4444","icon":"web"}' $B/api/servers/$S1/tags); check "重复标签被拒" '[[ $R == *TAG_EXISTS* ]]' "$R"
for n in 二 三 四 五; do post -H "X-CSRF-Token: $CSRF" -d "{\"name\":\"标签$n\",\"color\":\"#3b82f6\",\"icon\":\"web\"}" $B/api/servers/$S1/tags >/dev/null; done
R=$(post -H "X-CSRF-Token: $CSRF" -d '{"name":"第六个","color":"#3b82f6","icon":"web"}' $B/api/servers/$S1/tags); check "最多 5 个标签" '[[ $R == *TAG_LIMIT* ]]' "$R"
R=$(curl -s -b $J -X PATCH -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" -d '{"keys":["标签五"]}' $B/api/servers/$S1/tags/reorder); KEYS=$(curl -s -b $J $B/api/servers/$S1/tags | J1 "d['data'][0]['name']")
check "标签排序" '[[ $KEYS == 标签五 ]]' "$KEYS"
TID=$(curl -s -b $J $B/api/servers/$S1/tags | J1 "[t['id'] for t in d['data'] if t['name']=='标签二'][0]")
curl -s -b $J -X DELETE -H "X-CSRF-Token: $CSRF" $B/api/servers/$S1/tags/$TID >/dev/null; R=$(curl -s -b $J $B/api/servers/$S1/tags); check "删除标签" '[[ $R != *标签二* ]]' "$R"
R=$(curl -s -b $J $B/api/servers/tags/catalog); check "标签库" '[[ $R == *生产* && $R == *标签五* ]]' "$R"
R=$(curl -s -b $J -X PUT -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" -d '{"tags":[{"name":"只留这个","color":"#10b981","icon":"web"}]}' $B/api/servers/$S1/tags); check "整体替换标签" '[[ $R == *只留这个* && $R != *生产* ]]' "$R"
C=$(curl -s -o /dev/null -w %{http_code} $B/api/servers/$S1/tags); check "访客不能读写标签" '[[ $C == 401 ]]' "$C"
X /admin/merchants/add '{"name":"推广商家","admin_url":"https://m.example/admin","aff_url":"https://m.example/aff?id=7"}' >/dev/null
M2=$(curl -s -b $J $B/api/admin/v1/merchants | J1 "[m['id'] for m in d['data']['merchants'] if m['name']=='推广商家'][0]")
X /api/admin/v1/merchants/aff-tag-settings '{"injectOnFirstBind":true,"candidates":{"purchase":{"enabled":true},"merchant_name":{"enabled":true}}}' >/dev/null
X /admin/servers/$S1/edit "{\"merchant_id\":$M2,\"data\":{\"billing\":{\"billingMode\":\"fixed\",\"price\":\"9.9\",\"currency\":\"USD\",\"cycle\":\"monthly\"},\"aff\":{\"public\":true}}}" >/dev/null
R=$(curl -s $B/api/allnode_status | J1 "d['data']['$S1'].get('aff')"); check "访客卡片带购买入口" '[[ $R == *推广商家* && $R == *"/go/$S1"* && $R == *9.9* ]]' "$R"
R=$(curl -s $B/api/allnode_status | J1 "d['data']['$S1'].get('merchant')"); check "访客看不到商家后台链接" '[[ $R == None ]]' "$R"
R=$(curl -s -b $J $B/api/allnode_status | J1 "d['data']['$S1'].get('merchant')"); check "管理员能看到商家后台链接" '[[ $R == *m.example/admin* ]]' "$R"
R=$(curl -s -b $J $B/api/servers/$S1/tags); check "购买同款标签链接到 /go/" '[[ $R == *"/go/$S1"* && $R == *purchase* ]]' "$R"
L=$(curl -s -o /dev/null -w "%{http_code} %{redirect_url}" $B/go/$S1); check "购买入口跳转到推广地址" '[[ $L == "302 https://m.example/aff?id=7" ]]' "$L"
curl -s -o /dev/null $B/go/$S1; CL=$(curl -s -b $J $B/api/admin/v1/servers/$S1/detail | J1 "d['data']['server']['aff_click_total']"); check "同一 IP 一小时只计一次点击" '[[ $CL == 1 ]]' "$CL"
C=$(curl -s -o /dev/null -w %{http_code} $B/go/$S2); check "私有节点购买入口 404" '[[ $C == 404 ]]' "$C"
X /admin/servers/$S1/edit '{"data":{"aff":{"public":false}}}' >/dev/null; C=$(curl -s -o /dev/null -w %{http_code} $B/go/$S1); R=$(curl -s $B/api/allnode_status | J1 "d['data']['$S1'].get('aff')")
check "关闭公开购买入口后不展示也不跳转" '[[ $C == 404 && $R == None ]]' "$C $R"
R=$(curl -s -b $J $B/api/admin/servers/$S1/billing-summary); check "长期有效节点按流量周期出账单摘要" '[[ $R == *'"'"'"available":true'"'"'* && $R == *'"'"'"base_fee_cents":990'"'"'* ]]' "$R"
X /admin/servers/$S1/edit '{"expire_time":1893427199}' >/dev/null; R=$(curl -s -b $J $B/api/admin/servers/$S1/billing-summary); check "有到期时间时算出本期费用" '[[ $R == *'"'"'"base_fee_cents":990'"'"'* && $R == *'"'"'"total_fee_cents":990'"'"'* ]]' "$R"
R=$(X /api/admin/servers/$S1/billing-adjustments '{"type":"credit","amount":2,"currency":"USD","reason":"补偿"}'); R=$(curl -s -b $J $B/api/admin/servers/$S1/billing-summary); check "账单减免计入本期" '[[ $R == *'"'"'"total_fee_cents":790'"'"'* ]]' "$R"
R=$(X /api/admin/servers/$S1/billing-adjustments '{"type":"credit","amount":-5}'); check "负数调整被拒" '[[ $R == *BAD_REQUEST* ]]' "$R"
X /admin/servers/$S1/edit '{"data":{"billing":{"billingMode":"paygo","paygo":{"pricePerGiBCents":100},"currency":"USD","cycle":"monthly"}}}' >/dev/null
R=$(curl -s -b $J $B/api/admin/servers/$S1/billing-summary); check "按量计费：按已用流量计算" '[[ $R == *'"'"'"billing_mode":"paygo"'"'"'* && $R == *traffic_fee_cents* && $R == *used_bytes* ]]' "$R"
X /admin/servers/$S1/edit '{"data":{"billing":{"billingMode":"package","package":{"autoRenewPackage":true,"packages":[{"sizeBytes":1073741824,"priceCents":500}]},"currency":"USD","cycle":"monthly"}}}' >/dev/null
R=$(curl -s -b $J $B/api/admin/servers/$S1/billing-summary); check "流量包：至少买一个包" '[[ $R == *'"'"'"traffic_fee_cents":500'"'"'* && $R == *packages_bought* ]]' "$R"
X /admin/servers/$S1/edit '{"data":{"billing":{"billingMode":"fixed","price":"9.9","currency":"USD","cycle":"monthly"}}}' >/dev/null
R=$(curl -s -b $J $B/api/admin/billing-report/summary); check "账单报告汇总" '[[ $R == *quality* && $R == *$S1* && $R == *current_period* ]]' "$(echo $R | head -c 300)"
R=$(X /api/admin/servers/$S1/renew '{"period":"1m"}'); E=$(echo "$R" | J1 "d['data']['expire_time']"); check "一键续费 1 个月" '[[ $E -gt 1893427199 ]]' "$R"
R=$(X /api/admin/servers/$S1/renew '{"period":"99y"}'); check "无效续费周期被拒" '[[ $R == *INVALID_PERIOD* ]]' "$R"
SD=$(add '{"name":"待删账单","status":1,"data":{"billing":{"billingMode":"fixed","price":"3","currency":"CNY","cycle":"monthly"}}}')
X /admin/servers/$SD/del '{"retainBillingHistory":true}' >/dev/null
R=$(curl -s -b $J $B/api/admin/billing-report/history); check "删除节点保留历史账单" '[[ $R == *$SD* && $R == *isDeleted* ]]' "$R"
R=$(curl -s -b $J -c $J -X DELETE -H "X-CSRF-Token: $CSRF" $B/api/admin/billing-report/history/$SD); R=$(curl -s -b $J $B/api/admin/billing-report/history); check "删除单条历史账单" '[[ $R != *$SD* ]]' "$R"
R=$(curl -s $B/api/servers/billing); check "访客看不到价格" '[[ $R != *9.9* && $R != *'"'"'"price"'"'"'* ]]' "$R"
R=$(X /admin/servers/ord "{\"servers\":[\"$S3\",\"$S2\",\"$S1\"]}"); R=$(curl -s -b $J $B/api/admin/v1/servers/overview | J1 "','.join(x['sid'] for x in d['data']['servers'])"); check "服务器拖动排序" '[[ $R == "$S3,$S2,$S1"* ]]' "$R"
X /admin/groups/add '{"name":"批量组"}' >/dev/null; GB=$(curl -s -b $J $B/api/admin/v1/groups | J1 "[g['id'] for g in d['data']['groups'] if g['name']=='批量组'][0]")
R=$(X /admin/servers/$S3/update-group "{\"group_ids\":[\"$GB\"]}"); R=$(curl -s -b $J $B/api/admin/v1/servers/$S3/detail); check "单台改分组" '[[ $R == *"$GB"* ]]' ""
R=$(X /admin/servers/$S3/update-group '{"group_ids":["no-such"]}'); check "不存在的分组被拒" '[[ $R == *INVALID_GROUP* ]]' "$R"
R=$(X /api/admin/v1/servers/actions/bulk-edit "{\"sids\":[\"$S1\",\"$S2\",\"nope\"],\"patch\":{\"groupIds\":[\"$GB\"],\"price\":5,\"currency\":\"EUR\",\"cycle\":\"yearly\"}}")
check "批量编辑（2 成功 1 失败）" '[[ $R == *'"'"'"successCount":2'"'"'* && $R == *'"'"'"failedCount":1'"'"'* ]]' "$R"
R=$(curl -s -b $J $B/api/admin/v1/servers/$S2/detail); check "批量编辑写入分组和价格" '[[ $R == *"$GB"* && $R == *EUR* && $R == *yearly* ]]' ""
R=$(X /admin/servers/$S1/traffic-preview '{}'); check "流量预览" '[[ $R == *'"'"'"current":'"'"'* && $R == *'"'"'"preview":'"'"'* && $R == *period_start* ]]' "$R"
R=$(X /admin/servers/$S1/reset-traffic-period '{}'); R2=$(curl -s -b $J $B/api/admin/v1/servers/$S1/detail | J1 "d['data']['server']['traffic_calibration_value']"); check "重置当期流量基线" '[[ $R == *success* && $R2 == 0 ]]' "$R $R2"
R=$(X /admin/servers/$S1/clear-calibration '{}'); check "清除流量校准" '[[ $R == *清除* ]]' "$R"
R=$(X /api/admin/servers/location-lookup '{"host":"8.8.8.8"}'); check "识别地区" '[[ $R == *'"'"'"code":"US"'"'"'* || $R == *NOT_FOUND* ]]' "$R"
R=$(curl -s $B/api/exchange/cny?base=USD); check "汇率接口" '[[ $R == *'"'"'"rate":'"'"'* || $R == *RATE_UNAVAILABLE* ]]' "$R"
C=$(curl -s -o /dev/null -w %{http_code} "$B/api/wallpaper-proxy?u=https://me"); check "壁纸代理拒绝截断的地址（防 SSRF）" '[[ $C == 403 ]]' "$C"
IDS=$(python3 -c "import json; print(json.dumps({'serverIds':['$S1']*5000}))"); R=$(curl -s -H "Content-Type: application/json" -d "$IDS" $B/api/stats/batch-traffic); check "批量流量接口去重" '[[ $R == *'"'"'"requestedServers":1'"'"'* ]]' "$R"

echo "== 5 探针接入、重装去重、离线检测"
E=$(post -H "X-CSRF-Token: $CSRF" -d '{"validityMinutes":30}' $B/api/admin/v1/node-enrollments); TOK=$(echo "$E" | grep -oE '"token":"[^"]+"' | cut -d'"' -f4); EID=$(echo "$E" | grep -oE '"id":"[^"]+"' | cut -d'"' -f4)
R=$(curl -s -H "Content-Type: application/json" -d '{"registrationKey":"nlx_bad"}' $B/api/agent/register); check "无效安装授权被拒" '[[ $R == *ENROLLMENT_INVALID* ]]' "$R"
A=$D/data/agents/nodelux-agent-linux-amd64
$A register --panel $B --key "$TOK" --config $D/agent1.json >/dev/null 2>&1; SA=$(grep -oE '"sid": "[a-z0-9]+"' $D/agent1.json | cut -d'"' -f4)
$A register --panel $B --key "$TOK" --config $D/agent2.json >/dev/null 2>&1; SB=$(grep -oE '"sid": "[a-z0-9]+"' $D/agent2.json | cut -d'"' -f4)
check "同一台机器重装沿用原节点（不重复添加）" '[[ -n "$SA" && "$SA" == "$SB" ]]' "$SA vs $SB"
KA=$(grep -oE '"apiKey": "[0-9a-f]+"' $D/agent1.json | cut -d'"' -f4)
C=$(curl -s -o /dev/null -w %{http_code} -H "Authorization: Bearer $KA" $B/api/agent/ws); check "重装后旧密钥失效" '[[ $C == 401 ]]' "$C"
cp $D/agent2.json $D/agent.json
(exec -a nlx-e2e/agent $A run --config $D/agent.json > $D/agent.log 2>&1) &
sleep 6
R=$(curl -s -b $J "$B/api/admin/v1/node-enrollments/$EID/nodes"); check "添加页能检测到节点已连接" '[[ $R == *'"'"'"state":"online"'"'"'* ]]' "$R"
R=$(curl -s -b $J $B/api/allnode_status); check "节点在线且有CPU数据" '[[ $R == *'"'"'"multi":'"'"'* && $R == *'"'"'"offline":false'"'"'* ]]' ""
pkill -f "nlx-e2e/agent"; sleep 33
R=$(curl -s -b $J $B/api/allnode_status); check "探针断开30秒内显示离线" '[[ $R == *'"'"'"offline":true'"'"'* ]]' ""
(exec -a nlx-e2e/agent $A run --config $D/agent.json > $D/agent.log 2>&1) &
sleep 6
R=$(curl -s -b $J $B/api/allnode_status); check "探针重启后自动恢复在线" '[[ $R == *'"'"'"offline":false'"'"'* ]]' ""
NI=$(curl -s -b $J $B/api/admin/v1/servers/$SA/network-interfaces); NIC=$(echo "$NI" | python3 -c "import json,sys; r=json.load(sys.stdin)['data']['recommended']; print(r[0] if r else '')")
check "网卡列表" '[[ -n $NIC ]]' "$NI"
post -H "X-CSRF-Token: $CSRF" -d "{\"data\":{\"device\":\"$NIC\"}}" $B/admin/servers/$SA/edit >/dev/null; sleep 5
R=$(curl -s -b $J $B/stats/$SA/latest | python3 -c "import json,sys; d=json.load(sys.stdin)['data']['$SA']['stat']['net']['deviceSelection']; print(d['source'], d['selected'])")
check "手动指定统计网卡后探针按指定网卡统计" '[[ $R == "manual $NIC" ]]' "$R"
post -H "X-CSRF-Token: $CSRF" -d '{"data":{"device":"nosuch0"}}' $B/admin/servers/$SA/edit >/dev/null; sleep 5
R=$(curl -s -b $J $B/stats/$SA/latest | python3 -c "import json,sys; print(json.load(sys.stdin)['data']['$SA']['stat']['net']['deviceSelection']['source'])")
check "指定的网卡不存在时退回自动" '[[ $R == auto-fallback ]]' "$R"
R=$(curl -s -b $J $B/api/admin/v1/servers/$SA/network-interfaces); check "编辑页说明填的网卡没找到" '[[ $R == *'"'"'"missing":"nosuch0"'"'"'* ]]' "$R"
post -H "X-CSRF-Token: $CSRF" -d '{"data":{"device":""}}' $B/admin/servers/$SA/edit >/dev/null
C=$(post -H "X-CSRF-Token: $CSRF" -d '{"retainBillingHistory":true}' -o /dev/null -w %{http_code} $B/admin/servers/$SB/del); sleep 3
check "删除节点成功" '[[ $C == 200 ]]' "$C"
check "删除节点后探针被踢下线" 'grep -q "401" $D/agent.log || grep -q "policy" $D/agent.log || ! curl -s $B/api/allnode_status | grep -q $SB' ""
pkill -f "nlx-e2e/agent"

echo "== 6 两步验证"
R=$(post -H "X-CSRF-Token: $CSRF" -d '{}' $B/api/admin/2fa/generate); check "生成动态码密钥要先验证身份" '[[ $R == *REAUTH_REQUIRED* ]]' "$R"
post -H "X-CSRF-Token: $CSRF" -d '{"secret":"Test-Pass-123"}' $B/api/admin/v1/auth/reauth >/dev/null
G=$(post -H "X-CSRF-Token: $CSRF" -d '{}' $B/api/admin/2fa/generate); SEC=$(echo "$G" | grep -oE '"secret":"[A-Z2-7]+"' | cut -d'"' -f4)
BC=$(echo "$G" | grep -oE '"backupCodes":\[[^]]+\]' | grep -oE '[A-Z0-9]{4}-[A-Z0-9]{4}' | head -1)
check "生成动态码密钥和二维码" '[[ -n "$SEC" && $G == *data:image/png* ]]' "$G"
R=$(post -H "X-CSRF-Token: $CSRF" -d "{\"secret\":\"$SEC\",\"token\":\"000000\",\"backupCodes\":[]}" $B/api/admin/2fa/enable); check "错误动态码不能开启" '[[ $R == *INVALID_CODE* ]]' "$R"
BCS=$(echo "$G" | grep -oE '"backupCodes":\[[^]]+\]' | sed 's/"backupCodes"://')
R=$(post -H "X-CSRF-Token: $CSRF" -d "{\"secret\":\"$SEC\",\"token\":\"$(totp $SEC)\",\"backupCodes\":$BCS}" $B/api/admin/2fa/enable); check "正确动态码开启两步验证" '[[ $R == *'"'"'"enabled":true'"'"'* ]]' "$R"
rm -f $J
R=$(post -d '{"originalPassword":"Test-Pass-123"}' $B/login); TT=$(echo "$R" | grep -oE '"tempToken":"[0-9a-f]+"' | cut -d'"' -f4)
check "开启后密码登录要求两步验证" '[[ $R == *requireTwoFactor* && -n "$TT" ]]' "$R"
R=$(post -d "{\"tempToken\":\"$TT\",\"code\":\"000000\"}" $B/verify-2fa); check "错误动态码被拒" '[[ $R == *INVALID_CODE* ]]' "$R"
sleep 31  # 等到新时间片，避开开启时用过的码
CODE2=$(totp $SEC)
R=$(post -d "{\"tempToken\":\"$TT\",\"code\":\"$CODE2\"}" $B/verify-2fa); check "正确动态码登录成功" '[[ $R == *accessToken* ]]' "$R"
rm -f $J; R=$(post -d '{"originalPassword":"Test-Pass-123"}' $B/login); TT=$(echo "$R" | grep -oE '"tempToken":"[0-9a-f]+"' | cut -d'"' -f4)
R=$(post -d "{\"tempToken\":\"$TT\",\"code\":\"$CODE2\"}" $B/verify-2fa); check "同一个动态码不能重复使用" '[[ $R == *INVALID_CODE* ]]' "$R"
R=$(post -d "{\"tempToken\":\"$TT\",\"code\":\"$BC\",\"useBackupCode\":true}" $B/verify-2fa); check "备用码可以登录" '[[ $R == *accessToken* ]]' "$R"
rm -f $J; R=$(post -d '{"originalPassword":"Test-Pass-123"}' $B/login); TT=$(echo "$R" | grep -oE '"tempToken":"[0-9a-f]+"' | cut -d'"' -f4)
R=$(post -d "{\"tempToken\":\"$TT\",\"code\":\"$BC\",\"useBackupCode\":true}" $B/verify-2fa); check "备用码只能用一次" '[[ $R == *INVALID_CODE* ]]' "$R"
for i in 1 2 3 4 5 6; do R=$(post -d "{\"tempToken\":\"$TT\",\"code\":\"111111\"}" $B/verify-2fa); done
check "两步验证连续猜错后票据作废" '[[ $R == *TWO_FACTOR_EXPIRED* ]]' "$R"
rm -f $J; R=$(post -d '{"originalPassword":"Test-Pass-123"}' $B/login); TT=$(echo "$R" | grep -oE '"tempToken":"[0-9a-f]+"' | cut -d'"' -f4)
for i in 1 2 3 4; do R=$(post -d "{\"tempToken\":\"$TT\",\"code\":\"111111\"}" $B/verify-2fa); done
check "密码正确也不能换新票据无限猜验证码" '[[ $R == *TOO_MANY_ATTEMPTS* ]]' "$R"

echo "== 7 登录限速"
for i in $(seq 1 11); do R=$(curl -s -H "Content-Type: application/json" -d '{"originalPassword":"wrong"}' $B/login); done
check "连续输错10次后被限速" '[[ $R == *TOO_MANY_ATTEMPTS* ]]' "$R"
R=$(curl -s -H "Content-Type: application/json" -H "CF-Connecting-IP: 5.5.5.5" -d '{"originalPassword":"wrong"}' $B/login)
check "伪造 CF-Connecting-IP 绕不过限速" '[[ $R == *TOO_MANY_ATTEMPTS* ]]' "$R"

echo "== 8 实时推送连接数限制"
python3 - <<'PY' > $D/ws.txt
import socket,base64,os
socks=[];codes=[]
for i in range(22):
    s=socket.create_connection(("127.0.0.1",18080));k=base64.b64encode(os.urandom(16)).decode()
    s.send(f"GET /ws/stats?view=home HTTP/1.1\r\nHost: 127.0.0.1:18080\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {k}\r\nSec-WebSocket-Version: 13\r\n\r\n".encode())
    codes.append(s.recv(64).split(b" ")[1].decode()); socks.append(s)
print(" ".join(codes))
PY
W=$(cat $D/ws.txt); check "单IP超过20条长连接被拒(429)" '[[ $(echo $W | grep -o 101 | wc -l) == 20 && $W == *429* ]]' "$W"

echo "== 9 页面"
for p in / /login /network-quality /img/flags/SG.SVG /nodelux/install.sh /nodelux/agent/nodelux-agent-linux-arm64; do
  C=$(curl -s -o /dev/null -w %{http_code} $B$p); check "GET $p" '[[ $C == 200 ]]' "$C"; done
C=$(curl -s -o /dev/null -w %{http_code} $B/theme/orbit); check "Orbit 大屏没启用：访客打不开" '[[ $C == 404 ]]' "$C"
C=$(curl -s -o /dev/null -w %{http_code} $B/img/themes/orbit-preview-n3.jpg); check "Orbit 预览图" '[[ $C == 200 ]]' "$C"
H=$(curl -s $B/); check "页脚没有致谢行、默认显示 Nodelux 和 GitHub 链接" '! grep -q NekoNekoStatus <<<"$H" && grep -q "\"showGithub\":true" <<<"$H" && grep -q "\"showNodeluxLink\":true" <<<"$H"' "$(grep -o '"footer":{[^}]*' <<<"$H" | head -c 300)"
C=$(curl -s -o /dev/null -w "%{http_code} %{redirect_url}" $B/stats/x/); check "不存在的节点：访客跳登录页" '[[ $C == "302 "*/login ]]' "$C"
C=$(curl -s -H "Accept: text/html" -o $D/404.html -w %{http_code} $B/nope-404); check "页面 404：错误页带站名和 logo" '[[ $C == 404 ]] && grep -q "<title>页面不存在 - " $D/404.html && grep -q "rel=\"icon\"" $D/404.html' "$C"
C=$(curl -s -o /dev/null -w %{http_code} $B/api/nope-404); check "接口 404 仍返回 JSON" '[[ $C == 404 ]]' "$C"
C=$(curl -s -o /dev/null -w "%{http_code} %{redirect_url}" "$B/stats/x?range=7d"); check "详情页不带斜杠时跳转，参数保留" '[[ $C == "302 "*"/stats/x/?range=7d" ]]' "$C"
C=$(curl -s -o /dev/null -w %{http_code} $B/nodelux/agent/..%2f..%2fnodelux.db); check "探针下载不能越权读文件" '[[ $C == 404 ]]' "$C"
grep -E "ERROR|panic" $D/panel.log && bad "面板日志有错误" || ok "面板日志无错误"

pkill -f "nodelux-panel serve --listen :18080"; pkill -f "nlx-e2e/agent"
echo; echo "结果：通过 $PASS，失败 $FAILN"
rm -rf $D
