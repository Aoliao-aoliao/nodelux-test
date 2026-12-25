#!/usr/bin/env bash
# 官网 + 一键安装端到端测试。
#   正式官网服务 :8092 只读检查；安装测试从假的 GitHub（check/fakegh.py，127.0.0.1:18110）下载，
#   装到 /opt/nodelux-e2e、端口 18108，测完全部卸载清理。
set -u
S=http://127.0.0.1:8092
T=http://127.0.0.1:18110
D=/tmp/nlx-site
IDIR=/opt/nodelux-e2e
SVC=/etc/systemd/system/nodelux-site.service
SU=$(grep -oE -- '--site-url [^ ]+' $SVC | cut -d' ' -f2)     # 官网对外地址
IH=${SU#https://}
ROOT=$(cd "$(dirname "$0")/.." && pwd); REL=/opt/nodelux-site/releases   # 仓库目录；这次编好的安装包
RAW=https://raw.githubusercontent.com/Aoliao-aoliao/nodelux/main; GH=https://github.com/Aoliao-aoliao/nodelux
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
BR="Mozilla/5.0 (X11; Linux x86_64) Chrome/130"
get()  { curl -s -A "$BR" "$@"; }
code() { curl -s -o /dev/null -w "%{http_code}" -A "$BR" "$@"; }
loc()  { curl -s -o /dev/null -w "%{http_code} %{redirect_url}" "$@"; }   # 跳转到哪
src()  { ( python3 $ROOT/scripts/check/fakegh.py --listen $1 --site-url http://$1 --releases $2 > $3 2>&1 & ); for i in $(seq 1 20); do curl -s http://$1/health | grep -q ok && break; sleep 0.3; done; }   # 起一个下载源：地址 安装包目录 日志
cleanup(){
  systemctl disable --now nodelux >/dev/null 2>&1; rm -rf /etc/systemd/system/nodelux.service /etc/systemd/system/nodelux.service.d /usr/local/bin/nodelux $IDIR
  systemctl daemon-reload
  kill $(pgrep -f "listen 127.0.0.1:1811[0]") 2>/dev/null; sleep 0.3
}
cleanup; rm -rf $D; mkdir -p $D
VER=$(J1 "d['stable']" < $REL/manifest.json); PK=$REL/$VER

echo "== 1 页面"
check "首页 / 全部功能两页都能打开，客户端页跳回首页" '[[ $(code $S/) == 200 && $(code $S/features) == 200 && $(code $S/client) == 302 ]]' ""
check "首页是网页不是脚本（浏览器访问）" '[[ $(get $S/) == *"<!DOCTYPE html>"* ]]' ""
check "老价格页 /pricing 跳到全部功能；不存在的页面 404" '[[ $(curl -s -o /dev/null -w "%{http_code} %{redirect_url}" -A "$BR" $S/pricing) == "301 $S/features" && $(code $S/nope) == 404 ]]' ""
check "页面用到的文件都在：路由地图数据、主题切换 10 张图" '[[ $(code $S/assets/route-map.FhsNPelo.js) == 200 && $(for m in dark light; do for i in 0 1 2 3 4; do code $S/img/th-$m-$i-800.webp; code $S/img/th-$m-$i.webp; done; done | grep -vc 200) == 0 ]]' ""
P=$(get $S/features)
check "官网没有价格和购买入口" '[[ $P == *全部功能* && $P != *立即购买* && $(get $S/) != *查看价格* ]]' ""
I=$(get $S/)
check "两页的安装命令都是 GitHub 上的脚本" '[[ $I == *"curl -fsSL --retry 5 $RAW/install.sh | bash"* && $P == *"curl -fsSL --retry 5 $RAW/install.sh | bash"* && $I$P != *"curl -fsSL $IH"* && $I$P != *"curl -fsSL nodelux.sh"* ]]' "$(grep -oE "curl -fsSL [^<\"]*" <<<"$I$P" | sort -u)"
W=$(cd $ROOT && grep -rnoE 'curl -fsSL (https://raw\.githubusercontent\.com/Aoliao-aoliao/|\$RAW/)[^ ]*' README.md install.sh install-native.sh scripts/reset-password.sh web/site/files)
check "README、官网、安装脚本里写给人看的命令都会自动再试" '[[ -z $W ]]' "$W"
check "canonical / 分享图地址换成我们的" '[[ $I == *"<link rel=\"canonical\" href=\"$SU/\">"* ]]' ""
IMG=$(echo "$I" | grep -o 'src="/img/[^"]*"' | head -1 | cut -d'"' -f2)
JS=$(echo "$I" | grep -o 'src="/assets/index\.astro[^"]*\.js"' | head -1 | cut -d'"' -f2)
check "图片、脚本能加载" '[[ -n $JS && $(code $S$IMG) == 200 && $(code $S$JS) == 200 ]]' "$IMG $JS"
check "大文件支持分段加载" '[[ $(curl -s -o /dev/null -w "%{http_code}" -H "Range: bytes=0-99" $S/img/home-v2.webp) == 206 ]]' ""

echo "== 2 安装脚本与安装包"
check "以前的命令照样能用：curl 访问根路径、/install.sh 都转到 GitHub 上的脚本" '[[ $(loc $S) == "302 $RAW/install.sh" && $(loc $S/install.sh) == "302 $RAW/install.sh" ]]' "$(loc $S) $(loc $S/install.sh)"
check "直装版、救援脚本的老地址也转过去" '[[ $(loc $S/install-native.sh) == "302 $RAW/install-native.sh" && $(loc $S/scripts/reset-password.sh) == "302 $RAW/scripts/reset-password.sh" ]]' "$(loc $S/install-native.sh) $(loc $S/scripts/reset-password.sh)"
SC=$(cat $ROOT/install.sh); SN=$(cat $ROOT/install-native.sh)
check "install.sh 是 Docker 版，install-native.sh 是直装版" '[[ $SC == "#!/usr/bin/env bash"* && $SC == *"Docker 版"* && $SN == "#!/usr/bin/env bash"* && $SN == *"直装版"* ]]' "${SC:0:200}"
check "脚本里的下载地址都是 GitHub 的，不经过官网" '[[ $SC == *"RAW=\"$RAW\""* && $SC == *"GH=\"$GH\""* && $SN == *"RAW=\"$RAW\""* && $SN == *"GH=\"$GH\""* && -z $(grep -nE "__SITE|cccw\.xyz" $ROOT/install.sh $ROOT/install-native.sh $ROOT/scripts/reset-password.sh) ]]' "$(grep -nE "__SITE|cccw\.xyz" $ROOT/install.sh $ROOT/install-native.sh $ROOT/scripts/reset-password.sh | head -5)"
check "有这次编好的安装包" '[[ -n $VER && -d $PK ]]' "$(ls $REL)"
for a in amd64 arm64; do
  F=nodelux-$VER-linux-$a.tar.gz
  check "$a 安装包和校验值一致，里面有面板和探针" '[[ $(sha256sum $PK/$F | cut -d" " -f1) == $(cut -d" " -f1 $PK/$F.sha256) && $(tar tzf $PK/$F | grep -cxE "nodelux-panel|agents/nodelux-agent-linux-amd64") == 2 ]]' ""
  check "$a 安装包的老地址转到 GitHub" '[[ $(loc $S/releases/$VER/$F) == "302 $GH/releases/download/v$VER/$F" && $(loc $S/releases/$VER/$F.sha256) == "302 $GH/releases/download/v$VER/$F.sha256" ]]' "$(loc $S/releases/$VER/$F)"
done
check "安装包里的面板是对应架构" '[[ $(tar xzf $PK/nodelux-$VER-linux-arm64.tar.gz -O nodelux-panel | head -c 20 | od -An -tx1 | tr -d " \n") == 7f454c4602010100* ]]' ""
check "不能列目录、不能跳出目录，版本清单不再放在官网" '[[ $(code $S/releases/) == 404 && $(code $S/releases/$VER/) == 404 && $(code $S/releases/manifest.json) == 404 && $(curl -s -o /dev/null -w "%{http_code}" --path-as-is $S/releases/../../../etc/passwd) == 404 ]]' ""

echo "== 3 一键安装（真装一遍）"
src 127.0.0.1:18110 $REL $D/site.log
check "参数不对直接报错，不动系统" '[[ $(curl -s $T | bash -s -- --port=abc 2>&1) == *端口要是数字* && ! -e $IDIR ]]' ""
OUT=$(curl -fsSL $T/install-native.sh | bash -s -- --port=18108 --install-dir=$IDIR 2>&1)
check "安装成功，给出首次登录码" '[[ $OUT == *安装完成* && $OUT == *首次登录码* ]]' "$OUT"
check "服务在跑；没加 --ip 只监听本机" '[[ $(systemctl is-active nodelux) == active && $(curl -s http://127.0.0.1:18108/health) == *ok* && $(ss -ltn | grep ":18108 " | awk "{print \$4}") == 127.0.0.1:18108 ]]' "$(ss -ltn | grep 18108)"
check "探针安装包放进了数据目录，nodelux 命令可用" '[[ $(ls $IDIR/data/agents | wc -l) -ge 7 && $(nodelux login --data $IDIR/data 2>&1) == *登录码* ]]' ""
check "nlx 命令可用：nlx login 给登录码，nlx status 显示服务" '[[ -x /usr/local/bin/nlx && $(nlx login 2>&1) == *登录码* && $(nlx status 2>&1) == *nodelux* && $(nlx help 2>&1) == *reset-password* ]]' "$(nlx login 2>&1 | head -2)"
echo "e2e-$RANDOM$RANDOM" > $IDIR/data/e2e-mark; INST=$(cat $IDIR/data/e2e-mark)   # 数据保留的记号
U=/etc/systemd/system/nodelux.service
nat() { curl -fsSL $T/install-native.sh | bash -s -- "$@" 2>&1; }
up()  { for i in $(seq 1 20); do curl -fs http://127.0.0.1:$1/health | grep -q ok && return 0; sleep 0.5; done; return 1; }
OUT=$(nat)
check "再次安装（不带参数）按升级处理，原来的目录、设置和数据不动；还没设密码，照样给登录码" '[[ $OUT == *"已经安装在 $IDIR"* && $(grep -c "$IDIR" $U) -ge 1 && $OUT == *已升级* && $OUT == *首次登录码* && $(cat $IDIR/data/e2e-mark) == $INST && $(grep -c "127.0.0.1:18108" $U) == 1 ]]' "$OUT"
OUT=$(nat --ip --port=18109)
check "再次运行时写了 --ip、--port：监听地址跟着改" '[[ $OUT == *"监听地址已改为 :18109"* && $(grep -c -- "--listen :18109 " $U) == 1 ]] && up 18109' "$OUT"
OUT=$(nat --no-ip --port=18108 --force)
check "再改回只监听本机 18108" '[[ $(grep -c -- "--listen 127.0.0.1:18108 " $U) == 1 ]] && up 18108' "$OUT"
OUT=$(nlx ip on; nlx ip)
check "nlx ip on / off" '[[ $OUT == *设置已生效* && $OUT == *已允许（端口\ 18108）* && $(grep -c -- "--listen :18108 " $U) == 1 && $(nlx ip off) == *设置已生效* && $(nlx ip) == *只允许本机* ]] && up 18108' "$OUT"
OUT=$(nat --install-dir=/opt/nodelux-e2e2 --port=18109)
check "想装第二套：直接拒绝，原来那套不动" '[[ $OUT == *只能装一套* && $(grep -c -- "--listen 127.0.0.1:18108 " $U) == 1 && ! -e /opt/nodelux-e2e2 ]]' "$OUT"

R=0; for i in 1 2 3 4 5 6 7 8; do nlx restart >/dev/null 2>&1 || R=$i; done; check "连着重启 8 次也不会被系统拒绝" '[[ $R == 0 ]] && up 18108' "第 $R 次失败"

echo "== 3.5 失败自动换回"
mkdir -p $D/bad/releases/9.9.8 $D/bad/pkg/agents; printf '#!/bin/sh\nexit 1\n' > $D/bad/pkg/nodelux-panel; chmod 755 $D/bad/pkg/nodelux-panel; echo x > $D/bad/pkg/agents/e2e-new
BA=$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/'); BF=nodelux-9.9.8-linux-$BA.tar.gz
tar czf $D/bad/releases/9.9.8/$BF -C $D/bad/pkg nodelux-panel agents; (cd $D/bad/releases/9.9.8 && sha256sum $BF > $BF.sha256)
src 127.0.0.1:18112 $D/bad/releases $D/bad.log
OUT=$(curl -fsSL http://127.0.0.1:18112/install-native.sh | bash -s -- --update --image-tag=9.9.8 2>&1)
check "新版本起不来：自动换回原来的程序，数据还在" '[[ $OUT == *已换回原来的版本* && $(curl -s http://127.0.0.1:18108/health) == *ok* && $(cat $IDIR/data/e2e-mark) == $INST && ! -e $IDIR/.prev ]]' "$OUT"
pkill -f "listen 127.0.0.1:18112" 2>/dev/null
( python3 -m http.server 18113 --bind 127.0.0.1 --directory $D >/dev/null 2>&1 & ); sleep 0.5
OUT=$(nat --port=18113)
check "改到被占用的端口：换回原来的端口，面板照常运行" '[[ $OUT == *已换回原来的版本* && $(grep -c -- "--listen 127.0.0.1:18108 " $U) == 1 ]] && up 18108' "$OUT"
pkill -f "http.server 18113" 2>/dev/null
PID=$(systemctl show -p MainPID --value nodelux)
OUT=$(cp(){ return 1; }; export -f cp; nat --update)
check "磁盘满、备份不了：不动正在跑的面板" '[[ $OUT == *备份原来的程序失败* && $PID -gt 0 && $(systemctl show -p MainPID --value nodelux) == $PID && -z $(ls -d $IDIR/.prev $IDIR/.new.* 2>/dev/null) ]]' "$OUT"
OUT=$(ln(){ return 1; }; export -f ln; nat --update)
check "替换到一半出错：换回原来的版本并重新启动" '[[ $OUT == *换回原来的版本* && -z $(ls -d $IDIR/.prev $IDIR/.new.* 2>/dev/null) && $(systemctl is-active nodelux) == active ]] && up 18108' "$OUT"
pkill -f "listen 127.0.0.1:18110"; sleep 0.5; OUT=$(nlx update 2>&1); RC=$?; src 127.0.0.1:18110 $REL $D/site.log
check "连不上下载源：写明没有下载到安装脚本、返回失败，面板照常运行" '[[ $RC != 0 && $OUT == *没有下载到安装脚本* && $OUT != *已升级* && $(systemctl is-active nodelux) == active ]] && up 18108' "返回 $RC $OUT"

echo "== 4 卸载"
OUT=$(curl -fsSL $T/install-native.sh | bash -s -- --uninstall 2>&1)
check "卸载：服务和命令删掉，数据保留" '[[ $OUT == *已卸载* && $(systemctl is-active nodelux) != active && ! -e /usr/local/bin/nodelux && ! -e /usr/local/bin/nlx && -e $IDIR/data/e2e-mark ]]' "$OUT"
check "没装过的情况下 --update 会提示先安装" '[[ $(curl -fsSL $T/install-native.sh | bash -s -- --update --install-dir=/opt/none-e2e 2>&1) == *去掉\ --update* ]]' ""

cleanup; rm -rf $D
echo "结果：通过 $PASS，失败 $FAILN"
