#!/usr/bin/env bash
# 系统时间拨到 闰年的 2 月 29 日 再跑一遍单元测试，说明见 e2e-clock-unit.sh。
exec bash "$(dirname "$0")/e2e-clock-unit.sh" leap
