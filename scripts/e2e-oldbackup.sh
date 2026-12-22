#!/usr/bin/env bash
# 老版本的数据能不能接着用：先用已发布的 v0.1.2 面板和当时的探针攒一份真实数据、做一份备份，然后分别
#   1 直接换成新版程序继续跑；2 把备份恢复到新装的新版（SQLite）；3 恢复到用 PostgreSQL 的新版。
set -u
D=/tmp/nlx-old; OLD=0.1.2
pkill -f "listen :1820[0-9]" 2>/dev/null; pkill -f "$D/agent run" 2>/dev/null; sleep 1
rm -rf $D; mkdir -p $D/oldbin
U=https://github.com/Aoliao-aoliao/nodelux/releases/download/v$OLD
curl -fsSL --retry 3 $U/nodelux-$OLD-linux-amd64.tar.gz | tar xz -C $D/oldbin && curl -fsSL --retry 3 -o $D/agent $U/nodelux-agent-linux-amd64 && chmod +x $D/agent || { echo "下载旧版本失败"; exit 1; }
systemctl start postgresql
su postgres -c "psql -q -c 'DROP DATABASE IF EXISTS nlxold' -c 'DROP ROLE IF EXISTS nlxold' -c \"CREATE ROLE nlxold LOGIN PASSWORD 'e2e-Pass-9'\" -c 'CREATE DATABASE nlxold OWNER nlxold'" >/dev/null 2>&1
cat > $D/t.py <<'PY'
import glob, http.cookiejar, json, os, re, shutil, signal, sqlite3, subprocess, sys, time, urllib.error, urllib.request
D = "/tmp/nlx-old"; NEW = "/opt/nodelux/nodelux-panel"
OLD = [p for p in glob.glob(D + "/oldbin/**/nodelux-panel", recursive=True)][0]
n = [0, 0]
def check(name, cond, info=""):
    n[0 if cond else 1] += 1
    print(("  PASS " if cond else "  FAIL ") + name + ("" if cond else " :: " + str(info)[:600]), flush=True)
class Panel:
    def __init__(s, port, data):
        s.port, s.data, s.b, s.p = port, data, f"http://127.0.0.1:{port}", None
        s.log = f"{D}/panel-{port}.log"; s.jar(); os.makedirs(data, exist_ok=True)
    def jar(s): s.cj = http.cookiejar.CookieJar(); s.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(s.cj)); s.csrf = ""
    def start(s, exe):
        s.p = subprocess.Popen([exe, "serve", "--listen", f":{s.port}", "--data", s.data], stdout=open(s.log, "a"), stderr=subprocess.STDOUT)
        for _ in range(120):
            try:
                if b"ok" in urllib.request.urlopen(s.b + "/health", timeout=2).read(): return True
            except Exception: time.sleep(.5)
        print("  没起来：退出码", s.p.poll())  # 还活着就让它打印卡在哪里
        if s.p.poll() is None: s.p.send_signal(signal.SIGQUIT); time.sleep(3)
        t = open(s.log, errors="replace").read(); print("\n".join(l for l in t[-14000:].splitlines() if l.strip())[-9000:], flush=True)
        return False
    def stop(s): s.p.terminate(); s.p.wait(40)
    def req(s, m, path, body=None, raw=None, ctype="application/json"):
        data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
        r = urllib.request.Request(s.b + path, data=data, method=m, headers={"Content-Type": ctype, "X-CSRF-Token": s.csrf})
        try: t = s.op.open(r, timeout=60).read().decode("utf-8", "replace")
        except urllib.error.HTTPError as e: t = e.read().decode("utf-8", "replace")
        try: return json.loads(t)
        except ValueError: return {"_raw": t}
    def token(s):
        m = re.search(r'"csrfToken":"([0-9a-f]{64})"', json.dumps(s.req("GET", "/admin/servers")).replace("\\", "").replace(" ", "")); s.csrf = m.group(1) if m else ""
        return bool(s.csrf)
    def first(s, exe, pw):
        code = re.search(r"[A-Z0-9]{4}-[A-Z0-9]{4}", subprocess.run([exe, "login", "--data", s.data], capture_output=True, text=True).stdout).group(0)
        s.req("POST", "/login/first-code", {"code": code}); s.token()
        s.req("POST", "/admin/change-password", {"newPassword": pw})
        return s.login(pw)
    def login(s, pw): s.jar(); s.req("POST", "/login", {"originalPassword": pw}); return s.token()
    def reauth(s, pw): return s.req("POST", "/api/admin/v1/auth/reauth", {"secret": pw})
    def runs(s): return s.req("GET", "/api/admin/scheduled-tasks?runLimit=50").get("data") or {}
    def nodes(s):
        out = {}
        for sid in s.sids:
            v = s.req("GET", f"/api/admin/v1/servers/{sid}/detail"); out[sid] = v
        return out
    def errors(s):
        t = open(s.log, errors="replace").read()
        return [l for l in t.splitlines() if "level=ERROR" in l or "panic" in l or "level=ERR" in l]
