#!/usr/bin/env bash
# Nodelux 探针安装脚本（作者：草丛）
#   主动模式：curl -fsSL <面板>/nodelux/install-nodelux-agent.sh | bash -s -- '<安装授权>' '<面板地址>' 'active-report'
#   被动模式：... | bash -s -- '<安装授权>' '<面板地址>'                 （默认 9999 端口）
#             ... | bash -s -- '<安装授权>' '<面板地址>' 'passive' '<端口>'
#   卸载：    curl -fsSL <面板>/nodelux/install-nodelux-agent.sh | bash -s -- uninstall
# 自动识别：systemd、OpenWrt（procd）、Alpine 等（OpenRC）、群晖 DSM、Unraid、macOS（launchd）、没有服务管理器的系统（cron）。
# 不是 root 时装在当前用户下（~/.nodelux）：基础监控正常，开机自启尽量配置（systemd --user 或 cron），没有 nlxa 命令。
# 环境变量：NODELUX_INSTALL_SCOPE=system（macOS 装成开机即运行的系统级探针，要 root）、NODELUX_ALLOW_EXEC=1、NODELUX_AGENT_FILE=本机探针文件
set -euo pipefail
# 变量后面紧跟中文时要写成 ${变量}：苹果自带的 bash 3.2 会把中文的第一个字节当成变量名的一部分，直接报错退出

SVC=nodelux-agent
say() { printf '\033[1;32m[nodelux]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[nodelux]\033[0m %s\n' "$*"; }
die() { printf '\033[1;31m[nodelux]\033[0m %s\n' "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

# 按命令行内容找探针进程、停掉它们。精简系统没有 pgrep，就翻 /proc。service.sh 里也要用，所以放在变量里
PROC_FN='pids() { # 命令行里带 $1 的进程号
  if command -v pgrep >/dev/null 2>&1; then pgrep -f "$1" || :; return 0; fi
  for p in /proc/[0-9]*; do
    case "$( { tr "\000" " " < "$p/cmdline"; } 2>/dev/null )" in *"$1"*) echo "${p#/proc/}" ;; esac
  done
}
stop_pids() { # 停掉命令行里带 $1 的进程，5 秒还没退出就强制结束
  n=0
  while p="$(pids "$1")"; [ -n "$p" ] && [ $n -lt 8 ]; do
    case $n in 0) kill $p ;; 5) kill -9 $p ;; esac 2>/dev/null || :
    n=$((n+1)); sleep 1
  done
}'
eval "$PROC_FN"

OSNAME="$(uname -s)"
IS_ROOT=0; [ "$(id -u)" = "0" ] && IS_ROOT=1

# ---------- 系统识别 ----------
PLATFORM=linux
if [ "$OSNAME" = "Darwin" ]; then PLATFORM=macos
elif [ "$OSNAME" = "FreeBSD" ]; then PLATFORM=freebsd
elif [ -f /etc/openwrt_release ]; then PLATFORM=openwrt
elif [ -f /etc/unraid-version ]; then PLATFORM=unraid
elif [ -f /etc/synoinfo.conf ] || [ -f /etc.defaults/synoinfo.conf ]; then PLATFORM=synology
elif [ -f /etc/alpine-release ]; then PLATFORM=alpine
fi

# 系统级（root）还是用户级
SCOPE=system
if [ "$PLATFORM" = "macos" ]; then
  if [ "${NODELUX_INSTALL_SCOPE:-}" = "system" ]; then
    [ "$IS_ROOT" = 1 ] || die "系统级安装要 root：把安装命令里的 bash 换成 sudo NODELUX_INSTALL_SCOPE=system bash 再运行"
  else
    [ "$IS_ROOT" = 1 ] && [ "${1:-}" != uninstall ] && die "macOS 默认装在当前用户下，请去掉 sudo 直接运行（开机未登录也要运行：把安装命令里的 bash 换成 sudo NODELUX_INSTALL_SCOPE=system bash）"
    SCOPE=user
  fi
elif [ "$IS_ROOT" != 1 ]; then
  SCOPE=user
fi

if [ "$SCOPE" = system ]; then
  BIN_DIR=/usr/local/bin; CONF_DIR=/etc/nodelux; LOG=/var/log/nodelux-agent.log
  [ "$PLATFORM" = unraid ] && CONF_DIR=/boot/config/plugins/nodelux-agent   # 内存系统：配置放 U 盘上，开机再链回 /etc/nodelux
