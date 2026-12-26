#!/usr/bin/env bash
# Nodelux SSH 认证 / 网页终端 / SFTP / 脚本库 端到端测试：独立实例（端口 18087）。
# SSH 目标是临时启动的 sshd（只监听 127.0.0.1:2222，用一次性密钥登录 root），测完即关，不改系统配置。
set -u
B=http://127.0.0.1:18087
D=/tmp/nlx-ssh
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
JS()   { python3 -c "import json,sys; print(json.dumps(sys.stdin.read()))"; }

pkill -f "listen :18087" 2>/dev/null; pkill -f "nlx-ssh/sshd_config" 2>/dev/null; sleep 1
rm -rf $D; mkdir -p $D/data $D/sshd; chmod 700 $D
ssh-keygen -q -t ed25519 -N '' -f $D/id >/dev/null
ssh-keygen -q -t ed25519 -N '' -f $D/other >/dev/null
ssh-keygen -q -t ed25519 -N '' -f $D/sshd/host >/dev/null
ssh-keygen -q -t ed25519 -N 'kpass' -f $D/enc >/dev/null
cat $D/id.pub $D/enc.pub > $D/sshd/authorized_keys; chmod 600 $D/sshd/authorized_keys
cat > $D/sshd/sshd_config <<EOF
ListenAddress 127.0.0.1
Port 2222
HostKey $D/sshd/host
AuthorizedKeysFile $D/sshd/authorized_keys
PermitRootLogin prohibit-password
PasswordAuthentication no
UsePAM yes
StrictModes no
PidFile $D/sshd/pid
Subsystem sftp internal-sftp
EOF
mkdir -p /run/sshd
/usr/sbin/sshd -f $D/sshd/sshd_config || { echo "sshd 启动失败"; exit 1; }

/opt/nodelux/nodelux-panel serve --listen :18087 --data $D/data > $D/panel.log 2>&1 &
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
post -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password >/dev/null
rm -f $J; curl -s -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login >/dev/null
CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
KEY=$(cat $D/id | JS); OTHER=$(cat $D/other | JS); ENC=$(cat $D/enc | JS)

# 极简 WebSocket 客户端：连上终端，执行一条命令，打印收到的内容
cat > $D/ws.py <<'PY'
import base64, json, os, socket, struct, sys, time
url, jar, origin = sys.argv[1], sys.argv[2], sys.argv[3]
send_after = sys.argv[4] if len(sys.argv) > 4 else ""
cookies = []
for line in open(jar):
    p = line.rstrip("\n").split("\t")
    if len(p) == 7: cookies.append(p[5] + "=" + p[6])
host, path = url.split("/", 3)[2], "/" + url.split("/", 3)[3]
h, port = host.split(":")
s = socket.create_connection((h, int(port)), timeout=15)
key = base64.b64encode(os.urandom(16)).decode()
req = (f"GET {path} HTTP/1.1\r\nHost: {host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {key}\r\n"
       f"Sec-WebSocket-Version: 13\r\nOrigin: {origin}\r\nCookie: {'; '.join(cookies)}\r\n\r\n")
s.sendall(req.encode())
buf = b""
while b"\r\n\r\n" not in buf:
    c = s.recv(4096)
    if not c: break
    buf += c
head, buf = buf.split(b"\r\n\r\n", 1) if b"\r\n\r\n" in buf else (buf, b"")
print("HTTP:", head.split(b"\r\n")[0].decode())
if b" 101 " not in head.split(b"\r\n")[0]: sys.exit(0)
def send(txt):
    data = txt.encode(); mask = os.urandom(4)
    hdr = bytes([0x81]) + (bytes([0x80 | len(data)]) if len(data) < 126 else bytes([0x80 | 126]) + struct.pack(">H", len(data)))
    s.sendall(hdr + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(data)))
def recv():
    global buf
    while True:
        if len(buf) >= 2:
            op, ln = buf[0] & 0x0f, buf[1] & 0x7f; off = 2
            if ln == 126: ln = struct.unpack(">H", buf[2:4])[0]; off = 4
            elif ln == 127: ln = struct.unpack(">Q", buf[2:10])[0]; off = 10
            if len(buf) >= off + ln:
                p = buf[off:off+ln]; buf = buf[off+ln:]
                return op, p
        c = s.recv(65536)
        if not c: return None, b""
        buf += c
