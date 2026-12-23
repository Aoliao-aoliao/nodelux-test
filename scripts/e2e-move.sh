#!/usr/bin/env bash
# 照文档把节点从旧地址换到新地址，再关掉旧地址，看节点还在不在。
# 面板（18280）前面放两个转发：18281 当旧地址，18282 当新地址，用本机网卡的 IP 访问，和真的换域名一样。
set -u
D=/tmp/nlx-mv
J=$D/jar
IP=$(hostname -I | awk '{print $1}')
OLD=http://$IP:18281; NEW=http://$IP:18282
B=$OLD
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: ${3:0:500}"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
get()  { curl -s -b $J "$@"; }
# 在线的节点（面板自己的地址，不经过转发）
online(){ get http://127.0.0.1:18280/api/allnode_status | python3 -c "import json,sys; d=json.load(sys.stdin); print(' '.join(sorted(k for k,v in d['data'].items() if isinstance(v.get('stat'),dict) and not v['stat'].get('offline'))))" 2>/dev/null; }
up()   { local x; for i in $(seq 1 $1); do x=" $(online) "; for s in "${@:2}"; do [[ $x == *" $s "* ]] || { sleep 1; continue 2; }; done; return 0; done; return 1; }
at()   { grep -oE '"panel": *"[^"]+"' $D/$1.json | cut -d'"' -f4; }           # 探针配置里的面板地址
# 服务器列表里「还没切到新地址」的节点，如 "节点id=offline"；都切好了是空的
pend() { get $B/api/admin/v1/servers/overview | python3 -c "import json,sys; d=json.load(sys.stdin); print(' '.join(sorted(s['sid']+'='+s['reportSwitch']['status'] for s in d['data']['servers'] if s.get('reportSwitch'))))" 2>/dev/null || echo 读不到列表; }
clear_() { for i in $(seq 1 $1); do [[ -z $(pend) ]] && return 0; sleep 1; done; return 1; }
moved(){ for i in $(seq 1 $1); do [[ $(at $2) == "$3" ]] && return 0; sleep 1; done; return 1; }

pkill -f "nlx-mv" 2>/dev/null; pkill -f "listen 127.0.0.1:18280" 2>/dev/null; sleep 1
rm -rf $D; mkdir -p $D/data/agents; cp /opt/nodelux/data/agents/* $D/data/agents/
cat > $D/fwd.py <<'PY'
import asyncio, sys
async def pipe(r, w):
    try:
        while (b := await r.read(65536)): w.write(b); await w.drain()
    except Exception: pass
    finally: w.close()
async def on(r, w):
    try: r2, w2 = await asyncio.open_connection("127.0.0.1", 18280)
    except OSError: w.close(); return
    await asyncio.gather(pipe(r, w2), pipe(r2, w))
async def main():
    s = await asyncio.start_server(on, "0.0.0.0", int(sys.argv[1]))
    async with s: await s.serve_forever()
asyncio.run(main())
PY
fwd(){ (exec -a nlx-mv-$1 python3 $D/fwd.py $2 >/dev/null 2>&1) & }
fwd old 18281; fwd new 18282
/opt/nodelux/nodelux-panel serve --listen 127.0.0.1:18280 --data $D/data > $D/panel.log 2>&1 &
for i in $(seq 1 20); do curl -s $OLD/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
CSRF=$(get $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
A=$D/data/agents/nodelux-agent-linux-amd64
TOK=$(post -d '{"validityMinutes":30}' $B/api/admin/v1/node-enrollments | grep -oE '"token":"[^"]+"' | cut -d'"' -f4)
# 几台探针跑在同一台机器上：各用各的主机名，面板才会当成不同的服务器
as()   { unshare --uts bash -c 'hostname "$1"; shift; exec -a "$1" "${@:2}"' _ "nlx-$1" "${@:2}"; }
# 切换上报地址后探针会退出，由服务管理器拉起；这里用循环代替
start(){ rm -f $D/$1.stop; (while [[ -d $D && ! -e $D/$1.stop ]]; do as $1 nlx-mv-agent-$1 $A run --config $D/$1.json >> $D/$1.log 2>&1; sleep 1; done) & }
halt() { touch $D/$1.stop; pkill -f "nlx-mv-agent-$1"; }
declare -A SID
for n in a b c d; do
  as $n nlx-mv-reg $A register --panel $OLD --key "$TOK" --config $D/$n.json >/dev/null 2>&1; SID[$n]=$(grep -oE '"sid": "[a-z0-9]+"' $D/$n.json | cut -d'"' -f4)
  start $n; up 20 ${SID[$n]}
done
check "4 台节点从旧地址接入" '[[ -n $CSRF && $(printf "%s\n" "${SID[@]}" | sort -u | wc -l) == 4 ]] && up 20 ${SID[a]} ${SID[b]} ${SID[c]} ${SID[d]} && [[ $(at a) == "$OLD" ]]' "${SID[*]} / $(online) / $(at a) / $(tail -2 $D/a.log)"
conf(){ post -d "{\"requireApproval\":false,\"enrollmentValidityMinutes\":null,\"defaultCommunicationMode\":\"active\",\"defaultAgentPort\":9999,\"defaultGroup\":\"default\",\"reportServerUrl\":\"$1\"}" $B/api/admin/autodiscovery/config; }
bulk(){ post -d "{\"sids\":[$1],\"patch\":{\"agentReportServer\":\"$2\"}}" $B/api/admin/v1/servers/actions/bulk-edit; }

echo "== 1 节点离线时改地址（没设全局地址，用新地址打开后台）"
halt d; for i in $(seq 1 40); do [[ " $(online) " != *" ${SID[d]} "* ]] && break; sleep 1; done
B=$NEW; R=$(post -d "{\"data\":{\"agentConfig\":{\"reportServer\":\"$NEW\"}}}" $B/admin/servers/${SID[d]}/edit); B=$OLD
check "保存成功" '[[ $R == *success*true* ]]' "$R"
check "列表里写明这台还没切，等它连上" '[[ $(pend) == "${SID[d]}=offline" ]]' "$(pend)"
start d; check "节点回来后自动换到新地址" 'moved 40 d "$NEW"' "$(at d) / $(tail -2 $D/d.log)"
check "切好后列表里的提示消失" 'clear_ 20' "$(pend)"

echo "== 2 先填全局上报地址，再批量改成同一个地址"
R=$(conf $NEW); check "接入设置填好新地址" '[[ $R == *success*true* ]]' "$R"
R=$(post -d '{"data":{"price":3}}' $B/admin/servers/${SID[a]}/edit); sleep 6
check "只改别的设置，不会切换地址" '[[ $R == *success*true* && $(at a) == "$OLD" ]]' "$(at a) $R"
halt c; for i in $(seq 1 40); do [[ " $(online) " != *" ${SID[c]} "* ]] && break; sleep 1; done
R=$(bulk "\"${SID[a]}\",\"${SID[b]}\",\"${SID[c]}\"" $NEW)
check "批量改完说实话：2 台切换中，1 台离线" '[[ $R == *"2 台切换中"* && $R == *"1 台离线"* ]]' "${R:0:600}"
check "在线的 a 换到新地址" 'moved 40 a "$NEW"' "$(at a) / $(tail -2 $D/a.log)"
check "在线的 b 换到新地址" 'moved 40 b "$NEW"' "$(at b) / $(tail -2 $D/b.log)"
start c; check "当时离线的 c 回来后也换到新地址" 'moved 40 c "$NEW"' "$(at c) / $(tail -2 $D/c.log)"
check "都切好后列表里没有提示" 'clear_ 20' "$(pend)"

echo "== 3 关掉旧地址"
up 20 ${SID[a]} ${SID[b]} ${SID[c]} ${SID[d]}; pkill -f nlx-mv-old; sleep 20
check "4 台节点都还在线" 'up 20 ${SID[a]} ${SID[b]} ${SID[c]} ${SID[d]}' "在线：$(online)；地址：$(for n in a b c d; do echo -n "$n=$(at $n) "; done)"
B=$NEW; R=$(bulk "\"${SID[a]}\"" $NEW); sleep 5
check "已经在用这个地址的，再改一次也不会断" '[[ $R == *success*true* && $R == *"1 台已经在用"* ]] && up 5 ${SID[a]}' "$R"

echo "== 4 填错地址"
R=$(bulk "\"${SID[b]}\"" http://$IP:18289); for i in $(seq 1 60); do [[ $(pend) == *failed* ]] && break; sleep 1; done
check "连不上的地址：列表写明没切成，节点还在原来的地址上" '[[ $(pend) == "${SID[b]}=failed" && $(at b) == "$NEW" ]] && up 5 ${SID[b]}' "$(pend) / $(at b) / $(tail -2 $D/b.log)"
R=$(post -d '{}' $B/api/admin/servers/${SID[b]}/report-server-rollout/cancel)
check "点「不再提示」后消失，设置回到能用的地址" '[[ -z $(pend) && $R != *18289* && $R == *"\"connected\":\"$NEW\""* ]]' "$(pend) / ${R:0:600}"
check "面板日志没有报错" '! grep -qE "level=ERROR|panic" $D/panel.log' "$(grep -E 'level=ERROR|panic' $D/panel.log | head -3)"

for n in a b c d; do touch $D/$n.stop; done; pkill -f "nlx-mv"; pkill -f "listen 127.0.0.1:18280"; sleep 1; rm -rf $D
echo "结果：通过 $PASS，失败 $FAILN"
[[ $FAILN == 0 ]]