else
  BIN_DIR="$HOME/.nodelux"; CONF_DIR="$HOME/.nodelux"; LOG="$HOME/.nodelux/agent.log"
fi
BIN="$BIN_DIR/nodelux-agent"
HELPER="$CONF_DIR/service.sh"

# ---------- 各账号下的用户级探针（root 才用得到） ----------
user_agents() { # 每行一个：账号 家目录
  local h u
  { cut -d: -f6 /etc/passwd; ls -d /home/* /Users/*; } 2>/dev/null | sort -u | while read -r h; do
    [ -f "$h/.nodelux/agent.json" ] && [ ! -L "$h/.nodelux" ] || continue
    u="$(ls -ld "$h/.nodelux" | awk '{print $3}')"
    [ "$u" = root ] || ! id "$u" >/dev/null 2>&1 || echo "$u $h"
  done || true
}
drop_user_agent() { # 账号 家目录。那里的脚本是用户自己能改的，只能以他的身份运行
  local uid c; uid="$(id -u "$1")"
  c="cd /; HOME='$2' XDG_RUNTIME_DIR=/run/user/$uid sh '$2/.nodelux/service.sh' remove"
  if [ "$OSNAME" = Darwin ]; then launchctl bootout "gui/$uid/com.nodelux.agent" >/dev/null 2>&1 || true; fi
  if have runuser; then runuser -u "$1" -- sh -c "$c"; elif have sudo; then sudo -u "$1" sh -c "$c"
  elif [ "$OSNAME" = FreeBSD ]; then su -m "$1" -c "sh -c \"$c\""   # FreeBSD 的 su 参数不一样（-s 是别的意思）；-m 用的是 root 自己的 shell，可能是 csh，所以再套一层 sh
  else su -s /bin/sh -c "$c" "$1"; fi </dev/null >/dev/null 2>&1 || true
  stop_pids "$2/.nodelux/nodelux-agent run"
  rm -rf "$2/.nodelux"
}

# ---------- 卸载 ----------
uninstall() {
  local d u h p
  if [ "$IS_ROOT" = 1 ]; then
    user_agents | while read -r u h; do
      if [ "$u" = "${SUDO_USER:-}" ]; then drop_user_agent "$u" "$h"
      else warn "账号 $u 下还有一个探针，没有动它；要卸载就切到那个账号再运行一次"; fi
    done || true
  elif [ -e /usr/local/bin/nodelux-agent ]; then
    [ -d "$HOME/.nodelux" ] || die "这台机器装的是系统级探针，卸载要 root：把命令里的 bash 换成 sudo bash 再运行"
    warn "这台机器还装了系统级探针，没有动它；要卸载得用 root"
  fi
  for d in /etc/nodelux /boot/config/plugins/nodelux-agent "$HOME/.nodelux"; do
    [ -O "$d/service.sh" ] && sh "$d/service.sh" remove >/dev/null 2>&1 || true
  done
  if have systemctl; then
    if [ "$IS_ROOT" = 1 ] && [ -f /etc/systemd/system/$SVC.service ]; then
      systemctl disable --now $SVC >/dev/null 2>&1 || true
      rm -f /etc/systemd/system/$SVC.service; systemctl daemon-reload >/dev/null 2>&1 || true
    fi
    if [ -f "$HOME/.config/systemd/user/$SVC.service" ]; then
      systemctl --user disable --now $SVC >/dev/null 2>&1 || true
      rm -f "$HOME/.config/systemd/user/$SVC.service" "$HOME/.config/systemd/user/default.target.wants/$SVC.service"; systemctl --user daemon-reload >/dev/null 2>&1 || true   # 这个账号没登录时 disable 不了，自启的链接要自己删
    fi
  fi
  if have crontab; then (crontab -l 2>/dev/null | grep -v 'nodelux-agent' || true) | crontab - 2>/dev/null || true; fi
  for d in "$HOME/.nodelux" /usr/local/bin; do
    p="$(pids "$d/nodelux-agent run")"; [ -z "$p" ] || kill $p 2>/dev/null || true
  done
  if [ "$IS_ROOT" = 1 ]; then
    # .old 是在线升级留下的旧版本
    rm -f /usr/local/bin/nodelux-agent /usr/local/bin/nodelux-agent.old /usr/local/bin/nodelux-agent.new /usr/local/bin/nlxa \
      /var/log/nodelux-agent.log /etc/init.d/$SVC /usr/local/etc/rc.d/nodelux-agent.sh \
      /boot/config/plugins/nodelux-agent.plg /Library/LaunchDaemons/com.nodelux.agent.plist
    [ ! -L /usr/bin/nlxa ] || [ -e /usr/bin/nlxa ] || rm -f /usr/bin/nlxa   # 链到上面删掉的程序的：断了就删
    rm -rf /etc/nodelux /boot/config/plugins/nodelux-agent
  fi
  rm -f "$HOME/Library/LaunchAgents/com.nodelux.agent.plist"
  rm -rf "$HOME/.nodelux"
  say "已卸载（节点和历史数据还在面板上）"
}
if [ "${1:-}" = "uninstall" ]; then uninstall; exit 0; fi

# ---------- 参数 ----------
KEY="${1:-}"; PANEL="${2:-}"; MODE="${3:-passive}"; PORT="${4:-9999}"
[ -n "$KEY" ] && [ -n "$PANEL" ] || die "用法: bash -s -- <安装授权> <面板地址> [active-report|passive] [端口]"
PANEL="${PANEL%/}"
LISTEN=0
case "$MODE" in
  active|active-report) LISTEN=0 ;;
  passive)
    case "$PORT" in ''|*[!0-9]*) die "端口无效: $PORT" ;; esac
    [ "$PORT" -ge 1 ] && [ "$PORT" -le 65535 ] || die "端口无效: $PORT"
    LISTEN="$PORT" ;;
  *) die "未知模式: ${MODE}（可用 active-report 或 passive）" ;;
esac
if [ "$SCOPE" = user ] && [ -e /usr/local/bin/nodelux-agent ]; then   # /etc/nodelux 普通账号看不到里面，只能看程序在不在
  [ "$PLATFORM" = macos ] && die "这台机器已经装了系统级探针，重装要 root：把安装命令里的 bash 换成 sudo NODELUX_INSTALL_SCOPE=system bash 再运行"
  die "这台机器已经装了系统级探针，当前账号权限不足：请用 root（sudo -i）重新运行"
fi
if [ "$SCOPE" = user ] && [ "$PLATFORM" = macos ]; then
  warn "探针装在当前用户下（${CONF_DIR}），登录后运行。路由检测要装成系统级：把安装命令里的 bash 换成 sudo NODELUX_INSTALL_SCOPE=system bash 再运行"
elif [ "$SCOPE" = user ]; then
  warn "不是 root：探针装在当前用户下（${CONF_DIR}），基础监控正常；开机自启、网络质量检测和 nlxa 命令受限。用 root 重装会自动转成系统级"
fi

case "$OSNAME" in Linux) OS=linux ;; Darwin) OS=darwin ;; FreeBSD) OS=freebsd ;; *) die "暂不支持此系统: ${OSNAME}（Windows 请用 PowerShell 安装命令）" ;; esac
case "$(uname -m)" in
  x86_64|amd64) ARCH=amd64 ;;
  aarch64|arm64) ARCH=arm64 ;;
  armv7*|armv8l) ARCH=arm ;;
  armv6*|armv5*|arm) ARCH=armv6 ;;
  i386|i686) ARCH=386 ;;
  mips)
    # uname 不分大小端：看 ELF 头（第 6 字节 1 = 小端）。OpenWrt 默认没有 od，用 dd
    if [ "$(dd if=/bin/sh bs=1 skip=5 count=1 2>/dev/null)" = "$(printf '\001')" ]; then ARCH=mipsle; else die "暂不支持 MIPS 大端设备"; fi ;;
  mipsel|mipsle) ARCH=mipsle ;;
  *) die "暂不支持此架构: $(uname -m)" ;;
esac
[ "$OS" = darwin ] && case "$ARCH" in amd64|arm64) ;; *) die "macOS 只支持 Intel 与 Apple 芯片" ;; esac
[ "$OS" = freebsd ] && [ "$ARCH" != amd64 ] && die "FreeBSD 只支持 x86_64"

# ---------- 下载 ----------
mkdir -p "$BIN_DIR" "$CONF_DIR"; chmod 700 "$CONF_DIR"
TMP="$(mktemp)"; NEW="$BIN.tmp"
dl_fail() { # 下载没成功：先看是不是临时目录写不下了（探针不到 10 MB）
  if have dd && ! dd if=/dev/zero of="$TMP" bs=65536 count=160 >/dev/null 2>&1; then die "下载失败，写不进 ${TMP%/*}：磁盘空间不足或目录只读"; fi
  die "下载失败（可手动上传探针文件，见文档「常见问题」）"
}
STOPPED=0
finish() { # 没装成（包括中途按 Ctrl+C）：清掉临时文件，把停掉的旧探针重新拉起来
  rm -f "$TMP" "$NEW" || true
  rmdir "$CONF_DIR" 2>/dev/null || true   # 第一次装就失败时留下的空目录
  [ "$STOPPED" = 1 ] || return 0
  if [ "$SCOPE" = system ] && have systemctl && [ -f /etc/systemd/system/$SVC.service ]; then systemctl start $SVC
  else sh "$HELPER" start; fi >/dev/null 2>&1 </dev/null \
    && warn "这次没有装成，已把原来的探针重新启动" || warn "这次没有装成，原来的探针也没能启动，请再运行一次安装命令"
}
trap finish EXIT
if [ -n "${NODELUX_AGENT_FILE:-}" ]; then
  # 手动上传的探针文件（下载不了时用）：同目录有 SHA256SUMS 就校验
  [ -f "$NODELUX_AGENT_FILE" ] || die "找不到探针文件：$NODELUX_AGENT_FILE"
  SUMS="$(dirname "$NODELUX_AGENT_FILE")/SHA256SUMS"
  if [ -f "$SUMS" ] && have sha256sum; then
    WANT="$(grep " \*\?$(basename "$NODELUX_AGENT_FILE")\$" "$SUMS" | awk '{print $1}' | head -1 || true)"
    GOT="$(sha256sum "$NODELUX_AGENT_FILE" | awk '{print $1}')"
    [ -z "$WANT" ] || [ "$WANT" = "$GOT" ] || die "探针文件校验不通过（SHA256SUMS 对不上），请重新下载"
    if [ -n "$WANT" ]; then say "探针文件校验通过"; else warn "SHA256SUMS 里没有 $(basename "$NODELUX_AGENT_FILE") 这个文件名（改过名？），跳过校验"; fi
  fi
  say "使用本机探针文件：$NODELUX_AGENT_FILE"
  cp -f "$NODELUX_AGENT_FILE" "$TMP"
else
  say "下载探针 ${OS}-${ARCH} ..."
  URL="$PANEL/nodelux/agent/nodelux-agent-${OS}-${ARCH}"
  if have curl; then
    curl -fsSL "$URL" -o "$TMP" || dl_fail
  elif have wget; then
    wget -qO "$TMP" "$URL" || dl_fail
  elif have uclient-fetch; then
    uclient-fetch -qO "$TMP" "$URL" || dl_fail
  else
    die "没有 curl / wget，装一个再试（OpenWrt：opkg update && opkg install curl）"
  fi
fi
# 先放成临时文件试运行：文件不对、磁盘满了，都不影响正在跑的旧探针
cp -f "$TMP" "$NEW" && chmod 0755 "$NEW" || die "写不进 ${BIN_DIR}：磁盘空间不足或目录只读"
rm -f "$TMP"
"$NEW" version >/dev/null 2>&1 || die "探针程序在这台设备上运行不了（架构 $(uname -m)），请确认系统与架构"

say "向面板注册 ..."
# 先停掉旧探针再注册：它还连着时去注册，面板可能把这台当成另一台机器
if [ -f "$HELPER" ]; then STOPPED=1; sh "$HELPER" stop >/dev/null 2>&1 </dev/null || true; fi
if [ "$SCOPE" = system ] && have systemctl && [ -f /etc/systemd/system/$SVC.service ]; then STOPPED=1; systemctl stop $SVC >/dev/null 2>&1 || true; fi
have pkill || stop_pids "$BIN run"   # 以前装的 service.sh 只会用 pkill 停
EXEC_ARG=""
[ "${NODELUX_ALLOW_EXEC:-0}" = "1" ] && EXEC_ARG="--allow-exec"
"$NEW" register --panel "$PANEL" --key "$KEY" --config "$CONF_DIR/agent.json" --listen "$LISTEN" $EXEC_ARG
mv -f "$NEW" "$BIN"
RUN="$BIN run --config $CONF_DIR/agent.json"

# ---------- 服务（开机自启） ----------
# service.sh：nlxa 在不是 systemd 的系统上用它重启 / 停止 / 查看 / 卸载
write_helper() { # $1 管理方式，其余从标准输入读 case 分支
  { echo "#!/bin/sh"; echo "# nodelux-agent 服务管理（安装脚本生成；nlxa 会调用）"; printf '%s\n' "$PROC_FN"; echo "case \"\$1\" in"
    echo "  manager) echo $1 ;;"; cat; echo "esac"; } > "$HELPER"
  chmod 700 "$HELPER"
}
MANAGER=""
setup_systemd() {
  cat > /etc/systemd/system/$SVC.service <<EOF
[Unit]
Description=Nodelux Agent
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=$RUN
Restart=always
RestartSec=5
User=root

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable $SVC >/dev/null 2>&1
  systemctl restart $SVC
  MANAGER=systemd
}
cron_on() { # cron 在不在运行：看 /proc 里的进程名（精简系统不一定有 pgrep）；FreeBSD 没有 /proc，用 pgrep
  grep -qxE 'crond?' /proc/[0-9]*/comm 2>/dev/null || pgrep -x cron >/dev/null 2>&1
}
setup_cron() { # 没有服务管理器：后台运行 + 开机 @reboot + 每 5 分钟看一眼，意外退出了就重新拉起（错开 20 秒，免得和开机那次撞上）
  local pat="nodelux-agent run --config $CONF_DIR/"
  write_helper cron <<EOF
  start) [ -n "\$(pids "$pat")" ] || { nohup $RUN >>"$LOG" 2>&1 </dev/null & } ;;
  stop) stop_pids "$pat" ;;
  restart) sh "\$0" stop; sh "\$0" start ;;
  status) [ -n "\$(pids "$pat")" ] ;;
  remove) sh "\$0" stop; (crontab -l 2>/dev/null | grep -v 'nodelux-agent' || true) | crontab - 2>/dev/null; true ;;