out = ""; sent = False; t0 = time.time()
s.settimeout(3)
while time.time() - t0 < 20:
    try: op, p = recv()
    except socket.timeout:
        if sent: break
        continue
    if op is None: break
    if op == 8:
        out += "[CLOSE %d]" % (struct.unpack(">H", p[:2])[0] if len(p) >= 2 else 0); break
    if op == 1: out += p.decode("utf-8", "replace")
    if "ESTABLISHED" in out and not sent:
        send(json.dumps({"type": "ping"}))
        send(json.dumps({"cols": 100, "rows": 30}))
        if send_after: send(send_after + "\n")
        sent = True
print(out)
PY

echo "== 1 保存 SSH 认证"
SA=$(post -d "{\"name\":\"ssh-test\",\"data\":{\"ssh\":{\"host\":\"127.0.0.1\",\"port\":\"2222\",\"username\":\"root\",\"privateKey\":$KEY}}}" $B/admin/servers/add | grep -oE '"sid":"[a-z0-9]+"' | cut -d'"' -f4)
check "添加节点并保存私钥" '[[ -n $SA ]]' "$SA"
R=$(curl -s -b $J $B/api/admin/v1/servers/$SA/detail); check "编辑页显示已保存私钥" '[[ $R == *'"'"'"hasSavedPrivateKey":true'"'"'* ]]' "$(echo $R | head -c 200)"
check "接口不回传私钥" '[[ $R != *"PRIVATE KEY"* ]]' "leak"
check "数据库里是密文" '! sqlite3 $D/data/nodelux.db "select private_key from ssh_credentials" 2>/dev/null | grep -q "PRIVATE KEY" && [[ -f $D/data/ssh.key ]]' "plaintext in db"
R=$(post -d "{\"name\":\"bad\",\"data\":{\"ssh\":{\"host\":\"127.0.0.1\",\"privateKey\":\"not a key\"}}}" $B/admin/servers/add); check "无效私钥被拒" '[[ $R == *SSH_CREDENTIAL_INVALID* ]]' "$R"
R=$(post -d "{\"name\":\"enc\",\"data\":{\"ssh\":{\"host\":\"127.0.0.1\",\"privateKey\":$ENC}}}" $B/admin/servers/add); check "加密私钥缺口令被拒" '[[ $R == *口令* ]]' "$R"
R=$(post -d "{\"host\":\"127.0.0.1\",\"port\":2222,\"username\":\"root\",\"privateKey\":\"••••••••[已隐藏私钥内容]••••••••\",\"serverId\":\"$SA\"}" $B/admin/test-ssh); check "用已保存认证测试连接" '[[ $R == *连接成功* && $R == *root* ]]' "$R"
R=$(post -d "{\"host\":\"127.0.0.1\",\"port\":2222,\"username\":\"root\",\"privateKey\":$OTHER}" $B/admin/test-ssh); check "错误私钥测试失败" '[[ $R == *认证失败* ]]' "$R"
R=$(post -d "{\"host\":\"127.0.0.1\",\"port\":2299,\"username\":\"root\",\"privateKey\":$KEY}" $B/admin/test-ssh); check "端口不通给出原因" '[[ $R == *拒绝* ]]' "$R"
R=$(post -d "{\"host\":\"127.0.0.1\",\"port\":2222,\"username\":\"root\",\"sshKeySourceSid\":\"$SA\"}" $B/admin/test-ssh); check "用其他节点的私钥测试连接" '[[ $R == *连接成功* ]]' "$R"
SB=$(post -d "{\"name\":\"reuse\",\"data\":{\"ssh\":{\"host\":\"127.0.0.1\",\"port\":\"2222\",\"username\":\"root\",\"sshKeySourceSid\":\"$SA\"}}}" $B/admin/servers/add | grep -oE '"sid":"[a-z0-9]+"' | cut -d'"' -f4)
R=$(curl -s -b $J $B/api/admin/v1/servers/$SB/detail); check "复用其他节点私钥" '[[ $R == *'"'"'"hasSavedPrivateKey":true'"'"'* ]]' "$(echo $R | head -c 200)"
R=$(curl -s -b $J "$B/api/admin/v1/servers/ssh-key-sources?excludeSid=$SB"); check "私钥来源列表" '[[ $R == *ssh-test* && $R != *reuse* ]]' "$R"
R=$(post -d '{}' $B/api/admin/v1/servers/$SA/ssh-credentials/actions/export); check "导出认证需重新验证" '[[ $R == *REAUTH_REQUIRED* ]]' "$R"
post -d '{"secret":"Test-Pass-123"}' $B/api/admin/v1/auth/reauth >/dev/null
R=$(post -d '{}' $B/api/admin/v1/servers/$SA/ssh-credentials/actions/export); check "验证后可导出" '[[ $R == *"PRIVATE KEY"* ]]' "$(echo $R | head -c 100)"

