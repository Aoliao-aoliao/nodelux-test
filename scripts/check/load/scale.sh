#!/usr/bin/env bash
# 大量节点：小机器上接 N 台探针、每台 M 个监控目标，量占用、接口耗时、100 个访客同时看。
# 用法：scale.sh <内存 1G|512M> <节点数> <目标数> [历史数据] [CPU 配额] [轮数]
# 历史数据：default 面板默认的保留天数，short 各项都改到能设的最短，long 改长（分钟 14 天、5 分钟 30 天、小时 180 天、天 365 天），都造满；
#   写数字（0~1）时按默认天数造，分钟和 5 分钟级的只造这么多倍。最后打印一行「表格」，拿来整理多少节点配什么机器
set -u; source "$(dirname "$0")/lib.sh"
MEM=$1; N=$2; T=$3; K=${4:-default}; CPU=${5:-100%}; ROUNDS=${6:-8}; export KEEP="3 8 32 90 3 91"; KEPT=$K
case $K in short) KEEP="1 7 7 30 1 7"; K=1 ;; long) KEEP="14 30 180 365 14 365"; K=1 ;; default) K=1 ;; esac
read -r -a KD <<< "$KEEP"
fresh; say "准备：内存 $MEM，CPU $CPU，$N 台节点 × $T 个目标，保留 $KEPT（分钟 ${KD[0]} 天、5 分钟 ${KD[1]} 天、小时 ${KD[2]} 天、天 ${KD[3]} 天，×$K）"
seed_nodes "$N" "$T"
# 面板里的保留天数也改成一样的，不然一启动就清掉了
sqlite3 "$D/nodelux.db" "INSERT OR REPLACE INTO settings(k,v) VALUES('storage.retention','{\"tcping\":{\"minute_days\":${KD[0]},\"minute_5m_days\":${KD[1]},\"hour_days\":${KD[2]},\"day_days\":${KD[3]}},\"load\":{\"load_minute_days\":${KD[4]},\"load_hour_days\":${KD[5]}}}')"
[[ $K != 0 ]] && { t0=$(ms); bash "$HERE/history.sh" "$D/nodelux.db" "$K"; echo "造数据用了 $((($(ms) - t0) / 1000)) 秒"; }
start_panel "$MEM" "$CPU"; UPMS=$(wait_up 1200); echo "第一次启动到能访问：$UPMS 毫秒（库里没有版本记录，按升级处理，先备份整个库）"; machine; login || exit 1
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
$LOAD watch --unit "$UNIT" --data "$D" --dur 100s --csv "$W/visit.csv" --label "100 个访客" & WP=$!   # 先开始记：访客刚涌进来那几秒最吃内存
sleep 3; $LOAD visit --panel "$B" --nodes "$W/nodes.json" --n 100 --dur 95s > "$W/visit.txt" & VP=$!
sleep 25; curl -s -o "$W/cpu-visit.pb" "$PP/debug/pprof/profile?seconds=30"; curl -s -o "$W/heap-visit.pb" "$PP/debug/pprof/heap"
$LOAD bench --panel "$B" --nodes "$W/nodes.json" --cookie "$COOKIE" --csrf "$CSRF" --rounds 2 --limit 40s --only "首页,后台服务器,健康检查,网络质量 24h,详情最新" --out "$W/bench-visit.json"
wait $WP $VP; cat "$W/visit.txt"
echo "探针：$(agents_status 1)"
go tool pprof -top -nodecount=25 "$BIN/nodelux-panel" "$W/cpu-visit.pb" 2>/dev/null | head -32
go tool pprof -top -nodecount=12 -sample_index=inuse_space "$BIN/nodelux-panel" "$W/heap-visit.pb" 2>/dev/null | head -18

say "时间窗口往前走了一格，第一个打开 24 小时总览的人要等多久"
sleep $((325 - $(date +%s) % 300)); NEXT=$(curl -s -o /dev/null -w "%{time_total}" "$B/api/network-quality/nodes-overview?view=board&timeRange=24h"); echo "  $NEXT 秒"

say "日志里的问题"; problems; RS=$(systemctl show "$UNIT" -p NRestarts --value)
want "面板没有重启过" '[[ $RS == 0 ]]' "$(tail -5 "$W/panel.log")"
stop_panel; python3 - "$W" "$MEM" "$CPU" "$N" "$T" "$KEPT" "$NEXT" "$(du -m "$D/nodelux.db" | cut -f1)" "$RS" "$UPMS" <<'PY'
import csv,json,sys,os,re
w,mem,cpu,n,t,kept,nxt,db,rs,up=sys.argv[1:]
def col(f,k,skip=0):
    p=f'{w}/{f}.csv'; r=list(csv.DictReader(open(p)))[skip:] if os.path.exists(p) else []
    return [float(x[k]) for x in r]
avg=lambda v: sum(v)/len(v) if v else 0
top=lambda v: max(v) if v else 0
b={x['name']:x for x in json.load(open(f'{w}/bench.json'))}
q=lambda k:f"{b[k]['first']:.0f}/{b[k]['p50']:.0f}" if k in b else '-'
main=['首页网页','首页全部节点','首页网络小结(100台)','首页流量(100台)','网络质量 24h','详情网页','详情最新数据','详情图表 24h','详情网络 24h','后台服务器列表页','后台服务器总览','仪表盘网页']
over=[f"{x['name']} {x['p95']:.0f}" for x in sorted(b.values(),key=lambda x:-x['p95']) if x['p95']>1000]
v=col('visit','cpu_pct'); full=sum(5 for x in v if x>0.9*float(cpu.strip('%'))); m=re.search(r'接口.*',open(f'{w}/visit.txt').read())
wrote=col('idle','wrote_mb'); worst=max([(b[k]['max'],k) for k in main if k in b] or [(0,'-')])
print(f"表格 | {mem} 内存、CPU {cpu} | {n} 台 × {t} 个目标 | 保留 {kept} | 库 {float(db)/1000:.2f} GB，升级后第一次启动 {float(up)/1000 if up.isdigit() else 0:.0f} 秒 | 只有探针：CPU {avg(col('idle','cpu_pct')):.1f}%（最高 {top(col('idle','cpu_pct')):.0f}%）、内存 {avg(col('idle','rss_mb')):.0f} MB、写盘每天 {(wrote[-1]/150*86400/1000 if wrote else 0):.1f} GB"
      f" | 打开各页面：内存最高 {top(col('bench','peak_mb')):.0f} MB | 第一次/之后（毫秒）：首页小结 {q('首页网络小结(100台)')}，网络质量 1h {q('网络质量 1h')}、24h {q('网络质量 24h')}、7d {q('网络质量 7d')}、30d {q('网络质量 30d')}，详情 30 天 {q('详情网络 30d')}，后台列表 {q('后台服务器列表页')}"
      f" | 常用页面最慢的一次 {worst[1]} {worst[0]:.0f} 毫秒 | p95 超过 1 秒的：{'、'.join(over) or '没有'} | 走一格后第一个打开 24h：{float(nxt or 0)*1000:.0f} 毫秒"
      f" | 100 个访客一起进来：CPU 占满 {full} 秒、内存最高 {top(col('visit','peak_mb')):.0f} MB，半分钟后 CPU 平均 {avg(v[7:]):.0f}%，{m.group(0) if m else ''} | 重启 {rs} 次")
PY
want "数据库完好" '[[ $(sqlite3 "$D/nodelux.db" "PRAGMA quick_check") == ok ]]'
finish
