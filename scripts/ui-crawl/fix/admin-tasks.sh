#!/usr/bin/env bash
# 让测试节点允许面板运行脚本：改探针配置，结束旧进程，外面的循环会再把它拉起来
D=/tmp/nlx-ui
sudo python3 -c "import json; f='$D/agent.json'; c=json.load(open(f)); c['allowExec']=True; json.dump(c,open(f,'w'))"
sudo pkill -f "[r]un --config $D/agent.json"; sleep 15
echo "脚本开关 $(sqlite3 -readonly $D/data/nodelux.db "select k,v from settings where k like '%exec%'")"