def walk(v, keys, out):
    if isinstance(v, dict):
        for k, x in v.items():
            if k in keys and not isinstance(x, (dict, list)): out.setdefault(k, set()).add(str(x))
            walk(x, keys, out)
    elif isinstance(v, list):
        for x in v: walk(x, keys, out)
    return out
KEYS = {"name", "expire_time", "expireTime", "price", "currency", "cycle", "status", "notes", "region", "remark"}
def shape(p): return {sid: {k: sorted(x) for k, x in walk(v, KEYS, {}).items()} for sid, v in p.nodes().items()}
def servers_rows(path):
    c = sqlite3.connect(f"file:{path}?mode=ro", uri=True); c.row_factory = sqlite3.Row
    return {r["sid"]: dict(r) for r in c.execute("select * from servers")}
def count(path, t):
    try: return sqlite3.connect(f"file:{path}?mode=ro", uri=True).execute(f'select count(*) from "{t}"').fetchone()[0]
    except sqlite3.Error as e: return -1

print("== 1 用旧版攒数据", flush=True)
a = Panel(18200, D + "/a"); PW = "Old-Pass-123"
shutil.copytree("/opt/nodelux/data/agents", a.data + "/agents", dirs_exist_ok=True)
check("旧版面板启动", a.start(OLD), open(a.log).read()[-400:])
check("旧版登录", a.first(OLD, PW))
exp = int(time.time()) + 40 * 86400
a.sids = []
for i, x in enumerate([{"name": "旧节点-东京", "status": 1, "expire_time": exp, "price": 88, "currency": "CNY", "cycle": "monthly"},
                       {"name": "旧节点-私有", "status": 2, "expire_time": exp + 86400}, {"name": "旧节点-永久", "status": 1}]):
    r = a.req("POST", "/admin/servers/add", x); m = re.search(r'"sid": "([a-z0-9]+)"', json.dumps(r)); a.sids.append(m.group(1) if m else "")
check("旧版建了 3 台节点", all(a.sids), a.sids)
a.req("POST", "/admin/setting", {"site": {"name": "旧站点名"}})
tok = (a.req("POST", "/api/admin/v1/node-enrollments", {"validityMinutes": 30, "sid": a.sids[0], "targetSid": a.sids[0]}).get("data") or {}).get("token", "")
print("   ", subprocess.run([D + "/agent", "register", "--panel", a.b, "--key", tok, "--config", D + "/agent.json", "--allow-exec"], capture_output=True, text=True).stdout.strip()[:200])
AG = json.load(open(D + "/agent.json")).get("sid") if os.path.exists(D + "/agent.json") else ""
if AG and AG not in a.sids: a.sids.append(AG)
subprocess.Popen([D + "/agent", "run", "--config", D + "/agent.json"], stdout=open(D + "/agent.log", "a"), stderr=subprocess.STDOUT)
def online(p):
    for _ in range(45):
        v = (p.req("GET", "/api/allnode_status").get("data") or {}).get(AG) or {}
        if ((v.get("stat") or {}) if isinstance(v.get("stat"), dict) else {}).get("cpu") is not None: return True
        time.sleep(1)
    return False