EOF
  CRON=0
  if have crontab; then
    if ( (crontab -l 2>/dev/null || true) | grep -v 'nodelux-agent'; echo "@reboot sh $HELPER start # nodelux-agent"; echo "*/5 * * * * sleep 20; sh $HELPER start # nodelux-agent" ) | crontab - 2>/dev/null; then CRON=1
    else warn "写 crontab 失败：重启后要手动运行 sh $HELPER start"; fi
    if [ "$CRON" = 1 ] && ! cron_on; then
      CRON=0; warn "没看到系统的定时服务 cron 在运行：重启后探针不会自己起来，要手动运行 sh ${HELPER} start。用 root 打开 cron 就能自启（Alpine：rc-update add crond && rc-service crond start）"
    fi
  else
    warn "没有 crontab：重启后要手动运行 sh $HELPER start"
  fi
  sh "$HELPER" restart
  MANAGER=cron
}
# launchd 会把退出的探针马上拉起来，所以 service.sh 的 stop 要让它不再管这个探针（bootout），start 时再加载回来
boot_launchd() { # 域 配置文件。旧的刚停下时马上启动会报错，多试几次
  local i
  launchctl bootout "$1/com.nodelux.agent" >/dev/null 2>&1 || true
  for i in 1 2 3 4 5; do
    if launchctl bootstrap "$1" "$2" 2>/dev/null; then return 0; fi
    sleep 1
  done
  launchctl bootstrap "$1" "$2" || die "launchd 没能启动探针（装在当前用户下时，这个用户要先登录桌面）"
}

