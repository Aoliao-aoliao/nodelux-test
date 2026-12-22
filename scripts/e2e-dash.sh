#!/usr/bin/env bash
# 仪表盘「疑似闲置」「硬盘容量」端到端测试：独立实例（端口 18130），往历史表里直接写 30 天数据。
set -u
B=http://127.0.0.1:18130
D=/tmp/nlx-dash
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
csrf() { CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4); }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
idle() { curl -s -b $J "$B/api/admin/v1/dashboard/idle?page=1&pageSize=20"; }
disk() { curl -s -b $J "$B/api/admin/v1/dashboard/disk-forecast?page=1&pageSize=20"; }

pkill -f "listen :18130" 2>/dev/null; sleep 0.5
rm -rf $D; mkdir -p $D/data
( /opt/nodelux/nodelux-panel serve --listen :18130 --data $D/data > $D/panel.log 2>&1 & )
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
csrf
CS=$(post -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password | grep -oE "[0-9a-f]{64}")
post -H "X-CSRF-Token: $CS" -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password >/dev/null
curl -s -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login >/dev/null; csrf

add() { post -d "$1" $B/admin/servers/add | J1 "d['data']['sid']"; }
EXP=$(( $(date +%s) + 10*86400 ))
IDLE=$(add "{\"name\":\"idle\",\"status\":1,\"expire_time\":$EXP,\"data\":{\"billing\":{\"price\":30,\"currency\":\"CNY\",\"cycle\":\"quarterly\"}}}")
BUSY=$(add '{"name":"busy-cpu","status":1}')
NEW=$(add '{"name":"new","status":1}')

