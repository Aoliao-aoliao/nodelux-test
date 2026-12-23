#!/usr/bin/env bash
# 苹果电脑上用真的安装脚本装探针：普通用户装、root 装、launchd 自启和拉起、nlxa、数据核对、探测和路由、在线升级、卸载干净。
# 用法：mac.sh <程序包目录>。面板也跑在这台机器上（只为测试编的苹果版）。
set -u
HERE=$(cd "$(dirname "$0")" && pwd); . "$HERE/lib.sh"
PKG=$1; ARCH=$(uname -m | sed 's/x86_64/amd64/'); D=${RUNNER_TEMP:-/tmp}/nlx; J=$D/jar; B=http://127.0.0.1:18160; W=$D
V1=$(J1 "d['stable']" < "$PKG/releases/manifest.json"); V2=$(J1 "d['dev']" < "$PKG/releases/manifest.json")
A1=$(sed -n 's/^var Version = "\(.*\)"/\1/p' "$HERE/../../../internal/protocol/protocol.go")
LA=$HOME/Library/LaunchAgents/com.nodelux.agent.plist; LD=/Library/LaunchDaemons/com.nodelux.agent.plist; ME=$(id -u); N="[n]odelux-agent run"
rm -rf "$D"; mkdir -p "$D/data"
echo "######## $(sw_vers -productVersion) ${ARCH}，$(sysctl -n machdep.cpu.brand_string)，bash ${BASH_VERSION}，$(command -v bash)，语言 ${LC_ALL:-}/${LANG:-}"
put(){ tar xzf "$PKG/releases/$1/nodelux-$1-linux-amd64.tar.gz" -C "$D/data" agents; }
panel(){ [[ -z ${PANEL:-} ]] || { kill "$PANEL"; wait "$PANEL" 2>/dev/null; }; put "$1"; "$PKG/panel-$1-darwin-$ARCH" serve --listen :18160 --data "$D/data" >> "$D/panel.log" 2>&1 & PANEL=$!; wait_http "$B/health" 30; }
trap 'kill ${PANEL:-} 2>/dev/null' EXIT
panel "$V1" || { bad "面板没起来"; tail -20 "$D/panel.log"; done_; exit 1; }
api_login "$("$PKG/panel-$V1-darwin-$ARCH" login --data "$D/data" | grep -oE '[A-Z0-9]{4}-[A-Z0-9]{4}')"; api_password || { bad "登录不了后台"; done_; exit 1; }
TOK=$(enroll); U=$B/nodelux/install-nodelux-agent.sh
inst(){ curl -fsSL "$U" | /bin/bash -s -- "$TOK" "$B" active-report 2>&1; }
rinst(){ curl -fsSL "$U" | sudo NODELUX_INSTALL_SCOPE=system /bin/bash -s -- "$TOK" "$B" active-report 2>&1; }
pids(){ pgrep -f "$N" | tr '\n' ' '; }
newpid(){ local i p; for i in $(seq 1 "${2:-25}"); do p=$(pids); [[ -n $p && $p != "$1" ]] && return 0; sleep 1; done; return 1; }   # 换了新进程
sid(){ ${1:-} cat "$2" | J1 "d['sid']" 2>/dev/null; }
cmp_(){ stat_of "$1" > "$D/stat.json"; sh "$HERE/snap.sh" > "$D/snap.txt" 2>/dev/null; python3 "$HERE/compare.py" "$D/stat.json" "$D/snap.txt" ${2:-} | tee "$D/cmp.txt"; check "数据和系统命令对得上" 'tail -1 "$D/cmp.txt" | grep -q "失败 0"' "$(grep FAIL "$D/cmp.txt")"; }

