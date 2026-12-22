#!/usr/bin/env bash
# Nodelux 一键安装（直装版，systemd 管理，不用 Docker；Docker 版是 install.sh）
#   安装：curl -fsSL __SITE__/install-native.sh | bash
#   带参数：curl -fsSL __SITE__/install-native.sh | bash -s -- --port=5555 --ip
#   升级：curl -fsSL __SITE__/install-native.sh | bash -s -- --update
#   卸载：curl -fsSL __SITE__/install-native.sh | bash -s -- --uninstall   （数据保留，彻底删除需手动 rm -rf 安装目录）
# 参数：
#   --port=端口            面板端口，默认 5555
#   --ip                   允许直接用 IP:端口 访问（不加则只监听本机，需配合 Nginx / Caddy 反向代理绑定域名）
#   --install-dir=目录      安装目录，默认 /opt/nodelux
#   --image-tag=stable|dev  版本通道，默认 stable
#   --update / --uninstall
#   --enable-watchtower    Docker 版自动更新用；直装版忽略，升级请用 --update
set -euo pipefail

SITE="__SITE__"
SERVICE=nodelux
TAG=stable
PORT=5555
DIR=/opt/nodelux
MODE=install
IPACCESS=0
WATCHTOWER=0

red()   { printf '\033[31m%s\033[0m\n' "$*"; }
green() { printf '\033[32m%s\033[0m\n' "$*"; }
info()  { printf '%s\n' "$*"; }
die()   { red "错误：$*"; exit 1; }

for a in "$@"; do
  case "$a" in
    --image-tag=*)   TAG="${a#*=}" ;;
    --port=*)        PORT="${a#*=}" ;;
    --install-dir=*) DIR="${a#*=}" ;;
    --license-key=*) ;;  # 已全部免费，不再需要许可证；兼容老命令
    --update)        MODE=update ;;
    --uninstall)     MODE=uninstall ;;
    --ip)            IPACCESS=1 ;;
    --enable-watchtower) WATCHTOWER=1 ;;
    -h|--help)       info "参数说明见：__SITE__/install-native.sh"; exit 0 ;;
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

if [ "$MODE" = uninstall ]; then
  systemctl disable --now "$SERVICE" >/dev/null 2>&1 || true
  rm -f "$UNIT" /usr/local/bin/nodelux
  grep -q "Nodelux 管理命令" /usr/local/bin/nlx 2>/dev/null && rm -f /usr/local/bin/nlx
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
command -v tar  >/dev/null 2>&1 || die "需要 tar"
command -v sha256sum >/dev/null 2>&1 || die "需要 sha256sum（coreutils）"
# 第三方插件的运行环境（Node.js）要用 libatomic，精简系统默认没有；装不上不影响面板本身
# </dev/null：脚本是从管道读进来的，不能让包管理器把后面的内容吃掉
if ! ldconfig -p 2>/dev/null | grep -q 'libatomic\.so\.1'; then
  if command -v apt-get >/dev/null 2>&1; then
    { apt-get install -y -qq libatomic1 || { apt-get update -qq && apt-get install -y -qq libatomic1; }; } </dev/null >/dev/null 2>&1 || true
  elif command -v dnf >/dev/null 2>&1; then dnf install -y -q libatomic </dev/null >/dev/null 2>&1 || true
  elif command -v yum >/dev/null 2>&1; then yum install -y -q libatomic </dev/null >/dev/null 2>&1 || true
  fi
fi

# 已经装过（服务存在且程序还在）：沿用原来的安装目录和端口设置，按升级处理
if [ -f "$UNIT" ]; then
  OLD="$(sed -n 's#^ExecStart=\(.*\)/nodelux-panel .*#\1#p' "$UNIT" | head -1)"
  if [ -n "$OLD" ] && [ -x "$OLD/nodelux-panel" ]; then
    [ "$MODE" = install ] && info "检测到已经安装在 $OLD，按升级处理（数据和设置保留）。"
    MODE=update
    DIR="$OLD"
  fi
fi
[ "$MODE" = update ] && [ ! -x "$DIR/nodelux-panel" ] && die "没有在 $DIR 找到已安装的面板，去掉 --update 重新安装"

VER="$TAG"
case "$TAG" in stable|dev)
  VER="$(curl -fsSL "$SITE/releases/manifest.json" | tr -d ' \n' | sed -n "s/.*\"$TAG\":\"\([^\"]*\)\".*/\1/p")"
  [ -n "$VER" ] || die "获取最新版本号失败，稍后再试"
esac
case "$VER" in *[!0-9A-Za-z.-]*) die "版本号异常：$VER" ;; esac
FILE="nodelux-$VER-linux-$ARCH.tar.gz"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
info "下载 $VER（$ARCH）…"
curl -fSL --progress-bar -o "$TMP/$FILE" "$SITE/releases/$VER/$FILE" || die "下载失败"
curl -fsSL -o "$TMP/$FILE.sha256" "$SITE/releases/$VER/$FILE.sha256" || die "下载校验文件失败"
( cd "$TMP" && echo "$(cut -d' ' -f1 "$FILE.sha256")  $FILE" | sha256sum -c --quiet - ) || die "文件校验不通过，可能下载不完整，请重试"
tar xzf "$TMP/$FILE" -C "$TMP"
[ -x "$TMP/nodelux-panel" ] || die "安装包内容不对"

