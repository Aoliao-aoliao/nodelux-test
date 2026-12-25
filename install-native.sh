#!/usr/bin/env bash
# Nodelux 一键安装（直装版，systemd 管理，不用 Docker；Docker 版是 install.sh）
#   安装：curl -fsSL --retry 5 https://raw.githubusercontent.com/Aoliao-aoliao/nodelux/main/install-native.sh | bash
#   带参数：curl -fsSL --retry 5 https://raw.githubusercontent.com/Aoliao-aoliao/nodelux/main/install-native.sh | bash -s -- --port=5555 --ip
#   升级：curl -fsSL --retry 5 https://raw.githubusercontent.com/Aoliao-aoliao/nodelux/main/install-native.sh | bash -s -- --update
#   卸载：curl -fsSL --retry 5 https://raw.githubusercontent.com/Aoliao-aoliao/nodelux/main/install-native.sh | bash -s -- --uninstall   （数据保留，彻底删除需手动 rm -rf 安装目录）
# 参数：
#   --port=端口            面板端口，默认 5555（已经装过的，写了 --port、--ip 才改）
#   --ip / --no-ip         允许 / 禁止直接用 IP:端口 访问（默认只监听本机，需配合 Nginx / Caddy 反向代理绑定域名）
#   --install-dir=目录      安装目录，默认 /opt/nodelux
#   --image-tag=stable|dev  版本通道，默认 stable
#   --update / --uninstall
#   --enable-watchtower    Docker 版自动更新用；直装版忽略，升级请用 --update
set -euo pipefail
{ # 整个脚本读完才开始执行：下载到一半断了，什么都不会做

RAW="https://raw.githubusercontent.com/Aoliao-aoliao/nodelux/main"   # 脚本从这里下载
GH="https://github.com/Aoliao-aoliao/nodelux"   # 安装包从这里下载
API="https://api.github.com/repos/Aoliao-aoliao/nodelux"
SERVICE=nodelux
TAG=stable
PORT=5555
DIR=/opt/nodelux
MODE=install
IPACCESS=""
ARG_PORT=""
DIRSET=0
WATCHTOWER=0

red()   { printf '\033[31m%s\033[0m\n' "$*"; }
green() { printf '\033[32m%s\033[0m\n' "$*"; }
info()  { printf '%s\n' "$*"; }
die()   { red "错误：$*"; exit 1; }
fetch() { # 下载：GitHub 偶尔回 503，隔一两秒自动再试，最后还是不行才说原因；根本连不上的不反复等。nlx 里也用它
  local e r=0
  { e="$(curl -fsSL --connect-timeout 15 --retry 4 --retry-max-time 15 "$@" 2>&1 >&3)" || r=$?; } 3>&1
  [ $r = 0 ] || printf '%s\n' "$e" | tail -n 1 >&2
  return $r
}
latest() { # 最新版本号：stable 是 GitHub 上标着 Latest 的那个，dev 是最新发布的一个（包括预发布）
  local u
  if [ "$1" = dev ]; then fetch "$API/releases?per_page=1" | tr ',' '\n' | sed -n 's/.*"tag_name": *"v\([^"]*\)".*/\1/p' | head -1
  else u="$(fetch -I -o /dev/null -w '%{url_effective}' "$GH/releases/latest")"; case "$u" in */tag/v*) echo "${u##*/tag/v}" ;; esac; fi
}

# 系统防火墙（ufw、firewalld）开着、还没放行端口 $1 时，写出放行它的命令。nlx 里也要用，所以放在变量里
FW_FN='fw() {
  local s c=""; s="$(LC_ALL=C ufw status 2>/dev/null || true)"
  if [[ $s == "Status: active"* ]]; then grep -qE "^$1(/tcp)? +ALLOW" <<<"$s" || c="ufw allow $1/tcp"
  elif firewall-cmd --state >/dev/null 2>&1; then firewall-cmd --query-port="$1/tcp" >/dev/null 2>&1 || c="firewall-cmd --permanent --add-port=$1/tcp && firewall-cmd --reload"; fi
  [ -z "$c" ] || echo "这台机器开着系统防火墙，要先运行这条命令放行，才能从外面打开：$c"
}'
eval "$FW_FN"

