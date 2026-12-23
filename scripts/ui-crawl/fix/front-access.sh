#!/usr/bin/env bash
# 另起一个什么都没加的新面板，给 front-access.js 看空的页面。用法：front-access.sh <程序目录>
set -u; B=http://127.0.0.1:18150; D=/tmp/nlx-empty; J=$D/jar; mkdir -p $D/data
nohup $1/nodelux-panel serve --listen :18150 --data $D/data > $D/panel.log 2>&1 &
for i in $(seq 1 30); do curl -s $B/health | grep -q ok && break; sleep 1; done
CODE=$($1/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -o /dev/null -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code
p(){ local c; c=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4); curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $c" -d "$2" $B$1; }
p /admin/change-password '{"newPassword":"Test-Pass-123"}' | cut -c1-200
