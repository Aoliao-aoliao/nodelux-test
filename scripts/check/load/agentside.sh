#!/usr/bin/env bash
# 真探针自己：连不上面板时、换证书时、目标很多时、很多目标都连不上时的占用和表现。用法：agentside.sh offline|cert|targets|dead [分钟]
set -u; source "$(dirname "$0")/lib.sh"
WHAT=${1:-targets}; MINS=${2:-40}
AG=nlx-agent
agent_up() { # [systemd-run 的其它参数]：1 核 128MB，和小机器上的探针一样
  systemctl reset-failed $AG 2>/dev/null; systemd-run --quiet --unit=$AG -p AllowedCPUs=1 -p MemoryMax=128M -p MemorySwapMax=0 -p Restart=always -p RestartSec=5 -p StandardOutput=append:"$W/agent.log" -p StandardError=append:"$W/agent.log" "$@" "$BIN/nodelux-agent" run --config "$W/agent.json"
}
aw() { $LOAD watch --unit $AG --data "$D" --pprof "" --label "$1" --dur "$2" --every 2s ${3:+--csv "$W/$3.csv"}; }
reg() { local tok; tok=$(api /api/admin/v1/node-enrollments '{"validityMinutes":600}' | grep -oE '"token":"[^"]+"' | cut -d'"' -f4); "$BIN/nodelux-agent" register --panel "$1" --key "$tok" --config "$W/agent.json" || true; }
fresh; "$BIN/load" seed --data "$D" --nodes 1 --targets 1 --http 0 --out "$W/nodes.json"
sqlite3 "$D/nodelux.db" "UPDATE nq_targets SET host='127.0.3.9', port=18220" # 造节点时带的那个目标也换成能连上的
start_panel 1G; wait_up 60 > /dev/null; login || exit 1

add() { # 名称 地址 端口：加一个 TCP 目标
  api /api/admin/monitor/targets "{\"name\":\"$1\",\"host\":\"$2\",\"port\":$3,\"test_type\":\"tcping\",\"address_family\":\"auto\",\"mode\":\"all\",\"auto_assign\":\"all\",\"node_ids\":[],\"isp\":\"telecom\"}" | grep -q true || echo "$1 没建成"
}
listener() { # 本机开一个只接受连接的服务当目标（目标地址是 127.0.0.x，所以要在全部本机地址上监听）
  python3 -c "
import http.server
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(s): s.send_response(200); s.end_headers(); s.wfile.write(b'ok')
    def log_message(s,*a): pass
http.server.ThreadingHTTPServer.request_queue_size=512
http.server.ThreadingHTTPServer(('0.0.0.0',18220),H).serve_forever()" > /dev/null 2>&1 & sleep 1
}

if [[ $WHAT == dead ]]; then
  # 连不上的目标每个要等 8 次超时（约 41 秒），一次最多同时测 15 个：多了以后一轮就超过一分钟
  listener; iptables -I INPUT -p tcp --dport 18221 -j DROP; reg "$B"; agent_up; have=0
  for i in $(seq 1 9); do add "能连$i" "127.0.0.$((i + 9))" 18220; done
  for n in 10 20 40; do
    while ((have < n)); do have=$((have + 1)); add "连不上$have" "127.0.1.$have" 18221; done
    say "10 个能连上的 + $n 个连不上的目标"; sleep 150; from=$(($(date +%s) / 60 * 60)); aw "探针" 480s "agent-dead-$n"; sleep 140
    sqlite3 "$D/nodelux.db" "SELECT '8 分钟里有数据的分钟数：能连上的 '||count(DISTINCT CASE WHEN t.port=18220 THEN m.ts END)||'，连不上的 '||count(DISTINCT CASE WHEN t.port=18221 THEN m.ts END) FROM nq_m m JOIN nq_targets t ON t.id=m.tid WHERE m.ts>=$from AND m.ts<$from+480"
  done
  iptables -D INPUT -p tcp --dport 18221 -j DROP
elif [[ $WHAT == targets ]]; then
  listener
  reg "$B"; agent_up; sleep 10; aw "没有几个目标" 60s
  have=1
  for n in 10 30 100 300; do
    while ((have < n)); do have=$((have + 1)); add "目标$have" "127.0.$((have / 250)).$((have % 250 + 1))" 18220; done
    sleep 65; say "$n 个 TCP 目标"; aw "探针" 125s "agent-$n"
    sqlite3 "$D/nodelux.db" "SELECT strftime('%H:%M',ts,'unixepoch')||' 有结果的目标 '||count(DISTINCT tid)||' 个，平均丢包 '||round(avg(loss),1)||'%，延迟 '||round(avg(avg),2)||'ms' FROM nq_m GROUP BY ts ORDER BY ts DESC LIMIT 3"
    want "$n 个目标每分钟都有结果，没有丢包" "[[ '$(sqlite3 "$D/nodelux.db" "SELECT count(DISTINCT tid)||'|'||(avg(loss)<1) FROM nq_m WHERE ts=(SELECT DISTINCT ts FROM nq_m ORDER BY ts DESC LIMIT 1 OFFSET 1)")' == '$n|1' ]]"
  done
