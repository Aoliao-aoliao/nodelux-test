#!/usr/bin/env bash
# 在 mac 上起面板和真探针，用真 Safari 跑检查。用法：mac.sh <safari|ios|kit>（程序放在 bin/，名字和 Linux 的一样）
#   safari  桌面版 Safari，系统时区换成芝加哥    ios  iPhone 模拟器里的 Safari    kit  mac 版 WebKit（Playwright），能查下载、剪贴板
#   ios-16.4  先下载这个版本的 iOS，在 iPhone X 模拟器里打开主要页面，看崩不崩溃（iPhone 8、X 最高只能升到 iOS 16）
# ONLY 是网址（/admin/… 逗号分开）时，kit 改成把这几页逐个按钮点一遍；Linux 上的 WebKit 画得慢，拿不准的到这里再看
set -u; cd "$(dirname "$0")/../../.."; W=$PWD; B=http://127.0.0.1:18140; S=$W/scripts/check/browser; export OUT=$W/out; mkdir -p "$OUT"; chmod +x bin/*
sw_vers; echo "127.0.0.1 panel.test" | sudo tee -a /etc/hosts >/dev/null
[[ $1 == ios* ]] || sudo systemsetup -settimezone America/Chicago >/dev/null 2>&1 || true; date
bash scripts/ui-crawl/seed.sh "$W/bin" || echo "FOUND [脚本] 面板没起来"
case $1 in
  kit) mkdir -p pw && cd pw && npm init -y >/dev/null && npm i -s playwright-core@1.66.1 pngjs@7 && npx playwright-core install webkit >/dev/null 2>&1; export NODE_PATH=$W/pw/node_modules; cd "$OUT"
    if [[ ${ONLY:-} == /* ]]; then for m in ${MODES:-click}; do MODE=$m LIMIT_MS=1500000 BROWSER=webkit node "$W/scripts/ui-crawl/crawl.js" $B Test-Pass-123 "$ONLY" || echo "FOUND [脚本] 退出码 $?"; done; exit 0; fi
    BIN=$W/bin BROWSER=webkit TZID=America/Chicago node "$S/feat.js" $B Test-Pass-123 || echo "FOUND [脚本] 退出码 $?"
    BROWSERS=webkit VIEWS=desktop PAGES="/,/stats/@sid/#status,/network-quality,/theme/orbit,/admin/dashboard,/admin/servers/@sid,/admin/settings#tab-maintenance" node "$S/open.js" $B Test-Pass-123 || echo "FOUND [脚本] 退出码 $?" ;;
  ios) xcrun simctl list devices available | grep -E "iPhone|iOS" | head -12; safaridriver -p 4444 & sleep 3; IOS=1 node "$S/safari.js" $B Test-Pass-123 || echo "FOUND [脚本] 退出码 $?" ;;
  ios-*) V=${1#ios-}; xcodebuild -version; for i in 1 2 3; do xcodebuild -downloadPlatform iOS -buildVersion "$V" 2>&1 | tr '\r' '\n' | tail -2; xcrun simctl list runtimes | grep -q "iOS $V" && break; done; xcrun simctl list runtimes
    R=$(xcrun simctl list runtimes | grep "iOS $V" | grep -oE 'com\.apple\.CoreSimulator\.SimRuntime\.iOS[0-9-]+' | head -1); export UDID=$(xcrun simctl create "iPhone X" com.apple.CoreSimulator.SimDeviceType.iPhone-X "$R") || { echo "FOUND [脚本] 建不了 iOS $V 的模拟器"; exit 0; }
    xcrun simctl boot "$UDID"; xcrun simctl bootstatus "$UDID" -b | tail -1; open -a Simulator; safaridriver -p 4444 & sleep 3; IOS=1 ONLY=${ONLY:-不崩溃} node "$S/safari.js" $B Test-Pass-123 || echo "FOUND [脚本] 退出码 $?" ;;
  *) sudo safaridriver --enable; safaridriver -p 4444 & sleep 3; node "$S/safari.js" $B Test-Pass-123 || echo "FOUND [脚本] 退出码 $?" ;;
esac
grep -E "panic|level=ERROR" /tmp/nlx-ui/panel.log | sort | uniq -c | head; pkill -x nodelux-panel; pkill -f nodelux-agent; exit 0
