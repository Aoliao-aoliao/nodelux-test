#!/usr/bin/env bash
# 坏环境。用法：bad.sh disk|kill|power|env|clock
set -u; source "$(dirname "$0")/lib.sh"
WHAT=${1:-disk}; N=${2:-30}; T=${3:-10}
last_ts() { sqlite3 "$1" "SELECT (SELECT max(ts)/1000 FROM metrics_m), (SELECT max(ts) FROM nq_m), (SELECT sum(rx+tx) FROM traffic_hourly)"; }
says() { tail -c "+${1:-1}" "$W/panel.log" | grep -aE "level=(ERROR|WARN)|panic|失败|空间|只读|备份|disk|full" | sed -E 's/time=[^ ]+ //; s/(sid|node)=[^ ]+/\1=…/g' | sort | uniq -c | sort -rn | head -"${2:-12}" | cut -c1-260; }
mark() { stat -c %s "$W/panel.log" 2>/dev/null || echo 0; }

if [[ $WHAT == disk ]]; then
  # 数据目录放在一块 160MB 的盘上，边跑边写满，再腾出空间
  fresh; dd if=/dev/zero of="$W/disk.img" bs=1M count=160 status=none; mkfs.ext4 -q -m 0 "$W/disk.img"; mount -o loop "$W/disk.img" "$D"
  seed_nodes "$N" "$T"; start_panel 1G; echo "启动：$(wait_up 60) 毫秒"; login || exit 1
  pkill -f "load hook"; : > "$W/hook.log"; $LOAD hook --log "$W/hook.log" > /dev/null 2>&1 & sleep 0.5
  api /api/admin/v1/notification/webhook/config '{"name":"本地","enabled":true,"url":"http://127.0.0.1:18211/hook","method":"POST","headers":{},"body_template":"{\"t\":\"{{title}}\",\"m\":\"{{message}}\"}","timeout":5000}' > /dev/null
  start_agents 5s; wait_agents 60 > /dev/null; sleep 75; before=$(last_ts "$D/nodelux.db"); echo "写满之前：$before"
  say "写满硬盘"; m=$(mark); dd if=/dev/zero of="$D/fill" bs=64k status=none 2>/dev/null; dd if=/dev/zero of="$D/fill2" bs=1k status=none 2>/dev/null; df -h "$D" | tail -1; sleep 150
  echo "面板还活着：$(curl -s -m 5 "$B/health")；探针在线 $(agents_status | js "d['在线']") / $N；重启次数 $(systemctl show "$UNIT" -p NRestarts --value)"
  echo "首页：$(curl -s -m 10 -o /dev/null -w '%{http_code} %{time_total}s' "$B/")，全部节点接口 $(curl -s -m 10 "$B/api/allnode_status?view=home" | js "sum(1 for v in d['data'].values() if not v['stat'].get('offline'))") 台在线"
  echo "这时登录：$(rm -f "$W/j2"; curl -s -m 10 -c "$W/j2" -H 'Content-Type: application/json' -d "{\"originalPassword\":\"$PASS\"}" "$B/login" | cut -c1-200)"
  echo "这时保存节点：$(api /admin/servers/load000001/edit '{"name":"改名试试"}' | cut -c1-200)"
  echo "这时备份：$(id=$(api /api/admin/database-backups '{}' | js "d.get('jobId') or d['data'].get('jobId') or d['data'].get('id')"); sleep 3; api "/api/admin/database-backups/jobs/$id" | cut -c1-260)"
  curl -s "$CTL/down?from=0&n=3" > /dev/null; sleep 150; echo "日志里："; says "$m"; echo "通知："; cut -c1-200 "$W/hook.log" | tail -8
  want "写满期间掉线的节点照样发告警" "[[ $(grep -c '离线' "$W/hook.log") -ge 3 ]]" "收到 $(wc -l < "$W/hook.log") 条"
  want "写满时管理员收到提醒" "grep -q '硬盘满' $W/hook.log"; want "登录、保存失败时说清楚是硬盘满了" "[[ '$(curl -s -m 10 -H 'Content-Type: application/json' -d "{\"originalPassword\":\"$PASS\"}" "$B/login")$(api /admin/servers/load000001/edit '{"name":"改名试试"}')' == *硬盘满*硬盘满* ]]"
  curl -s "$CTL/up" > /dev/null
  say "写满时重启面板"; m=$(mark); systemctl restart "$UNIT"; r=$(wait_up 25); echo "重启后：$r"; says "$m" 8; tail -3 "$W/panel.log" | cut -c1-300
  say "腾出空间"; rm -f "$D/fill" "$D/fill2"; t0=$(ms); r=$(wait_up 60); want "腾出空间后面板能访问" '[[ "'"$r"'" != 没起来* ]]' "$r"
  echo "探针全部在线用了 $(wait_agents 120) 秒"; sleep 130; after=$(last_ts "$D/nodelux.db"); echo "腾出 2 分钟后：$after（现在 $(date +%s)）"
  want "腾出空间后自己恢复写入" "(( $(date +%s) - $(echo "$after" | cut -d'|' -f1) < 130 ))" "$after"
  login; want "登录和保存恢复正常" '[[ $(api /admin/servers/load000001/edit "{\"name\":\"改名成功\"}") == *true* ]]'
  want "流量没有少记（写满期间的补回来了）" "(( $(echo "$after" | cut -d'|' -f3) > $(echo "$before" | cut -d'|' -f3) ))"
  echo "重启次数 $(systemctl show "$UNIT" -p NRestarts --value)"; ls -la "$D" "$D/backups" 2>/dev/null | head -30
  stop_panel; want "数据库完好" '[[ $(integrity "$D/nodelux.db") == ok ]]' "$(integrity "$D/nodelux.db")"; umount "$D"

  say "升级时硬盘不够：升级前的备份做不出来"
  fresh; dd if=/dev/zero of="$W/disk.img" bs=1M count=400 status=none; mkfs.ext4 -q -m 0 "$W/disk.img"; mount -o loop "$W/disk.img" "$D"
  seed_nodes 30 5; bash "$HERE/history.sh" "$D/nodelux.db" 0.1; sqlite3 "$D/nodelux.db" "PRAGMA wal_checkpoint(TRUNCATE); INSERT OR REPLACE INTO settings(k,v) VALUES('app.version','\"0.1.0\"')" > /dev/null
  dd if=/dev/zero of="$D/fill" bs=1M count=$(($(df -BM --output=avail "$D" | tail -1 | tr -d 'M ') - 10)) status=none; df -h "$D" | tail -1; m=$(mark); start_panel 1G; echo "启动：$(wait_up 15)"; tail -c "+$m" "$W/panel.log" | sort | uniq -c | head -5 | cut -c1-300
  rm -f "$D/fill"; want "腾出空间后自动起来" '[[ $(wait_up 60) != 没起来* ]]'; ls "$D/backups/protection"; stop_panel; want "数据库完好" '[[ $(integrity "$D/nodelux.db") == ok ]]'; umount "$D"

