#!/usr/bin/env bash
# 更新后想退回原来的版本：用已发布的旧版和当时的安装脚本装好、攒点数据，更新到现在的代码，再照文档「连版本一起退回」的命令一条条执行，最后重新升上来。
# 命令直接从文档网页里取，文档改了测的也跟着改。探针不会跟着退回，所以还要看新探针连旧面板能不能用。
# 用法：rollback.sh native|docker [旧版本号，不写就用 GitHub 上最新的正式版]。要 root，会在这台机器上真装一遍（测完卸载）
set -u; PORT=18130; source "$(dirname "$0")/lib.sh"
WHAT=${1:-docker}; I=/opt/nodelux; S=http://127.0.0.1:18131; REL=$W/releases
R=Aoliao-aoliao/nodelux; RAW=https://raw.githubusercontent.com/$R; GH=https://github.com/$R
OLD=${2:-$(curl -fsSLI --retry 3 -o /dev/null -w '%{url_effective}' $GH/releases/latest)}; OLD=${OLD##*/tag/v}
NEW=1.0.2   # nodelux-panel-new 是现在的代码，只把版本号写大了（见 check-load.yml）：刚发布完、版本号还没往上加的时候也能测
SRC=$(cd "$HERE/../../.." && pwd); DB=$I/data/nodelux.db
show() { sed -E 's/\x1b\[[0-9;]*m//g; s/^/  | /' <<< "$1" | grep -vE $'\r|^  \| *$' | cut -c1-200 | tail -"${2:-14}"; }
clean() {
  pkill -f "$W/agent" 2> /dev/null; pkill -f "fakegh.py --listen 127.0.0.1:18131" 2> /dev/null
  if [[ $WHAT == native ]]; then systemctl disable --now nodelux > /dev/null 2>&1; rm -f /etc/systemd/system/nodelux.service; systemctl daemon-reload; else docker rm -f nodelux > /dev/null 2>&1; fi
  rm -rf "$I" /usr/local/bin/nlx
}
logs() { if [[ $WHAT == native ]]; then journalctl -u nodelux --no-pager -o cat; else docker logs nodelux 2>&1; fi; }
links() { logs | grep -c 'msg="agent online"'; }
ver() { curl -s -m 5 "$B/health" | grep -oE '"version" *: *"[^"]+"' | cut -d'"' -f4; }
names() { sqlite3 -readonly "$DB" "SELECT name FROM servers ORDER BY name" | paste -sd,; }
agent() { pkill -f "$W/agent" 2> /dev/null; sleep 1; cp "$1" "$W/agent.new" && mv -f "$W/agent.new" "$W/agent"; chmod 755 "$W/agent"; nohup "$W/agent" run --config "$W/agent.json" >> "$W/agent.log" 2>&1 & }
back() { # 探针重新连上，并且有新数据：$1 是之前连上过几次
  local i; for ((i = 0; i < 90; i++)); do (($(links) > $1)) && break; sleep 1; done; (($(links) > $1)) || return 1
  for ((i = 0; i < 40; i++)); do [[ $(api /api/allnode_status | js "d['data']['$SID']['stat']['cpu'] is not None") == True ]] && return 0; sleep 1; done; return 1
}
errors() { logs | grep -aE "level=ERROR|panic|readonly|no such (table|column)" | tail -5; }
pack() { # 把现在这一版做成安装包（Docker 版直接做成镜像；安装脚本会清掉别的版本，每次更新前都要做）
  mkdir -p "$W/pkg/agents" "$REL/$NEW"; install -m755 "$BIN/nodelux-panel-new" "$W/pkg/nodelux-panel"; cp "$BIN/nodelux-agent" "$W/pkg/agents/nodelux-agent-linux-amd64"
  if [[ $WHAT == native ]]; then local f=nodelux-$NEW-linux-amd64.tar.gz; tar czf "$REL/$NEW/$f" -C "$W/pkg" nodelux-panel agents; (cd "$REL/$NEW" && sha256sum "$f" > "$f.sha256")
  else cp "$SRC/Dockerfile.release" "$W/pkg/Dockerfile"; cp "$SRC/deploy/entrypoint.sh" "$W/pkg/"; mkdir -p "$W/pkg/data"; docker build -q -t "nodelux/nodelux:$NEW" "$W/pkg" > /dev/null; fi
}
auto() { local t; t=$(date +%s); systemctl start nodelux-update.service; journalctl -u nodelux-update --since "@$t" --no-pager -o cat; }   # 相当于到了每天自动更新的时间
stable() { echo "{\"stable\":\"$1\",\"dev\":\"$1\"}" > "$REL/manifest.json"; }
fresh; clean; mkdir -p "$REL/$OLD"

say "1 用已发布的 $OLD 和当时的安装脚本装好，攒点数据"
SH=install.sh; F=nodelux-image-$OLD-linux-amd64.tar.gz; [[ $WHAT == native ]] && { SH=install-native.sh; F=nodelux-$OLD-linux-amd64.tar.gz; }
for f in "$F" "$F.sha256"; do curl -fsSL --retry 3 -o "$REL/$OLD/$f" "$GH/releases/download/v$OLD/$f" || { echo "下载 $f 失败"; exit 1; }; done
curl -fsSL --retry 3 "$RAW/v$OLD/$SH" | sed "s#$RAW/main#$S#g; s#https://api.github.com/repos/$R#$S/api#g; s#$GH#$S#g" > "$W/old-install.sh"
python3 "$HERE/../oldver.py" "$OLD" "$W/old" && cp "$W/old/agents/nodelux-agent-linux-amd64" "$W/agent-old"
stable "$OLD"; python3 "$HERE/../fakegh.py" --listen 127.0.0.1:18131 --site-url $S --releases "$REL" > "$W/site.log" 2>&1 &   # 安装脚本和安装包都从它这里下载
for _ in $(seq 1 40); do curl -fs "$S/health" > /dev/null && break; sleep 0.25; done
AU=; [[ $WHAT == docker ]] && AU=--enable-watchtower   # Docker 版顺便开着自动更新
OUT=$(bash "$W/old-install.sh" --port=$PORT $AU 2>&1); show "$OUT" 5; want "装好 $OLD" '[[ $OUT == *安装完成* && $(wait_up 30) != 没* && $(ver) == "$OLD" ]]' "$(ver)"
rm -f "$J"; CODE=$(nlx login | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}" | head -1); curl -s -o /dev/null -c "$J" -b "$J" -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" "$B/login/first-code"; csrf
api /admin/change-password "{\"newPassword\":\"$PASS\"}" > /dev/null; touch "$W/.haspass"; want "设好密码、登录" login
add() { api /admin/servers/add "$1" | grep -oE '"sid": ?"[a-z0-9]+"' | head -1 | grep -oE '[a-z0-9]+"$' | tr -d '"'; }
SID=$(add '{"name":"旧节点-在线","status":1}'); add '{"name":"旧节点-付费","status":1,"price":88,"currency":"CNY","cycle":"monthly","expire_time":1900000000}' > /dev/null
api /admin/setting '{"site":{"name":"旧站点名"}}' > /dev/null
TOK=$(api /api/admin/v1/node-enrollments "{\"validityMinutes\":30,\"sid\":\"$SID\",\"targetSid\":\"$SID\"}" | js "d['data']['token']")
"$W/agent-old" register --panel "$B" --key "$TOK" --config "$W/agent.json" 2>&1 | tail -1
N=$(links); agent "$W/agent-old"; want "当时的探针 $("$W/agent-old" version) 连上" 'back $N' "$(tail -3 "$W/agent.log")"
sleep 70; WAS=$(names); echo "节点：$WAS"

say "2 更新到 $NEW（Docker 版等它自动更新，直装版用 nlx update）"
pack; stable "$NEW"; N=$(links); [[ $WHAT == docker ]] && N=0
if [[ $WHAT == docker ]]; then OUT=$(auto); else OUT=$(nlx update 2>&1); fi; show "$OUT"; want "更新到 $NEW" '[[ $(wait_up 60) != 没* && $(ver) == "$NEW" ]]' "$(ver)"
want "原来的密码能登录，节点都在" '[[ $(login; echo $?) == 0 && $(names) == "$WAS" ]]' "$(names)"; login; want "旧探针自己连回来" 'back $N' "$(tail -3 "$W/agent.log")"
N=$(links); agent "$BIN/nodelux-agent"; want "换成新探针 $("$BIN/nodelux-agent" version) 也连得上" 'back $N' "$(tail -3 "$W/agent.log")"
add '{"name":"更新后加的","status":1}' > /dev/null; api "/admin/servers/$SID/edit" '{"name":"更新后改的名字","status":1}' > /dev/null; sleep 65; echo "节点：$(names)"
want "更新前自动留了一份副本" '(($(ls $I/data/backups/protection/pre-upgrade-*.db.gz | wc -l) == 1))' "$(ls $I/data/backups/protection)"

say "3 照文档退回 $OLD"
python3 - "$SRC/web/docs/files/panel-migration.html" > "$W/doc.sh" <<'P'
import html, re, sys
t = open(sys.argv[1], encoding="utf-8").read(); i = t.index("连版本一起退回"); s = t[i:t.index("</details>", i)]
print("\n".join(html.unescape(re.sub(r"<[^>]+>", "", m)) for m in re.findall(r"<pre[^>]*>([\s\S]*?)</pre>", s)))
P
sed 's/^/  文档：/' "$W/doc.sh"; want "文档里取到了命令" '[[ $(cat "$W/doc.sh") == *"nlx stop"*gunzip*"--image-tag="* ]]'
COPY=$(ls $I/data/backups/protection | grep pre-upgrade | tail -1); sed "s/pre-upgrade-日期-时间.db.gz/$COPY/; s/原来的版本号/$OLD/" "$W/doc.sh" > "$W/steps.sh"
N=$(links); [[ $WHAT == docker ]] && N=0; OUT=$(cd /root && bash "$W/steps.sh" 2>&1); show "$OUT" 20
want "退回 $OLD，面板能打开" '[[ $(wait_up 60) != 没* && $(ver) == "$OLD" ]]' "$(ver)"
want "节点回到更新前的样子" '[[ $(names) == "$WAS" ]]' "$(names)"; want "原来的密码能登录" login
want "新探针连得上旧面板，有数据" 'back $N' "$(tail -3 "$W/agent.log")"
want "改了能存" '[[ $(api "/admin/servers/$SID/edit" "{\"name\":\"退回后改的\",\"status\":1}") != *rror* && $(names) == *退回后改的* ]]' "$(names)"
api "/admin/servers/$SID/edit" '{"name":"旧节点-在线","status":1}' > /dev/null
sleep 65; want "日志没有报错" '[[ -z $(errors) ]]' "$(errors)"; ls -ln $I/data | head -12
[[ $WHAT == native ]] || { show "$(auto)"; want "指定过版本号，自动更新不会又把它升上去" '[[ $(ver) == "$OLD" ]]' "$(ver)"; }
want "换下来的新数据库还留着" '[[ -s $I/data/broken/nodelux.db ]]'; want "数据库完好" '[[ $(sqlite3 -readonly "$DB" "PRAGMA quick_check") == ok ]]'

say "4 等新版修好了再更新上来（这一次 GitHub 每个地址第一次都回 503）"
pack; touch "$REL/flaky"; N=$(links); [[ $WHAT == docker ]] && N=0; OUT=$(nlx update 2>&1); show "$OUT"
[[ $WHAT == native ]] || want "再试的时候不冒出报错" '[[ $OUT != *"curl: ("* ]]' "$OUT"   # 直装版下载安装包时带进度条，会说「过一秒再试」
want "又更新到 $NEW（没有被指定过的旧版本号拦住）" '[[ $(wait_up 60) != 没* && $(ver) == "$NEW" ]]' "$(ver)"; want "密码、节点都在" '[[ $(login; echo $?) == 0 && $(names) == "$WAS" ]]' "$(names)"; login
want "探针连回来" 'back $N' "$(tail -3 "$W/agent.log")"; want "日志没有报错" '[[ -z $(errors) ]]' "$(errors)"
[[ $WHAT == native ]] || { touch "$REL/flaky"; OUT=$(auto); want "GitHub 第一次回 503，每天的自动更新也会再试" '[[ $OUT == *"已是最新版本 $NEW"* ]]' "$OUT"; }
rm -f "$REL/flaky"

say "5 没照文档、只换回旧版本不换数据库"
OUT=$(nlx update --image-tag="$OLD" 2>&1); show "$OUT"; wait_up 60 > /dev/null; V=$(ver); echo "现在是 $V；报错：$(errors)"
want "面板打得开：旧版能用，或者自动换回了新版" '[[ $V == "$OLD" || $V == "$NEW" ]]' "$V"; want "密码、节点都在" '[[ $(login; echo $?) == 0 && $(names) == "$WAS" ]]' "$(names)"
clean; finish
