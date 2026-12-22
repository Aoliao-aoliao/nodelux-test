#!/usr/bin/env bash
# 插件与前台主题端到端测试：独立实例（端口 18120）。
set -u
B=http://127.0.0.1:18120
D=/tmp/nlx-plug
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
put()  { curl -s -b $J -X PUT -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
csrf() { CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4); }
up()   { curl -s -b $J -H "X-CSRF-Token: $CSRF" -F "checkActive=1" -F "package=@$1" ${2:+-F "replaceActiveId=$2"} $B/api/admin/frontend-theme/upload; }
# mkzip 文件名 'json 描述的文件表'
mkzip(){ python3 - "$1" "$2" <<'PY'
import zipfile,json,sys
with zipfile.ZipFile(sys.argv[1],"w") as z:
    for n,c in json.loads(sys.argv[2]).items(): z.writestr(n,c)
PY
}

pkill -f "listen :18120" 2>/dev/null; sleep 0.5
rm -rf $D; mkdir -p $D/data
( /opt/nodelux/nodelux-panel serve --listen :18120 --data $D/data > $D/panel.log 2>&1 & )
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
csrf
CS=$(post -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password | grep -oE "[0-9a-f]{64}")
post -H "X-CSRF-Token: $CS" -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password >/dev/null
curl -s -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login >/dev/null; csrf
check "准备：管理员登录" '[[ -n $CSRF ]]' ""

echo "== 1 插件"
R=$(curl -s -b $J $B/api/admin/plugins/)
check "内置插件两个：流媒体检测（开）、本地保险箱（关）" '[[ $(echo "$R" | J1 "[(p[\"id\"],p[\"state\"]) for p in d[\"data\"]]") == "[('"'"'streaming-unlock'"'"', '"'"'enabled'"'"'), ('"'"'local-vault'"'"', '"'"'disabled'"'"')]" ]]' "${R:0:300}"
check "后台页面拿到的插件开关含流媒体检测" '[[ $(curl -s -b $J $B/admin/servers) == *"\"plugins\":{\"local-vault\":false,\"streaming-unlock\":true}"* ]]' ""
R=$(put -d '{"enabled":false}' $B/api/admin/plugins/streaming-unlock)
check "停用流媒体检测 → 入口隐藏" '[[ $R == *"\"state\":\"disabled\""* && $(curl -s -b $J $B/admin/servers) == *"\"streaming-unlock\":false"* ]]' "${R:0:200}"
put -d '{"enabled":true}' $B/api/admin/plugins/streaming-unlock >/dev/null
R=$(put -d '{"enabled":true}' $B/api/admin/plugins/local-vault)
check "启用本地保险箱" '[[ $R == *"\"state\":\"enabled\""* && $(curl -s -b $J $B/admin/servers) == *"\"local-vault\":true"* ]]' ""
# 开着的页面能收到插件开关变化（首页和节点页的实时通道）
wsnote(){ python3 - "$1" <<'PY'
import socket,base64,os,sys,time
s=socket.create_connection(("127.0.0.1",18120)); k=base64.b64encode(os.urandom(16)).decode()
s.send(f"GET {sys.argv[1]} HTTP/1.1\r\nHost: 127.0.0.1:18120\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {k}\r\nSec-WebSocket-Version: 13\r\n\r\n".encode())
s.settimeout(1); b=b""; end=time.time()+8
while time.time()<end and b"plugins_change" not in b:
    try: b+=s.recv(65536)
    except socket.timeout: pass
print("yes" if b"plugins_change" in b else "no")
PY
}
WSN=$(post -d '{"name":"推送测试","status":1}' $B/admin/servers/add | grep -oE '"sid":"[a-z0-9]+"' | cut -d'"' -f4)
wsnote "/ws/stats?view=home" > $D/ws1 & W1=$!
wsnote "/ws/stats/$WSN" > $D/ws2 & W2=$!
sleep 2; put -d '{"enabled":false}' $B/api/admin/plugins/local-vault >/dev/null
wait $W1 $W2; put -d '{"enabled":true}' $B/api/admin/plugins/local-vault >/dev/null
check "已经打开的页面收到插件开关变化，不用刷新" '[[ $(cat $D/ws1) == yes && $(cat $D/ws2) == yes ]]' "$(cat $D/ws1 $D/ws2)"
check "不存在的插件 → 404" '[[ $(put -d "{\"enabled\":true}" $B/api/admin/plugins/evil) == *PLUGIN_NOT_FOUND* ]]' ""
check "插件市场可用；开发者模式默认关，打开要再验证身份" '[[ $(curl -s -b $J $B/api/admin/packages/market) == *'"'"'"packages":'"'"'* && $(curl -s -b $J $B/api/admin/packages/dev-mode) == *'"'"'"enabled":false'"'"'* && $(put -d "{\"enabled\":true}" $B/api/admin/packages/dev-mode) == *REAUTH_REQUIRED* ]]' ""
check "插件资源消耗接口正常" '[[ $(curl -s -b $J $B/api/admin/plugins/usage) == *streaming-unlock* ]]' ""

