#!/usr/bin/env bash
# 经 SSH 在不同系统上执行命令：输出和退出码对不对；超时、取消后，节点上的进程是不是真的停了，提示和实际一不一致。
# 节点用 Docker 容器：CentOS 7（老 OpenSSH）、Debian（fish 登录 shell、普通用户）、Alpine（没有 bash）、OpenWrt（dropbear，没有 bash）。
set -u
D=/tmp/nlx-stop; B=http://127.0.0.1:18210
pkill -f "listen :18210" 2>/dev/null; for c in centos debian alpine openwrt; do docker rm -f nlxs-$c >/dev/null 2>&1; done
rm -rf $D; mkdir -p $D/data/agents; cp /opt/nodelux/data/agents/* $D/data/agents/; chmod 700 $D
ssh-keygen -q -t ed25519 -N '' -f $D/id; PUBK=$(cat $D/id.pub)
run(){ docker run -d --name nlxs-$1 -p 127.0.0.1:$2:22 -e K="$PUBK" "${@:4}" "$3" sh -c "$(cat)" >/dev/null || echo "容器 $1 起不来"; }
KEYS='put(){ mkdir -p $1/.ssh; echo "$K" > $1/.ssh/authorized_keys; chmod 700 $1/.ssh; chmod 600 $1/.ssh/authorized_keys; }; '
run centos 2411 centos:7 <<<"$KEYS"'sed -i "s/^mirrorlist/#mirrorlist/; s|^#baseurl=http://mirror.centos.org|baseurl=http://vault.centos.org|" /etc/yum.repos.d/*.repo; yum install -y -q openssh-server >/dev/null 2>&1; put /root; ssh-keygen -A; exec /usr/sbin/sshd -D -e'
run debian 2412 debian:12 <<<"$KEYS"'apt-get update -qq; apt-get install -y -qq openssh-server fish sudo procps >/dev/null 2>&1; useradd -m -s /usr/bin/fish fishy; useradd -m -s /bin/bash plain; echo "fishy ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/fishy; for u in fishy plain; do put /home/$u; chown -R $u /home/$u; done; put /root; mkdir -p /run/sshd; exec /usr/sbin/sshd -D -e'
run alpine 2413 alpine:3 <<<"$KEYS"'apk add -q openssh; put /root; ssh-keygen -A; sed -i "s/^root:[^:]*:/root:*:/" /etc/shadow; exec /usr/sbin/sshd -D -e'
run openwrt 2414 openwrt/rootfs:x86-64 <<<'mkdir -p /var/lock /var/run /etc/dropbear; echo "$K" > /etc/dropbear/authorized_keys; chmod 600 /etc/dropbear/authorized_keys; exec /usr/sbin/dropbear -F -E -R -p 22'
/opt/nodelux/nodelux-panel serve --listen :18210 --data $D/data > $D/panel.log 2>&1 &
cat > $D/t.py <<'PY'
import http.cookiejar, json, re, socket, subprocess, time, urllib.error, urllib.request
D, B = "/tmp/nlx-stop", "http://127.0.0.1:18210"; n = [0, 0]
def check(name, cond, info=""):
    n[0 if cond else 1] += 1; print(("  PASS " if cond else "  FAIL ") + name + ("" if cond else " :: " + str(info)[:500]), flush=True)
op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())); H = {"Content-Type": "application/json"}
def req(m, path, body=None, h=None):
    r = urllib.request.Request(B + path, data=None if body is None else json.dumps(body).encode(), method=m, headers={**H, **(h or {})})
    try: t = op.open(r, timeout=120).read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e: t = e.read().decode("utf-8", "replace")
    try: return json.loads(t)
    except ValueError: return {"_raw": t}
for _ in range(60):
    try: urllib.request.urlopen(B + "/health", timeout=2); break
    except Exception: time.sleep(.5)
code = re.search(r"[A-Z0-9]{4}-[A-Z0-9]{4}", subprocess.run(["/opt/nodelux/nodelux-panel", "login", "--data", D + "/data"], capture_output=True, text=True).stdout).group(0)
def token(): H["X-CSRF-Token"] = re.search(r'"csrfToken":"([0-9a-f]{64})"', json.dumps(req("GET", "/admin/servers")).replace("\\", "").replace(" ", "")).group(1)
req("POST", "/login/first-code", {"code": code}); token(); req("POST", "/admin/change-password", {"newPassword": "Test-Pass-123"}); H.pop("X-CSRF-Token"); req("POST", "/login", {"originalPassword": "Test-Pass-123"}); token()
req("POST", "/api/admin/v1/auth/reauth", {"secret": "Test-Pass-123"})
TK = req("POST", "/api/admin/v1/mcp/tokens", {"name": "t"})["data"]["token"]; req("PUT", "/api/admin/v1/mcp/settings", {"enabled": True})
def call(tool, args):
    v = req("POST", "/mcp", {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": tool, "arguments": args}}, {"Authorization": "Bearer " + TK})
    try: t = v["result"]["content"][0]["text"]
    except Exception: return {"_err": v}
    try: r = json.loads(t)
    except ValueError: return {"_text": t, "isError": v["result"].get("isError")}
    return r["results"][0] if isinstance(r, dict) and r.get("results") else r
def ps(c, mark): return subprocess.run(["docker", "exec", "nlxs-" + c, "sh", "-c", "cat /proc/[0-9]*/cmdline 2>/dev/null | tr '\\0' ' ' | grep -o '[s]leep %s'" % mark], capture_output=True, text=True).stdout.count("sleep")
# dropbear 不给命令单独的进程组，面板确认不了时要如实说"没能确认"；其余系统停下了就要明说
def says(t, left, c): return ("已停止运行" in t and left == 0) or ("没能确认" in t and (left > 0 or c == "openwrt"))
key = open(D + "/id").read()
print("== 0 等容器里的 SSH 就绪", flush=True)
def ready(port):
    for _ in range(150):
        try:
            s = socket.create_connection(("127.0.0.1", port), 3); s.settimeout(3); ok = s.recv(4) == b"SSH-"; s.close()
            if ok: return True
        except OSError: pass
        time.sleep(2)
    return False
