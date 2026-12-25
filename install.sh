#!/usr/bin/env bash
# Nodelux 一键安装（Docker 版）
#   安装：curl -fsSL --retry 5 https://raw.githubusercontent.com/Aoliao-aoliao/nodelux/main/install.sh | bash
#   完整写法：curl -fsSL --retry 5 https://raw.githubusercontent.com/Aoliao-aoliao/nodelux/main/install.sh | bash -s -- --image-tag=stable --port=5555 --install-dir=/opt/nodelux
#   升级：curl -fsSL --retry 5 https://raw.githubusercontent.com/Aoliao-aoliao/nodelux/main/install.sh | bash -s -- --update
#   卸载：curl -fsSL --retry 5 https://raw.githubusercontent.com/Aoliao-aoliao/nodelux/main/install.sh | bash -s -- --uninstall          （保留数据）
#         curl -fsSL --retry 5 https://raw.githubusercontent.com/Aoliao-aoliao/nodelux/main/install.sh | bash -s -- --uninstall --purge-data   （删除全部数据，会提示确认；跳过确认加 --yes）
# 参数：
#   --image-tag=stable|dev|版本号   镜像版本，默认 stable
#   --port=端口                     面板端口，默认 5555
#   --install-dir=目录              安装目录，默认 /opt/nodelux（放 docker-compose.yml 和 data）
#   --ip                            允许用 http://服务器IP:端口 直接访问（默认只允许本机，用域名反向代理到 127.0.0.1:端口）
#   --enable-watchtower             自动更新：每天检查一次新版本，有就自动升级
#   --keep-version                  配合 --update：只改设置，不换版本
#   --update / --uninstall [--purge-data] [--yes]
#   --native                        不用 Docker，改用直装版（systemd 管理）
# 缺少 Docker 或 Compose 时自动安装。装好后用 nlx 命令管理：nlx status / nlx logs / nlx ip on / nlx update …
set -euo pipefail
{ # 整个脚本读完才开始执行：下载到一半断了，什么都不会做

RAW="https://raw.githubusercontent.com/Aoliao-aoliao/nodelux/main"   # 脚本从这里下载
GH="https://github.com/Aoliao-aoliao/nodelux"   # 安装包从这里下载
API="https://api.github.com/repos/Aoliao-aoliao/nodelux"
REPO=nodelux/nodelux
NAME=nodelux
ARG_TAG=""
KEEP=0
PORT=5555
DIR=/opt/nodelux
MODE=install
IPACCESS=""
WATCHTOWER=""
PURGE=0
YES=0
AUTO=0
DIRSET=0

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

for a in "$@"; do
  if [ "$a" = --native ]; then
    rest=(); for b in "$@"; do [ "$b" = --native ] || rest+=("$b"); done
    fetch "$RAW/install-native.sh" | bash -s -- ${rest[@]+"${rest[@]}"}
    exit $?
  fi
done
for a in "$@"; do
  case "$a" in
    --image-tag=*)   ARG_TAG="${a#*=}" ;;
    --keep-version)  KEEP=1 ;;
    --port=*)        PORT="${a#*=}" ;;
    --install-dir=*) DIR="${a#*=}"; DIRSET=1 ;;
    --update)        MODE=update ;;
    --uninstall)     MODE=uninstall ;;
    --purge-data)    PURGE=1 ;;
    --yes|-y)        YES=1 ;;
    --ip)            IPACCESS=1 ;;
    --no-ip)         IPACCESS=0 ;;
    --enable-watchtower)  WATCHTOWER=1 ;;
    --disable-watchtower) WATCHTOWER=0 ;;
    --auto)          AUTO=1 ;;
    --force)         ;;  # 重新运行安装本来就会保留数据；兼容文档里的写法
    -h|--help)       sed -n '2,18p' "$0" 2>/dev/null || info "参数说明见：$RAW/install.sh"; exit 0 ;;
    *) die "不认识的参数：$a" ;;
  esac
done