echo "== 2 一次性命令与终端"
R=$(post -d "{\"sid\":\"$SA\",\"command\":\"echo hello-\$((6*7)); echo 中文输出\",\"timeoutMs\":10000}" $B/api/admin/v1/ai/webssh/execute)
check "执行命令" '[[ $R == *hello-42* && $R == *中文输出* && $R == *'"'"'"exitCode":0'"'"'* ]]' "$R"
R=$(post -d "{\"sid\":\"$SA\",\"command\":\"sleep 5\",\"timeoutMs\":1000}" $B/api/admin/v1/ai/webssh/execute); check "命令超时" '[[ $R == *SSH_TIMEOUT* ]]' "$R"
R=$(curl -s -b $J $B/api/admin/v1/ai/webssh/servers/$SA/ssh-hints); check "连接提示" '[[ $R == *'"'"'"port":2222'"'"'* && $R == *'"'"'"hasCredential":true'"'"'* ]]' "$R"
R=$(python3 $D/ws.py "$B/api/admin/v1/ai/webssh/servers/$SA/ws?cols=80&rows=24" $J "$B" 'echo TERM-$((3+4))-ok')
check "网页终端连上并执行" '[[ $R == *"101"* && $R == *ESTABLISHED* && $R == *TERM-7-ok* ]]' "$(echo "$R" | tail -c 400)"
check "终端心跳与模式" '[[ $R == *pong* && $R == *WEBSSH_MODE* ]]' "$(echo "$R" | head -c 300)"
R=$(python3 $D/ws.py "$B/api/admin/v1/ai/webssh/servers/$SA/ws?cols=80&rows=24" $J "https://evil.example"); check "跨站页面连不上终端" '[[ $R == *"403"* ]]' "$R"
R=$(python3 $D/ws.py "$B/api/admin/v1/ai/webssh/servers/$SA/ws?cols=80&rows=24" /dev/null "$B"); check "未登录连不上终端" '[[ $R != *" 101 "* ]]' "$R"
SC=$(post -d '{"name":"no-cred","data":{"ssh":{"host":"127.0.0.1","port":"2222"}}}' $B/admin/servers/add | grep -oE '"sid":"[a-z0-9]+"' | cut -d'"' -f4)
R=$(python3 $D/ws.py "$B/api/admin/v1/ai/webssh/servers/$SC/ws?cols=80&rows=24" $J "$B"); check "没认证时提示需要配置" '[[ $R == *SSH_CONFIG_MISSING* && $R == *"CLOSE 1008"* ]]' "$R"
R=$(post -d "{\"ssh\":{\"host\":\"127.0.0.1\",\"port\":2222,\"username\":\"root\",\"privateKey\":$KEY},\"ttlSec\":1800}" $B/api/admin/v1/ai/webssh/servers/$SC/session-ssh); check "一次性认证" '[[ $R == *expiresAt* ]]' "$R"
R=$(post -d "{\"sid\":\"$SC\",\"command\":\"whoami\"}" $B/api/admin/v1/ai/webssh/execute); check "一次性认证可用" '[[ $R == *root* ]]' "$R"
post -X DELETE $B/api/admin/v1/ai/webssh/servers/$SC/session-ssh >/dev/null
R=$(post -d "{\"sid\":\"$SC\",\"command\":\"whoami\"}" $B/api/admin/v1/ai/webssh/execute); check "清除后不可用" '[[ $R == *SSH_CONFIG_MISSING* ]]' "$R"
post -d '{"webssh_enabled":false}' $B/admin/setting >/dev/null
R=$(python3 $D/ws.py "$B/api/admin/v1/ai/webssh/servers/$SA/ws?cols=80&rows=24" $J "$B"); check "关闭网页终端后拒绝" '[[ $R == *WEBSSH_DISABLED* ]]' "$R"
post -d '{"webssh_enabled":true}' $B/admin/setting >/dev/null

