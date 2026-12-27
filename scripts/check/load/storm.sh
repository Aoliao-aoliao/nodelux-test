#!/usr/bin/env bash
# 一起掉线、一起重连、网络闪断。用法：storm.sh restart|alerts|flaky [节点数] [目标数] [内存]
set -u; source "$(dirname "$0")/lib.sh"
WHAT=${1:-restart}; N=${2:-300}; [[ $WHAT == flaky ]] && N=${2:-100}; T=${3:-20}; MEM=${4:-1G}
tg() { # 开假的 Telegram：每分钟最多几条、超了等几秒、对话号
  pkill -f "load hook" 2>/dev/null; sleep 0.3; : > "$W/hook.log"; $LOAD hook --log "$W/hook.log" --limit "$1" --after "$2" > "$W/hookd.log" 2>&1 &
  sleep 0.5; api /api/admin/v1/notification/telegram/config "{\"enabled\":true,\"token\":\"123456:TEST\",\"chatIds\":[\"$3\"],\"webhook\":false,\"baseApiUrl\":\"http://127.0.0.1:18211\"}" | cut -c1-160; echo
}
report() { # 掉线、恢复通知对不对得上：每台节点应该先「离线」后「恢复」，各一条
  python3 - "$W/hook.log" "$1" "${2:-}" <<'PY'
import json,re,sys,collections
rows=[json.loads(l) for l in open(sys.argv[1])]; want=int(sys.argv[2])
ok=[r for r in rows if r.get('code')==200]; lim=[r for r in rows if r.get('code')==429]
seq=collections.defaultdict(list); lag=[]
for r in ok:
    n=re.search(r'服务器：(\S+-\d{3})',r['text']); m=re.search(r'服务器(离线|上线|仍然离线)',r['text'].split('\n')[0])
    if n and m: seq[n[1]].append('恢复在线' if m[1]=='上线' else m[1])
down=sum('离线' in v for v in seq.values()); up=sum('恢复在线' in v for v in seq.values())
bad=[k for k,v in seq.items() if v and v[-1]=='离线' and '恢复在线' in v]
dup=[k for k,v in seq.items() if len(v)!=len(set(v))]
first,last=(ok[0]['at'],ok[-1]['at']) if ok else (0,0)
print(f"收到 {len(ok)} 条消息（另有 {len(lim)} 次被限速），历时 {last-first:.0f} 秒；说到离线的节点 {down} 台、恢复 {up} 台（应各 {want} 台）")
print(f"顺序反了（先收到恢复、后收到离线，最后一条看着像还在离线）的 {len(bad)} 台：{bad[:6]}；重复的 {len(dup)} 台")
if len(sys.argv)>3 and sys.argv[3]=='show':
    for r in ok[:3]: print('  例：',r['text'].replace('\n',' ')[:160])
PY
}
deliver() { sqlite3 "$D/nodelux.db" "SELECT status,reason_code,count(*),max(attempt_count) FROM notify_deliveries GROUP BY 1,2" | tr '\n' ' '; echo; }

fresh; seed_nodes "$N" "$T"; bash "$HERE/history.sh" "$D/nodelux.db" 0.1
start_panel "$MEM"; echo "启动：$(wait_up 120) 毫秒"; machine; login || exit 1

if [[ $WHAT == restart ]]; then
  start_agents 20s; echo "$N 台全部连上用了 $(wait_agents 180) 秒"; sleep 75; echo "平时：$(agents_status 1)"
  once() { # 名称 停多久 停的方式
    say "$1"; $LOAD stall --panel "$B" --cookie "$COOKIE" --label "$1" & sp=$!
    $LOAD watch --unit "$UNIT" --data "$D" --every 1s --csv "$W/restart-$2.csv" --label "$1" & wp=$!
    if [[ $3 == stop ]]; then stop_panel; else systemctl kill -s KILL "$UNIT"; fi
    sleep "$2"; [[ $3 == stop ]] && start_panel "$MEM"; t0=$(ms); echo "面板起来：$(wait_up 120) 毫秒"
    echo "$N 台全部连回来用了 $(wait_agents 240) 秒（从面板能访问算起）"; sleep 60; kill -TERM $wp $sp; wait $wp $sp
    echo "探针：$(agents_status 1)"
  }
  once "正常重启（停 3 秒）" 3 stop; once "停 90 秒再起（探针都退避到很久才试一次）" 90 stop; once "kill -9 后自动拉起" 1 kill
  problems