[ "$(id -u)" = 0 ] || die "请用 root 运行（或先执行 sudo -i）"
[ "$(uname -s)" = Linux ] || die "只支持 Linux"
case "$PORT" in ''|*[!0-9]*) die "端口要是数字" ;; esac
[ "$PORT" -ge 1 ] && [ "$PORT" -le 65535 ] || die "端口要在 1–65535 之间"
case "$DIR" in /*) ;; *) die "安装目录要是 / 开头的绝对路径" ;; esac
DIR="${DIR%/}"
case "$DIR" in ""|/bin|/boot|/dev|/etc|/home|/lib|/proc|/root|/sbin|/sys|/usr|/var|/opt|/tmp) die "不能装到系统目录 ${DIR:-/}" ;; esac
case "$ARG_TAG" in ""|stable|dev|[0-9]*) ;; *) die "镜像版本只能是 stable、dev 或具体版本号" ;; esac

COMPOSE_FILE="$DIR/docker-compose.yml"
CONF="$DIR/.nodelux.env"
# 管理命令默认叫 nlx；nlx 已被别的程序占用时改用 nodelux（再被占就用 nodelux-ctl）
DS=""
for n in nlx nodelux nodelux-ctl; do
  f="/usr/local/bin/$n"
  if [ -f "$f" ] && grep -q "Nodelux 管理命令" "$f" 2>/dev/null; then DS="$f"; break; fi
done
if [ -z "$DS" ]; then
  for n in nlx nodelux nodelux-ctl; do
    if ! command -v "$n" >/dev/null 2>&1 && [ ! -e "/usr/local/bin/$n" ]; then DS="/usr/local/bin/$n"; break; fi
  done
fi
[ -n "$DS" ] || die "nlx、nodelux、nodelux-ctl 这几个命令名都被别的程序占用了，先腾出一个再装"
DSN="$(basename "$DS")"
[ "$DSN" = nlx ] || info "提示：nlx 命令已被别的程序占用，管理命令改叫 $DSN（用法同 nlx）"
TIMER=/etc/systemd/system/nodelux-update

# 已用 nlx 装过：没指定目录时沿用原来的安装目录；指定了别的目录就停下，免得改到原来那一套
OLD=""
if [ -f "$DS" ]; then OLD="$(sed -n 's/^DIR="\(.*\)"$/\1/p' "$DS" | head -1)"; fi
if [ ! -f "$COMPOSE_FILE" ] && [ -n "$OLD" ] && [ -f "$OLD/docker-compose.yml" ]; then
  [ "$DIRSET" = 0 ] || die "同一台机器只能装一套，已经装在 $OLD 了（去掉 --install-dir 就是操作那一套）。想换目录：先运行 $DSN uninstall（数据保留），把 $OLD 移到 $DIR，再重新运行"
  DIR="$OLD"; COMPOSE_FILE="$DIR/docker-compose.yml"; CONF="$DIR/.nodelux.env"
fi
for f in compose.yaml compose.yml docker-compose.yaml docker-compose.yml; do
  [ ! -f "$DIR/$f" ] || grep -qiE "(image|container_name):.*nodelux" "$DIR/$f" || die "$DIR 里有别的项目的 $f，没有动它。请用 --install-dir 指定别的目录"
done
if [ -f /etc/systemd/system/nodelux.service ] && grep -q nodelux-panel /etc/systemd/system/nodelux.service; then
  [ "$MODE" = uninstall ] || die "这台机器已用直装版安装（systemd 服务 nodelux）。升级直装版：curl -fsSL --retry 5 $RAW/install-native.sh | bash -s -- --update"
  [ -f "$COMPOSE_FILE" ] || die "这台机器装的是直装版（systemd 服务 nodelux）。卸载直装版：curl -fsSL --retry 5 $RAW/install-native.sh | bash -s -- --uninstall"
fi

dc() { docker compose -p "$NAME" --project-directory "$DIR" "$@"; }

if [ "$MODE" = uninstall ]; then
  [ -f "$COMPOSE_FILE" ] || [ "$OLD" = "$DIR" ] || die "没有在 $DIR 找到面板；装在别的目录时用 --install-dir 指定"
  if [ -f "$COMPOSE_FILE" ] && command -v docker >/dev/null 2>&1; then
    dc down --remove-orphans >/dev/null 2>&1 || true
  fi
  systemctl disable --now nodelux-update.timer >/dev/null 2>&1 || true
  grep -q "管理命令（直装版" "$DS" 2>/dev/null || rm -f "$DS"
  [ ! -L "/usr/bin/$DSN" ] || [ -e "/usr/bin/$DSN" ] || rm -f "/usr/bin/$DSN"   # 链到上面那个命令的：断了就删
  rm -f "$TIMER.service" "$TIMER.timer"
  systemctl daemon-reload >/dev/null 2>&1 || true
  if [ "$PURGE" = 1 ]; then
    if [ "$YES" != 1 ]; then
      ( : < /dev/tty ) 2>/dev/null || die "删除全部数据需要确认：加 --yes 跳过确认"
      printf '确定删除 %s 下的全部数据？此操作不能恢复。输入 yes 确认：' "$DIR" > /dev/tty
      read -r ans < /dev/tty
      [ "$ans" = yes ] || { info "已取消删除数据，面板已停止。"; exit 0; }
    fi
    rm -rf "$DIR"
    command -v docker >/dev/null 2>&1 && docker images "$REPO" -q 2>/dev/null | xargs -r docker rmi -f >/dev/null 2>&1 || true
    green "已卸载并删除全部数据。"
  else
    green "已卸载。数据还在 $DIR/data；确定不要了再执行：curl -fsSL --retry 5 $RAW/install.sh | bash -s -- --uninstall --purge-data --install-dir=$DIR"
  fi
  exit 0
fi

case "$(uname -m)" in
  x86_64|amd64)  ARCH=amd64 ;;
  aarch64|arm64) ARCH=arm64 ;;
  *) die "暂不支持这个 CPU 架构：$(uname -m)（支持 x86_64、arm64）" ;;
esac
command -v curl >/dev/null 2>&1 || die "需要 curl"
command -v sha256sum >/dev/null 2>&1 || die "需要 sha256sum（coreutils）"

if [ -f "$COMPOSE_FILE" ]; then
  [ "$MODE" = install ] && info "检测到已经安装在 $DIR，按升级处理（数据和设置保留）。"
  MODE=update
elif [ "$MODE" = update ]; then
  die "没有在 $DIR 找到已安装的面板，去掉 --update 重新安装（或用 --install-dir 指定原来的目录）"
fi

# 沿用上次的设置（命令行没写的项）
CHANNEL=stable   # 跟随哪个通道：stable / dev
PIN=""           # 用 --image-tag=版本号 固定的版本，自动更新不动它
if [ -f "$CONF" ]; then
  # shellcheck disable=SC1090
  . "$CONF"
  PORT="${ARG_PORT:-${SAVED_PORT:-$PORT}}"
  case "${SAVED_TAG:-}" in stable|dev) CHANNEL="$SAVED_TAG" ;; esac   # 旧脚本会把版本号写进来，面板就一直停在那个版本；不认
  PIN="${SAVED_PIN:-}"
fi
for a in "$@"; do case "$a" in --port=*) PORT="${a#*=}" ;; esac; done
ASKIP="$IPACCESS"   # 这次命令里写了 --ip 才是 1
[ -z "$IPACCESS" ] && IPACCESS="${SAVED_IP:-0}"
[ -z "$WATCHTOWER" ] && WATCHTOWER="${SAVED_WATCHTOWER:-0}"
if [ "$WATCHTOWER" = 1 ] && [ ! -d /run/systemd/system ]; then   # 自动更新靠 systemd 定时器（Alpine 没有）
  WATCHTOWER=0; info "这台机器没有 systemd，开不了自动更新，要更新时手动运行 $DSN update"
fi

# ---------- Docker ----------
docker_min() { # 官方脚本顺带要装的附加组件，老系统（Ubuntu 20.04、Debian 11）的软件源里已经没有了：只装必需的几个，软件源它已经加好
  command -v apt-get >/dev/null 2>&1 && [ -f /etc/apt/sources.list.d/docker.list ] || return 1
  info "改为只装 Docker 必需的部分…"
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends docker-ce docker-ce-cli containerd.io docker-compose-plugin </dev/null >/dev/null
}
docker_el() { # 官方脚本不认识、软件包和 RHEL 通用的系统（openEuler、龙蜥、OpenCloudOS、Alibaba Cloud Linux 等）：用 Docker 官方给 RHEL 的安装包，按 glibc 新旧挑 8 还是 9
  command -v dnf >/dev/null 2>&1 && ! grep -q '^ID=fedora' /etc/os-release || return 1
  local v m; v="$(ldd --version 2>/dev/null | sed -n '1s/.*2\.\([0-9]*\).*/\1/p')"
  if [ "${v:-0}" -ge 34 ]; then v=9; else v=8; fi
  for m in download.docker.com mirrors.aliyun.com/docker-ce; do   # Docker 官方的地址在国内常连不上，再试阿里云的镜像
    info "改从 $m 安装 Docker（RHEL $v 的版本）…"
    curl -fsSL --connect-timeout 10 "https://$m/linux/rhel/docker-ce.repo" | sed "s/\$releasever/$v/g" > /etc/yum.repos.d/docker-ce.repo && \
      dnf install -y -q --setopt=install_weak_deps=False docker-ce docker-ce-cli containerd.io docker-compose-plugin </dev/null >/dev/null && return 0
  done
  rm -f /etc/yum.repos.d/docker-ce.repo; return 1   # 没装成就把软件源去掉，免得影响系统更新
}
# 装不上 Docker 时怎么办：能用直装版的给出完整命令（带上这次写的参数）
HELP="先自己装好 Docker 和 Docker Compose（运行 docker compose version 能看到版本号），再运行一次安装命令"
[ ! -d /run/systemd/system ] || HELP="可以不用 Docker，改装直装版，运行这条命令：
  curl -fsSL --retry 5 $RAW/install-native.sh | bash${*:+ -s -- $*}
