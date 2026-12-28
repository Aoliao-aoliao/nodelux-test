#!/usr/bin/env bash
# 把系统时间拨到跨年、月底、闰日再跑一遍单元测试：有些用例拿当前时间算日期，平时能过，到了这些日子才失败。
# 一次只拨一个日子，跑完马上拨回来再写结果：直接拨测试机的时间，拨到几个月后、又跑过一刻钟的话，GitHub 会和它断了联系，跑完也拿不到结果。
#   e2e-clock-unit   跨年；另外三个日子各算一套：e2e-clock-unit-jan（1 月底）、-feb（2 月底）、-leap（闰年 2 月 29 日）
# 平时 4～5 分钟，超过 7 分钟就是卡住了，会写明卡在哪。
# 会改系统时间和时区（跑完改回来），只能在专门的测试机上跑。要 root、go。
cd "$(dirname "$0")/.." || exit 1
case ${1:-year} in   # 机器时区、北京时间
  year) Z=America/New_York;   T="2026-12-31 23:58:30" ;;
  jan)  Z=Etc/UTC;            T="2027-01-31 23:00:00" ;;
  feb)  Z=America/New_York;   T="2027-02-28 12:00:00" ;;
  leap) Z=Pacific/Kiritimati; T="2028-02-29 00:30:00" ;;
  *) echo "不认识的日子 $1"; echo "结果：通过 0，失败 1"; exit 1 ;;
esac
up() { cut -d. -f1 /proc/uptime; }
go test -run '^$' ./internal/... ./cmd/... > /dev/null 2>&1   # 先编译好：拨了时间以后证书会过期，下载不了
timedatectl set-ntp false; systemctl stop chrony systemd-timesyncd 2>/dev/null
ZONE=$(readlink /etc/localtime); REAL=$(date +%s); UP=$(up)
back() { trap - EXIT; ln -sf "$ZONE" /etc/localtime; date -s "@$((REAL + $(up) - UP))" > /dev/null; timedatectl set-ntp true; }
trap back EXIT
ln -sf "/usr/share/zoneinfo/$Z" /etc/localtime; date -s "TZ=\"Asia/Shanghai\" $T" > /dev/null
[[ $(TZ=Asia/Shanghai date +%F) == "${T% *}" ]] || { back; echo "时间没拨过去"; echo "结果：通过 0，失败 1"; exit 1; }
out=$(go test -count=1 -timeout 7m ./internal/... ./cmd/... 2>&1); RC=$?; S=$(($(up) - UP)); END=$(TZ=Asia/Shanghai date '+%F %T'); back
echo "北京时间 $T 到 $END（机器时区 $Z），用了 $S 秒；$(grep -cE '^ok ' <<< "$out") 个包通过"
if [[ $RC == 0 && $(grep -cE '^ok ' <<< "$out") -gt 10 ]]; then echo "结果：通过 1，失败 0"; exit 0; fi
grep -E -A900 "^ *--- FAIL|^panic:|^FAIL" <<< "$out" | grep -vE "未实现的接口|_test.go:[0-9]+: (GET|POST|PUT|PATCH|DELETE|OPTIONS) +/" | cut -c1-300 | head -60   # 逐个接口的流水账不要
echo "  FAIL 拨到北京时间 $T 以后，单元测试没过"; echo "结果：通过 0，失败 1"
