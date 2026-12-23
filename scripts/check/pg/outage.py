#!/usr/bin/env python3
"""PostgreSQL 出状况时面板怎么表现、恢复后能不能自己好：
重启、停掉几分钟、停着时面板重启、改密码、连接数占满、网络不通、空闲断开、表被锁、磁盘写满（lite 是 SQLite 的）、切换数据库到一半数据库没了；
oldver 是已发布的旧版自己切换过数据库的，换成新版能不能照常启动。
用法（root）：outage.py <PostgreSQL 版本> [只跑哪几节，逗号分开]"""
import glob, http.server, json, os, re, signal, sqlite3, subprocess, sys, threading, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)) + "/lib")
import pgdb, websocket
from ws import Term
from panel import Panel, check, done, note, sh, wait, PW

V = sys.argv[1] if len(sys.argv) > 1 else "16"
ONLY = set(sys.argv[2].split(",")) if len(sys.argv) > 2 and sys.argv[2] else set()
W = "/tmp/nlx-out"
sh(f"pkill -f 'listen 127.0.0.1:1850'; rm -rf {W}")
os.makedirs(W)
pg = lambda act, c="main", x="": sh(f"pg_ctlcluster {V} {c} {act} {x}", timeout=120)
su = lambda q, port=5432: sh(["su", "postgres", "-c", f"psql -p {port} -tAc \"{q}\""], timeout=60)
on = lambda k: not ONLY or k in ONLY
pgdb.newdb("outdb")
p = Panel(18500, W + "/p")
pgdb.use(W + "/p", "outdb")
check("面板启动", p.start(loop=True), p.tail())
check("登录", p.first())
SID = p.agent(W + "/agent.json", extra=("--allow-exec",))
check("探针接上", p.online(SID), open(W + "/agent.json.log").read()[-500:] if os.path.exists(W + "/agent.json.log") else "")
pid = lambda: sh(["pgrep", "-f", f"^[^ ]*nodelux-panel serve --listen {p.listen}"]).split()  # 只要面板自己，不要外面负责重启的脚本
LEAK = re.compile(r"SQLSTATE|failed to connect|pgconn|dial tcp|syntax error|relation \"|sql:")
PAGES = [("访客首页", "/", 0), ("首页数据", "/api/allnode_status", 0), ("节点详情页", f"/stats/{SID}/", 0), ("登录页", "/login", 0), ("健康检查", "/health", 0),
         ("后台节点页", "/admin/servers", 1), ("后台节点接口", "/api/admin/v1/servers/overview", 1), ("分组接口", "/api/admin/v1/groups", 1)]


def look(tag):
    """数据库不正常时各页面的反应：状态码、用时、有没有把英文数据库报错露给人看。"""
    bad, slow, res = [], [], []
    for n, path, adm in PAGES:
        t0 = time.time()
        if adm:
            c, t, h = p.raw("GET", path, timeout=40)
        else:
            o = sh(["curl", "-s", "-m", "40", "-o", W + "/body", "-w", "%{http_code}", "http://" + p.listen + path])
            c, t = int(o or 0), open(W + "/body", "rb").read() if os.path.exists(W + "/body") else b""
        dt = time.time() - t0
        s = t.decode("utf-8", "replace")
        text = re.sub(r"\s+", " ", re.sub(r"<(script|style)[^>]*>.*?</\1>|<[^>]+>", " ", s, flags=re.S)).strip()
        res.append(f"{n} {c} {dt:.1f}s {text[:70]!r}")
        if LEAK.search(s):
            bad.append((n, LEAK.search(s).group(0), text[:200]))
        if dt > 12:
            slow.append(f"{n} {dt:.0f}s")
    for r in res:
        note(f"[{tag}]", r)
    return bad, slow, res


def recovered(tag, sec=60):
    t0 = time.time()
    ok = wait(lambda: p.raw("GET", "/api/admin/v1/servers/overview", timeout=8)[0] == 200, sec, 1)
    check(f"{tag}：恢复后自己好了，管理员不用重新登录", ok, p.raw("GET", "/api/admin/v1/servers/overview")[:2])
    note(f"[{tag}] 恢复用时 {time.time() - t0:.0f} 秒")
    check(f"{tag}：探针还在线", p.online(SID, 120), p.tail(600))  # 探针断线久了，最长隔 90 秒重连一次
    r = p.post("/admin/merchants/add", {"name": tag[:20], "admin_url": "", "aff_url": ""})
    check(f"{tag}：恢复后能保存东西", (r.get("data") or r).get("id"), r)


