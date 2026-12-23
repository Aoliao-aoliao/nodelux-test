#!/usr/bin/env bash
# 真浏览器打开各页面有多快、卡不卡。用法：pages.sh <内存> <节点数> <目标数> [历史倍数] [浏览器放慢几倍，逗号分开的几种] [why 列出首页的 CPU 花在哪]
set -u; source "$(dirname "$0")/lib.sh"
MEM=$1; N=$2; T=$3; K=${4:-0.34}; SLOWS=${5:-1,4}; SLOWS=${SLOWS//,/ }; WHY=${6:-}
fresh; say "内存 $MEM，$N 台节点 × $T 个目标，历史 ×$K"
seed_nodes "$N" "$T"; bash "$HERE/history.sh" "$D/nodelux.db" "$K"
start_panel "$MEM"; echo "启动：$(wait_up 120) 毫秒"; login || exit 1; machine
api /api/admin/v1/auth/second-factor/reminder/actions/snooze '{}' > /dev/null
api /api/admin/personalization '{"personalization":{"themeSettings":{"themes":{"orbit":{"enabled":true}}}}}' > /dev/null
start_agents 15s; echo "全部连上用了 $(wait_agents 120) 秒"; sleep 70
[[ -n ${WHY:-} ]] && { say "首页开着时 CPU 花在哪"; WHY=1 taskset -c 1-3 node "$HERE/browser.js" "$B" "$PASS" 10 首页
  api /api/admin/personalization '{"personalization":{"assetPreview":{"enabled":true,"guestVisible":true}}}' > /dev/null; say "首页，开着资产预览"; WHY=1 taskset -c 1-3 node "$HERE/browser.js" "$B" "$PASS" 10 首页; }
for s in $SLOWS; do
  say "浏览器 CPU 放慢 $s 倍"
  SLOW=$s SHOT=$([[ $s == 1 ]] && echo "$W") taskset -c 1-3 node "$HERE/browser.js" "$B" "$PASS" 15
done
echo "探针：$(agents_status)"; problems; finish
