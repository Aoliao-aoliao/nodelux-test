#!/usr/bin/env bash
# 依次跑现有的 e2e 测试，每套的输出存成 out/<名字>.log，最后汇总。
# 用法：run-suites.sh pg|sqlite <测试名…>；pg 时测试版面板遇到空的数据目录会自动建 PostgreSQL 库（见 lib/overlay.py）。
set -u
MODE=$1; shift
cd "$(dirname "$0")/../../.."
OUT=${OUT:-$PWD/out}; mkdir -p "$OUT"
H=/opt/nlx-shim; rm -rf $H; mkdir -p $H; cp scripts/check/pg/shim/* $H/; chmod +x $H/sqlite3
bad=0
for s in "$@"; do
  rm -rf /var/tmp/nlx-trace; mkdir -m 777 -p /var/tmp/nlx-trace
  case $s in
    e2e-pg|e2e-oldbackup) rm -f /etc/nodelux-pgtest; P=$PATH; PY="";;   # 这两套自己管 PostgreSQL
    *) P=$PATH; PY=""
       if [ "$MODE" = pg ]; then echo 'postgresql://nlxtest:nlxtest-pw@127.0.0.1:5432/postgres' > /etc/nodelux-pgtest; P=$H:$PATH; PY=$H; else rm -f /etc/nodelux-pgtest; fi;;
  esac
  t0=$(date +%s)
  echo "::group::$s"
  env PATH="$P" ${PY:+PYTHONPATH="$PY"} PYTHONDONTWRITEBYTECODE=1 HOME=/root GOCACHE=/root/.cache/go-build GOTOOLCHAIN=local timeout 1500 bash scripts/$s.sh > "$OUT/$s.log" 2>&1
  cat "$OUT/$s.log"; echo "::endgroup::"
  pkill -f "nodelux-panel serve .*--data /tmp/" 2>/dev/null
  mkdir -p "$OUT/trace/$s"; cp /var/tmp/nlx-trace/*.jsonl "$OUT/trace/$s/" 2>/dev/null
  dbs=$(cat "$OUT"/trace/$s/*.jsonl 2>/dev/null | grep -c '"k":"db"')
  r=$(grep -aE "结果" "$OUT/$s.log" | tail -1)
  printf '%s\t%s\t%ss\t建库 %s 个\t%s\n' "$MODE" "$s" "$(( $(date +%s) - t0 ))" "$dbs" "${r:-没有结果行}" | tee -a "$OUT/summary.tsv"
  if [[ $r != *"失败 0"* && $r != *"FAIL 0"* ]]; then
    # 不适用于 PostgreSQL 的检查单独列出来，不算失败；没有结果行（中途退出）一律算失败
    grep -aE "^ *FAIL" "$OUT/$s.log" | cut -c1-500 > "$OUT/.f"; : > "$OUT/.na"
    [ "$MODE" = pg ] && awk -F'\t' -v s="$s" '$1==s{print $2}' scripts/check/pg/lib/na.tsv | while read -r n; do grep -F "FAIL $n" "$OUT/.f" >> "$OUT/.na"; done
    grep -vxFf "$OUT/.na" "$OUT/.f" > "$OUT/.real" || true; [ -s "$OUT/.na" ] || cp "$OUT/.f" "$OUT/.real"
    sed "s/^ *FAIL/  $s: 不适用/" "$OUT/.na"; sed "s/^/  $s: /" "$OUT/.real"
    [ -n "$r" ] && [ ! -s "$OUT/.real" ] || bad=1
    printf '%s\t%s\t\t不适用 %s 项\t真正失败 %s 项\n' "$MODE" "$s" "$(wc -l < "$OUT/.na")" "$(wc -l < "$OUT/.real")" >> "$OUT/summary.tsv"
  fi
done
grep -ahE "ERROR|FATAL|PANIC" /var/log/postgresql/*.log 2>/dev/null | sed -E 's/^[^ ]+ [^ ]+ [^ ]+ [^ ]+ //' | sort | uniq -c | sort -rn | head -60 > "$OUT/pg-errors.txt"
echo "== PostgreSQL 日志里的报错"; cat "$OUT/pg-errors.txt"
echo "== 汇总"; cat "$OUT/summary.tsv"
exit $bad
