#!/usr/bin/env bash
# 偏好端到端测试：独立实例（端口 18250）。
#   站点层：个性化 viewSettings 的 defaultSort / defaultNetwork / showIspRoutes → #ds-bootstrap 与 /api/public/bootstrap 的 preferences.site
#   账号层：PUT / GET / DELETE /api/preferences/{key}（home.sort、admin.onboarding），只给管理员
set -u
B=http://127.0.0.1:18250
D=/tmp/nlx-prefs
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
put()  { curl -s -b $J -X PUT -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
del()  { curl -s -b $J -X DELETE -H "X-CSRF-Token: $CSRF" "$@"; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print(($1))"; }
JS()   { python3 -c "import json,sys; d=json.load(sys.stdin); print(json.dumps($1, sort_keys=True))"; }

kill $(pgrep -f "listen 127.0.0.1:18250") 2>/dev/null; sleep 0.5
rm -rf $D; mkdir -p $D/data
( /opt/nodelux/nodelux-panel serve --listen 127.0.0.1:18250 --data $D/data > $D/panel.log 2>&1 & )
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
check "准备：管理员登录" '[[ -n $CSRF ]]' ""

echo "== 站点层"
R=$(curl -s $B/api/public/bootstrap)
check "没设置时：站点层为空、访客没有账号层" '[[ $(echo "$R" | JS "d[\"preferences\"]") == '"'"'{"account": null, "site": {}}'"'"' ]]' "$(echo "$R" | JS "d.get(\"preferences\")")"
post -d '{"personalization":{"viewSettings":{"defaultSort":{"type":"expiration","direction":"asc"},"defaultNetwork":"isp","showIspRoutes":false}}}' $B/api/admin/personalization >/dev/null
R=$(curl -s $B/api/public/bootstrap)
check "设了访客默认：排序、三网读数、关掉线路" '[[ $(echo "$R" | JS "d[\"preferences\"][\"site\"]") == '"'"'{"home.ispRoute": false, "home.network": "isp", "home.sort": {"direction": "asc", "type": "expiration"}}'"'"' ]]' "$(echo "$R" | JS "d[\"preferences\"]")"
post -d '{"personalization":{"viewSettings":{"defaultSort":{"type":"hacker","direction":"asc"},"defaultNetwork":"weird","showIspRoutes":"yes"}}}' $B/api/admin/personalization >/dev/null
R=$(curl -s $B/api/public/bootstrap)
check "不合法的站点设置不下发" '[[ $(echo "$R" | J1 "d[\"preferences\"][\"site\"]") == "{}" ]]' "$(echo "$R" | J1 "d[\"preferences\"]")"
post -d '{"personalization":{"viewSettings":{"defaultSort":{"type":"cpu","direction":"desc"},"defaultNetwork":"aggregate","showIspRoutes":true}}}' $B/api/admin/personalization >/dev/null
H2=$(curl -s $B/api/public/bootstrap)
check "访客页面启动数据里也有（/api/public/bootstrap）" '[[ $(echo "$H2" | J1 "d[\"preferences\"][\"site\"][\"home.sort\"][\"type\"]") == cpu ]]' ""

echo "== 账号层"
R=$(curl -s -X PUT -H "Content-Type: application/json" -d '{"value":{"type":"name","direction":"asc"}}' $B/api/preferences/home.sort); check "没登录不能存" '[[ $R == *AUTH_REQUIRED* ]]' "$R"
R=$(curl -s -b $J -X PUT -H "Content-Type: application/json" -d '{"value":{"type":"name","direction":"asc"}}' $B/api/preferences/home.sort); check "没有 CSRF 不能存" '[[ $R == *CSRF* ]]' "$R"
R=$(put -d '{"value":{"type":"name","direction":"sideways"}}' $B/api/preferences/home.sort); check "方向不对被拒" '[[ $R == *PREFERENCE_INVALID* ]]' "$R"
R=$(put -d '{"value":{"type":"bogus","direction":"asc"}}' $B/api/preferences/home.sort); check "排序方式不认识被拒" '[[ $R == *PREFERENCE_INVALID* ]]' "$R"
R=$(put -d '{"value":"isp"}' $B/api/preferences/home.network); check "只有站点 / 设备层的项不能存到账号" '[[ $R == *PREFERENCE_NOT_FOUND* ]]' "$R"
R=$(put -d '{"value":{"type":"today-traffic","direction":"desc","extra":1}}' $B/api/preferences/home.sort)
check "保存首页排序（多余字段丢掉）" '[[ $(echo "$R" | JS "d[\"data\"][\"value\"]") == '"'"'{"direction": "desc", "type": "today-traffic"}'"'"' ]]' "$R"
R=$(curl -s -b $J $B/api/public/bootstrap)
check "管理员启动数据带账号层（value + updatedAt）" '[[ $(echo "$R" | J1 "d[\"preferences\"][\"account\"][\"home.sort\"][\"value\"][\"type\"], d[\"preferences\"][\"account\"][\"home.sort\"][\"updatedAt\"] > 0") == "('"'"'today-traffic'"'"', True)" ]]' "$(echo "$R" | J1 "d[\"preferences\"]")"
check "访客看不到管理员的账号偏好" '[[ $(curl -s $B/api/public/bootstrap | J1 "d[\"preferences\"][\"account\"]") == None ]]' ""
R=$(put -d '{"value":{"status":"dismissed","mainlineCelebrated":true,"pausedUntil":null,"dismissedAt":"2026-12-18T10:00:00Z","milestones":{"viewedNetworkQuality":true}}}' $B/api/preferences/admin.onboarding)
check "保存新手引导进度" '[[ $(echo "$R" | J1 "d[\"data\"][\"value\"][\"status\"]") == dismissed ]]' "$R"
R=$(put -d '{"value":{"status":"dismissed","mainlineCelebrated":true,"pausedUntil":"昨天","dismissedAt":null,"milestones":{"viewedNetworkQuality":true}}}' $B/api/preferences/admin.onboarding); check "新手引导时间格式不对被拒" '[[ $R == *PREFERENCE_INVALID* ]]' "$R"
R=$(curl -s -b $J $B/api/preferences); check "读全部账号偏好" '[[ $(echo "$R" | J1 "sorted(d[\"data\"][\"account\"].keys())") == "['"'"'admin.onboarding'"'"', '"'"'home.sort'"'"']" ]]' "$R"
R=$(del $B/api/preferences/home.sort); check "删除首页排序" '[[ $(curl -s -b $J $B/api/preferences | J1 "sorted(d[\"data\"][\"account\"].keys())") == "['"'"'admin.onboarding'"'"']" ]]' "$R"
kill $(pgrep -f "listen 127.0.0.1:18250") 2>/dev/null; sleep 0.5
( /opt/nodelux/nodelux-panel serve --listen 127.0.0.1:18250 --data $D/data > $D/panel.log 2>&1 & )
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
check "重启后账号偏好还在" '[[ $(curl -s -b $J $B/api/preferences | J1 "d[\"data\"][\"account\"][\"admin.onboarding\"][\"value\"][\"status\"]") == dismissed ]]' ""

kill $(pgrep -f "listen 127.0.0.1:18250") 2>/dev/null
rm -rf $D
echo "结果：通过 $PASS，失败 $FAILN"
