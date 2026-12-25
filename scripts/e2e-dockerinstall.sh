#!/usr/bin/env bash
# Docker 版一键安装端到端测试：用仓库里的 install.sh 真装一遍（端口 18120，目录 /opt/nodelux-dk-e2e），测完全部清理。
# Docker 平时关着（省内存）：没运行就临时启动，测完关回去。
set -u
# 本机起一个假的 GitHub，安装脚本和镜像都从这里下载
FAKE="$(cd "$(dirname "$0")" && pwd)/check/fakegh.py"
SU=http://127.0.0.1:18111
src() { ( python3 "$FAKE" --listen 127.0.0.1:18111 --site-url $SU --releases /opt/nodelux-site/releases > /tmp/nlx-dki-site.log 2>&1 & ); for i in $(seq 1 20); do curl -s $SU/health | grep -q ok && break; sleep 0.3; done; }
src
T=$SU/install.sh
IDIR=/opt/nodelux-dk-e2e
P=18120
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
inst() { curl -fsSL $T | bash -s -- "$@" 2>&1; }
bind() { docker port nodelux 8080 2>/dev/null | head -1; }
was=$(systemctl is-active docker 2>/dev/null || true)
wasen=$(systemctl is-enabled docker 2>/dev/null || true)

cleanup() {
  [ -f /usr/local/bin/nlx ] && grep -q "$IDIR" /usr/local/bin/nlx && nlx uninstall --purge-data --yes >/dev/null 2>&1
  docker compose -p nodelux --project-directory $IDIR down >/dev/null 2>&1
  rm -rf $IDIR; rm -f /usr/local/bin/nlx /etc/systemd/system/nodelux-update.*
}
[ -f /usr/local/bin/nlx ] && ! grep -q "$IDIR" /usr/local/bin/nlx && { echo "这台机器装着别的 nlx，跳过测试"; exit 1; }
cleanup

echo "== 1 安装"
half() { # 脚本名：只给前面百分之几，看会不会执行
  local s; s=$(curl -fsSL $SU/$1; echo x); s=${s%x}
  for k in 10 25 40 55 70 85 99; do printf '%s' "${s:0:$((${#s} * k / 100))}" | bash -s -- --port=$P --install-dir=$IDIR 2>&1; echo "返回 $?"; done
}
OUT=$(half install.sh; half install-native.sh)
check "两个安装脚本只下载到一半：一句都不执行，什么都没留下" '[[ $(grep -cx "返回 2" <<<"$OUT") == 14 && -z $(grep -vE "^bash: |^返回 2$" <<<"$OUT") && ! -e $IDIR && ! -e /usr/local/bin/nlx ]]' "$OUT"
CMD=$(grep -oE 'curl -fsSL [^|]*/install\.sh \| bash' "$(dirname "$0")/../web/site/files/index.html" | head -1 | sed "s#https://raw.githubusercontent.com/Aoliao-aoliao/nodelux/main#$SU#")
touch /opt/nodelux-site/releases/flaky   # 放着它，每个地址第一次来都回 503
OUT=$(bash -c "${CMD:-false} -s -- --port=$P --install-dir=$IDIR" 2>&1); rm -f /opt/nodelux-site/releases/flaky
check "照官网的命令安装，GitHub 第一次回 503 会自己再试" '[[ $CMD == *"$SU/install.sh"* && $(grep -c "GET /install.sh .* 503" /tmp/nlx-dki-site.log) == 1 && $OUT == *安装完成* ]]' "$CMD ---- $OUT"
check "安装成功：自动拉起 Docker、下载并导入镜像，给出首次登录码" '[[ $OUT == *安装完成* && $OUT == *登录码* ]]' "$OUT"
VER=$(curl -s $SU/releases/manifest.json | python3 -c "import json,sys;print(json.load(sys.stdin)['stable'])")
check "容器在跑，镜像是当前稳定版" '[[ $(docker inspect -f "{{.State.Status}} {{.Config.Image}}" nodelux) == "running nodelux/nodelux:$VER" ]]' "$(docker ps -a)"
check "没加 --ip 只允许本机访问" '[[ $(bind) == 127.0.0.1:$P && $(curl -s http://127.0.0.1:$P/health) == *ok* ]]' "$(bind)"
check "compose 文件在安装目录，数据目录挂进容器、归容器用户" '[[ -f $IDIR/docker-compose.yml && $(stat -c %u $IDIR/data) == 10001 && -f $IDIR/data/nodelux.db ]]' "$(ls -la $IDIR $IDIR/data)"
check "容器以非 root 运行，时区设为上海" '[[ $(docker exec nodelux id -u) == 10001 && $(docker exec nodelux printenv TZ) == Asia/Shanghai ]]' ""
check "探针安装包同步到数据目录" '[[ $(ls $IDIR/data/agents | wc -l) -ge 7 ]]' ""
check "nlx 命令：status / login / version" '[[ $(nlx status) == *运行正常* && $(nlx status) == *只允许本机* && $(nlx login) == *登录码* && $(nlx version) == $VER ]]' "$(nlx status)"
echo "e2e-$RANDOM$RANDOM" > $IDIR/data/e2e-mark; INST=$(cat $IDIR/data/e2e-mark)   # 数据保留的记号

