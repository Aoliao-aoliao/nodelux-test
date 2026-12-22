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

SVC=nodelux-agent
say() { printf '\033[1;32m[nodelux]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[nodelux]\033[0m %s\n' "$*"; }
die() { printf '\033[1;31m[nodelux]\033[0m %s\n' "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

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
    [ "$IS_ROOT" = 1 ] || die "系统级安装要 root：先 sudo -i 再运行（或去掉 NODELUX_INSTALL_SCOPE 装在当前用户下）"
  else
    [ "$IS_ROOT" = 1 ] && die "macOS 默认装在当前用户下，请去掉 sudo 直接运行（开机未登录也要运行时先 export NODELUX_INSTALL_SCOPE=system 再用 sudo）"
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

# ---------- 卸载 ----------
uninstall() {
  local d
  for d in /etc/nodelux /boot/config/plugins/nodelux-agent "$HOME/.nodelux"; do
    [ -f "$d/service.sh" ] && sh "$d/service.sh" remove >/dev/null 2>&1 || true
  done
  if have systemctl; then
    if [ "$IS_ROOT" = 1 ] && [ -f /etc/systemd/system/$SVC.service ]; then
      systemctl disable --now $SVC >/dev/null 2>&1 || true
      rm -f /etc/systemd/system/$SVC.service; systemctl daemon-reload >/dev/null 2>&1 || true
    fi
    if [ -f "$HOME/.config/systemd/user/$SVC.service" ]; then
      systemctl --user disable --now $SVC >/dev/null 2>&1 || true
      rm -f "$HOME/.config/systemd/user/$SVC.service"; systemctl --user daemon-reload >/dev/null 2>&1 || true
    fi
  fi
  if have crontab; then (crontab -l 2>/dev/null | grep -v 'nodelux-agent' || true) | crontab - 2>/dev/null || true; fi
  pkill -f "nodelux-agent run" 2>/dev/null || true
  if [ "$IS_ROOT" = 1 ]; then
    rm -f /usr/local/bin/nodelux-agent /usr/local/bin/nlxa /etc/init.d/$SVC /usr/local/etc/rc.d/nodelux-agent.sh \
      /boot/config/plugins/nodelux-agent.plg /Library/LaunchDaemons/com.nodelux.agent.plist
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
  *) die "未知模式: $MODE（可用 active-report 或 passive）" ;;
esac
if [ "$SCOPE" = user ] && [ "$PLATFORM" != macos ]; then
  [ -f /etc/nodelux/agent.json ] && die "这台机器已经装了系统级探针，当前账号权限不足：请用 root（sudo -i）重新运行"
  warn "不是 root：探针装在当前用户下（$CONF_DIR），基础监控正常；开机自启、网络质量检测和 nlxa 命令受限。用 root 重装会自动转成系统级"
fi

case "$OSNAME" in Linux) OS=linux ;; Darwin) OS=darwin ;; FreeBSD) OS=freebsd ;; *) die "暂不支持此系统: $OSNAME（Windows 请用 PowerShell 安装命令）" ;; esac
case "$(uname -m)" in
  x86_64|amd64) ARCH=amd64 ;;
  aarch64|arm64) ARCH=arm64 ;;
  armv7*|armv8l) ARCH=arm ;;
  armv6*|armv5*|arm) ARCH=armv6 ;;
  i386|i686) ARCH=386 ;;
  mips)
    # uname 不分大小端：看 ELF 头（第 6 字节 1 = 小端）
    if [ "$(od -An -tx1 -j5 -N1 /bin/sh 2>/dev/null | tr -d ' ')" = "01" ]; then ARCH=mipsle; else die "暂不支持 MIPS 大端设备"; fi ;;
  mipsel|mipsle) ARCH=mipsle ;;
  *) die "暂不支持此架构: $(uname -m)" ;;
esac
[ "$OS" = darwin ] && case "$ARCH" in amd64|arm64) ;; *) die "macOS 只支持 Intel 与 Apple 芯片" ;; esac
[ "$OS" = freebsd ] && [ "$ARCH" != amd64 ] && die "FreeBSD 只支持 x86_64"