echo "== 1 普通用户安装"
R=$(curl -fsSL "$U" | sudo bash -s -- "$TOK" "$B" active-report 2>&1); check "直接用 sudo：拦下并写明怎么做" '[[ $R == *去掉\ sudo* && $R == *NODELUX_INSTALL_SCOPE=system* && -z $(pids) ]]' "$R"
for L in C en_US.UTF-8 zh_CN.UTF-8; do R=$(curl -fsSL "$U" | LC_ALL=$L LANG=$L /bin/bash -s -- "$TOK" "$B" active-report 2>&1); check "系统语言是 $L 时能装" '[[ $R == *安装完成* ]]' "$R"; done
R=$(inst); check "安装完成" '[[ $R == *安装完成* && $R == *当前用户下* ]]' "$R"
S1=$(sid "" ~/.nodelux/agent.json); check "上线，launchd 在管（登录时启动、退出会拉起）" 'wait_online "$S1" 40 && launchctl print "gui/$ME/com.nodelux.agent" | grep -q "state = running" && plutil -lint "$LA" && [[ $(plutil -extract RunAtLoad raw "$LA")$(plutil -extract KeepAlive raw "$LA") == truetrue ]]' "$(launchctl print "gui/$ME/com.nodelux.agent" | head -30; tail -5 ~/.nodelux/agent.log)"
sleep 12; echo "  （普通用户装的）"; cmp_ "$S1"
P=$(pids); kill -9 $P; check "被强制结束后自动拉起" 'newpid "$P" && wait_online "$S1" 30' "$P → $(pids)"
P=$(pids); sh ~/.nodelux/service.sh restart; check "service.sh restart" 'newpid "$P" && wait_online "$S1" 30' "$(pids)"
sh ~/.nodelux/service.sh status; check "service.sh status：在跑" '[[ $? == 0 ]]' ""
sleep 11; sh ~/.nodelux/service.sh stop; sleep 4; check "service.sh stop：真的停下，不会马上又被拉起" '[[ -z $(pids) ]]' "还在跑：$(pids)"
sh ~/.nodelux/service.sh start; check "service.sh start：重新跑起来" 'newpid "" && wait_online "$S1" 30' "$(pids)"
launchctl bootout "gui/$ME/com.nodelux.agent"; sleep 1; launchctl bootstrap "gui/$ME" "$LA"; check "退出登录再登录（重新加载配置）：自己起来" 'newpid "" && wait_online "$S1" 30' "$(pids)"
NB=$(nodes); R=$(inst); check "重装：成功，还是原来的节点，只有一个探针" '[[ $R == *安装完成* && $(nodes) == "$NB" && $(sid "" ~/.nodelux/agent.json) == "$S1" ]] && wait_online "$S1" 30 && [[ $(pids | wc -w) -eq 1 ]]' "$NB → $(nodes) $(pids) $R"
R=$(curl -fsSL "$U" | bash -s -- uninstall 2>&1); sleep 1
check "卸载：进程、launchd、文件都没了" '[[ $R == *已卸载* && -z $(pids) && ! -e ~/.nodelux && ! -e $LA ]] && ! launchctl print "gui/$ME/com.nodelux.agent" >/dev/null 2>&1' "$R $(pids) $(ls -d ~/.nodelux "$LA" 2>&1)"

echo "== 2 root 安装（开机即运行）"
inst >/dev/null; S1=$(sid "" ~/.nodelux/agent.json); wait_online "$S1" 30; NB=$(nodes)
R=$(rinst); check "安装完成，普通用户那个自动停用" '[[ $R == *安装完成* && $R == *已停用账号* && ! -e ~/.nodelux && ! -e $LA ]]' "$R $(ls -d ~/.nodelux "$LA" 2>&1)"
SID=$(sid sudo /etc/nodelux/agent.json); check "上线，以 root 运行，只有一个探针" 'wait_online "$SID" 40 && [[ $(pids | wc -w) -eq 1 && $(ps -o user= -p $(pids)) == root ]]' "$(pids) $(sudo tail -5 /var/log/nodelux-agent.log)"
echo "    节点数 $NB → $(nodes)（普通用户的 ${S1}，系统级的 ${SID}）"
sleep 12; cmp_ "$SID"
P=$(pids); sudo kill -9 $P; check "被强制结束后自动拉起" 'newpid "$P" && wait_online "$SID" 30' "$P → $(pids)"
sudo launchctl bootout system/com.nodelux.agent; sleep 1; sudo launchctl bootstrap system "$LD"; check "重启电脑（重新加载配置）：自己起来" 'newpid "" && wait_online "$SID" 30' "$(pids)"
check "配置文件归 root、不是谁都能改（不然 launchd 开机时不加载）" '[[ $(stat -f "%Su:%Sg %Lp" "$LD") == "root:wheel 644" ]]' "$(stat -f "%Su:%Sg %Lp" "$LD")"
R=$(inst); check "已有系统级探针时普通用户再装：拦下并写明" '[[ $R == *已经装了系统级探针* && ! -e ~/.nodelux ]]' "$R"
sudo mkdir -p /private/tmp/nx-share /private/tmp/nx-nfs; echo '/private/tmp/nx-share -maproot=root localhost' | sudo tee /etc/exports >/dev/null; sudo nfsd enable >/dev/null 2>&1; sudo nfsd start >/dev/null 2>&1; sleep 4
for i in 1 2 3 4 5 6; do # 刚启动的 NFS 服务要等一会儿才接受连接
  R=$(perl -e 'alarm shift; exec @ARGV' 30 sudo mount -t nfs -o resvport,vers=3,locallocks localhost:/private/tmp/nx-share /private/tmp/nx-nfs 2>&1; mount | grep nx-nfs); [[ $R != *"(nfs"* ]] || break; sleep 5
