#!/usr/bin/env bash
# 在 mac 上开一台 iPhone 模拟器，起面板和真探针，用真的 iPhone Safari 查页面。用法：ios.sh <做什么> [boot|look|tap|end]（程序放在 bin/）
# 流程里把开机、看页面、手指点分成几步，前一步的日志和截图不用等全部跑完就能下载；后面那个词不写就一口气做完
#   ios  最新系统、小屏（iPhone SE）：每一页打开看一遍（ios.js），再用手指点一遍（ios-tap.js）    ios-big  同样的事，换成有刘海的大屏
#   ios-look、ios-tap  只做其中一半    ios-16.4  先下载这个版本的系统，每一页打开看崩不崩溃（GitHub 的 mac 上还没开起来过：桌面一直在空转，网址打不开）    ios-boot  只开机，看机器卡在哪
# GitHub 的 mac 很小，模拟器刚开机时一百多个后台服务（Siri、照片、健康、小组件、商店……）一起整理数据，机器要卡十多分钟，网址迟迟打不开。
# 所以开机时就不让网页用不到的服务启动；每一步都打印时间和负载，卡在哪一眼能看出来。环境变量 ONLY 只看几页，TAP 只点名字对得上的几样。
set -u; cd "$(dirname "$0")/../../.."; W=$PWD; B=http://127.0.0.1:18140; S=$W/scripts/check/browser; D=/tmp/nlx-ui; export OUT=$W/out; mkdir -p "$OUT"; chmod -R +x bin
K=${1:-ios}; T0=$(date +%s); say() { echo "[$(( $(date +%s) - T0 )) 秒] $*"; }
stat1() { say "负载 $(sysctl -n vm.loadavg | tr -d '{}')| 可用内存 $(memory_pressure -Q 2>/dev/null | awk 'END{print $NF}') 换页 $(sysctl -n vm.swapusage | awk '{print $6}') | 进程 $(ps -A | wc -l | tr -d ' ') 等硬盘 $(ps -Ao state= | grep -c '^U') | $(ps -Ao pcpu=,comm= -r | awk 'NR<9{p=$1; m=/simruntime|CoreSimulator/ ? "机内" : ""; sub(/.*\//, ""); printf "%s %s%s；", p, m, $0}')"; }
# 用不上的后台服务（按名字里的字找，模拟器和这台 mac 都用这份名单）；上面打印负载时，名字前面写着「机内」的是模拟器里的
OFF='siri|assistant|corespeech|speech|voice|suggest|proactive|duet|intelligence|generative|modelmanager|modelcatalog|photo|mediaanalysis|assetsd|health|fitness|\.homed|homeenergy|news|weather|stock|appstore|itunes|storekit|storeaccount|SetStore|gamed|gamecenter|passd|passbook|wallet|financ|remind|calendar|calaccess|exchange|dataaccess|maild|email|Maps|navd|geod|geoanalytics|routined|chronod|widget|replicat|sociallayer|imagent|imtransfer|imautomatic|identityservices|cloudd|cloudphoto|cloudpair|icloud|\.bird|tipsd|tourist|translation|ScreenTime|UsageTracking|family|triald|spindump|tailspin|ReportCrash|DiagnosticPipeline|analyticsd|symptomsd|airplay|AirPlay|carplay|carkit|nanoregistry|nanotime|nfcd|nearby|findmy|searchparty|biome|knowledge|contextstore|adprivacy|promotedcontent|podcast|bookassetd|medialibrary|searchd|corespotlight|spotlight|warmd|askperm|rapport|followup|askto|coreidv|peopled|momentsd|journal|workout|mobileasset|softwareupdate|backupd|pairedsync|akd$|amsaccounts|amsengagement|videosubscriptions|swtransparency|transparencyd|sosd|eventkit|linkd|appintents|ospredict|dprivacy|mlhost|mlruntime|privatecloud|asktd|fmfd|fmflocator|BackgroundShortcut|apsd|heard|ShortcutsWidget|mercuryposter|remotemanagement|airportd$'
host_trim() { # 这台 mac 自己的：不建索引，不整理照片、Siri，程序出错时不写长报告
  local n; sudo mdutil -a -i off >/dev/null 2>&1; for n in spindump tailspind ReportCrash.Root metadata.mds analyticsd; do sudo launchctl bootout system/com.apple.$n 2>/dev/null; done
  n=$(launchctl list | awk '{print $3}' | grep '^com\.apple\.' | grep -E "$OFF"); xargs -P4 -I{} sh -c 'launchctl disable gui/501/{}; launchctl bootout gui/501/{}' <<<"$n" >/dev/null 2>&1; say "这台 mac 上关掉 $(wc -l <<<"$n" | tr -d ' ') 个后台服务"
}
boot() { # boot <系统版本，空着用最新的> <机型，按顺序试>；开好后 UDID、VER 里是编号和版本
  local v=$1 rt id root d off; shift; say "$(sw_vers -productVersion) $(uname -m)，$(sysctl -n hw.ncpu) 核 $(( $(sysctl -n hw.memsize) / 1073741824 )) GB，$(xcodebuild -version | tr '\n' ' ')"
  has() { xcrun simctl list runtimes | grep -E "^iOS ${v:-[0-9.]+} " | tail -1; }; rt=$(has); say "系统：${rt:-没有，要下载}"
  [[ -n $rt ]] || for d in 1 2 3; do xcodebuild -downloadPlatform iOS -buildVersion "$v" 2>&1 | tr '\r' '\n' | tail -2; rt=$(has); [[ -n $rt ]] && break; done
  VER=$(grep -oE '[0-9]+\.[0-9]+' <<<"$rt" | head -1); id=$(grep -oE 'com\.apple\.CoreSimulator\.SimRuntime\.iOS[0-9-]+' <<<"$rt"); UDID=
  for d in "$@"; do UDID=$(xcrun simctl create nlx com.apple.CoreSimulator.SimDeviceType.$d "$id" 2>/dev/null) && break; done; [[ -n $UDID ]] || { say "FOUND [脚本] 建不了 iOS ${v} 的模拟器"; return 1; }
  root=$(xcrun simctl list runtimes -j | python3 -c "import json,sys;print([x.get('runtimeRoot','') for x in json.load(sys.stdin)['runtimes'] if x['identifier']=='$id'][0])")
  off=$(ls "$root/System/Library/LaunchDaemons" 2>/dev/null | sed -n 's/\.plist$//p' | grep -E "$OFF"); export UDID VER; say "iOS $VER ${d}，开机时不启动 $(wc -l <<<"$off" | tr -d ' ') 个后台服务（一共 $(ls "$root/System/Library/LaunchDaemons" | wc -l | tr -d ' ') 个）"
  xcrun simctl boot "$UDID" $(sed 's/^/--disabledJob=/' <<<"$off"); say "开机命令返回 $?"
  xcrun simctl bootstatus "$UDID" -b > /tmp/bootstatus 2>&1 & d=$!; for _ in $(seq 180); do kill -0 $d 2>/dev/null || break; sleep 5; done; kill $d 2>/dev/null; grep -v '^ *$' /tmp/bootstatus | tail -2; say "开机完成"
  xcrun simctl spawn "$UDID" defaults write com.apple.keyboard.preferences DidShowContinuousPathIntroduction -bool true   # 键盘第一次弹出时有一页「滑动打字」的教学，会把整个键盘盖住
  # 有的服务（推送、小组件、健康……）开机参数关不掉，照样在跑，开好以后再关一次
  off=$(xcrun simctl spawn "$UDID" launchctl list | awk '$1 != "-" {print $3}' | grep '^com\.apple\.' | grep -E "$OFF"); say "还在跑的有 $(wc -l <<<"$off" | tr -d ' ') 个：$(tr '\n' ' ' <<<"$off" | cut -c1-900)"
  xargs -P4 -I{} xcrun simctl spawn "$UDID" launchctl bootout system/{} <<<"$off" 2>&1 | sort | uniq -c | sort -rn | head -5; say "再关一次，还剩 $(xcrun simctl spawn "$UDID" launchctl list | awk '$1 != "-" {print $3}' | grep -cE "$OFF") 个"
  for d in $(seq 10); do [[ $(sysctl -n vm.loadavg | awk '{print int($2)}') -lt ${CALM:-12} ]] && break; sleep 8; done; say "负载 $(sysctl -n vm.loadavg)"
}
ssh_seed() { # 网页终端要连的本机 SSH（一次性密钥）
  local d=$D/sshd sid csrf r; mkdir -p $d; ssh-keygen -q -t ed25519 -N '' -f $d/id; ssh-keygen -q -t ed25519 -N '' -f $d/host; cp $d/id.pub $d/keys
  printf 'ListenAddress 127.0.0.1\nPort 2222\nHostKey %s/host\nAuthorizedKeysFile %s/keys\nPasswordAuthentication no\nStrictModes no\nUsePAM yes\nPidFile %s/pid\n' $d $d $d > $d/conf; sudo /usr/sbin/sshd -f $d/conf
  sid=$(grep -oE '"sid": "[a-z0-9]+"' $D/agent.json | cut -d'"' -f4); csrf=$(curl -s -b $D/jar $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
  r=$(python3 -c "import json;print(json.dumps({'data':{'ssh':{'host':'127.0.0.1','port':2222,'username':'$USER','privateKey':open('$d/id').read()}}}))" | curl -s -b $D/jar -H 'Content-Type: application/json' -H "X-CSRF-Token: $csrf" -d @- $B/admin/servers/$sid/edit); [[ $r == *'"success":true'* ]] || echo "FOUND [脚本] SSH 没设上：${r:0:200}"
}
PART=${2:-all}; part() { [[ $PART == all || $PART == "$1" ]]; }; exec > >(tee -a "$OUT/log.txt") 2>&1
if part boot; then
  stat1; host_trim; (while sleep 20; do stat1; done) >> "$OUT/load.txt" 2>&1 & echo $! > /tmp/ios.watch
  nohup bash scripts/ui-crawl/seed.sh "$W/bin" > /tmp/seed.log 2>&1 & SEED=$!
  SMALL="iPhone-SE-3rd-generation iPhone-17e iPhone-16e"
  case $K in ios-big*) boot "" iPhone-17 iPhone-18-Pro iPhone-16 ;; ios-[0-9]*) boot "${K#ios-}" $([[ $K == ios-16.* ]] && echo iPhone-X) $SMALL ;; *) boot "" $SMALL ;; esac || exit 1
  wait $SEED || echo "FOUND [脚本] 面板没起来"; tail -3 /tmp/seed.log; ssh_seed; echo "export UDID=$UDID VER=$VER" > /tmp/ios.env; cat "$OUT/load.txt"
