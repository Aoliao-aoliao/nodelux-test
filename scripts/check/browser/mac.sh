#!/usr/bin/env bash
# 在 mac 上起面板和真探针，用真 Safari 跑检查。用法：mac.sh <safari|kit|click|drag|ios…>（程序放在 bin/，名字和 Linux 的一样）
#   safari  桌面版 Safari，系统时区换成芝加哥    drag  只用系统的鼠标在 Safari 里拖动排序（safari 里也会做）    kit  mac 版 WebKit（Playwright），能查下载、剪贴板
#   ios 开头的  iPhone 模拟器，写法见 ios.sh
#   click  mac 版 WebKit 把几页按电脑和手机宽度逐个按钮点一遍，再改完保存看一遍；ONLY 换页面（逗号分开）。Linux 上的 WebKit 画得慢，拿不准的到这里再看
mouse() { swiftc -O -o /tmp/mac-mouse "$S/mac-mouse.swift"; }
drag() { pkill -x safaridriver; pkill -x Safari; sleep 3; echo "== 用系统的鼠标拖动排序"; mouse && node "$S/mac-drag.js" $B /tmp/mac-mouse || echo "FOUND [脚本] 拖动没跑成"; pkill -x Safari; }
set -u; cd "$(dirname "$0")/../../.."; W=$PWD; B=http://127.0.0.1:18140; S=$W/scripts/check/browser; export OUT=$W/out; mkdir -p "$OUT"; chmod -R +x bin
[[ $1 != ios* ]] || exec bash "$S/ios.sh" "$1"   # iPhone 模拟器的都在 ios.sh 里
sw_vers; echo "127.0.0.1 panel.test" | sudo tee -a /etc/hosts >/dev/null
sudo systemsetup -settimezone America/Chicago >/dev/null 2>&1 || true; date
bash scripts/ui-crawl/seed.sh "$W/bin" || echo "FOUND [脚本] 面板没起来"
case $1 in
  kit|click) mkdir -p pw && cd pw && npm init -y >/dev/null && npm i -s playwright-core@1.66.1 pngjs@7 && npx playwright-core install webkit >/dev/null 2>&1; export NODE_PATH=$W/pw/node_modules BROWSER=webkit; cd "$OUT"
    if [[ $1 == click ]]; then P=${ONLY:-/admin/groups,/admin/merchants,/admin/dashboard,/admin/scheduled-tasks,/admin/ssh_scripts}
      for x in "save " "click mobile" "click "; do read -r m v <<<"$x"; echo "== $m ${v:-电脑宽度} $P"; MODE=$m VIEW=${v:-} LIMIT_MS=840000 node "$W/scripts/ui-crawl/crawl.js" $B Test-Pass-123 "$P" || echo "FOUND [脚本] 退出码 $?"; done
    else
      BIN=$W/bin TZID=America/Chicago node "$S/feat.js" $B Test-Pass-123 || echo "FOUND [脚本] 退出码 $?"
      BROWSERS=webkit VIEWS=desktop PAGES="/,/stats/@sid/#status,/network-quality,/theme/orbit,/admin/dashboard,/admin/servers/@sid,/admin/settings#tab-maintenance" node "$S/open.js" $B Test-Pass-123 || echo "FOUND [脚本] 退出码 $?"
    fi ;;
  drag) drag ;;
  *) sudo safaridriver --enable; safaridriver -p 4444 & sleep 3; node "$S/safari.js" $B Test-Pass-123 || echo "FOUND [脚本] 退出码 $?"; [[ -n ${ONLY:-} ]] || drag
    if [[ -x bin/old/nodelux-panel ]]; then echo "== 换成修之前的面板，再开终端做对照"; pkill -x nodelux-panel; pkill -f nodelux-agent; pkill -f "18141"; sleep 3; rm -rf /tmp/nlx-ui
      safaridriver -p 4444 & bash scripts/ui-crawl/seed.sh "$W/bin/old" && OLD=1 ONLY=终端 node "$S/safari.js" $B Test-Pass-123 || echo "FOUND [脚本] 对照没跑成"; fi ;;
esac
grep -E "panic|level=ERROR" /tmp/nlx-ui/panel.log | sort | uniq -c | head; pkill -x nodelux-panel; pkill -f nodelux-agent; exit 0
