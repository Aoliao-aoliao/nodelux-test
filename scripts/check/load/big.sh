#!/usr/bin/env bash
# 数据量大：90 天 × N 台的历史数据（再加一批过期的），量升级启动、各页面、自动清理、备份、恢复、导出、压缩要多久，期间面板卡不卡，清理后文件变不变大。
# 用法：big.sh [节点数 100] [目标数 10] [内存 1G] [CPU 100%] [upgrade：只量升级后第一次启动；grow：只看反复清理后文件会不会一直变大]
set -u; source "$(dirname "$0")/lib.sh"
N=${1:-100}; T=${2:-10}; MEM=${3:-1G}; CPU=${4:-100%}; ONLY=${5:-}
stall() { $LOAD stall --panel "$B" --cookie "$COOKIE" --label "$1" ${2:+--dur "$2"}; }
dbmb() { echo "$(du -m "$D/nodelux.db" | cut -f1) MB（WAL $(du -m "$D/nodelux.db-wal" 2>/dev/null | cut -f1) MB，空闲页 $(($(sqlite3 "$D/nodelux.db" 'PRAGMA freelist_count') * 4096 / 1048576)) MB）"; }
poll() { # 地址 结束时会出现的字样（正则）：每秒看一次，最多 15 分钟；输出最后一次的内容
  local i s; for ((i = 0; i < 900; i++)); do s=$(api "$1"); [[ $s =~ $2 ]] && { echo "$s"; return; }; sleep 1; done; echo "等了 15 分钟还没结束（面板重启了 $(systemctl show "$UNIT" -p NRestarts --value) 次）：${s:0:200}"
}
during() { # 名称 命令…：执行期间不停请求，最后报告卡了多久
  local label=$1 t0 sp; shift; stall "$label 期间" & sp=$!; sleep 1; t0=$(ms); "$@"; echo "$label 用了 $(secs $t0) 秒"; sleep 1; pkill -TERM -f "load stall"; wait $sp
}
cleaned() { # 等启动时的清理做完：空闲页 30 秒没再变多就算完，最多等 15 分钟
  local a=-1 b i; for ((i = 0; i < 30; i++)); do sleep 30; b=$(sqlite3 "$D/nodelux.db" 'PRAGMA freelist_count'); ((i > 0 && b <= a)) && return; a=$b; done
}
grow() {
  local a b=0 base=0 i t0
  say "清理后文件会不会一直变大：反复塞进一天的数据再清理"
  for i in 1 2 3 4; do
    stop_panel; bash "$HERE/history.sh" "$D/nodelux.db" 0.34 > /dev/null; sqlite3 "$D/nodelux.db" "UPDATE OR IGNORE nq_m SET ts=ts-40*86400 WHERE ts > strftime('%s','now')-86400; UPDATE OR IGNORE metrics_m SET ts=ts-40*86400000 WHERE ts > (strftime('%s','now')-86400)*1000;" ; a=$(dbmb)
    start_panel "$MEM" "$CPU"; wait_up 120 > /dev/null; t0=$(ms); cleaned; echo "第 $i 次：清理前 $a → 启动清理做完（$(secs $t0) 秒）后 $(dbmb)"; b=$(du -m "$D/nodelux.db" | cut -f1)
    [[ $i == 2 ]] && base=$b
  done
  want "从第 2 次起文件不再变大（多出不到 3%）" "(( b * 100 <= base * 103 ))" "第 2 次 $base MB，第 4 次 $b MB"
}
fresh; say "造 90 天 × $N 台 × $T 个目标的数据（另加一倍过期的），内存 $MEM"
seed_nodes "$N" "$T"; t0=$(ms); LOGS=1 OVERDUE=$([[ $ONLY == grow ]] || echo 1) bash "$HERE/history.sh" "$D/nodelux.db" 1; echo "造数据用了 $((($(ms) - t0) / 1000)) 秒"
cp "$D/nodelux.db" "$W/seed.db"; echo "压缩档位："; GOMAXPROCS=1 taskset -c 1 "$BIN/load" gz --file "$W/seed.db"

say "升级后第一次启动：先备份整个库，再改表结构"
sqlite3 "$D/nodelux.db" "INSERT OR REPLACE INTO settings(k,v) VALUES('app.version','\"0.1.0\"'),('schema_version','24'); DROP INDEX IF EXISTS idx_mtr_snap_at; DROP INDEX IF EXISTS idx_mtr_changes_key; DROP TABLE IF EXISTS mtr_changes;"
WAIT=$((300 + $(du -m "$D/nodelux.db" | cut -f1) / 4))
start_panel "$MEM" "$CPU"; up=$(wait_up 1800); echo "升级启动到能访问：$up 毫秒（一键脚本按库的大小最多等 $WAIT 秒，超过就换回旧版本）"; machine
grep -aE "备份|升级|失败" "$W/panel.log" | cut -c1-200; ls -la "$D/backups/protection"
want "一键升级等得到面板起来" "(( ${up//[^0-9]/} < WAIT * 1000 ))" "$up"
[[ $ONLY == grow ]] && { login || exit 1; start_agents 10s; grow; problems; stop_panel; want "数据库完好" '[[ $(sqlite3 "$D/nodelux.db" "PRAGMA quick_check") == ok ]]'; finish; exit; }
[[ $ONLY == upgrade ]] && { stop_panel; want "数据库完好" '[[ $(sqlite3 "$D/nodelux.db" "PRAGMA quick_check") == ok ]]'; finish; exit; }
login || exit 1; api /api/admin/personalization '{"personalization":{"themeSettings":{"themes":{"orbit":{"enabled":true}}}}}' > /dev/null
$LOAD watch --unit "$UNIT" --data "$D" --csv "$W/start.csv" --label "启动后 4 分钟（含启动时的清理）" --dur 240s & WP=$!
stall "启动后 4 分钟" 240s; wait $WP; grep -a cleanup "$W/panel.log" | head -3; echo "数据库 $(dbmb)"

