#!/bin/sh
# 每次启动把镜像里的探针安装包同步到数据目录，升级镜像后探针"在线升级"就能拿到新版本。
set -e
DATA="${NODELUX_DATA:-/data}"
mkdir -p "$DATA/agents"
cp -f /app/agents/* "$DATA/agents/"
if [ "$1" = "serve" ]; then
  shift
  exec /app/nodelux-panel serve --listen "${NODELUX_LISTEN:-:8080}" --data "$DATA" "$@"
fi
# 其他命令（如 login、login-path）直接交给面板程序；数据目录由 NODELUX_DATA 指定
exec /app/nodelux-panel "$@"