elif [[ $WHAT == kill || $WHAT == power ]]; then
  # kill：写入最忙的时候 kill -9；power：把整块盘当场停掉（没落盘的全丢），等于断电
  R=${4:-40}; [[ $WHAT == power ]] && R=${4:-25}; fresh; if [[ $WHAT == power ]]; then dd if=/dev/zero of="$W/disk.img" bs=1M count=1500 status=none; mkfs.ext4 -q "$W/disk.img"; mount -o loop "$W/disk.img" "$D"; fi
  seed_nodes "$N" "$T"; bash "$HERE/history.sh" "$D/nodelux.db" 0.05; start_panel 1G; wait_up 60 > /dev/null; login || exit 1; start_agents 3s; wait_agents 60 > /dev/null; sleep 65
  bad=0; lost=(); gone=(); ups=(); cfg=0; up=$(date +%s)
  for i in $(seq 1 "$R"); do
    [[ $WHAT == power ]] && sleep $((65 + RANDOM % 60))   # 断电之间隔开一两分钟：连着断的话，丢掉的会一次次累加，看不出一次丢多少
    sleep "$((RANDOM % 8)).$((RANDOM % 10))"; (($(date +%s) % 60 > 50)) && sleep $((60 - $(date +%s) % 60)) # 多数在整分钟附近下手：那时写得最多
    api /admin/servers/load000002/edit "{\"data\":{\"notes\":\"第 $i 次\"}}" > /dev/null; t=$(date +%s); was=$(sqlite3 "$D/nodelux.db" "SELECT max(ts)/1000 FROM metrics_m")
    if [[ $WHAT == kill ]]; then systemctl kill -s KILL "$UNIT"
    else xfs_io -x -c "shutdown" "$D"; systemctl kill -s KILL "$UNIT"; systemctl stop "$UNIT"; umount "$D" || { sleep 1; umount -l "$D"; }; mount -o loop "$W/disk.img" "$D" || { echo "第 $i 次：挂不上盘"; break; }; fi
    cp "$D/nodelux.db" "$W/x.db"; cp "$D/nodelux.db-wal" "$W/x.db-wal" 2>/dev/null
    c=$(integrity "$W/x.db"); [[ $c == ok ]] || { bad=$((bad + 1)); echo "第 $i 次损坏：$c"; }
    nq=$(sqlite3 "$W/x.db" "SELECT max(ts) FROM nq_m"); m=$(sqlite3 "$W/x.db" "SELECT max(ts)/1000 FROM metrics_m"); note=$(sqlite3 "$W/x.db" "SELECT notes FROM servers WHERE sid='load000002'"); x=$((t - m - 60)); gone+=($((was - m)))
    [[ $WHAT == kill ]] && ((x > t - up)) && x=$((t - up)); lost+=("$x")   # 隔几秒就强行结束一次：上次起来以前丢的，上次已经算过，不累加
    [[ $note == "第 $i 次" ]] || cfg=$((cfg + 1)); rm -f "$W"/x.db*
    [[ $WHAT == power ]] && start_panel 1G; ups+=("$(wait_up 60)"); up=$(date +%s)
  done
  echo "$R 次后：损坏 $bad 次；刚保存就断、没留住的设置 $cfg 次"; echo "丢掉的分钟数据（秒，断的时刻减去库里最后一分钟结束）：$(printf '%s\n' "${lost[@]}" | sort -n | uniq -c | awk '{printf "%s秒×%s ",$2,$1}')"
  echo "断之前库里已经有、断之后没了的（秒）：$(printf '%s\n' "${gone[@]}" | sort -n | uniq -c | awk '{printf "%s秒×%s ",$2,$1}')"
  echo "重新能访问（毫秒）：$(printf '%s\n' "${ups[@]}" | sort -n | awk '{a[NR]=$1} END{print "中位",a[int((NR+1)/2)],"最慢",a[NR]}')"; echo "全部连回：$(wait_agents 120) 秒"
  want "$R 次后数据库都完好" "[[ $bad == 0 ]]"; want "每次最多丢三分钟的曲线" "(( $(printf '%s\n' "${lost[@]}" | sort -n | tail -1) <= 180 ))"
  [[ $WHAT == kill ]] && want "kill -9 不丢已保存的设置" "[[ $cfg == 0 ]]"
  sleep 70; want "之后照常写入" "(( $(date +%s) - $(last_ts "$D/nodelux.db" | cut -d'|' -f1) < 130 ))"; problems; stop_panel; want "数据库完好" '[[ $(integrity "$D/nodelux.db") == ok ]]'
  [[ $WHAT == power ]] && umount "$D"

