#!/usr/bin/env bash
# 照群晖教程，用 GitHub 镜像库里正式发布的镜像装面板：先用旧版镜像装好，再换成 stable 重新拉取（教程里的「构建」），数据要还在。
# 配置直接从教程网页里取。要等新版的镜像推上去以后再跑。
# 用法：liveghcr.sh [旧版本号 0.1.2]。要 root 和 Docker；已经有叫 nodelux 的容器的机器不能跑
set -u; PORT=5556; source "$(dirname "$0")/lib.sh"
OLD=${1:-0.1.2}; I=ghcr.io/aoliao-aoliao/nodelux; GH=https://github.com/Aoliao-aoliao/nodelux; SRC=$(cd "$HERE/../../.." && pwd); P=$W/nodelux
[[ -z $(docker ps -aq -f name='^nodelux$') ]] || { echo "这台机器上已经有叫 nodelux 的容器，不在这里测"; exit 1; }
dc() { docker compose -p nodelux --project-directory "$P" "$@"; }
ver() { curl -s -m 5 "$B/health" | grep -oE '"version" *: *"[^"]+"' | cut -d'"' -f4; }
digest() { docker buildx imagetools inspect "$I:$1" --format '{{.Manifest.Digest}}'; }
fresh; mkdir -p "$P/data"

V=$(curl -fsSLI --retry 3 -o /dev/null -w '%{url_effective}' "$GH/releases/latest"); V=${V##*/tag/v}
python3 - "$SRC/web/docs/files/synology.html" > "$P/docker-compose.yml" <<'Y'
import html, re, sys
t = open(sys.argv[1], encoding="utf-8").read(); i = t.index("ghcr.io/aoliao-aoliao/nodelux:stable")
print(html.unescape(re.sub(r"<[^>]+>", "", t[t.rindex("<pre", 0, i):t.index("</pre>", i)])))
Y
cat "$P/docker-compose.yml"

say "1 镜像库里的 $V"
D=$(digest "$V"); want "stable 和 $V 是同一个镜像" '[[ -n $D && $(digest stable) == "$D" ]]' "$D $(digest stable)"
for a in amd64 arm64; do # 镜像里的程序和 Release 安装包里的要一模一样
  mkdir -p "$W/img-$a" "$W/rel-$a"; curl -fsSL --retry 3 "$GH/releases/download/v$V/nodelux-$V-linux-$a.tar.gz" | tar xz -C "$W/rel-$a"
  docker pull -q --platform "linux/$a" "$I:$V" > /dev/null; C=$(docker create --platform "linux/$a" "$I:$V"); docker cp -q "$C:/app/." "$W/img-$a/"; docker rm "$C" > /dev/null; docker rmi -f "$I:$V" > /dev/null
  want "$a：面板和 $(ls "$W/rel-$a/agents" | wc -l) 个探针文件都和安装包一样" '[[ -s $W/rel-$a/nodelux-panel ]] && cmp "$W/rel-$a/nodelux-panel" "$W/img-$a/nodelux-panel" && diff -rq "$W/rel-$a/agents" "$W/img-$a/agents"' "$(ls "$W/img-$a" "$W/rel-$a")"
done

say "2 照教程装旧版 $OLD"
sed -i "s#$I:stable#$I:$OLD#" "$P/docker-compose.yml"; OUT=$(dc up -d 2>&1); RC=$?; wait_up 60 > /dev/null
want "装好 $OLD" '[[ $RC == 0 && $(ver) == "$OLD" ]]' "$(ver) $OUT"
CODE=$(docker exec nodelux /app/entrypoint.sh login | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}" | head -1); curl -s -o /dev/null -c "$J" -b "$J" -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" "$B/login/first-code"; csrf
api /admin/change-password "{\"newPassword\":\"$PASS\"}" > /dev/null; touch "$W/.haspass"; want "照教程取登录码、设好密码" login
api /admin/servers/add '{"name":"旧节点","status":1}' > /dev/null

say "3 照教程升级：停止，再「构建」"
sed -i "s#$I:$OLD#$I:stable#" "$P/docker-compose.yml"; OUT=$(dc stop 2>&1 && dc up -d 2>&1); RC=$?; wait_up 120 > /dev/null
want "升级到 $V" '[[ $RC == 0 && $(ver) == "$V" ]]' "$(ver) $OUT"
want "原来的密码能登录，节点还在" 'login && [[ $(api /api/allnode_status) == *旧节点* ]]'
want "日志没有报错" '[[ -z $(docker logs nodelux 2>&1 | grep -aE "level=ERROR|panic|no such (table|column)") ]]' "$(docker logs --tail 20 nodelux 2>&1)"
dc down > /dev/null 2>&1; finish
