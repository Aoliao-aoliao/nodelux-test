#!/usr/bin/env bash
# 起一个塞满恶意内容的面板：先用 ui-crawl/seed.sh 造正常数据，再把库里能显示的文字全换成带脚本的，最后让假探针上报带脚本的内容。
# 用法：xss-env.sh <程序目录>
set -u; BIN=$1; D=/tmp/nlx-ui; B=http://127.0.0.1:18140; J=$D/jar; X=$(dirname "$0")/xss.py
bash scripts/ui-crawl/seed.sh "$BIN"
CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
ADDR=$(curl -s -b $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" -d '{"name":"外部消息","kind":"webhook","source":"json"}' $B/api/admin/v1/notification/inbound/endpoints | grep -oE '"address":"[^"]+"' | cut -d'"' -f4)
curl -s -H "Content-Type: application/json" -d "$(python3 "$X" text '{"title":"外部","message":"内容","level":"warning","key":"k1","status":"firing"}')" "$ADDR"; echo
SID=$(grep -oE '"sid": "[a-z0-9]+"' $D/agent.json | cut -d'"' -f4)
sleep 3
# 停掉面板和真探针再改库
pkill -f ui-crawl/seed.sh; pkill -f nodelux-agent-linux; pkill -f "nodelux-panel serve"
for _ in $(seq 1 20); do pgrep -f "nodelux-panel serve" >/dev/null || break; sleep 1; done
python3 "$X" poison $D/data/nodelux.db "$SID" || exit 1
"$BIN/nodelux-panel" serve --listen :18140 --data $D/data >> $D/panel.log 2>&1 &
for _ in $(seq 1 30); do curl -s $B/health | grep -q ok && break; sleep 1; done
python3 "$X" agent $B $D/agent.json > $D/evil.log 2>&1 &
sleep 25
G=$(curl -s $B/api/allnode_status)
echo "访客首页数据里有 $(grep -o xss-img <<<"$G" | wc -l) 处恶意内容；假探针日志：$(tail -c 300 $D/evil.log)"
[[ $G == *xss-img* && $G == *cpu* && ! -s $D/evil.log ]] || { echo "::error::恶意内容没有进到面板里"; tail -20 $D/panel.log; exit 1; }