# 写历史：idle 30 天 CPU 3%、每天 1 GiB；busy 30 天 CPU 40%（后面改成 CPU 2% 但每天 50 GiB）；new 只有 5 天
python3 - $D/data/nodelux.db $IDLE $BUSY $NEW <<'PY'
import sqlite3,sys,time
db,idle,busy,new=sys.argv[1:]
c=sqlite3.connect(db); now=int(time.time()*1000); H=3600*1000
def fill(sid,days,cpu,gib_day):
    for h in range(days*24):
        ts=now-(h+1)*H
        c.execute("insert or replace into metrics_h(sid,ts,cpu,mem) values(?,?,?,?)",(sid,ts,cpu,25.0))
        b=int(gib_day*(1<<30)/24)
        c.execute("insert or replace into traffic_hourly(sid,ts,rx,tx) values(?,?,?,?)",(sid,ts,b//2,b-b//2))
fill(idle,30,3.0,1); fill(busy,30,40.0,1); fill(new,5,1.0,0.1)
# 硬盘：idle 的 / 每天涨 1 GiB（共 100 GiB，已用 50）；busy 的 / 平稳；new 只有 3 个点
G=1<<30
for h in range(72):
    ts=now-(72-h)*H
    c.execute("insert or replace into disk_h(sid,mount,ts,used,total,avail) values(?,?,?,?,?,?)",(idle,"/",ts,int((50-(72-h)/24)*G),100*G,int((50+(72-h)/24)*G)))
    c.execute("insert or replace into disk_h(sid,mount,ts,used,total,avail) values(?,?,?,?,?,?)",(busy,"/",ts,20*G,100*G,80*G))
for h in range(3):
    c.execute("insert or replace into disk_h(sid,mount,ts,used,total,avail) values(?,?,?,?,?,?)",(new,"/data",now-(3-h)*H,1*G,10*G,9*G))
c.commit()
PY

echo "== 1 疑似闲置"
R=$(idle)
check "只有低 CPU、低流量、数据够 21 天的节点算闲置" '[[ $(echo "$R" | J1 "[x[\"name\"] for x in d[\"data\"][\"items\"]]") == "['"'"'idle'"'"']" ]]' "${R:0:300}"
check "高 CPU 的不算" '[[ $R != *busy-cpu* ]]' ""
python3 - $D/data/nodelux.db $BUSY <<'PY'
import sqlite3,sys
c=sqlite3.connect(sys.argv[1]); c.execute("update metrics_h set cpu=2 where sid=?",(sys.argv[2],))
c.execute("update traffic_hourly set rx=?,tx=? where sid=?",(int(25*(1<<30)/24),int(25*(1<<30)/24),sys.argv[2])); c.commit()
PY
check "CPU 低但每天 50 GiB 流量的也不算" '[[ $(idle) != *busy-cpu* && $(idle | J1 "d[\"data\"][\"total\"]") == 1 ]]' "$(idle | head -c 300)"
check "数据不足的计入 insufficientCount" '[[ $(echo "$R" | J1 "d[\"data\"][\"insufficientCount\"]") == 1 ]]' "${R:0:300}"
check "平均 CPU、日均流量、覆盖天数" '[[ $(echo "$R" | J1 "float(d[\"data\"][\"items\"][0][\"avgCpu30d\"]), d[\"data\"][\"items\"][0][\"coverageDays\"], round(d[\"data\"][\"items\"][0][\"avgTrafficBytesPerDay\"]/2**30,1)") == "3.0 30 1.0" ]]' "${R:0:400}"
check "月费按季付 30 元折算为 10 元/月" '[[ $(echo "$R" | J1 "d[\"data\"][\"items\"][0][\"monthlyCostCents\"], d[\"data\"][\"items\"][0][\"currency\"]") == "1000 CNY" ]]' "${R:0:400}"
check "10 天内到期给出续费提示" '[[ $R == *即将到期* ]]' ""

echo "== 2 忽略 / 恢复"
R=$(post -d "{\"sid\":\"$IDLE\"}" $B/api/admin/v1/dashboard/idle-ignores)
check "忽略" '[[ $R == *已忽略* ]]' "$R"
R=$(idle)
check "忽略后不在列表、在已忽略名单" '[[ $(echo "$R" | J1 "d[\"data\"][\"total\"], d[\"data\"][\"ignoredCount\"], d[\"data\"][\"ignored\"][0][\"name\"]") == "0 1 idle" ]]' "${R:0:300}"
check "忽略不存在的节点报错" '[[ $(post -d "{\"sid\":\"nope\"}" $B/api/admin/v1/dashboard/idle-ignores) == *NOT_FOUND* ]]' ""
post -X DELETE $B/api/admin/v1/dashboard/idle-ignores/$IDLE >/dev/null
check "恢复后重新出现" '[[ $(idle | J1 "d[\"data\"][\"total\"], d[\"data\"][\"ignoredCount\"]") == "1 0" ]]' ""

echo "== 3 硬盘容量预测"
R=$(disk)
F=$(echo "$R" | J1 "[(x[\"name\"],x[\"mount\"],x[\"state\"]) for x in d[\"data\"][\"items\"]]")
check "增长的预测、平稳的标平稳、点数不够的积累中" '[[ $F == *"('"'"'idle'"'"', '"'"'/'"'"', '"'"'forecast'"'"')"* && $F == *"healthy"* && $F == *"accumulating"* ]]' "$F"
check "预测排在最前，约 50 天写满" '[[ $(echo "$R" | J1 "d[\"data\"][\"items\"][0][\"state\"], round(d[\"data\"][\"items\"][0][\"daysToFull\"])") == "forecast 50" ]]' "${R:0:400}"
check "已用百分比、写满时间" '[[ $(echo "$R" | J1 "float(d[\"data\"][\"items\"][0][\"usedPct\"])") == 50.0 && $(echo "$R" | J1 "d[\"data\"][\"items\"][0][\"fullAt\"] > $(date +%s)") == True ]]' ""
check "积累中显示已采样点数" '[[ $R == *"\"currentPoints\":3"* ]]' ""

echo "== 4 趋势图"
T(){ curl -s -b $J "$B/api/admin/v1/dashboard/trends?metric=$1&range=$2"; }
R=$(T load 7d)
check "负载：7 个点、有 CPU / 内存" '[[ $(echo "$R" | J1 "len(d[\"data\"][\"points\"]), d[\"data\"][\"state\"], d[\"data\"][\"points\"][-2][\"cpuPct\"] is not None") == "7 ready True" ]]' "${R:0:300}"
check "负载：3 台平均 CPU 在 1～40 之间" '[[ $(echo "$R" | J1 "1 <= d[\"data\"][\"points\"][-2][\"cpuPct\"] <= 40") == True ]]' "${R:0:300}"
R=$(T uptime 30d)
check "在线率：30 个点，0～1 之间" '[[ $(echo "$R" | J1 "len(d[\"data\"][\"points\"]), 0 < d[\"data\"][\"points\"][-2][\"rate\"] <= 1") == "30 True" ]]' "${R:0:300}"
R=$(T traffic_usage 30d)
check "流量：每天入站 / 出站 / 累计" '[[ $(echo "$R" | J1 "all(k in d[\"data\"][\"points\"][-2] for k in (\"inBytes\",\"outBytes\",\"totalBytes\",\"cumulativeBytes\"))") == True ]]' "${R:0:300}"
check "流量：累计逐日递增" '[[ $(echo "$R" | J1 "(lambda c: c == sorted(c))([p[\"cumulativeBytes\"] for p in d[\"data\"][\"points\"] if not p.get(\"missing\")])") == True ]]' ""
R=$(T traffic 90d)
check "带宽：90 天范围、有入站速率" '[[ $(echo "$R" | J1 "len(d[\"data\"][\"points\"]), d[\"data\"][\"points\"][-2][\"inBps\"] > 0") == "90 True" ]]' "${R:0:300}"
check "不支持的指标报错" '[[ $(T nope 7d) == *INVALID_METRIC* ]]' ""

echo "== 5 权限"
check "未登录不能看" '[[ $(curl -s -o /dev/null -w "%{http_code}" $B/api/admin/v1/dashboard/idle) != 200 ]]' ""
check "运行日志没有报错" '[[ $(grep -ciE "panic|fatal" $D/panel.log) == 0 ]]' "$(grep -iE "panic|fatal" $D/panel.log | head -2)"

pkill -f "listen :18130" 2>/dev/null
rm -rf $D
echo "结果：通过 $PASS，失败 $FAILN"
