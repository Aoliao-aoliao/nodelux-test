"""测试共用：起面板、登录、调接口、接真探针、数通过和失败。"""
import glob, http.cookiejar, json, os, re, shutil, signal, subprocess, sys, time, urllib.error, urllib.parse, urllib.request

EXE = os.environ.get("PANEL", "/opt/nodelux/nodelux-panel")
AGENT = "/opt/nodelux/data/agents/nodelux-agent-linux-amd64"
PW = "Test-Pass-123"
n = [0, 0]


def check(name, cond, info=""):
    n[0 if cond else 1] += 1
    print(("  PASS " if cond else "  FAIL ") + name + ("" if cond else " :: " + str(info)[:900]), flush=True)
    return bool(cond)


def note(*a):
    print("  --", *a, flush=True)


def done():
    print(f"结果：通过 {n[0]}，失败 {n[1]}", flush=True)
    sys.exit(1 if n[1] else 0)


def sh(cmd, timeout=300, **kw):
    r = subprocess.run(cmd, shell=isinstance(cmd, str), capture_output=True, text=True, timeout=timeout, errors="replace", **kw)
    return (r.stdout + r.stderr).strip()


def oldver(ver, out):
    """取已发布的旧版本（见 scripts/check/oldver.py），返回面板程序的位置，没取到返回空。"""
    note("取旧版本：", sh(["python3", os.path.dirname(os.path.abspath(__file__)) + "/../../oldver.py", ver, out], 600)[-300:])
    f = out + "/nodelux-panel"
    return f if os.path.exists(f) else ""


def wait(f, sec=60, step=0.5):
    """等到 f() 为真，返回它的值；超时返回 None。"""
    end = time.time() + sec
    while time.time() < end:
        try:
            v = f()
        except Exception:
            v = None
        if v:
            return v
        time.sleep(step)
    return None