一定要用 Docker 的，$HELP"
if ! command -v docker >/dev/null 2>&1; then
  info "没有检测到 Docker，正在安装…"
  curl -fsSL https://get.docker.com | sh >/dev/null || docker_min || docker_el || die "Docker 安装失败。$HELP"
fi
if ! docker compose version >/dev/null 2>&1; then
  info "没有检测到 Docker Compose，正在安装…"
  if command -v apt-get >/dev/null 2>&1; then
    apt-get update -qq </dev/null >/dev/null 2>&1 || true
    for p in docker-compose-plugin docker-compose-v2 docker-compose; do   # 名字不一样：Docker 官方源、Ubuntu、Debian 13
      DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends "$p" </dev/null >/dev/null 2>&1 || continue
      if docker compose version >/dev/null 2>&1; then break; fi
    done
  elif command -v dnf >/dev/null 2>&1; then dnf install -y -q docker-compose-plugin </dev/null >/dev/null 2>&1 || dnf install -y -q docker-compose </dev/null >/dev/null 2>&1 || true   # 后一个是 Fedora 的名字
  elif command -v yum >/dev/null 2>&1; then yum install -y -q docker-compose-plugin </dev/null >/dev/null 2>&1 || true
  fi
  docker compose version >/dev/null 2>&1 || die "Docker Compose 没有装上，系统软件源里没有的，要按 docs.docker.com 换成官方版 Docker。$HELP"
