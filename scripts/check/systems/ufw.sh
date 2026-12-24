#!/usr/bin/env bash
# 开着系统防火墙 ufw（默认拒绝入站）的机器：面板直装版、Docker 版装完的提示够不够、照着做能不能打开；探针主动、被动两种模式能不能上报。
# 一个面板装在虚拟机里，另一个跑在宿主机上（当成别的机器上的面板）。用法：ufw.sh <debian12|ubuntu24> <程序包目录> [序号]
set -u
HERE=$(cd "$(dirname "$0")" && pwd); . "$HERE/lib.sh"
D=$1; PKG=$(realpath "$2"); n=${3:-1}; IDX=$((n+80)); MEM=1024; AP=$((9998+n))   # AP：被动模式的端口，宿主机上转发到虚拟机的同一个端口
case "$D" in
  debian12) IMG=https://cloud.debian.org/images/cloud/bookworm/latest/debian-12-genericcloud-amd64.qcow2 ;;
  ubuntu24) IMG=https://cloud-images.ubuntu.com/noble/current/noble-server-cloudimg-amd64.img ;;
  *) echo "不认识的系统：$D"; exit 2 ;;
esac
echo "######## $D + ufw（内存 ${MEM}MB）"
vm_prepare; F=$(vm_image "$IMG") || { bad "下载系统镜像 $IMG"; done_; exit 1; }
VM_NET="-netdev user,id=n0,hostfwd=tcp:127.0.0.1:$((22000+IDX))-:22,hostfwd=tcp:0.0.0.0:$((15500+IDX))-:5555,hostfwd=tcp:127.0.0.1:$AP-:$AP -device virtio-net-pci,netdev=n0"
vm_boot "ufw-$D" "$IDX" "$F" "$MEM" || { bad "虚拟机起不来"; done_; exit 1; }
trap 'vm_kill; kill ${HOSTPANEL:-} "$(cat "$W/site.pid" 2>/dev/null)" 2>/dev/null' EXIT
SITE=http://10.0.2.2:$((18200+IDX)); site_start "$PKG" $((18200+IDX)) "$SITE" || { bad "临时下载源没起来"; cat "$W/site.log"; done_; exit 1; }
VB=http://127.0.0.1:$PP                                    # 虚拟机里的面板，从外面访问
J=$W/jar; B=http://127.0.0.1:$((15600+IDX)); BG=http://10.0.2.2:$((15600+IDX))   # 宿主机上的面板；虚拟机里用 BG 访问它
mkdir -p "$W/host/data/agents"; tar xzf "$PKG/releases/$V1/nodelux-$V1-linux-amd64.tar.gz" -C "$W/host"; cp -f "$W"/host/agents/* "$W/host/data/agents/"
"$W/host/nodelux-panel" serve --listen "127.0.0.1:$((15600+IDX))" --data "$W/host/data" > "$W/host.log" 2>&1 & HOSTPANEL=$!
wait_http "$B/health" 30 && api_login "$("$W/host/nodelux-panel" login --data "$W/host/data" | grep -oE '[A-Z0-9]{4}-[A-Z0-9]{4}')" && api_password || { bad "宿主机上的面板没准备好"; tail "$W/host.log"; done_; exit 1; }
vm_wait 120 || { bad "虚拟机没有启动成功"; console 4000; done_; exit 1; }
G 'cloud-init status --wait >/dev/null 2>&1; true' >/dev/null
show(){ sed 's/^/    | /'; }
out(){ curl -fs -m 4 "$1" >/dev/null 2>&1; }                # 从外面能不能打开
hint(){ grep -oE "$1" | head -1; }

echo "== 0 打开 ufw"
R=$(G 'command -v ufw >/dev/null || { apt-get update -qq; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq ufw; } >/dev/null 2>&1; ufw allow 22/tcp; ufw --force enable; ufw status verbose'); check "ufw 开着，默认拒绝入站" '[[ $R == *"Status: active"* && $R == *"deny (incoming)"* ]]' "$R"

echo "== 1 直装版"
R=$(G "curl -fsSL $SITE/install-native.sh | bash -s -- --ip"); show <<<"$R"
check "装好，给出访问地址和登录码" '[[ $R == *安装完成* && $R == *访问地址* && $R == *首次登录码* ]]' "$R"
check "ufw 确实拦着：从外面打不开，本机能打开" '! out "$VB/health" && [[ $(G "curl -s http://127.0.0.1:5555/health") == *ok* ]]'
C=$(hint 'ufw allow 5555/tcp' <<<"$R"); check "提示里有能直接复制的放行命令" '[[ -n $C ]]' "$R"
G "${C:-ufw allow 5555/tcp}" | show; check "照着放行后从外面能打开" 'wait_http "$VB/health" 10'
G 'ufw delete allow 5555/tcp' >/dev/null
R=$(G 'nlx ip off; nlx ip on'); show <<<"$R"; check "nlx ip on：写明端口还要放行" '[[ $R == *设置已生效* && $R == *放行* && -n $(hint "ufw allow 5555/tcp" <<<"$R") ]]' "$R"
pw(){ (B=$VB; J=$W/jar2; api_login "$(G nlx login | grep -oE '[A-Z0-9]{4}-[A-Z0-9]{4}')" && api_password); }   # 给虚拟机里的面板设好管理员密码：设过以后，改设置时不再给登录码和访问地址
G 'ufw allow 5555/tcp' >/dev/null; wait_http "$VB/health" 10; pw || bad "没设好管理员密码"; G 'ufw delete allow 5555/tcp; nlx ip off' >/dev/null
R=$(G "curl -fsSL $SITE/install-native.sh | bash -s -- --ip"); show <<<"$R"; check "装好以后加 --ip 重新运行：给出放行命令" '[[ $R == *监听地址已改为\ :5555* && -n $(hint "ufw allow 5555/tcp" <<<"$R") ]]' "$R"
G 'ufw allow 5555/tcp' >/dev/null; R=$(G 'nlx ip off; nlx ip on'); check "放行过了就不再给出 ufw 命令" '[[ $R == *设置已生效* && $R != *ufw\ allow* ]]' "$R"; G 'ufw delete allow 5555/tcp' >/dev/null

echo "== 2 探针主动模式"
TOK=$(enroll); R=$(G "curl -fsSL $BG/nodelux/install-nodelux-agent.sh | bash -s -- '$TOK' '$BG' active-report"); show <<<"$R"
SID=$(G cat /etc/nodelux/agent.json | J1 "d['sid']" 2>/dev/null); check "不用放行端口就能上线，数据一直在更新" '[[ $R == *安装完成* && $R != *放行* ]] && wait_online "$SID" 40 && reporting "$SID"' "$R"

echo "== 3 探针被动模式"
why(){ get "$B/api/admin/servers/$SID/agent-config" | J1 "d['data'].get('passiveError') or ''"; }
R=$(post -d "{\"targetMode\":\"passive\",\"port\":$AP}" "$B/api/admin/servers/$SID/mode-switch/preflight"); echo "    后台切换前的检查：$(J1 "'；'.join(c['message'] for c in d['data']['checks'])" <<<"$R")"
check "后台切换前写明要放行 $AP 端口、到节点上运行哪条命令" '[[ $R == *"放行 $AP 端口"* && $R == *"nlxa mode passive $AP"* ]]' "$R"
R=$(G "nlxa mode passive $AP"); show <<<"$R"
post -d "{\"data\":{\"api\":{\"mode\":false,\"port\":$AP,\"host\":\"127.0.0.1\"}}}" "$B/admin/servers/$SID/edit" >/dev/null
check "nlxa mode passive：写明监听哪个端口、要放行" '[[ $R == *"监听 $AP 端口"* && $R == *放行* ]]' "$R"
wait_offline "$SID" 40; for i in $(seq 1 30); do X=$(why); [[ -n $X ]] && break; sleep 1; done; check "没放行时后台写明原因（$X）" '[[ $X == *放行* && $(online "$SID") == 0 ]]' "$X"
G "ufw allow from 10.0.2.2 to any port $AP proto tcp" | show; check "放行面板的 IP 后能连上，数据在更新" 'wait_online "$SID" 60 && reporting "$SID"' "$(why) $(G 'ufw status; tail -3 /var/log/nodelux-agent.log; journalctl -u nodelux-agent -n 5 --no-pager')"
G 'nlxa mode active' >/dev/null; post -d '{"data":{"api":{"mode":true}}}' "$B/admin/servers/$SID/edit" >/dev/null; check "切回主动模式" 'wait_online "$SID" 60'
G 'nlxa uninstall --yes; ufw status numbered | grep -oE "^\[ *[0-9]+\] '"$AP"'" | grep -oE "[0-9]+" | head -1 | while read -r i; do ufw --force delete "$i"; done' >/dev/null
R=$(G "curl -fsSL $BG/nodelux/install-nodelux-agent.sh | bash -s -- '$TOK' '$BG' passive $AP"); show <<<"$R"
C=$(hint "ufw allow [^，。；）]*$AP[^，。；）]*" <<<"$R"); check "被动模式安装：写明端口，给出 ufw 命令" '[[ $R == *安装完成* && $R == *"监听 $AP 端口"* && -n $C ]]' "$R"
SID=$(G cat /etc/nodelux/agent.json | J1 "d['sid']" 2>/dev/null); post -d "{\"data\":{\"api\":{\"mode\":false,\"port\":$AP,\"host\":\"127.0.0.1\"}}}" "$B/admin/servers/$SID/edit" >/dev/null
G "$(sed 's/面板IP/10.0.2.2/' <<<"${C:-ufw allow $AP/tcp}")" | show; check "照着放行后上线" 'wait_online "$SID" 60' "$(why)"
R=$(G "curl -fsSL $BG/nodelux/install-nodelux-agent.sh | bash -s -- '$TOK' '$BG' passive $AP"); check "放行过了再装：不再给出 ufw 命令" '[[ $R == *安装完成* && $R != *ufw\ allow* ]] && wait_online "$SID" 60' "$R"
G 'nlxa uninstall --yes; nlx uninstall; rm -rf /opt/nodelux' >/dev/null; G 'ufw status' | show

echo "== 4 Docker 版"
R=$(G "curl -fsSL $SITE/install.sh | bash -s -- --ip"); show <<<"$R"
check "装好，给出访问地址和登录码" '[[ $R == *安装完成* && $R == *访问地址* && $R == *首次登录码* ]]' "$R"
if wait_http "$VB/health" 10; then ok "Docker 开的端口不归 ufw 管：不用在 ufw 里放行，从外面能打开"; check "不给出用不上的 ufw 命令" '[[ $R != *ufw\ allow* ]]' "$R"
else C=$(hint 'ufw allow 5555/tcp' <<<"$R"); check "ufw 拦着时，提示里有能直接复制的放行命令" '[[ -n $C ]]' "$R"; G "${C:-ufw allow 5555/tcp}" | show; check "照着放行后从外面能打开" 'wait_http "$VB/health" 10'; fi
R=$(G "docker exec nodelux wget -qO- -T 5 $BG/health 2>&1 || docker exec nodelux curl -s -m 5 $BG/health"); check "容器能连到外面（通知、检查更新要用）" '[[ $R == *ok* ]]' "$R $(G 'iptables -S FORWARD | head -20')"
vm_reboot; check "重启后 ufw 还开着，面板从外面能打开，容器能连到外面" 'wait_http "$VB/health" 90 && [[ $(G "ufw status") == *active* && $(G "docker exec nodelux wget -qO- -T 5 $BG/health 2>&1 || docker exec nodelux curl -s -m 5 $BG/health") == *ok* ]]' "$(G 'ufw status; docker ps -a; iptables -S FORWARD | head -20')"
pw || bad "没设好管理员密码"; R=$(G 'nlx ip off; nlx ip on'); show <<<"$R"; check "nlx ip on：给出访问地址，写明端口还要放行" '[[ $R == *设置已生效* && $R == *访问地址* && $R == *放行* && $R != *首次登录码* ]] && wait_http "$VB/health" 20' "$R"
G nlx uninstall --purge-data --yes >/dev/null
check "宿主机上的面板日志没有报错" '! grep -E "level=ERROR|panic" "$W/host.log"' "$(grep -E "level=ERROR|panic" "$W/host.log" | head -5)"
done_
