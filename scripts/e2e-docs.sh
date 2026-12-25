#!/usr/bin/env bash
# 文档站 + 官网老地址的跳转 + 救援脚本端到端测试。
# 文档站：本机 127.0.0.1:8094（正式部署的那个）；救援：临时直装版面板（18231）。
set -u
DS=http://127.0.0.1:8094
WS=http://127.0.0.1:8092
D=/tmp/nlx-docs
ROOT=$(cd "$(dirname "$0")/.." && pwd); RAW=https://raw.githubusercontent.com/Aoliao-aoliao/nodelux/main   # 仓库目录；同样的脚本在 GitHub 上的地址
B=http://127.0.0.1:18231
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
code() { curl -s -o /dev/null -w "%{http_code}" "$@"; }
loc()  { curl -s -o /dev/null -w "%{http_code} %{redirect_url}" "$@"; }   # 跳转到哪
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }

echo "== 1 文档站"
PV=$(sed -n 's/.*AppVersion *= *"\([^"]*\)".*/\1/p' $ROOT/internal/panel/server/server.go | head -1); AV=$(sed -n 's/^var Version *= *"\([^"]*\)".*/\1/p' $ROOT/internal/protocol/protocol.go)
check "更新说明里有现在的面板 $PV 和探针 $AV" '[[ -n $PV && -n $AV && $(curl -s $DS/changelog) == *"\">$PV（20"* && $(curl -s $DS/agent-changelog) == *"\">$AV（20"* ]]' "版本号改了，更新说明没跟着加（scripts/docs-tools/changelog-add.py）"
check "首页、干净地址的页面能打开" '[[ $(code $DS/) == 200 && $(code $DS/quick-start) == 200 && $(code $DS/changelog) == 200 && $(curl -s $DS/changelog) == *0.1.0* && $(curl -s $DS/changelog) == *0.1.3（* && $(curl -s $DS/agent-changelog) == *0.3.5（* && $(curl -s $DS/system-settings) != *网页更新* && $(code $DS/changelog-2026-10) == 404 && $(curl -s $DS/quick-start) == *安装面板* ]]' ""
check "xxx.html 跳到干净地址" '[[ $(curl -s -o /dev/null -w "%{http_code} %{redirect_url}" $DS/ai.html) == "301 $DS/ai" ]]' ""
check "探针安全说明页：原则、签名公钥、验证命令、本机切被动" '[[ $(curl -s $DS/agent-allow-exec) == *探针安全说明* && $(curl -s $DS/agent-allow-exec) == *oaA7treK1forEroBngsB* && $(curl -s $DS/agent-allow-exec) == *pkeyutl* && $(curl -s $DS/agent-nlxa) == *"nlxa mode passive"* ]]' ""
check "官网和文档顶栏都有 GitHub 入口" '[[ $(curl -s $DS/quick-start | grep -c "VPSocialLink no-icon.*github.com/Aoliao-aoliao/nodelux") -ge 1 && $(curl -s -A Mozilla/5.0 $WS/) == *"#ni-github"* ]]' ""
check "探针安全说明写明被动模式从哪版起加密" '[[ $(curl -s $DS/agent-allow-exec) == *探针\ 0.3.8\ 起，被动模式会互相确认身份，数据加密* ]]' ""
check "不存在的页面 404" '[[ $(code $DS/no-such-page) == 404 ]]' ""
check "顶栏有 Logo，点标题回文档首页" '[[ $(curl -s $DS/quick-start) == *'"'"'<img class="VPImage logo" src="/favicon.svg"'"'"'* && $(curl -s $DS/quick-start) == *'"'"'\"logo\":\"/favicon.svg\"'"'"'* && $(code $DS/favicon.svg) == 200 ]]' ""
check "脚本、样式、图片、搜索索引都在" '[[ $(code $DS/assets/chunks/theme.BmokNdm7n17.js) == 200 && $(code "$DS/assets/chunks/@localSearchIndexroot.pUuxYCjMn17.js") == 200 && $(code $DS/assets/style.De6JlFw4n17.css) == 200 && $(code $DS/access-control-modes-v3.webp) == 200 ]]' ""
check "带哈希的文件长期缓存，页面不缓存" '[[ $(curl -sI $DS/assets/app.CV8UmmOAn17.js) == *immutable* && $(curl -sI $DS/quick-start) == *no-cache* && $(curl -sI "$DS/$(cd "$ROOT/web/docs/files" && ls assets/chunks/@localSearchIndex*.js | head -1)") == *no-cache* ]]' ""
check "已经下线的页面打不开，首页和安装指南里没有过时的说法" '[[ $(curl -s -o /dev/null -w "%{http_code}" $DS/license-management) == 404 && $(curl -s -o /dev/null -w "%{http_code}" $DS/showcase) == 404 && $(curl -s $DS/) == *节点数不限* && $(curl -s $DS/quick-start) != *已有许可证* && $(curl -s $DS/quick-start) != *license-management* && $(code $DS/theme-sdk-publish) == 200 && $(curl -s $DS/theme-sdk-publish) != *投稿* && $(curl -s $DS/theme-sdk-publish) == *主题打包与安装* ]]' "$(curl -s -o /dev/null -w "%{http_code}" $DS/license-management)"
LEFT=""
for f in $(curl -s $DS/ | grep -oE "href=\"/[a-z0-9-]+\"" | cut -d'"' -f2 | sort -u) /changelog-2026-03 /changelog-2026-10 /1panel /synology; do
  n=$(curl -s $DS$f | grep -cE "//nodelux\.sh|docs\.nodelux\.sh|nodelux-agent_linux")
  [ "$n" -gt 0 ] && LEFT="$LEFT $f"
