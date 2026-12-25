#!/usr/bin/env bash
# Nodelux 面板救援脚本：忘记密码、被随机入口或两步验证锁在外面时，在面板服务器上运行。
#   curl -fsSL --retry 5 https://raw.githubusercontent.com/Aoliao-aoliao/nodelux/main/scripts/reset-password.sh -o reset-password.sh && bash reset-password.sh [--install-dir 目录]
# 也可以用 nlx reset-password（安装 / 更新过面板后自带）。
# 支持 Docker 版和直装版；SQLite 会先备份数据库，PostgreSQL 也能用（不做文件备份，请自行备份）。
set -u
red()   { printf '\033[1;31m%s\033[0m\n' "$*"; }
green() { printf '\033[1;32m%s\033[0m\n' "$*"; }
TTY=0; { : </dev/tty; } 2>/dev/null && TTY=1   # 有终端就从终端读（脚本用管道运行时也能交互）
ask()   { local v; if [ $TTY = 1 ]; then read -r -p "$1" v </dev/tty; else read -r v; printf '%s' "$1" >&2; fi; printf '%s' "$v"; }
asks()  { local v; if [ $TTY = 1 ]; then read -r -s -p "$1" v </dev/tty; else read -r v; printf '%s' "$1" >&2; fi; echo >&2; printf '%s' "$v"; }

[ "$(id -u)" = 0 ] || { red "请用 root 运行（或在命令前加 sudo）"; exit 1; }

DIR=""
while [ $# -gt 0 ]; do
  case "$1" in
    --install-dir) DIR="${2:-}"; shift ;;
    --install-dir=*) DIR="${1#*=}" ;;
  esac
  shift
done
if [ -z "$DIR" ]; then
  DIR="$(ask "安装目录 [/opt/nodelux]：")"
  DIR="${DIR:-/opt/nodelux}"
fi
DIR="${DIR%/}"

# 认安装方式
if [ -f "$DIR/docker-compose.yml" ]; then
  MODE=docker
  run() { docker compose -p nodelux --project-directory "$DIR" exec -T nodelux /app/entrypoint.sh rescue "$1"; }
elif [ -x "$DIR/nodelux-panel" ]; then
  MODE=native
  run() { "$DIR/nodelux-panel" rescue --data "$DIR/data" "$1"; }
else
  red "在 $DIR 没找到面板（Docker 版应有 docker-compose.yml，直装版应有 nodelux-panel）"
  red "面板装在别的目录时加 --install-dir 指定"
  exit 1
fi
if [ "$MODE" = docker ] && ! docker compose -p nodelux --project-directory "$DIR" ps --status running 2>/dev/null | grep -q nodelux; then
  red "面板容器没有运行，先启动：cd $DIR && docker compose -p nodelux up -d"
  exit 1
fi
op() { run "$1" </dev/null; }
setpw() { printf '%s\n' "$PW" | run set-password; }   # 新密码从标准输入传，不出现在进程列表里

cat <<'M'

  1) 重置管理员密码              设置新密码，同时重新启用密码登录
  2) 重置密码并恢复登录入口到 /login
  3) 仅恢复登录入口到 /login       关闭随机入口和前后台域名分离，同时重新启用密码登录
  4) 仅检查状态                   查看密码登录、人机验证、随机入口、通知渠道与 2FA，不改数据库
  5) 关闭 2FA（两步验证）          关闭全部验证方式，清空已记住的浏览器，作废全部备用码
  6) 关闭强制 HTTPS               证书坏了打不开后台时用，关掉后可以用 http 地址登录

  选 1、2、3、5 都会一起关掉登录时的人机验证（验证框加载不出来、登录不了时用）

M
CH="$(ask "选择操作 [1-6]：")"
case "$CH" in 1|2|3|4|5|6) ;; *) red "请输入 1–6"; exit 1 ;; esac

if [ "$CH" = 4 ]; then
  op status
  exit $?
fi

