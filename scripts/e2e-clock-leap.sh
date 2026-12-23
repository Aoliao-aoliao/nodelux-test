#!/usr/bin/env bash
# 系统时间真的走过 4 月 30 日和闰年的 2 月 28 日、29 日，说明见 e2e-clock.sh。
exec bash "$(dirname "$0")/e2e-clock.sh" leap
