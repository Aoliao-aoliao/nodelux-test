#!/usr/bin/env bash
# Nodelux 第 7 步端到端测试：访问模式 / 站点口令 / 临时令牌 / 分享链接 / 会话 / 个性化 / 公开素材 / 安全设置。独立实例（端口 18089）。
set -u
B=http://127.0.0.1:18089
D=/tmp/nlx-acc
J=$D/jar; G=$D/guest; J2=$D/jar2
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
gcode(){ curl -s -o /dev/null -w "%{http_code} %{redirect_url}" -b $G -c $G "$@"; }

pkill -f "listen :18089" 2>/dev/null; sleep 1
rm -rf $D; mkdir -p $D/data
/opt/nodelux/nodelux-panel serve --listen :18089 --data $D/data > $D/panel.log 2>&1 &
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
SA=$(post -d '{"name":"node-a"}' $B/admin/servers/add | grep -oE '"sid":"[a-z0-9]+"' | cut -d'"' -f4)
SB=$(post -d '{"name":"node-b"}' $B/admin/servers/add | grep -oE '"sid":"[a-z0-9]+"' | cut -d'"' -f4)
check "准备两个节点" '[[ -n $SA && -n $SB ]]' "$SA/$SB"

echo "== 1 公开模式（默认）"
R=$(curl -s -b $J $B/api/admin/v1/access-control); check "默认公开" '[[ $R == *'"'"'"mode":"public"'"'"'* && $R == *'"'"'"hasPassphrase":false'"'"'* ]]' "$R"
check "访客能看首页" '[[ $(gcode $B/) == 200* ]]' "$(gcode $B/)"
check "访客能看节点数据" '[[ $(gcode $B/api/allnode_status) == 200* ]]' ""

echo "== 2 口令模式"
R=$(post -d '{"mode":"passphrase"}' $B/api/admin/v1/access-control/mode); check "没设口令不能切换" '[[ $R == *PASSPHRASE_NOT_SET* ]]' "$R"
R=$(post -d '{"passphrase":"ab"}' $B/api/admin/v1/access-control/passphrase); check "口令长度校验" '[[ $R == *INVALID_PASSPHRASE* ]]' "$R"
R=$(post -d '{"passphrase":"open-sesame-1"}' $B/api/admin/v1/access-control/passphrase); check "只存口令，模式不变" '[[ $R == *open-sesame-1* && $R == *'"'"'"mode":"public"'"'"'* ]]' "$R"
R=$(post -d '{"passphrase":"open-sesame-1","enable":true}' $B/api/admin/v1/access-control/passphrase); check "存口令时一起切到口令模式" '[[ $R == *'"'"'"mode":"passphrase"'"'"'* && $(gcode $B/) == 302* ]]' "$R"
post -d '{"mode":"public"}' $B/api/admin/v1/access-control/mode >/dev/null
R=$(post -d '{"mode":"passphrase"}' $B/api/admin/v1/access-control/mode); check "切换到口令模式" '[[ $R == *'"'"'"mode":"passphrase"'"'"'* ]]' "$R"
R=$(gcode $B/); check "访客首页跳到口令页" '[[ $R == 302*"/access/passphrase?return=%2F" ]]' "$R"
R=$(curl -s $B/api/allnode_status); check "访客接口返回需要口令" '[[ $R == *PASSPHRASE_REQUIRED* ]]' "$R"
check "口令页能打开" '[[ $(gcode $B/access/passphrase) == 200* ]]' "$(gcode $B/access/passphrase)"
check "登录页和静态资源不受影响" '[[ $(gcode $B/login) == 200* && $(gcode $B/health) == 200* ]]' ""
check "管理员不受影响" '[[ $(curl -s -o /dev/null -w %{http_code} -b $J $B/) == 200 ]]' ""
check "口令模式不拦外部消息、插件页面的资源" '[[ $(curl -s $B/api/inbound/nosuch) == *not_found* && $(curl -s -o /dev/null -w %{http_code} $B/plugin-ui-sdk/v1/kit.css) == 200 ]]' "$(curl -s $B/api/inbound/nosuch)"
R=$(curl -s -b $G -c $G -H "Content-Type: application/json" -d '{"passphrase":"wrong","returnTo":"/"}' $B/api/site-access/validate-passphrase); check "错误口令被拒" '[[ $R == *PASSPHRASE_INVALID* ]]' "$R"
R=$(curl -s -b $G -c $G -H "Content-Type: application/json" -d '{"passphrase":"open-sesame-1","returnTo":"//evil.example/x"}' $B/api/site-access/validate-passphrase)
check "口令正确且外站跳转被改成 /" '[[ $R == *'"'"'"returnTo":"/"'"'"'* ]]' "$R"
check "输入口令后能看首页" '[[ $(gcode $B/) == 200* ]]' "$(gcode $B/)"
check "输入口令后能看接口" '[[ $(gcode $B/api/allnode_status) == 200* ]]' ""
R=$(post -X DELETE $B/api/admin/v1/access-control/passphrase); check "口令模式下不能清除口令" '[[ $R == *PASSPHRASE_IN_USE* ]]' "$R"
post -d '{"passphrase":"open-sesame-2"}' $B/api/admin/v1/access-control/passphrase >/dev/null
R=$(gcode $B/); check "换口令后旧访客需重新输入" '[[ $R == 302* ]]' "$R"

