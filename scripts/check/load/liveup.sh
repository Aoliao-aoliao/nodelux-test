#!/usr/bin/env bash
# 老用户真实的升级过程，全部用正式发布的文件：装好旧版面板和探针 → 面板更新到现在的正式版 → 后台把探针升级上去。
# 探针只认官方签名；别的测试用的都是临时钥匙，正式签名对不对只有这里测得到，所以要等新版发布以后再跑。
# 用法：liveup.sh docker|native [旧版本号]。不写版本号就用官网的老命令装旧版（官网改成跳转到 GitHub 以后，要写版本号）。
# 要 root，会在这台机器上真装一遍（测完卸载）；已经装过面板或探针的机器不能跑
set -u; PORT=5555; source "$(dirname "$0")/lib.sh"
WHAT=${1:-docker}; OLD=${2:-}; I=/opt/nodelux; R=Aoliao-aoliao/nodelux; A=/usr/local/bin/nodelux-agent
GH=https://github.com/$R; RAW=https://raw.githubusercontent.com/$R/main; SITE=https://www.cccw.xyz
SH=install.sh; [[ $WHAT == native ]] && SH=install-native.sh
for f in $I /usr/local/bin/nlx $A /etc/nodelux; do [[ ! -e $f ]] || { echo "这台机器上已经有 $f，不在这里测"; exit 1; }; done
show() { sed -E 's/\x1b\[[0-9;]*m//g; s/^/  | /' <<< "$1" | grep -vE $'\r|^  \| *$|[A-Z0-9]{4}-[A-Z0-9]{4}' | cut -c1-200 | tail -"${2:-8}"; }
logs() { if [[ $WHAT == native ]]; then journalctl -u nodelux --no-pager -o cat; else docker logs nodelux 2>&1; fi; }
errors() { logs | grep -aE "level=ERROR|panic|no such (table|column)" | tail -5; }
ver() { curl -s -m 5 "$B/health" | grep -oE '"version" *: *"[^"]+"' | cut -d'"' -f4; }
aver() { api /api/admin/servers/active-probes/status | js "next((x.get('agentVersion') or '' for x in d['data']['servers'] if x['sid']=='$SID'),'')"; }
live() { api /api/allnode_status | js "(lambda s: isinstance(s, dict) and not s.get('offline') and s.get('cpu') is not None)(d['data']['$SID'].get('stat'))"; }
online() { local i; for ((i = 0; i < 90; i++)); do [[ $(aver) == "$1" && $(live) == True ]] && return 0; sleep 1; done; return 1; }
alog() { journalctl -u nodelux-agent -n 5 --no-pager -o cat 2>&1; }
fresh

V=$(curl -fsSLI --retry 3 -o /dev/null -w '%{url_effective}' "$GH/releases/latest"); V=${V##*/tag/v}
want "GitHub 上现在的正式版是 $V" '[[ $V =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]' "$V"

say "1 装旧版面板和探针"
if [[ -n $OLD ]]; then CMD="curl -fsSL $RAW/$SH | bash -s -- --image-tag=$OLD"; elif [[ $WHAT == native ]]; then CMD="curl -fsSL $SITE/$SH | bash"; else CMD="curl -fsSL www.cccw.xyz | bash"; fi
echo "运行：$CMD"; OUT=$(bash -c "$CMD" 2>&1); RC=$?; show "$OUT"; wait_up 60 > /dev/null; V0=$(ver)
want "装好了旧版 $V0" '[[ $RC == 0 && $OUT == *安装完成* && -n $V0 && $V0 != "$V" ]]' "返回 $RC，$V0"
rm -f "$J"; CODE=$(nlx login | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}" | head -1); curl -s -o /dev/null -c "$J" -b "$J" -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" "$B/login/first-code"; csrf
api /admin/change-password "{\"newPassword\":\"$PASS\"}" > /dev/null; touch "$W/.haspass"; want "设好密码、登录" login
TOK=$(api /api/admin/v1/node-enrollments '{"validityMinutes":30}' | js "d['data']['token']")
OUT=$(curl -fsSL "$B/nodelux/install-nodelux-agent.sh" | bash -s -- "$TOK" "$B" active-report 2>&1); show "$OUT"
SID=$(grep -oE '"sid": "[a-z0-9]+"' /etc/nodelux/agent.json | cut -d'"' -f4); A0=$($A version)
want "旧探针 $A0 装好、上线" '[[ -n $SID && -n $A0 ]] && online "$A0"' "$(aver) $(live) $(alog)"

say "2 面板更新"
CMD="curl -fsSL $RAW/$SH | bash -s -- --update"; echo "运行：$CMD"; OUT=$(bash -c "$CMD" 2>&1); RC=$?; show "$OUT"
want "面板从 $V0 更新到 $V" '[[ $RC == 0 && $(wait_up 120) != 没* && $(ver) == "$V" ]]' "返回 $RC，$(ver)"
want "原来的密码能登录" login; want "旧探针自己连回来，有数据" 'online "$A0"' "$(aver) $(live) $(alog)"

say "3 在后台升级探针"
A1=$(api /admin/settings/agent-releases | grep -oE '"latestVersion":"[^"]+"' | cut -d'"' -f4)
OUT=$(T=200 api "/admin/servers/$SID/probe-upgrade" "" POST); want "从 $A0 升级到 $A1，官方签名通过" '[[ -n $A1 && $A1 != "$A0" && $OUT == *"已升级到 v$A1"* ]]' "$OUT $(alog)"
want "以新版本连上，有数据" 'online "$A1" && [[ $($A version) == "$A1" ]]' "$(aver) $(live) $(alog)"
curl -fsSL --retry 3 -o "$W/agent" "$GH/releases/download/v$V/nodelux-agent-linux-amd64"; want "和 GitHub 上发布的是同一个文件" 'cmp -s "$W/agent" $A' "$(sha256sum "$W/agent" $A)"

say "4 更新过的机器再更新、重启、卸载"
OUT=$(nlx update 2>&1); RC=$?; show "$OUT"; want "nlx update 改从 GitHub 更新，还是 $V" '[[ $RC == 0 && $(wait_up 120) != 没* && $(ver) == "$V" ]]' "返回 $RC，$(ver)"
systemctl restart nodelux-agent; login; want "探针重启后还是新版本，有数据" 'sleep 3; online "$A1"' "$(aver) $(live) $(alog)"; want "面板日志没有报错" '[[ -z $(errors) ]]' "$(errors)"
OUT=$(curl -fsSL "$B/nodelux/install-nodelux-agent.sh" | bash -s -- uninstall 2>&1); want "探针卸干净" '[[ ! -e $A && ! -e /etc/nodelux ]]' "$OUT"
if [[ $WHAT == native ]]; then OUT=$(nlx uninstall 2>&1); rm -rf "$I"; else OUT=$(nlx uninstall --purge-data --yes 2>&1); fi
want "面板卸干净" '[[ ! -e $I && ! -e /usr/local/bin/nlx && $(wait_up 2) == 没* ]]' "$OUT"
finish