case "$SCOPE:$PLATFORM" in
  system:openwrt)
    cat > /etc/init.d/$SVC <<EOF
#!/bin/sh /etc/rc.common
# Nodelux Agent（procd）
START=99
STOP=10
USE_PROCD=1
start_service() {
	procd_open_instance
	procd_set_param command $BIN run --config $CONF_DIR/agent.json
	procd_set_param respawn 3600 5 0
	procd_set_param stdout 1
	procd_set_param stderr 1
	procd_close_instance
}
EOF
    chmod 755 /etc/init.d/$SVC
    write_helper procd <<EOF
  start|stop|restart) /etc/init.d/$SVC "\$1" ;;
  status) pgrep -f "nodelux-agent run" >/dev/null 2>&1 ;;
  remove) /etc/init.d/$SVC stop; /etc/init.d/$SVC disable; rm -f /etc/init.d/$SVC ;;
EOF
    /etc/init.d/$SVC enable; /etc/init.d/$SVC stop >/dev/null 2>&1 || true; /etc/init.d/$SVC start   # 第一次装时还没有这个服务，直接 restart 会显示一行报错
    MANAGER=procd ;;
  system:unraid)
    # Unraid 的系统盘在内存里：程序和配置放 U 盘（/boot），装成插件，开机由插件拷回来启动；「Plugins」页能看到、能卸载
    cp -f "$BIN" "$CONF_DIR/nodelux-agent.new" && mv -f "$CONF_DIR/nodelux-agent.new" "$CONF_DIR/nodelux-agent" || die "写不进 U 盘（${CONF_DIR}）：空间不足或只读"
    cat > /boot/config/plugins/nodelux-agent.plg <<'EOF'
