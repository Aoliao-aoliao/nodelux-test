#!/usr/bin/env bash
# 用 QEMU 用户态跑别的 CPU 架构的探针：armv7、armv6、386（mipsle 用整机模拟，在 agentvm.sh 里）。
# 每种都在对应架构的容器里用真的安装脚本装：选对安装包、上线、数据核对、探测、在线升级、卸载。用法：emu.sh <程序包目录>
set -u
HERE=$(cd "$(dirname "$0")" && pwd); . "$HERE/lib.sh"
PKG=$(realpath "$1"); W=/tmp/emu; J=$W/jar; B=http://127.0.0.1:18170; mkdir -p "$W/data/agents"
V1=$(J1 "d['stable']" < "$PKG/releases/manifest.json"); V2=$(J1 "d['dev']" < "$PKG/releases/manifest.json"); A1=$(sed -n 's/^var Version = "\(.*\)"/\1/p' "$HERE/../../../internal/protocol/protocol.go")
panel(){ [[ -z ${PANEL:-} ]] || { kill "$PANEL"; wait "$PANEL" 2>/dev/null; }; mkdir -p "$W/$1"; tar xzf "$PKG/releases/$1/nodelux-$1-linux-amd64.tar.gz" -C "$W/$1"; cp -f "$W/$1"/agents/* "$W/data/agents/"
  "$W/$1/nodelux-panel" serve --listen :18170 --data "$W/data" >> "$W/panel.log" 2>&1 & PANEL=$!; wait_http "$B/health" 30; }
trap 'kill ${PANEL:-} 2>/dev/null; docker rm -f nx-armv7 nx-armv6 nx-386 >/dev/null 2>&1' EXIT
sudo apt-get update -qq; sudo apt-get install -y -qq qemu-user-static >/dev/null 2>&1 || sudo apt-get install -y -qq qemu-user qemu-user-binfmt >/dev/null
echo "QEMU 登记：$(tr '\n' ' ' < /proc/sys/fs/binfmt_misc/qemu-arm)"
grep -q 'flags:.*F' /proc/sys/fs/binfmt_misc/qemu-arm || docker run --rm --privileged tonistiigi/binfmt --install arm | tail -3
one(){ # 名称 容器平台 QEMU_CPU 命令前缀 应该选的安装包 uname 应该显示
  # seccomp=unconfined：Docker 默认的限制不让 32 位 x86 程序联网，真的 32 位机器没有这层
  local n=$1 want=$5 un=$6 R SID ID; echo "== $n"
  docker rm -f "nx-$n" >/dev/null 2>&1; docker run -d --name "nx-$n" --hostname "nx-$n" --platform "$2" ${3:+-e QEMU_CPU=$3} --network host --security-opt seccomp=unconfined alpine:3 sleep 3600 >/dev/null || { bad "$n 容器起不来"; return; }
  X(){ docker exec "nx-$n" ${PRE:-} sh -c "$*" 2>&1; }; PRE=$4
  R=$(X uname -m); check "$n：系统报的架构是 $un" '[[ $R == "$un" ]]' "$R"
  X 'apk add bash curl' >/dev/null
  panel "$V1"; api_pwlogin || { api_login "$("$W/$V1/nodelux-panel" login --data "$W/data" | grep -oE '[A-Z0-9]{4}-[A-Z0-9]{4}')"; api_password; }
  R=$(X "curl -fsSL $B/nodelux/install-nodelux-agent.sh | bash -s -- '$(enroll)' '$B' active-report"); check "$n：选对安装包，安装完成" '[[ $R == *"下载探针 linux-$want "* && $R == *安装完成* ]]' "$R"
  SID=$(X cat /etc/nodelux/agent.json | J1 "d['sid']" 2>/dev/null); check "$n：上线" 'wait_online "$SID" 60' "$(X 'cat /var/log/nodelux-agent.log | tail -5')"
  sleep 14; stat_of "$SID" > "$W/stat.json"; docker exec -i "nx-$n" ${PRE:-} sh -s < "$HERE/snap.sh" > "$W/snap.txt" 2>/dev/null
  python3 "$HERE/compare.py" "$W/stat.json" "$W/snap.txt" disk=no | tee "$W/cmp.txt"; check "$n：数据和系统命令对得上" 'tail -1 "$W/cmp.txt" | grep -q "失败 0"' "$(grep FAIL "$W/cmp.txt")"
  R=$(X nlxa status); check "$n：nlxa status" '[[ $R == *运行中* ]]' "$R"
  ID=$(post -d '{"host":"127.0.0.1","port":18170,"count":3,"timeout":3}' "$B/api/admin/v1/servers/$SID/tcping/diagnose" | J1 "d['data']['taskId']"); sleep 5
  R=$(get "$B/api/admin/v1/servers/$SID/manual-diagnosis/tasks/$ID"); check "$n：TCPing" '[[ $(J1 "d[\"data\"][\"result\"][\"successful\"]" <<<"$R") == 3 ]]' "$R"
  panel "$V2"; api_pwlogin; wait_online "$SID" 60; T=200; R=$(post -X POST "$B/admin/servers/$SID/probe-upgrade"); T=90
  if [[ $n == armv6 ]]; then check "$n：不支持在线升级，写明原因，原来的继续跑" '[[ $R != *已升级* && $R == *重新运行安装命令* ]] && wait_online "$SID" 30 && [[ $(agent_ver "$SID") == "$A1" ]]' "$R"; echo "    提示：$R"
  else check "$n：在线升级 $A1 → $V2" '[[ $R == *"已升级到 v$V2"* ]] && wait_ver "$SID" "$V2" 60' "$R $(X 'tail -5 /var/log/nodelux-agent.log')"; fi
  R=$(X nlxa uninstall --yes); check "$n：卸载干净" '[[ $R == *已卸载* && -z $(X "find / -xdev -name \"*nodelux*\" -not -path \"/proc/*\" 2>/dev/null; ls /usr/local/bin/nlxa 2>/dev/null") ]]' "$R"
  docker rm -f "nx-$n" >/dev/null 2>&1; }
one armv7 linux/arm/v7 cortex-a7 "" arm armv7l
one armv6 linux/arm/v6 arm1176 "" armv6 armv6l
one 386 linux/386 "" linux32 386 i686
check "面板日志没有报错" '! grep -E "level=ERROR|panic" "$W/panel.log"' "$(grep -E "level=ERROR|panic" "$W/panel.log" | head -5)"
done_
