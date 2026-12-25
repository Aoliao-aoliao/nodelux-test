#!/usr/bin/env bash
# 把系统时间拨到跨年、月底、闰日再跑一遍单元测试：有些用例拿当前时间算日期，平时能过，到了这些日子才失败。
# 平时一轮 4 分钟左右，超过 7 分钟就是卡住了，会写明卡在哪。
# 会改系统时间和时区（跑完改回来），只能在专门的测试机上跑。要 root、go。
cd "$(dirname "$0")/.." || exit 1
PASS=0; FAIL=0; ZONE=$(readlink /etc/localtime); REAL=$(date +%s); UP=$(cut -d. -f1 /proc/uptime)
go vet ./internal/panel/... > /dev/null 2>&1; go test -run '^$' ./internal/... ./cmd/... > /dev/null 2>&1   # 先编译好：拨了时间以后证书会过期，下载不了
timedatectl set-ntp false; systemctl stop chrony systemd-timesyncd 2>/dev/null
back() { ln -sf "$ZONE" /etc/localtime; date -s "@$((REAL + $(cut -d. -f1 /proc/uptime) - UP))" > /dev/null; timedatectl set-ntp true; }
trap back EXIT
at() { # 机器时区 北京时间
  ln -sf "/usr/share/zoneinfo/$1" /etc/localtime; date -s "TZ=\"Asia/Shanghai\" $2" > /dev/null; local t=$SECONDS out
  if out=$(go test -count=1 -timeout 7m ./internal/... ./cmd/... 2>&1); then PASS=$((PASS + 1)); echo "  PASS 北京时间 $2（机器时区 $1）用了 $((SECONDS - t)) 秒"
  else FAIL=$((FAIL + 1)); echo "  FAIL 北京时间 $2（机器时区 $1）用了 $((SECONDS - t)) 秒"; grep -E -A900 "^ *--- FAIL|^panic:" <<< "$out" | grep -vE "未实现的接口|_test.go:[0-9]+: (GET|POST|PUT|PATCH|DELETE|OPTIONS) +/" | cut -c1-300 | head -40; fi   # 逐个接口的流水账不要
}
at America/New_York "2026-12-31 23:58:30"
at Etc/UTC "2027-01-31 23:00:00"
at America/New_York "2027-02-28 12:00:00"
at Pacific/Kiritimati "2028-02-29 00:30:00"
echo "结果：通过 $PASS，失败 $FAIL"
