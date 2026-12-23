#!/usr/bin/env bash
# 大量节点：小机器上接 N 台探针、每台 M 个监控目标，量占用、接口耗时、100 个访客同时看。
# 用法：scale.sh <内存 1G|512M> <节点数> <目标数> [历史数据倍数 0~1] [CPU 配额] [轮数]
set -u; source "$(dirname "$0")/lib.sh"
MEM=$1; N=$2; T=$3; K=${4:-1}; CPU=${5:-100%}; ROUNDS=${6:-8}
fresh; say "准备：内存 $MEM，CPU $CPU，$N 台节点 × $T 个目标，历史 ×$K"
seed_nodes "$N" "$T"; [[ $K != 0 ]] && { t0=$(ms); bash "$HERE/history.sh" "$D/nodelux.db" "$K"; echo "造数据用了 $((($(ms) - t0) / 1000)) 秒"; }
start_panel "$MEM" "$CPU"; echo "启动到能访问：$(wait_up 120) 毫秒"; machine; login || exit 1
api /api/admin/v1/auth/second-factor/reminder/actions/snooze '{}' > /dev/null; api /api/admin/personalization '{"personalization":{"themeSettings":{"themes":{"orbit":{"enabled":true}}}}}' > /dev/null
$LOAD watch --unit "$UNIT" --data "$D" --dur 20s --label "空闲（没有探针）"

say "接入探针"
start_agents 20s; echo "全部连上用了 $(wait_agents 180) 秒"
sleep 20; agents_status 1 > /dev/null
$LOAD watch --unit "$UNIT" --data "$D" --dur 150s --csv "$W/idle.csv" --label "只有探针上报"
echo "探针：$(agents_status 1)"
[[ -n ${PROF:-1} ]] && { curl -s -o "$W/cpu-agents.pb" "$PP/debug/pprof/profile?seconds=60"; go tool pprof -top -nodecount=25 "$BIN/nodelux-panel" "$W/cpu-agents.pb" 2>/dev/null | head -32; }

say "逐个接口（探针照常上报，没有别的访客）"
$LOAD bench --panel "$B" --nodes "$W/nodes.json" --cookie "$COOKIE" --csrf "$CSRF" --rounds "$ROUNDS" --limit 6m --out "$W/bench.json" & BP=$!
$LOAD watch --unit "$UNIT" --data "$D" --csv "$W/bench.csv" --label "量接口期间" & WP=$!
wait $BP; kill -TERM $WP; wait $WP
echo "探针：$(agents_status 1)"

say "100 个访客同时开着首页"
$LOAD visit --panel "$B" --nodes "$W/nodes.json" --n 100 --dur 100s & VP=$!
sleep 15; $LOAD watch --unit "$UNIT" --data "$D" --dur 80s --csv "$W/visit.csv" --label "100 个访客" & WP=$!
sleep 10; curl -s -o "$W/cpu-visit.pb" "$PP/debug/pprof/profile?seconds=30"; curl -s -o "$W/heap-visit.pb" "$PP/debug/pprof/heap"
$LOAD bench --panel "$B" --nodes "$W/nodes.json" --cookie "$COOKIE" --csrf "$CSRF" --rounds 2 --limit 40s --only "首页,后台服务器,健康检查,网络质量 24h,详情最新" --out "$W/bench-visit.json"
wait $WP $VP
echo "探针：$(agents_status 1)"
go tool pprof -top -nodecount=25 "$BIN/nodelux-panel" "$W/cpu-visit.pb" 2>/dev/null | head -32
go tool pprof -top -nodecount=12 -sample_index=inuse_space "$BIN/nodelux-panel" "$W/heap-visit.pb" 2>/dev/null | head -18

say "时间窗口往前走了一格，第一个打开 24 小时总览的人要等多久"
sleep $((325 - $(date +%s) % 300)); curl -s -o /dev/null -w "  %{time_total} 秒，HTTP %{http_code}\n" "$B/api/network-quality/nodes-overview?view=board&timeRange=24h"

say "日志里的问题"; problems; systemctl show "$UNIT" -p NRestarts
want "面板没有重启过" '[[ $(systemctl show '"$UNIT"' -p NRestarts --value) == 0 ]]' "$(tail -5 "$W/panel.log")"
stop_panel; want "数据库完好" '[[ $(sqlite3 "$D/nodelux.db" "PRAGMA quick_check") == ok ]]'
finish