done
check "所有页面里的默认下载地址都换掉了" '[[ -z $LEFT ]]' "$LEFT"
N=0; for f in $(curl -s $DS/ | grep -oE "/assets/[A-Za-z0-9_.@-]+\.js" | sort -u) "/assets/chunks/@localSearchIndexroot.pUuxYCjMn17.js" $(for p in quick-start troubleshooting; do curl -s $DS/$p | grep -oE "/assets/$p\.md\.[A-Za-z0-9_-]+" | head -1; done | sed 's/$/.js/'); do
  N=$((N + $(curl -s "$DS$f" | grep -cE "//nodelux\.sh|www\.cccw\.xyz/(install|scripts|releases)")))
done
check "页面脚本和搜索索引里也换掉了" '[[ $N == 0 ]]' "$N"
R=$(curl -s $DS/quick-start)
check "快速开始：安装命令是 GitHub 上的脚本" '[[ $R == *$RAW/install.sh* ]]' ""
Q=$(sed 's/<[^>]*>//g' <<<"$R" | grep -oE "确认服务器能访问.{0,160}后重试" | head -1)
check "快速开始：写明要能访问哪几个网站" '[[ $Q == *github.com* && $Q == *'*.githubusercontent.com'* && $Q != *cccw.xyz* ]]' "$Q"
R=$(curl -s $DS/troubleshooting)
check "常见问题：探针脚本、手动上传文件名、下载地址是我们的" '[[ $R == *$RAW/internal/agentinstall/install.sh* && $R == *nodelux-agent-linux-amd64* && $R == *面板地址/nodelux/agent/* ]]' ""
check "登录管理：救援脚本地址是我们的" '[[ $(curl -s $DS/login-management) == *$RAW/scripts/reset-password.sh* ]]' ""
check "官网链接到文档站" '[[ $(curl -s -A Mozilla/5.0 $WS/) == *docs.cccw.xyz/quick-start* ]]' ""
OLDCMD=""; ONCE=""; for f in $(cd $ROOT/web/docs/files && ls *.html | sed 's/\.html$//' | grep -vxE "404|changelog"); do   # 更新日志里可以提到以前的命令
  R=$(curl -s $DS/$f); grep -qE "www\.cccw\.xyz/(install|scripts|releases)|curl -fsSL www\.cccw\.xyz" <<<"$R" && OLDCMD="$OLDCMD $f"
  sed 's/<[^>]*>//g' <<<"$R" | grep -q "curl -fsSL $RAW/" && ONCE="$ONCE $f"