check("当时的探针（0.3.5）接上旧版", online(a), open(D + "/agent.log").read()[-300:]); time.sleep(8)
def task(p, name, script):
    r = p.req("POST", "/api/admin/scheduled-tasks", {"type": "agent_script", "name": name, "enabled": False, "cronExpr": "0 3 * * *", "params": {"sid": AG, "script": script, "timeoutSec": 20}})
    tid = (r.get("data") or {}).get("id", ""); j = (p.req("POST", f"/api/admin/scheduled-tasks/{tid}/run-now").get("data") or {}).get("jobId", "")
    for _ in range(40):
        v = p.req("GET", f"/api/admin/scheduled-tasks/jobs/{j}").get("data") or {}
        if v.get("status") in ("completed", "failed"): break
        time.sleep(1)
    return json.dumps(v, ensure_ascii=False)
v = task(a, "旧任务", "echo old-run-$((6*7))"); check("旧版跑过一次定时脚本", "old-run-42" in v, v)
time.sleep(65)  # 攒一分钟以上的指标和流量
r = a.req("POST", "/api/admin/database-backups"); j = (r.get("data") or {}).get("jobId", "")
for _ in range(30):
    if "completed" in json.dumps(a.req("GET", f"/api/admin/database-backups/jobs/{j}")): break
    time.sleep(1)
bk = sorted(glob.glob(a.data + "/backups/nodelux-*.db.gz")); check("旧版做了一份备份", bool(bk), r)
shutil.copy(bk[-1], D + "/old.db.gz")
was = shape(a); a.stop()
db = a.data + "/nodelux.db"; rows0 = servers_rows(db)
tabs = [r[0] for r in sqlite3.connect(f"file:{db}?mode=ro", uri=True).execute("select name from sqlite_master where type='table' and name not like 'sqlite_%'")]
cnt0 = {t: count(db, t) for t in tabs}

print("== 2 直接换成新版程序", flush=True)
links = lambda: open(a.log).read().count('msg="agent online"')  # 首页会先显示重启前的数据，要看日志才知道探针真的连上了
n0 = links()
check("新版用旧数据启动", a.start(NEW), open(a.log).read()[-600:])
a.csrf = ""; check("原来登录着的不用重新登录", a.token())
now = shape(a); check("节点资料一项不差", all(now[s] == was[s] for s in was), {s: (was[s], now[s]) for s in was if was[s] != now.get(s)})
r1 = a.runs(); run = [x for x in r1.get("runs", []) if x.get("taskName") == "旧任务"]
check("旧的执行记录还在", len(run) == 1, json.dumps(r1, ensure_ascii=False)[:500])
if run:
    d = json.dumps(a.req("GET", f"/api/admin/scheduled-tasks/runs/{run[0]['id']}"), ensure_ascii=False); check("展开能看到当时的输出", "old-run-42" in d, d)
for _ in range(90):
    if links() > n0: break
    time.sleep(1)
time.sleep(8)
check("旧探针自动连回来", links() > n0 and online(a), open(D + "/agent.log").read()[-400:])
v = task(a, "新任务", "read x; echo new-run-$((6*7))-$x-end; exit 3"); check("旧探针在新版上照样能跑脚本，退出码如实返回", "new-run-42--end" in v and '"exitCode": 3' in v, v)
time.sleep(20); a.stop()
# 执行记录从 settings 的 sched.runs 搬到了 sched_runs 表，settings 正好少这一行
moved = lambda t: 1 if t == "settings" and count(db, "sched_runs") >= 2 else 0
less = {t: (cnt0[t], count(db, t)) for t in tabs if t not in ("sessions",) and count(db, t) < cnt0[t] - moved(t)}
check("没有哪张表的数据变少", not less, less)
rows1 = servers_rows(db); same = ("name", "status", "expire_time", "weight", "group_id")
check("节点表原有的列没被改动", all(rows1[s][k] == rows0[s][k] for s in rows0 for k in same if k in rows0[s] and k in rows1.get(s, {})) and set(rows0) <= set(rows1), "")
a.start(NEW); a.token(); r1 = a.runs().get("runs", []); check("再重启一次，执行记录没有重复", len([x for x in r1 if x.get("taskName") == "旧任务"]) == 1, len(r1))
check("新版日志没有报错", not a.errors(), a.errors()[:4]); a.stop()
subprocess.run(["pkill", "-f", D + "/agent run"])

