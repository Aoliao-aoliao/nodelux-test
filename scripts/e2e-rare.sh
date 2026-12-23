#!/usr/bin/env bash
# 平时很少点到的功能（覆盖率统计里从来没跑到过的）：组合条件和带宽告警、重复提醒和升级通知、定时任务自己到点跑、
#   MCP 的只读和管理类工具、终端保持会话（tmux）、覆盖保存文件、重置主机指纹、查看已存密码、图片素材、批量改到期日、切换数据库失败。
# 独立面板（端口 18230）+ 真实探针 + 临时 sshd（只监听 127.0.0.1:2230，用一次性密钥登录），测完即关。
set -u
D=/tmp/nlx-rare
pkill -f "listen :18230" 2>/dev/null; pkill -f "$D/agent run" 2>/dev/null; pkill -f "$D/hook.py" 2>/dev/null
[ -f $D/sshd/pid ] && kill "$(cat $D/sshd/pid)" 2>/dev/null; sleep 1
rm -rf $D; mkdir -p $D/data/agents $D/sshd $D/files; chmod 700 $D
cp /opt/nodelux/data/agents/* $D/data/agents/; cp $D/data/agents/nodelux-agent-linux-amd64 $D/agent
ssh-keygen -q -t ed25519 -N '' -f $D/id; ssh-keygen -q -t ed25519 -N '' -f $D/sshd/host; ssh-keygen -q -t ed25519 -N '' -f $D/sshd/host2
cp $D/id.pub $D/sshd/authorized_keys; chmod 600 $D/sshd/authorized_keys
printf '%s\n' 'ListenAddress 127.0.0.1' 'Port 2230' "HostKey $D/sshd/host" "AuthorizedKeysFile $D/sshd/authorized_keys" 'PermitRootLogin prohibit-password' \
  'PasswordAuthentication no' 'UsePAM yes' 'StrictModes no' "PidFile $D/sshd/pid" 'Subsystem sftp internal-sftp' > $D/sshd/sshd_config
mkdir -p /run/sshd; /usr/sbin/sshd -f $D/sshd/sshd_config || { echo "sshd 启动失败"; exit 1; }
systemctl start postgresql 2>/dev/null
su postgres -c "psql -q -c 'DROP DATABASE IF EXISTS nlxrare' -c 'DROP ROLE IF EXISTS nlxrare' -c \"CREATE ROLE nlxrare LOGIN PASSWORD 'e2e-Pass-9'\" -c 'CREATE DATABASE nlxrare'" >/dev/null 2>&1
su postgres -c "psql -q -d nlxrare -c 'REVOKE CREATE ON SCHEMA public FROM PUBLIC'" >/dev/null 2>&1
cat > $D/hook.py <<'PY'
import http.server, sys
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(s):
        b = s.rfile.read(int(s.headers.get("Content-Length", 0))); open(sys.argv[1], "ab").write(b + b"\n")
        s.send_response(200); s.end_headers(); s.wfile.write(b"ok")
    def log_message(s, *a): pass
http.server.ThreadingHTTPServer(("127.0.0.1", 18231), H).serve_forever()
PY
python3 $D/hook.py $D/hook.log &
cat > $D/t.py <<'PY'
import base64, http.cookiejar, json, os, re, socket, sqlite3, stat, struct, subprocess, sys, time, urllib.error, urllib.parse, urllib.request
D = "/tmp/nlx-rare"; EXE = "/opt/nodelux/nodelux-panel"; B = "http://127.0.0.1:18230"; PW = "Test-Pass-123"
n = [0, 0]
def check(name, cond, info=""):
    n[0 if cond else 1] += 1
    print(("  PASS " if cond else "  FAIL ") + name + ("" if cond else " :: " + str(info)[:700]), flush=True)
cj = http.cookiejar.CookieJar(); op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj)); csrf = [""]
def raw(m, path, body=None, data=None, ctype="application/json", guest=False, hdr=None):
    if body is not None: data = json.dumps(body).encode()
    r = urllib.request.Request(B + path, data=data, method=m, headers={"Content-Type": ctype, "X-CSRF-Token": csrf[0], **(hdr or {})})
    try: x = (urllib.request.build_opener() if guest else op).open(r, timeout=90); return x.status, dict(x.headers), x.read()
    except urllib.error.HTTPError as e: return e.code, dict(e.headers), e.read()
def req(m, path, body=None, **k):
    t = raw(m, path, body, **k)[2].decode("utf-8", "replace")
    try: return json.loads(t)
    except ValueError: return {"_raw": t[:500]}
S = lambda v: json.dumps(v, ensure_ascii=False)
def token():
    m = re.search(r'"csrfToken":"([0-9a-f]{64})"', raw("GET", "/admin/servers")[2].decode("utf-8", "replace")); csrf[0] = m.group(1) if m else ""; return bool(m)
def start():
    p = subprocess.Popen([EXE, "serve", "--listen", ":18230", "--data", D + "/data"], stdout=open(D + "/panel.log", "a"), stderr=subprocess.STDOUT)
    for _ in range(60):
        try:
            if b"ok" in urllib.request.urlopen(B + "/health", timeout=2).read(): return p
        except Exception: time.sleep(.5)
    return p
def hooks():
    try: return [json.loads(l) for l in open(D + "/hook.log", encoding="utf-8") if l.strip()]
    except (OSError, ValueError): return []
def wait(f, sec, step=1):
    t = time.time()
    while time.time() - t < sec:
        v = f()
        if v: return v
        time.sleep(step)
    return f()
def db(q, *a):
    c = sqlite3.connect(f"file:{D}/data/nodelux.db?mode=ro", uri=True, timeout=10); r = c.execute(q, a).fetchall(); c.close(); return r

panel = start()
code = re.search(r"[A-Z0-9]{4}-[A-Z0-9]{4}", subprocess.run([EXE, "login", "--data", D + "/data"], capture_output=True, text=True).stdout).group(0)
req("POST", "/login/first-code", {"code": code}); token(); req("POST", "/admin/change-password", {"newPassword": PW})
cj.clear(); req("POST", "/login", {"originalPassword": PW}); check("准备：登录", token())
req("POST", "/api/admin/v1/auth/reauth", {"secret": PW})
tok = req("POST", "/api/admin/v1/node-enrollments", {"validityMinutes": 30})["data"]["token"]
subprocess.run([D + "/agent", "register", "--panel", B, "--key", tok, "--config", D + "/agent.json", "--allow-exec"], capture_output=True)
A = json.load(open(D + "/agent.json"))["sid"]
agent = subprocess.Popen([D + "/agent", "run", "--config", D + "/agent.json"], stdout=open(D + "/agent.log", "a"), stderr=subprocess.STDOUT)
key = open(D + "/id").read()
def add(name, **k): return re.search(r'"sid": "([a-z0-9]+)"', json.dumps(req("POST", "/admin/servers/add", {"name": name, "status": 1, **k}))).group(1)
SSH = add("用 SSH 的节点", data={"ssh": {"host": "127.0.0.1", "port": "2230", "username": "root", "privateKey": key}})
PWN = add("存了密码的节点", data={"ssh": {"host": "127.0.0.1", "port": "2230", "username": "root", "password": "S3cret-值"}})
def online():
    st = ((req("GET", "/api/allnode_status").get("data") or {}).get(A) or {}).get("stat"); return isinstance(st, dict) and st.get("cpu") is not None and not st.get("offline")
check("准备：探针在线", wait(online, 40))
r = req("POST", "/api/admin/v1/notification/webhook/config", {"name": "本地", "enabled": True, "url": "http://127.0.0.1:18231/hook", "method": "POST",
        "headers": {"Content-Type": "application/json"}, "body_template": '{"title":"{{title}}","message":"{{message}}"}', "timeout": 5000})
check("准备：Webhook", (r.get("data") or {}).get("id"), r)
req("POST", "/api/admin/v1/notification/policy", {"defaultChannels": ["webhook"], "sourceDisplay": "none", "doNotDisturb": {"enabled": False, "start": "23:00", "end": "08:00", "days": []}})

print("== 1 组合条件、带宽、重复提醒和升级通知（先建好，后面收结果）", flush=True)
def rule(name, signal, condition, suppression=None, actions=None):
    r = req("POST", "/api/admin/v1/notification/alert-rules", {"name": name, "type": "stats", "scope": {"mode": "all", "excludeSids": [SSH, PWN]}, "signal": signal,
            "condition": condition, "suppression": suppression or {}, "actions": {"channelMode": "only", "channels": ["webhook"], **(actions or {})}})
    return (r.get("data") or {}).get("id") or S(r)
ESC = {"escalation": {"enabled": True, "afterSec": 60}}
items = lambda *x: [{"metric": m, "op": o, "value": v} for m, o, v in x]
R1 = rule("都满足", {"metric": "combo"}, {"combine": "all", "items": items(("mem", ">", 0), ("cpu", "<=", 100), ("disk", ">", 0))}, ESC, {"escalationLevels": [{"channels": ["webhook"]}]})
R2 = rule("不会触发", {"metric": "combo"}, {"combine": "all", "items": items(("mem", ">", 0), ("cpu", ">", 100))})
R3 = rule("满足一项", {"metric": "combo"}, {"combine": "any", "items": items(("mem", ">", 100), ("connections_total", ">=", 0))},
          actions={"message": {"triggered": {"title": "自定义：{{server}}", "body": "现在 {{detail}}"}}})
R4 = rule("带宽", {"metric": "bandwidth", "direction": "max", "windowSec": 20}, {"thresholds": [0], "recoveryMbps": 0, "notifyRecovery": True},
          {"repeat": {"enabled": True, "intervalSec": 60, "maxCount": 1}, **ESC}, {"escalationLevels": [{"channels": ["webhook"], "afterSec": 75}]})
check("四条规则都建好", all(re.fullmatch(r"[0-9a-f-]{8,}", x) for x in (R1, R2, R3, R4)), (R1, R2, R3, R4))
T0 = time.time()

print("== 2 定时任务自己到点跑（先建好，后面收结果）", flush=True)
r1 = req("POST", "/api/admin/scheduled-tasks", {"type": "database_backup", "name": "每分钟备份", "enabled": True, "cronExpr": "* * * * *", "params": {"syncWebDav": False, "retention": {"mode": "count", "keepCount": 1}}})
r2 = req("POST", "/api/admin/scheduled-tasks", {"type": "agent_script", "name": "每分钟脚本", "enabled": True, "cronExpr": "* * * * *", "params": {"sid": A, "script": "echo 到点了-$((6*7))", "timeoutSec": 20}})
TB, TS = [(x.get("data") or {}).get("id", "") for x in (r1, r2)]; check("两个任务建好", TB and TS, (r1, r2))

print("== 3 MCP：只读和管理类工具", flush=True)
MT = req("POST", "/api/admin/v1/mcp/tokens", {"name": "测试客户端"})["data"]["token"]; req("PUT", "/api/admin/v1/mcp/settings", {"enabled": True})
def call(tool, /, **a):
    d = req("POST", "/mcp", {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": tool, "arguments": a}}, guest=True, hdr={"Authorization": "Bearer " + MT})
    x = d.get("result") or {}; sc = x.get("structuredContent")
    return (not x.get("isError", True)), sc if sc is not None else (x.get("content") or [{}])[0].get("text", S(d))
for by, k in (("cpu", "cpuPct"), ("memory", "memPct"), ("disk", "diskPct"), ("netIn", "netInBps"), ("netOut", "netOutBps")):
    okc, v = call("load_ranking", by=by, limit=5); check(f"负载排行：{by}", okc and v["by"] == by and [x for x in v["servers"] if x.get(k) is not None], v)
okc, v = call("load_ranking", by="坏的"); check("负载排行：不认识的项目说清楚", not okc and "netOut" in S(v), v)
for t in ("disk_forecast", "idle_servers", "alert_rules", "billing_summary", "list_plugins"):
    okc, v = call(t); check(f"{t} 能用", okc and v, v)
okc, v = call("list_scheduled_tasks"); check("定时任务列表：不带脚本正文", okc and {x["name"] for x in v["tasks"]} >= {"每分钟备份", "每分钟脚本"} and "到点了" not in S(v), v)
okc, v = call("list_scheduled_tasks", id=TS); check("带编号查一个任务：有「执行命令」权限能看脚本", okc and "到点了" in S(v), v)
okc, v = call("list_scheduled_tasks", id="没有这个"); check("查不存在的任务说清楚", not okc and "找不到" in S(v), v)
okc, v = call("set_scheduled_task", id=TB, enabled=False); st = [x for x in call("list_scheduled_tasks")[1]["tasks"] if x["id"] == TB][0]
check("停用定时任务", okc and st["enabled"] is False and st["nextRunAt"] is None, (v, st))
okc, v = call("set_scheduled_task", id=TB, enabled=True); st = [x for x in call("list_scheduled_tasks")[1]["tasks"] if x["id"] == TB][0]
check("再启用：排好了下一次", okc and st["enabled"] and st["nextRunAt"], (v, st))
okc, v = call("run_scheduled_task", id=TB); check("立即执行定时任务", okc, v)
okc, v = call("set_scheduled_task", id=TB); check("没说开还是关：说清楚", not okc and "enabled" in S(v), v)
n0 = len(hooks()); okc, v = call("test_alert_rule", id=R1); check("测试告警规则：真的发出一条", okc and wait(lambda: len(hooks()) > n0 and any("测试" in S(x) for x in hooks()), 10), (v, hooks()[-2:]))
okc, v = call("set_plugin", id="没有这个插件", enabled=True); check("开关不存在的插件：报错，不会当成成功", not okc, v)
ps = call("list_plugins")[1]; ps = ps if isinstance(ps, list) else (ps.get("plugins") or ps.get("items") or [])
if ps:
    pid = ps[0].get("id"); okc, v = call("set_plugin", id=pid, enabled=False); okc2, v2 = call("set_plugin", id=pid, enabled=True); check(f"插件停用再启用（{pid}）", okc and okc2, (v, v2))
okc, v = call("unlock_check", sid=A); check("流媒体检测：能下发", okc, v)
req("POST", "/api/admin/autodiscovery/config", {"requireApproval": True})
okc, v = call("list_discoveries"); check("待审核节点列表能用", okc and "pending" in v, v)
okc, v = call("approve_discovery", sid="没有这台"); check("批准不存在的节点：说清楚", not okc, v)
okc, v = call("reject_discovery", sid="没有这台"); check("拒绝不存在的节点：说清楚", not okc, v)
exp = int(time.time()) + 77 * 86400
okc, v = call("update_server", sid=SSH, name="改过名的节点", expireAt=exp, trafficLimitBytes=5 * 10**11, groupIds=["default"], visibility="private")
row = db("select name,status,expire_time,traffic_limit from servers where sid=?", SSH)[0]; check("一次改名称、到期、流量上限、分组、可见性", okc and row == ("改过名的节点", 2, exp, 5 * 10**11), (v, row))
okc, v = call("update_server", sid=SSH); check("什么都没改：说清楚", not okc and "没有要修改" in S(v), v)
okc, v = call("network_diagnose", sid=A, type="tcping", target="127.0.0.1", port=2230); check("网络诊断：TCPing", okc, v)

print("== 4 文件管理：覆盖保存、软链接、中文名", flush=True)
F = f"/api/admin/v1/sftp/servers/{SSH}"; b64 = lambda t: base64.b64encode(t.encode()).decode(); f1 = D + "/files/配 置.conf"
r = req("POST", F + "/upload", {"path": f1, "content": b64("第一版")}); check("新建中文名的文件", r.get("success") and open(f1).read() == "第一版", r)
os.chmod(f1, 0o640); os.chown(f1, 65534, 0)
r = req("POST", F + "/upload", {"path": f1, "content": b64("不该写进去")}); check("没说覆盖就不覆盖", r.get("errorCode") == "ALREADY_EXISTS" or "已存在" in S(r), r)
check("原内容还在", open(f1).read() == "第一版", open(f1).read())
r = req("POST", F + "/upload", {"path": f1, "content": b64("第二版"), "overwrite": True}); s = os.stat(f1)
check("覆盖保存：内容换了，权限和属主不变", r.get("success") and open(f1).read() == "第二版" and stat.S_IMODE(s.st_mode) == 0o640 and s.st_uid == 65534, (r, oct(s.st_mode), s.st_uid))
os.symlink(f1, D + "/files/link.conf"); r = req("POST", F + "/upload", {"path": D + "/files/link.conf", "content": b64("第三版"), "overwrite": True})
check("覆盖软链接：改的是它指向的文件，链接还在", r.get("success") and os.path.islink(D + "/files/link.conf") and open(f1).read() == "第三版", (r, open(f1).read()))
check("没有留下临时文件", not [x for x in os.listdir(D + "/files") if ".nlx-upload" in x], os.listdir(D + "/files"))
r = req("POST", F + "/upload", {"path": D + "/files", "content": b64("x"), "overwrite": True}); check("不能把目录覆盖成文件", "目录" in S(r) and os.path.isdir(D + "/files"), r)
os.mkdir(D + "/files/空目录"); os.symlink(D + "/files/空目录", D + "/files/目录链接")
q = urllib.parse.quote
r = req("GET", F + "/list?path=" + q(D + "/files")); it = {x["name"]: x for x in (r.get("data") or {}).get("items", [])}
check("列目录：指向目录的链接能点进去，中文名正常", it.get("目录链接", {}).get("isDirectory") is True and it["目录链接"]["isSymlink"] and "配 置.conf" in it, list(it))
c, h, b = raw("GET", F + "/download?path=" + q(f1)); check("下载：中文文件名正确", c == 200 and b.decode() == "第三版" and q("配 置.conf") in h.get("Content-Disposition", ""), (c, h))
r = req("DELETE", F + "/delete", {"path": D + "/files/目录链接", "isDirectory": True}); check("删链接只删链接，不动它指向的目录", r.get("success") and os.path.isdir(D + "/files/空目录") and not os.path.lexists(D + "/files/目录链接"), r)
r = req("DELETE", F + "/delete", {"path": D + "/files/空目录", "isDirectory": True}); check("删空目录", r.get("success") and not os.path.exists(D + "/files/空目录"), r)
r = req("DELETE", F + "/delete", {"path": f1}); check("删文件", r.get("success") and not os.path.exists(f1), r)
r = req("GET", F + "/list"); check("不带路径时打开登录后的目录", (r.get("data") or {}).get("path") == "/root", (r.get("data") or {}).get("path"))

print("== 5 终端：保持会话（tmux）", flush=True)
def ws(path, sends, sec=6):
    s = socket.create_connection(("127.0.0.1", 18230), timeout=15); k = base64.b64encode(os.urandom(16)).decode()
    ck = "; ".join(f"{c.name}={c.value}" for c in cj)
    s.sendall((f"GET {path} HTTP/1.1\r\nHost: 127.0.0.1:18230\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {k}\r\nSec-WebSocket-Version: 13\r\nOrigin: {B}\r\nCookie: {ck}\r\n\r\n").encode())
    buf = b""; out = ""
    while b"\r\n\r\n" not in buf: buf += s.recv(4096)
    buf = buf.split(b"\r\n\r\n", 1)[1]; s.settimeout(.5); t = time.time(); sent = 0; ready = 0
    def send(txt):
        d = txt.encode(); m = os.urandom(4); s.sendall(bytes([0x81]) + (bytes([0x80 | len(d)]) if len(d) < 126 else bytes([0xFE]) + struct.pack(">H", len(d))) + m + bytes(x ^ m[i % 4] for i, x in enumerate(d)))
    while time.time() - t < 25:
        while len(buf) >= 2:
            ln = buf[1] & 0x7F; off = 2
            if ln == 126 and len(buf) >= 4: ln = struct.unpack(">H", buf[2:4])[0]; off = 4
            if len(buf) < off + ln: break
            o, p, buf = buf[0] & 15, buf[off:off + ln], buf[off + ln:]
            if o == 1: out += p.decode("utf-8", "replace")
            if o == 8: s.close(); return out + "[CLOSE]"
        if "WEBSSH_MODE" in out and not ready: ready = time.time()
        if ready and sent < len(sends) and time.time() - ready > 1.5 * (sent + 1): send(sends[sent]); sent += 1
        if ready and sent == len(sends) and time.time() - ready > 1.5 * (sent + 1) + sec - 4: break
        try: buf += s.recv(65536)
        except socket.timeout: pass
    s.close(); return out
W = f"/api/admin/v1/ai/webssh/servers/{SSH}/ws?cols=100&rows=30"
subprocess.run("apt-get remove -y -qq tmux >/dev/null 2>&1", shell=True)
o = ws(W + "&tmuxSession=nlx-e2e", ["echo A-$((40+2))\n"]); check("没装 tmux：照样能用，并告诉页面缺 tmux", '"mode":"direct"' in o and '"tmuxAvailable":false' in o and "A-42" in o, o[-600:])
r = req("POST", f"/api/admin/v1/ai/webssh/servers/{SSH}/tmux/install", {}); check("一键安装 tmux", r.get("success") and "tmux" in S(r.get("data")), r)
r = req("POST", f"/api/admin/v1/ai/webssh/servers/{SSH}/tmux/install", {}); check("已经装过：直接返回位置", r.get("success") and "tmux" in S(r.get("data")), r)
o = ws(W + "&tmuxSession=nlx-e2e", ["KEEP=留下来-$((40+3))\n", "echo $KEEP\n"]); check("在 tmux 里打开", '"mode":"tmux"' in o and "留下来-43" in o, o[-600:])
time.sleep(1); o = ws(W + "&tmuxSession=nlx-e2e", ["echo 又见-$KEEP\n"]); check("断开再连：还是原来的会话", '"mode":"tmux"' in o and "又见-留下来-43" in o, o[-600:])
o = ws(W + "&tmuxSession=" + q("x; touch /tmp/nlx-rare/坏"), ["echo B-$((40+4))\n"]); check("会话名里夹命令：不执行", not os.path.exists(D + "/坏") and '"mode":"direct"' in o, o[-300:])
subprocess.run("tmux kill-session -t nlx-e2e 2>/dev/null", shell=True)

print("== 6 主机指纹、已存密码", flush=True)
ex = lambda: req("POST", "/api/admin/v1/ai/webssh/execute", {"sid": SSH, "command": "echo 通了"})
check("换指纹前能连", "通了" in S(ex()), ex())
os.kill(int(open(D + "/sshd/pid").read()), 15); time.sleep(.5); c = open(D + "/sshd/sshd_config").read(); open(D + "/sshd/sshd_config", "w").write(c.replace("/sshd/host\n", "/sshd/host2\n"))
subprocess.run(["/usr/sbin/sshd", "-f", D + "/sshd/sshd_config"]); time.sleep(1)
r = ex(); check("服务器指纹变了：拒绝连接并说明", "指纹" in S(r) and "通了" not in S(r), r)
r = req("DELETE", f"/api/admin/v1/servers/{SSH}/ssh-host-key"); r2 = ex(); check("确认换过机器、清掉旧指纹后能连", r.get("success") and "通了" in S(r2), (r, r2))
r = req("POST", f"/admin/servers/{PWN}/reveal-secret", {"field": "password"}); check("查看已存密码", (r.get("data") or {}).get("password") == "S3cret-值", r)
r = req("POST", f"/admin/servers/{PWN}/reveal-secret", {"field": "privateKey"}); check("不能这样看私钥", not r.get("success"), r)
check("查看密码写进审计日志", "ssh_secret_revealed" in S(req("GET", "/api/admin/audit/logs?pageSize=100")), "")

print("== 7 批量修改、删除前统计、时间线", flush=True)
day = time.strftime("%Y-%m-%d", time.gmtime(time.time() + 8 * 3600 + 50 * 86400))
BE = "/api/admin/v1/servers/actions/bulk-edit"
r = req("POST", BE, {"sids": [SSH, PWN], "patch": {"expireDate": day, "price": 12.5, "currency": "USD", "cycle": "yearly"}})
e = [x[0] for x in db("select expire_time from servers where sid in (?,?)", SSH, PWN)]
check("批量改到期日：是北京时间当天 23:59:59", len(set(e)) == 1 and time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime(e[0] + 8 * 3600)) == day + " 23:59:59", (r, e, day))
port = lambda sid: json.loads(db("select data from servers where sid=?", sid)[0][0])["ssh"].get("port")
r = req("POST", BE, {"sids": [SSH, PWN], "patch": {"sshPort": 2231}}); check("批量改 SSH 端口：用密钥的改了，存了密码的不改并说明", str(port(SSH)) == "2231" and str(port(PWN)) == "2230" and "密码" in S(r), (r, port(SSH), port(PWN)))
r = req("POST", BE, {"sids": [SSH], "patch": {"sshPort": 2230}}); check("改回来", str(port(SSH)) == "2230", r)
for bad in (0, 70000, 22.5):
    r = req("POST", BE, {"sids": [SSH], "patch": {"sshPort": bad}})
    check(f"批量改 SSH 端口：不接受 {bad}", str(port(SSH)) == "2230" and "端口" in S(r), (r, port(SSH)))
r = req("POST", f"/admin/servers/{A}/stats", {}); check("删除前统计：列出会一起删掉的数据", isinstance((r.get("data") or {}).get("impact"), list), r)
r = req("GET", "/api/admin/v1/dashboard/versions"); check("探针版本分布", (r.get("data") or {}).get("buckets"), r)
for g, res in (("range=7d", "event"), ("range=30d", "day"), ("range=90d", "day")):
    r = req("GET", "/api/admin/v1/dashboard/timeline?" + g); d = r.get("data") or {}; m = d.get("summary") or {}
    check(f"在线时间线：{g}，没掉过线的节点不列出来", d.get("lanes") == [] and d["resolution"] == res and m["totalHosts"] == 3 and m["abnormalHosts"] == 0 and m["currentOnlineHosts"] == 1, S(r)[:700])
r = req("GET", f"/api/admin/v1/dashboard/timeline?from={int(time.time()) - 20 * 86400}"); d = r.get("data") or {}
check("在线时间线：放大看某一段，没数据的节点也列出来", len(d.get("lanes") or []) == 3 and all(20 <= len(x["days"]) <= 21 for x in d["lanes"]), S(r)[:700])
r = req("GET", f"/api/admin/v1/notification/alert-events?sid={A}&from={int(time.time() * 1000) - 86400000}"); check("网络质量弹框里的告警标记", r.get("success") and isinstance(r.get("data"), list), r)

print("== 8 图片素材", flush=True)
png = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")
def up(name, data):
    bd = "----nlx"; body = (f'--{bd}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\nContent-Type: image/png\r\n\r\n').encode() + data + f"\r\n--{bd}--\r\n".encode()
    return req("POST", "/api/admin/public-files/upload", data=body, ctype="multipart/form-data; boundary=" + bd)
r = up("我的 LOGO.png", png); u = (r.get("data") or {}).get("url", ""); check("上传图片", r.get("success") and u, r)
c, h, b = raw("GET", u, guest=True) if u else (0, {}, b""); check("访客能看到，内容一致", c == 200 and b == png and h.get("Content-Type") == "image/png", (c, h))
r = up("我的 LOGO.png", png); check("同名不覆盖", "同名" in S(r), r)
r = up("a.php", png); check("不收别的类型", not r.get("success"), r)
r = up("空.png", b""); check("不收空文件", not r.get("success"), r)
r = up("x.svg", b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'); c, h, b = raw("GET", (r.get("data") or {}).get("url", "/"), guest=True)
check("SVG 里的脚本不能执行", c == 200 and "sandbox" in h.get("Content-Security-Policy", ""), (c, h.get("Content-Security-Policy")))
r = req("POST", "/admin/setting", {"public_files_rate_limit.enabled": True, "public_files_rate_limit.per_minute": 2}); r2 = req("GET", "/api/admin/public-files/settings")
check("限速设置存住了", ((r2.get("data") or {}).get("rateLimit") or {}).get("perMinute") == 2, (r, r2))
cs = [raw("GET", u, guest=True)[0] for _ in range(6)]; check("超过次数的访客被拦", 429 in cs, cs)
check("管理员自己不受限", all(raw("GET", u)[0] == 200 for _ in range(4)))
r = req("POST", "/admin/setting", {"public_files_rate_limit.per_minute": 0}); check("不接受 0 次", "1–10000" in S(r), r)
r = req("DELETE", "/api/admin/public-files/" + q("我的 LOGO.png")); check("删除后访问不到", r.get("success") and raw("GET", u)[0] == 404, r)
r = req("POST", "/api/admin/security/csp-domains", {"enabled": True, "domains": ["https://cdn.example.com", "*.img.example.org"]}); h = raw("GET", "/", guest=True)[1].get("Content-Security-Policy", "")
check("允许的外部域名写进了安全头", "https://cdn.example.com" in h and "*.img.example.org" in h, (r, h[:200]))
r = req("POST", "/api/admin/security/csp-domains", {"enabled": True, "domains": ["javascript:alert(1)"]}); check("不收乱写的域名", not r.get("success"), r)
r = req("POST", "/api/admin/security/http-settings", {"forceHTTPS": True}); check("不是用 HTTPS 打开时不让强制 HTTPS", "HTTPS" in S(r) and not r.get("success"), r)

print("== 9 告警和定时任务的结果", flush=True)
has = lambda *k: [x for x in hooks() if all(t in S(x) for t in k)]
v = wait(lambda: has("组合条件达到告警线", "内存", "CPU", "硬盘"), 30); check("组合条件（全部满足）：写明每一项现在是多少", v, hooks()[-3:])
v = wait(lambda: has("自定义：", "连接数"), 10); check("组合条件（满足一项）：自定义内容里的明细有数", v, hooks()[-3:])
v = wait(lambda: has("带宽达到告警线"), 60); check("带宽规则：攒够一个时间窗口后判断", v, hooks()[-3:])
v = wait(lambda: has("组合条件告警升级"), 100 - (time.time() - T0)); check("组合条件升级通知：写明各项数值", v and "内存" in S(v) and "组合条件 0" not in S(v), v or hooks()[-3:])
v = wait(lambda: has("带宽仍在告警"), 150 - (time.time() - T0)); check("重复提醒", v, hooks()[-3:])
v = wait(lambda: has("带宽告警升级"), 180 - (time.time() - T0)); check("带宽升级通知", v, hooks()[-3:])
check("不满足的组合条件没有触发", not (req("GET", f"/api/admin/v1/notification/alert-rules/{R2}/runtime-targets").get("data") or {}).get("targets"), req("GET", f"/api/admin/v1/notification/alert-rules/{R2}/runtime-targets"))
r = req("GET", f"/api/admin/v1/notification/alert-rules/{R1}/runtime-targets"); check("「正在告警」弹窗里组合条件写已持续多久", "已持续" in S(r), r)
runs = lambda t: [x for x in (req("GET", "/api/admin/scheduled-tasks?runLimit=50").get("data") or {}).get("runs", []) if x.get("taskId") == t and x.get("triggerSource") == "schedule"]
v = wait(lambda: [x for x in runs(TS) if x["status"] == "completed"], 130); check("节点脚本自己到点跑了，结果是成功", v, runs(TS))
v = wait(lambda: [x for x in runs(TB) if x["status"] == "completed"], 130); check("数据库备份自己到点跑了", v, runs(TB))
d = req("GET", f"/api/admin/scheduled-tasks/runs/{runs(TS)[0]['id']}") if runs(TS) else {}; check("能看到脚本输出", "到点了-42" in S(d) or "到点了-42" in S(runs(TS)), S(d)[:300])
for t in (TS, TB): req("PATCH", f"/api/admin/scheduled-tasks/{t}", {"enabled": False})

if req("GET", "/api/system/capabilities")["data"]["database"]["type"] == "postgresql":  # 已经在用 PostgreSQL，没有要切换的
    print("== 10 切换数据库中途失败：不适用", flush=True)
else:
    print("== 10 切换数据库中途失败：继续用原来的库", flush=True)
    req("POST", "/api/admin/v1/auth/reauth", {"secret": PW})
    r = req("POST", "/admin/postgresql-config", {"enabled": True, "host": "127.0.0.1", "port": 5432, "database": "nlxrare", "username": "nlxrare", "password": "e2e-Pass-9"}); check("存 PostgreSQL 连接", r.get("status") in (1, True), r)
    r = req("POST", "/admin/database-switch", {"targetMode": "postgresql"})
    if "已开始" in S(r):
        v = wait(lambda: not (req("GET", "/admin/migration-progress").get("data") or {}).get("isSwitching", True) and req("GET", "/admin/migration-progress"), 60); check("没有建表权限：切换失败，写明原因", "失败" in S(v), v)
    else: check("没有建表权限：切换前就拦下，写明原因", "权限" in S(r) or "permission" in S(r), r)
    r = req("POST", "/admin/setting", {"site": {"name": "失败后还能存"}}); check("失败后照常能保存设置（没有停在「暂停写入」）", db("select v from settings where k='site'")[0][0].find("失败后还能存") >= 0, r)
    check("还在用原来的库", panel.poll() is None and "sqlite" in S(req("GET", "/api/system/capabilities")), "")

time.sleep(1); log = open(D + "/panel.log", errors="replace").read()
bad = [l for l in log.splitlines() if ("panic" in l or "level=ERROR" in l) and "数据库切换失败" not in l and "建表失败" not in l]
check("面板日志里没有崩溃和意外报错", not bad, "\n".join(bad[:5]))
agent.terminate(); panel.terminate()
print(f"结果：通过 {n[0]}，失败 {n[1]}")
PY
python3 $D/t.py
kill "$(cat $D/sshd/pid)" 2>/dev/null; pkill -f "$D/hook.py"; pkill -f "listen :18230"
su postgres -c "psql -q -c 'DROP DATABASE IF EXISTS nlxrare' -c 'DROP ROLE IF EXISTS nlxrare'" >/dev/null 2>&1
rm -rf $D