echo "== 2 管理"
OUT=$(nlx ip on)
check "nlx ip on：允许 IP 访问" '[[ $OUT == *设置已生效* && $(bind) == 0.0.0.0:$P && $(nlx ip) == *已允许* ]]' "$OUT $(bind)"
nlx ip off >/dev/null
check "nlx ip off：回到只允许本机" '[[ $(bind) == 127.0.0.1:$P ]]' "$(bind)"
printf 'services:\n  nodelux:\n    environment:\n      NLX_E2E_MARK: "keep-me"\n' > $IDIR/docker-compose.override.yml
OUT=$(inst)
check "再次运行安装（不带参数）按升级处理：目录、端口、数据都不变；还没设密码，照样给登录码" '[[ $OUT == *"已经安装在 $IDIR"* && $OUT == *设置已生效* && $OUT == *登录码* && $(cat $IDIR/data/e2e-mark) == $INST && $(bind) == 127.0.0.1:$P ]]' "$OUT"
check "自定义的 docker-compose.override.yml 更新后保留并生效" '[[ -f $IDIR/docker-compose.override.yml && $(docker exec nodelux printenv NLX_E2E_MARK) == keep-me ]]' ""
touch $IDIR/data/e2e-root; chown 0:0 $IDIR/data/e2e-root
OUT=$(inst --force)
check "重新运行安装：data 里属于 root 的文件改成容器用户的；--force 能用" '[[ $OUT == *设置已生效* && $(stat -c %u $IDIR/data/e2e-root) == 10001 ]]' "$OUT"
OUT=$(nlx update --port=18111)   # 18111 被上面的下载源占着
check "改到被占用的端口：换回原来的设置，面板照常运行" '[[ $OUT == *已换回原来的设置* && $(bind) == 127.0.0.1:$P && $(curl -s http://127.0.0.1:$P/health) == *ok* && $(grep -c "SAVED_PORT=$P" $IDIR/.nodelux.env) == 1 && ! -e $IDIR/docker-compose.yml.prev ]]' "$OUT"
OUT=$(inst --install-dir=$IDIR-2 --port=18121); OUT2=$(inst --uninstall --install-dir=$IDIR-2)
check "想装第二套、卸载时写错目录：直接拒绝，原来那套不动" '[[ $OUT == *只能装一套* && $OUT2 == *只能装一套* && $(bind) == 127.0.0.1:$P && -x /usr/local/bin/nlx && ! -e $IDIR-2 ]]' "$OUT $OUT2"
mkdir -p $IDIR-2; printf 'services:\n  web:\n    image: nginx\n' > $IDIR-2/docker-compose.yml; SUM=$(md5sum < $IDIR-2/docker-compose.yml)
OUT=$(inst --install-dir=$IDIR-2); OUT2=$(inst --uninstall --purge-data --yes --install-dir=$IDIR-2)
check "目录里是别的项目的 docker-compose.yml：不覆盖、不删除" '[[ $OUT == *别的项目* && $OUT2 == *别的项目* && $(md5sum < $IDIR-2/docker-compose.yml) == $SUM ]]' "$OUT $OUT2"
rm -rf $IDIR-2
OUT=$(nlx auto-update on)
check "nlx auto-update on：每天自动检查新版本" '[[ $(systemctl is-active nodelux-update.timer) == active && $(nlx status) == *自动更新：已开启* ]]' "$OUT"
sed -i "s/^SAVED_PIN=.*/SAVED_PIN=$VER/" $IDIR/.nodelux.env; OUT=$(nlx status; nlx auto-update); sed -i "s/^SAVED_PIN=.*/SAVED_PIN=/" $IDIR/.nodelux.env
check "固定了版本号：写明自动更新已暂停、怎么恢复" '[[ $OUT == *"自动更新：已暂停，固定在 $VER"* && $OUT != *自动更新：已开启* ]]' "$OUT"
OUT=$(curl -fsSL $T | bash -s -- --update --auto --install-dir=$IDIR 2>&1)
check "自动更新：已是最新版本时什么都不做" '[[ $OUT == *已是最新版本* ]]' "$OUT"
nlx auto-update off >/dev/null
check "nlx auto-update off：关掉" '[[ ! -f /etc/systemd/system/nodelux-update.timer ]]' ""
OUT=$(inst --update --image-tag=9.9.9)
check "指定不存在的版本 → 下载失败，原来的面板照常运行" '[[ $OUT == *下载失败* && $(curl -s http://127.0.0.1:$P/health) == *ok* && $(nlx version) == $VER ]]' "$OUT"
pkill -f "listen 127.0.0.1:18111"; sleep 0.5; OUT=$(nlx update 2>&1); RC=$?; src
check "连不上下载源：写明没有下载到安装脚本、返回失败，面板照常运行" '[[ $RC != 0 && $OUT == *没有下载到安装脚本* && $OUT != *已升级* && $(curl -s http://127.0.0.1:$P/health) == *ok* && $(nlx version) == $VER ]]' "返回 $RC $OUT"
check "参数检查：端口、目录、版本" '[[ $(inst --port=abc) == *端口要是数字* && $(inst --install-dir=/etc) == *系统目录* && $(inst --image-tag=latest) == *镜像版本只能是* ]]' ""
check "--native 转到直装版脚本" '[[ $(curl -fsSL $T | bash -s -- --native --help 2>&1) == *install-native.sh* ]]' ""
docker restart nodelux >/dev/null; sleep 3
for i in $(seq 1 20); do curl -fs http://127.0.0.1:$P/health >/dev/null && break; sleep 1; done
check "容器重启后数据保留" '[[ $(cat $IDIR/data/e2e-mark) == $INST && $(docker exec nodelux cat /data/e2e-mark) == $INST ]]' ""

