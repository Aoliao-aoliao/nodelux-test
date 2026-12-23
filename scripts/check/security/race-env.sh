#!/usr/bin/env bash
# 按 /opt/nodelux/... 的样子摆好带竞态检测的程序，竞态报告都写到 /tmp/nlxrace。用法：race-env.sh <程序包>
set -eu
VER=$(sed -n 's/^const AppVersion = "\(.*\)"/\1/p' internal/panel/server/server.go)
tar xzf "$1"
sudo sysctl -w vm.mmap_rnd_bits=28 >/dev/null
mkdir -p -m 1777 /tmp/nlxrace; chmod 1777 /tmp/nlxrace
echo "halt_on_error=0 exitcode=0 history_size=4 log_path=/tmp/nlxrace/r" > /tmp/gorace
echo "GORACE=\"$(cat /tmp/gorace)\"" | sudo tee -a /etc/environment >/dev/null   # cron 和用户服务起的探针也要写报告
sudo systemctl set-environment "GORACE=$(cat /tmp/gorace)"
sudo apt-get update -qq >/dev/null; sudo apt-get install -y -qq sqlite3 iperf3 >/dev/null
sudo mkdir -p /opt/nodelux/data/agents /opt/nodelux-site/releases /usr/local/go/bin
sudo install -m755 bin/nodelux-panel /opt/nodelux/nodelux-panel
sudo install -m644 bin/agent-sign.pub /opt/nodelux/agent-sign.pub
sudo install -m755 bin/agents/* /opt/nodelux/data/agents/
sudo install -m755 bin/website /opt/nodelux-site/website
sudo ln -sf /opt/nodelux/nodelux-panel /usr/local/bin/nodelux-panel
sudo cp -r "dist/$VER" /opt/nodelux-site/releases/
echo "{\"stable\":\"$VER\",\"dev\":\"$VER\"}" | sudo tee /opt/nodelux-site/releases/manifest.json >/dev/null
sudo ln -sfn "$PWD" /opt/nodelux-src
sudo ln -sf "$(command -v go)" /usr/local/go/bin/go
sudo ln -sf "$(command -v gofmt)" /usr/local/go/bin/gofmt
unit(){ printf '%s\n' '[Unit]' "Description=$1" 'After=network.target' '[Service]' "ExecStart=$2" 'Restart=always' '[Install]' 'WantedBy=multi-user.target' | sudo tee "/etc/systemd/system/$1.service" >/dev/null; }
unit nodelux-site '/opt/nodelux-site/website serve --listen :8092 --site-url https://www.cccw.xyz --demo-url https://demo.cccw.xyz --docs-url https://docs.cccw.xyz --docs-listen 127.0.0.1:8094 --releases /opt/nodelux-site/releases'
unit nodelux-panel '/opt/nodelux/nodelux-panel serve --listen :8080 --data /opt/nodelux/data'
unit nodelux-agent '/bin/sleep infinity'
sudo systemctl daemon-reload; sudo systemctl start nodelux-site nodelux-panel nodelux-agent
for p in 8080 8094; do for _ in $(seq 1 40); do curl -s -o /dev/null "http://127.0.0.1:$p/" && break; sleep 1; done; done