echo "== 3 SFTP"
F=$B/api/admin/v1/sftp/servers/$SA
R=$(curl -s -b $J "$F/list?path=/tmp"); check "列目录" '[[ $R == *'"'"'"path":"/tmp"'"'"'* && $R == *nlx-ssh* ]]' "$(echo $R | head -c 200)"
R=$(post -d "{\"path\":\"$D/up\"}" $F/mkdir); check "新建目录" '[[ $R == *已创建* ]]' "$R"
CONTENT=$(printf '你好 SFTP\n' | base64 -w0)
R=$(post -d "{\"path\":\"$D/up/a.txt\",\"content\":\"$CONTENT\"}" $F/upload); check "上传文件" '[[ $R == *已上传* ]]' "$R"
check "文件内容正确" '[[ "$(cat $D/up/a.txt)" == "你好 SFTP" ]]' "$(cat $D/up/a.txt)"
R=$(curl -s -b $J "$F/download?path=$D/up/a.txt"); check "下载文件" '[[ "$R" == "你好 SFTP" ]]' "$R"
R=$(curl -s -b $J "$F/stat?path=$D/up/a.txt"); check "文件信息" '[[ $R == *'"'"'"size":12'"'"'* && $R == *-rw* ]]' "$R"
R=$(post -d "{\"oldPath\":\"$D/up/a.txt\",\"newPath\":\"$D/up/b.txt\"}" $F/rename); check "重命名" '[[ $R == *已重命名* && -f $D/up/b.txt ]]' "$R"
R=$(post -X DELETE -d '{"path":"/etc","isDirectory":true}' $F/delete); check "系统目录不能删" '[[ $R == *PROTECTED_PATH* && -d /etc ]]' "$R"
R=$(post -X DELETE -d "{\"path\":\"$D/up\",\"isDirectory\":true}" $F/delete); check "目录里有东西，没勾选不能删" '[[ $R == *DIR_NOT_EMPTY* && -f $D/up/b.txt ]]' "$R"
R=$(post -X DELETE -d "{\"path\":\"$D/up\",\"isDirectory\":true,\"recursive\":true}" $F/delete); check "删除目录" '[[ $R == *已删除* && ! -d $D/up ]]' "$R"
R=$(curl -s -b $J "$F/list?path=/no/such/dir"); check "不存在的目录" '[[ $R == *NOT_FOUND* ]]' "$R"
C=$(curl -s -o /dev/null -w %{http_code} "$F/list?path=/"); check "未登录不能用 SFTP" '[[ $C == 401 ]]' "$C"

echo "== 3b 节点在线，节点上处理文件的那个程序卡住（等于目录在挂死的网络盘上、硬盘卡住）"
# sshd 给每条文件管理连接开一个专门处理文件的进程，把它暂停：sshd 自己照常回话（节点没断网），文件这一路不再有回应
stuck() { pgrep -f 'internal-sftp' | tr '\n' ' '; }
curl -s -o /dev/null -b $J "$F/list?path=/tmp"; SP=$(stuck); check "找得到节点上处理文件的进程" '[[ -n $SP ]]' "$(ps -eo pid,args | grep -i '[s]ftp' | head -3)"
# 没有操作在跑的时候卡住：下一次操作先问一句，5 秒没回话就换一条新连接
kill -STOP $SP; T1=$(date +%s); R=$(curl -s -m 60 -b $J "$F/list?path=/tmp"); T2=$(( $(date +%s) - T1 )); kill -CONT $SP 2>/dev/null
check "空着的连接卡住了：换一条新的，二十秒内照常列出目录" '[[ $R == *'"'"'"path":"/tmp"'"'"'* && $T2 -le 20 ]]' "$T2 秒 $(echo $R | head -c 200)"
# 有操作在跑的时候卡住：先开一个限速的下载占着连接，再暂停，这时列目录排在它后面等不到回应
head -c 67108864 /dev/zero > $D/big.bin
curl -s -m 150 --limit-rate 100k -o /dev/null -b $J "$F/download?path=$D/big.bin" & DL=$!
sleep 3; SP=$(stuck); kill -STOP $SP; T1=$(date +%s); R=$(curl -s -m 110 -b $J -w ' HTTP%{http_code}' "$F/list?path=/tmp"); T2=$(( $(date +%s) - T1 )); kill -CONT $SP 2>/dev/null
check "操作卡住：一分钟左右停下，说的是节点在线、那一步没回应，不说成断网" '[[ $R == *节点在线* && $R != *断网* && $R == *HTTP424* && $T2 -ge 30 && $T2 -le 75 ]]' "$T2 秒 $R"
kill $DL 2>/dev/null; wait $DL 2>/dev/null
R=$(curl -s -m 30 -b $J "$F/list?path=/tmp"); check "停下以后再打开照常能用" '[[ $R == *'"'"'"path":"/tmp"'"'"'* ]]' "$(echo $R | head -c 200)"
rm -f $D/big.bin

