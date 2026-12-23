#!/usr/bin/env bash
# 编两个版本：当前版本，和用来测升级的 0.9.9（同一份代码只改版本号），用同一把临时钥匙签名。
# 产出 <目录>/releases（官网用的安装包、镜像、manifest.json）、site-<架构>（官网程序）、panel-<系统>-<架构>（苹果电脑上测试时用的面板）。
set -euo pipefail
O=$(realpath -m "$1"); mkdir -p "$O/releases"; SRV=internal/panel/server/server.go; PROTO=internal/protocol/protocol.go
V1=$(sed -n 's/^const AppVersion = "\(.*\)"/\1/p' $SRV); V2=0.9.9
PUB=$(go run ./cmd/agentsign -gen /tmp/agent.key | tail -1); NODELUX_AGENT_SIGN_KEY=$(cat /tmp/agent.key); export NODELUX_AGENT_SIGN_KEY
echo "$PUB" > "$O/agent-sign.pub"
go vet ./...
for v in $V1 $V2; do
  if [ $v = $V2 ]; then
    sed -i "s/^const AppVersion = \".*\"/const AppVersion = \"$V2\"/" $SRV; sed -i "s/^var Version = \".*\"/var Version = \"$V2\"/" $PROTO
  fi
  make -f Makefile -f website.mk release VERSION=$v AGENT_SIGN_PUB="$PUB" >/dev/null
  cp -r dist/$v "$O/releases/"
  for a in arm64 amd64; do CGO_ENABLED=0 GOOS=darwin GOARCH=$a go build -trimpath -ldflags "-s -w" -o "$O/panel-$v-darwin-$a" ./cmd/panel; done
done
# 签名正确、但是运行不了的探针：测在线升级没成功时旧版本继续跑
mkdir -p "$O/broken"; for f in bin/agents/nodelux-agent-*; do case $f in *.sig|*.exe) ;; *) printf '#!/bin/sh\necho 起不来\nexit 1\n' > "$O/broken/$(basename "$f")" ;; esac; done
go run ./cmd/agentsign "$O/broken"
git checkout -q $SRV $PROTO
for a in amd64 arm64; do CGO_ENABLED=0 GOARCH=$a go build -trimpath -ldflags "-s -w" -o "$O/site-$a" ./cmd/website; done
for v in $V1 $V2; do bash scripts/build-images.sh $v "$O/releases"; done
echo "{\"stable\":\"$V1\",\"dev\":\"$V2\"}" > "$O/releases/manifest.json"
du -sh "$O"/* "$O"/releases/*
