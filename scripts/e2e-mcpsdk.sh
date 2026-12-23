#!/usr/bin/env bash
# 远程 MCP 用真正的客户端连一遍：独立实例（端口 18171）+ 一个真探针 + nginx（https://panel.nlx.test，配置和文档里给的一样）。
# 客户端代码在 scripts/mcp-sdk/，版本写死。
set -u
P=http://127.0.0.1:18171
D=/tmp/nlx-mcpsdk
J=$D/jar
S=$(cd "$(dirname "$0")" && pwd)/mcp-sdk
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
put()  { curl -s -b $J -X PUT -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
csrf() { CSRF=$(curl -s -b $J $P/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4); }

pkill -f "listen :18171" 2>/dev/null; pkill -f "$D/agent" 2>/dev/null; pkill -f "mcp-sdk/proxy.mjs" 2>/dev/null; sleep 0.5
rm -rf $D; mkdir -p $D/data/agents $D/npm $D/tls $D/files; cp /opt/nodelux/data/agents/* $D/data/agents/

echo "== 准备客户端"
T0=$(date +%s)
cp $S/package.json $D/npm/ && (cd $D/npm && npm install --before=2026-12-23T12:00:00Z --no-audit --no-fund --loglevel=error 2>&1 | tail -15)
echo "npm 用时 $(( $(date +%s) - T0 )) 秒，$(du -sh $D/npm/node_modules | cut -f1)"
cp $S/*.mjs $S/*.py $D/npm/ 2>/dev/null
for v in 1 2; do python3 -m venv $D/py$v && $D/py$v/bin/pip install -q --disable-pip-version-check -r $S/requirements-v$v.txt 2>&1 | tail -3; $D/py$v/bin/pip list 2>/dev/null | grep -iE "^(mcp|httpx|httpx2|pydantic|anyio) "; done
echo "全部用时 $(( $(date +%s) - T0 )) 秒"; node -v; python3 --version
B=$D/npm/node_modules/.bin

echo "== 准备面板"
( /opt/nodelux/nodelux-panel serve --listen :18171 --data $D/data > $D/panel.log 2>&1 & )
for i in $(seq 1 20); do curl -s $P/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $P/login/first-code >/dev/null
csrf
CS=$(post -d '{"newPassword":"Test-Pass-123"}' $P/admin/change-password | grep -oE "[0-9a-f]{64}")
post -H "X-CSRF-Token: $CS" -d '{"newPassword":"Test-Pass-123"}' $P/admin/change-password >/dev/null
curl -s -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $P/login >/dev/null; csrf
ET=$(post -d '{"validityMinutes":30}' $P/api/admin/v1/node-enrollments | J1 'd["data"]["token"]')
cp $D/data/agents/nodelux-agent-linux-amd64 $D/agent
$D/agent register --panel $P --key "$ET" --config $D/agent.json --allow-exec >/dev/null 2>&1
SA=$(J1 'd["sid"]' < $D/agent.json)
( cd $D; nohup $D/agent run --config $D/agent.json > $D/agent.log 2>&1 < /dev/null & )
SB=$(post -d "{\"name\":\"离线机-东京\",\"status\":1,\"expire_time\":$(( $(date +%s) + 10*86400 ))}" $P/admin/servers/add | grep -oE '"sid":"[a-z0-9]+"' | cut -d'"' -f4)
post -d '{"secret":"Test-Pass-123"}' $P/api/admin/v1/auth/reauth >/dev/null
TK=$(post -d '{"name":"客户端测试"}' $P/api/admin/v1/mcp/tokens | J1 'd["data"]["token"]')
put -d '{"enabled":true,"readRatePerMinute":10000}' $P/api/admin/v1/mcp/settings >/dev/null
echo "SA=$SA SB=$SB CSRF=${#CSRF} TK=${#TK}"

# nginx：和文档里的配置一样，只是转给记录请求的小程序
apt-get install -y -qq nginx >/dev/null 2>&1; systemctl stop nginx 2>/dev/null
cd $D/tls
openssl req -x509 -newkey rsa:2048 -nodes -days 60 -subj "/CN=MCP Test CA" -keyout ca.key -out ca.pem 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj "/CN=panel.nlx.test" -keyout s.key -out s.csr 2>/dev/null
openssl x509 -req -in s.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 60 -out s.pem -extfile <(echo "subjectAltName=DNS:panel.nlx.test") 2>/dev/null
cp ca.pem /usr/local/share/ca-certificates/nlxmcp.crt; update-ca-certificates >/dev/null 2>&1
grep -q panel.nlx.test /etc/hosts || echo "127.0.0.1 panel.nlx.test" >> /etc/hosts
cat > $D/nginx.conf <<'N'
pid /tmp/nlx-mcpsdk/nginx.pid;
error_log /tmp/nlx-mcpsdk/nginx.log;
events {}
http {
  access_log off;
  server {
    listen 443 ssl;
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
nginx -c $D/nginx.conf; cd $D/npm
( node proxy.mjs 18172 18171 $D/req.jsonl > $D/proxy.log 2>&1 & ); sleep 1
U=https://panel.nlx.test
export NODE_EXTRA_CA_CERTS=$D/tls/ca.pem SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt
curl -s -o /dev/null -w "https %{http_code}\n" $U/health
for i in $(seq 1 30); do curl -s $P/api/allnode_status | grep -q '"cpu"' && break; sleep 1; done
logs() { python3 - "$D/req.jsonl" "$1" <<'PY'
import json,sys
for l in open(sys.argv[1],encoding='utf8').read().splitlines()[int(sys.argv[2]):]:
    d=json.loads(l); print('   ',d['m'],d['st'],d['path'][:260],d['rpc'],'|',d.get('ver') or '','|',(d.get('ua') or '')[:60],'|',d.get('auth') or '','|',d.get('mcp') or '','|',d['err'],('| origin '+d['origin']) if d.get('origin') else '',('\n        注册 '+d['reg']) if d.get('reg') else '',('\n        跳到 '+d['loc'][:200]) if d.get('loc') else '')
PY
}
n() { [[ -f $D/req.jsonl ]] && wc -l < $D/req.jsonl || echo 0; }

echo "== 发现地址"; curl -s $U/.well-known/oauth-protected-resource; echo; curl -s $U/.well-known/oauth-authorization-server; echo

echo "== 命令说明"
export HOME=$D/home; mkdir -p $HOME
$B/claude --version; $B/claude mcp --help; $B/claude mcp add --help; $B/claude mcp login --help; $B/claude mcp list --help
$B/claude --help | head -90
$B/codex --version; $B/codex mcp add --help; $B/codex mcp login --help; $B/codex app-server --help | head -40
$B/mcp-inspector --cli --help | cut -c1-200 | head -120

echo "== 命令行客户端：令牌"
export DISABLE_AUTOUPDATER=1 CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1
N=$(n); timeout 60 $B/claude mcp add --scope user --transport http nodelux $U/mcp --header "Authorization: Bearer $TK"; timeout 90 $B/claude mcp list; timeout 60 $B/claude mcp get nodelux | sed "s/$TK/<令牌>/g"; logs $N
N=$(n); timeout 60 $B/claude mcp add --scope user --transport http nodelux2 $U/mcp; timeout 90 $B/claude mcp list; timeout 60 $B/claude mcp get nodelux2; logs $N

echo "== 假浏览器：把要打开的地址记下来"
mkdir -p $D/fake; printf '#!/bin/sh\necho "$@" >> %s/opened.txt\n' $D > $D/fake/xdg-open; chmod +x $D/fake/xdg-open; for x in open google-chrome sensible-browser x-www-browser www-browser; do cp $D/fake/xdg-open $D/fake/$x; done
export PATH=$D/fake:$PATH BROWSER=$D/fake/xdg-open
N=$(n); timeout 25 $B/claude mcp login nodelux2 < /dev/null; echo "退出码 $?"; cat $D/opened.txt; : > $D/opened.txt; logs $N
N=$(n); timeout 25 $B/codex mcp add nodelux --url $U/mcp < /dev/null; echo "退出码 $?"; cat $D/opened.txt; : > $D/opened.txt; logs $N
N=$(n); timeout 30 $B/codex mcp list; cat $HOME/.codex/config.toml; logs $N
N=$(n); timeout 25 $B/codex mcp login nodelux < /dev/null; echo "退出码 $?"; cat $D/opened.txt; : > $D/opened.txt; logs $N
N=$(n); timeout 60 $B/mcp-inspector --cli $U/mcp --method initialize --header "Authorization: Bearer $TK" --format json; echo "退出码 $?"; logs $N
N=$(n); timeout 60 $B/mcp-inspector --cli $U/mcp --method tools/list --strict --header "Authorization: Bearer $TK" --format json | cut -c1-1500; echo "退出码 $?"; logs $N
N=$(n); timeout 60 $B/mcp-inspector --cli $U/mcp --method tools/call --tool-name status --header "Authorization: Bearer $TK" --format json; echo "退出码 $?"; logs $N
N=$(n); timeout 60 $B/mcp-inspector --cli $U/mcp --method tools/call --tool-name delete_server --tool-arg sid=$SB --header "Authorization: Bearer $TK" --format json; echo "退出码 $?"; logs $N
N=$(n); timeout 25 $B/mcp-inspector --cli $U/mcp --method tools/list --oauth-debug < /dev/null 2>&1 | cut -c1-600; cat $D/opened.txt; : > $D/opened.txt; logs $N
N=$(n); (sleep 20) | timeout 25 $B/mcp-remote $U/mcp --debug 2>&1 | cut -c1-400 | head -60; cat $D/opened.txt; : > $D/opened.txt; logs $N

echo "== 面板接口的样子"
for u in /api/allnode_status /api/admin/v1/servers/overview /api/admin/v1/servers/$SA/detail /api/admin/v1/groups /api/admin/v1/notification/alert-events /api/admin/v1/notification/alert-rules /api/admin/scheduled-tasks /api/admin/billing-report/summary /api/admin/plugins/ /api/admin/v1/dashboard/disk-forecast /api/admin/v1/dashboard/idle /admin/autodiscovery/pending /api/admin/v1/dashboard/versions; do echo "-- $u"; curl -s -b $J $P$u | cut -c1-1500; echo; done
rpc() { curl -s -H "Content-Type: application/json" -H "Authorization: Bearer $TK" -d "$1" $U/mcp; }
for t in status servers "server:{\"sid\":\"$SA\"}" alerts groups load_ranking disk_forecast idle_servers list_discoveries alert_rules list_scheduled_tasks billing_summary list_plugins; do a=${t#*:}; [[ $a == "$t" ]] && a={}; echo "-- 工具 ${t%%:*}"; rpc "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/call\",\"params\":{\"name\":\"${t%%:*}\",\"arguments\":$a}}" | python3 -c "import json,sys; d=json.load(sys.stdin); print(json.dumps(d['result'].get('structuredContent',d['result']),ensure_ascii=False)[:1500])"; done
echo "-- 工具列表"; rpc '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | wc -c

grep -iE "panic|fatal|level=ERROR" $D/panel.log | head -5
pkill -f "listen :18171"; pkill -f "$D/agent"; pkill -f "mcp-sdk/proxy.mjs"; pkill -f "proxy.mjs 18172"; nginx -c $D/nginx.conf -s stop
echo "结果：通过 0，失败 0"
