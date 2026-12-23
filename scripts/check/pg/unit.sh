#!/usr/bin/env bash
# 单元测试里的数据库换成 PostgreSQL 再跑：unit.sh "<what>"，认其中的 unit@版本[:测试名正则]（版本写 sqlite 就是平常的跑法）；what 为空就跑 14、16、18。
set -u
cd "$(dirname "$0")/../../.."
T=${RUNNER_TEMP:-/tmp}; bad=0
W=${1:-}; [ -n "$W" ] || W="unit@14 unit@16 unit@18"
python3 scripts/check/pg/lib/overlay.py . "$T/ov" || exit 1
for w in $W; do
  [[ $w == unit@* ]] || continue
  V=${w#unit@}; RUN=""; [[ $V == *:* ]] && { RUN=${V#*:}; V=${V%%:*}; }
  if [ "$V" = sqlite ]; then # 对照：同样的测试用 SQLite 跑
    O="out-sqlite-unit"; mkdir -p "$O"; rm -f /etc/nodelux-pgtest
    go test -count=1 ${RUN:+-run "$RUN"} ./internal/panel/... > "$O/unit.log" 2>&1 && echo "== SQLite：全部通过" || { bad=1; echo "== SQLite：有失败"; }
    grep -vE '^(=== |--- PASS|PASS)|no test files' "$O/unit.log"; continue
  fi
  bash scripts/check/pg/setup-pg.sh "$V" || { bad=1; continue; }
  echo 'postgresql://nlxtest:nlxtest-pw@127.0.0.1:5432/postgres' > /etc/nodelux-pgtest
  rm -rf /var/tmp/nlx-trace; mkdir -m 777 /var/tmp/nlx-trace
  O="out-$V-unit"; mkdir -p "$O/trace/unit"
  go test -overlay "$T/ov/overlay.json" -count=1 ${RUN:+-run "$RUN"} ./internal/panel/... > "$O/unit.log" 2>&1
  grep -vE '^(=== |--- PASS|PASS)|no test files' "$O/unit.log"
  cp /var/tmp/nlx-trace/*.jsonl "$O/trace/unit/" 2>/dev/null
  # 这几个测的是 SQLite 数据库文件本身（升级前备份、换文件、读 sqlite_master），PostgreSQL 没有对应的东西
  NA='TestBackupBeforeUpgrade|TestApplyPendingRestore|TestApplyPendingRestoreInterrupted|TestUpgradeCopySize|TestCopyAllKeepsForeignTables'
  F=$(grep -E '^--- FAIL|^panic:' "$O/unit.log" | sort -u | grep -vE "^--- FAIL: ($NA) " || true)
  grep -qE '^FAIL.*(build failed|setup failed)' "$O/unit.log" && F="$F 编译失败"
  if [ -n "$F" ]; then bad=1; echo "== PostgreSQL $V：有失败：$F"; else echo "== PostgreSQL $V：通过（$(grep -cE "^--- FAIL: ($NA) " "$O/unit.log") 个只针对 SQLite 文件的不适用）"; fi
done
exit $bad
