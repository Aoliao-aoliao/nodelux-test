#!/usr/bin/env bash
# 后台页面一直开着，内存会不会只涨不降：把节点掉线重连、改设置调密，拍内存快照看多出来的是什么、谁留着。
# 用法：leak.sh [页面 /admin/servers] [分钟 24] [节点数 200] [quiet：不制造掉线和改设置，只让它开着]
# 页面地址可以带参数，例如 /network-quality?range=1h（每分钟自动刷新一次，看每次刷新会不会多留东西）
set -u; source "$(dirname "$0")/lib.sh"
PAGE=${1:-/admin/servers}; MINS=${2:-24}; N=${3:-200}; QUIET=${4:-}
fresh; seed_nodes "$N" 5; bash "$HERE/history.sh" "$D/nodelux.db" 0.1; start_panel 1G; wait_up 60 > /dev/null; login || exit 1; machine
api /api/admin/v1/auth/second-factor/reminder/actions/snooze '{}' > /dev/null
start_agents 10s; echo "全部连上用了 $(wait_agents 120) 秒"; sleep 20
if [[ $QUIET != quiet ]]; then
  ( while :; do curl -s "$CTL/flap?from=$((RANDOM % N))&n=20&sec=$((3 + RANDOM % 8))" > /dev/null; sleep 6; done ) &
  ( i=0; while :; do i=$((i + 1)); api "/admin/servers/load$(printf %06d $((RANDOM % N + 1)))/edit" "{\"data\":{\"notes\":\"$i\"}}" > /dev/null; sleep 5; done ) &
fi
say "$PAGE 开着 $MINS 分钟"; taskset -c 1-3 node --max-old-space-size=6000 "$HERE/heap.js" "$B" "$PASS" "$PAGE" "$MINS"
problems; finish
