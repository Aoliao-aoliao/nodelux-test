#!/usr/bin/env bash
# 数据量大：90 天 × N 台的历史数据（再加一批过期的），量升级启动、各页面、自动清理、备份、恢复、导出、压缩要多久，期间面板卡不卡，清理后文件变不变大。
# 用法：big.sh [节点数 100] [目标数 10] [内存 1G] [CPU 100%]
set -u; source "$(dirname "$0")/lib.sh"
N=${1:-100}; T=${2:-10}; MEM=${3:-1G}; CPU=${4:-100%}
stall() { $LOAD stall --panel "$B" --cookie "$COOKIE" --label "$1" ${2:+--dur "$2"}; }
dbmb() { echo "$(du -m "$D/nodelux.db" | cut -f1) MB（WAL $(du -m "$D/nodelux.db-wal" 2>/dev/null | cut -f1) MB，空闲页 $(($(sqlite3 "$D/nodelux.db" 'PRAGMA freelist_count') * 4096 / 1048576)) MB）"; }
during() { # 名称 命令…：执行期间不停请求，最后报告卡了多久
  local label=$1 t0 sp; shift; stall "$label 期间" & sp=$!; sleep 1; t0=$(ms); "$@"; echo "$label 用了 $(secs $t0) 秒"; sleep 1; pkill -TERM -f "load stall"; wait $sp
}
fresh; say "造 90 天 × $N 台 × $T 个目标的数据（另加一倍过期的），内存 $MEM"
seed_nodes "$N" "$T"; t0=$(ms); LOGS=1 OVERDUE=1 bash "$HERE/history.sh" "$D/nodelux.db" 1; echo "造数据用了 $((($(ms) - t0) / 1000)) 秒"
cp "$D/nodelux.db" "$W/seed.db"; echo "压缩档位："; GOMAXPROCS=1 taskset -c 1 "$BIN/load" gz --file "$W/seed.db"

say "升级后第一次启动：先备份整个库，再改表结构"
sqlite3 "$D/nodelux.db" "INSERT OR REPLACE INTO settings(k,v) VALUES('app.version','\"0.1.0\"'),('schema_version','24'); DROP INDEX IF EXISTS idx_mtr_snap_at; DROP INDEX IF EXISTS idx_mtr_changes_key; DROP TABLE IF EXISTS mtr_changes;"
t0=$(ms); start_panel "$MEM" "$CPU"; up=$(wait_up 900); echo "升级启动到能访问：$up 毫秒（一键脚本最多等 300 秒，超过就换回旧版本）"; machine
grep -aE "备份|升级|失败" "$W/panel.log" | cut -c1-200; ls -la "$D/backups/protection"
want "升级启动不超过 300 秒" "(( ${up//[^0-9]/} < 300000 ))" "$up"
login || exit 1
$LOAD watch --unit "$UNIT" --data "$D" --csv "$W/start.csv" --label "启动后 4 分钟（含启动时的清理）" --dur 240s & WP=$!
stall "启动后 4 分钟" 240s; wait $WP; echo "数据库 $(dbmb)"

say "接上 $N 台探针，逐个接口"
start_agents 10s; echo "全部连上用了 $(wait_agents 120) 秒"; sleep 10
$LOAD bench --panel "$B" --nodes "$W/nodes.json" --cookie "$COOKIE" --csrf "$CSRF" --rounds 4 --limit 6m --out "$W/bench.json"

say "后台手动清理（会顺带压缩）"
job() { local id st; id=$(api "$1" "$2" | js "(d.get('jobId') or d['data']['jobId'])"); while :; do st=$(api "/api/storage/jobs/$id" | js "(d.get('data') or d)['status']"); [[ $st == completed || $st == failed ]] && break; sleep 1; done; api "/api/storage/jobs/$id" | js "(d.get('data') or d)['status']+' '+((d.get('data') or d).get('errorOutput') or '')+(d.get('data') or d)['output'][-400:]"; }
during "手动清理" job /api/storage/cleanup '{"dryRun":false}'; echo "数据库 $(dbmb)"; echo "探针：$(agents_status 1)"
during "只压缩" job /api/storage/optimize '{}'; echo "数据库 $(dbmb)"; echo "探针：$(agents_status 1)"

