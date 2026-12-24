#!/usr/bin/env bash
# 网络质量端到端测试：独立实例（端口 18081，临时数据），不碰正式数据。
set -u
B=http://127.0.0.1:18081
D=/tmp/nlx-nq
J=$D/jar
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: ${CSRF:-}" "$@"; }
put()  { curl -s -b $J -X PUT -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
get()  { curl -s -b $J "$@"; }
pj()   { python3 -c "import json,sys; d=json.load(sys.stdin); $1"; }

PASS=0; FAIL=0; check(){ if eval "$2"; then PASS=$((PASS+1)); echo "  ok  $1"; else FAIL=$((FAIL+1)); echo "  FAIL $1  $3"; fi; }
pkill -f "listen :18081" 2>/dev/null; pkill -f "nlx-nq/agent" 2>/dev/null; sleep 1
rm -rf $D; mkdir -p $D/data/agents
cp /opt/nodelux/data/agents/nodelux-agent-linux-amd64 $D/data/agents/
cp -r /opt/nodelux/data/geo $D/data/ 2>/dev/null
/opt/nodelux/nodelux-panel serve --listen :18081 --data $D/data > $D/panel.log 2>&1 &
sleep 2
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
post -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
CSRF=$(post -d '{}' $B/admin/change-password | grep -oE "[0-9a-f]{64}")
post -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password >/dev/null
post -d '{"originalPassword":"Test-Pass-123"}' $B/login >/dev/null
CSRF=$(get $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)

echo "== 节点接入"
E=$(post -d '{"validityMinutes":30}' $B/api/admin/v1/node-enrollments); TOK=$(echo "$E" | grep -oE '"token":"[^"]+"' | cut -d'"' -f4)
A=$D/data/agents/nodelux-agent-linux-amd64
$A register --panel $B --key "$TOK" --config $D/agent.json >/dev/null 2>&1
SID=$(grep -oE '"sid": "[a-z0-9]+"' $D/agent.json | cut -d'"' -f4); echo "sid=$SID"
(exec -a nlx-nq/agent $A run --config $D/agent.json > $D/agent.log 2>&1) &

echo "== 建分组与目标"
post -d '{"name":"国内探测","description":""}' $B/api/admin/monitor/regions | pj 'print("region", d["success"], d["data"]["name"])'
R=$(post -d '{"region_name":"全球探测","test_type":"tcping","address_family":"auto","port":443,"mode":"online","auto_assign":"online","node_ids":[],"items":[{"name":"Cloudflare","host":"1.1.1.1","port":443,"isp":null},{"name":"Google","host":"8.8.8.8","port":443,"isp":null},{"name":"关闭的端口","host":"127.0.0.1","port":1,"isp":null}]}' $B/api/admin/v1/monitor/targets/batch-custom)
echo "$R" | pj 'print("batch", d["data"]["summary"])'
R=$(post -d '{"region_name":"全球探测","test_type":"tcping","address_family":"auto","port":443,"mode":"online","items":[{"name":"Cloudflare","host":"1.1.1.1","port":443}]}' $B/api/admin/v1/monitor/targets/batch-custom)
echo "$R" | pj 'print("重复提交", d["data"]["summary"])'
post -d '{"name":"阿里 DNS","host":"223.5.5.5","test_type":"ping","address_family":"auto","mode":"all","auto_assign":"all","node_ids":[],"isp":"telecom","description":""}' $B/api/admin/monitor/targets | pj 'print("ping", d["success"], d["data"]["identity_key"], d["data"]["isp_resolved"])'
post -d '{"name":"Example","test_type":"http","mode":"all","auto_assign":"all","node_ids":[],"description":"示例站","probe_config":{"version":2,"enabled":true,"url":"https://example.com/","method":"GET","bodyType":"json","expectedStatus":[],"assertion":{"operator":"","value":""},"followRedirects":true,"tlsSkipVerify":false,"timeoutSec":10,"publicStatusEnabled":true}}' $B/api/admin/monitor/targets | pj 'print("http", d["success"], d["data"]["public_status_key"] is not None)'
post -d '{"name":"x","host":"bad host","test_type":"tcping","port":80}' $B/api/admin/monitor/targets | pj 'print("非法地址被拒", not d["success"], d.get("message"))'
# 丢包：防火墙固定丢掉每 3 个连接请求里的 1 个。被丢的系统 1 秒后会重发，照样连得上，但要算丢包（8 次里 4 次），延迟里不能有多等的那 1 秒
LOSS=(INPUT -p tcp -d 127.0.0.1 --dport 18152 --syn -m statistic --mode nth --every 3 --packet 0 -j DROP); LOSSY=
python3 -m http.server 18152 --bind 127.0.0.1 >/dev/null 2>&1 & HP=$!
if iptables -I "${LOSS[@]}" 2>/dev/null; then LOSSY=1; trap 'iptables -D "${LOSS[@]}" 2>/dev/null; kill $HP 2>/dev/null' EXIT
  post -d '{"name":"丢包线路","host":"127.0.0.1","port":18152,"test_type":"tcping","address_family":"auto","mode":"all","node_ids":[],"description":""}' $B/api/admin/monitor/targets | pj 'print("丢包线路", d["success"])'
else echo "  这台不能用 iptables，跳过丢包检查"; fi
echo "== HTTP 即时测试"
post -d '{"target_id":null,"probe_config":{"url":"https://example.com/","method":"GET","expectedStatus":[],"assertion":{"operator":"contains","value":"Example Domain"},"followRedirects":true,"timeoutSec":10},"mode":"all"}' $B/api/admin/monitor/http-test | pj 'print(d["data"]["mode"], d["data"].get("outcome"))'
post -d '{"target_id":null,"probe_config":{"url":"https://example.com/","method":"GET","expectedStatus":[],"assertion":{"operator":"contains","value":"不存在的字"},"followRedirects":true,"timeoutSec":10},"mode":"all"}' $B/api/admin/monitor/http-test | pj 'print("断言失败:", d["data"].get("outcome"))'

echo "== 等两轮探测（约 130 秒）"
sleep 130
echo "== 后台目标列表"
get $B/api/admin/monitor/targets | pj '
for t in d["data"]: print(" ", t["test_type"], t["name"], t["display_status"], t["display_text"], "avg=", t.get("latest_avg_time"), "runtime=", t["runtime_node_count"])'
if [ -n "$LOSSY" ]; then
  R=$(get $B/api/admin/monitor/targets | pj 't=[t for t in d["data"] if t["name"]=="丢包线路"][0]; print(t.get("latest_success_rate"), t.get("latest_avg_time"))')
  check "靠系统重发才连上的算丢包，延迟不多出 1 秒" '[[ $(python3 -c "import sys; r, a = map(float, sys.argv[1:]); print(.4 <= r <= .6 and a < 200)" $R 2>/dev/null) == True ]]' "成功率和延迟：$R"
fi
TID=$(get $B/api/admin/monitor/targets | pj 'print([t["id"] for t in d["data"] if t["name"]=="Cloudflare"][0])')
HID=$(get $B/api/admin/monitor/targets | pj 'print([t["id"] for t in d["data"] if t["test_type"]=="http"][0])')
echo "== 单个目标"; get $B/api/admin/monitor/targets/$TID | pj 'print(list(d["data"]["node_probe_states"].values())[0])'
echo "== 前台：节点目标"; get "$B/api/monitor/targets?node_id=$SID&include_external=1" | pj 'print([ (t["name"],t["test_type"]) for t in d["data"]])'
echo "== 前台：历史数据"; get "$B/api/monitor/data?type=archive&time_range=1h&node_id=$SID&detail_level=detailed&sampling_rate=1" | pj 'print(d["stats"], d["metadata"]); print(d["data"][:2])'
get "$B/api/monitor/data?type=archive&time_range=30d&node_id=$SID&detail_level=day&sampling_rate=1&granularity=m" | pj 'print("超出保留:", d.get("coverage"))'
for r in 1h 6h 24h 7d 30d; do get "$B/api/network-quality/nodes-overview?view=board&timeRange=$r" | pj "x=d['data']; n=x['nodes'][0] if x['nodes'] else None; print('board $r', x['slotSec'], x['slots'], len(x['targets']), 'cells', n and [c[:5] for c in n['c']], 'h', n and n['h'])"; done
get "$B/api/network-quality/nodes-overview?view=series&timeRange=1h&sid=$SID" | pj 'x=d["data"]; print("series", x["step"], len(x["t"]), [(l["id"][:6], [v for v in l["lat"] if v is not None][-2:]) for l in x["lines"]])'
get "$B/api/network-quality/nodes-overview?view=slots&timeRange=24h&end=$(date +%s)" | pj 'x=d["data"]; print("slots", x["slots"], len(x["nodes"]))'
echo "== 首页延迟"
post -d "{\"serverIds\":[\"$SID\"],\"isp\":true,\"ispTrend\":true}" $B/api/monitor/batch-network-summary | pj "x=d['data']['$SID']; print(x['current'], x['freshness']['state'], list(x['isps'].keys()), x['summary24h'])"
post -d "{\"targetId\":\"$TID\"}" $B/api/admin/servers/$SID/network-preference | pj 'print("默认显示目标", d["success"])'
post -d "{\"serverIds\":[\"$SID\"]}" $B/api/monitor/batch-network-summary | pj "x=d['data']['$SID']; print('指定目标后', x['scope']['mode'], x['scope']['targetId']=='$TID', [t['selected'] for t in x['targetStatuses'] if t['targetId']=='$TID'])"
post -d '{"targetId":null}' $B/api/admin/servers/$SID/network-preference | pj 'print("恢复综合", d["success"])'
post -d '{"targetId":"no-such"}' $B/api/admin/servers/$SID/network-preference | pj 'print("不存在的目标被拒", not d["success"])'
echo "== 服务状态"
get $B/api/service-status | pj 'x=d["data"]; print(x["overall"], x["summary"]["total_services"], [(s["name"],s["state"],s["latency_ms"]) for s in x["services"]])'
KEY=$(get $B/api/service-status | pj 'print(d["data"]["services"][0]["public_key"])')
get "$B/api/service-status/services/$KEY?range=24h" | pj 'x=d["data"]; print(x["summary"], [b for b in x["history"] if b["observed_rounds"]][:1])'
R=$(get "$B/api/service-status/services/$KEY?range=7d"); check "7 天按小时给 168 格" '[[ $(echo "$R" | pj "x=d[\"data\"]; print(x[\"granularity\"], len(x[\"history\"]))") == "hour 168" ]]' "$(echo $R | head -c 300)"
get "$B/api/admin/monitor/targets/$HID/http-history?range=24h" | pj 'x=d["data"]; print("http-history", x["bucket_summary"], x["http_health"]["status"])'
echo "== 三网 / 调度 / 健康"
get $B/api/admin/monitor/isp-display-targets | pj 'x=d["data"]; print(x["summary"], [n["effective"]["telecom"]["targetNames"] for n in x["nodes"]])'
get $B/api/admin/servers/$SID/isp-targets | pj 'print(d["data"]["effective"]["telecom"])'
put -d '{"intervalSec":30,"probeCount":4,"probeTimeoutSec":3,"probeIntervalMs":100}' $B/api/admin/monitor/schedule-config | pj 'print("schedule", d["data"]["intervalSec"], d["data"]["probeCount"])'
get $B/api/admin/v1/monitor/health/overview | pj 'print(d["data"]["health"])'
echo "== 系统健康：都是真实数字"
R=$(get $B/api/admin/v1/monitor/health/overview)
check "有探测在跑，状态能识别" '[[ $(echo "$R" | pj "print(d[\"data\"][\"health\"][\"status\"] in (\"ok\",\"attention\"))") == True ]]' "$(echo $R | head -c 400)"
check "数据处理列出延迟和网页检测" '[[ $R == *延迟与丢包探测* && $R == *网页检测* ]]' "$(echo $R | head -c 400)"
echo "== 新增能力"
R=$(post -d "{\"region_id\":\"\",\"node_ids\":[\"$SID\"],\"test_type\":\"tcping\",\"port\":22,\"skip_duplicates\":true}" $B/api/admin/monitor/targets/batch)
check "把节点加为监控目标" '[[ $(echo "$R" | pj "print(d[\"summary\"][\"created\"]+d[\"summary\"][\"failed\"])") == 1 ]]' "$(echo $R | head -c 300)"
R=$(post -d '{"name":"双栈","host":"9.9.9.9","port":443,"test_type":"tcping","address_family":"dual","mode":"all"}' $B/api/admin/monitor/targets)
DID=$(echo "$R" | pj 'print(d["data"]["id"])'); check "新建双栈目标" '[[ -n $DID ]]' "$(echo $R | head -c 300)"
R=$(get $B/api/admin/monitor/targets); check "IPv6 那条用的是 IPv6 地址" '[[ $R == *2620:fe::fe* ]]' ""
R=$(post -d '{"name":"x","host":"203.0.113.9","port":443,"test_type":"tcping","address_family":"dual"}' $B/api/admin/monitor/targets); check "只有 IPv4 的地址不能选双栈" '[[ $R == *INVALID_TARGET* ]]' "$R"
R=$(curl -s -X DELETE -b $J -H "X-CSRF-Token: $CSRF" $B/api/admin/monitor/targets/$DID); check "删除双栈目标" '[[ $(get $B/api/admin/monitor/targets) != *2620:fe::fe* ]]' "$R"
R=$(get "$B/api/network-quality/nodes-overview?view=series&timeRange=1h&sid=$SID&fields=range"); check "区间图有最低、最高延迟" '[[ $R == *"\"min\":["* && $R == *"\"max\":["* ]]' "$(echo $R | head -c 200)"
check "平时不带区间数据" '[[ $(get "$B/api/network-quality/nodes-overview?view=series&timeRange=1h&sid=$SID") != *"\"min\":["* ]]' ""
echo "== 绑定 / 排序 / 删除"
R=$(post -d "{\"node_id\":\"$SID\"}" $B/api/admin/monitor/targets/$TID/nodes/unbind); check "全部节点的目标不能单独解绑" '[[ $R == *TARGET_ALL_NODES* ]]' "$R"
put -d "{\"mode\":\"specific\",\"node_ids\":[\"$SID\"],\"test_type\":\"tcping\"}" $B/api/admin/monitor/targets/$TID >/dev/null
post -d "{\"node_id\":\"$SID\"}" $B/api/admin/monitor/targets/$TID/nodes/unbind | pj 'print("unbind", d["data"])'
get "$B/api/monitor/targets?node_id=$SID" | pj 'print("解绑后节点目标数", len(d["data"]))'
post -d "{\"node_id\":\"$SID\"}" $B/api/admin/monitor/targets/$TID/nodes/bind | pj 'print("bind", d["data"])'
IDS=$(get $B/api/admin/monitor/targets | pj 'import json; print(json.dumps([t["id"] for t in d["data"]][::-1]))')
put -d "{\"ids\":$IDS}" $B/api/admin/v1/monitor/targets/order | pj 'print("order", d["success"])'
post -d "{\"ids\":[\"$TID\"]}" $B/api/admin/monitor/targets/batch-delete | pj 'print("batch-delete", d)'
echo "== 其他页面接口"
for p in /api/admin/monitor/regions /api/admin/monitor/scheduler-settings /api/admin/monitor/status-page-settings /api/admin/monitor/alert-owner /admin/advanced-settings/network-quality /api/admin/v1/monitor/target-catalog /api/admin/v1/mtr/policies /api/admin/v1/mtr/nodes /api/admin/streaming-unlock/nodes /api/monitor/nodes; do
  C=$(curl -s -o /dev/null -w %{http_code} -b $J $B$p); echo "  $C $p"; done
grep -E "ERROR|panic" $D/panel.log | head -5
check "面板没有报错" '! grep -qE "level=ERROR|panic" $D/panel.log' ""
echo "== 探针日志"; tail -3 $D/agent.log
pkill -f "listen :18081"; pkill -f "nlx-nq/agent"
echo "结果：通过 $PASS，失败 $FAIL"
[[ $FAIL == 0 ]]
