#!/usr/bin/env bash
# Windows 探针测试（GitHub 的 Windows 机器，Git Bash）：系统级安装、目录权限、在线升级、退出后自动拉起、卸载。
set -u
B=http://127.0.0.1:18150; D=$(cygpath -m "$RUNNER_TEMP")/nlx; J=$D/jar; BASE='C:\ProgramData\Nodelux'
PASS=0; FAILN=0
check(){ if eval "$2"; then PASS=$((PASS+1)); echo "  PASS $1"; else FAILN=$((FAILN+1)); echo "  FAIL $1 :: ${3:0:600}"; fi; }
PS(){ powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$1" 2>&1 | tr -d '\r'; }
post(){ curl -s --max-time 90 -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
ver(){ curl -s -b $J $B/api/admin/servers/active-probes/status | python -c "import json,sys; d=json.load(sys.stdin); print(next((x.get('agentVersion') or '' for x in d['data']['servers'] if x['sid']=='$(sid)'),''))" | tr -d '\r'; }
sid(){ grep -oE '"sid": "[a-z0-9]+"' "$(cygpath "$BASE")/agent.json" | cut -d'"' -f4; }
waitver(){ for i in $(seq 1 40); do [[ $(ver) == "$1" ]] && return 0; sleep 1; done; return 1; }
apid(){ PS "(Get-Process nodelux-agent -ErrorAction SilentlyContinue).Id"; }
waitnew(){ for i in $(seq 1 30); do P=$(apid); [[ -n $P && $P != "$1" ]] && return 0; sleep 1; done; return 1; }

mkdir -p $D/data/agents
sed -i 's/^var Version = ".*"/var Version = "0.9.9"/' internal/protocol/protocol.go   # 只在测试机上改：面板要升级到的"新版本"
PUB=$(go run ./cmd/agentsign -gen $D/agent.key | tail -1 | tr -d '\r'); export NODELUX_AGENT_SIGN_KEY=$(tr -d '\r\n' < $D/agent.key)
N=$D/data/agents/nodelux-agent-windows-amd64.exe
export CGO_ENABLED=0
go build -trimpath -ldflags "-s -w -X main.agentSignPub=$PUB" -o $N ./cmd/agent & go build -trimpath -ldflags "-s -w -X main.version=0.3.5 -X main.agentSignPub=$PUB" -o $D/old.exe ./cmd/agent & go build -trimpath -ldflags "-s -w -X main.version=0.3.4 -X main.agentSignPub=$PUB" -o $D/ancient.exe ./cmd/agent & go build -o $D/panel.exe ./cmd/panel & wait
go run ./cmd/agentsign $D/data/agents
NEWV=$($N version | tr -d '\r'); echo "新版本 $NEWV"; ls $D/data/agents
$D/panel.exe serve --listen 127.0.0.1:18150 --data $D/data > $D/panel.log 2>&1 &
for i in $(seq 1 30); do curl -s $B/health | grep -q ok && break; sleep 1; done
CODE=$($D/panel.exe login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
tok(){ post -d '{"validityMinutes":30}' $B/api/admin/v1/node-enrollments | grep -oE '"token":"[^"]+"' | cut -d'"' -f4; }
inst(){ NODELUX_INSTALL_SCOPE=System NODELUX_AGENT_FILE=$(cygpath -w $1) PS "irm '$B/nodelux/install-nodelux-agent.ps1' | iex; Install-NodeluxAgent -RegistrationKey '$(tok)' -ServerUrl '$B' -Mode 'active-report'"; }

echo "== 1 系统级安装"
PS "New-Item -ItemType Directory -Force '$BASE' | Out-Null; Set-Content '$BASE\\version.dll' 'x'; icacls '$BASE' /grant '*S-1-5-32-546:(OI)(CI)F' '*S-1-1-0:(OI)(CI)F'" >/dev/null   # 普通用户抢先放进来的文件、给自己加的权限
R=$(PS "(Get-Acl '$BASE').Access | ? { -not \$_.IsInherited } | % { \$_.IdentityReference.Value }"); check "准备：别人提前给自己加了权限" '[[ $R == *Everyone* && $R == *Guests* ]]' "$R"
R=$(inst $D/ancient.exe)
check "安装完成" '[[ $R == *安装完成* ]]' "$R"
check "很旧的探针 0.3.4 上线" 'waitver 0.3.4' "$(ver) $(tail -5 $D/panel.log)"
R=$(PS "(Get-Acl '$BASE').Access | % { \$_.IdentityReference.Value }; (Get-Acl '$BASE\\nodelux-agent.exe').Access | % { \$_.IdentityReference.Value }; (Get-Acl '$BASE\\agent.json').Access | % { \$_.IdentityReference.Value }")
check "程序目录、程序、配置都只许 SYSTEM 和管理员访问" '[[ $R == *SYSTEM* && $R == *Administrators* && $R != *Users* && $R != *Everyone* && $R != *Guests* ]]' "$R"
check "别人提前放进目录的文件已清掉" '[[ $(PS "Test-Path \"$BASE\\version.dll\"") == False ]]' ""

echo "== 1.5 重装没装成，不影响原来的探针"
P0=$(apid); head -c 300000 $D/old.exe > $D/bad.exe; R=$(inst $D/bad.exe)
check "安装包没下完整：停在试运行，正在跑的探针没停过" '[[ $R == *运行不了* && -n $P0 && $(apid) == $P0 ]]' "$P0 $(apid) $R"
R=$(NODELUX_INSTALL_SCOPE=System NODELUX_AGENT_FILE=$(cygpath -w $D/old.exe) PS "irm '$B/nodelux/install-nodelux-agent.ps1' | iex; Install-NodeluxAgent -RegistrationKey 'nlx_expired' -ServerUrl '$B' -Mode 'active-report'")
check "安装授权无效：没装成，原来的探针重新跑起来" '[[ $R == *注册失败* && $R == *已把原来的探针重新启动* && $(PS "Test-Path \"$BASE\\nodelux-agent.new.exe\"") == False ]] && waitnew "$P0" && waitver 0.3.4' "$R"
R=$(PS "irm '$B/nodelux/install-nodelux-agent.ps1' | iex; Install-NodeluxAgent -RegistrationKey 'x' -ServerUrl '$B' -Mode 'active-report'")
check "已有系统级探针：装到当前用户下会被拦下" '[[ $R == *已经装了系统级探针* && $(PS "Test-Path \"\$env:LOCALAPPDATA\\Nodelux\"") == False ]]' "$R"

echo "== 2 在线升级"
R=$(post -X POST $B/admin/servers/$(sid)/probe-upgrade); check "0.3.4 不下发在线升级，提示重新安装" '[[ $R == *REINSTALL_REQUIRED* && $R == *重新运行一次* ]]' "$R"
check "探针仍然在线" 'sleep 5; [[ $(ver) == 0.3.4 && -n $(apid) ]]' "$(ver)"
R=$(inst $D/old.exe); check "重新运行安装命令后换成 0.3.5" 'waitver 0.3.5' "$R $(ver)"
SID=$(sid); P1=$(apid)
R=$(post -X POST $B/admin/servers/$SID/probe-upgrade); check "升级成功" '[[ $R == *"已升级到 v$NEWV"* ]]' "$R"
check "以新版本重新连上" 'waitver $NEWV' "$(ver)"
check "换了新进程，只有一个在运行" 'waitnew "$P1" && [[ $(apid | wc -l) == 1 ]]' "$P1 -> $(apid)"
cp "$(cygpath "$BASE")/nodelux-agent.exe.old" $D/kept.exe   # .old 不能直接运行，拷出来看版本
check "留了旧版本" '[[ $($D/kept.exe version | tr -d "\r") == 0.3.5 ]]' "$(ls -la "$(cygpath "$BASE")")"

echo "== 3 意外退出后自动拉起"
P2=$(apid); PS "Stop-Process -Force -Name nodelux-agent" >/dev/null
check "5 秒后自动重新运行" 'waitnew "$P2"' "$(apid)"

echo "== 4 卸载"
PS "New-Item -ItemType Directory -Force '$BASE' | Out-Null; \$f = [IO.File]::Open('$BASE\\hold.txt', 'Create', 'ReadWrite', 'None'); Start-Sleep 40" >/dev/null & HOLD=$!
for i in $(seq 1 20); do [[ $(PS "Test-Path '$BASE\\hold.txt'") == True ]] && break; sleep 1; done
R=$(PS "irm '$B/nodelux/install-nodelux-agent.ps1' | iex; Uninstall-NodeluxAgent")
check "有文件被占用、删不掉：写明没卸载干净和留着的目录，不说已卸载" '[[ $R == *没有卸载干净* && $R == *"$BASE"* && $R != *已卸载* ]]' "$R"
wait $HOLD
R=$(PS "irm '$B/nodelux/install-nodelux-agent.ps1' | iex; Uninstall-NodeluxAgent"); sleep 7
check "进程、目录、计划任务都没了" '[[ -z $(apid) && $(PS "Test-Path \"$BASE\"") == False && -z $(PS "Get-ScheduledTask \"Nodelux Agent\" -ErrorAction SilentlyContinue") ]]' "$R $(apid)"
echo "== 5 已经发布出去的探针（当时的安装脚本和程序）装好，再在线升级"
# 前面的 0.3.5 是新代码改了个版本号；这里才是用户机器上真正在跑的那几版
for T in 0.1.2 0.1.3; do
O=$D/real-$T; python scripts/check/oldver.py $T $O "$PUB"; E=$O/agents/nodelux-agent-windows-amd64.exe; OV=$($E version | tr -d '\r')
R=$(NODELUX_INSTALL_SCOPE=System NODELUX_AGENT_FILE=$(cygpath -w $E) PS "Get-Content -Raw -Encoding UTF8 '$O/install.ps1' | iex; Install-NodeluxAgent -RegistrationKey '$(tok)' -ServerUrl '$B' -Mode 'active-report'")
check "$T 的探针 $OV 用当时的脚本装好，连上新面板" '[[ -n $OV && $OV != "$NEWV" ]] && waitver $OV' "$R $(ver)"
P1=$(apid); R=$(post -X POST $B/admin/servers/$(sid)/probe-upgrade); check "在线升级成功" '[[ $R == *"已升级到 v$NEWV"* ]]' "$R"
check "以新版本重新连上，只有一个在运行" 'waitver $NEWV && waitnew "$P1" && [[ $(apid | wc -l) == 1 ]]' "$(ver) $P1 -> $(apid)"
P2=$(apid); PS "Stop-Process -Force -Name nodelux-agent" >/dev/null
check "意外退出后自动重新运行，还是新版本" 'waitnew "$P2" && sleep 3 && waitver $NEWV' "$P2 -> $(apid) $(ver)"
R=$(PS "irm '$B/nodelux/install-nodelux-agent.ps1' | iex; Uninstall-NodeluxAgent"); sleep 7
check "新脚本能把它卸干净" '[[ -z $(apid) && $(PS "Test-Path \"$BASE\"") == False && -z $(PS "Get-ScheduledTask \"Nodelux Agent\" -ErrorAction SilentlyContinue") ]]' "$R $(apid)"
done
echo "结果：通过 $PASS，失败 $FAILN"; [ $FAILN = 0 ]
