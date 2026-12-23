#!/usr/bin/env bash
# 系统时间真的走过 1 月 31 日和 2 月 28 日，说明见 e2e-clock.sh。
exec bash "$(dirname "$0")/e2e-clock.sh" feb
