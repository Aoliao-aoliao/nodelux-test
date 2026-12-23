#!/bin/sh
# 每次启动把镜像里的探针安装包同步到数据目录，升级镜像后探针"在线升级"就能拿到新版本。
set -e
DATA="${NODELUX_DATA:-/data}"
if ! { mkdir -p "$DATA/agents" && cp -f /app/agents/* "$DATA/agents/"; }; then
  echo "数据目录 $DATA 写不进去：没有写入权限，或者硬盘满了。" >&2
  echo "没有权限的，在宿主机上执行 chown -R $(id -u):$(id -g) 挂载到 $DATA 的文件夹，再重启容器。" >&2
  exit 1
fi
if [ "$1" = "serve" ]; then
  shift
  exec /app/nodelux-panel serve --listen "${NODELUX_LISTEN:-:8080}" --data "$DATA" "$@"
fi
# 其他命令（如 login、login-path）直接交给面板程序；数据目录由 NODELUX_DATA 指定
exec /app/nodelux-panel "$@"