echo "== 2 主题包校验"
echo "not a zip" > $D/bad.zip
check "不是 zip → 拒绝" '[[ $(up $D/bad.zip) == *不是有效的\ zip* ]]' ""
mkzip $D/noidx.zip '{"theme.json":"{\"id\":\"abc\",\"name\":\"x\"}"}'
check "缺 index.html → 拒绝" '[[ $(up $D/noidx.zip) == *缺少\ index.html* ]]' ""
mkzip $D/off.zip '{"theme.json":"{\"id\":\"nodelux-fake\",\"name\":\"x\"}","index.html":"<html></html>"}'
check "冒用官方前缀 nodelux- → 拒绝" '[[ $(up $D/off.zip) == *官方保留* ]]' ""
mkzip $D/badid.zip '{"theme.json":"{\"id\":\"../x\",\"name\":\"x\"}","index.html":"<html></html>"}'
check "id 不合法 → 拒绝" '[[ $(up $D/badid.zip) == *小写字母* ]]' ""
mkzip $D/trav.zip '{"theme.json":"{\"id\":\"trav-theme\",\"name\":\"T\"}","index.html":"<html></html>","../../escape.txt":"pwned","a/../../escape2.txt":"pwned"}'
R=$(up $D/trav.zip)
check "压缩包里的 ../ 路径被丢弃，不会写到主题目录外" '[[ $R == *installed* && ! -e $D/data/escape.txt && ! -e $D/escape.txt && ! -e $D/data/themes/escape.txt && ! -e $D/escape2.txt ]]' "$R"

echo "== 3 上传、预览、启用"
mkzip $D/t.zip '{"my-theme/theme.json":"{\"id\":\"my-theme\",\"name\":\"我的主题\",\"version\":\"1.2.0\",\"author\":\"me\"}","my-theme/index.html":"<!doctype html><html><head><title>t</title></head><body>MY-THEME-MARKER v1<script src=\"app.js\"></script></body></html>","my-theme/app.js":"console.log(1)","my-theme/.env":"SECRET=1"}'
R=$(up $D/t.zip)
check "上传主题（包了一层目录也能识别）" '[[ $R == *"\"action\":\"installed\""* && $R == *我的主题* && $R == *1.2.0* ]]' "$R"
R=$(curl -s -b $J $B/api/admin/frontend-theme)
check "主题列表里有它，还没启用" '[[ $R == *my-theme* && $R == *"\"active\":null"* ]]' "${R:0:300}"
check "隐藏文件不会被安装" '[[ ! -e $D/data/themes/my-theme/.env ]]' ""
check "没启用时首页仍是原样" '[[ $(curl -s $B/) != *MY-THEME-MARKER* ]]' ""
R=$(put -d '{"id":"my-theme"}' $B/api/admin/frontend-theme/preview)
check "开预览：只有当前管理员看到新首页，访客不变" '[[ $(curl -s -b $J $B/) == *MY-THEME-MARKER* && $(curl -s $B/) != *MY-THEME-MARKER* ]]' "$R"
check "主题首页带资源基准路径" '[[ $(curl -s -b $J $B/) == *"<base href=\"/theme-assets/my-theme/\">"* ]]' ""
put -d '{"id":null}' $B/api/admin/frontend-theme/preview >/dev/null
check "结束预览" '[[ $(curl -s -b $J $B/) != *MY-THEME-MARKER* ]]' ""
R=$(put -d '{"id":"my-theme"}' $B/api/admin/frontend-theme)
check "启用后访客看到新首页" '[[ $R == *"\"active\":\"my-theme\""* && $(curl -s $B/) == *MY-THEME-MARKER* ]]' "$R"
check "主题资源能访问，类型正确" '[[ $(curl -s -o /dev/null -w "%{http_code} %{content_type}" $B/theme-assets/my-theme/app.js) == "200 text/javascript"* ]]' ""
check "theme.json、目录穿越、不存在的主题都 404" '[[ $(curl -s -o /dev/null -w "%{http_code}" $B/theme-assets/my-theme/theme.json) == 404 && $(curl -s -L -o /dev/null -w "%{http_code}" --path-as-is $B/theme-assets/my-theme/../../panel.db) == 404 && $(curl -s -o /dev/null -w "%{http_code}" $B/theme-assets/nope/app.js) == 404 ]]' ""
check "其他前台页面不受影响" '[[ $(curl -s -o /dev/null -w "%{http_code}" $B/network-quality) == 200 ]]' ""

echo "== 4 更新、删除"
mkzip $D/t2.zip '{"theme.json":"{\"id\":\"my-theme\",\"name\":\"我的主题\",\"version\":\"1.3.0\"}","index.html":"<html><head></head><body>MY-THEME-MARKER v2</body></html>"}'
R=$(up $D/t2.zip)
check "替换正在使用的主题要先确认" '[[ $R == *THEME_ACTIVE_CONFIRM_REQUIRED* && $(curl -s $B/) == *v1* ]]' "$R"
R=$(up $D/t2.zip my-theme)
check "确认后更新，访客立即看到新版本" '[[ $R == *"\"action\":\"updated\""* && $(curl -s $B/) == *v2* ]]' "$R"
put -d '{"id":""}' $B/api/admin/frontend-theme >/dev/null
check "停用后恢复原首页" '[[ $(curl -s $B/) != *MY-THEME-MARKER* ]]' ""
put -d '{"id":"my-theme"}' $B/api/admin/frontend-theme >/dev/null
R=$(curl -s -b $J -X DELETE -H "X-CSRF-Token: $CSRF" $B/api/admin/frontend-theme/my-theme)
check "卸载正在使用的主题：先换回原首页再删" '[[ $R == *已删除* && ! -e $D/data/themes/my-theme && $(curl -s $B/) != *MY-THEME-MARKER* && $(curl -s -b $J $B/api/admin/frontend-theme) == *"\"broken\":[]"* ]]' "$R"
check "没登录不能上传" '[[ $(curl -s -o /dev/null -w "%{http_code}" -F "package=@$D/t.zip" $B/api/admin/frontend-theme/upload) == 401 ]]' ""

pkill -f "listen :18120" 2>/dev/null
rm -rf $D
echo "结果：通过 $PASS，失败 $FAILN"
