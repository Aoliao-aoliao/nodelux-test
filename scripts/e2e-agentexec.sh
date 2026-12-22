#!/usr/bin/env bash
# "允许面板运行脚本"开关 + 节点上的 nlxa 命令 端到端测试：
#   独立面板（端口 18142）+ 真实探针（主动模式，配置在 /tmp 下）+ 临时 sshd（127.0.0.1:2232，测"经 SSH 打开"）。
#   nlxa 通过 NODELUX_AGENT_CONFIG / NODELUX_DSA_RESTART_CMD 指向测试探针，不碰服务器上真正的探针。
set -u
B=http://127.0.0.1:18142
D=/tmp/nlx-agentexec
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
JS()   { python3 -c "import json,sys; print(json.dumps(sys.stdin.read()))"; }
csrf() { CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4); }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
st()   { curl -s -b $J $B/admin/servers/$SID/agent-exec | J1 'd["data"]["state"], d["data"]["pendingOff"]'; }
waits(){ for i in $(seq 1 30); do [[ "$(st)" == "$1" ]] && return 0; sleep 1; done; return 1; }
online(){ curl -s $B/api/allnode_status | J1 "d['data']['$SID']['stat']['cpu'] is not None" 2>/dev/null; }
waiton(){ for i in $(seq 1 30); do [[ "$(online)" == True ]] && return 0; sleep 1; done; return 1; }
apid() { pgrep -f "$D/bin/nodelux-agent run" | head -1; }
startagent(){ ( cd $D && nohup $D/bin/nodelux-agent run --config $D/agent.json >> $D/agent.log 2>&1 < /dev/null & ); sleep 1; }
nlxa()  { NODELUX_AGENT_CONFIG=$D/agent.json NODELUX_DSA_RESTART_CMD="bash $D/restart.sh" $D/bin/nlxa "$@" < /dev/null; }
# 建任务、立即执行、等结果；输出这次执行记录（JSON）
runscript(){ # 名称 脚本 超时
  local R TID JID
  R=$(post -d "{\"type\":\"agent_script\",\"name\":\"$1\",\"enabled\":false,\"cronExpr\":\"0 3 * * *\",\"params\":{\"sid\":\"$SID\",\"script\":$(printf '%s' "$2" | JS),\"timeoutSec\":$3}}" $B/api/admin/scheduled-tasks)
  TID=$(echo "$R" | J1 "(d.get('data') or {}).get('id','')")
  [ -n "$TID" ] || { echo "CREATE_FAILED $R"; return; }
  JID=$(post -X POST $B/api/admin/scheduled-tasks/$TID/run-now | J1 "(d.get('data') or {}).get('jobId','')")
  for i in $(seq 1 60); do
    R=$(curl -s -b $J $B/api/admin/scheduled-tasks/jobs/$JID | python3 -c "import json,sys; print(json.dumps(json.load(sys.stdin).get('data'),ensure_ascii=False))")
    [[ $R == *'"status": "completed"'* || $R == *'"status": "failed"'* ]] && break
    sleep 1
  done
  echo "$R"
}