<?xml version='1.0' standalone='yes'?>
<!DOCTYPE PLUGIN [
<!ENTITY name "nodelux-agent">
<!ENTITY version "1">
]>
<PLUGIN name="&name;" author="Nodelux" version="&version;" min="6.9.0">
<CHANGES>Nodelux Agent（Nodelux 探针）</CHANGES>
<FILE Run="/bin/bash">
<INLINE>
mkdir -p /usr/local/bin
ln -sfn /boot/config/plugins/nodelux-agent /etc/nodelux
cp -f /boot/config/plugins/nodelux-agent/nodelux-agent /usr/local/bin/nodelux-agent
chmod 755 /usr/local/bin/nodelux-agent
ln -sf /usr/local/bin/nodelux-agent /usr/local/bin/nlxa
sh /boot/config/plugins/nodelux-agent/service.sh start
</INLINE>
</FILE>
<FILE Run="/bin/bash" Method="remove">
<INLINE>
sh /boot/config/plugins/nodelux-agent/service.sh stop
rm -rf /boot/config/plugins/nodelux-agent /etc/nodelux /usr/local/bin/nodelux-agent /usr/local/bin/nlxa
</INLINE>
</FILE>
</PLUGIN>
EOF
    write_helper unraid <<EOF
  start) [ -n "\$(pids "nodelux-agent run")" ] || { nohup /usr/local/bin/nodelux-agent run --config /etc/nodelux/agent.json >>/var/log/nodelux-agent.log 2>&1 </dev/null & } ;;
  stop) stop_pids "nodelux-agent run" ;;
  restart) sh "\$0" stop; sh "\$0" start ;;
  status) [ -n "\$(pids "nodelux-agent run")" ] ;;
  remove) sh "\$0" stop; rm -f /boot/config/plugins/nodelux-agent.plg ;;