say "删一个监控目标、删一台节点"
TID=$(sqlite3 "$D/nodelux.db" "SELECT id FROM nq_targets WHERE test_type='tcping' LIMIT 1")
during "删目标" curl -s -m 300 -b "$J" -H "X-CSRF-Token: $CSRF" -X DELETE -w " HTTP %{http_code}\n" "$B/api/admin/monitor/targets/$TID"
want "删掉的目标没留下历史" "[[ $(sqlite3 "$D/nodelux.db" "SELECT count(*) FROM nq_h WHERE tid='$TID'") == 0 ]]"
during "删节点" curl -s -m 300 -b "$J" -H "X-CSRF-Token: $CSRF" -H "Content-Type: application/json" -d '{}' -w " HTTP %{http_code}\n" "$B/admin/servers/load000007/del"

say "备份、导出、恢复"
bk() { local id s; id=$(api /api/admin/database-backups '{}' | js "d.get('jobId') or d['data'].get('jobId') or d['data'].get('id')"); while :; do s=$(api "/api/admin/database-backups/jobs/$id"); [[ $s == *'"completed"'* || $s == *'"failed"'* ]] && break; sleep 1; done; echo "${s:0:300}"; }
during "备份" bk; ls -la "$D/backups" | tail -3; echo "WAL $(du -m "$D/nodelux.db-wal" | cut -f1) MB"
during "导出(gz)" curl -s -b "$J" -o "$W/export.db.gz" -w "HTTP %{http_code} %{size_download} 字节\n" "$B/admin/db/backup.gz"
during "导出(轻量)" curl -s -b "$J" -o "$W/lite.db.gz" -w "HTTP %{http_code} %{size_download} 字节\n" "$B/admin/db/backup-lite"
NAME=$(api /api/admin/database-backups | grep -oE 'nodelux-[0-9]+-[0-9]+\.db\.gz' | head -1)
rst() {
  local id s pc rid; id=$(api /admin/db/restore/from-backup "{\"source\":\"backup\",\"name\":\"$NAME\"}" | js "d['jobId']")
  while :; do s=$(api "/admin/db/restore/from-backup/$id"); [[ $s == *'"ready"'* || $s == *'"failed"'* ]] && break; sleep 1; done; echo "准备好了：$((($(ms) - t0) / 1000)) 秒 ${s:0:200}"
  pc=$(echo "$s" | js "d['preview']['probeCode']"); rid=$(openssl rand -hex 8)
  curl -s -b "$J" -H "X-CSRF-Token: $CSRF" -F "probeCode=$pc" -F "restoreId=$rid" --form-string "confirm=继续" "$B/admin/db/restore"; echo
  while :; do s=$(api "/admin/db/restore/task/$rid"); [[ $s == *'"done"'* || $s == *'"failed"'* ]] && break; sleep 1; done; echo "保存好当前库：$((($(ms) - t0) / 1000)) 秒 ${s:0:200}"
  sleep 3; wait_up 300 > /dev/null; curl -s "$B/api/db/restore-status?restoreId=$rid"; echo
}
during "恢复（到重新能访问）" rst; echo "恢复后全部连上又用了 $(wait_agents 120) 秒"
want "恢复后节点数对" "[[ $(sqlite3 "$D/nodelux.db" 'SELECT count(*) FROM servers') == $N ]]"

say "清理后文件会不会一直变大：反复塞进一天的数据再清理"
login; for i in 1 2 3 4; do
  stop_panel; bash "$HERE/history.sh" "$D/nodelux.db" 0.34 > /dev/null; sqlite3 "$D/nodelux.db" "UPDATE OR IGNORE nq_m SET ts=ts-40*86400 WHERE ts > strftime('%s','now')-86400; UPDATE OR IGNORE metrics_m SET ts=ts-40*86400000 WHERE ts > (strftime('%s','now')-86400)*1000;" ; a=$(dbmb)
  start_panel "$MEM" "$CPU"; wait_up 120 > /dev/null; sleep 45; echo "第 $i 次：清理前 $a → 启动清理后 $(dbmb)"
done
say "日志里的问题"; problems; stop_panel; want "数据库完好" '[[ $(sqlite3 "$D/nodelux.db" "PRAGMA quick_check") == ok ]]'
finish
