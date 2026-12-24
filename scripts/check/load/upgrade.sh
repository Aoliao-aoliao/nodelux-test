#!/usr/bin/env bash
# 一键脚本升级面板：数据库很大、机器很慢时等不等得到；新版本一直没起来时等多久、会不会换回原来的版本、提示写了什么。
# 用法：upgrade.sh native|docker [节点数 100] [目标数 10] [面板能用多少 CPU 8%]。要 root，会在这台机器上真装一遍（测完卸载）
set -u; source "$(dirname "$0")/lib.sh"
WHAT=${1:-native}; N=${2:-100}; T=${3:-10}; SLOW=${4:-8}; SLOW=${SLOW%\%}
I=/opt/nlx-upgrade; P=18130; S=http://127.0.0.1:18131; REL=$W/releases; V1=1.0.1; V2=1.0.2; V3=1.0.3   # 原来的、新的、起不来的
SRC=$(cd "$HERE/../../.." && pwd); H=http://127.0.0.1:$P/health
info() { grep -vE $'^ *#+|^$|\r' <<< "$1" | sed -E 's/\x1b\[[0-9;]*m//g; s/^/  | /' | cut -c1-220 | tail -"${2:-12}"; }
clean() {
  if [[ $WHAT == native ]]; then systemctl disable --now nodelux > /dev/null 2>&1; rm -rf /etc/systemd/system/nodelux.service /etc/systemd/system/nodelux.service.d /usr/local/bin/nodelux; systemctl daemon-reload
  else docker rm -f nodelux > /dev/null 2>&1; fi
  rm -rf "$I" /usr/local/bin/nlx; pkill -f "fakegh.py --listen 127.0.0.1:18131" 2> /dev/null
}
alive() { local i; for ((i = 0; i < ${1:-60}; i++)); do curl -fs -m 2 "$H" > /dev/null && return 0; sleep 1; done; return 1; }
ver() { curl -s "$H" | grep -oE '"version" *: *"[^"]+"' | cut -d'"' -f4; }
fresh; clean; mkdir -p "$REL"

say "装上原来的版本 $V1"
pack() { # 版本 面板程序：做一个版本的安装包（Docker 版直接做成镜像；安装脚本会清掉别的版本，所以每次升级前才做）
  mkdir -p "$W/pkg/agents" "$REL/$1"; cp "$2" "$W/pkg/nodelux-panel"; chmod 755 "$W/pkg/nodelux-panel"; cp "$BIN/nodelux-agent" "$W/pkg/agents/nodelux-agent-linux-amd64"
  if [[ $WHAT == native ]]; then local f=nodelux-$1-linux-amd64.tar.gz; tar czf "$REL/$1/$f" -C "$W/pkg" nodelux-panel agents; (cd "$REL/$1" && sha256sum "$f" > "$f.sha256")
  else cp "$SRC/Dockerfile.release" "$W/pkg/Dockerfile"; cp "$SRC/deploy/entrypoint.sh" "$W/pkg/"; mkdir -p "$W/pkg/data"; docker build -q -t "nodelux/nodelux:$1" "$W/pkg" > /dev/null; fi
}
printf '#!/bin/sh\necho "正在启动…"\nexec sleep 100000\n' > "$W/stuck"
pack $V1 "$BIN/nodelux-panel-old"; echo "{\"stable\":\"$V1\",\"dev\":\"$V1\"}" > "$REL/manifest.json"
python3 "$HERE/../fakegh.py" --listen 127.0.0.1:18131 --site-url $S --releases "$REL" > "$W/site.log" 2>&1 &   # 安装脚本和安装包都从它这里下载
for _ in $(seq 1 40); do curl -fs "$S/health" > /dev/null && break; sleep 0.25; done
SH=$S/install.sh; [[ $WHAT == native ]] && SH=$S/install-native.sh
OUT=$(curl -fsSL $SH | bash -s -- --port=$P --install-dir=$I 2>&1); want "装好原来的版本" '[[ $OUT == *安装完成* ]] && alive 30' "$(info "$OUT")"

say "停下来造 $N 台 × $T 个目标的历史数据，再让面板只能用 $SLOW% 的 CPU"
if [[ $WHAT == native ]]; then systemctl stop nodelux; else docker stop nodelux > /dev/null; fi
"$BIN/load" seed --data "$I/data" --nodes "$N" --targets "$T" --http 0 --out "$W/nodes.json"; bash "$HERE/history.sh" "$I/data/nodelux.db" 1
if [[ $WHAT == native ]]; then mkdir -p /etc/systemd/system/nodelux.service.d; printf '[Service]\nCPUQuota=%s%%\n' "$SLOW" > /etc/systemd/system/nodelux.service.d/slow.conf; systemctl daemon-reload; systemctl start nodelux
else chown -R 10001:10001 "$I/data"; printf 'services:\n  nodelux:\n    cpus: %s\n' "$(awk "BEGIN{print $SLOW/100}")" > "$I/docker-compose.override.yml"; docker compose -p nodelux --project-directory "$I" up -d 2>&1 | tail -2; fi
want "原来的版本带着大数据库能起来" 'alive 120'; echo "版本 $(ver)"
MB=$(du -m "$I/data/nodelux.db" | cut -f1); echo "数据库 $MB MB，脚本应该最多等 $((300 + MB / 4)) 秒"

say "升级到 $V2：启动时要先备份整个库"; pack $V2 "$BIN/nodelux-panel-new"
t0=$(ms); OUT=$(nlx update --image-tag=$V2 2>&1); took=$(secs "$t0"); info "$OUT"; echo "升级一共用了 $took 秒"
want "升级成功，没有被提前换回旧版本" '[[ $OUT == *"已升级到 $V2"* && $(ver) == "$V2" ]]' "$(info "$OUT" 30)"
want "升级前说明了要等多久" '[[ $OUT == *"数据库有"*"MB"*"不要关掉窗口"* ]]'
want "等的时间确实超过了以前的上限（直装版 30 秒、Docker 版 60 秒）" "(( ${took%.*} > 60 ))" "$took 秒"
ls -la "$I/data/backups/protection" | tail -2

say "升级到 $V3：程序在运行，但一直没反应"; pack $V3 "$W/stuck"
t0=$(ms); OUT=$(nlx update --image-tag=$V3 2>&1); took=$(secs "$t0"); info "$OUT" 30; echo "从开始到换回一共 $took 秒"
MB=$(du -m "$I/data/nodelux.db" | cut -f1); lim=$((300 + MB / 4))
want "等满了才换回（按库的大小是 $lim 秒左右）" "(( ${took%.*} >= lim - 5 && ${took%.*} <= lim * 2 + 120 ))" "$took 秒"
want "提示写清楚：还要等多久、新版本的日志、没有升级、已经换回、接下来怎么办" '[[ $OUT == *最多再等*分钟* && $OUT == *面板没有正常启动* && $OUT == *正在启动* && $OUT == *"没有升级到 $V3，已换回原来的"* && $OUT == *按上面的* ]]'
want "换回后是原来的版本，能访问，数据都在" '[[ $(ver) == "$V2" && $(sqlite3 "$I/data/nodelux.db" "SELECT count(*) FROM servers") == "$N" ]] && alive 5'
want "数据库完好" '[[ $(sqlite3 "$I/data/nodelux.db" "PRAGMA quick_check") == ok ]]'; want "没留下临时文件" '[[ -z $(ls -d "$I"/.prev "$I"/.new.* "$I"/*.prev 2> /dev/null) ]]'
clean; finish
