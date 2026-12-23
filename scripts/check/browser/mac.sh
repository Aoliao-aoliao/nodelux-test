#!/usr/bin/env bash
# 在 mac 上起面板和真探针，用真 Safari 跑检查。用法：mac.sh <safari|ios|kit>（程序放在 bin/，名字和 Linux 的一样）
#   safari  桌面版 Safari，系统时区换成芝加哥    kit  mac 版 WebKit（Playwright），能查下载、剪贴板
#   ios  最新系统的 iPhone 模拟器打开每一页    ios-16.4  先下载这个版本的系统再打开每一页，看崩不崩溃
#   tap  iPhone 模拟器里用手指点几样关键操作（点输入框会不会放大、日期、终端……），很慢，有时会把机器拖垮
# ONLY 是网址（/admin/… 逗号分开）时，kit 改成把这几页按电脑和手机宽度逐个按钮点一遍；Linux 上的 WebKit 画得慢，拿不准的到这里再看
set -u; cd "$(dirname "$0")/../../.."; W=$PWD; B=http://127.0.0.1:18140; S=$W/scripts/check/browser; export OUT=$W/out; mkdir -p "$OUT"; chmod +x bin/*
sw_vers; echo "127.0.0.1 panel.test" | sudo tee -a /etc/hosts >/dev/null
[[ $1 == ios* || $1 == tap ]] || sudo systemsetup -settimezone America/Chicago >/dev/null 2>&1 || true; date
bash scripts/ui-crawl/seed.sh "$W/bin" || echo "FOUND [脚本] 面板没起来"
case $1 in
  kit) mkdir -p pw && cd pw && npm init -y >/dev/null && npm i -s playwright-core@1.66.1 pngjs@7 && npx playwright-core install webkit >/dev/null 2>&1; export NODE_PATH=$W/pw/node_modules; cd "$OUT"
    if [[ ${ONLY:-} == /* ]]; then for v in "" mobile; do echo "== 逐个按钮点 ${v:-电脑宽度}"; MODE=click VIEW=$v LIMIT_MS=1200000 BROWSER=webkit node "$W/scripts/ui-crawl/crawl.js" $B Test-Pass-123 "$ONLY" || echo "FOUND [脚本] 退出码 $?"; done; exit 0; fi
    BIN=$W/bin BROWSER=webkit TZID=America/Chicago node "$S/feat.js" $B Test-Pass-123 || echo "FOUND [脚本] 退出码 $?"
    BROWSERS=webkit VIEWS=desktop PAGES="/,/stats/@sid/#status,/network-quality,/theme/orbit,/admin/dashboard,/admin/servers/@sid,/admin/settings#tab-maintenance" node "$S/open.js" $B Test-Pass-123 || echo "FOUND [脚本] 退出码 $?" ;;
  ios*|tap) V=${1#ios}; V=${V#-}; V=${V#tap}; has() { xcrun simctl list runtimes | grep -E "^iOS ${V:-[0-9.]+} " | tail -1; }
    (sleep 2400; echo "FOUND [脚本] 时间太长，关掉模拟器"; pkill -f check/browser/ios.js; pkill -f check/browser/safari.js; xcrun simctl shutdown all) & WD=$!   # 模拟器会把机器拖垮，拖久了日志也拿不到
    xcodebuild -version; [[ -n $(has) ]] || for i in 1 2 3; do xcodebuild -downloadPlatform iOS -buildVersion "$V" 2>&1 | tr '\r' '\n' | tail -2; [[ -n $(has) ]] && break; done; has
    export VER=$(has | grep -oE '[0-9]+\.[0-9]+' | head -1); D=iPhone-SE-3rd-generation; [[ $VER == 16.* ]] && D=iPhone-X   # 屏幕小的画得快一些
    export UDID=$(xcrun simctl create nlx com.apple.CoreSimulator.SimDeviceType.$D "$(has | grep -oE 'com\.apple\.CoreSimulator\.SimRuntime\.iOS[0-9-]+')") || { echo "FOUND [脚本] 建不了 iOS $V 的模拟器"; exit 0; }
    xcrun simctl boot "$UDID"; xcrun simctl bootstatus "$UDID" -b | tail -1
    if [[ $1 == tap ]]; then sleep 60; safaridriver -p 4444 & sleep 3; IOS=1 node "$S/safari.js" $B Test-Pass-123 || echo "FOUND [脚本] 退出码 $?"; else node "$S/ios.js" $B || echo "FOUND [脚本] 退出码 $?"; fi; kill $WD ;;
  *) sudo safaridriver --enable; safaridriver -p 4444 & sleep 3; node "$S/safari.js" $B Test-Pass-123 || echo "FOUND [脚本] 退出码 $?" ;;
esac
grep -E "panic|level=ERROR" /tmp/nlx-ui/panel.log | sort | uniq -c | head; pkill -x nodelux-panel; pkill -f nodelux-agent; exit 0
