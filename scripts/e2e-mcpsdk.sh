#!/usr/bin/env bash
# 远程 MCP 用真正的客户端连一遍：独立实例（端口 18171）+ 一个真探针 + nginx（https://panel.nlx.test，配置和文档里给的一样）。
# 客户端代码在 scripts/mcp-sdk/，版本写死。只跑其中几个：MCP_CLIENTS="ts1 claude" e2e-mcpsdk.sh
set -u
P=http://127.0.0.1:18171
D=/tmp/nlx-mcpsdk
J=$D/jar
S=$(cd "$(dirname "$0")" && pwd)/mcp-sdk
PASS=0; FAILN=0
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
put()  { curl -s -b $J -X PUT -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
get()  { curl -s -b $J "$P$1"; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
csrf() { CSRF=$(get /admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4); }
stop() { for f in panel agent proxy; do [[ -f $D/$f.pid ]] && kill "$(cat $D/$f.pid)" 2>/dev/null; done; [[ -f $D/nginx.conf ]] && nginx -c $D/nginx.conf -s stop 2>/dev/null; }

stop; sleep 0.5; rm -rf $D; mkdir -p $D/data/agents $D/npm $D/tls $D/files $D/out; cp /opt/nodelux/data/agents/* $D/data/agents/

echo "== 准备客户端"
cp $S/package.json $D/npm/
(cd $D/npm && npm install --before=2026-12-23T12:00:00Z --no-audit --no-fund --no-update-notifier --loglevel=error 2>&1 | tail -5)
cp $S/*.mjs $S/client.py $D/npm/
for v in 1 2; do (python3 -m venv $D/py$v && $D/py$v/bin/pip install -q --disable-pip-version-check -r $S/requirements-v$v.txt 2>&1 | tail -3) & done; wait
node -v; for v in 1 2; do $D/py$v/bin/pip list 2>/dev/null | grep -iE "^mcp "; done

echo "== 准备面板"
/opt/nodelux/nodelux-panel serve --listen :18171 --data $D/data > $D/panel.log 2>&1 & echo $! > $D/panel.pid
for i in $(seq 1 30); do curl -s $P/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $P/login/first-code >/dev/null
csrf
CS=$(post -d '{"newPassword":"Test-Pass-123"}' $P/admin/change-password | grep -oE "[0-9a-f]{64}")
post -H "X-CSRF-Token: $CS" -d '{"newPassword":"Test-Pass-123"}' $P/admin/change-password >/dev/null
curl -s -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $P/login >/dev/null; csrf
key() { post -d '{"validityMinutes":30}' $P/api/admin/v1/node-enrollments | J1 'd["data"]["token"]'; }
cp $D/data/agents/nodelux-agent-linux-amd64 $D/agent
$D/agent register --panel $P --key "$(key)" --config $D/agent.json --allow-exec >/dev/null 2>&1
SA=$(J1 'd["sid"]' < $D/agent.json)
( cd $D; exec $D/agent run --config $D/agent.json > $D/agent.log 2>&1 < /dev/null ) & echo $! > $D/agent.pid
SB=$(post -d "{\"name\":\"离线机-东京\",\"status\":1,\"expire_time\":$(( $(date +%s) + 10*86400 ))}" $P/admin/servers/add | grep -oE '"sid":"[a-z0-9]+"' | cut -d'"' -f4)
# 造一些数据：分组、账单、定时任务、告警规则、待审核的节点、插件
post -d '{"name":"亚太"}' $P/admin/groups/add >/dev/null
post -d '{"data":{"billing":{"price":12,"currency":"USD","cycle":"monthly"}},"expire_time":'$(( $(date +%s) + 20*86400 ))'}' $P/admin/servers/$SA/edit >/dev/null
post -d "{\"type\":\"agent_script\",\"name\":\"脚本任务\",\"enabled\":false,\"cronExpr\":\"0 3 1 1 *\",\"params\":{\"sid\":\"$SA\",\"script\":\"echo hi\",\"timeoutSec\":30}}" $P/api/admin/scheduled-tasks >/dev/null
post -d '{"name":"CPU 测试","type":"stats","scope":{"mode":"all","excludeSids":[]},"signal":{"metric":"cpu"},"condition":{"thresholds":[99]},"suppression":{"consecutiveHits":5},"actions":{"channelMode":"default","channels":[]}}' $P/api/admin/v1/notification/alert-rules >/dev/null
AD='"enrollmentValidityMinutes":null,"defaultCommunicationMode":"active","defaultAgentPort":9999,"defaultGroup":"default","reportServerUrl":""'
post -d "{\"requireApproval\":true,$AD}" $P/api/admin/autodiscovery/config >/dev/null
# 机器 ID 要和真探针的不一样，不然面板当成同一台机器重装，会把真探针顶下线
curl -s -H "Content-Type: application/json" -d "{\"registrationKey\":\"$(key)\",\"hello\":{\"hostname\":\"待审核的机器\",\"machineId\":\"mcpsdk-pending\",\"version\":\"1.0.0\",\"os\":\"linux\",\"arch\":\"amd64\",\"platform\":\"debian\",\"platformVersion\":\"12\"}}" $P/api/agent/register | cut -c1-60; echo
post -d "{\"requireApproval\":false,$AD}" $P/api/admin/autodiscovery/config >/dev/null
post -d '{"secret":"Test-Pass-123"}' $P/api/admin/v1/auth/reauth >/dev/null
plug() { get /api/admin/plugins/ | J1 "[p['state'] for p in d['data'] if p['id']=='$1']"; }
grants() { get "/api/admin/packages/market?refresh=1" | J1 "json.dumps([x['grants'] for x in d['data']['packages'] if x['id']=='$1'][0])"; }
for p in nodelux-weekly-report nodelux-ddns; do
  put -d "{\"grants\":$(grants $p),\"pending\":true}" $P/api/admin/plugins/$p/approve >/dev/null; post -d "{\"bundled\":\"$p\"}" $P/api/admin/packages/install >/dev/null
done
put -d '{"enabled":true}' $P/api/admin/packages/dev-mode >/dev/null
cp -r $S/plugin $D/nlx-sdkt   # 目录名要和插件 id 一样
post -d "{\"dir\":\"$D/nlx-sdkt\"}" $P/api/admin/packages/dev-install | cut -c1-300; echo
put -d '{"grants":["tools"]}' $P/api/admin/plugins/nlx-sdkt/approve >/dev/null; put -d '{"enabled":true}' $P/api/admin/plugins/nlx-sdkt >/dev/null
for i in $(seq 1 40); do [[ "$(plug nodelux-weekly-report)$(plug nodelux-ddns)$(plug nlx-sdkt)" == "['enabled']['enabled']['enabled']" ]] && break; sleep 0.5; done
echo "插件：$(plug nodelux-weekly-report) $(plug nodelux-ddns) $(plug nlx-sdkt)"
TK=$(post -d '{"name":"准备"}' $P/api/admin/v1/mcp/tokens | J1 'd["data"]["token"]')
put -d '{"enabled":true,"readRatePerMinute":10000}' $P/api/admin/v1/mcp/settings >/dev/null

# nginx 用文档里给的配置，只是中间多经过一个记录请求的小程序
command -v nginx >/dev/null || apt-get install -y -qq nginx >/dev/null 2>&1; systemctl stop nginx 2>/dev/null
( cd $D/tls
openssl req -x509 -newkey rsa:2048 -nodes -days 60 -subj "/CN=MCP Test CA" -addext "keyUsage=critical,keyCertSign,cRLSign" -keyout ca.key -out ca.pem
openssl req -newkey rsa:2048 -nodes -subj "/CN=panel.nlx.test" -keyout s.key -out s.csr
openssl x509 -req -in s.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 60 -out s.pem -extfile <(printf 'subjectAltName=DNS:panel.nlx.test\nbasicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectKeyIdentifier=hash\nauthorityKeyIdentifier=keyid\n') ) >/dev/null 2>&1
cp $D/tls/ca.pem /usr/local/share/ca-certificates/nlxmcp.crt; update-ca-certificates >/dev/null 2>&1
grep -q panel.nlx.test /etc/hosts || echo "127.0.0.1 panel.nlx.test" >> /etc/hosts
cat > $D/nginx.conf <<'N'
pid /tmp/nlx-mcpsdk/nginx.pid;
error_log /tmp/nlx-mcpsdk/nginx.log;
events {}
http {
  access_log off;
  server {
    listen 127.0.0.1:443 ssl;
    server_name panel.nlx.test;
    ssl_certificate     /tmp/nlx-mcpsdk/tls/s.pem;
    ssl_certificate_key /tmp/nlx-mcpsdk/tls/s.key;
    client_max_body_size 128m;
    location / {
        proxy_pass http://127.0.0.1:18172;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $http_host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 300s;
    }
  }
}
N
chmod 755 $D $D/tls; chmod 644 $D/tls/*
nginx -c $D/nginx.conf 2>/dev/null
node $D/npm/proxy.mjs 18172 18171 $D/req.jsonl > $D/proxy.log 2>&1 & echo $! > $D/proxy.pid
for i in $(seq 1 40); do get /api/allnode_status | grep -q '"cores"\|"usedPercent":[0-9]' && break; sleep 0.5; done
export NODE_EXTRA_CA_CERTS=$D/tls/ca.pem SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt NLX_DIR=$D NO_UPDATE_NOTIFIER=1
cp $S/plan.json $D/
N=$(curl -s -H "Content-Type: application/json" -H "Authorization: Bearer $TK" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' $P/mcp | J1 'len(d["result"]["tools"])')
VER=$(sqlite3 $D/data/nodelux.db "SELECT v FROM settings WHERE k='app.version'" | tr -d '"')
python3 - > $D/env.json <<PY
import json
print(json.dumps({"url":"https://panel.nlx.test","panel":"$P","dir":"$D","sa":"$SA","sb":"$SB","version":"$VER","tools":int("$N" or 0),
  "task":json.loads('''$(get /api/admin/scheduled-tasks | J1 'json.dumps(d["data"]["tasks"][0]["id"])')'''),
  "plugins":int("$(get /api/admin/plugins/ | J1 'len(d["data"])')")}))
PY
cat $D/env.json; echo; curl -s -o /dev/null -w "https %{http_code}\n" https://panel.nlx.test/health

for c in ${MCP_CLIENTS:-defs raw ts1 ts2 py1 py2 remote inspector codex claude docs}; do
  echo; T0=$(date +%s)
  (cd $D/npm && HOME=$D timeout 900 node --no-warnings main.mjs $c) > $D/out/$c.log 2>&1 || echo "  FAIL $c 没有跑完（退出码 $?）" >> $D/out/$c.log
  cat $D/out/$c.log; echo "   · 用时 $(( $(date +%s) - T0 )) 秒"
  PASS=$((PASS + $(grep -c '^  PASS ' $D/out/$c.log))); FAILN=$((FAILN + $(grep -c '^  FAIL ' $D/out/$c.log)))
done
E1=$(grep -iE "panic|fatal error|level=ERROR" $D/panel.log | head -5); [[ -z $E1 ]] && { echo "  PASS 面板日志没有报错"; PASS=$((PASS+1)); } || { echo "  FAIL 面板日志有报错 :: $E1"; FAILN=$((FAILN+1)); }
stop
echo "结果：通过 $PASS，失败 $FAILN"
[[ $FAILN == 0 ]]
