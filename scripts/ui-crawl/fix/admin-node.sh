#!/usr/bin/env bash
# 让测试节点运行一个版本号低一位的探针（只改程序里的版本号），这样面板会提示可以升级
BIN=$1; D=/tmp/nlx-ui; A=$D/data/agents/nodelux-agent-linux-amd64; V=$($A version)
python3 - $A "$V" <<'PY'
import sys
f, v = sys.argv[1:]
a = v.split('.'); old = '.'.join(a[:2] + [str(int(a[2]) - 1)])
assert len(old) == len(v)
open(f + '.old', 'wb').write(open(f, 'rb').read().replace(v.encode(), old.encode()))
PY
chmod 755 $A.old; mv $A.old $A; sudo pkill -f "[r]un --config $D/agent.json"; sleep 20
echo "探针 $V 换成 $($A version)，面板记的是 $(sqlite3 -readonly $D/data/nodelux.db "select group_concat(agent_version) from servers where agent_version<>''")"