echo "== 3 严格私有 + 临时访问令牌"
post -d '{"mode":"private"}' $B/api/admin/v1/access-control/mode >/dev/null
R=$(gcode $B/); check "私有模式首页跳登录" '[[ $R == 302*/login ]]' "$R"
R=$(curl -s $B/api/allnode_status); check "私有模式接口拒绝" '[[ $R == *PRIVATE_MODE* ]]' "$R"
R=$(curl -s $B/stats/$SA/latest); check "私有模式节点数据拒绝" '[[ $R == *PRIVATE_MODE* ]]' "$R"
check "私有模式不拦外部消息和心跳" '[[ $(curl -s $B/api/inbound/nosuch) == *not_found* ]]' "$(curl -s $B/api/inbound/nosuch)"
R=$(post -d '{"expiresInSec":60}' $B/api/admin/v1/access-control/tokens); check "令牌有效期校验" '[[ $R == *5\ 分钟* ]]' "$R"
R=$(post -d '{"expiresInSec":3600,"remark":"临时看一下"}' $B/api/admin/v1/access-control/tokens)
TURL=$(echo "$R" | J1 "d['data']['shareUrl']"); TID=$(echo "$R" | J1 "d['data']['id']")
check "生成临时访问令牌" '[[ $TURL == *"/access/token?share_token="* ]]' "$R"
TPATH=${TURL#*18089}
R=$(gcode "$B$TPATH"); check "严格私有时令牌链接无效" '[[ $R == 403* ]]' "$R"
post -d '{"mode":"passphrase"}' $B/api/admin/v1/access-control/mode >/dev/null
R=$(gcode "$B$TPATH"); check "口令模式下打开令牌链接后跳首页" '[[ $R == 302*/ ]]' "$R"
check "凭令牌能看首页" '[[ $(gcode $B/) == 200* ]]' "$(gcode $B/)"
post -X POST $B/api/admin/v1/stats-share-tokens/$TID/actions/revoke >/dev/null
R=$(gcode $B/); check "撤销令牌后立即失效" '[[ $R == 302* ]]' "$R"
R=$(curl -s -o /dev/null -w %{http_code} "$B/access/token?share_token=nope"); check "无效令牌 403" '[[ $R == 403 ]]' "$R"

echo "== 4 单节点分享链接"
R=$(post -d '{"sid":"nosuch","expiresInSec":3600}' $B/api/admin/v1/stats-share-tokens); check "节点校验" '[[ $R == *INVALID_SID* ]]' "$R"
R=$(post -d "{\"sid\":\"$SA\",\"expiresInSec\":86400,\"remark\":\"给朋友\"}" $B/api/admin/v1/stats-share-tokens)
SURL=$(echo "$R" | J1 "d['data']['shareUrl']"); SID2=$(echo "$R" | J1 "d['data']['id']")
check "创建分享链接" '[[ $SURL == *"/stats/$SA/?share_token="* ]]' "$R"
rm -f $G
post -d '{"mode":"private"}' $B/api/admin/v1/access-control/mode >/dev/null
R=$(gcode "$B${SURL#*18089}"); check "严格私有时分享链接无效" '[[ $R == 302*/login ]]' "$R"
R=$(curl -s -b $J "$B/api/admin/v1/stats-share-tokens?status=active"); check "严格私有时列表里写明打不开" '[[ $R == *'"'"'"blocked":"private"'"'"'* ]]' "$(echo $R | head -c 300)"
post -d '{"mode":"passphrase"}' $B/api/admin/v1/access-control/mode >/dev/null
R=$(gcode "$B${SURL#*18089}"); check "口令模式下凭分享链接能看节点" '[[ $R == 200* ]]' "$R"
check "能读该节点数据" '[[ $(gcode $B/stats/$SA/latest) == 200* && $(gcode "$B/api/stats/$SA/bandwidth/history?range=10min") == 200* ]]' "$(gcode $B/stats/$SA/latest)"
check "不能看其他节点" '[[ $(gcode $B/stats/$SB/latest) == 401* ]]' "$(gcode $B/stats/$SB/latest)"
check "不能看全部节点" '[[ $(gcode $B/api/allnode_status) == 401* ]]' ""
check "不能看首页" '[[ $(gcode $B/) == 302* ]]' ""
post -d '{"personalization":{"navigation":{"node":{"items":{"ip-info":"admin","network-quality":"admin"}}}}}' $B/api/admin/personalization >/dev/null
R=$(curl -s -b $G "$B/api/servers/$SA/ip-info"); check "分享链接看不到仅管理员的 IP 信息" '[[ $R == *NAV_ADMIN_ONLY* ]]' "$R"
R=$(curl -s -b $G "$B/api/monitor/targets?node_id=$SA"); check "分享链接看不到仅管理员的网络质量" '[[ $R == *NAV_ADMIN_ONLY* ]]' "$R"
post -d '{"personalization":{"navigation":{"node":{"items":{"ip-info":"all","network-quality":"all"}}}}}' $B/api/admin/personalization >/dev/null
R=$(curl -s -b $J "$B/api/admin/v1/stats-share-tokens?status=active"); check "列表显示访问次数" '[[ $R == *'"'"'"accessCount":1'"'"'* && $R == *给朋友* ]]' "$(echo $R | head -c 300)"
R=$(curl -s -b $J $B/api/admin/v1/stats-share-tokens/$SID2/access-logs); check "访问日志（IP 打码）" '[[ $R == *'"'"'"ipMasked":"127.0.*.*"'"'"'* ]]' "$(echo $R | head -c 300)"
post -X POST $B/api/admin/v1/stats-share-tokens/$SID2/actions/revoke >/dev/null
check "撤销后分享链接失效" '[[ $(gcode $B/stats/$SA/latest) == 401* ]]' ""
R=$(curl -s -b $J "$B/api/admin/v1/stats-share-tokens?status=revoked"); check "已撤销列表" '[[ $(echo $R | J1 "len(d[\"data\"][\"items\"])") == 2 ]]' "$(echo $R | head -c 200)"

echo "== 5 个性化"
post -d '{"mode":"public"}' $B/api/admin/v1/access-control/mode >/dev/null; rm -f $G
R=$(curl -s -b $J $B/api/admin/personalization); check "读取个性化" '[[ $R == *wallpaper* && $R == *nodeDetail* && $R == *adminMenu* ]]' "$(echo $R | head -c 200)"
R=$(post -d '{"personalization":{"hacker":{}}}' $B/api/admin/personalization); check "未知设置项被拒" '[[ $R == *未知的设置项* ]]' "$R"
R=$(post -d '{"personalization":{"wallpaper":{"url":"javascript:alert(1)"}}}' $B/api/admin/personalization); check "脚本地址被拒" '[[ $R == *不允许* ]]' "$R"
R=$(post -d '{"personalization":{"publicUserCustomCss":{"css":"</style><script>x</script>"}}}' $B/api/admin/personalization); check "CSS 注入被拒" '[[ $R == *INVALID_SETTINGS* ]]' "$R"
R=$(post -d '{"personalization":{"branding":{"brandColor":"red"}}}' $B/api/admin/personalization); check "颜色格式校验" '[[ $R == *颜色* ]]' "$R"
R=$(post -d '{"personalization":{"branding":{"brandColor":"#123abc"}}}' $B/api/admin/personalization); check "保存品牌色" '[[ $R == *123abc* ]]' "$R"
check "前台页面带上新外观" '[[ $(curl -s $B/) == *123abc* ]]' ""
post -d '{"personalization":{"branding":{}},"action":"reset"}' $B/api/admin/personalization >/dev/null
check "恢复默认" '[[ $(curl -s $B/) != *123abc* ]]' ""
R=$(post -d '{"personalization":{"publicUserCustomCss":{"enabled":true,"css":"@media (width < 600px){a{color:#0a1b2c}}"}}}' $B/api/admin/personalization)
check "自定义 CSS 前台生效，登录页不带" '[[ $R == *已保存* && $(curl -s $B/) == *0a1b2c* && $(curl -s $B/login) != *0a1b2c* ]]' "${R:0:200}"
post -d '{"personalization":{"publicUserCustomCss":{"enabled":false},"navigation":{"admin":{"hidden":["analytics"],"order":{"tools":["log-management","scheduled-tasks"]}}}}}' $B/api/admin/personalization >/dev/null
H=$(curl -s -b $J $B/admin/dashboard); check "后台菜单按设置隐藏和排序" '[[ $H != *'"'"'"id":"analytics"'"'"'* && ${H#*'"'"'"id":"log-management"'"'"'} == *'"'"'"id":"scheduled-tasks"'"'"'* ]]' "${#H}"
post -d '{"personalization":{"navigation":{"admin":{"hidden":[]}}}}' $B/api/admin/personalization >/dev/null
check "能查登录状态" '[[ $(curl -s $B/me) == *'"'"'"authenticated":false'"'"'* && $(curl -s -b $J $B/me) == *'"'"'"authenticated":true'"'"'* ]]' "$(curl -s $B/me)"
post -d '{"personalization":{"nodeDetail":{"guestVisible":false}}}' $B/api/admin/personalization >/dev/null
check "关闭访客看详情后访客被拦" '[[ $(gcode $B/stats/$SA/) == 302* && $(gcode $B/api/stats/$SA/bandwidth/history) == 403* ]]' "$(gcode $B/stats/$SA/)"
check "首页仍对访客开放" '[[ $(gcode $B/) == 200* ]]' ""
R=$(curl -s -b $J $B/api/admin/v1/security/context); check "安全页显示访客开关" '[[ $R == *'"'"'"nodeDetail":false'"'"'* ]]' "$R"
check "安全页写明登录通知勾了什么、没有能收到的渠道，资产预览没开" '[[ $R == *'"'"'"loginFailure":true'"'"'* && $R == *'"'"'"loginSuccess":false'"'"'* && $R == *'"'"'"reachable":false'"'"'* && $R == *'"'"'"assetPreviewOn":false'"'"'* ]]' "$R"
post -d '{"personalization":{"nodeDetail":{"guestVisible":true},"tagVisibility":{"guestVisible":false}}}' $B/api/admin/personalization >/dev/null
check "重新开放详情" '[[ $(gcode $B/stats/$SA/) == 200* ]]' "$(gcode $B/stats/$SA/)"
post -d '{"name":"上海电信","host":"1.1.1.1","port":443,"test_type":"tcping","mode":"all"}' $B/api/admin/monitor/targets >/dev/null
nqnav(){ post -d "{\"personalization\":{\"navigation\":{\"public\":{\"items\":{\"network-quality\":\"$1\"}}}}}" $B/api/admin/personalization >/dev/null; }
lines(){ curl -s -H "Content-Type: application/json" -d "{\"serverIds\":[\"$SA\"],\"isp\":true}" $B/api/monitor/batch-network-summary; }
R=$(lines); check "网络质量公开时，访客首页有线路明细" '[[ $R == *上海电信* ]]' "${R:0:300}"
nqnav admin; R=$(lines); R2=$(curl -s $B/api/monitor/targets)
check "网络质量设为仅管理员后，访客首页只剩平均值，也拿不到线路清单" '[[ $R == *latencyMs* && $R != *上海电信* && $R2 == *NAV_ADMIN_ONLY* ]]' "${R:0:300} $R2"
nqnav all
R=$(curl -s -b $J $B/api/admin/v1/security/context); check "标签对访客隐藏" '[[ $R == *'"'"'"tags":false'"'"'* ]]' "$R"

echo "== 6 公开素材"
printf '\x89PNG\r\n\x1a\nxxxx' > $D/a.png; printf '<html>' > $D/a.html
up(){ curl -s -b $J -c $J -H "X-CSRF-Token: $CSRF" "$@" $B/api/admin/public-files/upload; }
R=$(up -F "file=@$D/a.png"); check "上传图片" '[[ $R == *'"'"'"url":"/media/a.png"'"'"'* ]]' "$R"
R=$(up -F "file=@$D/a.png"); check "同名素材不覆盖" '[[ $R == *FILE_EXISTS* ]]' "$R"
R=$(up -F "file=@$D/a.html"); check "非媒体文件被拒" '[[ $R == *INVALID_NAME* ]]' "$R"
R=$(up -F "file=@$D/a.png" -F "filename=../x.png"); check "路径穿越被拒" '[[ $R == *INVALID_NAME* ]]' "$R"
R=$(curl -s -b $J $B/api/admin/public-files); check "素材列表" '[[ $R == *a.png* && $R == *'"'"'"type":"image"'"'"'* ]]' "$R"
H=$(curl -s -D - -o /dev/null $B/media/a.png); check "访客能访问素材且禁止脚本" '[[ $H == *200* && $H == *sandbox* ]]' "$H"
R=$(post -d '{"public_files_rate_limit.per_minute":0}' $B/admin/setting); check "限速数值校验" '[[ $R == *1–10000* ]]' "$R"
R=$(post -X DELETE $B/api/admin/public-files/a.png); check "删除素材" '[[ $R == *已删除* && $(curl -s -o /dev/null -w %{http_code} $B/media/a.png) == 404 ]]' "$R"

echo "== 7 会话"
CODE2=$(/opt/nodelux/nodelux-panel login --data $D/data 2>/dev/null | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J2 -b $J2 -H "Content-Type: application/json" -d "{\"code\":\"$CODE2\"}" $B/login/first-code >/dev/null
R=$(curl -s -b $J $B/api/admin/v1/security/sessions); N=$(echo "$R" | J1 "len(d['data']['sessions'])")
check "列出两个会话（不暴露真实会话号）" '[[ $N == 2 && $R == *'"'"'"current":true'"'"'* && $R != *$(grep nodelux_sid $J | awk "{print \$7}")* ]]' "$(echo $R | head -c 200)"
OTHER=$(echo "$R" | J1 "[s['sessionId'] for s in d['data']['sessions'] if not s['current']][0]")
R=$(post -X POST $B/api/admin/v1/security/sessions/$OTHER/revoke); check "踢出另一个会话" '[[ $R == *'"'"'"currentRevoked":false'"'"'* ]]' "$R"
check "被踢的会话失效" '[[ $(curl -s -o /dev/null -w %{http_code} -b $J2 $B/api/admin/v1/security/sessions) == 401 ]]' ""
R=$(curl -s -b $J $B/api/admin/v1/security/revoke-all); check "一键收回选项（含远程 MCP）" '[[ $(echo $R | J1 "len(d[\"data\"][\"choices\"])") == 5 && $R == *\"mcp\"* ]]' "$R"
R=$(post -d '{"items":["sessions","guest","shareLinks","sshSessions"],"keepCurrent":true}' $B/api/admin/v1/security/revoke-all)
check "一键收回（保留当前）" '[[ $R == *'"'"'"kept":true'"'"'* && $(curl -s -o /dev/null -w %{http_code} -b $J $B/api/admin/v1/security/sessions) == 200 ]]' "$R"

echo "== 8 其他安全设置"
R=$(post -d '{"enableHSTS":true}' $B/api/admin/security/http-settings); check "HTTP 下不能开 HSTS" '[[ $R == *HTTPS_REQUIRED* ]]' "$R"
R=$(post -d '{"passwordLoginDisabled":true}' $B/api/admin/security/auth-settings); check "不能关闭唯一登录方式" '[[ $R == *NO_OTHER_LOGIN* ]]' "$R"
R=$(post -d '{"enabled":true,"domains":["javascript:x"]}' $B/api/admin/security/csp-domains); check "CSP 域名校验" '[[ $R == *INVALID_DOMAIN* ]]' "$R"
R=$(post -d '{"enabled":true,"domains":["https://cdn.example.com"]}' $B/api/admin/security/csp-domains)
H=$(curl -s -D - -o /dev/null $B/); check "CSP 白名单生效" '[[ $H == *cdn.example.com* ]]' "$(echo "$H" | grep -i content-security)"
post -d '{"enabled":false,"domains":[]}' $B/api/admin/security/csp-domains >/dev/null
R=$(curl -s -b $J $B/api/admin/security/ssh-encryption/status); check "SSH 密文状态" '[[ $R == *withSsh* ]]' "$R"
R=$(curl -s -b $J $B/api/admin/security/domain-split); check "分离域名显示未启用" '[[ $R == *未启用* ]]' "$R"
R=$(curl -s "$B/api/admin/audit/logs?pageSize=100" -b $J); check "操作写入审计" '[[ $R == *access_mode_changed* && $R == *share_link_created* && $R == *revoke_all* ]]' "$(echo $R | head -c 200)"
C=$(curl -s -o /dev/null -w %{http_code} $B/api/admin/v1/stats-share-tokens); check "未登录不能管理" '[[ $C == 401 ]]' "$C"

pkill -f "listen :18089"
echo "结果：通过 $PASS，失败 $FAILN"
rm -rf $D
