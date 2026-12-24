#!/usr/bin/env bash
# front-login.js 要用的：把面板换成连本机假 GitHub、假人机验证接口的再起一次（这些和假 Telegram、假邮箱都在 front-login.js 里）。先跑 seed.sh。
set -u; BIN=$1; D=/tmp/nlx-ui; B=http://127.0.0.1:18140
pkill -f "listen :18140"; for i in $(seq 1 20); do curl -s $B/health >/dev/null || break; sleep 0.5; done
NODELUX_DEBUG_FIELDS=1 NODELUX_TURNSTILE_VERIFY_URL=http://127.0.0.1:18117/ NODELUX_GITHUB_OAUTH_BASE=http://127.0.0.1:18116 NODELUX_GITHUB_API_BASE=http://127.0.0.1:18116 nohup $BIN/nodelux-panel serve --listen :18140 --data $D/data >> $D/panel.log 2>&1 &
for i in $(seq 1 40); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
curl -s $B/health | grep -q ok || echo "FOUND [脚本] 面板没有重新起来"