done
if [[ $R == *"(nfs"* ]]; then # 网络盘不算进硬盘；断线时读容量会卡住，探针不能跟着停报
  sleep 45; echo "  （挂着网络盘）"; cmp_ "$SID"
  sudo nfsd stop >/dev/null 2>&1; sudo pkill -x nfsd; sleep 75; check "网络盘断线后探针照常上报" 'reporting "$SID"' "$(pgrep -lx nfsd) $(sudo tail -3 /var/log/nodelux-agent.log)"
  sudo nfsd start >/dev/null 2>&1; sleep 3; perl -e 'alarm shift; exec @ARGV' 30 sudo umount -f /private/tmp/nx-nfs
else skip "挂不上网络盘（$(tr '\n' ' ' <<<"$R" | cut -c1-300)）"; fi
sudo nfsd disable >/dev/null 2>&1; sudo rm -rf /etc/exports /private/tmp/nx-share; wait_online "$SID" 60

echo "== 3 nlxa"
R=$(sudo nlxa status --json); check "status --json" '[[ $(J1 "d[\"service\"][\"manager\"]+str(d[\"service\"][\"running\"])+str(d[\"configured\"])+d[\"mode\"]" <<<"$R") == launchdTrueTrueactive ]]' "$R"
R=$(sudo nlxa status); check "status" '[[ $R == *运行中* && $R == *$B* ]]' "$R"
R=$(nlxa status); check "不加 sudo 时写明要 sudo" '[[ $R == *sudo* ]]' "$R"
R=$(sudo nlxa exec on 2>&1); check "exec on：写明只有 Linux 支持" '[[ $? == 1 && $R == *只有\ Linux* ]]' "$R"
R=$(sudo nlxa auto-upgrade on && sudo nlxa auto-upgrade off && sudo nlxa public-ip off && sudo nlxa public-ip on); check "auto-upgrade、public-ip 开关" '[[ $R == *已打开自动升级，Agent\ 已重启* && $R == *已关闭自动升级，* && $R == *已关闭上报公网* && $R == *已打开上报公网* ]] && wait_online "$SID" 30' "$R"
P=$(pids); R=$(sudo nlxa restart); check "restart" '[[ $R == *已重启* ]] && newpid "$P" && wait_online "$SID" 30' "$R $P → $(pids)"
R=$(sudo nlxa logs); check "logs" '[[ $R == *已连接面板* ]]' "$R"
R=$(sudo nlxa mode passive 9999); sleep 3; check "mode passive：监听端口" '[[ $R == *监听\ 9999* && $(curl -s -m 5 http://127.0.0.1:9999/nodelux/challenge) == *nonce* ]]' "$R"
R=$(sudo nlxa mode active); check "mode active" '[[ $R == *已切回主动模式* ]] && wait_online "$SID" 30' "$R"
R=$(sudo nlxa upgrade); check "upgrade：已是最新就不动" '[[ $R == *已是最新版本* ]]' "$R"
R=$(sudo nlxa help); check "help" '[[ $R == *uninstall* ]]' "$R"

