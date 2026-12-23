#!/usr/bin/env bash
# 反向代理测试的环境：一个网络命名空间 cli 当"外面的访客"（203.0.113.2 / 2001:db8::2），反向代理都开在 203.0.113.1 的 80 / 443；
# 自己的 CA 装进系统信任，域名写在 /etc/hosts。再按需装 nginx、Caddy、sshd。
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq; apt-get install -y -qq nginx openssl python3-websocket iproute2 openssh-server >/dev/null
systemctl stop nginx; systemctl disable -q nginx || true; rm -f /etc/nginx/sites-enabled/default
if ! command -v caddy >/dev/null; then
  curl -fsSL "https://caddyserver.com/api/download?os=linux&arch=amd64" -o /usr/local/bin/caddy || { V=$(curl -fsSL https://api.github.com/repos/caddyserver/caddy/releases/latest | grep -oE '"tag_name": "v[^"]+' | cut -dv -f2); curl -fsSL "https://github.com/caddyserver/caddy/releases/download/v$V/caddy_${V}_linux_amd64.tar.gz" | tar xz -C /usr/local/bin caddy; }
  chmod +x /usr/local/bin/caddy
fi
ip netns add cli 2>/dev/null || true
ip link add v0 type veth peer name v1 netns cli 2>/dev/null || true
ip addr replace 203.0.113.1/24 dev v0; ip -6 addr replace 2001:db8::1/64 dev v0 nodad || true; ip link set v0 up
ip netns exec cli sh -c 'ip link set lo up; ip addr replace 203.0.113.2/24 dev v1; ip -6 addr replace 2001:db8::2/64 dev v1 nodad; ip link set v1 up; ip route replace default via 203.0.113.1'
sysctl -qw net.ipv4.ip_forward=1; iptables -I FORWARD -i v0 -j ACCEPT; iptables -I FORWARD -o v0 -j ACCEPT
D="status.example.com front.example.com admin.example.com"
sed -i '/example.com/d' /etc/hosts; echo "203.0.113.1 $D" >> /etc/hosts
mkdir -p /etc/mytls; cd /etc/mytls
openssl req -x509 -newkey rsa:2048 -nodes -days 60 -subj "/CN=Proxy Test CA" -keyout ca.key -out ca.pem 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj "/CN=status.example.com" -keyout privkey.pem -out s.csr 2>/dev/null
openssl x509 -req -in s.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 60 -out s.pem -extfile <(echo "subjectAltName=DNS:status.example.com,DNS:front.example.com,DNS:admin.example.com") 2>/dev/null
cat s.pem ca.pem > fullchain.pem
cp ca.pem /usr/local/share/ca-certificates/proxytest.crt; update-ca-certificates >/dev/null
for d in $D; do mkdir -p /etc/ssl/$d; cp fullchain.pem privkey.pem /etc/ssl/$d/; done
id term >/dev/null 2>&1 || useradd -m -s /bin/bash term; echo 'term:term-pw-1' | chpasswd
mkdir -p /run/sshd /etc/ssh/sshd_config.d; printf 'Port 2222\nListenAddress 127.0.0.1\nPasswordAuthentication yes\nPidFile /run/sshd-test.pid\nUsePAM yes\nSubsystem sftp internal-sftp\nHostKey /etc/mytls/hostkey\n' > /etc/mytls/sshd_config
[ -f hostkey ] || ssh-keygen -q -t ed25519 -N '' -f hostkey; /usr/sbin/sshd -f /etc/mytls/sshd_config
nginx -v; caddy version; ip netns exec cli ping -c1 -W2 203.0.113.1 >/dev/null && echo "网络好了"
