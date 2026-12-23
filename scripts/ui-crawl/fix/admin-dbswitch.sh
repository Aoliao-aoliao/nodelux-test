#!/usr/bin/env bash
# 起一个 PostgreSQL；再让面板退出后自动重新启动（正式安装时由系统服务来做，这里用一个循环代替）
BIN=$1; D=/tmp/nlx-ui
docker run -d --name nlx-pg -e POSTGRES_USER=nlx -e POSTGRES_PASSWORD=Pg-Test-9 -e POSTGRES_DB=nlx -p 127.0.0.1:15432:5432 postgres:16-alpine >/dev/null 2>&1 || echo "SEED 没起来 PostgreSQL"
for i in $(seq 1 60); do docker exec nlx-pg psql -h 127.0.0.1 -U nlx -d nlx -tAc 'select 1' 2>/dev/null | grep -q 1 && break; sleep 1; done
pkill -f "[n]odelux-panel serve --listen :18140"; sleep 2
echo "while :; do NODELUX_DEBUG_FIELDS=1 $BIN/nodelux-panel serve --listen :18140 --data $D/data >> $D/panel.log 2>&1; sleep 1; done" > $D/loop.sh
setsid nohup bash $D/loop.sh >/dev/null 2>&1 < /dev/null &
for i in $(seq 1 30); do curl -s http://127.0.0.1:18140/health | grep -q ok && break; sleep 1; done
sleep 5; echo "PostgreSQL $(docker exec nlx-pg psql -U nlx -d nlx -tAc 'show server_version' 2>&1 | head -1)"