elif [[ $WHAT == env ]]; then
  fresh; dd if=/dev/zero of="$W/disk.img" bs=1M count=300 status=none; mkfs.ext4 -q "$W/disk.img"; mount -o loop,errors=remount-ro "$W/disk.img" "$D"; seed_nodes "$N" "$T"; bash "$HERE/history.sh" "$D/nodelux.db" 0.05
  start_panel 1G; wait_up 60 > /dev/null; login || exit 1; start_agents 3s; wait_agents 60 > /dev/null; sleep 65

  say "运行中数据目录变成只读（硬盘出错时系统会这样）"; m=$(mark); echo 1 > "/sys/fs/ext4/$(basename "$(findmnt -no SOURCE "$D")")/trigger_fs_error"; touch "$D/x" 2>/dev/null && echo "变只读没成功"; sleep 75
  R=$(api /admin/servers/load000001/edit '{"name":"只读时改名"}'); echo "面板：$(curl -s -m 5 "$B/health")；在线 $(agents_status | js "d['在线']")；首页 $(curl -s -o /dev/null -w '%{http_code}' "$B/")；保存：$(cut -c1-200 <<< "$R")"; says "$m" 6
  want "保存失败时说清楚原因" '[[ $R == *只读* || $R == *硬盘读写出错* ]]'
  m=$(mark); systemctl restart "$UNIT"; echo "只读时重启：$(wait_up 12)"; tail -c "+$m" "$W/panel.log" | sort | uniq -c | sort -rn | head -4 | cut -c1-300
  want "起不来时日志里说清楚原因" "tail -c +$m $W/panel.log | grep -q '只读'"
  systemctl stop "$UNIT"; umount "$D"; e2fsck -fy "$W/disk.img" > /dev/null 2>&1; mount -o loop,errors=remount-ro "$W/disk.img" "$D"; start_panel 1G; want "硬盘修好后能起来" '[[ $(wait_up 60) != 没起来* ]]'; echo "全部连回 $(wait_agents 120) 秒"; stop_panel; want "数据库完好" '[[ $(integrity "$D/nodelux.db") == ok ]]'

  say "内存不够被系统杀掉"; start_panel 1G; echo "启动：$(wait_up 30) 毫秒，$(wait_agents 120) 秒全部连回"
  for i in 1 2 3; do systemctl set-property --runtime "$UNIT" MemoryMax=8M; sleep 12; systemctl set-property --runtime "$UNIT" MemoryMax=1G; echo "第 $i 次：重新能访问用了 $(wait_up 60) 毫秒，全部连回 $(wait_agents 120) 秒"; done
  K=$(dmesg 2>/dev/null | grep -c 'Killed process.*nodelux-panel'); echo "被系统杀掉 $K 次，自动拉起 $(systemctl show "$UNIT" -p NRestarts --value) 次"; want "确实被杀过，并且自动拉起" "(( K > 0 ))"; stop_panel
  want "被杀几次后数据库仍完好" '[[ $(integrity "$D/nodelux.db") == ok ]]'
  start_panel 1G; want "内存够了就恢复" '[[ $(wait_up 60) != 没起来* ]]'; echo "全部连回 $(wait_agents 120) 秒"; want "数据照常写" 'sleep 70; (( $(date +%s) - $(last_ts "$D/nodelux.db" | cut -d"|" -f1) < 130 ))'

  say "同一个数据目录误开第二个面板"; m=$(mark); "$BIN/nodelux-panel" serve --listen :18299 --data "$D" > "$W/second.log" 2>&1 & p2=$!; sleep 25   # 它会先等 20 秒，看前一个是不是正在退出
  if kill -0 $p2 2>/dev/null; then echo "第二个也跑起来了：$(curl -s -m 3 http://127.0.0.1:18299/health)"; pkill -f "load hook"; : > "$W/hook.log"; $LOAD hook --log "$W/hook.log" > /dev/null 2>&1 & sleep 1
    login; api /api/admin/v1/notification/webhook/config '{"name":"本地","enabled":true,"url":"http://127.0.0.1:18211/hook","method":"POST","headers":{},"body_template":"{\"t\":\"{{title}}\"}","timeout":5000}' > /dev/null
    sleep 240; echo "两个一起跑 4 分钟收到的通知（探针都在线，不该有）："; cut -c1-160 "$W/hook.log" | sort | uniq -c | sort -rn | head -5; says "$m" 5
  else echo "第二个没起来，提示："; tail -3 "$W/second.log" | cut -c1-300; fi
  want "第二个面板起不来，并且说清楚原因" "! kill -0 $p2 2>/dev/null && grep -q '另一个面板' $W/second.log" "第二个还在运行"; kill $p2 2>/dev/null; wait $p2 2>/dev/null
  want "原来的面板不受影响" '[[ $(curl -s -m 5 "$B/health") == *ok* ]]'

  say "DNS 坏掉"; stop_panel; printf 'nameserver 127.0.0.77\n' > "$W/bad-resolv"; m=$(mark); start_panel 1G 100% -p "BindReadOnlyPaths=$W/bad-resolv:$(readlink -f /etc/resolv.conf)"; echo "启动：$(wait_up 60) 毫秒"; login
  api /api/admin/v1/notification/telegram/config '{"enabled":true,"token":"123456:TEST","chatIds":["10001"],"webhook":false,"baseApiUrl":""}' > /dev/null
  t0=$(ms); echo "测试 Telegram：$(api /api/admin/v1/notification/telegram/actions/test '{}' | cut -c1-260)"; echo "  用了 $(secs $t0) 秒"
  t0=$(ms); echo "检查更新：$(T=60 api /api/version/check-update | cut -c1-260)"; echo "  用了 $(secs $t0) 秒"; $LOAD stall --panel "$B" --cookie "$COOKIE" --label "DNS 坏掉时" --dur 40s
  want "探针照常在线" '[[ $(agents_status | js "d['"'在线'"']==d['"'总数'"']") == True ]]' "$(agents_status)"; says "$m" 6
  problems; stop_panel; umount "$D"