echo "== 2.5 升级前备份、失败自动换回"
PB=$IDIR/data/backups/protection
docker stop nodelux >/dev/null
sqlite3 $IDIR/data/nodelux.db "UPDATE settings SET v='\"0.0.9\"' WHERE k='app.version'"; chown -R 10001:10001 $IDIR/data
docker start nodelux >/dev/null
for i in $(seq 1 30); do curl -fs http://127.0.0.1:$P/health >/dev/null && break; sleep 1; done
check "版本变了：启动时先备份数据库，同版本重启不重复备份" '[[ $(ls $PB/pre-upgrade-*.db.gz | wc -l) == 1 && $(docker restart nodelux >/dev/null; sleep 4; ls $PB/pre-upgrade-*.db.gz | wc -l) == 1 ]]' "$(ls -la $PB) $(docker logs --tail 10 nodelux 2>&1)"
printf 'FROM nodelux/nodelux:%s\nENTRYPOINT ["false"]\n' "$VER" | docker build -q -t nodelux/nodelux:9.9.8 - >/dev/null
S0=$SECONDS; OUT=$(nlx update --image-tag=9.9.8 2>&1); S1=$((SECONDS-S0))
check "新版本起不来：自动换回原来的版本，数据还在，不用等很久" '[[ $OUT == *"已换回原来的 $VER"* && $(nlx version) == $VER && $(curl -s http://127.0.0.1:$P/health) == *ok* && $(cat $IDIR/data/e2e-mark) == $INST && $S1 -lt 120 && ! -e $IDIR/docker-compose.yml.prev && $(grep -c 9.9.8 $IDIR/.nodelux.env) == 0 ]]' "$S1 秒 $OUT"
docker rmi -f nodelux/nodelux:9.9.8 >/dev/null 2>&1

echo "== 3 卸载"
OUT=$(nlx uninstall)
check "卸载：容器和 nlx 命令删掉，数据保留" '[[ $OUT == *已卸载* && -z $(docker ps -aq -f name=^nodelux$) && ! -e /usr/local/bin/nlx && -f $IDIR/data/e2e-mark ]]' "$OUT"
OUT=$(inst --install-dir=$IDIR --port=$P)
check "重新安装到原目录：按升级处理，用回原来的数据" '[[ $OUT == *数据保留* && $(cat $IDIR/data/e2e-mark) == $INST && $(curl -s http://127.0.0.1:$P/health) == *ok* && -x /usr/local/bin/nlx ]]' "$OUT"
OUT=$(echo no | nlx uninstall --purge-data 2>&1)
check "删除全部数据要确认（非交互时提示加 --yes）" '[[ $OUT == *--yes* || $OUT == *已取消* ]] && [[ -d $IDIR/data ]]' "$OUT"
OUT=$(inst --uninstall --purge-data --yes --install-dir=$IDIR)
check "--purge-data --yes：数据和镜像一起删除" '[[ $OUT == *删除全部数据* && ! -e $IDIR && -z $(docker images nodelux/nodelux -q) ]]' "$OUT"

cleanup
pkill -f "listen 127.0.0.1:18111" 2>/dev/null
[ "$was" = active ] || systemctl stop docker docker.socket >/dev/null 2>&1
[ "$wasen" = enabled ] || systemctl disable docker docker.socket >/dev/null 2>&1   # 安装脚本会设成开机启动，测试机按原样改回
check "测试前 Docker 是关着的，测完关回去（含开机启动）" '[[ $was == active || ( $(systemctl is-active docker) != active && $(systemctl is-enabled docker) != enabled ) ]]' ""
echo
echo "结果：通过 $PASS，失败 $FAILN"
[[ $FAILN == 0 ]]