done
check "哪一页都没有从官网下载的老命令" '[[ -z $OLDCMD ]]' "$OLDCMD"
check "从 GitHub 下载脚本的命令都会自动再试" '[[ -z $ONCE ]] && grep -q "curl -fsSL --retry 5 $RAW/install.sh" <<<"$(curl -s $DS/quick-start | sed "s/<[^>]*>//g")"' "$ONCE"

echo "== 2 安装脚本"
check "官网的老地址都转到 GitHub 上的脚本" '[[ $(loc $WS/scripts/install-nodelux-agent.sh) == "302 $RAW/internal/agentinstall/install.sh" && $(loc $WS/scripts/reset-password.sh) == "302 $RAW/scripts/reset-password.sh" ]]' "$(loc $WS/scripts/install-nodelux-agent.sh) $(loc $WS/scripts/reset-password.sh)"
R=$(cat $ROOT/internal/agentinstall/install.sh)
check "探针安装脚本：和面板 /nodelux/install.sh 一样" '[[ $R == "$(curl -s http://127.0.0.1:8080/nodelux/install.sh)" && $R == *NODELUX_AGENT_FILE* ]]' ""
check "探针安装脚本语法正确" 'bash -n <(echo "$R")' ""
R=$(cat $ROOT/scripts/reset-password.sh)
check "救援脚本：写的是 GitHub 的地址，语法正确" '[[ $R == *$RAW/scripts/reset-password.sh* && $R != *__SITE__* ]] && bash -n <(echo "$R")' ""