def after(m, f=None):
    """日志里第 m 个字节以后的内容（mark 记的是字节数，中文一个字占三个字节，不能按字数截）。"""
    with open(f or p.log, "rb") as x:
        x.seek(m); return x.read().decode("utf-8", "replace")


def logs(since):
    t = after(since)
    lv = {}
    for l in t.splitlines():
        m = re.search(r'level=(\w+) msg="?([^"]{0,60})', l)
        k = (m.group(1), m.group(2)) if m else ("原文", l[:80])
        lv[k] = lv.get(k, 0) + 1
    return sorted(lv.items(), key=lambda x: -x[1])


mark = lambda: os.path.getsize(p.log)
HOOK = []  # 面板发出来的通知


class Hook(http.server.BaseHTTPRequestHandler):
    def do_POST(s):
        HOOK.append(s.rfile.read(int(s.headers.get("Content-Length") or 0)).decode("utf-8", "replace")); s.send_response(200); s.end_headers()

    def log_message(s, *a):
        pass


def hook(q):
    """给面板接一个本机的 Webhook，收到的内容放进 HOOK。"""
    HOOK.clear()
    if not hook.srv:
        hook.srv = http.server.ThreadingHTTPServer(("127.0.0.1", 18599), Hook); threading.Thread(target=hook.srv.serve_forever, daemon=True).start()
    return q.post("/api/admin/v1/notification/webhook/config", {"name": "本机", "enabled": True, "url": "http://127.0.0.1:18599/hook", "method": "POST", "headers": {}, "body_template": '{"t":"{{title}}","m":"{{message}}"}', "timeout": 5000})


hook.srv = None
tm = None  # 一直开着的网页终端

if on("restart"):
    print("== 1 数据库重启一下（升级、改配置常见）", flush=True)
    m, before = mark(), pid()
    p.reauth(); tm = Term(p, SID); check("网页终端打开着", tm.said, (tm.auth, tm.err, tm.text[-300:]))
    pg("restart", x="-m fast"); time.sleep(2)
    recovered("重启数据库")
    check("数据库重启以后，开着的网页终端没断", tm.run(5), (tm.err, tm.text[-200:]))
    check("面板进程没有跟着退出", pid() == before, (before, pid()))
    note("面板日志：", logs(m)[:8])

if on("down"):
    print("== 2 数据库停 100 秒", flush=True)
    m, before = mark(), pid()
    tr0 = pgdb.admin("select coalesce(sum(rx+tx),0) from traffic_hourly", "outdb")[0][0]
    pg("stop", x="-m fast"); time.sleep(3)
    r = p.raw("POST", "/api/auth/refresh", {}); check("停库时确认登录不说「已过期」（前端会跳去登录页）", r[0] == 503, r[:2])
    ws = websocket.create_connection(f"ws://{p.listen}/ws/stats?view=home", timeout=5); empty, end = 0, time.time() + 8
    while time.time() < end:
        try:
            f = json.loads(ws.recv()); empty += f.get("type") == "stats" and not f.get("order")
        except Exception:
            break
    check("停库时开着的首页不会收到空的节点列表", empty == 0, f"8 秒里收到 {empty} 次空列表")
    bad, slow, res = look("停库")
    check("页面没有露出英文数据库报错", not bad, bad)
    check("页面 12 秒内都有回应", not slow, slow)
    sess = [r for r in res if "后台" in r]
    c, t, h = p.raw("GET", "/admin/servers", timeout=40)
    check("停库时打开后台页面没有被当成没登录踢去登录页", b'"page":"login"' not in t, (c, t[:200]))
    c, t, h = p.raw("GET", "/api/admin/v1/servers/overview", timeout=40); check("停库时后台接口不说成「没登录」", c == 503 and b"AUTH_UNAVAILABLE" in t, (c, t[:200]))
    c, t, h = p.raw("GET", "/api/allnode_status", timeout=40); check("停库时首页数据不说成「一台节点都没有」", c == 503, (c, t[:200]))
    r = p.post("/login", {"originalPassword": PW}, headers={"Cookie": ""}); note("[停库] 登录接口返回：", json.dumps(r, ensure_ascii=False)[:300])
    check("停库时登录不会说「密码错误」", "密码" not in json.dumps(r, ensure_ascii=False) or "数据库" in json.dumps(r, ensure_ascii=False), r)
    r = p.post("/admin/merchants/add", {"name": "x", "admin_url": "", "aff_url": ""}); note("[停库] 保存返回：", json.dumps(r, ensure_ascii=False)[:300])
    check("停库时保存会明确失败", r.get("success") is not True, r)
    time.sleep(75)
    note("[停库] 探针日志：", open(W + "/agent.json.log", errors="replace").read()[-600:].replace("\n", " | "))
    pg("start"); recovered("停库 100 秒")
    if tm:
        check("停库 100 秒以后，开着的网页终端没断", tm.run(6), (tm.err, tm.text[-200:]))
    check("面板进程没有退出过", pid() == before, (before, pid()))
    pan = [l for l in after(m).splitlines() if "panic" in l]
    check("期间没有崩溃（panic）", not pan, pan[:3])
    note("面板日志：", logs(m)[:12])
    time.sleep(70)
    gap = pgdb.admin(f"select count(*) from metrics_m where sid='{SID}' and ts > extract(epoch from now())*1000 - 6*60000", "outdb")[0][0]
    note("最近 6 分钟里有几分钟的数据：", gap)
    c, t, h = p.raw("GET", "/api/admin/v1/servers/overview"); check("之前的登录一直有效", c == 200, c)

