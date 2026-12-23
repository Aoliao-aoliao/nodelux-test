#!/usr/bin/env bash
# 在 ARM 真机上跑一套现成的 e2e：按 test.yml 的样子摆好程序，把脚本里写死的 linux-amd64 换成 linux-arm64。用法：armsuite.sh <e2e-名字>
set -uo pipefail
cd "$(dirname "$0")/../../.."; S=$1; tar xzf build.tgz
sudo apt-get update -qq >/dev/null; sudo apt-get install -y -qq sqlite3 iperf3 >/dev/null
sudo mkdir -p /opt/nodelux/data/agents /usr/local/go/bin
sudo install -m755 bin/nodelux-panel /opt/nodelux/nodelux-panel; sudo install -m644 bin/agent-sign.pub /opt/nodelux/agent-sign.pub; sudo install -m755 bin/agents/* /opt/nodelux/data/agents/
sudo ln -sf /opt/nodelux/nodelux-panel /usr/local/bin/nodelux-panel; sudo ln -sfn "$PWD" /opt/nodelux-src
sudo ln -sf "$(command -v go)" /usr/local/go/bin/go; sudo ln -sf "$(command -v gofmt)" /usr/local/go/bin/gofmt
unit(){ printf '%s\n' '[Unit]' "Description=$1" 'After=network.target' '[Service]' "ExecStart=$2" 'Restart=always' '[Install]' 'WantedBy=multi-user.target' | sudo tee "/etc/systemd/system/$1.service" >/dev/null; }
unit nodelux-panel '/opt/nodelux/nodelux-panel serve --listen :8080 --data /opt/nodelux/data'; unit nodelux-agent '/bin/sleep infinity'
sudo systemctl daemon-reload; sudo systemctl start nodelux-panel nodelux-agent
for i in $(seq 1 30); do curl -s -o /dev/null http://127.0.0.1:8080/ && break; sleep 1; done
sed -i 's/linux-amd64/linux-arm64/g' scripts/e2e*.sh
echo "$(uname -m) $(file -b bin/nodelux-panel | cut -c1-60)"
sudo env "PATH=$PATH" HOME=/root GOCACHE=/root/.cache/go-build bash "scripts/$S.sh" 2>&1 | tee out.log
echo ----; grep FAIL out.log | head -40; R=$(grep 结果 out.log | tail -1); echo "$R"
[[ $R == *"失败 0"* || $R == *"FAIL 0"* ]]