def restore(p, pw):
    blob = open(D + "/old.db.gz", "rb").read(); p.reauth(pw)
    up = p.req("POST", "/admin/db/restore/upload/init", {"filename": "old.db.gz", "size": len(blob)}); uid = up.get("uploadId", "")
    p.req("POST", f"/admin/db/restore/upload/chunk?uploadId={uid}&index=0", raw=blob, ctype="application/octet-stream")
    j = p.req("POST", "/admin/db/restore/from-backup", {"source": "upload", "uploadId": uid}); v = {}
    for _ in range(40):
        v = p.req("GET", f"/admin/db/restore/from-backup/{j.get('jobId', '')}")
        if "probeCode" in json.dumps(v) or "failed" in json.dumps(v): break
        time.sleep(.5)
    code = ((v.get("preview") or (v.get("data") or {}).get("preview") or {})).get("probeCode", ""); check("旧备份通过预检", bool(code), v)
    B = "nlxe2e"; body = "".join(f'--{B}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{x}\r\n' for k, x in {"probeCode": code, "confirm": "继续", "restoreId": os.urandom(12).hex()}.items()) + f"--{B}--\r\n"
    r = p.req("POST", "/admin/db/restore", raw=body.encode(), ctype="multipart/form-data; boundary=" + B); check("开始恢复", r.get("success") is True, r)
    try: p.p.wait(60)
    except subprocess.TimeoutExpired: check("恢复后退出等待重启", False)
    old_cookie = p.csrf; check("恢复后能启动", p.start(NEW), open(p.log).read()[-600:])
    p.csrf = ""; check("恢复前的登录已作废", not p.token())
    check("恢复前的新密码不能再用", not p.login("New-Pass-456")); check("用旧密码能登录", p.login(PW))
    p.sids = list(was); now = shape(p); check("节点资料和旧面板一样", all(now[s] == was[s] for s in was), {s: (was[s], now[s]) for s in was if was[s] != now.get(s)})
    run = [x for x in p.runs().get("runs", []) if x.get("taskName") == "旧任务"]; check("执行记录也恢复了", len(run) == 1, p.runs())
    if run: d = json.dumps(p.req("GET", f"/api/admin/scheduled-tasks/runs/{run[0]['id']}"), ensure_ascii=False); check("展开能看到当时的输出", "old-run-42" in d, d)
    r = p.req("POST", f"/admin/servers/{p.sids[0]}/edit", {"name": "改过的名字", "status": 1}); check("恢复后能正常修改保存", "改过的名字" in json.dumps(p.req("GET", f"/api/admin/v1/servers/{p.sids[0]}/detail"), ensure_ascii=False), r)
    check("日志没有报错", not p.errors(), p.errors()[:4])

print("== 3 旧备份恢复到新装的新版（SQLite）", flush=True)
b = Panel(18201, D + "/b"); check("新装的新版启动", b.start(NEW)); check("登录", b.first(NEW, "New-Pass-456")); restore(b, "New-Pass-456"); b.stop()

print("== 4 旧备份恢复到用 PostgreSQL 的新版", flush=True)
c = Panel(18202, D + "/c"); c.start(NEW); c.first(NEW, "New-Pass-456"); c.reauth("New-Pass-456")
r = c.req("POST", "/admin/postgresql-config", {"enabled": True, "host": "127.0.0.1", "port": 5432, "database": "nlxold", "username": "nlxold", "password": "e2e-Pass-9"}); check("保存 PostgreSQL 连接", "已保存连接信息" in json.dumps(r, ensure_ascii=False), r)
r = c.req("POST", "/admin/database-switch", {"targetMode": "postgresql"}); check("开始切换", "已开始" in json.dumps(r, ensure_ascii=False), r)
try: c.p.wait(90)
except subprocess.TimeoutExpired: pass
check("切换后启动", c.start(NEW), open(c.log).read()[-600:]); c.csrf = ""
if not c.token(): c.login("New-Pass-456")
r = c.req("GET", "/admin/postgresql-status"); check("已经在用 PostgreSQL", (r.get("data") or {}).get("currentMode") == "postgresql", r)
restore(c, "New-Pass-456")
r = c.req("GET", "/admin/postgresql-status"); check("恢复后仍然用 PostgreSQL", (r.get("data") or {}).get("currentMode") == "postgresql", r); c.stop()
print(f"结果：通过 {n[0]}，失败 {n[1]}")
PY
python3 $D/t.py
pkill -f "listen :1820[0-9]" 2>/dev/null; pkill -f "$D/agent run" 2>/dev/null; true
