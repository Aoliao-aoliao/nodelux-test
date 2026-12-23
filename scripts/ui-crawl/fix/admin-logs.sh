#!/usr/bin/env bash
# 往日志文件里放几条两小时前的警告，再重新启动面板，让它读进去
BIN=$1; D=/tmp/nlx-ui
pkill -f "[n]odelux-panel serve --listen :18140"; sleep 2
python3 - $D/data/logs/system.log <<'PY'
import json, sys, time
now = int(time.time() * 1000)
with open(sys.argv[1], 'a') as f:
    for i in range(3):
        f.write(json.dumps({'timestamp': now - 7500000 + i * 1000, 'level': 'WARN', 'source': 'system', 'message': '旧故障甲 path=/a/%d' % i}, ensure_ascii=False) + '\n')
    f.write(json.dumps({'timestamp': now - 11000000, 'level': 'ERROR', 'source': 'system', 'message': '旧故障乙 path=/b'}, ensure_ascii=False) + '\n')
PY
NODELUX_DEBUG_FIELDS=1 nohup $BIN/nodelux-panel serve --listen :18140 --data $D/data >> $D/panel.log 2>&1 &
for i in $(seq 1 30); do curl -s http://127.0.0.1:18140/health | grep -q ok && break; sleep 1; done
sleep 3; grep -c 旧故障 $D/data/logs/system.log
