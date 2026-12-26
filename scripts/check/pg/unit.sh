#!/usr/bin/env bash
# 单元测试里的数据库换成 PostgreSQL 再跑：unit.sh "<what>"，认其中的 unit@版本[:测试名正则]（版本写 sqlite 就是平常的跑法）、old@… 和 oldpg@…（见最后一段）；what 为空就跑 14、16、18。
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
    go test -count=1 ${RUN:+-run "$RUN"} ./internal/... > "$O/unit.log" 2>&1 && echo "== SQLite：全部通过" || { bad=1; echo "== SQLite：有失败"; }
    grep -vE '^(=== |--- PASS|PASS)|no test files' "$O/unit.log"; continue
  fi
  # 测试里开的库用完不关，每个库留着一条连接，空闲 5 分钟才断：整包跑下来同时有三百来条，上限要留够，不然后面的测试连不上
  PG_MAX_CONN=600 bash scripts/check/pg/setup-pg.sh "$V" || { bad=1; continue; }
  echo 'postgresql://nlxtest:nlxtest-pw@127.0.0.1:5432/postgres' > /etc/nodelux-pgtest
  rm -rf /var/tmp/nlx-trace; mkdir -m 777 /var/tmp/nlx-trace
  O="out-$V-unit"; mkdir -p "$O/trace/unit"
  q() { su postgres -c "psql -tAc \"$1\"" 2>/dev/null; }
  (while sleep 3; do q "SELECT count(*) FROM pg_stat_activity WHERE usename='nlxtest'"; done > "$T/conns") & S=$!
  go test -overlay "$T/ov/overlay.json" -count=1 ${RUN:+-run "$RUN"} ./internal/panel/... > "$O/unit.log" 2>&1
  kill $S 2>/dev/null; echo "连接：最多同时 $(sort -n "$T/conns" | tail -1) 条（上限 $(q 'SHOW max_connections')），一共建过 $(q "SELECT count(*) FROM pg_database WHERE datname LIKE 'nlx_%'") 个库"
  grep -vE '^(=== |--- PASS|PASS)|no test files' "$O/unit.log"
  cp /var/tmp/nlx-trace/*.jsonl "$O/trace/unit/" 2>/dev/null
  # 这几个测的是 SQLite 数据库文件本身（升级前备份、换文件、解压备份、读 sqlite_master），PostgreSQL 没有对应的东西
  NA='TestRestoreRoom|TestBackupBeforeUpgrade|TestApplyPendingRestore|TestApplyPendingRestoreInterrupted|TestUpgradeCopySize|TestCopyAllKeepsForeignTables'
  F=$(grep -E '^--- FAIL|^panic:' "$O/unit.log" | sort -u | grep -vE "^--- FAIL: ($NA) " || true)
  grep -qE '^FAIL.*(build failed|setup failed)' "$O/unit.log" && F="$F 编译失败"
  if [ -n "$F" ]; then bad=1; echo "== PostgreSQL $V：有失败：$F"; else echo "== PostgreSQL $V：通过（$(grep -cE "^--- FAIL: ($NA) " "$O/unit.log") 个只针对 SQLite 文件的不适用）"; fi
done
# 把几个文件换回旧版本再跑，确认测试真的抓得到问题：old@<提交>:<文件>[+<文件>]:<测试名正则>，这里没通过才对。
# oldpg@ 用 PostgreSQL 跑，前面要有 unit@版本 把它装好
for w in $W; do
  [[ $w == old@* || $w == oldpg@* ]] || continue
  IFS=: read -r C FS RUN <<<"${w#*@}"; D="$T/old-$RANDOM"; J=""; rm -f /etc/nodelux-pgtest; DB=SQLite
  git -c safe.directory='*' fetch -q --depth=1 origin "$C" || { bad=1; echo "== 取不到旧版本 $C"; continue; }
  for f in ${FS//+/ }; do mkdir -p "$D/$(dirname "$f")"; git -c safe.directory='*' show "$C:$f" > "$D/$f"; J+="${J:+,}\"$PWD/$f\":\"$D/$f\""; done
  echo "{\"Replace\":{$J}}" > "$D/overlay.json"
  if [[ $w == oldpg@* ]]; then
    DB=PostgreSQL; echo 'postgresql://nlxtest:nlxtest-pw@127.0.0.1:5432/postgres' > /etc/nodelux-pgtest
    python3 -c 'import json,sys; a,b=(json.load(open(f))["Replace"] for f in sys.argv[1:3]); json.dump({"Replace":{**a,**b}},open(sys.argv[2],"w"))' "$T/ov/overlay.json" "$D/overlay.json"
  fi
  O=$(go test -overlay "$D/overlay.json" -count=1 -run "$RUN" ./internal/panel/... 2>&1)
  if grep -qE 'build failed|setup failed' <<<"$O" || ! grep -q '^--- FAIL' <<<"$O"; then bad=1; echo "== 旧代码（$DB）$FS：$RUN 没有抓到问题（或者编译不过）"; else echo "== 旧代码（$DB）$FS：$RUN 没通过，抓得到问题"; fi
  grep -E '^--- FAIL|_test.go:[0-9]+:|build failed|undefined' <<<"$O"
done
exit $bad
