#!/usr/bin/env bash
# 在盒子（容器）里起面板和真探针（ui-crawl/seed.sh），再跑一项检查。环境变量 KIND 选检查，其余见各脚本。
set -u; cd /w; B=http://127.0.0.1:18140; D=/tmp/nlx-ui; S=scripts/check/browser; C=scripts/ui-crawl
export CHROME=${CHROME:-$(ls -d /ms-playwright/chromium-*/chrome-linux*/chrome 2>/dev/null | head -1)}
bash $C/seed.sh /bin-nlx || echo "FOUND [脚本] 面板没起来"
cd "${OUT:-/tmp}"
case $KIND in
  crawl) timeout 2400 node /w/$C/crawl.js $B Test-Pass-123 "$PAGES" || echo "FOUND [脚本] 退出码 $?" ;;
  data)  timeout 900 node /w/$C/front-data.js $B Test-Pass-123 || echo "FOUND [脚本] 退出码 $?" ;;
  func)  bash /w/$C/func-env.sh; timeout 1200 node /w/$C/front-func.js $B Test-Pass-123 || echo "FOUND [脚本] 退出码 $?" ;;
  feat)  bash /w/$C/func-env.sh; timeout 2400 node /w/$S/feat.js $B Test-Pass-123 || echo "FOUND [脚本] 退出码 $?" ;;
  *)     timeout 2400 node /w/$S/$KIND.js $B Test-Pass-123 || echo "FOUND [脚本] 退出码 $?" ;;
esac
echo "== 前端发了、后端没读的字段"; grep -E "字段没有被读取|空值被当成没填" $D/panel.log | sed -E 's/^time=[^ ]+ //; s/^/FIELD /' | sort | uniq -c || true
echo "== 面板日志里的错误"; grep -E "panic|level=ERROR" $D/panel.log | sort | uniq -c | head -20 || true