if on("boot"):
    print("== 3 数据库停着的时候面板启动（整机重启时面板先起来）", flush=True)
    m = mark(); pg("stop", x="-m fast")
    sh(f"kill {' '.join(pid())}"); time.sleep(20)
    txt = after(m); check("20 秒内日志就说明在等数据库、连不上的原因", "连不上 PostgreSQL" in txt and "连接被拒绝" in txt, txt[-600:])
    r = sh(["curl", "-s", "-m", "5", "-o", "/dev/null", "-w", "%{http_code}", "http://" + p.listen + "/"]); note("等数据库时首页：", r or "连不上")
    time.sleep(60); note("80 秒后面板日志：", logs(m)[:6])
    pg("start"); check("数据库起来后面板自动恢复", p.healthy(90), p.tail()); recovered("面板比数据库先启动")

if on("password"):
    print("== 4 数据库密码被改了", flush=True)
    m = mark()
    su("ALTER ROLE nlxtest PASSWORD 'other-pw'"); su("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename='nlxtest'"); time.sleep(3)
    bad, slow, res = look("密码不对")
    check("页面没有露出英文数据库报错", not bad, bad)
    note("面板日志：", logs(m)[:8])
    txt = after(m)
    check("日志里能看出是数据库密码不对", "password authentication failed" in txt or "用户名或密码不对" in txt, txt[-600:])
    r = p.post("/admin/postgresql-config", {**pgdb.conf("outdb"), "password": "other-pw"}); note("后台里改成新密码：", json.dumps(r, ensure_ascii=False)[:300])
    # 停面板、改 data/database.json 里的密码再启动
    j = json.load(open(W + "/p/database.json")); j["postgresql"]["password"] = "other-pw"; json.dump(j, open(W + "/p/database.json", "w"))
    sh(f"kill {' '.join(pid())}"); check("改了 database.json 里的密码、重启面板后恢复", p.healthy(60), p.tail()); recovered("改密码")
    su("ALTER ROLE nlxtest PASSWORD 'nlxtest-pw'"); j["postgresql"]["password"] = "nlxtest-pw"; json.dump(j, open(W + "/p/database.json", "w"))
    m = mark(); sh(f"kill {' '.join(pid())}"); check("换回来", p.healthy(60), p.tail())
    su("ALTER ROLE nlxtest PASSWORD 'wrong-now'"); sh(f"kill {' '.join(pid())}"); time.sleep(20)
    txt = after(m); check("密码不对时启动：20 秒内日志用中文说明原因", "用户名或密码不对" in txt, txt[-800:]); time.sleep(55)
    su("ALTER ROLE nlxtest PASSWORD 'nlxtest-pw'"); check("密码改回来后自动起来", p.healthy(100), p.tail()); recovered("启动时密码不对")
    # 手动改 database.json 时少写一个逗号
    f = W + "/p/database.json"; good = open(f).read(); m = mark(); old = os.path.exists(W + "/p/nodelux.db")
    open(f, "w").write(good.replace('"postgresql",', '"postgresql"', 1)); sh(f"kill {' '.join(pid())}"); time.sleep(15); txt = after(m); note("写错时的日志：", txt[txt.find("打开数据库失败"):][:700].replace("\n", " ⏎ "))
    check("database.json 写错：不启动，说清楚是哪个文件、第几行、怎么改", all(x in txt for x in ("数据库设置文件有问题", f, "行附近写得不对", "改法：", "nlx restart")), txt[-900:])
    check("database.json 写错：没有悄悄用 SQLite 打开", not p.healthy(3) and os.path.exists(W + "/p/nodelux.db") == old)
    open(f, "w").write(good); check("改对以后自己起来", p.healthy(60), p.tail()); recovered("database.json 改对")
    check("原来的节点还在", SID in json.dumps(p.get("/api/admin/v1/servers/overview")))