for a in "$@"; do
  case "$a" in
    --image-tag=*)   TAG="${a#*=}" ;;
    --port=*)        PORT="${a#*=}"; ARG_PORT="$PORT" ;;
    --install-dir=*) DIR="${a#*=}"; DIRSET=1 ;;
    --update)        MODE=update ;;
    --uninstall)     MODE=uninstall ;;
    --ip)            IPACCESS=1 ;;
    --no-ip)         IPACCESS=0 ;;
    --force)         ;;  # 重新运行安装本来就会保留数据；兼容文档里的写法
    --enable-watchtower) WATCHTOWER=1 ;;
    -h|--help)       info "参数说明见：$RAW/install-native.sh"; exit 0 ;;
    *) die "不认识的参数：$a" ;;
  esac
done

[ "$(id -u)" = 0 ] || die "请用 root 运行（或在命令前加 sudo）"
[ "$(uname -s)" = Linux ] || die "只支持 Linux"
command -v systemctl >/dev/null 2>&1 || die "需要 systemd"
case "$PORT" in ''|*[!0-9]*) die "端口要是数字" ;; esac
[ "$PORT" -ge 1 ] && [ "$PORT" -le 65535 ] || die "端口要在 1–65535 之间"
case "$DIR" in /*) ;; *) die "安装目录要是 / 开头的绝对路径" ;; esac
case "$DIR" in /|/bin|/boot|/dev|/etc|/home|/lib|/proc|/root|/sbin|/sys|/usr|/var) die "不能装到系统目录 $DIR" ;; esac
case "$TAG" in stable|dev|[0-9]*) ;; *) die "版本通道只能是 stable、dev 或具体版本号" ;; esac
UNIT=/etc/systemd/system/$SERVICE.service

# 已经装过（服务存在且程序还在）：沿用原来的安装目录和端口设置，按升级处理
if [ -f "$UNIT" ]; then
  OLD="$(sed -n 's#^ExecStart=\(.*\)/nodelux-panel .*#\1#p' "$UNIT" | head -1)"
  if [ -n "$OLD" ] && [ -x "$OLD/nodelux-panel" ]; then
    [ "$DIRSET" = 0 ] || [ "${DIR%/}" = "$OLD" ] || die "同一台机器只能装一套，已经装在 $OLD 了（去掉 --install-dir 就是操作那一套）"
    [ "$MODE" = install ] && info "检测到已经安装在 $OLD，按升级处理（数据和设置保留）。"
    [ "$MODE" = uninstall ] || MODE=update
    DIR="$OLD"
  fi
fi

# 装的是 Docker 版：停下，免得两套抢同一个端口和 nlx 命令
if [ "$MODE" != uninstall ] && [ ! -f "$UNIT" ]; then
  for f in /usr/local/bin/nlx /usr/local/bin/nodelux /usr/local/bin/nodelux-ctl; do
    grep -q "管理命令（Docker 版" "$f" 2>/dev/null || continue
    OLD="$(sed -n 's/^DIR="\(.*\)"$/\1/p' "$f" | head -1)"
    [ ! -f "$OLD/docker-compose.yml" ] || die "这台机器已用 Docker 版安装（$OLD）。升级运行 $(basename "$f") update；想换成直装版，先运行 $(basename "$f") uninstall（数据保留）"
  done
fi

if [ "$MODE" = uninstall ]; then
  systemctl disable --now "$SERVICE" >/dev/null 2>&1 || true
  rm -f "$UNIT" /usr/local/bin/nodelux
  grep -q "Nodelux 管理命令" /usr/local/bin/nlx 2>/dev/null && rm -f /usr/local/bin/nlx
  [ ! -L /usr/bin/nlx ] || [ -e /usr/bin/nlx ] || rm -f /usr/bin/nlx   # 链到上面那个 nlx 的：断了就删
  systemctl daemon-reload
  green "已卸载。数据还在 $DIR/data；确定不要了再执行：rm -rf $DIR"
  exit 0
fi

case "$(uname -m)" in
  x86_64|amd64)  ARCH=amd64 ;;
  aarch64|arm64) ARCH=arm64 ;;
  *) die "暂不支持这个 CPU 架构：$(uname -m)（支持 x86_64、arm64）" ;;
esac
command -v curl >/dev/null 2>&1 || die "需要 curl"
pkg() { # 自动装一个系统软件包：$1 是 Debian、Ubuntu 上的名字，$2 是 CentOS 这类系统上的；没装上不在这里报错
  command -v apt-get >/dev/null 2>&1 || command -v dnf >/dev/null 2>&1 || command -v yum >/dev/null 2>&1 || return 0
  info "正在从系统软件源安装 $2（软件源慢的要等几分钟）…"   # 不写的话，慢的时候看着像卡死了
  if command -v apt-get >/dev/null 2>&1; then apt-get install -y -qq "$1" || { apt-get update -qq && apt-get install -y -qq "$1"; }
  elif command -v dnf >/dev/null 2>&1; then dnf install -y -q "$2" || dnf install -y -q "$2"   # 软件源偶尔一时连不上，再试一次
  elif command -v yum >/dev/null 2>&1; then yum install -y -q "$2" || yum install -y -q "$2"
  fi </dev/null >/dev/null 2>&1 || true   # </dev/null：脚本是从管道读进来的，不能让包管理器把后面的内容吃掉
}
command -v tar  >/dev/null 2>&1 || pkg tar tar   # openEuler、龙蜥 23 的官方镜像里都没有
command -v tar  >/dev/null 2>&1 || die "需要 tar，自动安装没成功。先自己装上（比如 dnf install -y tar），再运行一次"
command -v sha256sum >/dev/null 2>&1 || die "需要 sha256sum（coreutils）"
# 第三方插件的运行环境（Node.js）要用 libatomic，精简系统默认没有；装不上不影响面板本身
ldconfig -p 2>/dev/null | grep -q 'libatomic\.so\.1' || pkg libatomic1 libatomic

[ "$MODE" = update ] && [ ! -x "$DIR/nodelux-panel" ] && die "没有在 $DIR 找到已安装的面板，去掉 --update 重新安装"
[ -f "$UNIT" ] || MODE=install   # 卸载过、程序还在：重新装上服务

VER="$TAG"
case "$TAG" in stable|dev)
  VER="$(latest "$TAG" || true)"
  [ -n "$VER" ] || die "获取最新版本号失败：连不上 GitHub，稍后再试"
esac
case "$VER" in *[!0-9A-Za-z.-]*) die "版本号异常：$VER" ;; esac
FILE="nodelux-$VER-linux-$ARCH.tar.gz"
# 在安装目录里下载、解压，备份也先做好，最后才停面板替换：磁盘不够、下载不完整都不影响正在跑的面板
mkdir -p "$DIR/data/agents"
chmod 700 "$DIR/data"
PREV="$DIR/.prev"; rm -rf "$PREV" "$DIR"/.new.*
TMP="$(mktemp -d "$DIR/.new.XXXXXX")"
SWAP=0
back() { # 换回原来的程序和服务设置，重新启动
  SWAP=0
  systemctl stop "$SERVICE" >/dev/null 2>&1 || true
  mv -f "$PREV/nodelux-panel" "$DIR/nodelux-panel" || true
  mv -f "$PREV"/agents/* "$DIR/data/agents/" 2>/dev/null || true
  if [ -f "$PREV/unit" ]; then cp -f "$PREV/unit" "$UNIT" || true; fi
  rm -rf "$PREV"
  systemctl daemon-reload || true
  systemctl reset-failed "$SERVICE" >/dev/null 2>&1 || true
  systemctl restart "$SERVICE" || true
}
trap 'if [ "$SWAP" = 1 ]; then red "中途出错，换回原来的版本"; back; fi; rm -rf "$TMP"' EXIT
info "下载 $VER（$ARCH）…"
curl -fSL --connect-timeout 15 --retry 3 --progress-bar -o "$TMP/$FILE" "$GH/releases/download/v$VER/$FILE" || die "下载失败（连不上 GitHub、没有这个版本，或者磁盘空间不足）"
fetch -o "$TMP/$FILE.sha256" "$GH/releases/download/v$VER/$FILE.sha256" || die "下载校验文件失败"
( cd "$TMP" && echo "$(cut -d' ' -f1 "$FILE.sha256")  $FILE" | sha256sum -c - >/dev/null 2>&1 ) || die "文件校验不通过，可能下载不完整，请重试"
tar xzf "$TMP/$FILE" -C "$TMP" || die "解压失败，可能是磁盘空间不足"
[ -x "$TMP/nodelux-panel" ] || die "安装包内容不对"
rm -f "$TMP/$FILE"
chown -R 0:0 "$TMP"; chmod 755 "$TMP/nodelux-panel"

# 监听地址：升级时写了 --ip / --no-ip / --port 才改，没写的沿用原来的
LISTEN=""
if [ "$MODE" = update ] && [ -n "$IPACCESS$ARG_PORT" ]; then
  L="$(sed -n 's#^ExecStart=.*--listen \([^ ]*\) .*#\1#p' "$UNIT" | head -1)"
  [ -n "$L" ] || die "$UNIT 里没有找到 --listen，请手动改监听地址"
  H="${L%:*}"
  case "$IPACCESS" in 1) H="" ;; 0) H=127.0.0.1 ;; esac
  LISTEN="$H:${ARG_PORT:-${L##*:}}"
fi

# 升级时留一份原来的程序（改监听地址时连服务文件一起）：新版本起不来就换回去
if [ "$MODE" = update ]; then
  mkdir -p "$PREV"
  { cp -p "$DIR/nodelux-panel" "$PREV/nodelux-panel" && cp -rp "$DIR/data/agents" "$PREV/agents" && { [ -z "$LISTEN" ] || cp -p "$UNIT" "$PREV/unit"; }; } || \
    { rm -rf "$PREV"; die "备份原来的程序失败，可能是磁盘空间不足。面板没有改动，还在运行"; }
  SWAP=1
fi
systemctl stop "$SERVICE" >/dev/null 2>&1 || true
mv -f "$TMP/nodelux-panel" "$DIR/nodelux-panel"
mv -f "$TMP"/agents/* "$DIR/data/agents/" 2>/dev/null || true
if [ -n "$LISTEN" ]; then sed -i "s#^\(ExecStart=.*--listen \)[^ ]*#\1$LISTEN#" "$UNIT"; fi
ln -sf "$DIR/nodelux-panel" /usr/local/bin/nodelux

# nlx 管理命令（跟 Docker 版同名同用法；nlx 被别的程序占用就不装，用 nodelux 命令代替）
NLX=/usr/local/bin/nlx
if [ ! -e "$NLX" ] || grep -q "Nodelux 管理命令" "$NLX" 2>/dev/null; then
  cat > "$NLX.new" <<EOF
#!/usr/bin/env bash
# Nodelux 管理命令（直装版，安装脚本生成）
DIR="$DIR"
SERVICE="$SERVICE"
RAW="$RAW"
$FW_FN
$(declare -f fetch)
EOF
  cat >> "$NLX.new" <<'EOF'
set -u
P="$DIR/nodelux-panel"; D="$DIR/data"
run() { # 先把安装脚本下载完再运行：连不上时说清楚，也不会只跑半截
  local s; s="$(fetch "$RAW/install-native.sh")" || { echo "没有下载到安装脚本：看看这台服务器能不能连上 raw.githubusercontent.com"; return 1; }
  printf '%s\n' "$s" | bash -s -- "$@"
}
again() { systemctl reset-failed "$SERVICE" >/dev/null 2>&1; true; } # 短时间内重启太多次，systemd 会拒绝启动；先清零
case "${1:-help}" in
  status)  systemctl status "$SERVICE" --no-pager ;;
  start|stop|restart) [ "$1" = stop ] || again; systemctl "$1" "$SERVICE" ;;
  logs)    shift; if [ "${1:-}" = -f ]; then journalctl -u "$SERVICE" -f -n 100; else journalctl -u "$SERVICE" -n "${1:-100}" --no-pager; fi ;;
  login)   "$P" login --data "$D" ;;
  reset-password) T="$(mktemp)"; fetch "$RAW/scripts/reset-password.sh" -o "$T" && bash "$T" --install-dir "$DIR"; R=$?; rm -f "$T"; exit $R ;;
  reset-admin) "$P" reset-admin --data "$D" ;;
  ip)      U="/etc/systemd/system/$SERVICE.service"; L="$(sed -n 's#^ExecStart=.*--listen \([^ ]*\) .*#\1#p' "$U" | head -1)"
           [ -n "$L" ] || { echo "没有在 $U 里找到监听地址"; exit 1; }
           case "${2:-}" in
             on)  H="" ;;
             off) H=127.0.0.1 ;;
             *)   case "$L" in 127.*) echo "IP 访问：只允许本机（nlx ip on 打开）" ;; *) echo "IP 访问：已允许（端口 ${L##*:}）" ;; esac; exit 0 ;;
           esac
           sed -i "s#^\(ExecStart=.*--listen \)[^ ]*#\1$H:${L##*:}#" "$U" && systemctl daemon-reload && again && systemctl restart "$SERVICE" && echo "设置已生效" || exit 1
           if [ -z "$H" ]; then echo "用 http://服务器IP:${L##*:} 访问（记得在防火墙 / 安全组放行 TCP ${L##*:}）"; fw "${L##*:}"; fi ;;
  update)  shift; run --update "$@" ;;
  uninstall) run --uninstall ;;
  *) cat <<H
用法：nlx <命令>
  status / start / stop / restart
  logs [-f|行数]       查看日志
  login               生成首次登录码
  reset-password      救援：重置密码 / 恢复 /login / 关闭 2FA / 关闭强制 HTTPS / 查看状态
  reset-admin         清空管理员密码、2FA、通行密钥和 GitHub 绑定，回到首次登录（再用 nlx login 取登录码）
  ip [on|off]         允许 / 禁止用 IP:端口 直接访问
  update              升级
  uninstall           卸载（保留数据）
H
  ;;
esac
EOF
  chmod 755 "$NLX.new"; mv -f "$NLX.new" "$NLX"   # 换名，不直接覆盖：运行 nlx update 时它自己还在执行
  # CentOS、Rocky 这类系统的 sudo 不认 /usr/local/bin：再链一份到 /usr/bin，sudo nlx 才能用
  if [ ! -e /usr/bin/nlx ] && command -v sudo >/dev/null 2>&1 && ! sudo -n sh -c 'command -v nlx' >/dev/null 2>&1 </dev/null; then ln -sf "$NLX" /usr/bin/nlx 2>/dev/null || true; fi
fi

if [ "$MODE" = install ]; then
  LISTEN="127.0.0.1:$PORT"
  [ "$IPACCESS" = 1 ] && LISTEN=":$PORT"
  cat > "$UNIT" <<EOF
[Unit]
Description=Nodelux Panel
After=network-online.target
Wants=network-online.target
[Service]
ExecStart=$DIR/nodelux-panel serve --listen $LISTEN --data $DIR/data
Restart=always
RestartSec=3
LimitNOFILE=65535
[Install]
WantedBy=multi-user.target
EOF
fi
systemctl daemon-reload
systemctl enable "$SERVICE" >/dev/null 2>&1
systemctl reset-failed "$SERVICE" >/dev/null 2>&1 || true   # 短时间内重启太多次会被 systemd 拒绝，先清零
systemctl restart "$SERVICE"

port() { sed -n 's#^ExecStart=.*--listen [^ ]*:\([0-9]*\) .*#\1#p' "$UNIT" | head -1; }
P="$(port)"
prop() { systemctl show -p "$1" "$SERVICE" 2>/dev/null | sed 's/^[^=]*=//' || true; }   # 不用 --value：老 systemd（CentOS 7）没有
# 端口是不是被别的程序占着（它也可能应答 /health）；查不到是谁在监听时不下结论
taken() {
  local o; o="$(ss -ltnp "sport = :$P" 2>/dev/null || true)"
  [[ $o == *pid=* && $o != *"pid=$(prop MainPID),"* ]]
}
healthy() {
  local i t last="" n=0
  for i in $(seq 1 "$1"); do
    curl -fs -m 2 "http://127.0.0.1:$P/health" >/dev/null 2>&1 && ! taken && return 0
    t="$(prop ExecMainStartTimestampMonotonic)"   # 进程的启动时间，变一次就是重新拉起了一次
    if [ "$t" != "$last" ]; then last="$t"; n=$((n+1)); fi
    [ "$n" -gt 4 ] && return 1   # 一直启动失败，不用等满
    [ "$i" != 30 ] || [ "$1" -le 90 ] || info "面板还没启动好，最多再等 $((($1 + 29) / 60)) 分钟，不要关掉窗口…"
    sleep 1
  done
  return 1
}
WAIT=30
if [ "$MODE" = update ]; then # 升级后第一次启动会先备份数据库：库越大等得越久，不然慢机器上还没备份完就被当成启动失败、换回旧版本
  MB="$(du -m "$DIR/data/nodelux.db" 2>/dev/null | cut -f1 || true)"
  WAIT=$((300 + ${MB:-0} / 4))
  [ "${MB:-0}" -lt 500 ] || info "数据库有 $MB MB，启动前要先备份一遍，可能要几分钟，不要关掉窗口…"
fi
if ! healthy "$WAIT"; then
  red "面板没有正常启动，最近日志："; journalctl -u "$SERVICE" -n 20 --no-pager || true
  if taken; then red "端口 $P 已被别的程序占用，换一个再试（加 --port=端口号）"; fi
  if [ "$SWAP" = 1 ]; then
    back; P="$(port)"
    healthy 60 && die "没有升级到 $VER，已换回原来的版本。按上面的日志处理后再运行 nlx update"
    die "换回原来的版本后面板仍没有响应，用 nlx logs 查看日志"
  fi
  die "没有启动成功，按上面的日志处理后重新运行一次"
fi
SWAP=0
rm -rf "$PREV"
[ "$WATCHTOWER" = 1 ] && info "提示：--enable-watchtower 只对 Docker 版有用；直装版升级请执行：curl -fsSL --retry 5 $RAW/install-native.sh | bash -s -- --update"

if [ "$MODE" = update ]; then
  green "已升级到 $VER，数据保留。"
  [ -z "$LISTEN" ] || info "监听地址已改为 $LISTEN"
  # 还没设过管理员密码（第一次没装成、改好后重跑的）：照样给出访问地址和登录码
  case "$("$DIR/nodelux-panel" rescue --data "$DIR/data" status </dev/null 2>/dev/null || true)" in
    *管理员密码：未设置*) ;;
    *) case "$LISTEN" in :*) fw "$P" ;; esac; exit 0 ;;   # 刚改成能用 IP 访问、或换了端口
  esac
else
  green "安装完成（$VER）"
fi
if grep -q -- "--listen :$P " "$UNIT"; then
  IP="$(curl -fs -m 5 https://api.ipify.org 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}' || true)"   # 都查不到时（Arch、Alpine 没有 hostname -I）也要接着往下走
  info "访问地址：http://${IP:-服务器IP}:$P   （记得在防火墙 / 安全组放行 TCP $P）"
  fw "$P"
else
  info "面板只监听本机 127.0.0.1:$P，请用 Nginx / Caddy 反向代理到这个地址并绑定域名；想直接用 IP 访问，运行 nlx ip on（或加 --ip 重新运行安装命令）。"
fi
info ""
"$DIR/nodelux-panel" login --data "$DIR/data" || true
info ""
info "常用命令：nlx login（重新生成登录码）、nlx reset-password（忘记密码救援）、nlx status、nlx update"
exit 0
}
