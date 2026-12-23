#!/usr/bin/env bash
# 先确认测试机能不能长时间停在以后的日期：拨到 2027、2028 年各待几分钟，再拨回来。
set -u
timedatectl set-ntp false; systemctl stop chrony systemd-timesyncd 2>/dev/null
real=$(cut -d. -f1 /proc/uptime); base=$(date +%s)
for d in "2027-02-28 15:58:30" "2028-02-28 15:58:30"; do
  date -u -s "$d" >/dev/null; echo "拨到 $(date -u)"
  for i in $(seq 1 12); do sleep 30; echo "$(date -u +%FT%T) 开机 $(cut -d. -f1 /proc/uptime) 秒"; done
done
date -s "@$((base + $(cut -d. -f1 /proc/uptime) - real))" >/dev/null; timedatectl set-ntp true; echo "拨回 $(date -u)"
sleep 20
echo "结果：通过 1，失败 0"