if on("full"):
    print("== 5 数据库连接数占满", flush=True)
    m = mark()
    su("ALTER ROLE nlxtest CONNECTION LIMIT 1"); time.sleep(1)
    check("只剩面板自己这一个连接时照常用", p.raw("GET", "/api/admin/v1/servers/overview")[0] == 200)
    d, name = p.backup(); note("连接占满时备份：", json.dumps(d, ensure_ascii=False)[:400])
    check("连接占满时备份失败会说清楚原因（中文）", name or re.search(r"[一-鿿]", str(d.get("error") or d.get("message") or "")) and not LEAK.search(json.dumps(d)), d)
    su("ALTER ROLE nlxtest CONNECTION LIMIT 0"); su("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename='nlxtest'"); time.sleep(3)
    bad, slow, res = look("连不进去")
    check("页面没有露出英文数据库报错", not bad, bad)
    su("ALTER ROLE nlxtest CONNECTION LIMIT -1"); recovered("连接数占满")
    note("面板日志：", logs(m)[:8])

if on("net"):
    print("== 6 到数据库的网络断 40 秒（包直接丢掉），以及防火墙悄悄忘掉旧连接", flush=True)
    m = mark()
    drop = "INPUT -i lo -p tcp --sport 5432 -j DROP"
    sh("iptables -I " + drop); t0 = time.time(); time.sleep(3)
    c, t, h = p.raw("GET", "/api/admin/v1/servers/overview", timeout=30); note(f"断网时后台接口：{c}，{time.time() - t0 - 3:.0f} 秒，{t[:120]}")
    time.sleep(max(0, 40 - (time.time() - t0))); sh("iptables -D " + drop); recovered("断网 40 秒", 120)
    port = sh("ss -tnpH dst 127.0.0.1:5432 | grep nodelux-panel | awk '{print $4}' | head -1").split(":")[-1]
    note("旧连接的本地端口", port)
    old = f"INPUT -i lo -p tcp --sport 5432 --dport {port} -j DROP"
    sh("iptables -I " + old); t0 = time.time()
    ok = wait(lambda: p.raw("GET", "/api/admin/v1/servers/overview", timeout=6)[0] == 200, 330, 2)
    note(f"旧连接收不到任何回应、新连接正常：{'%.0f 秒后自己换了新连接' % (time.time() - t0) if ok else '330 秒后还是不行'}")
    check("旧连接悄悄失效后 1 分钟内能自己换新连接", ok and time.time() - t0 < 60, f"{time.time() - t0:.0f} 秒")
    sh("iptables -D " + old); recovered("旧连接失效", 120); note("面板日志：", logs(m)[:8])