say "接上 $N 台探针，逐个接口"
start_agents 10s; echo "全部连上用了 $(wait_agents 120) 秒"; sleep 10
$LOAD bench --panel "$B" --nodes "$W/nodes.json" --cookie "$COOKIE" --csrf "$CSRF" --rounds 4 --limit 6m --out "$W/bench.json"

say "后台手动清理（会顺带压缩）"
job() { local id s; id=$(api "$1" "$2" | js "(d.get('jobId') or d['data']['jobId'])"); s=$(poll "/api/storage/jobs/$id" '"status": *"(completed|failed)"'); js "(d.get('data') or d)['status']+' '+((d.get('data') or d).get('errorOutput') or '')+(d.get('data') or d)['output'][-400:]" <<< "$s" || echo "$s"; }
during "手动清理" job /api/storage/cleanup '{"dryRun":false}'; echo "数据库 $(dbmb)"; echo "探针：$(agents_status 1)"
during "只压缩" job /api/storage/optimize '{}'; echo "数据库 $(dbmb)"; echo "探针：$(agents_status 1)"

say "删一个监控目标、删一台节点"
TID=$(sqlite3 "$D/nodelux.db" "SELECT id FROM nq_targets WHERE test_type='tcping' LIMIT 1")
during "删目标" curl -s -m 300 -b "$J" -H "X-CSRF-Token: $CSRF" -X DELETE -w " HTTP %{http_code}\n" "$B/api/admin/monitor/targets/$TID"
purged() { local i; for ((i = 0; i < 300; i++)); do [[ $(sqlite3 "$D/nodelux.db" "SELECT count(*) FROM nq_kv WHERE k LIKE 'purge.%'") == 0 ]] && return; sleep 1; done; echo "5 分钟还没删完"; }
during "后台删这个目标的历史" purged
want "删掉的目标没留下历史" "[[ $(sqlite3 "$D/nodelux.db" "SELECT count(*) FROM nq_h WHERE tid='$TID'") == 0 ]]"
during "删节点" curl -s -m 300 -b "$J" -H "X-CSRF-Token: $CSRF" -H "Content-Type: application/json" -d '{}' -w " HTTP %{http_code}\n" "$B/admin/servers/load000007/del"

say "备份、导出、恢复"
login; reauth
bk() { local id s; id=$(api /api/admin/database-backups '{}' | js "d.get('jobId') or d['data'].get('jobId') or d['data'].get('id')"); s=$(poll "/api/admin/database-backups/jobs/$id" '"(completed|failed)"'); echo "${s:0:300}"; }
during "备份" bk; ls -la "$D/backups" | tail -3; echo "WAL $(du -m "$D/nodelux.db-wal" | cut -f1) MB"
during "导出(gz)" curl -s -b "$J" -o "$W/export.db.gz" -w "HTTP %{http_code} %{size_download} 字节\n" "$B/admin/db/backup.gz"
during "导出(轻量)" curl -s -b "$J" -o "$W/lite.db.gz" -w "HTTP %{http_code} %{size_download} 字节\n" "$B/admin/db/backup-lite"
reauth; NAME=$(api /api/admin/database-backups | grep -oE 'nodelux-[0-9]+-[0-9]+\.db\.gz' | head -1)
rst() {
  local id s pc rid; id=$(api /admin/db/restore/from-backup "{\"source\":\"backup\",\"name\":\"$NAME\"}" | js "d['jobId']")
  s=$(poll "/admin/db/restore/from-backup/$id" '"(ready|failed)"'); echo "准备好了：$((($(ms) - t0) / 1000)) 秒 ${s:0:200}"
  pc=$(echo "$s" | js "d['preview']['probeCode']"); rid=$(openssl rand -hex 8)
  curl -s -b "$J" -H "X-CSRF-Token: $CSRF" -F "probeCode=$pc" -F "restoreId=$rid" --form-string "confirm=继续" "$B/admin/db/restore"; echo
  s=$(poll "/admin/db/restore/task/$rid" '"(done|failed)"'); echo "保存好当前库：$((($(ms) - t0) / 1000)) 秒 ${s:0:200}"
  sleep 3; wait_up 300 > /dev/null; curl -s "$B/api/db/restore-status?restoreId=$rid"; echo
}
want "两种导出都下载到了" "[[ $(stat -c %s "$W/export.db.gz") -gt 1000000 && $(stat -c %s "$W/lite.db.gz") -gt 10000 ]]"
during "恢复（到重新能访问）" rst; echo "恢复后全部连上又用了 $(wait_agents 120 $((N - 1))) 秒"
want "恢复后节点数对（前面删了一台）" "[[ $(sqlite3 "$D/nodelux.db" 'SELECT count(*) FROM servers') == $((N - 1)) ]]"

login; grow
say "日志里的问题"; problems; stop_panel; want "数据库完好" '[[ $(sqlite3 "$D/nodelux.db" "PRAGMA quick_check") == ok ]]'
finish