echo "== 3 救援脚本（直装版）"
pkill -f "listen :18231" 2>/dev/null; sleep 0.3
rm -rf $D; mkdir -p $D/inst/data
cp /opt/nodelux/nodelux-panel $D/inst/nodelux-panel
cp $ROOT/scripts/reset-password.sh $D/rp.sh
startp(){ ( $D/inst/nodelux-panel serve --listen :18231 --data $D/inst/data > $D/panel.log 2>&1 & ); for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done; }
startp
CODE=$($D/inst/nodelux-panel login --data $D/inst/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
CS=$(curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" -d '{"newPassword":"Old-Pass-123"}' $B/admin/change-password | grep -oE "[0-9a-f]{64}")
curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CS" -d '{"newPassword":"Old-Pass-123"}' $B/admin/change-password >/dev/null
login(){ local j=$D/lj; rm -f $j; [ -n "${2:-}" ] && curl -s -c $j -b $j -o /dev/null $B$2; curl -s -c $j -b $j -H "Content-Type: application/json" -d "{\"originalPassword\":\"${1:-}\"}" $B/login; }
check "准备：直装版面板，密码 Old-Pass-123 能登录" '[[ $(login Old-Pass-123) == *'"'"'"success":true'"'"'* ]]' "$(login Old-Pass-123)"
ENTRY=$($D/inst/nodelux-panel login-path --data $D/inst/data random | grep -oE "/[A-Za-z0-9_-]{6,}")
python3 - $D/inst/data/nodelux.db <<'PY'
import sqlite3,sys,json
c=sqlite3.connect(sys.argv[1]); v=json.loads(c.execute("select v from settings where k='admin.auth'").fetchone()[0])
v.update(totpEnabled=True,totpSecret="JBSWY3DPEHPK3PXP",backupCodes=["x","y"],trusted=[{"id":"t1"}])
c.execute("update settings set v=? where k='admin.auth'",(json.dumps(v),)); c.commit()
PY
check "准备：开了随机入口和两步验证，不经入口登录不了" '[[ -n $ENTRY && $(login Old-Pass-123) == *LOGIN_ENTRY_REQUIRED* && $(login Old-Pass-123 $ENTRY) == *requireTwoFactor\":true* ]]' "$ENTRY $(login Old-Pass-123 $ENTRY)"
rp(){ printf "$1" | bash $D/rp.sh "${@:2}" 2>&1; }
R=$(rp "4\n" --install-dir $D/inst)
check "4 仅检查状态：显示密码登录、随机入口、通知、2FA" '[[ $R == *密码登录：开启* && $R == *随机入口\ $ENTRY* && $R == *通知渠道* && $R == *动态码\ 开启* && $R == *备用码\ 2\ 个* ]]' "$R"
check "4 不备份不改库" '[[ -z $(ls $D/inst | grep rescue) ]]' ""
R=$(rp "$D/nope\n4\n")
check "目录不对：说明找不到面板" '[[ $R == *没找到面板* ]]' "$R"
R=$(rp "1\nNew-Pass-456\nNew-Pass-456\n算了\n" --install-dir $D/inst)
check "没输入「继续」：取消，不改" '[[ $R == *已取消* && $(login Old-Pass-123 $ENTRY) == *requireTwoFactor\":true* ]]' "$R"
R=$(rp "1\nshort\n" --install-dir $D/inst)
check "密码少于 8 位：拒绝" '[[ $R == *至少\ 8\ 位* ]]' "$R"
R=$(rp "1\nNew-Pass-456\nOther-Pass\n" --install-dir $D/inst)
check "两次输入不一致：拒绝" '[[ $R == *两次输入不一致* ]]' "$R"
R=$(rp "1\nNew-Pass-456\nNew-Pass-456\n继续\n" --install-dir $D/inst)
SQ=1; [ -f $D/inst/data/nodelux.db ] || SQ=0   # 用 PostgreSQL 跑时没有这个文件，下面几项备份的检查不适用
[ $SQ = 0 ] || check "1 重置密码：先备份数据库，再改" '[[ $R == *已备份数据库* && $R == *已重置管理员密码* && -n $(ls $D/inst | grep nodelux.db.rescue-) ]]' "$R"
[ $SQ = 1 ] || check "1 重置密码：写明 PostgreSQL 不做文件备份，再改" '[[ $R == *使用\ PostgreSQL* && $R != *已备份数据库* && $R == *已重置管理员密码* ]]' "$R"
check "新密码能用（还在随机入口、还要 2FA），旧密码不行" '[[ $(login New-Pass-456 $ENTRY) == *requireTwoFactor\":true* && $(login Old-Pass-123 $ENTRY) != *requireTwoFactor\":true* ]]' "$(login New-Pass-456 $ENTRY)"
# 没装 sqlite3 时主库和 -wal 一起拷；备份不了就停下，不改数据
nosql(){ ( command(){ [ "${2:-}" = sqlite3 ] && return 1; builtin command "$@"; }; export -f command; rp "$@" ); }
pwhash(){ python3 -c "import sqlite3,json,sys; print(json.loads(sqlite3.connect(sys.argv[1]).execute(\"select v from settings where k='admin.auth'\").fetchone()[0])['passwordHash'])" $1; }
if [ $SQ = 1 ]; then
rm -f $D/inst/*.rescue-*; H=$(pwhash $D/inst/data/nodelux.db)
R=$(nosql "1\nNew-Pass-456\nNew-Pass-456\n继续\n" --install-dir $D/inst); BK=$(ls $D/inst/nodelux.db.rescue-* | grep -v -- -wal)
check "没有 sqlite3：备份里是改之前的最新数据" '[[ -n $H && $R == *已备份数据库* && $(pwhash $BK) == $H && $(pwhash $D/inst/data/nodelux.db) != $H ]]' "$R"
H=$(pwhash $D/inst/data/nodelux.db)
R=$(cp(){ return 1; }; export -f cp; nosql "1\nOther-Pass-1\nOther-Pass-1\n继续\n" --install-dir $D/inst)
check "备份失败：停下来，不改数据" '[[ $R == *数据库备份失败* && $(pwhash $D/inst/data/nodelux.db) == $H ]]' "$R"
fi
R=$(rp "5\n继续\n" --install-dir $D/inst)
R2=$(rp "4\n" --install-dir $D/inst)
check "5 关闭 2FA：动态码关、备用码和记住的浏览器清空" '[[ $R == *已关闭全部两步验证* && $R2 == *动态码\ 关闭* && $R2 == *备用码\ 0\ 个* && $R2 == *记住的浏览器\ 0\ 个* ]]' "$R2"
check "关掉 2FA 后直接用密码登录" '[[ $(login New-Pass-456 $ENTRY) == *'"'"'"success":true'"'"'* && $(login New-Pass-456 $ENTRY) != *requireTwoFactor\":true* ]]' "$(login New-Pass-456 $ENTRY)"
python3 - $D/inst/data/nodelux.db <<'PY'
import sqlite3,sys,json
c=sqlite3.connect(sys.argv[1]); c.execute("insert or replace into settings(k,v) values('security.http',?)",(json.dumps({"forceHttps":True}),)); c.commit()
PY
sleep 3.5
hc(){ curl -s -o /dev/null -w "%{http_code}" -H "Host: panel.example.com" $B/; }
check "准备：开着强制 HTTPS，用 http 地址打不开" '[[ $(hc) == 307 ]]' "$(hc)"
R=$(rp "6\n继续\n" --install-dir $D/inst); sleep 3.5
check "6 关闭强制 HTTPS：几秒后 http 地址又能打开" '[[ $R == *已关闭强制\ HTTPS* && $(hc) == 200 ]]' "$R $(hc)"
R=$(rp "3\n继续\n" --install-dir $D/inst)
check "3 恢复 /login：随机入口关掉，/login 能登录" '[[ $R == *恢复为\ /login* && $(login New-Pass-456) == *'"'"'"success":true'"'"'* ]]' "$R $(login New-Pass-456)"
if [ $SQ = 1 ]; then
for i in 0 1; do echo keep > $D/inst/nodelux.db.rescue-$(date -d "+$i sec" +%Y%m%d%H%M%S); done; R=$(rp "3\n继续\n" --install-dir $D/inst)
check "备份的位置已经有文件：换个名字，原来的文件不动" '[[ $R == *已备份数据库* && $(grep -lax keep $D/inst/nodelux.db.rescue-* | wc -l) == 2 ]]' "$R"
# 数据库或 -wal 被换成链接（另放一个目录试，不动正在跑的面板）
mkdir -p $D/inst2/data $D/away; cp $D/inst/nodelux-panel $D/inst2/; cp $D/inst/data/nodelux.db $D/away/real.db; H=$(sha256sum < $D/away/real.db)
ln -s $D/away/real.db $D/inst2/data/nodelux.db; R=$(rp "3\n继续\n" --install-dir $D/inst2)
rm -f $D/inst2/data/nodelux.db; cp $D/away/real.db $D/inst2/data/nodelux.db; ln -s /etc/hostname $D/inst2/data/nodelux.db-wal; R2=$(rp "3\n继续\n" --install-dir $D/inst2)
check "数据库是指向别处的链接：不复制，也不改" '[[ $R == *指向别处的链接* && $R2 == *指向别处的链接* && -z $(ls $D/inst2 | grep rescue) && $(sha256sum < $D/away/real.db) == "$H" && $(sha256sum < $D/inst2/data/nodelux.db) == "$H" ]]' "$R $R2"
fi
$D/inst/nodelux-panel login-path --data $D/inst/data random >/dev/null
R=$(rp "2\n\n继续\n" --install-dir $D/inst)
TMPPW=$(echo "$R" | grep -oE "临时密码：[A-Za-z0-9]+" | sed 's/临时密码：//')
check "2 不填密码：生成临时密码并恢复 /login" '[[ -n $TMPPW && $R == *恢复为\ /login* ]]' "$R"
R=$(login $TMPPW)
check "临时密码能在 /login 登录，且要求改密码" '[[ $R == *'"'"'"success":true'"'"'* && $R == *'"'"'"forceChangePassword":true'"'"'* ]]' "$R"
pkill -f "listen :18231"

echo "== 真浏览器把每一页都打开一遍"
if command -v google-chrome >/dev/null && command -v npm >/dev/null; then
  HERE=$(cd "$(dirname "$0")" && pwd); mkdir -p $D/pw; (cd $D/pw && npm init -y >/dev/null 2>&1; npm i -s playwright-core@1.49 >/dev/null 2>&1)
  R=$(NODE_PATH=$D/pw/node_modules node $HERE/ui-crawl/pages.js $DS $WS "$(cd $HERE/../web/docs/files && ls *.html | sed 's/\.html$//' | grep -vx 404 | paste -sd,)" 2>&1); echo "$R"
  check "没有报错、坏链接和打不开的图片，点链接过来内容一致，手机上不会被撑宽" '[[ $R == *全部正常* ]]' "见上面的「问题」"
else echo "  跳过：这台机器没有 Chrome"; fi


rm -rf $D
echo "结果：通过 $PASS，失败 $FAILN"