class Panel:
    """一个独立的面板进程。loop=True 时退出后自动再拉起（和 systemd / Docker 一样）。"""

    def __init__(s, port, data, base=None, env=None, exe=None, listen=None):
        s.port, s.data, s.b = port, data, base or f"http://127.0.0.1:{port}"
        s.local = f"http://127.0.0.1:{port}"
        s.env, s.exe, s.listen = env or {}, exe or EXE, listen or f"127.0.0.1:{port}"
        s.p, s.log, s.hdr = None, data.rstrip("/") + ".log", {}
        s.pre = []  # 启动命令前面加的东西，比如换一个网络命名空间
        os.makedirs(data, exist_ok=True)
        s.jar()

    def jar(s):
        import ssl
        ctx = ssl.create_default_context()
        ctx.check_hostname, ctx.verify_mode = False, ssl.CERT_NONE
        s.cj = http.cookiejar.CookieJar()
        s.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(s.cj), urllib.request.HTTPSHandler(context=ctx))
        s.csrf = ""

    def start(s, sec=60, loop=False):
        cmd = [*s.pre, s.exe, "serve", "--listen", s.listen, "--data", s.data]
        if loop:
            q = " ".join(cmd)
            cmd = ["bash", "-c", f"while [ ! -f {s.data}.stop ]; do {q}; echo \"面板退出，代码 $?\"; sleep 1; done"]
            if os.path.exists(s.data + ".stop"):
                os.remove(s.data + ".stop")
        s.loop = loop
        s.p = subprocess.Popen(cmd, stdout=open(s.log, "a"), stderr=subprocess.STDOUT, env={**os.environ, **s.env}, start_new_session=True)
        return s.healthy(sec)

    def healthy(s, sec=60):
        return bool(wait(lambda: b"ok" in urllib.request.urlopen(s.local + "/health", timeout=2).read(), sec))

    def stop(s):
        if not s.p:
            return
        if s.loop:
            open(s.data + ".stop", "w").close()
        try:
            os.killpg(s.p.pid, signal.SIGTERM)
            s.p.wait(40)
        except (ProcessLookupError, subprocess.TimeoutExpired):
            pass
        s.p = None

    def raw(s, m, path, body=None, raw=None, ctype="application/json", timeout=60, headers=None, base=None):
        """返回 (状态码, 内容, 响应头)；连不上时状态码为 0。"""
        data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
        h = {"X-CSRF-Token": s.csrf, **s.hdr, **(headers or {})}
        if data is not None:
            h["Content-Type"] = ctype
        r = urllib.request.Request((base or s.b) + path, data=data, method=m, headers=h)
        try:
            with s.op.open(r, timeout=timeout) as x:
                return x.status, x.read(), dict(x.headers)
        except urllib.error.HTTPError as e:
            return e.code, e.read(), dict(e.headers)
        except Exception as e:
            return 0, str(e).encode(), {}

    def req(s, m, path, body=None, **kw):
        c, t, _ = s.raw(m, path, body, **kw)
        t = t.decode("utf-8", "replace")
        try:
            v = json.loads(t)
            if isinstance(v, dict) and isinstance(v.get("data"), str):  # 出错时 data 是一句话，统一放到 message 里
                v = {**v, "message": v.get("message") or v["data"], "data": None}
            return v if isinstance(v, dict) else {"_list": v}
        except ValueError:
            return {"_code": c, "_raw": t}

    def get(s, path, **kw):
        return s.req("GET", path, **kw)

    def post(s, path, body=None, **kw):
        return s.req("POST", path, body if body is not None else {}, **kw)

    def token(s):
        m = re.search(rb'"csrfToken":"([0-9a-f]{64})"', s.raw("GET", "/admin/servers")[1])
        s.csrf = m.group(1).decode() if m else ""
        return bool(s.csrf)

    def code(s):
        o = subprocess.run([s.exe, "login", "--data", s.data], capture_output=True, text=True, env={**os.environ, **s.env}).stdout
        m = re.search(r"[A-Z0-9]{4}-[A-Z0-9]{4}", o)
        return m.group(0) if m else ""

    def first(s, pw=PW):
        s.post("/login/first-code", {"code": s.code()})
        s.token()
        s.post("/admin/change-password", {"newPassword": pw})
        ok = s.login(pw)
        s.post("/api/admin/v1/auth/second-factor/reminder/actions/snooze", {})
        return ok

    def login(s, pw=PW):
        s.jar()
        s.post("/login", {"originalPassword": pw})
        return s.token()

    def reauth(s, pw=PW):
        return s.post("/api/admin/v1/auth/reauth", {"secret": pw})

    def add(s, name, **kw):
        r = s.post("/admin/servers/add", {"name": name, "status": 1, **kw})
        m = re.search(r'"sid": "([a-z0-9]+)"', json.dumps(r))
        return m.group(1) if m else ""

    def enroll(s, **kw):
        return (s.post("/api/admin/v1/node-enrollments", {"validityMinutes": 60, **kw}).get("data") or {}).get("token", "")

    def agent(s, conf, base=None, extra=()):
        """接一个真探针，返回节点编号。"""
        os.makedirs(s.data + "/agents", exist_ok=True)
        if not os.path.exists(s.data + "/agents/nodelux-agent-linux-amd64"):
            shutil.copy(AGENT, s.data + "/agents/")
        out = sh([AGENT, "register", "--panel", base or s.b, "--key", s.enroll(), "--config", conf, *extra])
        if not os.path.exists(conf):
            note("探针注册失败：", out[-400:])
            return ""
        sid = json.load(open(conf)).get("sid", "")
        s.ap = subprocess.Popen(["bash", "-c", f"while :; do {AGENT} run --config {conf}; sleep 1; done"], stdout=open(conf + ".log", "a"), stderr=subprocess.STDOUT, start_new_session=True)
        return sid

    def online(s, sid, sec=45):
        def f():
            v = (s.get("/api/allnode_status").get("data") or {}).get(sid) or {}
            st = v.get("stat")
            return isinstance(st, dict) and st.get("cpu") is not None and not st.get("offline")
        return bool(wait(f, sec, 1))

    def job(s, path, sec=120):
        """等任务结束，返回最后一次的结果。"""
        v = {}

        def f():
            nonlocal v
            v = s.get(path)
            t = json.dumps(v)
            return '"completed"' in t or '"failed"' in t
        wait(f, sec)
        return v

    def backup(s):
        """立即备份，返回 (任务结果, 备份文件名)。"""
        r = s.post("/api/admin/database-backups")
        v = s.job("/api/admin/database-backups/jobs/" + (r.get("data") or {}).get("jobId", ""))
        d = v.get("data") or {}
        return d, (d.get("backup") or {}).get("name", "")

    def restore(s, blob=None, name="", pw=PW, chunk=8 << 20):
        """上传（或选已有的）备份恢复，等面板重启好；返回最后的状态。"""
        s.reauth(pw)
        if blob is not None:
            up = s.post("/admin/db/restore/upload/init", {"filename": "x.db.gz", "size": len(blob)})
            uid, chunk = up.get("uploadId", ""), up.get("chunkSize") or chunk
            for i in range(0, max(1, len(blob)), chunk):
                r = s.req("POST", f"/admin/db/restore/upload/chunk?uploadId={uid}&index={i // chunk}", raw=blob[i:i + chunk], ctype="application/octet-stream")
                if not r.get("success"):
                    return {"stage": "upload", **r}
            j = s.post("/admin/db/restore/from-backup", {"source": "upload", "uploadId": uid})
        else:
            j = s.post("/admin/db/restore/from-backup", {"source": "backup", "name": name})
        v = {}

        def f():
            nonlocal v
            v = s.get(f"/admin/db/restore/from-backup/{j.get('jobId', '')}")
            return "probeCode" in json.dumps(v) or "failed" in json.dumps(v)
        wait(f, 120)
        code = ((v.get("preview") or (v.get("data") or {}).get("preview") or {})).get("probeCode", "")
        if not code:
            return {"stage": "preview", **v}
        rid, bd = os.urandom(6).hex(), "nlxe2e"
        body = "".join(f'--{bd}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{x}\r\n' for k, x in {"probeCode": code, "confirm": "继续", "restoreId": rid}.items()) + f"--{bd}--\r\n"
        r = s.req("POST", "/admin/db/restore", raw=body.encode(), ctype="multipart/form-data; boundary=" + bd)
        if r.get("success") is not True:
            return {"stage": "start", **r}
        st = {}

        def g():
            nonlocal st
            st = s.get("/api/db/restore-status?restoreId=" + rid, timeout=3)
            return st.get("restarted") or st.get("status") == "failed"
        wait(g, 180)
        s.healthy()
        return st

    def errors(s):
        t = open(s.log, errors="replace").read()
        return [x for x in t.splitlines() if "level=ERROR" in x or "panic" in x or "level=ERR" in x]

    def tail(s, k=1500):
        return open(s.log, errors="replace").read()[-k:]
