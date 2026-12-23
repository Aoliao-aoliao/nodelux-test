#!/usr/bin/env bash
# 并发读写检查：先带检测器跑一遍单元测试，再用带检测器的面板接上探针、访客，同时改设置、备份、清理，看有没有两处同时读写同一份数据。
# 用法：race.sh [节点数 80] [目标数 10] [秒数 300]
set -u; N=${1:-80}; T=${2:-10}; DUR=${3:-300}; ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
BIN=/opt/race; mkdir -p $BIN; cp /opt/load/* $BIN/; source "$(dirname "$0")/lib.sh"; LOAD="$BIN/load"
export CGO_ENABLED=1; cd "$ROOT" || exit 1; NOPTR=-gcflags=all=-d=checkptr=0   # 指针检查和 SQLite 的实现不兼容，只查读写冲突
say "单元测试"; go test -race $NOPTR -timeout 20m ./internal/panel/... ./cmd/panel 2>&1 | grep -vE "no test files" | tail -40 > "$W-unit.log"; want "单元测试里没有读写冲突" "! grep -qE 'DATA RACE|^FAIL|^--- FAIL' $W-unit.log" "$(grep -E 'DATA RACE|FAIL' "$W-unit.log" | head -5)"; cat "$W-unit.log"
go build -race $NOPTR -trimpath -o $BIN/nodelux-panel ./cmd/panel || exit 1

fresh; say "带检测器的面板：$N 台 × $T 个目标，跑 $DUR 秒"; seed_nodes "$N" "$T"; bash "$HERE/history.sh" "$D/nodelux.db" 0.05
start_panel 10G 400% -p AllowedCPUs=0-3 -E "GORACE=log_path=$W/race halt_on_error=0"; echo "启动：$(wait_up 120) 毫秒"; login || exit 1
api /api/admin/v1/auth/second-factor/reminder/actions/snooze '{}' > /dev/null; api /api/admin/personalization '{"personalization":{"themeSettings":{"themes":{"orbit":{"enabled":true}}}}}' > /dev/null
$LOAD hook --log "$W/hook.log" --limit 20 > /dev/null 2>&1 &
api /api/admin/v1/notification/webhook/config '{"name":"本地","enabled":true,"url":"http://127.0.0.1:18211/hook","method":"POST","headers":{},"body_template":"{\"t\":\"{{title}}\"}","timeout":5000}' > /dev/null
start_agents 10s; echo "全部连上用了 $(wait_agents 180) 秒"; END=$((SECONDS + DUR))
BG=(); loop() { ( while ((SECONDS < END)); do "$@" > /dev/null; done ) & BG+=($!); }   # 后台反复做一件事
loop $LOAD visit --panel "$B" --nodes "$W/nodes.json" --n 30 --dur 30s; loop $LOAD visit --panel "$B" --nodes "$W/nodes.json" --n 10 --dur 20s --view node --pages=false
loop $LOAD visit --panel "$B" --nodes "$W/nodes.json" --n 5 --dur 25s --cookie "$COOKIE"
for i in 1 2 3; do loop $LOAD bench --panel "$B" --nodes "$W/nodes.json" --cookie "$COOKIE" --csrf "$CSRF" --rounds 1 --limit 60s; done
flap() { curl -s "$CTL/flap?from=$((20 + RANDOM % (N - 20)))&n=15&sec=$((2 + RANDOM % 10))"; sleep 6; }; loop flap
( curl -s "$CTL/down?from=0&n=10" > /dev/null; sleep $((DUR * 2 / 3)); curl -s "$CTL/up" > /dev/null ) & BG+=($!)   # 一批真的掉线，发告警，再恢复
i=0; while ((SECONDS < END)); do
  i=$((i + 1)); api /admin/servers/load000003/edit "{\"data\":{\"notes\":\"$i\"}}" > /dev/null; api /api/admin/personalization "{\"personalization\":{\"listStyle\":\"framed\"}}" > /dev/null
  R=$(api /api/admin/monitor/targets "{\"name\":\"临时$i\",\"host\":\"10.8.$((i / 250)).$((i % 250 + 1))\",\"port\":80,\"test_type\":\"tcping\",\"address_family\":\"auto\",\"mode\":\"all\",\"auto_assign\":\"all\",\"node_ids\":[],\"isp\":\"telecom\"}"); id=$(js "d['data']['id']" <<< "$R"); sleep 2
  [[ -n $id ]] && api "/api/admin/monitor/targets/$id" "" DELETE > /dev/null
  ((i % 5 == 0)) && api /api/admin/database-backups '{}' > /dev/null; ((i % 4 == 0)) && api /api/storage/cleanup '{"dryRun":false}' > /dev/null; sleep 1
done; wait "${BG[@]}"; echo "改设置、加删目标 $i 轮；探针：$(agents_status)"
stop_panel; ls "$W"/race.* 2>/dev/null; cat "$W"/race.* "$W/panel.log" > "$W/races.log" 2>/dev/null; K=$(grep -c "DATA RACE" "$W/races.log")
want "运行中没有读写冲突" "[[ $K == 0 ]]" "$K 处"; awk '/WARNING: DATA RACE/{n++} n&&n<=6' "$W/races.log" | cut -c1-160 | head -150
problems; finish
