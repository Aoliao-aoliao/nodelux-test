#!/usr/bin/env bash
# 在盒子（容器）里起面板和真探针（ui-crawl/seed.sh），再跑一项检查。环境变量 KIND 选检查，其余见各脚本。
set -u; cd /w; B=http://127.0.0.1:18140; D=/tmp/nlx-ui; S=scripts/check/browser; C=scripts/ui-crawl
export CHROME=${CHROME:-$(ls -d /ms-playwright/chromium-*/chrome-linux*/chrome 2>/dev/null | head -1)}
[[ -z ${OLD:-} || -x /bin-nlx/old/nodelux-panel ]] || { echo "没有修之前的面板，跳过对照"; exit 0; }
if [[ $KIND == docs ]]; then # 只看使用文档和官网，不用起面板
  mkdir -p /tmp/rel; /bin-nlx/nodelux-website serve --listen 127.0.0.1:18150 --docs-listen 127.0.0.1:18151 --site-url https://www.cccw.xyz --demo-url https://demo.cccw.xyz --docs-url https://docs.cccw.xyz --releases /tmp/rel >/tmp/site.log 2>&1 &
  for _ in $(seq 1 40); do curl -s -o /dev/null http://127.0.0.1:18151/ && break; sleep .3; done
  timeout 1500 node $S/docs.js http://127.0.0.1:18150 http://127.0.0.1:18151 || echo "FOUND [脚本] 退出码 $?"; exit 0
fi
bash $C/seed.sh "/bin-nlx${OLD:+/old}" || echo "FOUND [脚本] 面板没起来"
if [[ $KIND == crawl && ${BROWSER:-} == webkit ]]; then # 盒子里没有显卡，WebKit 画毛玻璃特别慢；逐页点击只看功能，先关掉（开着的样子在 open、notch、mac 上看）
  CSRF=$(curl -s -b $D/jar $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
  curl -s -b $D/jar -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -d '{"personalization":{"glassmorphism":{"enabled":false},"wallpaper":{"enabled":false}}}' $B/api/admin/personalization | head -c 200; echo
fi
cd "${OUT:-/tmp}"
case $KIND in
  crawl) timeout 2400 node /w/$C/crawl.js $B Test-Pass-123 "$PAGES" || echo "FOUND [脚本] 退出码 $?" ;;
  data)  timeout 900 node /w/$C/front-data.js $B Test-Pass-123 || echo "FOUND [脚本] 退出码 $?" ;;
  func)  bash /w/$C/func-env.sh; timeout 1200 node /w/$C/front-func.js $B Test-Pass-123 || echo "FOUND [脚本] 退出码 $?" ;;
  feat)  bash /w/$C/func-env.sh; timeout 2400 node /w/$S/feat.js $B Test-Pass-123 || echo "FOUND [脚本] 退出码 $?" ;;
  glass) apt-get install -y -qq imagemagick xvfb >/tmp/l 2>&1 || tail -3 /tmp/l; Xvfb :99 -screen 0 1400x1000x24 >/dev/null 2>&1 & sleep 3; DISPLAY=:99 timeout 900 node /w/$S/glass.js $B || echo "FOUND [脚本] 退出码 $?" ;;
  *)     timeout 2400 node /w/$S/$KIND.js $B Test-Pass-123 || echo "FOUND [脚本] 退出码 $?" ;;
esac
echo "== 前端发了、后端没读的字段"; grep -E "字段没有被读取|空值被当成没填" $D/panel.log | sed -E 's/^time=[^ ]+ //; s/^/FIELD /' | sort | uniq -c || true
echo "== 面板日志里的错误"; grep -E "panic|level=ERROR" $D/panel.log | sort | uniq -c | head -20 || true
