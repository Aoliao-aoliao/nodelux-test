#!/usr/bin/env bash
# 面板一直开着，系统时间真的走过月底和元旦：流量清零、自动续期、到期提醒、账单、定时任务、按天的统计、页面上的日期。
# SQLite 和 PostgreSQL 各一个面板一起跨。这一套跨 12 月 30 日 → 元旦 → 1 月 4 日（周一）；另外两套：
#   e2e-clock-feb   1 月底、2 月底；e2e-clock-leap   4 月底、闰年的 2 月 29 日
# 会改系统时间和时区（跑完改回来），只能在专门的测试机上跑。要 root、PostgreSQL、python3。
cd "$(dirname "$0")/check/clock" || exit 1
[[ ${1:-year} == year || ! -e /dev/kvm ]] || exec bash ./vm.sh "$1"   # 要拨到几个月后的放在虚拟机里，原因见 vm.sh
exec python3 ./run.py "${1:-year}"