fi
if ! docker info >/dev/null 2>&1; then
  systemctl enable --now docker >/dev/null 2>&1 || service docker start >/dev/null 2>&1 || true
  for i in $(seq 1 20); do docker info >/dev/null 2>&1 && break; sleep 1; done
  docker info >/dev/null 2>&1 || die "Docker 没有运行，请先启动 Docker。刚装好就启动不了的，重启这台机器，再运行一次安装命令"
fi

# ---------- 镜像 ----------
CUR="$( [ -f "$COMPOSE_FILE" ] && sed -n "s#^ *image: $REPO:\(.*\)#\1#p" "$COMPOSE_FILE" | head -1 || true)"
if [ -n "$CUR" ] && { [ "$KEEP" = 1 ] || [ "$ARG_TAG" = "$CUR" ]; }; then
  VER="$CUR"                      # 只改设置（nlx ip、nlx auto-update），版本不动，也不固定
elif [ -n "$ARG_TAG" ] && [ "$ARG_TAG" != stable ] && [ "$ARG_TAG" != dev ]; then
  VER="$ARG_TAG"; PIN="$ARG_TAG"  # 指定了版本号：停在这个版本，直到手动运行 nlx update
elif [ "$AUTO" = 1 ] && [ -n "$PIN" ]; then
  VER="$PIN"
