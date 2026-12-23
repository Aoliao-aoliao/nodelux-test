#!/usr/bin/env bash
# 在 mac 上开一台 iPhone 模拟器。用法：source ios.sh; ios_boot <系统版本，空着用最新的> <机型，按顺序试>；开好后 UDID、VER 里是编号和版本
# GitHub 的 mac 只有 3 核 7 GB，模拟器刚开机时一百多个后台服务（Siri、照片、健康、小组件、商店……）一起整理数据，机器要卡十多分钟。
# 这里把网页用不到的都关掉，每一步都打印时间和负载，卡在哪一眼能看出来。
T0=$(date +%s); say() { echo "[$(( $(date +%s) - T0 )) 秒] $*"; }
load() { sysctl -n vm.loadavg | awk '{print int($2)}'; }
stat1() { say "负载 $(sysctl -n vm.loadavg | tr -d '{}')| 可用内存 $(memory_pressure -Q 2>/dev/null | awk 'END{print $NF}') 换页 $(sysctl -n vm.swapusage | awk '{print $6}') | 进程 $(ps -A | wc -l | tr -d ' ') 等硬盘 $(ps -Ao state= | grep -c '^U') | $(ps -Ao pcpu=,ucomm= -r | awk 'NR<8{printf "%s %s；", $1, $2}')"; }
watch() { while :; do stat1; sleep "${1:-15}"; done; }
# 用不上的后台服务（按名字里的字找）
OFF='siri|assistant|corespeech|speech|voice|suggest|proactive|duet|intelligence|generative|modelmanager|modelcatalog|photo|mediaanalysis|assetsd|health|fitness|\.home|news|weather|stock|appstore|appstored|itunes|storekit|storeaccount|SetStore|gamed|gamecenter|passd|passbook|wallet|financ|remind|calendar|calaccess|contacts|exchange|dataaccess|maild|email|Maps|navd|geod|geoanalytics|routined|chronod|widget|replicat|sociallayer|imagent|imtransfer|imautomatic|identityservices|cloud|\.bird|tipsd|tourist|translation|ScreenTime|UsageTracking|family|triald|spindump|tailspin|ReportCrash|DiagnosticPipeline|analyticsd|symptomsd|sharingd|airplay|AirPlay|carplay|carkit|watch|nano|nfcd|nearby|findmy|searchparty|biome|knowledge|contextstore|coreduet|adprivacy|promotedcontent|podcast|Books|music|medialibrary|mediaremote|searchd|corespotlight|spotlight|warmd|askperm|rapport|ind$|followup|askto|coreidv|peopled|momentsd|journal|sleep|workout|mobileasset|softwareupdate|backupd|cloudpaird|pairedsync|appleaccount|akd|amsaccounts|amsengagement|bookassetd|videosubscriptions|swtransparency|transparencyd|sosd|heartbeat|thread|donotdisturb|eventkit|linkd|appintents|toolkit|ospredict|dprivacy|mlhost|mlruntime|privatecloud|asktd|fmfd|fmflocator'
ios_trim() { # 开机后马上关：名单从模拟器里现查
  local all n; all=$(xcrun simctl spawn "$UDID" launchctl list 2>&1 | awk '{print $3}' | grep -E '^com\.apple\.' | grep -vE '^com\.apple\.(SpringBoard|backboardd|mobilesafari)'); n=$(grep -cE "$OFF" <<<"$all")
  say "模拟器里有 $(wc -l <<<"$all" | tr -d ' ') 个后台服务，关掉 $n 个"
  grep -E "$OFF" <<<"$all" | xargs -P 6 -I{} sh -c 'xcrun simctl spawn "$0" launchctl disable system/{} >/dev/null 2>&1; xcrun simctl spawn "$0" launchctl bootout system/{} >/dev/null 2>&1' "$UDID"; say "关完了"
}
ios_host() { # 电脑自己的：不建索引，程序出错时不写长报告
  sudo mdutil -a -i off >/dev/null 2>&1; for s in com.apple.spindump com.apple.tailspind com.apple.ReportCrash.Root com.apple.metadata.mds; do sudo launchctl bootout system/$s 2>/dev/null; done
  for s in com.apple.ReportCrash com.apple.photoanalysisd com.apple.mediaanalysisd com.apple.suggestd com.apple.siriknowledged com.apple.knowledge-agent; do launchctl bootout gui/$UID/$s 2>/dev/null; done
}
ios_boot() {
  local v=$1 rt d; shift; ios_host; say "$(sw_vers -productVersion) $(uname -m)，$(sysctl -n hw.ncpu) 核 $(( $(sysctl -n hw.memsize) / 1073741824 )) GB，$(xcodebuild -version | tr '\n' ' ')"
  has() { xcrun simctl list runtimes | grep -E "^iOS ${v:-[0-9.]+} " | tail -1; }; rt=$(has); say "系统：${rt:-没有，要下载}"
  [[ -n $rt ]] || for d in 1 2 3; do xcodebuild -downloadPlatform iOS -buildVersion "$v" 2>&1 | tr '\r' '\n' | tail -2; rt=$(has); [[ -n $rt ]] && break; done
  VER=$(grep -oE '[0-9]+\.[0-9]+' <<<"$rt" | head -1); rt=$(grep -oE 'com\.apple\.CoreSimulator\.SimRuntime\.iOS[0-9-]+' <<<"$rt"); UDID=
  for d in "$@"; do UDID=$(xcrun simctl create nlx com.apple.CoreSimulator.SimDeviceType.$d "$rt" 2>/dev/null) && break; done; [[ -n $UDID ]] || { say "FOUND [脚本] 建不了 iOS $v 的模拟器"; return 1; }
  export UDID VER DEV=$d; say "iOS $VER $d，开机"; xcrun simctl boot "$UDID"; say "开机命令返回"; ios_trim
  xcrun simctl bootstatus "$UDID" -b > /tmp/bootstatus 2>&1 & d=$!; for _ in $(seq 180); do kill -0 $d 2>/dev/null || break; sleep 5; done; kill $d 2>/dev/null; grep -v '^$' /tmp/bootstatus | tail -3; say "开机完成"
  for d in $(seq 24); do [[ $(load) -lt ${CALM:-8} ]] && break; sleep 10; done; stat1
}
# 只看机器卡在哪：开机，然后每 15 秒打印一次负载，再量打开一个最简单的网页要多久
if [[ ${1:-} == diag ]]; then set -u; watch 15 & W=$!
  xcrun simctl help boot 2>&1 | head -20; strings "$(xcrun -f simctl)" | grep -E '^\s*--[a-zA-Z]+|disabledJob' | sort -u | tr '\n' ' ' | cut -c1-1500; echo
  ios_boot "${2:-}" iPhone-SE-3rd-generation iPhone-17e; D=~/Library/Developer/CoreSimulator/Devices/$UDID/data
  find "$D" -name 'disabled*' -maxdepth 6 2>/dev/null | head; echo "还在跑的：$(xcrun simctl spawn "$UDID" launchctl list | awk '$1 != "-" {print $3}' | tr '\n' ' ' | cut -c1-6000)"
  node -e 'const h=require("http");let t=Date.now(),n=0;h.createServer((q,s)=>{if(q.url=="/a"){n++;if(n<4||n%20==0)console.log("  网页报平安",n,((Date.now()-t)/1000).toFixed(1)+"秒");return s.end()}console.log("  来要",q.url,((Date.now()-t)/1000).toFixed(1)+"秒");s.setHeader("Content-Type","text/html");s.end("<!doctype html><meta name=viewport content=width=device-width><h1>ok</h1><script>setInterval(()=>fetch(\"/a\"),500)</script>")}).listen(18150)' & sleep 1
  for i in 1 2 3; do say "openurl 第 $i 次"; xcrun simctl openurl "$UDID" "http://127.0.0.1:18150/p$i"; say "返回 $?"; sleep 40; xcrun simctl io "$UDID" screenshot "$OUT/diag$i.png" 2>&1 | tail -1; say "截图"; done
  echo "累计用处理器最多的："; ps -Ao cputime=,ucomm= | sort -r | head -40 | awk '{printf "%s %s；", $1, $2}'; echo; ps -Ao cputime=,args= | sort -r | head -12 | cut -c1-260; kill $W; pkill node; xcrun simctl shutdown "$UDID"; exit 0; fi