if on("idle"):
    print("== 7 数据库主动断开空闲连接 / 只读 / 表被锁", flush=True)
    if int(V) >= 14:
        su("ALTER ROLE nlxtest SET idle_session_timeout='5s'"); su("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename='nlxtest'"); m = mark()
        fails = sum(p.raw("GET", "/api/admin/v1/groups", timeout=20)[0] != 200 or time.sleep(6.5) is not None for _ in range(10))
        check("空闲 5 秒就被断开时，10 次请求都正常", fails == 0, fails); note("面板日志：", logs(m)[:6])
        su("ALTER ROLE nlxtest RESET idle_session_timeout"); su("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename='nlxtest'"); time.sleep(2)
    k = subprocess.Popen(["su", "postgres", "-c", "psql outdb -c \"BEGIN; LOCK TABLE settings IN ACCESS EXCLUSIVE MODE; SELECT pg_sleep(25); COMMIT\""], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(2); t0 = time.time(); c, t, h = p.raw("GET", "/api/admin/v1/servers/overview", timeout=60); note(f"别的程序锁表 25 秒时：{c}，等了 {time.time() - t0:.0f} 秒"); k.wait(); recovered("表被锁")

if on("disk"):
    print("== 8 数据库所在的硬盘写满", flush=True)
    sh(f"pg_dropcluster --stop {V} small; umount /mnt/pgsmall; mkdir -p /mnt/pgsmall; fallocate -l 260M {W}/img; mkfs.ext4 -q {W}/img; mount -o loop {W}/img /mnt/pgsmall; chown postgres /mnt/pgsmall")
    # 预写日志放到大盘上：它写不进去时 PostgreSQL 自己会崩溃退出，说不出「硬盘满了」；先写满的是数据还是日志每次不一样
    note(sh(f"rm -rf /var/lib/postgresql/{V}/small-wal; pg_createcluster -d /mnt/pgsmall/data -p 5433 {V} small -o fsync=off --start -- --waldir=/var/lib/postgresql/{V}/small-wal")[-200:])
    su("CREATE ROLE nlxtest LOGIN CREATEDB PASSWORD 'nlxtest-pw'", 5433); su("CREATE DATABASE smalldb OWNER nlxtest", 5433)
    q = Panel(18501, W + "/q"); q.start(loop=True); q.first(); q.reauth()
    c = sqlite3.connect(W + "/q/nodelux.db"); c.executemany("INSERT INTO audit_logs(event_type,event_data,created_at) VALUES('x',?,?)", ((json.dumps({"i": i, "p": os.urandom(300).hex()}), i) for i in range(700000 // 2))); c.commit(); n = c.execute("select count(*) from audit_logs").fetchone()[0]; c.close()
    note("造了", n, "行大数据，SQLite 文件", os.path.getsize(W + "/q/nodelux.db") >> 20, "MB")
    r1 = q.post("/admin/postgresql-config", pgdb.conf("smalldb", port=5433)); q.reauth(); r = q.post("/admin/database-switch", {"targetMode": "postgresql"}); note("开始切换：", json.dumps([r1, r], ensure_ascii=False)[:500])
    st = wait(lambda: (lambda x: x if not x.get("isSwitching") and x.get("message") else None)((lambda y: y.get("data") or y)(q.get("/admin/migration-progress", timeout=5))), 300, 2) or {}
    note("切换到装不下的数据库：", json.dumps(st, ensure_ascii=False)[:400])
    check("硬盘不够时切换失败，说明原因，继续用 SQLite", "失败" in str(st.get("message")) and (q.get("/admin/postgresql-status").get("data") or q.get("/admin/postgresql-status")).get("currentMode") == "sqlite", (st, q.tail(500))); check("硬盘不够时原因看得懂", "硬盘满" in str(st) and not LEAK.search(str(st)), st)
    r = q.post("/admin/merchants/add", {"name": "还能写", "admin_url": "", "aff_url": ""}); check("失败后还能正常保存", (r.get("data") or r).get("id"), r)
    c = sqlite3.connect(W + "/q/nodelux.db"); c.execute("DELETE FROM audit_logs WHERE event_type='x' AND id%200<>0"); c.commit(); c.close()

    def remake():
        """腾出空间：没成功的那次写进去的还占着，删掉重建。写满后 PostgreSQL 可能正在崩溃恢复，等它好了再删。"""
        if "online" not in sh("pg_lsclusters | grep small"):
            sh(f"pg_ctlcluster {V} small start")
        return "DROP DATABASE" in su("DROP DATABASE IF EXISTS smalldb", 5433) and "CREATE DATABASE" in su("CREATE DATABASE smalldb OWNER nlxtest", 5433)
    check("（测试准备）删掉重建小硬盘上的库", wait(remake, 90, 3), sh(f"tail -5 /var/log/postgresql/postgresql-{V}-small.log"))
    r = q.post("/admin/database-switch", {"targetMode": "postgresql"}); note(json.dumps(r, ensure_ascii=False)[:200])
    ok = wait(lambda: (lambda x: (x.get("data") or x).get("currentMode"))(q.get("/admin/postgresql-status", timeout=3)) == "postgresql", 120, 1); check("腾出空间后能切过去", ok, (q.get("/admin/migration-progress"), q.tail(400)))
    note("接上 Webhook：", json.dumps(hook(q), ensure_ascii=False)[:160]); sh("dd if=/dev/zero of=/mnt/pgsmall/zero bs=1M; sync"); note(sh("df -h /mnt/pgsmall | tail -1"))
    m = os.path.getsize(q.log); errs = []
    save = lambda i: q.post("/admin/ssh_scripts/add", {"id": "", "name": "写满%d" % i, "category": "x", "tags": "", "content": os.urandom(20000).hex(), "variables": [], "examples": []}, timeout=20)
    for i in range(400):
        r = save(i)
        if r.get("success") is not True:
            errs.append(json.dumps(r, ensure_ascii=False)[:200])
            if len(errs) > 5:
                break
    check("写满时保存直接说是 PostgreSQL 的硬盘满了", errs and all("PostgreSQL 所在的硬盘满了" in e for e in errs), errs[:3])
    got = wait(lambda: save(1) and [x for x in HOOK if "存不进数据" in x], 150, 10); note("收到的通知：", (got or HOOK)[:2]); check("管理员收到通知，写明是 PostgreSQL 的硬盘", got and "PostgreSQL 所在的硬盘满了" in got[0], HOOK[:3])
    r = q.post("/login", {"originalPassword": PW}, headers={"Cookie": ""}); note("写满时登录返回：", json.dumps(r, ensure_ascii=False)[:300])
    note("写满时保存返回：", errs[:2]); note("数据库状态：", sh("pg_lsclusters | grep small"), sh(f"tail -4 /var/log/postgresql/postgresql-{V}-small.log"))
    c, t, h = q.raw("GET", "/api/admin/v1/servers/overview", timeout=30); note("写满时后台接口：", c, t[:100])
    check("写满时没有把英文报错露给人看", not [e for e in errs if LEAK.search(e)], errs[:2])
    note("面板日志：", [l[-300:] for l in after(m, q.log).splitlines()[-4:]])
    sh("rm -f /mnt/pgsmall/zero"); time.sleep(3)
    if "online" not in sh("pg_lsclusters | grep small"):
        note("数据库自己停了，启动：", sh(f"pg_ctlcluster {V} small start"))
    ok = wait(lambda: q.raw("GET", "/api/admin/v1/servers/overview", timeout=8)[0] == 200, 60, 1); check("腾出空间后面板自己恢复", ok, q.tail(500)); q.token()
    r = q.post("/admin/merchants/add", {"name": "好了", "admin_url": "", "aff_url": ""}); check("腾出空间后能保存", (r.get("data") or r).get("id"), r)
    q.stop()

if on("lite"):
    print("== 8b SQLite：面板所在的硬盘写满", flush=True)
    sh(f"umount {W}/lt; mkdir -p {W}/lt; fallocate -l 60M {W}/limg; mkfs.ext4 -q {W}/limg; mount -o loop {W}/limg {W}/lt")
    os.makedirs(W + "/lt/tmp"); q = Panel(18503, W + "/lt/d", env={"TMPDIR": W + "/lt/tmp"}); q.log = W + "/lt.log"; check("小硬盘上面板启动", q.start(loop=True) and q.first(), q.tail()); q.reauth(); sid = q.add("写满前的节点")
    u = q.post("/admin/db/restore/upload/init", {"filename": "a.db.gz", "size": 300000})  # 写满前就开始传的
    sh(f"dd if=/dev/zero of={W}/lt/zero bs=64K; dd if=/dev/zero of={W}/lt/zero2 bs=1K; sync"); note(sh(f"df -h {W}/lt | tail -1")); errs = []
    for i in range(300):  # 日志文件（WAL）里可能还有几 MB 早就占好的空间，要写够
        r = q.post("/admin/ssh_scripts/add", {"id": "", "name": "写满%d" % i, "category": "x", "tags": "", "content": os.urandom(20000).hex(), "variables": [], "examples": []}, timeout=20)
        if r.get("success") is not True:
            errs.append(json.dumps(r, ensure_ascii=False)[:200])
            if len(errs) > 4:
                break
    check("写满时保存直接说是面板的硬盘满了", errs and all("面板所在的硬盘满了" in e for e in errs), errs[:3] or "一直能存进去"); note("保存返回：", errs[:1])

    def upload(name, size):
        b = (f'--nlxb\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\nContent-Type: image/png\r\n\r\n').encode() + b"\x89PNG\r\n\x1a\n" + os.urandom(size) + b"\r\n--nlxb--\r\n"
        c, t, h = q.raw("POST", "/api/admin/public-files/upload", raw=b, ctype="multipart/form-data; boundary=nlxb"); return c, t.decode("utf-8", "replace")
    for name, size in (("small.png", 300000), ("big.png", 9 << 20)):  # 超过 8 MB 的会先写到临时目录
        c, t = upload(name, size); check(f"写满时上传 {size >> 10} KB 的素材：说是硬盘满了", c == 500 and "面板所在的硬盘满了" in t, (c, t[:300]))
    c, t, h = q.raw("POST", f"/admin/db/restore/upload/chunk?uploadId={u.get('uploadId', '')}&index=0", raw=os.urandom(300000), ctype="application/octet-stream")
    t = t.decode("utf-8", "replace"); check("传备份传到一半写满：说是硬盘满了", c == 500 and "面板所在的硬盘满了" in t, (c, t[:300], u))
    r = q.post("/admin/setting", {"site": {"name": "很长的站点名" * 5}}); note("保存站点名返回：", json.dumps(r, ensure_ascii=False)[:200])
    r = q.post("/login", {"originalPassword": PW}, headers={"Cookie": ""}); note("登录返回：", json.dumps(r, ensure_ascii=False)[:200])
    d, name = q.backup(); note("备份返回：", json.dumps(d, ensure_ascii=False)[:300]); check("写满时备份失败，说硬盘满了", not name and "硬盘" in json.dumps(d, ensure_ascii=False), d)
    c, t, h = q.raw("GET", "/api/admin/v1/servers/overview"); check("写满时已登录的还能看", c == 200 and sid.encode() in t, (c, t[:200]))
    sh(f"rm -f {W}/lt/zero {W}/lt/zero2"); time.sleep(4); q.token()
    r = q.post("/admin/merchants/add", {"name": "好了", "admin_url": "", "aff_url": ""}); check("腾出空间后能保存", (r.get("data") or r).get("id"), r)
    c, t = upload("ok.png", 300000); check("腾出空间后能上传素材", c == 200, (c, t[:300]))
    d, name = q.backup(); check("腾出空间后能备份", name, d); q.stop(); sh(f"umount {W}/lt")

if on("oldver"):
    print("== 8c 已发布的旧版自己切换过数据库的，换成新版照常启动", flush=True)
    for ver in ("0.1.0", "0.1.1", "0.1.2"):
        d = f"{W}/old-{ver}"; os.makedirs(d); sh(f"curl -fsSL --retry 3 https://github.com/Aoliao-aoliao/nodelux/releases/download/v{ver}/nodelux-{ver}-linux-amd64.tar.gz | tar xz -C {d}", 300)
        ox = (glob.glob(d + "/**/nodelux-panel", recursive=True) + [""])[0]
        if not check(f"{ver}：下载已发布的旧版本", ox):
            continue
        db = "old" + ver.replace(".", ""); pgdb.newdb(db); q = Panel(18504, d + "/data", exe=ox); check(f"{ver}：旧版启动、登录", q.start() and q.first(), q.tail()); sid = q.add("旧版的节点")
        mode = lambda x: (lambda v: (v.get("data") or v).get("currentMode"))(x.get("/admin/postgresql-status"))
        for to, keep in (("postgresql", "pg"), ("sqlite", "lite")):
            q.reauth()
            if keep == "pg":
                q.post("/admin/postgresql-config", pgdb.conf(db)); q.reauth()
            r = q.post("/admin/database-switch", {"targetMode": to})
            try:
                q.p.wait(120)  # 切换完自己退出，等着被重新拉起
            except subprocess.TimeoutExpired:
                check(f"{ver}：旧版切换到 {to}", False, (r, q.tail())); q.stop()
            sh(["cp", "-a", d + "/data", d + "/" + keep]); ok = q.start() and (q.token() or q.login()); check(f"{ver}：旧版自己切换到了 {to}", ok and mode(q) == to, (r, q.tail()))
        q.stop()
        for keep, want in (("pg", "postgresql"), ("lite", "sqlite")):
            f = f"{d}/{keep}/database.json"; was = open(f).read(); note(f"{ver} 写的 database.json：", re.sub(r'"password": *"[^"]*"', '"password": "…"', re.sub(r"\s+", " ", was))[:420])
            x = Panel(18504, f"{d}/{keep}"); ok = x.start() and x.login(); check(f"{ver} → 新版（在用 {want}）：照常启动、能登录、数据库没换、节点还在", ok and mode(x) == want and sid in json.dumps(x.get("/api/admin/v1/servers/overview")), (mode(x) if ok else "", x.tail()))
            check(f"{ver} → 新版（在用 {want}）：没有改动 database.json", open(f).read() == was); x.stop()

if on("switch"):
    print("== 9 切换数据库到一半，数据库没了", flush=True)
    pgdb.newdb("swdb"); q = Panel(18502, W + "/s"); q.start(loop=True); q.first(); q.reauth()
    c = sqlite3.connect(W + "/s/nodelux.db"); c.executemany("INSERT INTO audit_logs(event_type,event_data,created_at) VALUES('x',?,?)", ((json.dumps({"i": i, "p": "y" * 200}), i) for i in range(400000))); c.commit(); c.close()
    q.post("/admin/postgresql-config", pgdb.conf("swdb")); q.post("/admin/database-switch", {"targetMode": "postgresql"})
    prog = lambda: (lambda y: y.get("data") or y)(q.get("/admin/migration-progress", timeout=5))
    wait(lambda: (prog().get("progress") or 0) >= 20, 60, .2); note("复制到：", json.dumps(prog(), ensure_ascii=False)); pg("stop", x="-m immediate")
    st = wait(lambda: (lambda x: x if not x.get("isSwitching") else None)(prog()), 120, 1) or {}; note("结果：", json.dumps(st, ensure_ascii=False)[:400])
    check("中途断了：提示切换失败，继续用原来的 SQLite", "失败" in str(st.get("message")), st); check("中途断了：原因看得懂，不是英文原文", not LEAK.search(str(st)) and "断开" in str(st), st)
    r = q.post("/admin/merchants/add", {"name": "还能写", "admin_url": "", "aff_url": ""}); check("失败后能正常保存", (r.get("data") or r).get("id"), r)
    pg("start"); time.sleep(3); q.reauth(); q.post("/admin/database-switch", {"targetMode": "postgresql"})
    ok = wait(lambda: (lambda x: (x.get("data") or x).get("currentMode"))(q.get("/admin/postgresql-status", timeout=3)) == "postgresql", 200, 1); check("再切一次成功", ok, (prog(), q.tail(500)))
    n = pgdb.admin("select count(*) from audit_logs where event_type='x'", "swdb")[0][0]; check("数据完整", n == 400000, n)
    q.reauth(); q.post("/admin/database-switch", {"targetMode": "sqlite"}); wait(lambda: (prog().get("progress") or 0) >= 20, 60, .2); note("复制到：", json.dumps(prog(), ensure_ascii=False)); pg("stop", x="-m immediate")
    time.sleep(8); note("进度：", json.dumps(prog(), ensure_ascii=False)[:300]); pg("start"); time.sleep(6)
    s = q.get("/admin/postgresql-status"); note("状态：", json.dumps((s.get("data") or s).get("switch_guide"), ensure_ascii=False)[:500])
    check("切回 SQLite 途中断了：还在用 PostgreSQL，数据没丢", pgdb.admin("select count(*) from audit_logs where event_type='x'", "swdb")[0][0] == 400000 and wait(lambda: q.raw("GET", "/api/admin/v1/servers/overview", timeout=8)[0] == 200, 60, 1), s)
    q.stop()
pan = [l for l in open(p.log, errors="replace") if "panic" in l]
check("整个过程面板没有崩溃", not pan, pan[:3])
p.stop(); sh("pkill -f 'nodelux-agent-linux-amd64 run --config /tmp/nlx-out'")
done()