else
  if [ -n "$ARG_TAG" ]; then CHANNEL="$ARG_TAG"; fi
  PIN=""
  VER="$(latest "$CHANNEL" || true)"
  [ -n "$VER" ] || die "获取最新版本号失败：连不上 GitHub，稍后再试"
fi
case "$VER" in *[!0-9A-Za-z.-]*) die "版本号异常：$VER" ;; esac
if [ "$AUTO" = 1 ] && [ "$CUR" = "$VER" ]; then
  if [ -n "$PIN" ]; then info "已固定在版本 $VER，手动运行 nlx update 可以恢复跟随最新版"; else info "已是最新版本 $VER"; fi
  exit 0
fi
if ! docker image inspect "$REPO:$VER" >/dev/null 2>&1; then
  FILE="nodelux-image-$VER-linux-$ARCH.tar.gz"
  TMP="$(mktemp -d)"
  trap 'rm -rf "$TMP"' EXIT
  info "下载镜像 $VER（$ARCH）…"
  curl -fSL --connect-timeout 15 --retry 3 --progress-bar -o "$TMP/$FILE" "$GH/releases/download/v$VER/$FILE" || die "下载失败（连不上 GitHub、没有这个版本，或者磁盘空间不足）"
  fetch -o "$TMP/$FILE.sha256" "$GH/releases/download/v$VER/$FILE.sha256" || die "下载校验文件失败"
  ( cd "$TMP" && echo "$(cut -d' ' -f1 "$FILE.sha256")  $FILE" | sha256sum -c - >/dev/null 2>&1 ) || die "文件校验不通过，可能下载不完整，请重试"   # 不用 --quiet：Alpine 自带的 sha256sum 不认
  gunzip -c "$TMP/$FILE" | docker load >/dev/null || die "导入镜像失败，可能是磁盘空间不足"
  rm -rf "$TMP"; trap - EXIT
  docker image inspect "$REPO:$VER" >/dev/null 2>&1 || die "镜像内容不对"
fi

# ---------- 配置 ----------
if [ "$MODE" = update ] && ! grep -q "由 Nodelux 安装脚本生成" "$COMPOSE_FILE"; then
  cp -p "$COMPOSE_FILE" "$COMPOSE_FILE.bak"
  info "原来的 docker-compose.yml 不是安装脚本生成的，已另存为 $COMPOSE_FILE.bak"
fi
# 升级时留一份原来的配置：新版本起不来就换回去
if [ "$MODE" = update ] && [ -n "$CUR" ]; then
  cp -p "$COMPOSE_FILE" "$COMPOSE_FILE.prev"
  if [ -f "$CONF" ]; then cp -p "$CONF" "$CONF.prev"; fi