elif [[ $WHAT == offline ]]; then
  reg "$B"; agent_up; sleep 30; aw "连着的时候" 60s
  say "面板一直连不上（$MINS 分钟）"; stop_panel; for i in $(seq 1 $((MINS / 5))); do aw "第 $((i * 5)) 分钟" 300s; done
  echo "这段时间试了 $(grep -c 稍后重连 "$W/agent.log") 次；日志最后几行："; tail -3 "$W/agent.log" | cut -c1-260
  say "面板回来"; start_panel 1G; wait_up 60 > /dev/null; t0=$(ms); for i in $(seq 1 100); do [[ $(curl -s "$B/api/allnode_status?view=home" | js "sum(1 for v in d['data'].values() if not v['stat'].get('offline'))") -ge 1 ]] && break; sleep 1; done; echo "面板能访问后 $(secs $t0) 秒连上"
  want "90 秒内连回来" "(( \$(ms) - $t0 < 95000 ))"
elif [[ $WHAT == cert ]]; then
  # 面板前面放一个 HTTPS 转发，证书先后换成：正常、过期、别的域名、正常
  mkdir -p "$W/ca"; cd "$W/ca" || exit 1
  openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.crt -days 3650 -subj "/CN=load test ca" 2>/dev/null
  mk() { openssl req -newkey rsa:2048 -nodes -keyout "$1.key" -out "$1.csr" -subj "/CN=$2" 2>/dev/null; openssl x509 -req -in "$1.csr" -CA ca.crt -CAkey ca.key -CAcreateserial -out "$1.crt" -not_before "$3" -not_after "$4" -extfile <(echo "subjectAltName=DNS:$2") 2>/dev/null || faketime_mk "$@"; }
  faketime_mk() { openssl ca -help > /dev/null 2>&1; touch idx; echo 01 > ser; printf '[ca]\ndefault_ca=c\n[c]\nnew_certs_dir=.\ndatabase=idx\nserial=ser\ndefault_md=sha256\npolicy=p\nunique_subject=no\ncopy_extensions=copy\n[p]\ncommonName=supplied\n' > ca.cnf
    openssl req -newkey rsa:2048 -nodes -keyout "$1.key" -out "$1.csr" -subj "/CN=$2" -addext "subjectAltName=DNS:$2" 2>/dev/null; openssl ca -batch -config ca.cnf -cert ca.crt -keyfile ca.key -in "$1.csr" -out "$1.crt" -startdate "$3" -enddate "$4" 2>/dev/null; }
  mk good panel.test 20260101000000Z 20360101000000Z; mk old panel.test 20250101000000Z 20260101000000Z; mk other other.test 20260101000000Z 20360101000000Z; ls -la ./*.crt | wc -l
  cp ca.crt /usr/local/share/ca-certificates/load-test.crt; update-ca-certificates > /dev/null 2>&1; echo "127.0.0.1 panel.test" >> /etc/hosts
  cat > tls.py <<'PY'
import socket,ssl,sys,threading
c=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); c.load_cert_chain(sys.argv[1]+'.crt',sys.argv[1]+'.key')
s=socket.create_server(('127.0.0.1',18443),reuse_port=True)
def pipe(a,b):
    try:
        while (d:=a.recv(65536)): b.sendall(d)
    except Exception: pass
    for x in (a,b):
        try: x.shutdown(2)
        except Exception: pass
def one(k):
    try: t=c.wrap_socket(k,server_side=True)
    except Exception: return
    u=socket.create_connection(('127.0.0.1',18200)); threading.Thread(target=pipe,args=(t,u),daemon=True).start(); pipe(u,t)
while True: k,_=s.accept(); threading.Thread(target=one,args=(k,),daemon=True).start()
PY
  serve() { pkill -f "tls.py" 2>/dev/null; sleep 0.5; python3 tls.py "$1" > /dev/null 2>&1 & sleep 1; }
  on() { curl -s "$B/api/allnode_status?view=home" | js "sum(1 for v in d['data'].values() if not v['stat'].get('offline'))"; }
  serve good; reg "https://panel.test:18443"; agent_up; sleep 20; want "正常证书能连" '[[ $(on) == 1 ]]' "$(tail -2 "$W/agent.log")"
  for k in old:过期 other:域名不对; do say "证书${k#*:}"; m=$(stat -c %s "$W/agent.log"); serve "${k%%:*}"; sleep 100; echo "在线：$(on)；探针日志："; tail -c "+$m" "$W/agent.log" | sed -E 's/time=[^ ]+ //; s/wait=.*//' | sort | uniq -c | sort -rn | head -3 | cut -c1-300; done
  say "换回正常证书"; serve good; t0=$(ms); for i in $(seq 1 120); do [[ $(on) == 1 ]] && break; sleep 1; done; echo "$(secs $t0) 秒后自己连上"; want "证书修好后自己连回来" '[[ $(on) == 1 ]]'
  sleep 70 # 连够一分钟，重连间隔才回到最短
  say "换新证书（同一个域名，重新签发）"; mk good2 panel.test 20260101000000Z 20360101000000Z; serve good2; sleep 40; want "换新证书不影响" '[[ $(on) == 1 ]]'
fi
systemctl stop $AG 2>/dev/null; stop_panel; finish