fi
. /tmp/ios.env
[[ -x /tmp/mac-mouse || $K == *-boot ]] || { defaults write com.apple.iphonesimulator ConnectHardwareKeyboard -bool false; swiftc -O -o /tmp/mac-mouse "$S/mac-mouse.swift"; }   # 不接电脑键盘，点输入框时才会像真手机那样弹出键盘
if part look && [[ $K != *-tap && $K != *-boot ]]; then MOUSE=$([[ $K == ios-[0-9]* ]] || echo /tmp/mac-mouse) node "$S/ios.js" $B || echo "FOUND [脚本] 退出码 $?"; fi
if part tap && [[ $K != *-look && $K != *-boot && $K != ios-[0-9]* ]]; then
  node "$S/ios-tap.js" $B /tmp/mac-mouse || echo "FOUND [脚本] 退出码 $?"
fi
if [[ $K == ios-boot ]] && part look; then for i in 1 2 3; do say "第 $i 次打开网址"; xcrun simctl openurl "$UDID" "$B/login"; say "返回 $?"; sleep 25; xcrun simctl io "$UDID" screenshot --type=jpeg "$OUT/boot$i.jpg" >/dev/null 2>&1; done; fi
if part end; then # 模拟器不关掉，后面传截图会卡住
  echo "开机到现在用处理器最多的（分:秒）："; ps -Ao cputime=,comm= | sort -r | head -30 | awk '{p=$1; m=/simruntime|CoreSimulator/ ? "机内" : ""; sub(/.*\//, ""); printf "%s %s%s；", p, m, $0}'; echo; grep -E "panic|level=ERROR" $D/panel.log | sort | uniq -c | head
  kill "$(cat /tmp/ios.watch)"; pkill -x Simulator; xcrun simctl shutdown "$UDID"; pkill -x nodelux-panel; pkill -f nodelux-agent; pkill -f 18141; sudo pkill -F $D/sshd/pid 2>/dev/null
fi; exit 0
