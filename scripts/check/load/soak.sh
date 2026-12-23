#!/usr/bin/env bash
# 长时间运行：探针不停掉线重连、访客进进出出、后台页面反复打开，看内存、协程、句柄、连接是不是只涨不降。
# 用法：soak.sh [分钟 75] [节点数 200] [目标数 10] [内存 1G] [browser：同时开着浏览器页面看内存] [历史倍数 1]
set -u; source "$(dirname "$0")/lib.sh"
MINS=${1:-75}; N=${2:-200}; T=${3:-10}; MEM=${4:-1G}; BR=${5:-}; K=${6:-1}
fresh; seed_nodes "$N" "$T"; bash "$HERE/history.sh" "$D/nodelux.db" "$K"
start_panel "$MEM"; echo "启动：$(wait_up 120) 毫秒"; machine; login || exit 1
api /api/admin/v1/auth/second-factor/reminder/actions/snooze '{}' > /dev/null; api /api/admin/personalization '{"personalization":{"themeSettings":{"themes":{"orbit":{"enabled":true}}}}}' > /dev/null
$LOAD hook --log "$W/hook.log" > /dev/null 2>&1 &
api /api/admin/v1/notification/webhook/config '{"name":"本地","enabled":true,"url":"http://127.0.0.1:18211/hook","method":"POST","headers":{},"body_template":"{\"t\":\"{{title}}\"}","timeout":5000}' > /dev/null
start_agents 20s; echo "全部连上用了 $(wait_agents 180) 秒"; sleep 120
END=$((SECONDS + MINS * 60)); say "开始跑 $MINS 分钟"
[[ $BR == browser ]] && { HOLD=$((MINS - 5)) taskset -c 2-3 node "$HERE/browser.js" "$B" "$PASS" 5 首页,大屏,网络质量,后台服务器列表,后台仪表盘 > "$W/browser.log" 2>&1 & }
$LOAD watch --unit "$UNIT" --data "$D" --gc --every 30s --dur "$((MINS * 60))s" --csv "$W/soak.csv" --label "整段" & WP=$!
$LOAD stall --panel "$B" --cookie "$COOKIE" --every 1s --dur "$((MINS * 60))s" --label "整段响应" & SP=$!
( while ((SECONDS < END - 240)); do curl -s "$CTL/flap?from=$((RANDOM % N))&n=20&sec=$((5 + RANDOM % 40))" > /dev/null; sleep 20; done ) &                          # 一批批探针闪断
( while ((SECONDS < END - 240)); do $LOAD visit --panel "$B" --nodes "$W/nodes.json" --n 40 --dur 45s > /dev/null; $LOAD visit --panel "$B" --nodes "$W/nodes.json" --n 20 --dur 30s --view node --pages=false > /dev/null; done ) &   # 访客来来去去
( while ((SECONDS < END - 240)); do $LOAD bench --panel "$B" --nodes "$W/nodes.json" --cookie "$COOKIE" --csrf "$CSRF" --rounds 1 --gap 300ms > "$W/bench-last.txt"; sleep 20; done ) &   # 各个接口轮着打开
( i=0; while ((SECONDS < END - 240)); do i=$((i + 1)); rm -f "$W/j3"; curl -s -o /dev/null -c "$W/j3" -H 'Content-Type: application/json' -d "{\"originalPassword\":\"$PASS\"}" "$B/login"; api /admin/servers/load000003/edit "{\"data\":{\"notes\":\"$i\"}}" > /dev/null
    ((i % 10 == 0)) && api /api/admin/database-backups '{}' > /dev/null; ((i == 8 || i == 45)) && api /api/storage/cleanup '{"dryRun":false}' > /dev/null; sleep 60; done ) &   # 登录、改设置、备份、清理
( sleep 180; curl -s -o "$W/heap-a.pb" "$PP/debug/pprof/heap?gc=1"; sleep $((END - SECONDS - 300)); curl -s -o "$W/heap-b.pb" "$PP/debug/pprof/heap?gc=1" ) &   # 开头和最后各留一份内存明细，看多出来的是什么
wait $WP $SP
say "每 5 分钟一行：时间 CPU 内存RSS 匿名 堆 协程 句柄 连接 数据库 WAL"; awk -F, 'NR%10==2{printf "%s cpu %s%% rss %s anon %s heap %s goro %s fd %s sock %s db %s wal %s\n",$1,$2,$3,$4,$6,$8,$9,$10,$11,$12}' "$W/soak.csv"
python3 - "$W/soak.csv" <<'PY'
import csv,sys,statistics as S
r=list(csv.DictReader(open(sys.argv[1]))); n=len(r); run=r[:max(3,n-10)]; k=max(1,len(run)//3); a,b=run[len(run)//10:len(run)//10+k],run[-k:]   # 最后 5 分钟已经停掉访客，不算
m=lambda x,k:S.median(float(i[k]) for i in x)
bad=0
for k,name,lim in (('heap_mb','回收后的堆内存',1.25),('anon_mb','匿名内存',1.3),('goroutines','协程',1.25),('fds','句柄',1.25)):
    x,y=m(a,k),m(b,k); up=y>x*lim+5; bad+=up; print(f"  {'FAIL' if up else 'PASS'} {name}：前三分之一中位 {x:.0f} → 后三分之一 {y:.0f}")
x,y=float(run[0]['db_mb']),max(float(i['db_mb']) for i in run); bad+=y>x*1.05+20; print(f"  {'FAIL' if y>x*1.05+20 else 'PASS'} 数据库文件：开始 {x:.0f} MB → 最大 {y:.0f} MB → 最后 {float(run[-1]['db_mb']):.0f} MB")
e=r[-1]; print(f"  停掉访客和闪断 4 分钟后：协程 {e['goroutines']}，句柄 {e['fds']}，连接 {e['sockets']}，堆 {e['heap_mb']} MB")
sys.exit(bad)
PY
FAILN=$((FAILN + $?))
say "内存里多出来的是什么（开始 3 分钟时和结束前 5 分钟时相比）"; go tool pprof -top -nodecount=14 -sample_index=inuse_space -diff_base "$W/heap-a.pb" "$BIN/nodelux-panel" "$W/heap-b.pb" 2> /dev/null | tail -n +4
echo "（每台节点存 2 小时的实时曲线，metrics.(*Recorder).Add 在前一个多小时会涨到每 100 台约 6 MB，之后不再涨）"
curl -s "$PP/debug/pprof/goroutine?debug=1" | awk '/^[0-9]+ @/{n=$1} /^#/&&!s[n]++{print n,$3,$4}' | sort -rn | head -12
echo "探针：$(agents_status)"; [[ -f $W/browser.log ]] && { say "浏览器页面一直开着"; cat "$W/browser.log"; }
say "日志里的问题"; problems 20; systemctl show "$UNIT" -p NRestarts; want "没有重启过" '[[ $(systemctl show '"$UNIT"' -p NRestarts --value) == 0 ]]'
stop_panel; want "数据库完好" '[[ $(sqlite3 "$D/nodelux.db" "PRAGMA quick_check") == ok ]]'
finish
