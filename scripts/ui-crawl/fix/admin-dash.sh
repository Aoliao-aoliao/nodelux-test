#!/usr/bin/env bash
# 准备 25 天的历史：香港机 5 天前掉线 3 小时，东京机一直有数据；香港机最后一次上报的是旧版本。改数据库时先停面板
BIN=$1; D=/tmp/nlx-ui
pkill -f "[n]odelux-panel serve --listen :18140"; sleep 2
python3 - $D/data/nodelux.db <<'PY'
import sqlite3, sys, time
db = sqlite3.connect(sys.argv[1]); hour = 3600000; now = int(time.time() * 1000) // hour * hour
sid = dict(db.execute("select name,sid from servers")); day = (now + 8 * hour) // (24 * hour) * 24 * hour - 8 * hour  # 今天零点（北京时间）
gap = (day - 5 * 24 * hour + 10 * hour, day - 5 * 24 * hour + 13 * hour)
for n in ('香港机', '东京机'):
    db.execute("update servers set created_at=? where sid=?", (day - 26 * 24 * hour, sid[n]))
    for t in range(day - 25 * 24 * hour, now + hour, hour):
        if n == '东京机' or not gap[0] <= t < gap[1]:
            db.execute("insert or replace into metrics_h(sid,ts,cpu,mem) values(?,?,?,?)", (sid[n], t, 12, 40))
db.execute("update servers set agent_version='0.3.0' where sid=?", (sid['香港机'],))
db.commit()
PY
NODELUX_DEBUG_FIELDS=1 nohup $BIN/nodelux-panel serve --listen :18140 --data $D/data >> $D/panel.log 2>&1 &
for i in $(seq 1 30); do curl -s http://127.0.0.1:18140/health | grep -q ok && break; sleep 1; done
sleep 12; echo "历史 $(sqlite3 -readonly $D/data/nodelux.db 'select count(*) from metrics_h') 条"
