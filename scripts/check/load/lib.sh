# 公用函数：把面板关进 1 核 + 限定内存的小机器里跑、登录、造节点、开模拟探针。要 root，机器上有 systemd。
# 约定：程序在 $BIN（nodelux-panel、nodelux-agent、load），临时文件在 $W；模拟探针、访客、浏览器都放在第 1~3 号核，不和面板抢。
BIN=${BIN:-/opt/load}; W=${W:-/tmp/nlx-load}; D=${D:-$W/data}; PORT=${PORT:-18200}; B=http://127.0.0.1:$PORT; J=$W/jar; PP=http://127.0.0.1:18201; CTL=http://127.0.0.1:18210
UNIT=${UNIT:-nlx-load}; HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd); PASS=Test-Pass-123; FAILN=0
LOAD="taskset -c 1-3 $BIN/load"
say() { echo; echo "==== $(date +%T) $*"; }
ok() { echo "  PASS $*"; }
bad() { FAILN=$((FAILN + 1)); echo "  FAIL $*"; }
want() { if eval "$2"; then ok "$1"; else bad "$1 :: ${3:-}"; fi; }   # 名称 条件 出错时显示的内容
finish() { pkill -P $$ 2>/dev/null; echo; echo "结果：失败 $FAILN"; [[ $FAILN == 0 ]]; }   # 先停掉还在后台的程序：它们占着输出，任务会一直等到超时
ms() { date +%s%3N; }
secs() { awk "BEGIN{printf \"%.1f\", ($(ms) - $1) / 1000}"; }   # 从某个毫秒时刻到现在几秒

# 起面板：start_panel <内存，如 1G> [CPU 配额，默认 100%] [systemd-run 的其它参数…]
start_panel() {
  local mem=$1 cpu=${2:-100%}; shift; [[ $# -gt 0 ]] && shift
  systemctl reset-failed "$UNIT" 2>/dev/null
  systemd-run --quiet --unit="$UNIT" -p AllowedCPUs=0 -p CPUQuota="$cpu" -p MemoryMax="$mem" -p MemorySwapMax=0 -p Restart=always -p RestartSec=3 -p LimitNOFILE=65535 \
    -p StandardOutput=append:"$W/panel.log" -p StandardError=append:"$W/panel.log" -E NODELUX_TEST_PPROF=127.0.0.1:18201 "$@" "$BIN/nodelux-panel" serve --listen ":$PORT" --data "$D"
}
stop_panel() { systemctl stop "$UNIT" 2>/dev/null; while systemctl is-active -q "$UNIT"; do sleep 0.2; done; }
wait_up() { # 最多等几秒；输出等了多少毫秒
  local t0 i; t0=$(ms)
  for ((i = 0; i < ${1:-60} * 5; i++)); do curl -s -m 2 "$B/health" 2>/dev/null | grep -q ok && { echo $(($(ms) - t0)); return 0; }; sleep 0.2; done
  echo "没起来"; return 1
}
csrf() { CSRF=$(curl -s -m 60 -b "$J" "$B/admin/servers" | grep -oE '"csrfToken":"[0-9a-f]{64}"' | head -1 | cut -d'"' -f4); }
login() { # 第一次：登录码 → 设密码；之后用密码登录
  local code; rm -f "$J"
  if [[ ! -f $W/.haspass ]]; then
    code=$("$BIN/nodelux-panel" login --data "$D" | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
    curl -s -o /dev/null -c "$J" -b "$J" -H "Content-Type: application/json" -d "{\"code\":\"$code\"}" "$B/login/first-code"; csrf
    api /admin/change-password "{\"newPassword\":\"$PASS\"}" > /dev/null; touch "$W/.haspass"; rm -f "$J"
  fi
  curl -s -o /dev/null -c "$J" -b "$J" -H "Content-Type: application/json" -d "{\"originalPassword\":\"$PASS\"}" "$B/login"; csrf
  COOKIE=$(awk '!/^# /&&NF>=7{sub(/^#HttpOnly_/,"");printf "%s%s=%s",(n++?"; ":""),$6,$7}' "$J")
  [[ -n $CSRF ]] || { echo "登录没成功"; return 1; }
}
api() { curl -s -m "${T:-120}" -b "$J" -c "$J" -H "Content-Type: application/json" -H "X-CSRF-Token: ${CSRF:-}" ${2:+-d "$2"} ${3:+-X "$3"} "$B$1"; }
reauth() { api /api/admin/v1/auth/reauth "{\"secret\":\"$PASS\"}" > /dev/null; }   # 下载、恢复备份前要再验证一次身份
js() { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)" 2>/dev/null; }

fresh() { stop_panel; pkill -x load 2>/dev/null; rm -rf "${W:?}"; mkdir -p "$D"; }
seed_nodes() { "$BIN/load" seed --data "$D" --nodes "$1" --targets "$2" --http "${3:-2}" --out "$W/nodes.json"; }   # 节点数 网络目标数 网站检测数
start_agents() { # 陆续连上的时间 [其它参数]
  local ramp=${1:-10s}; [[ $# -gt 0 ]] && shift
  $LOAD agents --panel "$B" --nodes "$W/nodes.json" --ramp "$ramp" "$@" > "$W/agents.log" 2>&1 & AGENTS=$!
}
agents_status() { curl -s "$CTL/status?reset=${1:-0}"; }
wait_agents() { # 等到全部在线（或者写明的台数），最多几秒；输出用了几秒
  local t0 s; t0=$(ms)
  while (($(ms) - t0 < ${1:-120} * 1000)); do s=$(agents_status | js "d['在线']>=${2:-d['总数']}"); [[ $s == True ]] && { echo $((($(ms) - t0) / 1000)); return 0; }; sleep 0.5; done
  echo "没全连上"; agents_status; return 1
}
integrity() { sqlite3 "$1" 'PRAGMA integrity_check' 2>&1 | head -3; }
machine() { echo "机器：$(nproc) 核 $(awk -F: '/model name/{print $2;exit}' /proc/cpuinfo)，内存 $(free -m | awk '/Mem/{print $2}') MB，磁盘空闲 $(df -BG --output=avail / | tail -1 | tr -d ' ')；面板：$(systemctl show "$UNIT" -p AllowedCPUs -p CPUQuotaPerSecUSec -p MemoryMax | tr '\n' ' ')"; }
problems() { grep -aE "panic|level=ERROR|level=WARN|fatal|database is locked|出错" "$W/panel.log" | sed -E 's/time=[^ ]+ //; s/(sid|node)=[^ ]+/\1=…/g; s/load[0-9]{6}/…/g' | sort | uniq -c | sort -rn | head -"${1:-15}" | cut -c1-300; }
