#!/usr/bin/env bash
# Nodelux SSH 认证 / 网页终端 / SFTP / 脚本库 端到端测试：独立实例（端口 18087）。
# 精简版：不启动任何 sshd，只测保存/校验/权限/脚本库等不需要真实 SSH 的部分。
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

pkill -f "listen :18087" 2>/dev/null; sleep 1
rm -rf $D; mkdir -p $D/data $D/sshd; chmod 700 $D
ssh-keygen -q -t ed25519 -N '' -f $D/id >/dev/null
ssh-keygen -q -t ed25519 -N '' -f $D/other >/dev/null
ssh-keygen -q -t ed25519 -N 'kpass' -f $D/enc >/dev/null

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
SA=$(post -d "{\"name\":\"ssh-test\",\"data\":{\"ssh\":{\"host\":\"127.0.0.1\",\"port\":\"2299\",\"username\":\"root\",\"privateKey\":$KEY}}}" $B/admin/servers/add | grep -oE '"sid":"[a-z0-9]+"' | cut -d'"' -f4)
check "添加节点并保存私钥" '[[ -n $SA ]]' "$SA"
R=$(curl -s -b $J $B/api/admin/v1/servers/$SA/detail); check "编辑页显示已保存私钥" '[[ $R == *'"'"'"hasSavedPrivateKey":true'"'"'* ]]' "$(echo $R | head -c 200)"
check "接口不回传私钥" '[[ $R != *"PRIVATE KEY"* ]]' "leak"
R=$(curl -s -b $J $B/admin/servers); check "列表不回传私钥" '[[ $R != *"PRIVATE KEY"* && $R == *hasSavedPrivateKey* ]]' "leak"
DBV=$(python3 -c "import sqlite3,glob; c=sqlite3.connect(glob.glob('$D/data/*.db')[0]); print(c.execute('select private_key from ssh_credentials').fetchall())")
check "数据库里是密文" '[[ $DBV == *v1:* && $DBV != *PRIVATE* && -f $D/data/ssh.key ]]' "$(echo $DBV | head -c 100)"
R=$(post -d "{\"name\":\"bad\",\"data\":{\"ssh\":{\"host\":\"127.0.0.1\",\"privateKey\":\"not a key\"}}}" $B/admin/servers/add); check "无效私钥被拒" '[[ $R == *SSH_CREDENTIAL_INVALID* ]]' "$R"
R=$(post -d "{\"name\":\"enc\",\"data\":{\"ssh\":{\"host\":\"127.0.0.1\",\"privateKey\":$ENC}}}" $B/admin/servers/add); check "加密私钥缺口令被拒" '[[ $R == *口令* ]]' "$R"
R=$(post -d "{\"name\":\"enc\",\"data\":{\"ssh\":{\"host\":\"127.0.0.1\",\"privateKey\":$ENC,\"passphrase\":\"wrong\"}}}" $B/admin/servers/add); check "私钥口令错误被拒" '[[ $R == *口令不正确* ]]' "$R"
R=$(post -d "{\"name\":\"enc\",\"data\":{\"ssh\":{\"host\":\"127.0.0.1\",\"privateKey\":$ENC,\"passphrase\":\"kpass\"}}}" $B/admin/servers/add); check "带正确口令的私钥可保存" '[[ $R == *已添加* ]]' "$R"
R=$(post -d "{\"host\":\"127.0.0.1\",\"port\":2299,\"username\":\"root\",\"privateKey\":\"••••••••[已隐藏私钥内容]••••••••\",\"serverId\":\"$SA\"}" $B/admin/test-ssh); check "测试连接：端口不通给出原因" '[[ $R == *拒绝* ]]' "$R"
R=$(post -d "{\"host\":\"127.0.0.1\",\"port\":2299,\"username\":\"root\",\"privateKey\":\"••••••••[已隐藏私钥内容]••••••••\"}" $B/admin/test-ssh); check "占位符不能冒充私钥" '[[ $R == *没有已保存的认证* ]]' "$R"
SB=$(post -d "{\"name\":\"reuse\",\"data\":{\"ssh\":{\"host\":\"127.0.0.1\",\"username\":\"root\",\"sshKeySourceSid\":\"$SA\"}}}" $B/admin/servers/add | grep -oE '"sid":"[a-z0-9]+"' | cut -d'"' -f4)
R=$(curl -s -b $J $B/api/admin/v1/servers/$SB/detail); check "复用其他节点私钥" '[[ $R == *'"'"'"hasSavedPrivateKey":true'"'"'* ]]' "$(echo $R | head -c 200)"
R=$(curl -s -b $J "$B/api/admin/v1/servers/ssh-key-sources?excludeSid=$SB"); check "私钥来源列表" '[[ $R == *ssh-test* && $R != *reuse* ]]' "$R"
R=$(post -d '{}' $B/api/admin/v1/servers/$SA/ssh-credentials/actions/export); check "导出认证需重新验证" '[[ $R == *REAUTH_REQUIRED* ]]' "$R"
post -d '{"secret":"Test-Pass-123"}' $B/api/admin/v1/auth/reauth >/dev/null
R=$(post -d '{}' $B/api/admin/v1/servers/$SA/ssh-credentials/actions/export); check "验证后可导出" '[[ $R == *"PRIVATE KEY"* ]]' "$(echo $R | head -c 100)"
post -d "{\"name\":\"ssh-test\",\"data\":{\"notes\":\"x\",\"ssh\":{\"host\":\"127.0.0.1\",\"port\":\"2299\",\"username\":\"root\"}}}" $B/admin/servers/$SA/edit >/dev/null
R=$(curl -s -b $J $B/api/admin/v1/servers/$SA/detail); check "只改其他字段时保留私钥" '[[ $R == *'"'"'"hasSavedPrivateKey":true'"'"'* ]]' "$(echo $R | head -c 200)"