EOF
    ln -sfn "$CONF_DIR" /etc/nodelux
    sh "$HELPER" restart
    MANAGER=unraid ;;
  system:synology)
    # DSM 7 有 systemd；升级 DSM 可能清掉 /etc/systemd 里的服务，用 /usr/local/etc/rc.d 开机检查并恢复
    if have systemctl; then setup_systemd; else setup_cron; fi
    mkdir -p /usr/local/etc/rc.d
    cat > /usr/local/etc/rc.d/nodelux-agent.sh <<EOF
#!/bin/sh
# Nodelux Agent：DSM 升级后自动恢复服务
case "\$1" in
  start)
    if command -v systemctl >/dev/null 2>&1 && [ ! -f /etc/systemd/system/$SVC.service ] && [ -f /etc/nodelux/agent.json ]; then
      printf '[Unit]\nDescription=Nodelux Agent\nAfter=network-online.target\n\n[Service]\nExecStart=$RUN\nRestart=always\nRestartSec=5\nUser=root\n\n[Install]\nWantedBy=multi-user.target\n' > /etc/systemd/system/$SVC.service
      systemctl daemon-reload; systemctl enable --now $SVC
    fi ;;
esac
EOF
    chmod 755 /usr/local/etc/rc.d/nodelux-agent.sh
    have systemctl && write_helper synology <<EOF
  start|stop|restart) systemctl "\$1" $SVC ;;
  status) systemctl is-active --quiet $SVC ;;
  remove) rm -f /usr/local/etc/rc.d/nodelux-agent.sh ;;