N = [("centos", 2411, "root", "CentOS 7"), ("debian", 2412, "root", "Debian root"), ("debian", 2412, "plain", "Debian 普通用户"), ("debian", 2412, "fishy", "Debian fish"), ("alpine", 2413, "root", "Alpine"), ("openwrt", 2414, "root", "OpenWrt")]
mark = 7100
for c, port, user, name in N:
    print(f"== {name}", flush=True)
    if not ready(port): check("SSH 能连上", False, subprocess.run(["docker", "logs", "--tail", "5", "nlxs-" + c], capture_output=True, text=True)); continue
    r = req("POST", "/admin/servers/add", {"name": name, "status": 1, "data": {"ssh": {"host": "127.0.0.1", "port": str(port), "username": user, "privateKey": key}}})
    m = re.search(r'"sid": "([a-z0-9]+)"', json.dumps(r)); sid = m.group(1) if m else ""
    # 多行、单双引号、反斜杠、中文、读标准输入的命令（不能把后面的脚本吃掉）
    s = "a='单 \"双\" \\back'\nread x\ncat > /dev/null\nprintf '%s|%s\\n' \"$a\" \"$x\"\necho err >&2\nid -un\nexit 5\n"
    v = call("run_command", {"sid": sid, "command": s}); t = json.dumps(v, ensure_ascii=False)
    check("多行脚本的输出原样返回", '单 "双" \\back|' in str(v.get("output", "")) and "err" in str(v.get("output", "")) and user in str(v.get("output", "")), t)
    check("退出码如实返回", v.get("exitCode") == 5, t); check("输出里没有多出别的内容", "NLX_" not in t, t)
    mark += 1; t0 = time.time(); v = call("run_command", {"sid": sid, "command": f"echo begin; sh -c 'sleep {mark}; echo no'; echo never", "timeoutMs": 4000}); t = json.dumps(v, ensure_ascii=False)
    left = ps(c, mark); check("超时：进程真的停了", left == 0, f"还剩 {left} 个 {t}")
    check("超时：没停下就不能说已停止", "超时" in t and says(t, left, c), t); check("超时：留着已有的输出，30 秒内返回", "begin" in t and "never" not in t and time.time() - t0 < 30, t)
    mark += 1; v = call("run_command", {"sid": sid, "command": f"echo begin; sleep {mark}; echo never"}); t = json.dumps(v, ensure_ascii=False); j = re.search(r"cmd_[0-9a-f]{16}", t)
    if check("长命令转到后台，进程在跑", bool(j) and ps(c, mark) > 0, t) or not j: continue
    call("cancel_command", {"jobId": j.group(0)}); w = {}
    for _ in range(25):
        w = call("command_output", {"jobId": j.group(0)})
        if w.get("status") != "running": break
        time.sleep(1)
    t = json.dumps(w, ensure_ascii=False); left = ps(c, mark); check("取消：进程真的停了", left == 0, f"还剩 {left} 个 {t}"); check("取消：状态正确，没停下就不能说已停止", w.get("status") == "cancelled" and says(t, left, c), t)
    if user == "root" and c in ("alpine", "openwrt"):
        r = req("POST", f"/admin/servers/{sid}/probe-install-ssh", {}); t = json.dumps(r, ensure_ascii=False); check("一键安装：没有 bash 时说清楚怎么办", "没有 bash" in t and "bash" in t, t)
    mark += 1; v = call("run_command", {"sid": sid, "command": f"sleep {mark} & echo bg-ok"}); check("留了后台进程照样算成功", v.get("exitCode") == 0 and "bg-ok" in str(v.get("output")), v)
bad = [l for l in open(D + "/panel.log", errors="replace") if "level=ERROR" in l or "panic" in l]; check("面板日志没有报错", not bad, bad[:3])
print(f"结果：通过 {n[0]}，失败 {n[1]}")
PY
python3 $D/t.py
pkill -f "listen :18210" 2>/dev/null; for c in centos debian alpine openwrt; do docker rm -f nlxs-$c >/dev/null 2>&1; done; rm -rf $D