fi
mkdir -p "$DIR/data"
chown 10001:10001 "$DIR/data" || true
# 从直装版换过来、从别处拷过来的数据不属于容器用户，容器里打不开：连里面的文件一起改
[ -z "$(find "$DIR/data" -maxdepth 1 -type f ! -user 10001 2>/dev/null)" ] || chown -Rh 10001:10001 "$DIR/data" || true
chmod 700 "$DIR/data"
BIND="127.0.0.1:"
[ "$IPACCESS" = 1 ] && BIND=""
NET=""
docker network inspect 1panel-network >/dev/null 2>&1 && NET=1
{
  echo "# 由 Nodelux 安装脚本生成，更新时会重写。自定义设置（网络、挂载、环境变量）写进同目录 docker-compose.override.yml"
  echo "services:"
  echo "  $NAME:"
  echo "    image: $REPO:$VER"
  echo "    container_name: $NAME"
  echo "    restart: unless-stopped"
  echo "    ports:"
  echo "      - \"$BIND$PORT:8080\""
  echo "    volumes:"
  echo "      - ./data:/data:z"   # z：系统和 Docker 都开着 SELinux 时，不加这个容器写不了数据目录；没开时不起作用
  echo "    environment:"
  echo "      TZ: Asia/Shanghai"
  echo "    logging:"
  echo "      driver: json-file"
  echo "      options: { max-size: \"10m\", max-file: \"3\" }"
  if [ -n "$NET" ]; then
    echo "    networks: [default, 1panel-network]"
    echo "networks:"
    echo "  1panel-network:"
    echo "    external: true"
  fi
} > "$COMPOSE_FILE"
cat > "$CONF" <<EOF
SAVED_PORT=$PORT
SAVED_IP=$IPACCESS
SAVED_TAG=$CHANNEL
SAVED_PIN=$PIN
SAVED_WATCHTOWER=$WATCHTOWER
EOF

# nlx 管理命令
cat > "$DS.new" <<EOF
#!/usr/bin/env bash
# Nodelux 管理命令（Docker 版，安装脚本生成）
DIR="$DIR"
RAW="$RAW"
$(declare -f fetch)
EOF
cat >> "$DS.new" <<'EOF'
set -u
ME="$(basename "$0")"
dc() { docker compose -p nodelux --project-directory "$DIR" "$@"; }
conf() { sed -n "s/^$1=//p" "$DIR/.nodelux.env" 2>/dev/null | head -1; }
port() { conf SAVED_PORT; }
run() { # 先把安装脚本下载完再运行：连不上时说清楚，也不会只跑半截
  local s; s="$(fetch "$RAW/install.sh")" || { echo "没有下载到安装脚本：看看这台服务器能不能连上 raw.githubusercontent.com"; return 1; }
  printf '%s\n' "$s" | bash -s -- "$@"
}
auto() { # 自动更新现在的状态：固定了版本号时定时器还开着，但不会换版本
  if ! systemctl is-active -q nodelux-update.timer 2>/dev/null; then echo "自动更新：关闭"
  elif [ -n "$(conf SAVED_PIN)" ]; then echo "自动更新：已暂停，固定在 $(conf SAVED_PIN)，运行 $ME update 恢复"
  else echo "自动更新：已开启"; fi
}
case "${1:-help}" in
  status)  dc ps; echo; if curl -fs -m 3 "http://127.0.0.1:$(port)/health" >/dev/null; then echo "面板运行正常：127.0.0.1:$(port)"; else echo "面板没有响应"; exit 1; fi
           [ "$(conf SAVED_IP)" = 1 ] && echo "IP 访问：已允许" || echo "IP 访问：只允许本机（$ME ip on 打开）"
           auto ;;
  start)   dc up -d ;;
  stop)    dc stop ;;
  restart) dc restart ;;
  logs)    shift; if [ "${1:-}" = -f ]; then dc logs -f --tail 100; else dc logs --tail "${1:-100}"; fi ;;
  login)   dc exec -T nodelux /app/entrypoint.sh login ;;
  reset-password) T="$(mktemp)"; fetch "$RAW/scripts/reset-password.sh" -o "$T" && bash "$T" --install-dir "$DIR"; R=$?; rm -f "$T"; exit $R ;;
  reset-admin) dc exec -T nodelux /app/entrypoint.sh reset-admin ;;
  version) sed -n 's#^ *image: .*:\(.*\)#\1#p' "$DIR/docker-compose.yml" | head -1 ;;
  ip)      case "${2:-}" in
             on)  run --update --install-dir="$DIR" --ip --keep-version ;;
             off) run --update --install-dir="$DIR" --no-ip --keep-version ;;
             *)   [ "$(conf SAVED_IP)" = 1 ] && echo "IP 访问：已允许（端口 $(port)）" || echo "IP 访问：只允许本机（$ME ip on 打开）" ;;
           esac ;;
  update)  shift; run --update --install-dir="$DIR" "$@" ;;
  auto-update) case "${2:-}" in
             on)  run --update --install-dir="$DIR" --enable-watchtower --keep-version ;;
             off) run --update --install-dir="$DIR" --disable-watchtower --keep-version ;;
             *)   auto ;;
           esac ;;
  uninstall) shift; run --uninstall --install-dir="$DIR" "$@" ;;
  *) cat <<H