EOF
    MANAGER=synology ;;
  system:macos)
    PL=/Library/LaunchDaemons/com.nodelux.agent.plist
    cat > "$PL" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.nodelux.agent</string>
  <key>ProgramArguments</key><array><string>$BIN</string><string>run</string><string>--config</string><string>$CONF_DIR/agent.json</string></array>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$LOG</string><key>StandardErrorPath</key><string>$LOG</string>
</dict></plist>
EOF
    boot_launchd system "$PL"
    write_helper launchd <<EOF
  start) launchctl print system/com.nodelux.agent >/dev/null 2>&1 || launchctl bootstrap system $PL; launchctl kickstart system/com.nodelux.agent ;;
  stop) launchctl bootout system/com.nodelux.agent ;;
  restart) launchctl kickstart -k system/com.nodelux.agent || sh "\$0" start ;;
  status) launchctl print system/com.nodelux.agent 2>/dev/null | grep -q 'state = running' ;;
  remove) launchctl bootout system/com.nodelux.agent; rm -f $PL ;;
EOF
    MANAGER=launchd ;;
  user:macos)
    PL="$HOME/Library/LaunchAgents/com.nodelux.agent.plist"; mkdir -p "$HOME/Library/LaunchAgents"
    cat > "$PL" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.nodelux.agent</string>
  <key>ProgramArguments</key><array><string>$BIN</string><string>run</string><string>--config</string><string>$CONF_DIR/agent.json</string></array>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$LOG</string><key>StandardErrorPath</key><string>$LOG</string>
</dict></plist>
EOF
    U="gui/$(id -u)"
    boot_launchd "$U" "$PL"
    write_helper launchd <<EOF
  start) launchctl print $U/com.nodelux.agent >/dev/null 2>&1 || launchctl bootstrap $U "$PL"; launchctl kickstart $U/com.nodelux.agent ;;
  stop) launchctl bootout $U/com.nodelux.agent ;;
  restart) launchctl kickstart -k $U/com.nodelux.agent || sh "\$0" start ;;
  status) launchctl print $U/com.nodelux.agent 2>/dev/null | grep -q 'state = running' ;;
  remove) launchctl bootout $U/com.nodelux.agent; rm -f "$PL" ;;
EOF
    MANAGER=launchd ;;
  system:*)
    if have systemctl && [ -d /run/systemd/system ]; then
      setup_systemd
    elif have openrc-run || [ -x /sbin/openrc-run ]; then
      # Alpine 等 OpenRC 系统
      cat > /etc/init.d/$SVC <<EOF
#!/sbin/openrc-run
description="Nodelux Agent"
command="$BIN"
command_args="run --config $CONF_DIR/agent.json"
supervisor=supervise-daemon
respawn_delay=5
output_log="$LOG"
error_log="$LOG"
depend() {
	need net
	after firewall
}
EOF
      chmod 755 /etc/init.d/$SVC
      write_helper openrc <<EOF
  start|stop|restart) rc-service $SVC "\$1" ;;
  status) rc-service $SVC status >/dev/null 2>&1 ;;
  remove) rc-service $SVC stop; rc-update del $SVC default; rm -f /etc/init.d/$SVC ;;
EOF
      rc-update add $SVC default >/dev/null 2>&1 || true
      rc-service $SVC restart >/dev/null 2>&1 || rc-service $SVC start
      MANAGER=openrc
    else
      setup_cron
    fi ;;
  user:*)
    if have systemctl && systemctl --user show-environment >/dev/null 2>&1; then
      mkdir -p "$HOME/.config/systemd/user"
      cat > "$HOME/.config/systemd/user/$SVC.service" <<EOF
[Unit]
Description=Nodelux Agent（用户级）

