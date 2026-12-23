#!/usr/bin/env bash
# 面板通过 SSH 真的装、重装、卸载探针：本机 systemd + 临时 sshd（127.0.0.1:2240）+ 独立面板（端口 18240）。
#   root 密钥登录、有免密 sudo 的普通用户、没有 sudo 的普通用户、一次性密码、密码错误，各走一遍。测完全部卸掉。
set -u
D=/tmp/nlx-sshinst; U=/etc/systemd/system/nodelux-agent.service
if grep -qs "sleep infinity" $U; then systemctl disable --now nodelux-agent 2>/dev/null; rm -f $U; systemctl daemon-reload; fi   # 测试流程放的占位服务，不是真的探针
if [ -e /etc/nodelux/agent.json ] || [ -e $U ]; then echo "这台机器已经装了探针，不能在这里测"; echo "结果：通过 0，失败 1"; exit 1; fi
pkill -f "listen :18240" 2>/dev/null; [ -f $D/sshd/pid ] && kill "$(cat $D/sshd/pid)" 2>/dev/null; sleep 1
rm -rf $D; mkdir -p $D/data/agents $D/sshd; chmod 700 $D
cp /opt/nodelux/data/agents/* $D/data/agents/
ssh-keygen -q -t ed25519 -N '' -f $D/id; ssh-keygen -q -t ed25519 -N '' -f $D/sshd/host
cp $D/id.pub $D/sshd/authorized_keys; chmod 600 $D/sshd/authorized_keys
for u in nlxsudo nlxplain; do userdel -r $u 2>/dev/null; useradd -m -s /bin/bash $u; echo "$u:Pass-$u-1" | chpasswd; done
echo 'nlxsudo ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/nlxsudo; chmod 440 /etc/sudoers.d/nlxsudo
printf '%s\n' 'ListenAddress 127.0.0.1' 'Port 2240' "HostKey $D/sshd/host" "AuthorizedKeysFile $D/sshd/authorized_keys" 'PermitRootLogin prohibit-password' \
  'PasswordAuthentication yes' 'KbdInteractiveAuthentication no' 'UsePAM yes' 'StrictModes no' "PidFile $D/sshd/pid" > $D/sshd/sshd_config
mkdir -p /run/sshd; /usr/sbin/sshd -f $D/sshd/sshd_config || { echo "sshd 启动失败"; exit 1; }
cat > $D/t.py <<'PY'
import http.cookiejar, json, os, re, sqlite3, subprocess, threading, time, urllib.error, urllib.request
D = "/tmp/nlx-sshinst"; EXE = "/opt/nodelux/nodelux-panel"; B = "http://127.0.0.1:18240"; PW = "Test-Pass-123"
n = [0, 0]
def check(name, cond, info=""):
    n[0 if cond else 1] += 1
    print(("  PASS " if cond else "  FAIL ") + name + ("" if cond else " :: " + str(info)[:1200]), flush=True)
cj = http.cookiejar.CookieJar(); op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj)); csrf = [""]
def raw(m, path, body=None):
    r = urllib.request.Request(B + path, data=None if body is None else json.dumps(body).encode(), method=m, headers={"Content-Type": "application/json", "X-CSRF-Token": csrf[0]})
    try: return op.open(r, timeout=120).read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e: return e.read().decode("utf-8", "replace")
def req(m, path, body=None):
    t = raw(m, path, body)
    try: return json.loads(t)
    except ValueError: return {"_raw": t[:500]}
S = lambda v: json.dumps(v, ensure_ascii=False)
def wait(f, sec, step=1):
    t = time.time()
    while time.time() - t < sec:
        v = f()
        if v: return v
        time.sleep(step)
    return f()
sh = lambda c: subprocess.run(c, shell=True, capture_output=True, text=True)
panel = subprocess.Popen([EXE, "serve", "--listen", ":18240", "--data", D + "/data"], stdout=open(D + "/panel.log", "a"), stderr=subprocess.STDOUT)
def up():
    try: return b"ok" in urllib.request.urlopen(B + "/health", timeout=2).read()
    except Exception: return False
wait(up, 30, .5)
def token():
    m = re.search(r'"csrfToken":"([0-9a-f]{64})"', raw("GET", "/admin/servers")); csrf[0] = m.group(1) if m else ""; return bool(m)
code = re.search(r"[A-Z0-9]{4}-[A-Z0-9]{4}", subprocess.run([EXE, "login", "--data", D + "/data"], capture_output=True, text=True).stdout).group(0)
req("POST", "/login/first-code", {"code": code}); token(); req("POST", "/admin/change-password", {"newPassword": PW})
cj.clear(); req("POST", "/login", {"originalPassword": PW}); check("准备：登录", token())
req("POST", "/api/admin/v1/auth/reauth", {"secret": PW})
def add(name, **ssh): return re.search(r'"sid": "([a-z0-9]+)"', S(req("POST", "/admin/servers/add", {"name": name, "status": 1, "data": {"ssh": {"host": "127.0.0.1", "port": "2240", **ssh}}}))).group(1)
def online(sid):
    st = ((req("GET", "/api/allnode_status").get("data") or {}).get(sid) or {}).get("stat"); return isinstance(st, dict) and st.get("cpu") is not None and not st.get("offline")
def run(sid, act, body=None): # 45 秒内没做完时接口先返回任务编号，照页面的做法接着问
    r = req("POST", f"/admin/servers/{sid}/{act}", body or {})
    for _ in range(12):
        if not r.get("pending"): return r
        r = req("GET", f"/admin/servers/{sid}/remote-jobs/{r['jobId']}")
    return r
CFG = "/etc/nodelux/agent.json"; UNIT = "/etc/systemd/system/nodelux-agent.service"
cfg = lambda: json.load(open(CFG))
active = lambda: sh("systemctl is-active nodelux-agent").stdout.strip()
nodes = lambda: sqlite3.connect(f"file:{D}/data/nodelux.db?mode=ro", uri=True).execute("select count(*) from servers").fetchone()[0]
key = open(D + "/id").read()

print("== 1 root 用密钥登录：安装", flush=True)
A = add("root 节点", username="root", privateKey=key)
out = []
t = [threading.Thread(target=lambda: out.append(run(A, "probe-install-ssh", {"allowRemoteExec": True}))) for _ in range(2)] # 连点两次
[x.start() for x in t]; [x.join() for x in t]
r = out[0]; check("安装成功", r.get("success") and "安装完成" in r.get("log", ""), r)
check("连点两次只装一次，两边看到同一个结果", len(out) == 2 and out[0] == out[1], out)
check("日志里看不到安装授权", not re.search(r"nlx_[0-9a-f]{20,}", S(out)), r)
check("节点上线", wait(lambda: online(A), 40), sh("journalctl -u nodelux-agent --no-pager | tail -20").stdout)
check("系统服务在跑，开机自启", active() == "active" and sh("systemctl is-enabled nodelux-agent").stdout.strip() == "enabled", active())
check("配置只有 root 能看", oct(os.stat(CFG).st_mode & 0o777) == "0o600" and cfg()["sid"] == A, oct(os.stat(CFG).st_mode))
check("没有多出节点", nodes() == 1, nodes())
r = req("POST", f"/admin/servers/{A}/probe-upgrade", {}); check("已是最新时不重复装", r.get("success") and "已是最新" in S(r), r)

print("== 2 探针停了：从面板「升级」会经 SSH 重装", flush=True)
old = cfg(); sh("systemctl stop nodelux-agent"); check("停掉后显示离线", wait(lambda: not online(A), 60), "")
r = run(A, "probe-upgrade"); check("经 SSH 重装成功", r.get("success") and r.get("method") == "ssh", r)
check("重新上线，还是原来的节点", wait(lambda: online(A), 40) and nodes() == 1 and cfg()["sid"] == A, (nodes(), cfg()["sid"]))
check("「允许运行脚本」没被重装改掉", old.get("allowExec") is True and cfg().get("allowExec") is True, (old.get("allowExec"), cfg().get("allowExec")))
check("换了新的连接密钥", cfg()["apiKey"] != old["apiKey"], "")

print("== 3 卸载", flush=True)
r = run(A, "remove"); check("卸载成功", r.get("success") and "已卸载" in S(r), r)
left = [p for p in (CFG, UNIT, "/usr/local/bin/nlxa") if os.path.lexists(p)]; check("程序、服务、命令都删干净", not left and active() != "active" and not sh("pgrep -f '[n]odelux-agent run'").stdout.strip(), (left, active(), sh("pgrep -af '[n]odelux-agent run'").stdout))
check("节点还在面板里，显示离线", nodes() == 1 and wait(lambda: not online(A), 30), "")
r = run(A, "remove"); check("没装的时候再卸载，有明确结果", "message" in r and "退出码" not in S(r.get("message")), r)

print("== 4 普通用户，有免密 sudo，一次性密码", flush=True)
C = add("普通用户节点", username="nlxsudo")
r = run(C, "probe-install-ssh"); check("没有认证时提示去填", r.get("errorCode") == "SSH_CONFIG_MISSING", r)
r = run(C, "probe-install-ssh", {"sshAuthOverride": {"password": "写错了"}}); check("密码错误时说清楚", r.get("errorCode") == "SSH_FAILED" and re.search("密码|认证", r.get("message", "")), r)
r = run(C, "probe-install-ssh", {"sshAuthOverride": {"password": "Pass-nlxsudo-1"}}); check("安装成功", r.get("success"), r)
check("同一台机器装给另一个节点：新节点上线，旧节点不动", wait(lambda: online(C), 40) and not online(A) and cfg()["sid"] == C and nodes() == 2, (online(A), online(C), nodes()))
check("没勾允许运行脚本就是关着的", not cfg().get("allowExec"), cfg().get("allowExec"))
db = sqlite3.connect(f"file:{D}/data/nodelux.db?mode=ro", uri=True); dump = "\n".join(db.iterdump()); check("一次性密码没有存进数据库", "Pass-nlxsudo-1" not in dump, "")
check("也没有写进日志", "Pass-nlxsudo-1" not in open(D + "/panel.log", errors="replace").read(), "")
r = run(C, "remove", {"sshAuthOverride": {"password": "Pass-nlxsudo-1"}}); check("卸载成功", r.get("success") and not os.path.exists(CFG), r)

print("== 5 普通用户，没有 sudo", flush=True)
E = add("没有 sudo 的节点", username="nlxplain")
r = run(E, "probe-install-ssh", {"sshAuthOverride": {"password": "Pass-nlxplain-1"}})
check("说清楚是缺免密 sudo", r.get("errorCode") == "INSTALL_FAILED" and "免密 sudo" in r.get("message", ""), r)
check("什么都没装上", not os.path.exists(CFG) and not os.path.exists(UNIT), "")
log = open(D + "/panel.log", errors="replace").read(); check("面板日志没有崩溃", "panic" not in log, log[-800:])
panel.terminate(); panel.wait(20)
print(f"结果：通过 {n[0]}，失败 {n[1]}", flush=True)
PY
python3 $D/t.py; RC=$?
systemctl stop nodelux-agent 2>/dev/null; [ -f $D/sshd/pid ] && kill "$(cat $D/sshd/pid)" 2>/dev/null; rm -f /etc/sudoers.d/nlxsudo; userdel -r nlxsudo 2>/dev/null; userdel -r nlxplain 2>/dev/null
pkill -f "listen :18240" 2>/dev/null
[ $RC = 0 ] || { echo "测试脚本自己出错了"; tail -30 $D/panel.log; echo "结果：通过 0，失败 1"; exit 1; }
