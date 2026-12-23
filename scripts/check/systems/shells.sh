#!/usr/bin/env bash
# 安装脚本在精简系统、老 shell 上走不走得通：先查语法，再把脚本会用到的命令藏起来，真的装一遍、卸一遍。用法：shells.sh <程序包目录>
set -u
HERE=$(cd "$(dirname "$0")" && pwd); . "$HERE/lib.sh"; cd "$HERE/../../.." || exit 1
PKG=$(realpath "$1"); W=/tmp/shells; GEN=$W/gen; J=$W/jar; B=http://127.0.0.1:18170; mkdir -p "$W/data/agents" "$GEN"
AI=internal/agentinstall/install.sh; WS="web/site/install.sh web/site/install-native.sh"
NOISE='unbound variable|syntax error|not found|unexpected|bad substitution|unrecognized|nvalid option|llegal option|[Uu]sage:|integer expression|No such file|ermission denied'

echo "== 1 语法"
# shellcheck disable=SC2086  # 不查 SC2034：只用来计数的循环变量会报"没用到"
R=$(shellcheck -S warning -e SC2034 $AI $WS 2>&1); check "shellcheck 没有警告：三个安装脚本" '[[ -z $R ]]' "$R"
# 脚本里现写出来的小脚本：每种服务管理方式的 service.sh、两种面板的 nlx 命令
( set +u; n=0; SVC=nodelux-agent; BIN=/usr/local/bin/$SVC; CONF_DIR=/etc/nodelux; RUN="$BIN run --config $CONF_DIR/agent.json"; LOG=/var/log/a.log; PL=/Library/a.plist; U=gui/501; HOME=/home/a; pat="$SVC run --config $CONF_DIR/"; have(){ :; }
  eval "$(sed -n "/^PROC_FN='/,/^}'/p" $AI)"; eval "$(sed -n '/^write_helper() {/,/^}/p' $AI | sed 's/^write_helper()/wh()/')"
  write_helper(){ n=$((n+1)); HELPER=$GEN/service-$n-$1.sh; wh "$1"; }; eval "$(awk '/write_helper [a-z-]+ <<EOF$/{p=1} p{print} /^EOF$/{p=0}' $AI)" )
for f in $WS; do { echo '#!/usr/bin/env bash'; echo 'DIR=/opt/nodelux SERVICE=nodelux SITE=http://x'; awk "/<<'EOF'\$/{p=1;next} /^EOF\$/{p=0} p" "$f"; } > "$GEN/nlx-$(basename "$f")"; done
echo "    $(ls "$GEN" | tr '\n' ' ')"
check "取到 8 份 service.sh、2 份 nlx" '[[ $(ls "$GEN"/service-* | wc -l) -eq 8 && $(ls "$GEN"/nlx-* | wc -l) -eq 2 ]]' "$(ls "$GEN")"
R=$(shellcheck -s sh -S warning "$GEN"/service-*.sh 2>&1; shellcheck -s bash -S warning -e SC2034 "$GEN"/nlx-* 2>&1); check "shellcheck 没有警告：写出来的小脚本" '[[ -z $R ]]' "$R"
R=$(for f in "$GEN"/service-*.sh; do dash -n "$f" 2>&1; done; docker run --rm -v "$GEN:/g:ro" alpine:3 sh -c 'for f in /g/service-*.sh; do sh -n "$f" 2>&1; done' 2>/dev/null); check "service.sh：dash、busybox 语法没问题" '[[ -z $R ]]' "$R"
for v in 3.2 4.2 5; do R=$(docker run --rm -v "$PWD:/r:ro" -v "$GEN:/g:ro" "bash:$v" -c 'for f in /r/internal/agentinstall/install.sh /r/web/site/install.sh /r/web/site/install-native.sh /g/*; do bash -n "$f" 2>&1 || echo "没过 $f"; done' 2>/dev/null); check "bash $v 语法没问题" '[[ -z $R ]]' "$R"; done

