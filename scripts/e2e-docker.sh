#!/usr/bin/env bash
# Nodelux Docker 镜像端到端测试：用 compose 起容器（宿主端口 18092），真实探针连容器里的面板并在线升级。
set -u
P=18092
B=http://127.0.0.1:$P
D=/tmp/nlx-dock
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
ver()  { curl -s -b $J $B/api/admin/servers/active-probes/status | J1 "next((x.get('agentVersion') or '') for x in d['data']['servers'] if x['sid']=='$SID')"; }
waitver(){ for i in $(seq 1 40); do [[ $(ver) == "$1" ]] && return 0; sleep 1; done; return 1; }
dc()   { docker compose -p nlxtest -f $D/compose.yml "$@" </dev/null; }
dcx()  { docker compose -p nlxtest -f $D/compose.yml exec -T nodelux "$@" </dev/null; }

# 机器上 Docker 平时关着的话：测试时临时打开，测完按原样关回去（含开机启动）
was=$(systemctl is-active docker 2>/dev/null || true)
wasen=$(systemctl is-enabled docker 2>/dev/null || true)
systemctl start docker >/dev/null 2>&1
pkill -f "$D/bin/nodelux-agent" 2>/dev/null
docker compose -p nlxtest -f $D/compose.yml down -v >/dev/null 2>&1
rm -rf $D; mkdir -p $D/bin
cat > $D/compose.yml <<EOF
services:
  nodelux:
    image: nodelux:test
    restart: unless-stopped
    ports: ["127.0.0.1:$P:8080"]
    volumes: [data:/data]
volumes:
  data:
EOF

echo "== 1 启动"
dc up -d >/dev/null 2>&1
for i in $(seq 1 30); do curl -s $B/health | grep -q ok && break; sleep 1; done
check "容器里的面板能访问" '[[ $(curl -s $B/health) == *ok* ]]' "$(dc logs --tail 5)"
for i in $(seq 1 40); do [[ $(docker inspect -f "{{.State.Health.Status}}" nlxtest-nodelux-1) == healthy ]] && break; sleep 2; done
check "健康检查为 healthy" '[[ $(docker inspect -f "{{.State.Health.Status}}" nlxtest-nodelux-1) == healthy ]]' "$(docker inspect -f '{{.State.Health.Status}}' nlxtest-nodelux-1)"
check "以非 root 运行" '[[ $(dcx id -u) == 10001 ]]' "$(dcx id -u)"
R=$(dcx node --permission -p "process.version + ' ' + process.permission.has('fs.read')" 2>&1); check "插件要用的 node 能运行、能限制权限，不带 npm" '[[ $R == v26.*\ false && -z $(dcx sh -c "ls /usr/local/bin/npm /usr/local/lib/node_modules 2>/dev/null") ]]' "$R"
check "临时目录能写、有访问 https 要的证书" '[[ $(dcx sh -c "touch /tmp/x && test -s /etc/ssl/certs/ca-certificates.crt && echo ok") == ok ]]' "$(dcx sh -c "ls -ld /tmp /etc/ssl/certs/ca-certificates.crt" 2>&1)"
check "探针安装包已同步到数据卷" '[[ $(dcx ls /data/agents | wc -l) -ge 7 ]]' ""
check "安装脚本可下载" '[[ $(curl -s $B/nodelux/install.sh) == *nodelux-agent* ]]' ""

echo "== 2 登录与数据持久化"
CODE=$(dcx /app/entrypoint.sh login | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
check "容器内生成登录码" '[[ -n $CODE ]]' ""
R=$(curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code); check "登录码登录" '[[ $R == *accessToken* ]]' "$R"
CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
check "后台可用" '[[ -n $CSRF ]]' ""
TOK=$(post -d '{"validityMinutes":30}' $B/api/admin/v1/node-enrollments | grep -oE '"token":"[^"]+"' | cut -d'"' -f4)
PUB=$(cat /opt/nodelux/agent-sign.pub 2>/dev/null)   # CI 用测试签名钥匙；没有就用官方公钥
(export PATH=$PATH:/usr/local/go/bin; cd /opt/nodelux-src && CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.version=0.2.9 ${PUB:+-X main.agentSignPub=$PUB}" -o $D/bin/nodelux-agent ./cmd/agent)
$D/bin/nodelux-agent register --panel $B --key "$TOK" --config $D/agent.json >/dev/null
SID=$(grep -oE '"sid": "[a-z0-9]+"' $D/agent.json | cut -d'"' -f4)
check "探针注册到容器面板" '[[ -n $SID ]]' ""
dc restart >/dev/null 2>&1
for i in $(seq 1 30); do curl -s $B/health | grep -q ok && break; sleep 1; done
check "重启容器后登录状态还在" '[[ $(curl -s -o /dev/null -w %{http_code} -b $J $B/api/admin/v1/security/sessions) == 200 ]]' ""
check "重启容器后节点还在" '[[ $(curl -s -b $J $B/admin/servers) == *$SID* ]]' ""

echo "== 3 探针连接与在线升级"
NEWV=$(dcx /app/nodelux-panel version 2>/dev/null; curl -s -b $J $B/admin/settings/agent-releases | J1 "d['data']['latestVersion']")
NEWV=$(echo "$NEWV" | tail -1)
( nohup $D/bin/nodelux-agent run --config $D/agent.json > $D/agent.log 2>&1 & )
check "探针连上容器面板" 'waitver 0.2.9' "$(ver) $(tail -2 $D/agent.log)"
R=$(post -X POST $B/admin/servers/$SID/probe-upgrade); check "从容器面板在线升级" '[[ $R == *"已升级到 v$NEWV"* ]]' "$R"
check "升级后重新连上" 'waitver $NEWV' "$(ver)"

pkill -f "$D/bin/nodelux-agent"
dc down -v >/dev/null 2>&1
check "测试容器和数据卷已清理" '[[ -z $(docker ps -aq -f name=nlxtest) && -z $(docker volume ls -q -f name=nlxtest) ]]' ""
[ "$was" = active ] || systemctl stop docker docker.socket >/dev/null 2>&1
[ "$wasen" = enabled ] || systemctl disable docker docker.socket >/dev/null 2>&1
echo "结果：通过 $PASS，失败 $FAILN"
rm -rf $D
