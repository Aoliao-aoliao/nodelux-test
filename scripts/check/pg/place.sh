#!/usr/bin/env bash
# 按正式部署的样子把编好的程序摆到测试机上（和 test.yml 里的做法一致）。
# 用法：place.sh trace|plain <仓库目录> <go 程序路径>；trace 时用会记录 SQL、能自动改用 PostgreSQL 的测试版面板。
set -euo pipefail
KIND=$1; W=$2; GO=${3:-}; cd "$W"
VER=$(sed -n 's/^const AppVersion = "\(.*\)"/\1/p' internal/panel/server/server.go)
tar xzf build.tgz
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq >/dev/null; apt-get install -y -qq sqlite3 iperf3 python3-psycopg2 >/dev/null
mkdir -p /opt/nodelux/data/agents /opt/nodelux-site/releases /usr/local/go/bin
P=bin/nodelux-panel; [ "$KIND" = trace ] && P=bin/nodelux-panel-trace
install -m755 $P /opt/nodelux/nodelux-panel
install -m644 bin/agent-sign.pub /opt/nodelux/agent-sign.pub
install -m755 bin/agents/* /opt/nodelux/data/agents/
install -m755 bin/website /opt/nodelux-site/website
ln -sf /opt/nodelux/nodelux-panel /usr/local/bin/nodelux-panel
cp -r dist/$VER /opt/nodelux-site/releases/
echo "{\"stable\":\"$VER\",\"dev\":\"$VER\"}" > /opt/nodelux-site/releases/manifest.json
ln -sfn "$W" /opt/nodelux-src
if [ -n "$GO" ]; then ln -sf "$GO" /usr/local/go/bin/go; ln -sf "$(dirname "$GO")/gofmt" /usr/local/go/bin/gofmt; fi
printf '%s\n' '[Unit]' 'Description=Nodelux Website' 'After=network.target' '[Service]' \
  'ExecStart=/opt/nodelux-site/website serve --listen :8092 --site-url https://www.cccw.xyz --demo-url https://demo.cccw.xyz --docs-url https://docs.cccw.xyz --docs-listen 127.0.0.1:8094 --releases /opt/nodelux-site/releases' \
  'Restart=always' 'DynamicUser=true' '[Install]' 'WantedBy=multi-user.target' > /etc/systemd/system/nodelux-site.service
unit(){ printf '%s\n' '[Unit]' "Description=$1" 'After=network.target' '[Service]' "ExecStart=$2" 'Restart=always' '[Install]' 'WantedBy=multi-user.target' > /etc/systemd/system/$1.service; }
unit nodelux-panel '/opt/nodelux/nodelux-panel serve --listen :8080 --data /opt/nodelux/data'
unit nodelux-agent '/bin/sleep infinity'
systemctl daemon-reload; systemctl start nodelux-site nodelux-panel nodelux-agent
for p in 8080 8094; do for i in $(seq 1 30); do curl -s -o /dev/null http://127.0.0.1:$p/ && break; sleep 1; done; done