echo "== 4 脚本库"
R=$(curl -s -b $J $B/api/admin/v1/ssh-scripts); check "自带常用脚本" '[[ $R == *'"'"'"status":true'"'"'* && $R == *系统概况* ]]' "$(echo $R | head -c 200)"
R=$(post -d '{"id":"","name":"我的脚本","category":"deploy","tags":"a,b","content":"echo ${NAME}","variables":[{"name":"NAME","description":"名字","default":"x"}],"examples":[]}' $B/admin/ssh_scripts/add)
ID=$(echo "$R" | J1 "d['data']['id']"); check "新增脚本" '[[ -n $ID && $R == *'"'"'"status":true'"'"'* ]]' "$R"
R=$(post -d '{"id":"","name":"坏变量","content":"x","variables":[{"name":"1BAD"}]}' $B/admin/ssh_scripts/add); check "变量名校验" '[[ $R == *变量名* ]]' "$R"
R=$(post -d "{\"id\":\"$ID\",\"name\":\"我的脚本2\",\"category\":\"deploy\",\"content\":\"echo 2\",\"variables\":[]}" $B/admin/ssh_scripts/upd); check "修改脚本" '[[ $R == *'"'"'"status":true'"'"'* ]]' "$R"
post -d "{\"id\":$ID}" $B/admin/ssh_scripts/use >/dev/null
R=$(post -d "{\"id\":$ID}" $B/admin/ssh_scripts/get); check "读取脚本与使用次数" '[[ $R == *我的脚本2* && $R == *'"'"'"usage_count":1'"'"'* ]]' "$R"
R=$(post -d "{\"id\":$ID}" $B/admin/ssh_scripts/del); check "删除脚本" '[[ $R == *'"'"'"status":true'"'"'* ]]' "$R"

echo "== 4b 定时任务执行节点脚本"
R=$(post -d "{\"type\":\"agent_script\",\"name\":\"脚本任务\",\"enabled\":false,\"cronExpr\":\"0 3 * * *\",\"params\":{\"sid\":\"$SA\",\"script\":\"echo sched-\$((5*5)); echo 中文\",\"timeoutSec\":30}}" $B/api/admin/scheduled-tasks)
TID=$(echo "$R" | J1 "(d.get('data') or {}).get('id','')"); check "创建节点脚本任务" '[[ -n $TID ]]' "$R"
post -X POST $B/api/admin/scheduled-tasks/$TID/run-now >/dev/null
for i in $(seq 1 20); do R=$(curl -s -b $J "$B/api/admin/scheduled-tasks"); echo "$R" | grep -q '还没收到' && break; sleep 1; done
check "没接探针的节点不运行节点脚本（要在节点上允许运行脚本）" '[[ $R == *还没收到这台机器的上报* && $R != *sched-25* ]]' "$(echo $R | grep -o 'lastError[^,]*' | head -2)"

echo "== 5 安全"
R=$(post -d "{\"name\":\"ssh-test\",\"data\":{\"ssh\":{\"host\":\"127.0.0.1\",\"port\":\"2222\",\"username\":\"root\"}}}" $B/admin/servers/$SA/edit)
R=$(curl -s -b $J $B/api/admin/v1/servers/$SA/detail); check "只改其他字段时保留私钥" '[[ $R == *'"'"'"hasSavedPrivateKey":true'"'"'* ]]' "$(echo $R | head -c 200)"
kill $(cat $D/sshd/pid); ssh-keygen -q -t ed25519 -N '' -f $D/sshd/host2 >/dev/null; sed -i "s#HostKey .*#HostKey $D/sshd/host2#" $D/sshd/sshd_config; /usr/sbin/sshd -f $D/sshd/sshd_config; sleep 1
R=$(post -d "{\"sid\":\"$SA\",\"command\":\"whoami\"}" $B/api/admin/v1/ai/webssh/execute); check "主机指纹变化时拒绝连接" '[[ $R == *指纹* ]]' "$R"
R=$(post -X DELETE $B/api/admin/v1/servers/$SA/ssh-credentials); check "清除认证" '[[ $R == *已清除* ]]' "$R"
R=$(curl -s -b $J $B/api/admin/v1/servers/$SA/detail); check "清除后显示未保存" '[[ $R == *'"'"'"hasSavedPrivateKey":false'"'"'* ]]' "$(echo $R | head -c 200)"
R=$(curl -s -b $J "$B/api/admin/audit/logs?pageSize=100"); check "操作写入审计日志" '[[ $R == *webssh* || $R == *sftp* ]]' "$(echo $R | head -c 200)"

kill $(cat $D/sshd/pid) 2>/dev/null; pkill -f "listen :18087"
echo "结果：通过 $PASS，失败 $FAILN"
rm -rf $D