pkill -f "listen :18142" 2>/dev/null; pkill -f "$D/bin/nodelux-agent" 2>/dev/null; pkill -f "nlx-agentexec/sshd" 2>/dev/null; sleep 1
rm -rf $D; mkdir -p $D/data/agents $D/bin $D/sshd; chmod 700 $D
cp /opt/nodelux/data/agents/* $D/data/agents/
cp $D/data/agents/nodelux-agent-linux-amd64 $D/bin/nodelux-agent
ln -sf $D/bin/nodelux-agent $D/bin/nlxa
cat > $D/restart.sh <<EOF
pkill -f "$D/bin/nodelux-agent run"; sleep 0.5
cd $D; nohup $D/bin/nodelux-agent run --config $D/agent.json >> $D/agent.log 2>&1 < /dev/null &
EOF
( /opt/nodelux/nodelux-panel serve --listen :18142 --data $D/data > $D/panel.log 2>&1 & )
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
csrf
CS=$(post -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password | grep -oE "[0-9a-f]{64}")
post -H "X-CSRF-Token: $CS" -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password >/dev/null
curl -s -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login >/dev/null; csrf

echo "== 1 安装脚本"
S=$(curl -s $B/nodelux/install.sh)
check "安装脚本认 NODELUX_ALLOW_EXEC=1 并传给探针" '[[ $S == *NODELUX_ALLOW_EXEC* && $S == *--allow-exec* ]]' ""
check "安装时建 nlxa 命令，卸载时删掉" '[[ $S == *"ln -sf \"\$BIN\" \"\$BIN_DIR/nlxa\""* && $S == *"/usr/local/bin/nlxa"* ]]' ""
printf '%s' "$S" > $D/install.sh; bash -n $D/install.sh
check "安装脚本语法正确" '[[ $? == 0 ]]' ""

echo "== 2 新装节点默认不允许"
TOK=$(post -d '{"validityMinutes":30}' $B/api/admin/v1/node-enrollments | grep -oE '"token":"[^"]+"' | cut -d'"' -f4)
$D/bin/nodelux-agent register --panel $B --key "$TOK" --config $D/agent.json >/dev/null
SID=$(J1 'd["sid"]' < $D/agent.json)
check "探针配置写明不允许" '[[ $(J1 "d[\"allowExec\"]" < $D/agent.json) == False ]]' "$(cat $D/agent.json)"
startagent
check "探针上线" 'waiton' "$(tail -3 $D/agent.log)"
check "面板显示「不允许」" 'waits "off False"' "$(st)"
R=$(curl -s -b $J $B/admin/servers/$SID/agent-exec)
check "给出本机开启命令；没存 SSH 时不能经 SSH 打开" '[[ $(echo "$R" | J1 "d[\"data\"][\"openCommand\"], d[\"data\"][\"canUseSsh\"]") == "sudo nlxa exec on False" ]]' "$R"
T=$(runscript "关着时" "echo should-not-run" 10)
check "开关关着：节点脚本不执行" '[[ $T == *未允许运行脚本* && $T != *should-not-run* ]]' "$T"

echo "== 3 nlxa 命令"
R=$(nlxa status --json)
check "nlxa status --json 字段固定" '[[ $(echo "$R" | J1 "d[\"allowRemoteExec\"], d[\"mode\"], d[\"version\"]!=\"\", \"running\" in d[\"service\"]") == "False active True True" ]]' "$R"
R=$(nlxa status); check "nlxa status 中文说明" '[[ $R == *运行状态* && $R == *允许面板运行脚本：不允许* && $R == *$B* ]]' "$R"
nlxa exec maybe >/dev/null 2>&1; check "参数写错 → 退出码 2" '[[ $? == 2 ]]' ""
nlxa nonsense >/dev/null 2>&1; check "未知命令 → 退出码 2" '[[ $? == 2 ]]' ""
R=$(nlxa help); check "nlxa help 列出全部命令" '[[ $? == 0 && $R == *"exec on|off"* && $R == *uninstall* && $R == *logs* ]]' ""
R=$(nlxa); check "不在终端里运行时不等输入，直接显示状态" '[[ $R == *运行状态* ]]' "$R"
P1=$(apid)
R=$(nlxa exec on); C=$?
check "sudo nlxa exec on：打开并重启 Agent" '[[ $C == 0 && $R == *已允许面板在这台机器上运行脚本，Agent\ 已重启* ]]' "$C $R"
check "探针配置改为允许" '[[ $(J1 "d[\"allowExec\"]" < $D/agent.json) == True ]]' ""
check "面板几秒后显示「允许」" 'waits "on False"' "$(st)"
R=$(nlxa exec on); check "已经是目标状态也算成功" '[[ $? == 0 && $R == *原本就是这样* ]]' "$R"

echo "== 4 经探针运行脚本"
waiton
T=$(runscript "经探针" 'echo run-$((6*7)); echo 中文; id -u' 20)
check "脚本在节点上执行（不需要 SSH），输出完整" '[[ $T == *run-42* && $T == *中文* && $T == *exitCode\":\ 0[,}]* ]]' "$T"
T=$(runscript "失败" 'echo before; exit 5' 20)
check "退出码非 0 记为失败" '[[ $T == *退出码\ 5* ]]' "$T"
T=$(runscript "超时" 'echo start; sleep 30; echo never' 2)
check "超时会被结束" '[[ $T == *超时* && $T != *never* ]]' "$T"
sleep 1
check "超时后节点上不留下进程" '! pgrep -f "sleep 30" >/dev/null' "$(pgrep -af 'sleep 30')"
T=$(runscript "大输出" 'head -c 300000 /dev/zero | tr "\0" a' 20)
check "输出超过 64KB 截断" '[[ $T == *truncated\":\ true* ]]' "${T:0:200}"
T=$(runscript "读标准输入" $'cat > /dev/null\nread x\necho after-stdin' 20)
check "读标准输入的命令不会吃掉后面的脚本" '[[ $T == *after-stdin* ]]' "$T"
T=$(runscript "后台进程" 'sleep 20 & echo bg-ok' 20)
check "留了后台进程照样算成功" '[[ $T == *bg-ok* && $T == *exitCode\":\ 0[,}]* ]]' "$T"

echo "== 5 节点上关掉后，面板下发也不执行（探针自己把关）"
python3 - $D/agent.json <<'PYEOF'
import json,sys; p=sys.argv[1]; d=json.load(open(p)); d["allowExec"]=False; json.dump(d,open(p,"w"))
PYEOF
T=$(runscript "探针把关" "echo leaked" 10)
check "探针拒绝执行" '[[ $T == *没有允许面板运行脚本* && $T != *leaked* ]]' "$T"
nlxa exec on >/dev/null; waits "on False"; waiton

echo "== 6 面板远程关闭"
R=$(post -X POST -d '{}' $B/admin/servers/$SID/agent-exec/disable)
check "远程关闭：发出要求" '[[ $R == *关闭要求* ]]' "$R"
check "在线节点几秒内关闭" 'waits "off False"' "$(st)"
check "探针配置随之改为不允许" '[[ $(J1 "d[\"allowExec\"]" < $D/agent.json) == False ]]' "$(cat $D/agent.json)"
check "nlxa status 显示不允许" '[[ $(nlxa status) == *允许面板运行脚本：不允许* ]]' ""
R=$(post -X POST -d '{}' $B/admin/servers/$SID/agent-exec/enable)
check "面板不能自己打开（只能经 SSH 或在节点上）" '[[ $R == *INVALID_ACTION* && $(st) == "off False" ]]' "$R"

echo "== 7 离线时关闭：等待关闭 / 取消"
nlxa exec on >/dev/null; waits "on False"
pkill -f "$D/bin/nodelux-agent run"; sleep 2
post -X POST -d '{}' $B/admin/servers/$SID/agent-exec/disable >/dev/null
check "离线：显示「允许（等待关闭）」" '[[ $(st) == "on True" ]]' "$(st)"
R=$(post -X POST -d '{}' $B/admin/servers/$SID/agent-exec/cancel)
check "取消关闭要求" '[[ $R == *已取消* && $(st) == "on False" ]]' "$R"
post -X POST -d '{}' $B/admin/servers/$SID/agent-exec/disable >/dev/null
startagent
check "节点重新连上后关闭生效" 'waits "off False"' "$(st)"

echo "== 8 经 SSH 打开"
R=$(post -X POST -d '{}' $B/admin/servers/$SID/agent-exec/open-ssh)
check "没存 SSH：说明面板做不到" '[[ $R == *没有保存\ SSH* ]]' "$R"
ssh-keygen -q -t ed25519 -N '' -f $D/id >/dev/null; ssh-keygen -q -t ed25519 -N '' -f $D/sshd/host >/dev/null
cp $D/id.pub $D/sshd/authorized_keys; chmod 600 $D/sshd/authorized_keys
cat > $D/sshd/sshd_config <<EOF
ListenAddress 127.0.0.1
Port 2232
HostKey $D/sshd/host
AuthorizedKeysFile $D/sshd/authorized_keys
PermitRootLogin prohibit-password
PasswordAuthentication no
UsePAM yes
StrictModes no
PidFile $D/sshd/pid
SetEnv PATH=$D/bin:/usr/local/bin:/usr/bin:/bin NODELUX_AGENT_CONFIG=$D/agent.json NODELUX_DSA_RESTART_CMD="bash $D/restart.sh"
EOF
mkdir -p /run/sshd; /usr/sbin/sshd -f $D/sshd/sshd_config; sleep 1
KEY=$(JS < $D/id)
post -d "{\"name\":\"exec-test\",\"data\":{\"ssh\":{\"host\":\"127.0.0.1\",\"port\":\"2232\",\"username\":\"root\",\"privateKey\":$KEY}}}" $B/admin/servers/$SID/edit >/dev/null
R=$(curl -s -b $J $B/admin/servers/$SID/agent-exec)
check "存了 SSH：可以「经 SSH 打开」" '[[ $(echo "$R" | J1 "d[\"data\"][\"canUseSsh\"]") == True ]]' "$R"
R=$(post -X POST -d '{}' $B/admin/servers/$SID/agent-exec/open-ssh)
check "经 SSH 执行 nlxa exec on 成功" '[[ $R == *已打开* ]]' "$R"
check "面板随后显示「允许」" 'waits "on False"' "$(st)"
waiton
pkill -f "$D/bin/nodelux-agent run"; sleep 2
T=$(runscript "探针离线走SSH" 'echo via-ssh-$((2+3))' 20)
check "探针不在线时，允许的节点经已保存的 SSH 运行脚本" '[[ $T == *via-ssh-5* ]]' "$T"
startagent; waiton

echo "== 9 自动升级 / 公网 IP / 升级"
nlxa auto-upgrade on >/dev/null
check "nlxa auto-upgrade on：面板上的设置随之更新" 'for i in $(seq 1 20); do [[ $(curl -s -b $J $B/api/admin/servers/$SID/agent-config | J1 "d[\"data\"][\"autoUpgradeEnabled\"]") == True ]] && break; sleep 1; done; [[ $i -lt 20 ]]' ""
R=$(nlxa public-ip off); check "nlxa public-ip off" '[[ $R == *已关闭上报公网\ IP* && $(J1 "d[\"noPublicIp\"]" < $D/agent.json) == True ]]' "$R"
R=$(curl -s "$B/nodelux/agent-latest?os=linux&arch=amd64")
SUM=$(sha256sum $D/data/agents/nodelux-agent-linux-amd64 | cut -d" " -f1)
check "面板提供最新版本信息（版本 + 哈希）" '[[ $(echo "$R" | J1 "d[\"version\"], d[\"sha256\"]") == "$($D/bin/nodelux-agent version) $SUM" ]]' "$R"
R=$(nlxa upgrade); check "nlxa upgrade：已是最新就不动" '[[ $? == 0 && $R == *已是最新版本* ]]' "$R"

echo "== 10 审计 / 日志"
R=$(curl -s -b $J "$B/api/admin/audit/logs?page=1&pageSize=100")
check "远程关闭、经 SSH 打开写入审计" '[[ $R == *agent_exec_disable* && $R == *agent_exec_open_ssh* ]]' "$(echo $R | head -c 200)"
check "运行日志没有报错" '[[ $(grep -ciE "panic|fatal" $D/panel.log $D/agent.log | awk -F: "{s+=\$2} END {print s}") == 0 ]]' "$(grep -iE "panic|fatal" $D/*.log | head -3)"

kill $(cat $D/sshd/pid) 2>/dev/null
pkill -f "listen :18142" 2>/dev/null; pkill -f "$D/bin/nodelux-agent" 2>/dev/null
rm -rf $D
echo "结果：通过 $PASS，失败 $FAILN"