用法：$ME <命令>
  status              运行状态
  start / stop / restart
  logs [-f|行数]       查看日志
  login               生成首次登录码
  reset-password      救援：重置密码 / 恢复 /login / 关闭 2FA / 关闭强制 HTTPS / 查看状态
  reset-admin         清空管理员密码、2FA、通行密钥和 GitHub 绑定，回到首次登录（用 $ME login 取登录码）
  ip [on|off]         允许 / 禁止用 IP:端口 直接访问
  update [--image-tag=版本]   升级到最新版；写了版本号就换成那个版本，自动更新也不再动它
  auto-update [on|off]        自动更新
  version             当前版本
  uninstall [--purge-data]    卸载（默认保留数据）
H
  ;;
esac
EOF
chmod 755 "$DS.new"; mv -f "$DS.new" "$DS"   # 换名，不直接覆盖：运行 nlx update 时它自己还在执行
# CentOS、Rocky 这类系统的 sudo 不认 /usr/local/bin：再链一份到 /usr/bin，sudo nlx 才能用
if [ ! -e "/usr/bin/$DSN" ] && command -v sudo >/dev/null 2>&1 && ! sudo -n sh -c "command -v $DSN" >/dev/null 2>&1 </dev/null; then ln -sf "$DS" "/usr/bin/$DSN" 2>/dev/null || true; fi

# 自动更新（镜像从 GitHub 下载，用 systemd 定时器每天检查一次）
if [ "$WATCHTOWER" = 1 ]; then
  cat > "$TIMER.service" <<EOF
[Unit]
Description=Nodelux 自动更新
[Service]
Type=oneshot
ExecStart=/bin/bash -c 'curl -fsSL --connect-timeout 15 --retry 5 $RAW/install.sh | bash -s -- --update --auto --install-dir=$DIR'
EOF
  cat > "$TIMER.timer" <<EOF
[Unit]
Description=Nodelux 每天检查一次新版本
[Timer]
OnCalendar=*-*-* 04:00:00
RandomizedDelaySec=1h
Persistent=true
[Install]
WantedBy=timers.target
EOF
  systemctl daemon-reload; systemctl enable --now nodelux-update.timer >/dev/null 2>&1 || true
else
  systemctl disable --now nodelux-update.timer >/dev/null 2>&1 || true
  rm -f "$TIMER.service" "$TIMER.timer"; systemctl daemon-reload >/dev/null 2>&1 || true
fi

# ---------- 启动 ----------
# 失败了不重试：端口被占时，第二次会不带端口地"启动成功"
UP=1; UPLOG="$(dc up -d --remove-orphans 2>&1)" || UP=0
if [ "$UP" = 0 ]; then
  printf '%s\n' "$UPLOG"
  case "$UPLOG" in *"address already in use"*|*"port is already allocated"*) red "端口 $PORT 已被别的程序占用，换一个再试（加 --port=端口号）" ;; esac
fi
# 端口确实由面板容器在用才算：被别的程序占着时，它也可能应答 /health
mapped() {
  [ "$(docker inspect -f '{{.State.Running}} {{.HostConfig.NetworkMode}}' "$NAME" 2>/dev/null || true)" = "true host" ] || \
    docker port "$NAME" 2>/dev/null | grep -q ":$1\$"
}
healthy() {
  local i n
  for i in $(seq 1 "$2"); do
    mapped "$1" && curl -fs -m 2 "http://127.0.0.1:$1/health" >/dev/null 2>&1 && return 0
    n="$(docker inspect -f '{{.RestartCount}}' "$NAME" 2>/dev/null || true)"
    [ "${n:-0}" -ge 4 ] 2>/dev/null && return 1   # 一直启动失败，不用等满
    [ "$i" != 30 ] || [ "$2" -le 90 ] || info "面板还没启动好，最多再等 $((($2 + 29) / 60)) 分钟，不要关掉窗口…"
    sleep 1
  done
  return 1
}
WAIT=60
if [ "$MODE" = update ]; then # 升级后第一次启动会先备份数据库：库越大等得越久，不然慢机器上还没备份完就被当成启动失败、换回旧版本
  MB="$(du -m "$DIR/data/nodelux.db" 2>/dev/null | cut -f1 || true)"
  WAIT=$((300 + ${MB:-0} / 4))
  [ "${MB:-0}" -lt 500 ] || info "数据库有 $MB MB，启动前要先备份一遍，可能要几分钟，不要关掉窗口…"
