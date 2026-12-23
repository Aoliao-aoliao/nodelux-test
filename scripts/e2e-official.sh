#!/usr/bin/env bash
# 官方插件端到端测试：面板（18181）+ 假 Cloudflare（18182）+ 一个真探针。（在线市场已取消，只测随附的官方插件）
#   2 运行周报：随附安装、预览、到点生成（没配渠道记「没有发出」）、页面、AI 工具
#   3 域名解析（DDNS）：Token、绑定已有 / 新建记录、地址变化自动更新、外部改动暂停、恢复、Token 失效与更换、频繁变化暂停、解绑、删节点
set -u
B=http://127.0.0.1:18181
CF=http://127.0.0.1:18182
D=/tmp/nlx-official
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
put()  { curl -s -b $J -X PUT -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
del()  { curl -s -b $J -X DELETE -H "X-CSRF-Token: $CSRF" "$@"; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
plug() { curl -s -b $J $B/api/admin/plugins/ | python3 -c "import json,sys; d=json.load(sys.stdin); p=[x for x in d['data'] if x['id']=='$1']; print($2 if p else 'NONE')" 2>/dev/null; }
waitst(){ local s; for i in $(seq 1 40); do s=$(plug "$1" "p[0]['state']"); [[ $s != starting && $s != stopping ]] && break; sleep 0.5; done; echo "$s"; }
pa()   { curl -s -b $J -X "$1" -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" ${3:+-d "$3"} "$B/api/plugins/$2"; }
mkt()  { curl -s -b $J "$B/api/admin/packages/market?refresh=1"; }
cfs()  { curl -s $CF/__state; }
cfset(){ curl -s -X POST -d "$1" $CF/__set >/dev/null; }

stop(){ kill $(pgrep -f "$D/panel serve") $(pgrep -f nlx-off-cf) $(pgrep -f "$D/agent") 2>/dev/null; sleep 0.5; }
stop
rm -rf $D; mkdir -p $D/data/agents $D/pk
cp /opt/nodelux/data/agents/* $D/data/agents/

# ---------- 假 Cloudflare ----------
cat > $D/cf.py <<'PY'
import http.server,json,re,urllib.parse,threading
ZONE="0123456789abcdef0123456789abcdef"
S={"tokens":{"cf-good-token-1234567890abcd":"ok","cf-good-token-0000000000wxyz":"ok"},"zones":[{"id":ZONE,"name":"example.com"}],
   "records":{"r1":{"id":"r1","type":"A","name":"home.example.com","content":"198.51.100.1","proxied":True,"ttl":1},
              "r9":{"id":"r9","type":"CNAME","name":"www.example.com","content":"example.com","proxied":True,"ttl":1}},
   "n":10,"writes":[],"fail":0}
L=threading.Lock()
class H(http.server.BaseHTTPRequestHandler):
    protocol_version="HTTP/1.1"
    def out(self,code,obj):
        b=json.dumps(obj).encode(); self.send_response(code); self.send_header("Content-Type","application/json"); self.send_header("Content-Length",str(len(b))); self.end_headers(); self.wfile.write(b)
    def body(self):
        n=int(self.headers.get("Content-Length") or 0); return json.loads(self.rfile.read(n) or b"{}") if n else {}
    def handle_any(self,method):
        u=urllib.parse.urlparse(self.path); q=urllib.parse.parse_qs(u.query); p=u.path
        with L:
            if p=="/__state": return self.out(200,S)
            if p=="/__set":
                for k,v in self.body().items():
                    if k=="record": S["records"][v["id"]].update(v)
                    elif k=="delete": S["records"].pop(v,None)
                    elif k=="revoke": S["tokens"].pop(v,None)
                    else: S[k]=v
                return self.out(200,{"ok":True})
            tok=(self.headers.get("Authorization") or "")[7:]
            if tok not in S["tokens"]: return self.out(401,{"success":False,"errors":[{"code":1000,"message":"Invalid API Token"}]})
            if S["fail"]>0 and method in("PATCH",):
                S["fail"]-=1; return self.out(503,{"success":False,"errors":[{"message":"busy"}]})
            if p=="/client/v4/user/tokens/verify": return self.out(200,{"success":True,"result":{"status":"active"}})
            if p=="/client/v4/zones": return self.out(200,{"success":True,"result":S["zones"],"result_info":{"page":1,"total_pages":1}})
            m=re.match(r"^/client/v4/zones/([^/]+)/dns_records(?:/([^/]+))?$",p)
            if not m or m.group(1)!=ZONE: return self.out(404,{"success":False,"errors":[{"message":"zone not found"}]})
            rid=m.group(2)
            if rid is None and method=="GET":
                name=(q.get("name") or [""])[0]
                return self.out(200,{"success":True,"result":[r for r in S["records"].values() if r["name"]==name]})
            if rid is None and method=="POST":
                b=self.body(); S["n"]+=1; r={"id":"r%d"%S["n"],"type":b["type"],"name":b["name"],"content":b["content"],"proxied":b.get("proxied",False),"ttl":b.get("ttl",1)}
                S["records"][r["id"]]=r; S["writes"].append(["create",r["name"],r["content"]]); return self.out(200,{"success":True,"result":r})
            r=S["records"].get(rid)
            if not r: return self.out(404,{"success":False,"errors":[{"code":81044,"message":"Record does not exist."}]})
            if method=="GET": return self.out(200,{"success":True,"result":r})
            if method=="PATCH":
                b=self.body(); r.update({"content":b["content"]}); S["writes"].append(["patch",r["name"],r["content"]]); return self.out(200,{"success":True,"result":r})
        return self.out(405,{"success":False})
    def do_GET(self): self.handle_any("GET")
    def do_POST(self): self.handle_any("POST")
    def do_PATCH(self): self.handle_any("PATCH")
    def log_message(self,*a): pass
http.server.ThreadingHTTPServer(("127.0.0.1",18182),H).serve_forever()
PY
(exec -a nlx-off-cf python3 $D/cf.py) &

# ---------- 面板 ----------
cp /opt/nodelux/nodelux-panel $D/panel
( NODELUX_PLUGIN_NET_MAP="api.cloudflare.com=$CF" $D/panel serve --listen :18181 --data $D/data > $D/panel.log 2>&1 & )
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$($D/panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
# 一台真探针（在线），地址用「编辑节点 → 地址」设成公网地址
E=$(post -d '{"validityMinutes":30}' $B/api/admin/v1/node-enrollments); ET=$(echo "$E" | grep -oE '"token":"[^"]+"' | cut -d'"' -f4)
$D/data/agents/nodelux-agent-linux-amd64 register --panel $B --key "$ET" --config $D/agent.json >/dev/null 2>&1
S1=$(grep -oE '"sid": "[a-z0-9]+"' $D/agent.json | cut -d'"' -f4)
cp $D/data/agents/nodelux-agent-linux-amd64 $D/agent; ($D/agent run --config $D/agent.json > $D/agent.log 2>&1 &)
S2=$(post -d '{"name":"备用机-东京","status":1}' $B/admin/servers/add | grep -oE '"sid":"[a-z0-9]+"' | cut -d'"' -f4)
sethost(){ post -d "{\"data\":{\"ssh\":{\"host\":\"$2\"}}}" $B/admin/servers/$1/edit >/dev/null; }
sethost $S1 203.0.113.10
for i in $(seq 1 20); do curl -s -b $J $B/api/admin/servers 2>/dev/null | grep -q '"online":true' && break; sleep 0.5; done
check "准备：面板、一台在线节点" '[[ -n $CSRF && -n $S1 && -n $S2 ]]' "$S1 $S2"

echo "== 1 插件市场（只有随附官方插件）"
R=$(mkt)
check "市场只列随附官方插件，没有在线目录" '[[ $(echo "$R" | J1 "sorted(set(x[\"source\"] for x in d[\"data\"][\"packages\"]))") == "['"'"'bundled'"'"']" && $(echo "$R" | J1 "d[\"data\"][\"url\"]") == None ]]' "${R:0:300}"
R=$(post -d '{"market":"nlx-mkt","type":"plugin"}' $B/api/admin/packages/install); check "在线市场装不了（提示手动上传）" '[[ $R == *PLUGIN_NOT_FOUND* ]]' "$R"

echo "== 2 运行周报"
grants(){ mkt | J1 "json.dumps([x[\"grants\"] for x in d[\"data\"][\"packages\"] if x[\"id\"]==\"$1\"][0])"; }
put -d "{\"grants\":$(grants nodelux-weekly-report),\"pending\":true}" $B/api/admin/plugins/nodelux-weekly-report/approve >/dev/null
R=$(post -d '{"bundled":"nodelux-weekly-report"}' $B/api/admin/packages/install)
check "随附安装「运行周报」（不用联网），批准后直接运行" '[[ $R == *'"'"'"action":"installed"'"'"'* && $(waitst nodelux-weekly-report) == enabled && $(plug nodelux-weekly-report "p[0][\"official\"]") == True ]]' "$R $(plug nodelux-weekly-report "p[0]['error']")"
post -d '{"name":"快到期-大阪","status":1,"expire_time":'$(( $(date +%s) + 3*86400 ))'}' $B/admin/servers/add >/dev/null
post -d '{"name":"停用的机器","status":0,"expire_time":'$(( $(date +%s) + 3*86400 ))'}' $B/admin/servers/add >/dev/null
R=$(pa GET nodelux-weekly-report/overview)
check "概览：默认每周一 9 点，下一次发送时间" '[[ $(echo "$R" | J1 "d[\"data\"][\"settings\"][\"weekday\"], d[\"data\"][\"settings\"][\"hour\"], d[\"data\"][\"nextAt\"] > 0, d[\"data\"][\"reports\"]") == "周一 9 True []" ]]' "$R"
R=$(pa POST nodelux-weekly-report/preview)
check "预览一份：节点数、到期机器（停用的不算）、正文" '[[ $(echo "$R" | J1 "d[\"data\"][\"report\"][\"nodeCount\"], d[\"data\"][\"report\"][\"expiry\"][\"total\"]") == "3 1" && $R == *快到期-大阪* && $R == *【流量】* && $R == *【在线】* ]]' "${R:0:400}"
R=$(curl -s -b $J $B/api/admin/plugins/nodelux-weekly-report/settings)
check "设置表单（频率 / 时刻 / 提醒线）" '[[ $(echo "$R" | J1 "list(d[\"data\"][\"schema\"][\"properties\"].keys())") == "['"'"'frequency'"'"', '"'"'weekday'"'"', '"'"'hour'"'"', '"'"'trafficAlertPercent'"'"', '"'"'expiryDays'"'"']" ]]' "$R"
R=$(put -d '{"settings":{"frequency":"每天","hour":8,"expiryDays":30},"expectedRevision":0}' $B/api/admin/plugins/nodelux-weekly-report/settings)
sleep 0.5; R=$(pa GET nodelux-weekly-report/overview)
check "改成每天 8 点：概览跟着变" '[[ $(echo "$R" | J1 "d[\"data\"][\"settings\"][\"frequency\"], d[\"data\"][\"settings\"][\"hour\"]") == "每天 8" ]]' "$R"
# 把基准时间改早，模拟「到点」：重启插件后立即检查，认领最近一期
python3 -c "import sqlite3; c=sqlite3.connect('$D/data/nodelux.db'); c.execute(\"UPDATE plugin_kv SET v='{\\\"at\\\":0}' WHERE plugin='nodelux-weekly-report' AND coll='meta' AND k='baseline'\"); c.commit()"
put -d '{"enabled":false}' $B/api/admin/plugins/nodelux-weekly-report >/dev/null; waitst nodelux-weekly-report >/dev/null
put -d '{"enabled":true}' $B/api/admin/plugins/nodelux-weekly-report >/dev/null; waitst nodelux-weekly-report >/dev/null
for i in $(seq 1 20); do R=$(pa GET nodelux-weekly-report/overview); [[ $R == *not-sent* ]] && break; sleep 0.5; done
check "到点生成一期：通知规则没开渠道，记为「没有发出」" '[[ $(echo "$R" | J1 "len(d[\"data\"][\"reports\"]), d[\"data\"][\"reports\"][0][\"status\"], d[\"data\"][\"reports\"][0][\"reason\"], d[\"data\"][\"reports\"][0][\"key\"][0]") == "1 not-sent no-channel D" ]]' "$R"
K=$(echo "$R" | J1 'd["data"]["reports"][0]["key"]')
R=$(pa GET nodelux-weekly-report/reports/$K); check "查看这一期的明细" '[[ $(echo "$R" | J1 "d[\"data\"][\"report\"][\"expiry\"][\"days\"]") == 30 && $R == *快到期-大阪* ]]' "${R:0:300}"
put -d '{"enabled":false}' $B/api/admin/plugins/nodelux-weekly-report >/dev/null; waitst nodelux-weekly-report >/dev/null
put -d '{"enabled":true}' $B/api/admin/plugins/nodelux-weekly-report >/dev/null; waitst nodelux-weekly-report >/dev/null; sleep 1
check "同一期不重复发" '[[ $(pa GET nodelux-weekly-report/overview | J1 "len(d[\"data\"][\"reports\"])") == 1 ]]' ""
R=$(curl -s -b $J $B/api/admin/v1/notification/alert-rules)
check "通知规则里有「插件：运行周报」" '[[ $R == *插件：运行周报* ]]' "${R:0:200}"
H=$(curl -s -b $J $B/admin/plugins/nodelux-weekly-report/pages/main); FS=$(echo "$H" | grep -oE '"frameSrc":"[^"]+"' | cut -d'"' -f4)
check "报告页面标明是插件页面（刷新后不会当成插件列表）" '[[ $H == *"\"page\":\"plugin-page\""* ]]' "$(echo "$H" | grep -oE '"page":"[^"]*"' | head -1)"
check "报告页面：首屏 frameSrc，页面脚本与样式都在" '[[ -n $FS && $(curl -s $B$FS) == *app.js* && $(curl -s $B${FS%index.html}app.js) == *NodeluxPlugin* && $(curl -s $B${FS%index.html}app.css) == *wr-head* ]]' "${H:0:200}"

echo "== 3 域名解析（DDNS）"
put -d "{\"grants\":$(grants nodelux-ddns),\"pending\":true}" $B/api/admin/plugins/nodelux-ddns/approve >/dev/null
R=$(post -d '{"bundled":"nodelux-ddns"}' $B/api/admin/packages/install)
check "随附安装 DDNS 并运行" '[[ $(waitst nodelux-ddns) == enabled ]]' "$R $(plug nodelux-ddns "p[0]['error']")"
dd() { pa "$1" "nodelux-ddns$2" "${3:-}"; }
R=$(dd GET /overview); check "没设 Token：概览为空" '[[ $(echo "$R" | J1 "d[\"data\"][\"token\"][\"configured\"], d[\"data\"][\"total\"]") == "False 0" ]]' "$R"
R=$(dd POST /bindings/preview "{\"sid\":\"$S1\",\"recordName\":\"home.example.com\",\"recordType\":\"A\"}"); check "没设 Token 不能绑定" '[[ $R == *DDNS_TOKEN_MISSING* ]]' "$R"
R=$(dd PUT /token '{"token":"cf-wrong-token-1234567890abcd"}'); check "错误的 Token 验证不过" '[[ $R == *验证没通过* && $R == *无效* ]]' "$R"
R=$(dd PUT /token '{"token":"cf-good-token-1234567890abcd"}'); check "验证并保存 Token：只回末 4 位、能管理 1 个域名" '[[ $(echo "$R" | J1 "d[\"data\"][\"last4\"], d[\"data\"][\"zones\"]") == "abcd 1" ]]' "$R"
check "Token 不明文落库" '! grep -qa "cf-good-token-1234567890abcd" $D/data/*.db*' ""
R=$(dd POST /token/test); check "测试 Token" '[[ $R == *能管理\ 1\ 个域名* ]]' "$R"
R=$(dd GET /nodes); check "节点列表带公网地址" '[[ $(echo "$R" | J1 "[(n[\"ipv4\"],n[\"online\"]) for n in d[\"data\"] if n[\"sid\"]==\"$S1\"]") == "[('"'"'203.0.113.10'"'"', True)]" ]]' "$R"
R=$(dd POST /bindings/preview "{\"sid\":\"$S1\",\"recordName\":\"www.example.com\",\"recordType\":\"A\"}"); check "同名有 CNAME 拒绝绑定" '[[ $R == *CNAME* ]]' "$R"
R=$(dd POST /bindings/preview "{\"sid\":\"$S1\",\"recordName\":\"home.other.org\",\"recordType\":\"A\"}"); check "不属于 Token 能管的域名" '[[ $R == *DDNS_ZONE_NOT_FOUND* ]]' "$R"
R=$(dd POST /bindings/preview "{\"sid\":\"$S1\",\"recordName\":\"home.example.com\",\"recordType\":\"A\",\"standbySid\":\"$S2\"}")
check "绑定预览：已有记录的现值和将写入的地址" '[[ $(echo "$R" | J1 "d[\"data\"][\"exists\"], d[\"data\"][\"current\"], d[\"data\"][\"willWrite\"], d[\"data\"][\"zoneName\"]") == "True 198.51.100.1 203.0.113.10 example.com" ]]' "$R"
check "预览里写明备用节点没有公网 IPv4、切不过去" '[[ $(echo "$R" | J1 "d[\"data\"][\"standbyWarning\"]") == *备用机-东京*没有公网\ IPv4* ]]' "$R"
R=$(curl -s -b $J -X POST -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" -d "{\"sid\":\"$S1\",\"recordName\":\"home.example.com\",\"recordType\":\"A\"}" "$B/api/plugins/nodelux-ddns/bindings?dryRun=1")
check "dryRun 只预览不绑定" '[[ $R == *将写入\ 203.0.113.10* && $(dd GET /overview | J1 "d[\"data\"][\"total\"]") == 0 ]]' "$R"
R=$(dd POST /bindings "{\"sid\":\"$S1\",\"standbySid\":\"$S2\",\"recordName\":\"home.example.com\",\"recordType\":\"A\"}"); BID=$(echo "$R" | J1 'd["data"]["binding"]["id"]')
for i in $(seq 1 20); do [[ $(cfs | J1 'd["records"]["r1"]["content"]') == 203.0.113.10 ]] && break; sleep 0.5; done
check "绑定已有记录 → 自动写入节点地址（只改内容，代理不动）" '[[ $(cfs | J1 "d[\"records\"][\"r1\"][\"content\"], d[\"records\"][\"r1\"][\"proxied\"]") == "203.0.113.10 True" ]]' "$R $(cfs)"
R=$(dd GET /overview); check "状态正常，显示主节点和备用节点" '[[ $(echo "$R" | J1 "[(b[\"status\"], b[\"confirmed\"], b[\"standbyName\"], b[\"activeNode\"]) for b in d[\"data\"][\"bindings\"]][0]") == "('"'"'ok'"'"', '"'"'203.0.113.10'"'"', '"'"'备用机-东京'"'"', '"'"'primary'"'"')" ]]' "$R"
check "列表里也写明备用节点切不过去" '[[ $(echo "$R" | J1 "d[\"data\"][\"bindings\"][0][\"standbyWarning\"]") == *没有公网\ IPv4* ]]' "$R"
R=$(dd POST /bindings "{\"sid\":\"$S1\",\"recordName\":\"home.example.com\",\"recordType\":\"A\"}"); check "同一条记录不能绑两次" '[[ $R == *DDNS_EXISTS* ]]' "$R"
R=$(dd POST /bindings "{\"sid\":\"$S1\",\"recordName\":\"nas.example.com\",\"recordType\":\"A\"}"); check "记录不存在、没勾选新建 → 提示" '[[ $R == *新建这条记录* ]]' "$R"
R=$(dd POST /bindings "{\"sid\":\"$S1\",\"recordName\":\"nas.example.com\",\"recordType\":\"A\",\"create\":true}"); BID2=$(echo "$R" | J1 'd["data"]["binding"]["id"]')
check "新建并绑定（不代理）" '[[ $R == *已新建并绑定* && $(cfs | J1 "[(r[\"content\"],r[\"proxied\"]) for r in d[\"records\"].values() if r[\"name\"]==\"nas.example.com\"]") == "[('"'"'203.0.113.10'"'"', False)]" ]]' "$R"
R=$(dd POST /bindings "{\"sid\":\"$S1\",\"recordName\":\"v6.example.com\",\"recordType\":\"AAAA\",\"create\":true}"); check "节点没有 IPv6：不能新建 AAAA" '[[ $R == *IPv6* && $R == *DDNS_NO_ADDRESS* ]]' "$R"
# 节点换了 IP：编辑节点 → 插件收到 nodes.updated → 自动写入
sethost $S1 203.0.113.20
for i in $(seq 1 30); do [[ $(cfs | J1 'd["records"]["r1"]["content"]') == 203.0.113.20 ]] && break; sleep 0.5; done
check "节点地址变了：自动更新两条记录" '[[ $(cfs | J1 "sorted(r[\"content\"] for r in d[\"records\"].values() if r[\"type\"]==\"A\")") == "['"'"'203.0.113.20'"'"', '"'"'203.0.113.20'"'"']" ]]' "$(cfs)"
check "日志按来源 plugin:nodelux-ddns 记录" '[[ $(grep -c "DDNS 已更新" $D/panel.log) -ge 2 ]]' ""
# 外部改动
cfset '{"record":{"id":"r1","content":"192.0.2.99"}}'
sethost $S1 203.0.113.30; sleep 2
R=$(dd GET /overview)
check "记录被外部改了：暂停（需处理），不覆盖" '[[ $(echo "$R" | J1 "[b[\"status\"] for b in d[\"data\"][\"bindings\"] if b[\"id\"]==\"$BID\"][0]") == attention && $R == *192.0.2.99* && $(cfs | J1 "d[\"records\"][\"r1\"][\"content\"]") == 192.0.2.99 ]]' "$R"
R=$(curl -s -b $J -X POST -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" -d '{}' "$B/api/plugins/nodelux-ddns/bindings/$BID/resume?dryRun=1")
check "恢复前预览：远端现值和将写入的地址" '[[ $(echo "$R" | J1 "d[\"data\"][\"remote\"], d[\"data\"][\"willWrite\"]") == "192.0.2.99 203.0.113.30" ]]' "$R"
R=$(dd POST /bindings/$BID/resume '{}')
check "确认恢复：覆盖外部改动" '[[ $R == *已恢复* && $(cfs | J1 "d[\"records\"][\"r1\"][\"content\"]") == 203.0.113.30 ]]' "$R"
# 手动暂停 / 恢复
dd POST /bindings/$BID/pause '{}' >/dev/null; sethost $S1 203.0.113.40; sleep 2
check "手动暂停：地址变了也不写" '[[ $(cfs | J1 "d[\"records\"][\"r1\"][\"content\"]") == 203.0.113.30 && $(dd GET /overview | J1 "[b[\"status\"] for b in d[\"data\"][\"bindings\"] if b[\"id\"]==\"$BID\"][0]") == paused ]]' ""
dd POST /bindings/$BID/resume '{}' >/dev/null
check "恢复后写入当前地址" '[[ $(cfs | J1 "d[\"records\"][\"r1\"][\"content\"]") == 203.0.113.40 ]]' "$(cfs)"
# 写入失败重试
cfset '{"fail":1}'; sethost $S1 203.0.113.50; sleep 2
R=$(dd GET /overview); check "Cloudflare 暂时不可用：写入失败，重试中" '[[ $(echo "$R" | J1 "[b[\"status\"] for b in d[\"data\"][\"bindings\"] if b[\"id\"]==\"$BID\"][0]") == failing ]]' "$R"
cfset '{"fail":1}'; R=$(dd POST /bindings/$BID/sync '{}'); check "「立即同步」还是失败：写明原因，不说已同步" '[[ $(echo "$R" | J1 "d[\"data\"][\"ok\"], d[\"data\"][\"action\"]") == "False failed" && $R == *没有同步成功* ]]' "$R"
R=$(dd POST /bindings/$BID/sync '{}'); check "点「立即同步」重试成功" '[[ $(cfs | J1 "d[\"records\"][\"r1\"][\"content\"]") == 203.0.113.50 && $(dd GET /overview | J1 "[b[\"status\"] for b in d[\"data\"][\"bindings\"] if b[\"id\"]==\"$BID\"][0]") == ok ]]' "$R"
# Token 失效 → 暂停 → 更换后自动恢复
cfset '{"revoke":"cf-good-token-1234567890abcd"}'; sethost $S1 203.0.113.60; sleep 2
R=$(dd GET /overview); check "Token 失效：暂停并写明原因" '[[ $(echo "$R" | J1 "[b[\"status\"] for b in d[\"data\"][\"bindings\"]]") == "['"'"'attention'"'"', '"'"'attention'"'"']" && $R == *Token\ 无效* ]]' "$R"
R=$(dd PUT /token '{"token":"cf-good-token-0000000000wxyz"}')
for i in $(seq 1 20); do [[ $(cfs | J1 'd["records"]["r1"]["content"]') == 203.0.113.60 ]] && break; sleep 0.5; done
check "更换 Token：因 Token 暂停的记录自动恢复并写入" '[[ $(echo "$R" | J1 "d[\"data\"][\"resumed\"]") == 2 && $(cfs | J1 "d[\"records\"][\"r1\"][\"content\"]") == 203.0.113.60 ]]' "$R"
# 频繁变化
for ip in 61 62 63 64; do sethost $S1 203.0.113.$ip; sleep 1.2; done
R=$(dd GET /overview); check "30 分钟地址变满 4 次：暂停（两台机器共用节点）" '[[ $(echo "$R" | J1 "[b[\"status\"] for b in d[\"data\"][\"bindings\"] if b[\"id\"]==\"$BID\"][0]") == attention && $R == *4\ 次* ]]' "$R"
# 修改节点、主备对调
R=$(dd PUT /bindings/$BID2 "{\"sid\":\"$S2\",\"standbySid\":\"$S1\"}"); check "修改节点：主备对调" '[[ $R == *已修改节点* && $(dd GET /overview | J1 "[b[\"nodeName\"] for b in d[\"data\"][\"bindings\"] if b[\"id\"]==\"$BID2\"][0]") == 备用机-东京 ]]' "$R"
dd POST /bindings/$BID2/resume '{}' >/dev/null
check "主节点离线、备用在线：等 3 分钟才切换（现在等待上报）" '[[ $(dd GET /overview | J1 "[b[\"status\"] for b in d[\"data\"][\"bindings\"] if b[\"id\"]==\"$BID2\"][0]") == waiting ]]' ""
check "有绑定时不能清除 Token" '[[ $(dd DELETE /token) == *DDNS_TOKEN_IN_USE* ]]' ""
check "DDNS 提供 5 个 AI / MCP 工具（读 1 写 4，写工具都能 dryRun）" '[[ $(plug nodelux-ddns "[(t[\"category\"],t[\"dryRun\"]) for t in p[0][\"tools\"]]") == "[('"'"'read'"'"', False), ('"'"'write'"'"', True), ('"'"'write'"'"', True), ('"'"'write'"'"', True), ('"'"'write'"'"', True)]" ]]' "$(plug nodelux-ddns "p[0]['tools']")"
R=$(dd DELETE /bindings/$BID2); check "解绑：Cloudflare 记录保留" '[[ $R == *记录保留* && $(cfs | J1 "len([r for r in d[\"records\"].values() if r[\"name\"]==\"nas.example.com\"])") == 1 ]]' "$R"
post -X POST $B/admin/servers/$S1/del >/dev/null; sleep 1
check "删除主节点：绑定一起移除，Cloudflare 记录保留" '[[ $(dd GET /overview | J1 "d[\"data\"][\"total\"]") == 0 && $(cfs | J1 "d[\"records\"][\"r1\"][\"name\"]") == home.example.com ]]' "$(dd GET /overview)"
R=$(dd DELETE /token); check "没有绑定后可以清除 Token" '[[ $R == *'"'"'"configured":false'"'"'* ]]' "$R"
R=$(del "$B/api/admin/packages/plugin/nodelux-ddns?data=keep"); check "卸载 DDNS（保留数据）" '[[ $R == *'"'"'"success":true'"'"'* && $(plug nodelux-ddns p) == NONE ]]' "$R"

stop
echo
echo "结果：通过 $PASS，失败 $FAILN"
rm -rf $D
[[ $FAILN == 0 ]]