echo "== 2 探针：精简系统，逐个藏起命令"
V1=$(J1 "d['stable']" < "$PKG/releases/manifest.json"); tar xzf "$PKG/releases/$V1/nodelux-$V1-linux-amd64.tar.gz" -C "$W"; cp -f "$W"/agents/* "$W/data/agents/"
"$W/nodelux-panel" serve --listen :18170 --data "$W/data" > "$W/panel.log" 2>&1 & PANEL=$!
trap 'kill $PANEL $(cat $W/site.pid 2>/dev/null) 2>/dev/null; docker rm -f nx-old nx-mid nx-deb >/dev/null 2>&1' EXIT
wait_http "$B/health" 30; api_login "$("$W/nodelux-panel" login --data "$W/data" | grep -oE '[A-Z0-9]{4}-[A-Z0-9]{4}')"; TOK=$(enroll); check "面板就绪" '[[ -n $TOK ]]' "$(tail -5 "$W/panel.log")"
C(){ docker exec "nx-$n" sh -c "$*" 2>&1; }
hide(){ docker exec "nx-$n" sh -c 'rm -rf /nx; mkdir /nx; IFS=:; for d in $PATH; do ln -s "$d"/* /nx/ 2>/dev/null; done; unset IFS; for c in '"$*"'; do rm -f "/nx/$c"; done'; }   # /nx 里是全部命令的链接，去掉要藏的
I(){ docker exec ${WHO:-} -e PATH=/nx "nx-$n" /nx/bash -c "curl -fsSL $B/nodelux/install-nodelux-agent.sh | ${PRE:-}bash -s -- $*" 2>&1; }
run(){ I "'$TOK' '${P:-$B}' active-report"; }
num(){ C 'c=0; for p in /proc/[0-9]*; do case "$({ tr "\000" " " < $p/cmdline; } 2>/dev/null)" in */nodelux-agent\ run*) c=$((c+1)) ;; esac; done; echo $c'; }
rest(){ C 'find /etc /usr /var/log /home /tmp /small -iname "*nodelux*" -o -name nlxa 2>/dev/null; ls -d /tmp/tmp.* /small/* 2>/dev/null; crontab -l 2>/dev/null | grep nodelux; crontab -l -u tu 2>/dev/null | grep nodelux'; }
clean(){ local o; o=$(I uninstall); sleep 1; [[ $o == *已卸载* && $(num) == 0 && -z $(rest) ]] && ! grep -qE "$NOISE" <<<"$o" && return 0; echo "    卸载后：还有 $(num) 个进程；剩下 $(rest | tr '\n' ' ')；输出 $o"; return 1; }
one(){ # 名字 镜像 准备命令 启动 cron 的命令
  n=$1; echo "-- $2"; docker rm -f "nx-$n" >/dev/null 2>&1; docker run -d --init --name "nx-$n" --hostname "nx-$n" --network host --tmpfs /small:size=3m "$2" sleep 3600 >/dev/null || { bad "$2 起不来"; return; }
  C "$3" >/dev/null; echo "    $(C 'bash --version | head -1; ls -l /bin/sh | sed "s/.*\/bin\/sh/\/bin\/sh/"; for c in curl pgrep pkill crontab sudo runuser su readlink dd hostname systemctl; do command -v $c >/dev/null || printf "缺 %s；" $c; done' | tr '\n' ' ')"
  hide; R=$(run); check "$n：cron 没开也能装，写明重启后不会自己起来" '[[ $R == *安装完成* && $R == *没看到系统的定时服务* && $R != *开机由\ cron* && $(num) == 1 ]] && ! grep -qE "$NOISE" <<<"$R"' "$R"
  SID=$(C cat /etc/nodelux/agent.json | J1 "d['sid']" 2>/dev/null); check "$n：上线" 'wait_online "$SID" 40' "$(C tail -5 /var/log/nodelux-agent.log)"
  R=$(C /usr/bin/nlxa status); check "$n：PATH 里没有 /usr/local/bin 时也能直接用 nlxa" '[[ $R == *运行中* ]]' "$R"
  C "$4" >/dev/null; sleep 1; R=$(run); check "$n：cron 开了再装，写明开机由 cron 拉起，自启任务不重复" '[[ $R == *开机由\ cron\ 拉起* && $R != *没看到* && $(num) == 1 && $(C "crontab -l | grep -c nodelux") == 2 ]] && ! grep -qE "$NOISE" <<<"$R"' "$R $(C 'crontab -l')"
  check "$n：卸载干净" clean
  R=$(WHO="-u tu -e HOME=/home/tu" run); check "$n：普通账号装" '[[ $R == *安装完成* && $R == *开机由\ cron\ 拉起* && $(num) == 1 ]] && ! grep -qE "$NOISE" <<<"$R"' "$R"
  hide runuser sudo; R=$(run); check "$n：再用 root 装（没有 runuser、sudo），普通账号那个连定时任务一起清掉" '[[ $R == *已停用账号\ tu* && $R == *安装完成* && $(num) == 1 && -z $(C "ls -d /home/tu/.nodelux 2>/dev/null; crontab -l -u tu 2>/dev/null | grep nodelux") ]] && ! grep -qE "$NOISE" <<<"$R"' "$R $(C 'crontab -l -u tu')"
  check "$n：卸载干净" clean
  for h in "pgrep pkill" "readlink dd hostname" crontab; do # shellcheck disable=SC2086
    hide $h; R=$(run); check "$n：没有 $h 也能装、能卸干净" '[[ $R == *安装完成* && $(num) == 1 && ( $h != crontab || $R == *没有\ crontab* ) ]] && ! grep -qE "$NOISE" <<<"$R" && clean' "$R"; done
  hide; R=$(P=http://127.0.0.1:9 run); hide dd; R2=$(P=http://127.0.0.1:9 run); check "$n：下载不了时写明，什么都没留下" '[[ $R == *下载失败（可手动* && $R2 == *下载失败（可手动* && -z $(rest) ]]' "$R ---- $R2 $(rest)"
  hide; R=$(PRE="TMPDIR=/small " run); hide dd; R2=$(PRE="TMPDIR=/small " run); check "$n：临时目录太小时写明空间不足（没有 dd 时按下载失败提示），什么都没留下" '[[ $R == *写不进\ /small* && $R == *空间不足* && $R2 == *下载失败* && -z $(rest) ]]' "$R ---- $R2 $(rest)"
  docker rm -f "nx-$n" >/dev/null 2>&1; }
one old bash:3.2 'apk add curl busybox-suid; adduser -D tu' /usr/sbin/crond
one mid bash:4.2 'apk add curl busybox-suid; adduser -D tu' /usr/sbin/crond
one deb debian:stable-slim 'apt-get update -qq; apt-get install -y -qq curl cron; useradd -m tu' /usr/sbin/cron
check "面板日志没有报错" '! grep -E "level=ERROR|panic" "$W/panel.log"' "$(grep -E "level=ERROR|panic" "$W/panel.log" | head -5)"

echo "== 3 面板：查不到公网 IP，也没有 ss、hostname、readlink、sudo"
site_start "$PKG" 18201 http://127.0.0.1:18201 || bad "临时官网没起来"
sudo rm -rf /nx; sudo mkdir /nx; for d in /usr/local/sbin /usr/local/bin /usr/sbin /usr/bin; do sudo ln -s "$d"/* /nx/ 2>/dev/null; done; sudo rm -f /nx/ss /nx/hostname /nx/readlink /nx/sudo
echo "127.0.0.1 api.ipify.org" | sudo tee -a /etc/hosts >/dev/null
SH(){ local f=$1; shift; sudo env PATH=/nx /nx/bash -c "curl -fsSL http://127.0.0.1:18201/$f | bash -s -- $*" 2>&1; }
left(){ ls -d /opt/nodelux /etc/systemd/system/nodelux* /usr/local/bin/nlx /usr/local/bin/nodelux /usr/bin/nlx 2>/dev/null; }
for f in install-native.sh install.sh; do
  R=$(SH $f --ip); check "$f：装好，给出访问地址和登录码" '[[ $R == *安装完成* && $R == *访问地址：http://服务器IP:5555* && $R == *首次登录码* ]] && ! grep -qE "$NOISE" <<<"$R"' "$R"
  R=$(sudo nlx status 2>&1); check "$f：nlx status" '[[ $R == *running* || $R == *运行正常* ]]' "$R"
  R=$(SH $f --uninstall $([[ $f == install.sh ]] && echo --purge-data --yes)); [[ $f == install.sh ]] || sudo rm -rf /opt/nodelux; check "$f：卸载干净" '[[ $R == *已卸载* && -z $(left) ]] && ! grep -qE "$NOISE" <<<"$R"' "$R $(left)"
done
done_
