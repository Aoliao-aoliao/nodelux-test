#!/usr/bin/env bash
# front-func.js 要用的：本机临时 sshd（一次性密钥）、iperf3 服务端、一台有公网 IP 的节点。先跑 seed.sh。
set -u; B=http://127.0.0.1:18140; D=/tmp/nlx-ui; J=$D/jar; S=$D/sshd
SID=$(grep -oE '"sid": "[a-z0-9]+"' $D/agent.json | cut -d'"' -f4)
sudo apt-get update -qq >/dev/null; sudo apt-get install -y -qq iperf3 openssh-server tmux >/dev/null 2>&1
sudo mkdir -p $S /run/sshd; ssh-keygen -q -t ed25519 -N '' -f $D/id; sudo ssh-keygen -q -t ed25519 -N '' -f $S/host; sudo cp $D/id.pub $S/keys
printf 'ListenAddress 127.0.0.1\nPort 2222\nHostKey %s/host\nAuthorizedKeysFile %s/keys\nPermitRootLogin prohibit-password\nPasswordAuthentication no\nStrictModes no\nUsePAM yes\nPidFile %s/pid\nSubsystem sftp internal-sftp\n' $S $S $S | sudo tee $S/conf >/dev/null
sudo /usr/sbin/sshd -f $S/conf; iperf3 -s -B 127.0.0.1 -p 15202 >/dev/null 2>&1 &
CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
p(){ curl -s -b $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" -d "$2" $B$1; }
KEY=$(python3 -c "import json;print(json.dumps(open('$D/id').read()))")
R=$(p /admin/servers/$SID/edit "{\"data\":{\"ssh\":{\"host\":\"127.0.0.1\",\"port\":2222,\"username\":\"root\",\"privateKey\":$KEY}}}"); [[ $R == *'"success":true'* ]] || echo "SEED ssh -> ${R:0:300}"
p /admin/servers/add '{"name":"公网机","status":1,"data":{"ssh":{"host":"1.1.1.1"}}}' | grep -oE '"sid":"[a-z0-9]+"' | head -1 | cut -d'"' -f4 > $D/ip-sid
# 第二台真节点 + 一条必定丢包的线路：对比、筛选、排序才有数据可核对
A=$D/data/agents/nodelux-agent-linux-amd64; TOK=$(p /api/admin/v1/node-enrollments '{"validityMinutes":60}' | grep -oE '"token":"[^"]+"' | cut -d'"' -f4)
mkdir -p $D/etc2; cp /etc/os-release $D/etc2/; tr -dc a-f0-9 </dev/urandom | head -c 32 > $D/etc2/machine-id   # 同一台机器会被认成重装，换个机器 ID
ls -l /sys/class/dmi/id/product_uuid 2>&1 | cut -c1-80; HOST_ETC=$D/etc2 HOST_SYS=$D/etc2 $A register --panel $B --key "$TOK" --config $D/agent2.json >/dev/null 2>&1; SID2=$(grep -oE '"sid": "[a-z0-9]+"' $D/agent2.json | cut -d'"' -f4)
p /admin/servers/$SID2/edit '{"name":"二号机"}' >/dev/null
(while :; do HOST_ETC=$D/etc2 $A run --config $D/agent2.json >> $D/agent2.log 2>&1; sleep 1; done) &
p /api/admin/monitor/targets '{"name":"坏线路联通","host":"127.0.0.1","port":18149,"test_type":"tcping","address_family":"auto","mode":"all","node_ids":[],"isp":"unicom","description":""}' >/dev/null
# 一个会丢包的端口：每 3 个连接请求固定丢掉 1 个，系统 1 秒后重发才连上
python3 -m http.server 18153 --bind 127.0.0.1 >/dev/null 2>&1 &
sudo iptables -I INPUT -p tcp -d 127.0.0.1 --dport 18153 --syn -m statistic --mode nth --every 3 --packet 0 -j DROP 2>/dev/null || { touch $D/no-loss; if [[ -f /.dockerenv ]]; then echo "容器里加不了丢包规则，用到它的那一步跳过"; else echo "FOUND [脚本] 加不上丢包规则"; fi; }
python3 -c "import json,socket;json.dump([socket.gethostname()],open('$D/names.json','w'))"
[[ -n $SID2 && $SID2 != "$SID" ]] || echo "FOUND [脚本] 二号机没有成为第二台节点"
sleep 130; echo "二号机 ${SID2:-没装上}"; echo "SSH $(ss -ltn | grep -c :2222) iperf3 $(ss -ltn | grep -c :15202) 公网机 $(cat $D/ip-sid)"
