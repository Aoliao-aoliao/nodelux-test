#!/usr/bin/env bash
# 自制主题在真浏览器里跑一遍（scripts/ui-crawl/theme.js）：文档的示例照抄能不能用、SDK 每个入口的数据对不对、主题出错时访客有没有退回官方页面。
# 面板用 ui-crawl/seed.sh 起（端口 18140），带一个真探针和一些数据。
set -u
HERE=$(cd "$(dirname "$0")" && pwd); W=/tmp/nlx-themeui
if ! { command -v google-chrome && command -v npm; } >/dev/null; then echo "  跳过：这台机器没有 Chrome"; echo "结果：通过 0，失败 0"; exit 0; fi
stop() { pkill -f "ui-crawl/seed.sh" 2>/dev/null; pkill -f "nlx-ui/" 2>/dev/null; pkill -f "listen :18140" 2>/dev/null; sleep 0.5; }
stop; rm -rf /tmp/nlx-ui $W; mkdir -p $W/bin $W/pw
cp /opt/nodelux/nodelux-panel /opt/nodelux/data/agents/nodelux-agent-linux-amd64 $W/bin/
bash $HERE/ui-crawl/seed.sh $W/bin > $W/seed.log 2>&1 & S=$!
(cd $W/pw && npm init -y && npm i -s playwright-core@1.49 typescript@5 ts-json-schema-generator@2 ajv@8) > $W/npm.log 2>&1 || { echo "装测试工具失败"; tail -5 $W/npm.log; }
wait $S; grep -E "SEED|panic" $W/seed.log
NODE_PATH=$W/pw/node_modules timeout 900 node $HERE/ui-crawl/theme.js http://127.0.0.1:18140 Test-Pass-123 $HERE/../web/docs/files/theme-sdk-quickstart.html $W | tee $W/out.log
P=$(grep -c "^  PASS" $W/out.log); F=$(grep -c "^  FAIL" $W/out.log)
if grep -qE "panic|level=ERROR" /tmp/nlx-ui/panel.log; then F=$((F+1)); echo "  FAIL 面板日志没有报错 :: $(grep -E 'panic|level=ERROR' /tmp/nlx-ui/panel.log | head -3 | cut -c1-400)"; else P=$((P+1)); echo "  PASS 面板日志没有报错"; fi
grep -q "^结果" $W/out.log || { F=$((F+1)); echo "  FAIL 测试脚本没跑完"; }
stop
echo "结果：通过 $P，失败 $F"
[[ $F == 0 ]]