[Service]
ExecStart=$RUN
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
EOF
      systemctl --user daemon-reload
      systemctl --user enable $SVC >/dev/null 2>&1
      systemctl --user restart $SVC
      loginctl enable-linger "$(id -un)" >/dev/null 2>&1 || warn "没法开启开机自启（loginctl enable-linger 要管理员）：重启后要登录一次探针才会运行"
      write_helper systemd-user <<EOF
  start|stop|restart) systemctl --user "\$1" $SVC ;;
  status) systemctl --user is-active --quiet $SVC ;;
  remove) systemctl --user disable --now $SVC; rm -f "$HOME/.config/systemd/user/$SVC.service" "$HOME/.config/systemd/user/default.target.wants/$SVC.service"; systemctl --user daemon-reload ;;
EOF
      MANAGER=systemd-user
    else
      setup_cron
    fi ;;
esac
STOPPED=0   # 新探针已经跑起来了

if [ "$SCOPE" = system ] && [ "$PLATFORM" != unraid ]; then
  ln -sf "$BIN" "$BIN_DIR/nlxa"   # 节点上的管理命令：sudo nlxa
  # OpenWrt 的 PATH 里没有 /usr/local/bin，CentOS、Rocky 这类系统的 sudo 也不认它：再链一份到 /usr/bin
  if ! have nlxa || { have sudo && ! sudo -n sh -c 'command -v nlxa' >/dev/null 2>&1 </dev/null; }; then ln -sf "$BIN" /usr/bin/nlxa 2>/dev/null || true; fi
fi
[ "$PLATFORM" = unraid ] && ln -sf /usr/local/bin/nodelux-agent /usr/local/bin/nlxa

# 以前用普通账号装过的：系统级已经在跑，停掉旧的，免得同一台机器在面板上有两个节点
if [ "$SCOPE" = system ]; then
  user_agents | while read -r u h; do
    if grep -qF "\"$PANEL\"" "$h/.nodelux/agent.json"; then
      drop_user_agent "$u" "$h"
      say "已停用账号 $u 下的旧探针。面板上如果还留着它原来的节点（离线），可以删掉"
    else
      warn "账号 $u 下还有一个连着其他面板地址的探针，没有动它；不用了就切到那个账号运行卸载命令"
    fi
  done || true
fi

case "$MANAGER" in
  systemd) say "安装完成，探针已启动（systemctl status $SVC 查看状态）" ;;
  procd) say "安装完成，探针已启动并设为开机自启（OpenWrt：/etc/init.d/${SVC}）" ;;
  openrc) say "安装完成，探针已启动并设为开机自启（rc-service $SVC status 查看状态）" ;;
  unraid) say "安装完成：「Plugins」页会出现 nodelux-agent，重启 Unraid 后自动运行（安全模式除外）" ;;
  synology) say "安装完成，探针已启动；升级 DSM 后会自动恢复" ;;
  launchd) say "安装完成，探针已启动（launchd：com.nodelux.agent）" ;;
  systemd-user) say "安装完成，探针在当前用户下运行（systemctl --user status ${SVC}）" ;;
  cron) if [ "$CRON" = 1 ]; then say "安装完成，探针在后台运行，开机由 cron 拉起（日志 ${LOG}）"; else say "安装完成，探针在后台运行（日志 ${LOG}）"; fi ;;
esac
if [ "$LISTEN" != 0 ]; then
  say "被动模式：探针监听 $LISTEN 端口，面板会来连接。请在防火墙 / 安全组放行该端口（建议只放行面板的 IP）"
  FW="$(LC_ALL=C ufw status 2>/dev/null || true)"; C=""   # 系统防火墙开着、还没放行这个端口的，写出放行的命令
  if [[ $FW == "Status: active"* ]]; then grep -qE "^$LISTEN(/tcp)? +ALLOW" <<<"$FW" || C="ufw allow from 面板IP to any port $LISTEN proto tcp"
  elif firewall-cmd --state >/dev/null 2>&1; then C="firewall-cmd --permanent --add-rich-rule='rule family=ipv4 source address=面板IP port port=$LISTEN protocol=tcp accept' && firewall-cmd --reload"; fi
  [ -z "$C" ] || say "这台机器开着系统防火墙，把下面的「面板IP」换成面板服务器的 IP，再运行就能放行：$C"
fi
SUDO="sudo "; have sudo || SUDO=""   # OpenWrt、Alpine 这类系统没有 sudo
[ "$SCOPE" = system ] && [ "$PLATFORM" != macos ] && say "管理探针：${SUDO}nlxa（查看状态、开关运行脚本、重启、升级、卸载）"
exit 0