elif [[ $WHAT == clock ]]; then
  # 系统时间往后、往前跳（虚拟机挂起恢复、没有对时的机器常见）。放在单独的机器上跑
  fresh; seed_nodes "$N" "$T"; bash "$HERE/history.sh" "$D/nodelux.db" 0.1; start_panel 1G; wait_up 60 > /dev/null; login || exit 1; start_agents 3s; wait_agents 60 > /dev/null
  pkill -f "load hook"; : > "$W/hook.log"; $LOAD hook --log "$W/hook.log" > /dev/null 2>&1 & sleep 0.5
  api /api/admin/v1/notification/webhook/config '{"name":"本地","enabled":true,"url":"http://127.0.0.1:18211/hook","method":"POST","headers":{},"body_template":"{\"t\":\"{{title}}\"}","timeout":5000}' > /dev/null; sleep 130
  timedatectl set-ntp false; systemctl stop chrony systemd-timesyncd 2>/dev/null
  snap() { echo "  nq_m $(sqlite3 "$D/nodelux.db" 'SELECT count(*) FROM nq_m') 行，metrics_m $(sqlite3 "$D/nodelux.db" 'SELECT count(*) FROM metrics_m') 行，metrics_h $(sqlite3 "$D/nodelux.db" 'SELECT count(*) FROM metrics_h') 行，审计 $(sqlite3 "$D/nodelux.db" 'SELECT count(*) FROM audit_logs') 行，本月流量 $(sqlite3 "$D/nodelux.db" 'SELECT sum(rx+tx)/1000000 FROM traffic_hourly') MB"; }
  jump() { # 名称 秒数
    say "$1"; : > "$W/hook.log"; snap; real=$(cut -d. -f1 /proc/uptime); base=$(date +%s); date -s "@$((base + $2))" > /dev/null; sleep "${3:-150}"
    echo "跳了以后：$(curl -s -m 5 -o /dev/null -w '%{http_code}' "$B/api/allnode_status")，在线 $(curl -s "$B/api/allnode_status?view=home" | js "sum(1 for v in d['data'].values() if not v['stat'].get('offline'))") / $N，还登录着：$(api /api/admin/nodes/stats | cut -c1-60)"; snap
    date -s "@$((base + $(cut -d. -f1 /proc/uptime) - real))" > /dev/null; sleep 130; echo "改回来以后："; snap
    want "时间跳变不误报离线" "[[ $(grep -c '离线' "$W/hook.log") == 0 ]]" "报了 $(grep -c '离线' "$W/hook.log") 条"
    echo "  在线 $(curl -s "$B/api/allnode_status?view=home" | js "sum(1 for v in d['data'].values() if not v['stat'].get('offline'))") / $N；收到的通知："; cut -c1-140 "$W/hook.log" | sed -E 's/"at":[0-9.e+]+,?//; s/[0-9]{3} /… /' | sort | uniq -c | sort -rn | head -6
    want "改回来后网络质量有新数据" "(( \$(sqlite3 $D/nodelux.db 'SELECT max(ts) FROM nq_m WHERE ts<=strftime(\"%s\",\"now\")+0') > $(date +%s) - 200 ))"
    want "改回来后 5 分钟汇总还在走" "sleep 1; r=\$(curl -s '$B/api/monitor/data?node_id=load000001&time_range=24h' | js \"max(x['created_at'] for x in d['data'])\"); (( r > $(date +%s) - 700 && r <= $(date +%s) + 300 ))" "最新一格 $(curl -s "$B/api/monitor/data?node_id=load000001&time_range=24h" | js "max(x['created_at'] for x in d['data'])")，现在 $(date +%s)"
  }
  api /api/admin/scheduled-tasks '{"type":"database_backup","name":"每天备份","enabled":true,"cronExpr":"0 3 * * *","params":{"syncWebDav":false}}' > /dev/null
  offs() { grep -c '离线' "$W/hook.log"; }
  jump "往后跳 1 小时，2 分半后改回来" 3600; jump "往前跳 1 小时，2 分半后改回来" -3600; jump "往后跳 10 天，2 分半后改回来" 864000; jump "往前跳 10 天，2 分半后改回来" -864000
  login; NX=$(api /api/admin/scheduled-tasks | grep -oE '"nextRunAt":[0-9]+' | head -1 | cut -d: -f2); want "每天的定时备份没有被推到很多天以后" "(( ${NX:-0} > 0 && ${NX:-0} - $(date +%s) <= 86400 ))" "下次执行 ${NX:-没有}，现在 $(date +%s)"

  say "机器休眠或被暂停 4 分钟再恢复"; : > "$W/hook.log"; systemctl kill -s STOP "$UNIT"; sleep 240; systemctl kill -s CONT "$UNIT"; echo "全部连回 $(wait_agents 180) 秒"; sleep 60
  want "醒来以后不误报离线" "[[ $(offs) == 0 ]]" "报了 $(offs) 条"

  say "开机时系统时间超前 10 天，面板起来以后才对时"; stop_panel; real=$(cut -d. -f1 /proc/uptime); base=$(date +%s); date -s "@$((base + 864000))" > /dev/null; start_panel 1G; wait_up 60 > /dev/null; wait_agents 180 > /dev/null; sleep 130
  date -s "@$((base + $(cut -d. -f1 /proc/uptime) - real))" > /dev/null; sleep 60; : > "$W/hook.log"; curl -s "$CTL/down?from=0&n=2" > /dev/null; sleep 200
  want "对时以后，掉线的节点照常告警" "[[ $(offs) == 2 ]]" "报了 $(offs) 条"; curl -s "$CTL/up" > /dev/null; sleep 20
  problems; stop_panel; want "数据库完好" '[[ $(integrity "$D/nodelux.db") == ok ]]'; timedatectl set-ntp true
fi
finish