mkdir -p "$DIR/data/agents"
chmod 700 "$DIR/data"
systemctl stop "$SERVICE" >/dev/null 2>&1 || true
# 升级时留一份原来的程序：新版本起不来就换回去
PREV="$DIR/.prev"; rm -rf "$PREV"
if [ "$MODE" = update ]; then
  mkdir -p "$PREV"
  cp -p "$DIR/nodelux-panel" "$PREV/nodelux-panel"
  cp -rp "$DIR/data/agents" "$PREV/agents"
fi
install -m755 "$TMP/nodelux-panel" "$DIR/nodelux-panel"
cp -f "$TMP"/agents/* "$DIR/data/agents/" 2>/dev/null || true
ln -sf "$DIR/nodelux-panel" /usr/local/bin/nodelux

# nlx 管理命令（跟 Docker 版同名同用法；nlx 被别的程序占用就不装，用 nodelux 命令代替）
NLX=/usr/local/bin/nlx
if [ ! -e "$NLX" ] || grep -q "Nodelux 管理命令" "$NLX" 2>/dev/null; then
  cat > "$NLX" <<EOF
#!/usr/bin/env bash
# Nodelux 管理命令（直装版，安装脚本生成）
DIR="$DIR"
SERVICE="$SERVICE"
SITE="__SITE__"
EOF
  cat >> "$NLX" <<'EOF'
set -u
P="$DIR/nodelux-panel"; D="$DIR/data"
case "${1:-help}" in
  status)  systemctl status "$SERVICE" --no-pager ;;
  start|stop|restart) systemctl "$1" "$SERVICE" ;;
  logs)    shift; if [ "${1:-}" = -f ]; then journalctl -u "$SERVICE" -f -n 100; else journalctl -u "$SERVICE" -n "${1:-100}" --no-pager; fi ;;
  login)   "$P" login --data "$D" ;;
  reset-password) T="$(mktemp)"; curl -fsSL "$SITE/scripts/reset-password.sh" -o "$T" && bash "$T" --install-dir "$DIR"; R=$?; rm -f "$T"; exit $R ;;
  reset-admin) "$P" reset-admin --data "$D" ;;
  update)  shift; curl -fsSL "$SITE/install-native.sh" | bash -s -- --update "$@" ;;
  uninstall) curl -fsSL "$SITE/install-native.sh" | bash -s -- --uninstall ;;
  *) cat <<H
用法：nlx <命令>
  status / start / stop / restart
  logs [-f|行数]       查看日志
  login               生成首次登录码
  reset-password      救援：重置密码 / 恢复 /login / 关闭 2FA / 查看状态
  reset-admin         清空管理员密码和 2FA，回到首次登录（再用 nlx login 取登录码）
  update              升级
  uninstall           卸载（保留数据）
H
  ;;
esac
EOF
  chmod 755 "$NLX"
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
systemctl restart "$SERVICE"

P="$(sed -n 's#^ExecStart=.*--listen [^ ]*:\([0-9]*\) .*#\1#p' "$UNIT" | head -1)"
# 升级后第一次启动会先备份数据库，库大时要多等一会儿
healthy() {
  local i n
  for i in $(seq 1 "$1"); do
    curl -fs -m 2 "http://127.0.0.1:$P/health" >/dev/null 2>&1 && return 0
    n="$(systemctl show -p NRestarts --value "$SERVICE" 2>/dev/null || true)"
    [ "${n:-0}" -ge 4 ] 2>/dev/null && return 1   # 一直启动失败，不用等满
    sleep 1
  done
  return 1
}
WAIT=30; [ "$MODE" = update ] && WAIT=300
if ! healthy "$WAIT"; then
  red "面板没有正常启动，最近日志："; journalctl -u "$SERVICE" -n 20 --no-pager || true
  if [ -x "$PREV/nodelux-panel" ]; then
    systemctl stop "$SERVICE" >/dev/null 2>&1 || true
    install -m755 "$PREV/nodelux-panel" "$DIR/nodelux-panel"
    cp -f "$PREV"/agents/* "$DIR/data/agents/" 2>/dev/null || true
    rm -rf "$PREV"
    systemctl reset-failed "$SERVICE" >/dev/null 2>&1 || true
    systemctl restart "$SERVICE"
    healthy 60 && die "没有升级到 $VER，已换回原来的版本。按上面的日志处理后再运行 nlx update"
    die "换回原来的版本后面板仍没有响应，用 nlx logs 查看日志"
  fi
  exit 1
fi
rm -rf "$PREV"
[ "$WATCHTOWER" = 1 ] && info "提示：--enable-watchtower 只对 Docker 版有用；直装版升级请执行：curl -fsSL __SITE__/install-native.sh | bash -s -- --update"

if [ "$MODE" = update ]; then
  green "已升级到 $VER，数据保留。"
  exit 0
fi
green "安装完成（$VER）"
if grep -q -- "--listen :$P " "$UNIT"; then
  IP="$(curl -fs -m 5 https://api.ipify.org 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}')"
  info "访问地址：http://${IP:-服务器IP}:$P   （记得在防火墙 / 安全组放行 TCP $P）"
else
  info "面板只监听本机 127.0.0.1:$P，请用 Nginx / Caddy 反向代理到这个地址并绑定域名；想直接用 IP 访问，加 --ip 重新安装。"
fi
info ""
"$DIR/nodelux-panel" login --data "$DIR/data" || true
info ""
info "常用命令：nlx login（重新生成登录码）、nlx reset-password（忘记密码救援）、nlx status、nlx update"
exit 0
