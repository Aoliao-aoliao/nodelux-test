#!/usr/bin/env bash
# 照普通用户的点法设一遍：只点「保存口令」、什么都不改就建定时备份、填好 WebDAV 点「保存并检测」，再看是不是真的生效。
# 面板（18290）+ 假 WebDAV（18291）+ 真浏览器。
set -u
B=http://127.0.0.1:18290
D=/tmp/nlx-sui
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: ${3:0:600}"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
get()  { curl -s -b $J "$@"; }
gcode(){ curl -s -o /dev/null -w "%{http_code} %{redirect_url}" "$@"; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)" 2>/dev/null; }
sq()   { python3 -c "import sqlite3,sys; c=sqlite3.connect('$D/data/nodelux.db',timeout=10); r=c.execute(sys.argv[1],sys.argv[2:]).fetchone(); c.commit(); c.close(); print(r[0] if r else '')" "$@"; }
if ! { command -v google-chrome && command -v npm; } >/dev/null; then echo "  跳过：这台机器没有 Chrome"; echo "结果：通过 0，失败 0"; exit 0; fi

stop() { pkill -f "nlx-sui" 2>/dev/null; pkill -f "listen 127.0.0.1:18290" 2>/dev/null; sleep 0.5; }
stop; rm -rf $D; mkdir -p $D/data $D/dav
cat > $D/dav.py <<'PY'
import base64, http.server, os, sys
R = sys.argv[1]
class H(http.server.BaseHTTPRequestHandler):
    def run(self, act):
        body = self.rfile.read(int(self.headers.get('Content-Length') or 0))
        good = self.headers.get('Authorization') == 'Basic ' + base64.b64encode(b'u:DAV_ok').decode()
        self.send_response(act(os.path.join(R, os.path.basename(self.path.rstrip('/'))), body) if good else 401); self.end_headers()
    def do_MKCOL(self): self.run(lambda p, b: 405)
    def do_PUT(self): self.run(lambda p, b: open(p, 'wb').write(b) and 201)
    def do_DELETE(self): self.run(lambda p, b: 204 if os.path.exists(p) and os.remove(p) is None else 404)
    def log_message(self, *a): pass
http.server.HTTPServer(('127.0.0.1', 18291), H).serve_forever()
PY
(exec -a nlx-sui-dav python3 $D/dav.py $D/dav) &
/opt/nodelux/nodelux-panel serve --listen 127.0.0.1:18290 --data $D/data > $D/panel.log 2>&1 &
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
csrf() { CSRF=$(get $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4); }
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null; csrf
post -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password >/dev/null
rm -f $J; curl -s -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login >/dev/null; csrf
post -d '{}' $B/api/admin/v1/auth/second-factor/reminder/actions/snooze >/dev/null   # 「建议开启 2FA」的提醒 1.5 秒后弹出来，会挡住要点的按钮
HERE=$(cd "$(dirname "$0")" && pwd); mkdir -p $D/pw; (cd $D/pw && npm init -y >/dev/null 2>&1; npm i -s playwright-core@1.49 >/dev/null 2>&1)
ui() { R=$(NODE_PATH=$D/pw/node_modules node $HERE/ui-crawl/saved-setup.js $B Test-Pass-123 "$@" 2>&1); echo "$R"; }
T=$B/api/admin/scheduled-tasks
runtask(){ local r j; r=$(post -X POST $T/$TID/run-now); j=$(echo "$r" | J1 "d['data']['jobId']"); for i in $(seq 1 30); do r=$(get $T/jobs/$j); [[ $r == *completed* || $r == *failed* ]] && break; sleep 1; done; echo "$r"; }
newest(){ get $B/api/admin/database-backups | J1 "sorted(b['name'] for b in d['data']['backups'])[-1]"; }

echo "== 1 只点「保存口令」"
check "设之前访客能打开" '[[ $(gcode $B/) == 200* ]]' "$(gcode $B/)"
ui passphrase open-sesame-9; check "页面上设好口令" '[[ $R == *全部正常* ]]' "见上面的「不对」"
R=$(gcode $B/); check "访客真的要先输口令" '[[ $R == 302*"/access/passphrase"* ]]' "$R"
R=$(curl -s -H "Content-Type: application/json" -d '{"passphrase":"open-sesame-9","returnTo":"/"}' $B/api/site-access/validate-passphrase); check "刚设的口令能用" '[[ $R == *returnTo* ]]' "$R"

echo "== 2 没配 WebDAV，直接建定时备份"
ui task; check "页面上建好定时备份，写明只存本机" '[[ $R == *全部正常* ]]' "见上面的「不对」"
TID=$(get "$T?runLimit=5" | J1 "[t['id'] for t in d['data']['tasks'] if t['type']=='database_backup'][0]"); check "任务存下来了" '[[ -n $TID ]]' "$(get "$T?runLimit=5" | head -c 400)"
R=$(runtask); check "备份成功，不因为没配 WebDAV 报错" '[[ $R == *completed* && $R != *failed* ]]' "$R"
R=$(get "$T?runLimit=5"); check "运行记录写明没有同步" '[[ $R == *"WebDAV 未启用"* || $R == *webdavSkipped* ]]' "$R"
check "面板日志没有上传失败的报错" '! grep -q "WebDAV 同步失败" $D/panel.log' "$(grep WebDAV $D/panel.log | tail -2)"

echo "== 3 之后再配 WebDAV"
ui webdav http://127.0.0.1:18291 u DAV_ok; check "页面上配好 WebDAV" '[[ $R == *全部正常* ]]' "见上面的「不对」"
sleep 1; R=$(runtask); N=$(newest); check "原来的任务不用改，自动开始上传" '[[ $R == *completed* && -n $N && -s $D/dav/$N ]]' "$N / $(ls $D/dav) / $R"
ui storage; check "数据与存储页写明会同步 WebDAV" '[[ $R == *"· 同步 WebDAV"* && $R != *未启用自动备份* && $R != *只存在本机* ]]' "$R"
echo "== 4 本期校准过，再改流量统计方向；自动识别到的 IPv6 看得见、存完还在"
G=1073741824; V6=2606:4700:4700::1111; SID=$(post -d '{"name":"node-a","status":1}' $B/admin/servers/add | J1 "d['data']['sid']")
post -d "{\"traffic_limit\":$((1000*G)),\"traffic_calibration_value\":$((340*G))}" $B/admin/servers/$SID/edit >/dev/null
sq "UPDATE servers SET host='8.8.8.8', ipv6=? WHERE sid=?" $V6 $SID >/dev/null   # 探针连上时识别到的地址就是这样直接写进数据库的，编辑页没填过
ui direction $SID $V6; check "改方向时提醒本期已用不会重算；编辑页和列表都看得到 IPv6" '[[ $R == *全部正常* ]]' "见上面的「不对」"
R=$(get $B/api/admin/v1/servers/$SID/detail | J1 "d['data']['server']['traffic_direction'], d['data']['server']['traffic_calibration_value']//$G"); check "方向存下来了，已用还是校准的数" '[[ $R == "out 340" ]]' "$R"
R=$(sq "SELECT ipv6 FROM servers WHERE sid=?" $SID); check "只改了方向，自动识别到的 IPv6 没有被清掉" '[[ $R == "$V6" ]]' "存完变成：${R:-空的}"
check "面板日志没有报错" '! grep -qE "level=ERROR|panic" $D/panel.log' "$(grep -E 'level=ERROR|panic' $D/panel.log | head -3)"
stop; rm -rf $D
echo "结果：通过 $PASS，失败 $FAILN"
[[ $FAILN == 0 ]]