PW=""
if [ "$CH" = 1 ] || [ "$CH" = 2 ]; then
  PW="$(asks "新密码（至少 8 位，直接回车则生成临时密码、登录时须重设）：")"
  if [ -n "$PW" ]; then
    [ ${#PW} -ge 8 ] || { red "密码至少 8 位"; exit 1; }
    PW2="$(asks "再输入一次：")"
    [ "$PW" = "$PW2" ] || { red "两次输入不一致"; exit 1; }
  fi
fi

C="$(ask "将修改面板数据库，输入「继续」确认：")"
[ "$C" = "继续" ] || { echo "已取消"; exit 1; }

# 备份（SQLite）。data 目录面板自己能写，备份放在它外面：面板万一被人控制，也不能借 root 去读写别的文件
DB="$DIR/data/nodelux.db"
backup() { # 没有 sqlite3 时主库和 -wal（最近的改动在里面）一起拷；拷的时候面板刚好把 -wal 并进主库就重拷，免得两边对不上
  if command -v sqlite3 >/dev/null 2>&1; then sqlite3 "$DB" ".backup '$B'"; return; fi
  local i m
  for i in 1 2 3 4 5; do
    m="$(stat -c %y "$DB")"; rm -f "$B-wal"
    cp -pP "$DB" "$B" || return 1   # -P：不跟着链接走
    if [ -f "$DB-wal" ]; then cp -pP "$DB-wal" "$B-wal" || return 1; fi
    [ ! -L "$B" ] && [ ! -L "$B-wal" ] || return 1
    [ "$(stat -c %y "$DB")" = "$m" ] && return 0
  done
  return 1
}
# 正在用哪种数据库：部署时写死的（DB_TYPE）优先，其次看 database.json。换到 PostgreSQL 以后旧的 nodelux.db 还留在目录里，不能只看它在不在
DBT=""
[ "$MODE" = docker ] && DBT="$(docker compose -p nodelux --project-directory "$DIR" exec -T nodelux printenv DB_TYPE </dev/null 2>/dev/null)"
[ -n "$DBT" ] || DBT="$(sed -n 's/^ *"type": *"\([a-z]*\)".*/\1/p' "$DIR/data/database.json" 2>/dev/null | head -1)"
case "$DBT" in postgres*|pg) PG=1 ;; *) PG=0 ;; esac
if [ "$PG" = 0 ] && { [ -L "$DB" ] || [ -L "$DB-wal" ] || [ -L "$DIR/data" ]; }; then
  red "$DIR/data 里的数据库是指向别处的链接，没有做任何修改。自己把数据挪到了别的盘的话，用挂载，不要用链接；不是你弄的，面板可能被人动过"
  exit 1
fi
if [ "$PG" = 0 ] && [ -f "$DB" ]; then
  # 备份的位置上已经有东西（刚做的另一份备份）就换个名字，不碰它
  for i in 1 2 3 4 5; do
    B="$DIR/nodelux.db.rescue-$(date +%Y%m%d%H%M%S)"
    [ -e "$B" ] || [ -L "$B" ] || [ -L "$B-wal" ] || break
    B=""; sleep 1
  done
  [ -n "$B" ] || { red "备份文件的位置被别的文件占着（$DIR/nodelux.db.rescue-…），没有做任何修改"; exit 1; }
  { backup && [ -s "$B" ]; } || { rm -f "$B" "$B-wal"; red "数据库备份失败（看看磁盘空间够不够），没有做任何修改"; exit 1; }
  chmod 600 "$B" "$B-wal" 2>/dev/null
  green "已备份数据库：$B"
  [ ! -f "$B-wal" ] || echo "（旁边的 $(basename "$B")-wal 是同一份备份的一部分，恢复时要一起放回去）"
else
  echo "（使用 PostgreSQL：不做文件备份，如需请先自行备份）"
fi

set -e
case "$CH" in
  1) setpw ;;
  2) setpw; op login-path-off ;;
  3) op login-path-off ;;
  5) op disable-2fa ;;
  6) op https-off ;;
esac
green "完成。回浏览器登录（选 2 或 3 时打开 /login）。"