# ---------- 下载 ----------
mkdir -p "$BIN_DIR" "$CONF_DIR"; chmod 700 "$CONF_DIR"
TMP="$(mktemp)"
if [ -n "${NODELUX_AGENT_FILE:-}" ]; then
  # 手动上传的探针文件（下载不了时用）：同目录有 SHA256SUMS 就校验
  [ -f "$NODELUX_AGENT_FILE" ] || die "找不到探针文件：$NODELUX_AGENT_FILE"
  SUMS="$(dirname "$NODELUX_AGENT_FILE")/SHA256SUMS"
  if [ -f "$SUMS" ] && have sha256sum; then
    WANT="$(grep " \*\?$(basename "$NODELUX_AGENT_FILE")\$" "$SUMS" | awk '{print $1}' | head -1)"
    GOT="$(sha256sum "$NODELUX_AGENT_FILE" | awk '{print $1}')"
    [ -z "$WANT" ] || [ "$WANT" = "$GOT" ] || die "探针文件校验不通过（SHA256SUMS 对不上），请重新下载"
    [ -z "$WANT" ] || say "探针文件校验通过"
  fi
  say "使用本机探针文件：$NODELUX_AGENT_FILE"
  cp -f "$NODELUX_AGENT_FILE" "$TMP"
else
  say "下载探针 ${OS}-${ARCH} ..."
  URL="$PANEL/nodelux/agent/nodelux-agent-${OS}-${ARCH}"
  if have curl; then
    curl -fsSL "$URL" -o "$TMP" || die "下载失败（可手动上传探针文件，见文档「常见问题」）"
  elif have wget; then
    wget -qO "$TMP" "$URL" || die "下载失败（可手动上传探针文件，见文档「常见问题」）"
  elif have uclient-fetch; then
    uclient-fetch -qO "$TMP" "$URL" || die "下载失败（可手动上传探针文件，见文档「常见问题」）"
  else
    die "没有 curl / wget，装一个再试（OpenWrt：opkg update && opkg install curl）"
  fi
fi
# 先停掉旧进程再替换（正在运行的文件有的系统不让覆盖）
[ -f "$HELPER" ] && sh "$HELPER" stop >/dev/null 2>&1 || true
if [ "$SCOPE" = system ] && have systemctl && [ -f /etc/systemd/system/$SVC.service ]; then systemctl stop $SVC >/dev/null 2>&1 || true; fi
cp -f "$TMP" "$BIN.new" && chmod 0755 "$BIN.new" && mv -f "$BIN.new" "$BIN"; rm -f "$TMP"
"$BIN" version >/dev/null 2>&1 || die "探针程序在这台设备上运行不了（架构 $(uname -m)），请确认系统与架构"

say "向面板注册 ..."
EXEC_ARG=""
[ "${NODELUX_ALLOW_EXEC:-0}" = "1" ] && EXEC_ARG="--allow-exec"
"$BIN" register --panel "$PANEL" --key "$KEY" --config "$CONF_DIR/agent.json" --listen "$LISTEN" $EXEC_ARG
RUN="$BIN run --config $CONF_DIR/agent.json"

# ---------- 服务（开机自启） ----------
# service.sh：nlxa 在不是 systemd 的系统上用它重启 / 停止 / 查看 / 卸载
write_helper() { # $1 管理方式，其余从标准输入读 case 分支
  { echo "#!/bin/sh"; echo "# nodelux-agent 服务管理（安装脚本生成；nlxa 会调用）"; echo "case \"\$1\" in"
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
setup_cron() { # 没有服务管理器：后台运行 + 开机 @reboot
  write_helper cron <<EOF
  start) pgrep -f "nodelux-agent run --config $CONF_DIR/" >/dev/null 2>&1 || nohup $RUN >>"$LOG" 2>&1 & ;;
  stop) pkill -f "nodelux-agent run --config $CONF_DIR/" 2>/dev/null; true ;;
  restart) sh "\$0" stop; sleep 1; sh "\$0" start ;;
  status) pgrep -f "nodelux-agent run --config $CONF_DIR/" >/dev/null 2>&1 ;;
  remove) sh "\$0" stop; (crontab -l 2>/dev/null | grep -v 'nodelux-agent' || true) | crontab - 2>/dev/null; true ;;
