#!/usr/bin/env bash
# 从外面连官网、文档、演示站：每个地址隔一秒连一次，数打不开几次、最慢多久。
# 自己电脑上偶尔打不开时跑一次，分得清是网站的问题还是自己这边网络的问题；换过服务器上的程序以后也跑一次。
# 用法：sites.sh [每个地址连几次 40]
set -u; source "$(dirname "$0")/lib.sh"; N=${1:-40}; T=$(mktemp -d)
ALL=(https://www.cccw.xyz/ https://www.cccw.xyz/install.sh https://docs.cccw.xyz/ https://demo.cccw.xyz/)
for k in "${!ALL[@]}"; do
  (for ((i = 0; i < N; i++)); do curl -s -m 10 -A Mozilla/5.0 -o /dev/null -w "%{http_code} %{time_total} $(date +%T)\n" "${ALL[$k]}"; sleep 1; done > "$T/$k") &
done
wait
for k in "${!ALL[@]}"; do
  BAD=$(grep -vcE '^(200|302) ' "$T/$k"); echo "${ALL[$k]}：连了 $(wc -l < "$T/$k") 次，打不开 $BAD 次，中间值 $(sort -k2,2n "$T/$k" | awk '{a[NR]=$2} END{print a[int((NR+1)/2)]}') 秒，最慢 $(sort -k2,2n "$T/$k" | tail -1 | cut -d' ' -f2) 秒"
  want "${ALL[$k]} 每次都打得开" '[[ $BAD == 0 ]]' "$(grep -vE '^(200|302) ' "$T/$k" | head -5 | paste -sd,)"
done
finish
