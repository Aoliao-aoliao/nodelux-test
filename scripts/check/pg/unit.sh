#!/usr/bin/env bash
# 单元测试里的数据库换成 PostgreSQL 再跑：unit.sh "<what>"，认其中的 unit@版本[:测试名正则]；what 为空就跑 14、16、18。
set -u
cd "$(dirname "$0")/../../.."
T=${RUNNER_TEMP:-/tmp}; bad=0
W=${1:-}; [ -n "$W" ] || W="unit@14 unit@16 unit@18"
python3 scripts/check/pg/lib/overlay.py . "$T/ov" || exit 1
for w in $W; do
  [[ $w == unit@* ]] || continue
  V=${w#unit@}; RUN=""; [[ $V == *:* ]] && { RUN=${V#*:}; V=${V%%:*}; }
  bash scripts/check/pg/setup-pg.sh "$V" || { bad=1; continue; }
  echo 'postgresql://nlxtest:nlxtest-pw@127.0.0.1:5432/postgres' > /etc/nodelux-pgtest
  rm -rf /var/tmp/nlx-trace; mkdir -m 777 /var/tmp/nlx-trace
  O="out-$V-unit"; mkdir -p "$O/trace/unit"
  go test -overlay "$T/ov/overlay.json" -count=1 ${RUN:+-run "$RUN"} ./internal/panel/... > "$O/unit.log" 2>&1
  grep -vE '^(=== |--- PASS|PASS)|no test files' "$O/unit.log"
  cp /var/tmp/nlx-trace/*.jsonl "$O/trace/unit/" 2>/dev/null
  if grep -qE '^(--- FAIL|FAIL|panic)' "$O/unit.log"; then bad=1; echo "== PostgreSQL $V：有失败"; else echo "== PostgreSQL $V：全部通过"; fi
done
exit $bad
