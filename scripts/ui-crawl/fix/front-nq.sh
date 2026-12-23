#!/usr/bin/env bash
# front-nq.js 要用的：第二台真节点（func-env.sh，里面还有一条「连接被拒绝」的坏线路），再加没回应、域名不存在、没有路由的线路各一条
set -u; B=http://127.0.0.1:18140; D=/tmp/nlx-ui; J=$D/jar
sudo iptables -I INPUT -p tcp --dport 18148 -j DROP; sudo ip route add unreachable 198.51.100.0/24
CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
t(){ local r; r=$(curl -s -b $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" -d "{\"name\":\"$1\",\"host\":\"$2\",\"port\":$3,\"test_type\":\"tcping\",\"address_family\":\"auto\",\"mode\":\"all\",\"node_ids\":[],\"isp\":\"\",\"description\":\"\"}" $B/api/admin/monitor/targets); [[ $r == *'"success":true'* ]] || echo "SEED $1 -> ${r:0:300}"; }
t 没回应的线路 127.0.0.1 18148; t 域名不存在的线路 no-such-host.invalid 443; t 没有路由的线路 198.51.100.9 443
bash "$(dirname "$0")/../func-env.sh"
