#!/usr/bin/env bash
# front-route.js 要用的：在本机搭两条通往同一个地址的路（各用几个网络命名空间），一条的跳点像 CN2，一条像 163，用 ip route replace 就能换路；
# 跳点归属查询换成本机的假接口，不依赖外网。路由检测目标用内置的「上海电信」，在 /etc/hosts 里指到这个地址。
set -u
ns(){ sudo ip netns add "$1"; sudo ip netns exec "$1" sh -c 'ip link set lo up; sysctl -qw net.ipv4.ip_forward=1 net.ipv4.icmp_ratelimit=0 net.ipv4.conf.all.rp_filter=0 net.ipv4.conf.default.rp_filter=0'; }
put(){ if [ "$2" = me ]; then sudo ip addr add "$3" dev "$1"; sudo ip link set "$1" up; else sudo ip link set "$1" netns "$2"; sudo ip netns exec "$2" sh -c "ip addr add $3 dev $1; ip link set $1 up"; fi; }
link(){ sudo ip link add "n$1$3" type veth peer name "n$3$1"; put "n$1$3" "$1" "$2"; put "n$3$1" "$3" "$4"; }   # link <一端> <地址> <另一端> <地址>，me 是本机
r(){ sudo ip netns exec "$1" ip route add "$2" via "$3"; }
for n in a1 a2 b1 b2 dst; do ns $n; done; sudo ip netns exec dst ip addr add 202.96.209.5/32 dev lo
link me 59.43.0.2/30 a1 59.43.0.1/30;  link a1 59.43.0.5/30 a2 59.43.0.6/30;  link a2 59.43.0.9/30 dst 59.43.0.10/30
link me 202.97.0.2/30 b1 202.97.0.1/30; link b1 202.97.0.5/30 b2 202.97.0.6/30; link b2 202.97.0.9/30 dst 202.97.0.10/30
r a1 default 59.43.0.6;  r a2 202.96.209.5 59.43.0.10;  r a2 59.43.0.0/30 59.43.0.5;  r dst 59.43.0.0/30 59.43.0.9
r b1 default 202.97.0.6; r b2 202.96.209.5 202.97.0.10; r b2 202.97.0.0/30 202.97.0.5; r dst 202.97.0.0/30 202.97.0.9
printf '202.96.209.5 sh-ct-v4.ip.zstaticcdn.com only-v4.example.com\n127.0.0.1 ip-api.com\n' | sudo tee -a /etc/hosts >/dev/null
sudo python3 -c "
import http.server, json
G = {'59.43.0.1': ('HK', '香港', 22.3, 114.17, 'AS4809 China Telecom CN2', 'CN2'), '59.43.0.6': ('CN', '上海', 31.23, 121.47, 'AS4809 China Telecom CN2', 'CN2'),
     '202.97.0.1': ('CN', '广州', 23.13, 113.26, 'AS4134 CHINANET-BACKBONE', 'ChinaNet'), '202.97.0.6': ('CN', '上海', 31.23, 121.47, 'AS4134 CHINANET-BACKBONE', 'ChinaNet'),
     '202.96.209.5': ('CN', '上海', 31.23, 121.47, 'AS4812 China Telecom Group', 'Shanghai Telecom')}
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(s):
        out = []
        for x in json.loads(s.rfile.read(int(s.headers['Content-Length']))):
            g = G.get(x['query']); out.append({'status': 'success', 'query': x['query'], 'countryCode': g[0], 'city': g[1], 'lat': g[2], 'lon': g[3], 'as': g[4], 'org': g[5]} if g else {'status': 'fail', 'query': x['query']})
        b = json.dumps(out).encode(); s.send_response(200); s.send_header('Content-Type', 'application/json'); s.send_header('Content-Length', str(len(b))); s.end_headers(); s.wfile.write(b)
    def do_GET(s): s.send_response(503); s.end_headers()
    def log_message(s, *a): pass
http.server.ThreadingHTTPServer(('127.0.0.1', 80), H).serve_forever()" >/dev/null 2>&1 &
sleep 1; for gw in 202.97.0.1 59.43.0.1; do sudo ip route replace 202.96.209.5/32 via $gw; ping -c1 -W2 202.96.209.5 >/dev/null || echo "FOUND [脚本] 经 $gw 的路不通"; done
curl -s -o /dev/null -d '[]' http://ip-api.com/batch || echo "FOUND [脚本] 假的归属查询没起来"
