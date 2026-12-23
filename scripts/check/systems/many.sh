#!/usr/bin/env bash
# 一台机器上同时跑几个系统，日志分开打印。用法：many.sh <脚本> <程序包目录> <系统名>…
set -u
cd "$(dirname "$0")"; SC=$1; PKG=$2; shift 2; O=$(mktemp -d); . ./lib.sh; vm_prepare; n=0; R=0
declare -A PIDS
for d in "$@"; do n=$((n+1)); { timeout -k 20 "${LIMIT:-2100}" bash "$SC" "$d" "$PKG" $n || { [[ $? != 124 ]] || echo "  FAIL 跑了太久，已停止（上面最后一行就是停住的地方）"; exit 1; }; } > "$O/$d.log" 2>&1 & PIDS[$d]=$!; sleep 2; done
for d in "$@"; do wait "${PIDS[$d]}" || R=1; echo "::group::$d $(grep 结果 "$O/$d.log" | tail -1)"; cat "$O/$d.log"; echo "::endgroup::"; done
echo "======== 汇总"; for d in "$@"; do echo "$d  $(grep 结果 "$O/$d.log" | tail -1)"; grep FAIL "$O/$d.log" | cut -c1-300; done
exit $R