EOF
  if have crontab; then
    ( (crontab -l 2>/dev/null || true) | grep -v 'nodelux-agent'; echo "@reboot sh $HELPER start # nodelux-agent" ) | crontab - 2>/dev/null \
      || warn "写 crontab 失败：重启后要手动运行 sh $HELPER start"
  else
    warn "没有 crontab：重启后要手动运行 sh $HELPER start"
  fi
  sh "$HELPER" restart
  MANAGER=cron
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
    /etc/init.d/$SVC enable; /etc/init.d/$SVC restart
    MANAGER=procd ;;
  system:unraid)
    # Unraid 的系统盘在内存里：程序和配置放 U 盘（/boot），装成插件，开机由插件拷回来启动；「Plugins」页能看到、能卸载
    cp -f "$BIN" "$CONF_DIR/nodelux-agent"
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
  start) pgrep -f "nodelux-agent run" >/dev/null 2>&1 || nohup /usr/local/bin/nodelux-agent run --config /etc/nodelux/agent.json >>/var/log/nodelux-agent.log 2>&1 & ;;
  stop) pkill -f "nodelux-agent run" 2>/dev/null; true ;;
  restart) sh "\$0" stop; sleep 1; sh "\$0" start ;;
  status) pgrep -f "nodelux-agent run" >/dev/null 2>&1 ;;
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
    write_helper synology <<EOF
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
    launchctl bootout system/com.nodelux.agent >/dev/null 2>&1 || true
    launchctl bootstrap system "$PL"
    write_helper launchd <<EOF
  start) launchctl kickstart system/com.nodelux.agent ;;
  stop) launchctl kill TERM system/com.nodelux.agent ;;
  restart) launchctl kickstart -k system/com.nodelux.agent ;;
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
    launchctl bootout "$U/com.nodelux.agent" >/dev/null 2>&1 || true
    launchctl bootstrap "$U" "$PL"
    write_helper launchd <<EOF
  start) launchctl kickstart $U/com.nodelux.agent ;;
  stop) launchctl kill TERM $U/com.nodelux.agent ;;
  restart) launchctl kickstart -k $U/com.nodelux.agent ;;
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
  remove) systemctl --user disable --now $SVC; rm -f "$HOME/.config/systemd/user/$SVC.service"; systemctl --user daemon-reload ;;
EOF
      MANAGER=systemd-user
    else
      setup_cron
    fi ;;
esac

if [ "$SCOPE" = system ] && [ "$PLATFORM" != unraid ]; then
  ln -sf "$BIN" "$BIN_DIR/nlxa"   # 节点上的管理命令：sudo nlxa
fi
[ "$PLATFORM" = unraid ] && ln -sf /usr/local/bin/nodelux-agent /usr/local/bin/nlxa

case "$MANAGER" in
  systemd) say "安装完成，探针已启动（systemctl status $SVC 查看状态）" ;;
  procd) say "安装完成，探针已启动并设为开机自启（OpenWrt：/etc/init.d/$SVC）" ;;
  openrc) say "安装完成，探针已启动并设为开机自启（rc-service $SVC status 查看状态）" ;;
  unraid) say "安装完成：「Plugins」页会出现 nodelux-agent，重启 Unraid 后自动运行（安全模式除外）" ;;
  synology) say "安装完成，探针已启动；升级 DSM 后会自动恢复" ;;
  launchd) say "安装完成，探针已启动（launchd：com.nodelux.agent）" ;;
  systemd-user) say "安装完成，探针在当前用户下运行（systemctl --user status $SVC）" ;;
  cron) say "安装完成，探针在后台运行，开机由 cron 拉起（日志 $LOG）" ;;
esac
[ "$LISTEN" = "0" ] || say "被动模式：探针监听 $LISTEN 端口，面板会来连接。请在防火墙 / 安全组放行该端口（建议只放行面板的 IP）"
[ "$SCOPE" = system ] && [ "$PLATFORM" != macos ] && say "管理探针：sudo nlxa（查看状态、开关运行脚本、重启、升级、卸载）"
exit 0
