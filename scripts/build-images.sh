#!/usr/bin/env bash
# 在服务器上把发布包打成 Docker 镜像文件，放进官网的 /releases/<版本>/，安装脚本从这里下载后 docker load。
#   用法（在源码目录里）：bash scripts/build-images.sh <版本> <releases 目录>
# Docker 平时关着（省内存）：没运行就临时启动，打完再关回去。
set -euo pipefail
VER=$1; OUT=$2/$VER
command -v docker >/dev/null || { echo "没有 Docker，跳过镜像打包"; exit 0; }
was=$(systemctl is-active docker 2>/dev/null || true)
[ "$was" = active ] || systemctl start docker
trap '[ "$was" = active ] || systemctl stop docker docker.socket >/dev/null 2>&1 || true' EXIT
for a in amd64 arm64; do
  pkg=$OUT/nodelux-$VER-linux-$a.tar.gz
  [ -f "$pkg" ] || { echo "缺少 $pkg"; exit 1; }
  ctx=$(mktemp -d -p /var/tmp)
  tar xzf "$pkg" -C "$ctx"
  cp Dockerfile.release "$ctx/Dockerfile"; cp deploy/entrypoint.sh "$ctx/"; mkdir -p "$ctx/data"; touch "$ctx/data/.keep"
  docker buildx build -q --platform linux/$a -t nodelux/nodelux:$VER --load "$ctx" >/dev/null
  docker save nodelux/nodelux:$VER | gzip > "$OUT/nodelux-image-$VER-linux-$a.tar.gz"
  docker rmi -f nodelux/nodelux:$VER >/dev/null
  (cd "$OUT" && sha256sum "nodelux-image-$VER-linux-$a.tar.gz" > "nodelux-image-$VER-linux-$a.tar.gz.sha256")
  rm -rf "$ctx"
  echo "镜像 linux/$a：$(du -h "$OUT/nodelux-image-$VER-linux-$a.tar.gz" | cut -f1)"
done
docker buildx prune -af >/dev/null 2>&1 || true
