#!/usr/bin/env bash
# 通行密钥（Passkey）端到端测试：独立实例（端口 18123），用 Python 写的软件认证器（真实密钥、真实签名）。
# 用 http://localhost 访问（浏览器允许 localhost 不走 HTTPS 使用通行密钥）。
set -u
B=http://localhost:18123
D=/tmp/nlx-pk
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
csrf() { CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4); }
post() { curl -s -b $J -c $J -H "Origin: $B" -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
PK="python3 $D/pk.py"

pkill -f "listen :18123" 2>/dev/null; sleep 0.5
rm -rf $D; mkdir -p $D/data

cat > $D/pk.py <<'PY'
# 软件认证器：create / get，输出浏览器发给服务器的 JSON
import sys, json, os, hashlib, base64, struct
from cryptography.hazmat.primitives.asymmetric import ec, ed25519
from cryptography.hazmat.primitives import hashes, serialization
def b64u(b): return base64.urlsafe_b64encode(b).rstrip(b"=").decode()
def ub64(s): return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))
def cbor(v):
    def head(major, n):
        if n < 24: return bytes([major << 5 | n])
        if n < 256: return bytes([major << 5 | 24, n])
        if n < 65536: return bytes([major << 5 | 25]) + struct.pack(">H", n)
        return bytes([major << 5 | 26]) + struct.pack(">I", n)
    if isinstance(v, bool): return bytes([0xf5 if v else 0xf4])
    if isinstance(v, int): return head(0, v) if v >= 0 else head(1, -1 - v)
    if isinstance(v, bytes): return head(2, len(v)) + v
    if isinstance(v, str): b = v.encode(); return head(3, len(b)) + b
    if isinstance(v, dict): return head(5, len(v)) + b"".join(cbor(k) + cbor(x) for k, x in v.items())
    raise TypeError(v)
cmd, optf, origin, state = sys.argv[1:5]
extra = dict(a.split("=", 1) for a in sys.argv[5:])
opts = json.load(open(optf))
opts = opts.get("data", opts); opts = opts.get("options", opts)
if cmd == "create":
    rp = opts["rp"]["id"]
    alg = extra.get("alg", "es256")
    if alg == "ed25519":
        key = ed25519.Ed25519PrivateKey.generate()
        x = key.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
        cose = cbor({1: 1, 3: -8, -1: 6, -2: x})
    else:
        key = ec.generate_private_key(ec.SECP256R1())
        n = key.public_key().public_numbers()
        cose = cbor({1: 2, 3: -7, -1: 1, -2: n.x.to_bytes(32, "big"), -3: n.y.to_bytes(32, "big")})
    cid = os.urandom(16)
    auth = hashlib.sha256(rp.encode()).digest() + bytes([0x45]) + struct.pack(">I", 0) + b"\0" * 16 + struct.pack(">H", len(cid)) + cid + cose
    cd = json.dumps({"type": "webauthn.create", "challenge": opts["challenge"], "origin": origin, "crossOrigin": False}).encode()
    att = cbor({"fmt": "none", "attStmt": {}, "authData": auth})
    pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()).decode()
    json.dump({"cid": b64u(cid), "key": pem, "rp": rp, "count": 0, "alg": alg, "user": opts["user"]["id"]}, open(state, "w"))
    print(json.dumps({"id": b64u(cid), "rawId": b64u(cid), "type": "public-key", "clientExtensionResults": {},
        "response": {"clientDataJSON": b64u(cd), "attestationObject": b64u(att), "transports": ["internal"]}}))
else:
    st = json.load(open(state))
    key = serialization.load_pem_private_key(st["key"].encode(), None)
    st["count"] = int(extra["count"]) if "count" in extra else st["count"] + 1
    flags = int(extra.get("flags", "5"))
    auth = hashlib.sha256(extra.get("rp", st["rp"]).encode()).digest() + bytes([flags]) + struct.pack(">I", st["count"])
    cd = json.dumps({"type": extra.get("type", "webauthn.get"), "challenge": opts["challenge"], "origin": extra.get("origin", origin), "crossOrigin": False}).encode()
    data = auth + hashlib.sha256(cd).digest()
    sig = key.sign(data) if st["alg"] == "ed25519" else key.sign(data, ec.ECDSA(hashes.SHA256()))
    if extra.get("tamper"): sig = sig[:-1] + bytes([sig[-1] ^ 1])
    json.dump(st, open(state, "w"))
    print(json.dumps({"id": st["cid"], "rawId": st["cid"], "type": "public-key", "clientExtensionResults": {},
        "response": {"clientDataJSON": b64u(cd), "authenticatorData": b64u(auth), "signature": b64u(sig), "userHandle": st["user"]}}))
PY