fi
if [ "$UP" = 0 ] || ! healthy "$PORT" "$WAIT"; then
  red "面板没有正常启动，最近日志："; dc logs --tail 30 || true
  [ "$UP" = 1 ] || docker rm -f "$NAME" >/dev/null 2>&1 || true   # 没启动成的空容器删掉（数据在 data 目录），下次重新建
  if [ -f "$COMPOSE_FILE.prev" ]; then
    mv -f "$COMPOSE_FILE.prev" "$COMPOSE_FILE"
    if [ -f "$CONF.prev" ]; then mv -f "$CONF.prev" "$CONF"; fi
    OLDPORT="$(sed -n 's/^SAVED_PORT=//p' "$CONF" 2>/dev/null | head -1 || true)"
    if [ "$CUR" = "$VER" ]; then WHAT="新设置没有生效"; WAS="原来的设置"; else WHAT="没有升级到 $VER"; WAS="原来的 $CUR"; fi
    if dc up -d --remove-orphans >/dev/null 2>&1 && healthy "${OLDPORT:-$PORT}" 60; then
      die "${WHAT}，已换回${WAS}。按上面的提示处理后再试一次"
    fi
    die "${WHAT}，换回${WAS}后面板仍没有响应，用 $DSN logs 查看日志"
  fi
  die "没有启动成功，按上面的提示处理后重新运行一次"
fi
rm -f "$COMPOSE_FILE.prev" "$CONF.prev"
# 清掉旧版本镜像
{ docker images "$REPO" --format '{{.Tag}}' 2>/dev/null | grep -vx "$VER" | while read -r t; do docker rmi "$REPO:$t" >/dev/null 2>&1 || true; done; } || true

addr() {
  IP="$(curl -fs -m 5 https://api.ipify.org 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}' || true)"   # 都查不到时（Arch、Alpine 没有 hostname -I）也要接着往下走
  info "访问地址：http://${IP:-服务器IP}:$PORT   （记得在防火墙 / 安全组放行 TCP $PORT）"
}
if [ "$MODE" = update ]; then
  if [ "$CUR" = "$VER" ]; then green "设置已生效，版本 $VER，数据保留。"; else green "已升级到 $VER，数据保留。"; fi
  # 还没设过管理员密码（第一次没装成、改好后重跑的）：照样给出访问地址和登录码
  case "$AUTO:$(dc exec -T "$NAME" /app/entrypoint.sh rescue status < /dev/null 2>/dev/null || true)" in
    0:*管理员密码：未设置*) ;;
    *) [ "$ASKIP" != 1 ] || addr; exit 0 ;;   # nlx ip on：写明用哪个地址打开、要放行端口
  esac
else
  green "安装完成（$VER）"
fi
if [ "$IPACCESS" = 1 ]; then addr
else
  info "面板只允许本机访问 127.0.0.1:$PORT，请用 Nginx / Caddy 等反向代理绑定域名；想直接用 IP 访问，运行 $DSN ip on。"
fi
info ""
dc exec -T "$NAME" /app/entrypoint.sh login < /dev/null || true   # 不加 /dev/null 会吃掉 curl | bash 里后面的脚本
info ""
info "常用命令：$DSN status、$DSN logs、$DSN login（重新生成登录码）、$DSN update、$DSN ip on"
[ "$WATCHTOWER" = 1 ] && info "已开启自动更新：每天检查一次新版本。"
exit 0
}
