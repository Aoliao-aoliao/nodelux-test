#!/usr/bin/env bash
# 故障检查要点的几样东西：两台待审核的节点、一份备份、一个接收入口、一个随附插件、一张公开图片、一条路由方案、几个令牌、一台删掉的节点。先跑 seed.sh。
set -u; case "${PAGES:-}" in admin7|admin8) bash "$(dirname "$0")/fix/front-login.sh" "$PWD/bin";; esac   # 这两组要连假的 GitHub，面板重新起一次
B=http://127.0.0.1:18140; D=/tmp/nlx-ui; J=$D/jar; A=$D/data/agents/nodelux-agent-linux-amd64
SID=$(grep -oE '"sid": "[a-z0-9]+"' $D/agent.json | cut -d'"' -f4)
CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
p(){ local r; r=$(curl -s -b $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" ${3:+-X $3} -d "$2" $B$1); [[ $r == *'"success":true'* || $r == *'"code":1'* ]] || echo "SEED $1 -> ${r:0:200}" >&2; echo "$r"; }
OLD=$(p /admin/servers/add '{"name":"旧机器","status":1,"expire_time":1803340799,"data":{"billing":{"price":5,"currency":"USD","cycle":"monthly"}}}' | grep -oE '"sid":"[a-z0-9]+"' | head -1 | cut -d'"' -f4)
p /admin/servers/$OLD/del '{"retainBillingHistory":true}' >/dev/null
p /api/admin/autodiscovery/config '{"requireApproval":true,"enrollmentValidityMinutes":null,"defaultCommunicationMode":"active","defaultAgentPort":9999,"defaultGroup":"default","reportServerUrl":""}' >/dev/null
for i in 3 4; do   # 同一台机器会被认成重装，换个机器 ID
  TOK=$(p /api/admin/v1/node-enrollments '{"validityMinutes":60}' | grep -oE '"token":"[^"]+"' | cut -d'"' -f4)
  mkdir -p $D/etc$i; cp /etc/os-release $D/etc$i/; tr -dc a-f0-9 </dev/urandom | head -c 32 > $D/etc$i/machine-id
  HOST_ETC=$D/etc$i HOST_SYS=$D/etc$i $A register --panel $B --key "$TOK" --config $D/agent$i.json >/dev/null 2>&1 || echo "SEED 第 $i 台没登记上" >&2
done
p /api/admin/database-backups '{}' >/dev/null
p /api/admin/v1/notification/inbound/endpoints '{"name":"备份任务","kind":"webhook","source":"json"}' >/dev/null
p /api/admin/packages/install '{"bundled":"nodelux-weekly-report"}' >/dev/null
p /api/admin/v1/mtr/policies '{"name":"测试路由","targets":[{"host":"127.0.0.1","label":"本机","addressFamily":"auto"}],"addressFamily":"auto","intervalType":"daily","mtrCount":3,"enabled":true,"alertOnChange":true,"scope":{"mode":"all"}}' >/dev/null
p /api/admin/v1/auth/reauth '{"secret":"Test-Pass-123"}' >/dev/null   # 建令牌要先验证身份
p /api/admin/v1/mcp/tokens '{"name":"测试客户端"}' >/dev/null
p /api/admin/v1/access-control/tokens '{"expiresInSec":86400,"remark":"临时访问"}' >/dev/null
p /api/admin/v1/dashboard/idle-ignores "{\"sid\":\"$SID\"}" >/dev/null
printf '\x89PNG\r\n\x1a\nxxxx' > $D/pic.png; curl -s -b $J -H "X-CSRF-Token: $CSRF" -F "file=@$D/pic.png" $B/api/admin/public-files/upload | grep -q '"url"' || echo "SEED 图片没传上" >&2