( /opt/nodelux/nodelux-panel serve --listen :18123 --data $D/data > $D/panel.log 2>&1 & )
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
csrf
CS=$(post -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password | grep -oE "[0-9a-f]{64}")
post -H "X-CSRF-Token: $CS" -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password >/dev/null
curl -s -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login >/dev/null; csrf
check "准备：管理员登录" '[[ -n $CSRF ]]' ""
A=$B/api/admin/v1/auth
# 登录：取 options → 认证器签名 → verify（$1 = 额外参数，$2 = cookie 文件）
pklogin() { local jar=${2:-$D/jar2}; rm -f $jar
  curl -s -c $jar -b $jar -H "Origin: $B" -H "Content-Type: application/json" -d '{}' $A/passkey-login/options > $D/lo.json
  $PK get $D/lo.json $B $D/key1.json ${1:-} > $D/la.json
  curl -s -c $jar -b $jar -H "Origin: $B" -H "Content-Type: application/json" -d "{\"response\":$(cat $D/la.json),\"rememberDevice\":false}" $A/passkey-login/verify; }

echo "== 1 添加通行密钥"
R=$(curl -s -b $J $A/passkeys)
check "一开始没有通行密钥，最多 10 个" '[[ $R == *"\"passkeys\":[]"* && $R == *"\"max\":10"* ]]' "$R"
check "登录页不显示通行密钥按钮" '[[ $(curl -s $B/login) != *passkey-login* ]]' ""
R=$(post -d '{}' $A/passkeys/actions/start)
check "添加前要先再验证身份" '[[ $R == *REAUTH_REQUIRED* ]]' "$R"
post -d '{"secret":"Test-Pass-123"}' $A/reauth >/dev/null
CK=$(awk '!/^#/ || /^#HttpOnly_/ {n=split($0,a,"\t"); if(n>=7) printf "%s=%s; ", a[6], a[7]}' $J)
R=$(curl -s -H "Cookie: $CK" -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" -d '{}' http://127.0.0.1:18123/api/admin/v1/auth/passkeys/actions/start)
check "用 IP 访问 → 提示要用域名" '[[ $R == *PASSKEY_UNAVAILABLE* && $R == *域名* ]]' "$R"
post -d '{}' $A/passkeys/actions/start > $D/reg.json
check "注册参数：域名 localhost、要求设备验证身份、可发现凭据、不要厂商证明" '[[ $(cat $D/reg.json) == *"\"id\":\"localhost\""* && $(cat $D/reg.json) == *"\"userVerification\":\"required\""* && $(cat $D/reg.json) == *"\"residentKey\":\"required\""* && $(cat $D/reg.json) == *"\"attestation\":\"none\""* ]]' "$(head -c 400 $D/reg.json)"
$PK create $D/reg.json $B $D/key1.json > $D/r1.json
R=$(post -d "{\"response\":$(cat $D/r1.json)}" $A/passkeys)
check "添加成功（ES256）" '[[ $R == *"\"success\":true"* && $(echo "$R" | J1 "len(d[\"data\"][\"passkeys\"])") == 1 && $R == *通行密钥\ 1* ]]' "$R"
R=$(post -d "{\"response\":$(cat $D/r1.json)}" $A/passkeys)
check "同一份注册数据不能用第二次" '[[ $R == *"\"success\":false"* ]]' "$R"
post -d '{}' $A/passkeys/actions/start > $D/reg2.json
check "再次添加时排除已有的通行密钥" '[[ $(cat $D/reg2.json) == *$(python3 -c "import json;print(json.load(open(\"$D/key1.json\"))[\"cid\"])")* ]]' ""
$PK create $D/reg2.json https://evil.example $D/keyx.json > $D/rx.json
R=$(post -d "{\"response\":$(cat $D/rx.json)}" $A/passkeys)
check "来源地址不对 → 拒绝" '[[ $R == *来源地址不一致* ]]' "$R"
post -d '{}' $A/passkeys/actions/start > $D/reg3.json; $PK create $D/reg3.json $B $D/key2.json alg=ed25519 > $D/r2.json
R=$(post -d "{\"response\":$(cat $D/r2.json)}" $A/passkeys)
check "Ed25519 通行密钥也能添加" '[[ $(echo "$R" | J1 "len(d[\"data\"][\"passkeys\"])") == 2 ]]' "$R"
check "登录页出现“使用通行密钥登录”按钮" '[[ $(curl -s $B/login) == *'"'"'"preferPasskey":true'"'"'* && $(curl -s $B/login) == *'"'"'"passkeyHosts":["'"'"'* ]]' ""
IPH=$(printf %s http://127.0.0.1:18123 | sha256sum | cut -c1-64)
check "用 IP 打开登录页不显示按钮（IP 不能用通行密钥）" '[[ $(curl -s http://127.0.0.1:18123/login) != *$IPH* ]]' ""

echo "== 2 用通行密钥登录"
R=$(pklogin)
check "不用密码直接登录成功" '[[ $R == *"\"accessToken\":\"cookie\""* && $(curl -s -o /dev/null -w "%{http_code}" -b $D/jar2 $B/admin/servers) == 200 ]]' "$R"
check "登录参数不列出凭据（可发现凭据，不泄露有哪些密钥）" '[[ $(cat $D/lo.json) != *allowCredentials* && $(cat $D/lo.json) == *challenge* ]]' "$(cat $D/lo.json)"
R=$(curl -s -H "Origin: $B" -H "Content-Type: application/json" -d "{\"response\":$(cat $D/la.json)}" $A/passkey-login/verify)
check "同一个签名不能重放" '[[ $R == *"\"success\":false"* ]]' "$R"
R=$(pklogin tamper=1)
check "签名被篡改 → 拒绝" '[[ $R == *签名校验失败* ]]' "$R"
R=$(pklogin origin=https://evil.example)
check "钓鱼网站转发的签名（来源不对）→ 拒绝" '[[ $R == *来源地址不一致* ]]' "$R"
R=$(pklogin rp=evil.example)
check "域名摘要不对 → 拒绝" '[[ $R == *域名不一致* ]]' "$R"
R=$(pklogin flags=1)
check "设备没验证用户（没按指纹）→ 拒绝" '[[ $R == *设备没有验证你的身份* ]]' "$R"
R=$(pklogin type=webauthn.create)
check "类型不对 → 拒绝" '[[ $R == *类型不对* ]]' "$R"
R=$(pklogin count=1)
check "签名计数没增加（疑似被复制）→ 拒绝" '[[ $R == *签名计数异常* ]]' "$R"
check "失败都记审计日志" '[[ $(curl -s -b $J "$B/api/admin/audit/logs?page=1&pageSize=50") == *passkey_login_failed* ]]' ""

echo "== 3 再验证、修改密码、首选方式"
check "再验证方式里有通行密钥" '[[ $(curl -s -b $J $A/reauth) == *passkey* ]]' ""
post -d '{}' $A/reauth/passkey/options > $D/ro.json
check "再验证参数只列本域名的凭据" '[[ $(cat $D/ro.json) == *allowCredentials* && $(cat $D/ro.json) == *"\"rpId\":\"localhost\""* ]]' "$(cat $D/ro.json)"
$PK get $D/ro.json $B $D/key1.json > $D/ra.json
R=$(post -d "{\"response\":$(cat $D/ra.json)}" $A/reauth/passkey)
check "用通行密钥完成再验证" '[[ $R == *"\"fresh\":true"* ]]' "$R"
post -d '{}' $A/passkey-login/options > $D/lo2.json; $PK get $D/lo2.json $B $D/key1.json > $D/x.json
R=$(post -d "{\"response\":$(cat $D/x.json)}" $A/reauth/passkey)
check "登录用的挑战不能拿来再验证" '[[ $R == *"\"success\":false"* ]]' "$R"
R=$(curl -s -b $J "$A/password-context")
check "修改密码页可选通行密钥" '[[ $R == *"\"passkeyAvailable\":true"* ]]' "$R"
R=$(post -X PUT -d '{"preferredMethod":"passkey"}' $A/second-factor/preferred-method)
check "2FA 首选方式可以设为通行密钥" '[[ $R == *"\"preferredMethod\":\"passkey\""* ]]' "$R"
post -d '{}' $A/reauth/passkey/options > $D/ro.json; $PK get $D/ro.json $B $D/key1.json > $D/ra.json
R=$(post -d "{\"passkeyResponse\":$(cat $D/ra.json),\"newPassword\":\"New-Pass-456\"}" $B/admin/change-password)
check "用通行密钥代替当前密码修改密码" '[[ $R == *"\"changed\":true"* ]]' "$R"
R=$(pklogin "" $J); csrf
check "改密码后会话失效，用通行密钥重新登录" '[[ $R == *accessToken* && -n $CSRF ]]' "$R"

echo "== 4 管理"
ID=$(curl -s -b $J $A/passkeys | J1 'd["data"]["passkeys"][0]["id"]')
R=$(post -X PATCH -d '{"name":"我的手机"}' $A/passkeys/$ID)
check "改名" '[[ $R == *我的手机* ]]' "$R"
check "列表显示最近使用时间" '[[ $(curl -s -b $J $A/passkeys | J1 "d[\"data\"][\"passkeys\"][0][\"lastUsedAt\"] is not None") == True ]]' ""
check "没登录不能看列表" '[[ $(curl -s -o /dev/null -w "%{http_code}" $A/passkeys) == 401 ]]' ""
R=$(curl -s -b $J -X DELETE -H "X-CSRF-Token: $CSRF" $A/passkeys/$ID)
check "删除后这个密钥不能再登录" '[[ $R == *"\"success\":true"* && $(pklogin) == *没有添加到本面板* ]]' "$R"
/opt/nodelux/nodelux-panel reset-admin --data $D/data >/dev/null 2>&1
check "reset-admin 会清掉所有通行密钥" '[[ $(curl -s -H "Origin: $B" -H "Content-Type: application/json" -d "{}" $A/passkey-login/options) == *PASSKEY_UNAVAILABLE* ]]' ""

pkill -f "listen :18123" 2>/dev/null
rm -rf $D
echo "结果：通过 $PASS，失败 $FAILN"