echo "== 2 终端与 SFTP 的错误路径"
R=$(post -d "{\"sid\":\"$SA\",\"command\":\"whoami\"}" $B/api/admin/v1/ai/webssh/execute); check "节点连不上时报原因" '[[ $R == *拒绝* ]]' "$R"
R=$(curl -s -b $J $B/api/admin/v1/ai/webssh/servers/$SA/ssh-hints); check "连接提示" '[[ $R == *'"'"'"port":2299'"'"'* && $R == *'"'"'"hasCredential":true'"'"'* ]]' "$R"
R=$(python3 $D/ws.py "$B/api/admin/v1/ai/webssh/servers/$SA/ws?cols=80&rows=24" $J "$B"); check "终端连不上时显示原因并不再重连" '[[ $R == *连接失败* && $R == *"CLOSE 1008"* ]]' "$R"
R=$(python3 $D/ws.py "$B/api/admin/v1/ai/webssh/servers/$SA/ws?cols=80&rows=24" $J "https://evil.example"); check "跨站页面连不上终端" '[[ $R == *"403"* ]]' "$R"
R=$(python3 $D/ws.py "$B/api/admin/v1/ai/webssh/servers/$SA/ws?cols=80&rows=24" /dev/null "$B"); check "未登录连不上终端" '[[ $R != *" 101 "* ]]' "$R"
SC=$(post -d '{"name":"no-cred","data":{"ssh":{"host":"127.0.0.1","port":"2299"}}}' $B/admin/servers/add | grep -oE '"sid":"[a-z0-9]+"' | cut -d'"' -f4)
R=$(python3 $D/ws.py "$B/api/admin/v1/ai/webssh/servers/$SC/ws?cols=80&rows=24" $J "$B"); check "没认证时提示需要配置" '[[ $R == *SSH_CONFIG_MISSING* && $R == *"CLOSE 1008"* ]]' "$R"
R=$(post -d "{\"ssh\":{\"host\":\"127.0.0.1\",\"port\":2299,\"username\":\"root\",\"privateKey\":\"bad\"},\"ttlSec\":1800}" $B/api/admin/v1/ai/webssh/servers/$SC/session-ssh); check "一次性认证校验私钥" '[[ $R == *SSH_KEY_INVALID* ]]' "$R"
R=$(post -d "{\"ssh\":{\"host\":\"127.0.0.1\",\"port\":2299,\"username\":\"root\",\"privateKey\":$KEY},\"ttlSec\":1800}" $B/api/admin/v1/ai/webssh/servers/$SC/session-ssh); check "一次性认证" '[[ $R == *expiresAt* ]]' "$R"
R=$(curl -s -b $J "$B/api/admin/v1/sftp/servers/$SC/list?path=/"); check "一次性认证被使用（连到 2299 失败）" '[[ $R == *拒绝* ]]' "$R"
post -X DELETE $B/api/admin/v1/ai/webssh/servers/$SC/session-ssh >/dev/null
R=$(curl -s -b $J "$B/api/admin/v1/sftp/servers/$SC/list?path=/"); check "清除后 SFTP 提示需要配置" '[[ $R == *SSH_CONFIG_MISSING* ]]' "$R"
C=$(curl -s -o /dev/null -w %{http_code} "$B/api/admin/v1/sftp/servers/$SA/list?path=/"); check "未登录不能用 SFTP" '[[ $C == 401 ]]' "$C"
post -d '{"webssh_enabled":false}' $B/admin/setting >/dev/null
R=$(python3 $D/ws.py "$B/api/admin/v1/ai/webssh/servers/$SA/ws?cols=80&rows=24" $J "$B"); check "关闭网页终端后拒绝" '[[ $R == *WEBSSH_DISABLED* ]]' "$R"
R=$(curl -s -b $J $B/api/admin/v1/security/context); check "安全上下文显示已关闭" '[[ $R == *'"'"'"websshEnabled":false'"'"'* ]]' "$R"
post -d '{"webssh_enabled":true}' $B/admin/setting >/dev/null
R=$(post -X DELETE $B/api/admin/v1/servers/$SA/ssh-credentials); check "清除认证" '[[ $R == *已清除* ]]' "$R"
R=$(curl -s -b $J $B/api/admin/v1/servers/$SA/detail); check "清除后显示未保存" '[[ $R == *'"'"'"hasSavedPrivateKey":false'"'"'* ]]' "$(echo $R | head -c 200)"
echo "== 3 脚本库"
R=$(curl -s -b $J $B/api/admin/v1/ssh-scripts); check "自带常用脚本" '[[ $R == *'"'"'"status":true'"'"'* && $R == *系统概况* ]]' "$(echo $R | head -c 200)"
R=$(post -d '{"id":"","name":"我的脚本","category":"deploy","tags":"a,b","content":"echo ${NAME}","variables":[{"name":"NAME","description":"名字","default":"x"}],"examples":[]}' $B/admin/ssh_scripts/add)
ID=$(echo "$R" | J1 "d['data']['id']"); check "新增脚本" '[[ -n $ID && $R == *'"'"'"status":true'"'"'* ]]' "$R"
R=$(post -d '{"id":"","name":"坏变量","content":"x","variables":[{"name":"1BAD"}]}' $B/admin/ssh_scripts/add); check "变量名校验" '[[ $R == *变量名* ]]' "$R"
R=$(post -d "{\"id\":\"$ID\",\"name\":\"我的脚本2\",\"category\":\"deploy\",\"content\":\"echo 2\",\"variables\":[]}" $B/admin/ssh_scripts/upd); check "修改脚本" '[[ $R == *'"'"'"status":true'"'"'* ]]' "$R"
post -d "{\"id\":$ID}" $B/admin/ssh_scripts/use >/dev/null
R=$(post -d "{\"id\":$ID}" $B/admin/ssh_scripts/get); check "读取脚本与使用次数" '[[ $R == *我的脚本2* && $R == *'"'"'"usage_count":1'"'"'* ]]' "$R"
R=$(post -d "{\"id\":$ID}" $B/admin/ssh_scripts/del); check "删除脚本" '[[ $R == *'"'"'"status":true'"'"'* ]]' "$R"

R=$(curl -s -b $J "$B/api/admin/audit/logs?pageSize=100"); check "操作写入审计日志" '[[ $R == *ssh_credentials* ]]' "$(echo $R | head -c 200)"
pkill -f "listen :18087"
kill $(pgrep -f "listen 127.0.0.1:18187") 2>/dev/null
echo "结果：通过 $PASS，失败 $FAILN"
rm -rf $D