elif [[ $WHAT == alerts ]]; then
  A=100; start_agents 10s; echo "$N 台全部连上用了 $(wait_agents 180) 秒"
  say "$A 台同时离线，2 分半后恢复；对方是群（每分钟最多收 20 条，超了回 429）"
  tg 20 20 -1001; sleep 95; curl -s "$CTL/down?n=$A"; t0=$(ms)
  $LOAD stall --panel "$B" --cookie "$COOKIE" --label "掉线到通知发完" & sp=$!
  sleep 155; echo "掉线 155 秒时：$(curl -s http://127.0.0.1:18211/stats)"; report $A show
  curl -s "$CTL/up"; for i in $(seq 1 100); do sleep 10; s=$(sqlite3 "$D/nodelux.db" "SELECT count(*) FROM notify_deliveries WHERE status IN ('queued','retrying')"); [[ $s == 0 && $i -gt 6 ]] && break; done
  echo "从掉线到最后一条发完：$(secs $t0) 秒"; report $A; deliver; kill -TERM $sp; wait $sp
  want "$A 台的离线、恢复都收到了，各一条" "report $A | grep -q '离线的节点 $A 台、恢复 $A 台'"
  want "没有先恢复后离线的" "report $A | grep -q '看着像还在离线）的 0 台'"
  want "没有重复的" "report $A | grep -q '重复的 0 台'"
  want "没有当成失败丢掉的" "[[ \$(sqlite3 $D/nodelux.db \"SELECT count(*) FROM notify_deliveries WHERE status='failed'\") == 0 ]]" "$(deliver)"
  say "私聊、发到一半重启面板"
  tg 30 10 10001; curl -s "$CTL/down?n=$A"; sleep 170; systemctl restart "$UNIT"; wait_up 60; sleep 20; curl -s "$CTL/up"
  for i in $(seq 1 60); do sleep 10; s=$(sqlite3 "$D/nodelux.db" "SELECT count(*) FROM notify_deliveries WHERE status IN ('queued','retrying')"); [[ $s == 0 && $i -gt 10 ]] && break; done; report $A; deliver
  want "重启后离线、恢复都收到了" "report $A | grep -q '离线的节点 $A 台、恢复 $A 台'"
  want "重启后没有先恢复后离线的" "report $A | grep -q '看着像还在离线）的 0 台'"
  problems
elif [[ $WHAT == flaky ]]; then
  # 探针放进单独的网络空间，中间那条线用 tc 弄坏
  ip netns add nlxag; ip link add nlxa type veth peer name nlxb; ip link set nlxb netns nlxag; ip addr add 10.77.0.1/24 dev nlxa; ip link set nlxa up
  ip netns exec nlxag ip addr add 10.77.0.2/24 dev nlxb; ip netns exec nlxag ip link set nlxb up; ip netns exec nlxag ip link set lo up
  ip netns exec nlxag taskset -c 1-3 "$BIN/load" agents --panel "http://10.77.0.1:$PORT" --nodes "$W/nodes.json" --ramp 10s --ctl 10.77.0.2:18210 > "$W/agents.log" 2>&1 &
  CTL=http://10.77.0.2:18210; echo "$N 台全部连上用了 $(wait_agents 180) 秒"; tg 0 5 10001; sleep 100
  net() { tc qdisc replace dev nlxa root netem "$@" 2>/dev/null; ip netns exec nlxag tc qdisc replace dev nlxb root netem "$@" 2>/dev/null; }
  fine() { tc qdisc del dev nlxa root 2>/dev/null; ip netns exec nlxag tc qdisc del dev nlxb root 2>/dev/null; }
  n_off() { grep -cF '离线\n\n' "$W/hook.log"; }; n_on() { grep -cF '恢复在线\n\n' "$W/hook.log"; }
  see() { curl -s "$B/api/allnode_status?view=home" | js "sum(1 for v in d['data'].values() if v['stat'].get('offline') is True)"; }
  try() { # 名称 秒数 netem 参数…
    local label=$1 s=$2 t0 mx=0 o ev0; shift 2; ev0=$(sqlite3 "$D/nodelux.db" "SELECT count(*) FROM node_events WHERE kind='offline'"); : > "$W/hook.log"; agents_status 1 > /dev/null
    say "$label"; net "$@"; t0=$(ms); while (($(ms) - t0 < s * 1000)); do o=$(see); ((${o:-0} > mx)) && mx=$o; sleep 2; done
    fine; t0=$(ms); for ((i = 0; i < 200; i++)); do o=$(see); ((${o:-0} > mx)) && mx=$o; [[ $o == 0 ]] && break; sleep 1; done
    echo "页面上最多同时显示离线 $mx 台；网络好了以后 $(secs $t0) 秒全部恢复显示"; sleep 40; agents_status 1
    for i in $(seq 1 90); do [[ $(sqlite3 "$D/nodelux.db" "SELECT count(*) FROM notify_deliveries WHERE status IN ('queued','retrying')") == 0 ]] && break; sleep 10; done   # 一条条发，等发完再数
    echo "记进时间轴的掉线：$(($(sqlite3 "$D/nodelux.db" "SELECT count(*) FROM node_events WHERE kind='offline'") - ev0)) 次；收到的通知：$(n_off) 条离线、$(n_on) 条恢复"
  }
  try "丢包 10%、延迟 200±100 毫秒，持续 90 秒" 90 loss 10% delay 200ms 100ms
  try "丢包 30%、延迟 400±200 毫秒，持续 90 秒" 90 loss 30% delay 400ms 200ms
  want "丢包、延迟高时不误报离线" '[[ $(n_off) == 0 ]]'
  try "完全断开 15 秒" 15 loss 100%; want "断 15 秒不误报" '[[ $(n_off) == 0 ]]'
  try "完全断开 45 秒" 45 loss 100%; want "断 45 秒不误报" '[[ $(n_off) == 0 ]]'
  try "完全断开 80 秒" 80 loss 100%; want "断 80 秒不误报（默认 120 秒才通知）" '[[ $(n_off) == 0 ]]'
  try "完全断开 180 秒" 180 loss 100%; want "断 3 分钟每台各一条离线、一条恢复" '[[ $(n_off) == '"$N"' && $(n_on) == '"$N"' ]]'
  problems
fi
stop_panel; want "数据库完好" '[[ $(sqlite3 "$D/nodelux.db" "PRAGMA quick_check") == ok ]]'
finish