echo "== 4 探测、路由检测、节点脚本"
tgt(){ post -d "$1" "$B/api/admin/monitor/targets" | J1 "d['data']['id']" 2>/dev/null; }
tgt '{"name":"tcp","host":"1.1.1.1","port":443,"test_type":"tcping","address_family":"auto","mode":"all","auto_assign":"all","node_ids":[]}' >/dev/null
tgt '{"name":"ping","host":"1.1.1.1","test_type":"ping","address_family":"auto","mode":"all","auto_assign":"all","node_ids":[]}' >/dev/null
tgt '{"name":"closed","host":"127.0.0.1","port":1,"test_type":"tcping","address_family":"auto","mode":"all","auto_assign":"all","node_ids":[]}' >/dev/null
tgt '{"name":"web","test_type":"http","mode":"all","auto_assign":"all","node_ids":[],"probe_config":{"version":2,"enabled":true,"url":"https://example.com/","method":"GET","bodyType":"json","expectedStatus":[],"assertion":{"operator":"contains","value":"Example"},"followRedirects":true,"timeoutSec":10,"publicStatusEnabled":true}}' >/dev/null
task(){ local r i; for i in $(seq 1 "${2:-60}"); do r=$(get "$B/api/admin/v1/servers/$SID/manual-diagnosis/tasks/$1"); [[ $r =~ \"status\":\"(done|failed|canceled|expired)\" ]] && break; sleep 1; done; echo "$r"; }
diag(){ task "$(post -d "$2" "$B/api/admin/v1/servers/$SID/$1/diagnose" | J1 "d['data']['taskId']")"; }
R=$(diag tcping '{"host":"1.1.1.1","port":443,"count":3,"timeout":3}'); check "手动 TCPing" '[[ $(J1 "d[\"data\"][\"result\"][\"successful\"]" <<<"$R") == 3 ]]' "$R"
for i in 1 2 3; do R=$(diag mtr '{"host":"1.1.1.1","count":3}'); [[ $R != *'"reached":true'* ]] || break; echo "    第 $i 次没到终点（对方偶尔不回应）"; sleep 20; done; echo "$R" | J1 "'    路由：'+' → '.join(str(h.get('host'))+'('+str(h.get('avgMs'))+')' for h in d['data']['result']['hops'])"
check "路由检测：到达目标，中间有跳点，延迟合理" '[[ $(J1 "d[\"data\"][\"result\"][\"reached\"], len(d[\"data\"][\"result\"][\"hops\"])>2, sum(1 for h in d[\"data\"][\"result\"][\"hops\"] if h[\"host\"]!=\"*\")>2, 0 < (d[\"data\"][\"result\"][\"hops\"][-1].get(\"avgMs\") or 0) < 500" <<<"$R") == "True True True True" ]]' "$R"
R=$(diag iperf3 '{"host":"127.0.0.1","port":5201,"time":2,"parallel":1,"protocol":"tcp"}'); echo "    没装 iperf3 时：$(J1 "d['data'].get('error')" <<<"$R")"
sleep 60; R=$(get "$B/api/admin/monitor/targets"); echo "$R" | python3 -c "import json,sys; [print('    ', t['test_type'], t['name'], t['display_status'], t.get('display_text'), t.get('latest_avg_time')) for t in json.load(sys.stdin)['data']]"
check "TCPing、Ping、HTTP 有数据，关着的端口报失败" '[[ $(python3 -c "import json,sys; t={x[\"name\"]:x for x in json.load(sys.stdin)[\"data\"]}; print(all((t[n].get(\"latest_avg_time\") or 0)>0 for n in (\"tcp\",\"ping\",\"web\")), not t[\"closed\"].get(\"latest_avg_time\"))" <<<"$R") == "True True" ]]' "$R"
R=$(get "$B/api/admin/v1/servers/$SID/mtr/capabilities"); echo "    能力：$R" | cut -c1-400

echo "== 5 在线升级"
panel "$V2"; api_pwlogin; wait_online "$SID" 60; check "面板换成新版本后探针自己连回来" '[[ $(online "$SID") == 1 && $(agent_ver "$SID") == "$A1" ]]' "$(agent_ver "$SID")"
F=$D/data/agents/nodelux-agent-darwin-$ARCH; up(){ T=200 post -X POST "$B/admin/servers/$SID/probe-upgrade"; }
keep(){ [[ $(nodelux-agent version) == "$A1" && $(agent_ver "$SID") == "$A1" && ! -e /usr/local/bin/nodelux-agent.new ]] && wait_online "$SID" 20; }
mv "$F.sig" "$D/ok.sig"; R=$(up); check "没有签名：拒绝，旧版本继续跑" '[[ $R == *签名* && $R != *已升级* ]] && keep' "$R"
sed 's/^./A/' "$D/ok.sig" > "$F.sig"; cmp -s "$D/ok.sig" "$F.sig" && sed 's/^./B/' "$D/ok.sig" > "$F.sig"; R=$(up); check "签名不对：拒绝，旧版本继续跑" '[[ $R == *签名* && $R != *已升级* ]] && keep' "$R"
cp "$D/ok.sig" "$F.sig"; cp "$F" "$D/ok.bin"; printf 'x' >> "$F"; R=$(up); check "安装包被改过：拒绝，旧版本继续跑" '[[ $R != *已升级* && $R == *签名* ]] && keep' "$R"; cp "$D/ok.bin" "$F"
cp "$PKG/broken/$(basename "$F")" "$PKG/broken/$(basename "$F").sig" "$D/data/agents/"; R=$(up); check "签名对、但新版本运行不了：拒绝，旧版本继续跑" '[[ $R == *试运行失败* && $R != *已升级* ]] && keep' "$R"; cp "$D/ok.bin" "$F"; cp "$D/ok.sig" "$F.sig"
P=$(pids); R=$(up); check "升级成功 $A1 → $V2" '[[ $R == *"已升级到 v$V2"* && $(nodelux-agent version) == "$V2" ]] && wait_ver "$SID" "$V2" 40' "$R $(sudo tail -5 /var/log/nodelux-agent.log)"
check "只有一个探针在跑，launchd 还在管" '[[ $(pids | wc -w) -eq 1 ]] && sudo launchctl print system/com.nodelux.agent | grep -q "state = running"' "$P → $(pids)"
sudo mv /usr/local/bin/nodelux-agent.old /usr/local/bin/nodelux-agent; sudo nlxa restart >/dev/null; wait_ver "$SID" "$A1" 30
R=$(sudo nlxa upgrade); check "nlxa upgrade" '[[ $R == *已升级到\ $V2* ]] && wait_ver "$SID" "$V2" 40' "$R"
P=$(pids); sudo kill -9 $P; check "升级后被强制结束也能拉起，还是新版本" 'newpid "$P" && wait_ver "$SID" "$V2" 30' "$(pids)"

echo "== 6 卸载"
R=$(sudo nlxa uninstall --yes); sleep 1
check "nlxa uninstall：进程、launchd、文件都没了" '[[ $R == *已卸载* && -z $(pids) && -z $(sudo ls -d /etc/nodelux "$LD" /usr/local/bin/nlxa /usr/local/bin/nodelux-agent* /var/log/nodelux-agent.log 2>/dev/null) ]] && ! sudo launchctl print system/com.nodelux.agent >/dev/null 2>&1' "$R $(pids) $(sudo ls -d /etc/nodelux "$LD" /usr/local/bin/n*lx* 2>&1)"
rinst >/dev/null; R=$(curl -fsSL "$U" | bash -s -- uninstall 2>&1); check "系统级的不用 sudo 卸载：写明要 root" '[[ $R == *root* && -n $(pids) ]]' "$R"
R=$(curl -fsSL "$U" | sudo bash -s -- uninstall 2>&1); sleep 1; check "用脚本卸载：也干净" '[[ $R == *已卸载* && -z $(pids) && -z $(sudo ls -d /etc/nodelux "$LD" /usr/local/bin/nlxa /usr/local/bin/nodelux-agent* /var/log/nodelux-agent.log 2>/dev/null) ]]' "$R $(pids) $(sudo ls -d /etc/nodelux "$LD" /usr/local/bin/nlxa /usr/local/bin/nodelux-agent* /var/log/nodelux-agent.log 2>&1)"
R=$(sudo find / -xdev -iname "*nodelux*" -not -path "$HOME/work/*" -not -path "$D/*" -not -path "$PKG*" -not -path "/private/var/folders/*" 2>/dev/null | grep -v "/_work\|/work/" | head); check "机器上没有留下我们的文件" '[[ -z $R ]]' "$R"
check "面板日志没有报错" '! grep -E "level=ERROR|panic" "$D/panel.log"' "$(grep -E "level=ERROR|panic" "$D/panel.log" | head -5)"
done_
