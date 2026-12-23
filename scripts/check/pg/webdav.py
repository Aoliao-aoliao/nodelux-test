#!/usr/bin/env python3
"""和真实的 WebDAV 服务器对接（见 webdav-setup.sh）：保存并检测、定时备份上传、列表、下载回来恢复、
按份数清理、中文和空格路径、密码错、目录不存在、空间不够、超过大小限制、断线后再试。"""
import threading, base64, gzip, hashlib, json, os, re, sqlite3, sys, time, urllib.parse, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)) + "/lib")
from panel import Panel, check, done, note, sh, wait

W, PASS = "/tmp/nlx-dav", os.environ.get("PASS", "dav pass-密码1")
ONLY = set(sys.argv[1].split(",")) if len(sys.argv) > 1 and sys.argv[1] else set()
sh(f"pkill -f 'listen 127.0.0.1:1870'; rm -rf {W}")
os.makedirs(W)
p = Panel(18700, W + "/p")
check("面板启动", p.start() and p.first(), p.tail())
K = "database_backups_storage.webdav."
AUTH = {"Authorization": "Basic " + base64.b64encode(f"dav:{PASS}".encode()).decode()}


def conf(url, root="/备份 目录/nodelux 数据库", pw=PASS, on=True, user="dav"):
    p.reauth()  # 换备份地址前要再验证一次身份
    t0 = time.time()
    r = p.post("/admin/setting", {K + "enabled": on, K + "base_url": url, K + "username": user, K + "password": pw, K + "root_path": root}, timeout=60)
    v = r.get("data") or r
    return v.get("webdavError", "没有返回 " + str(r)[:200]), time.time() - t0


def dav(method, url, data=None, headers=None):
    q = urllib.request.Request(url, method=method, data=data, headers={**AUTH, **(headers or {})})
    try:
        with urllib.request.urlopen(q, timeout=60) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()
    except Exception as e:
        return 0, str(e).encode()


def remote(srv, root):
    """直接看服务器硬盘上有哪些备份文件（Nextcloud 看容器里的目录）。"""
    if srv == "nextcloud":
        o = sh(["docker", "exec", "nc", "sh", "-c", f"ls '/var/www/html/data/dav/files{root}' 2>/dev/null"])
    else:
        o = sh(["sh", "-c", f"ls '/srv/dav/{srv}{root}' 2>/dev/null"])
    return sorted(x for x in o.split("\n") if x)


def runtask(tid):
    j = (p.post(f"/api/admin/scheduled-tasks/{tid}/run-now").get("data") or {}).get("jobId", "")
    return (p.job("/api/admin/scheduled-tasks/jobs/" + j, 300).get("data") or {})


zh = lambda s: bool(re.search(r"[一-鿿]", s)) and not re.search(r"x509|tls:|dial tcp|EOF|reset by peer|broken pipe", s)
r = p.post("/api/admin/scheduled-tasks", {"type": "database_backup", "name": "每日备份", "enabled": False, "cronExpr": "0 3 * * *", "params": {"syncWebDav": True, "retention": {"mode": "count", "keepCount": 2}}})
tid = (r.get("data") or {}).get("id") or ((r.get("data") or {}).get("task") or {}).get("id", ""); check("建定时备份", tid, r)
SRV = {"apache": "http://127.0.0.1:8101", "nginx": "http://127.0.0.1:8102", "rclone": "http://127.0.0.1:8103", "nextcloud": "http://127.0.0.1:8104/remote.php/dav/files/dav"}
STOP = {"apache": "systemctl stop apache2", "nginx": "systemctl stop nginx", "rclone": "systemctl stop rclone-dav", "nextcloud": "docker stop -t 2 nc"}
START = {"apache": "systemctl start apache2", "nginx": "systemctl start nginx", "rclone": "systemctl reset-failed rclone-dav 2>/dev/null; systemd-run -q --unit rclone-dav /usr/local/bin/rclone-dav rclone 8103", "nextcloud": "docker start nc"}
PORT = {"apache": 8101, "nginx": 8102, "rclone": 8103, "nextcloud": 8104}
up = lambda s: wait(lambda: dav("OPTIONS", SRV[s] + "/")[0] in (200, 204, 405), 60, 1)
for s, url in SRV.items():
    if ONLY and s not in ONLY:
        continue
    print(f"== {s}", flush=True)
    root = "/备份 目录/nodelux 数据库"
    e, t = conf(url, root); check(f"{s}：保存并检测成功（目录自动建，路径带中文和空格）", e == "", (e, f"{t:.1f}s"))
    check(f"{s}：不留检测用的小文件", remote(s, root) == [], remote(s, root))
    e, t = conf(url, root); check(f"{s}：目录已经有了再保存一次也成功", e == "", e)
    for i in range(3):
        v = runtask(tid); time.sleep(1.1)
        if v.get("status") != "completed":
            note(f"第 {i + 1} 次：", json.dumps(v, ensure_ascii=False)[:400])
    loc = sorted(x["name"] for x in p.get("/api/admin/database-backups").get("data", {}).get("backups", []) if "auto" in x["name"])
    rem = remote(s, root)
    check(f"{s}：定时备份跑 3 次、留 2 份：两边都是 2 份且一样", len(loc) == 2 and rem == loc, (loc, rem))
    bl = p.get("/api/admin/database-backups").get("data", {}); check(f"{s}：列表里标着已同步", all(x["storage"]["webdav"] for x in bl["backups"] if x["name"] in loc) and not bl["webdav"].get("error"), bl)
    if rem:
        enc = url + "/" + "/".join(urllib.parse.quote(x) for x in root.strip("/").split("/")) + "/" + rem[-1]
        c, blob = dav("GET", enc); lb = open(f"{W}/p/backups/{rem[-1]}", "rb").read()
        check(f"{s}：下载回来和本机的一模一样", c == 200 and hashlib.md5(blob).digest() == hashlib.md5(lb).digest(), (c, len(blob), len(lb)))
        if s in ("nextcloud", "apache"):
            q = Panel(18701, f"{W}/r-{s}"); q.start(loop=True); q.first("Fresh-Pass-1"); st = q.restore(blob, pw="Fresh-Pass-1")
            check(f"{s}：下载回来的备份能恢复", st.get("restarted") or st.get("status") == "completed", st); check(f"{s}：恢复后用旧面板的密码登录", q.login()); q.stop()
    d, name = p.backup(); check(f"{s}：手动备份也会传上去", name in remote(s, root), (d, remote(s, root)))
    r = p.req("DELETE", "/api/admin/database-backups/" + name); check(f"{s}：删除时远程的一起删", name not in remote(s, root) and "webdavError" not in json.dumps(r), r)
    # 断线：服务器停着时备份、清理，恢复后补删
    sh(STOP[s]); time.sleep(1); t0 = time.time(); v = runtask(tid); err = json.dumps(v, ensure_ascii=False)
    note(f"{s} 停着时：{time.time() - t0:.1f} 秒，", v.get("error"))
    check(f"{s}：服务器停着时：任务标失败，写明本机已备份、为什么没传上去", v.get("status") == "failed" and "本机已备份" in err, err[:400]); check(f"{s}：断线的提示是中文", zh(str(v.get("error") or "").split("WebDAV：")[-1].replace("连不上", "")) or "连接被拒绝" in err, v.get("error"))
    sh(START[s]); up(s); v = runtask(tid); time.sleep(3)
    loc = [x["name"] for x in sorted(p.get("/api/admin/database-backups").get("data", {}).get("backups", []), key=lambda x: x["mtime"]) if "auto" in x["name"]]; rem = remote(s, root)  # 同一秒的两份只差「-2」，要按时间排
    check(f"{s}：恢复后下一次照常上传，断线期间该删的旧份也删掉了", v.get("status") == "completed" and set(rem) <= set(loc) and loc[-1] in rem, (v.get("status"), loc, rem))
    miss = [x for x in loc if x not in rem]; note("断线那次的备份在远程：", "没有，要手动点同步" if miss else "有")
    for x in miss:
        r = p.post(f"/api/admin/database-backups/{x}/sync-webdav", timeout=60); check(f"{s}：手动补传断线那次的备份", x in remote(s, root), r)
    # 出错提示
    e, t = conf(url + "/no-such-base/deeper", "/a/b"); note(f"上级目录不存在 → {e!r}，远程根目录会自动建：", dav("PROPFIND", url + "/no-such-base/", headers={"Depth": "0"})[0])
    for i in range(1, 5):
        e, t = conf(url, root, pw="wrong"); note(f"密码错第 {i} 次：{e!r} {t:.1f} 秒")
        check(f"{s}：密码错第 {i} 次，提示用户名或密码不对", "密码不对" in e, (e, f"{t:.1f} 秒"))
    e, t = conf(url, root); check(f"{s}：改对密码后马上能用", e == "", (e, f"{t:.1f} 秒"))
    if s == "nextcloud":
        sh("docker exec -u www-data nc php occ security:bruteforce:reset 172.17.0.1")
        note(sh("docker exec -u www-data nc php occ user:setting dav2 files quota '3 MB'"))
    small = {"apache": SRV["apache"] + "/small", "nginx": SRV["nginx"] + "/small", "rclone": "http://127.0.0.1:8113", "nextcloud": url + "2"}[s]
    e, t = conf(small, "/nodelux", user="dav2" if s == "nextcloud" else "dav"); note("小盘检测：", repr(e))
    c = sqlite3.connect(W + "/p/nodelux.db"); c.execute("create table if not exists junk(b blob)"); c.execute("insert into junk values(randomblob(6000000))"); c.commit(); c.close()
    v = runtask(tid); note(f"{s} 空间不够：", v.get("error")); check(f"{s}：空间不够时说清楚" + ("（nginx 只回 500，看不出原因）" if s == "nginx" else ""), v.get("status") == "failed" and "空间" in str(v.get("error")), v.get("error"))
    left = {"apache": "ls -la /srv/dav/apache-small/nodelux", "nginx": "ls -la /srv/dav/nginx-small/nodelux", "rclone": "ls -la /srv/dav/rclone-small/nodelux"}.get(s)
    if left:
        note("远程剩下的半截文件：", sh(left))
    # 大文件（约 150 MB）和传到一半断线
    if s in ("nginx", "apache", "rclone", "nextcloud"):
        conf(url, root)
        c = sqlite3.connect(W + "/p/nodelux.db"); c.execute("delete from junk"); c.executemany("insert into junk values(randomblob(5000000))", [()] * 30); c.commit(); c.close()
        t0 = time.time(); v = runtask(tid); check(f"{s}：150 MB 的备份能传上去", v.get("status") == "completed", v.get("error")); note(f"用时 {time.time() - t0:.1f} 秒")
        kill = {"apache": "pkill -9 apache2", "nginx": "pkill -9 nginx", "rclone": "pkill -9 rclone", "nextcloud": "docker kill nc"}[s]
        sh("tc qdisc del dev lo root; tc qdisc add dev lo root tbf rate 400mbit burst 256kb latency 400ms")
        j = (p.post(f"/api/admin/scheduled-tasks/{tid}/run-now").get("data") or {}).get("jobId", ""); wait(lambda: sh(f"ss -tnH dst 127.0.0.1:{PORT[s]} or dst 172.17.0.2:80 | awk '$3>0'"), 60, .2); time.sleep(.6); sh(kill); sh("tc qdisc del dev lo root")
        v = p.job("/api/admin/scheduled-tasks/jobs/" + j, 120).get("data") or {}; note(f"{s} 传到一半服务器没了：", v.get("error")); check(f"{s}：传到一半断了：任务标失败，本机备份还在", v.get("status") == "failed" and "本机已备份" in str(v.get("error")), v)
        sh(START[s]); sh("systemctl reset-failed; " + START[s]); up(s); v = runtask(tid); check(f"{s}：恢复后再备份成功", v.get("status") == "completed", v.get("error")); note("远程文件：", remote(s, root))
        c = sqlite3.connect(W + "/p/nodelux.db"); c.execute("delete from junk"); c.commit(); c.execute("vacuum"); c.close()
if not ONLY or "nginx" in ONLY:
    print("== nginx 默认大小限制、https 自签证书、跳转", flush=True)
    c = sqlite3.connect(W + "/p/nodelux.db"); c.execute("create table if not exists junk(b blob)"); c.execute("insert into junk values(randomblob(9000000))"); c.commit(); c.close()
    e, t = conf("http://127.0.0.1:8112", "/limit"); check("检测能过（小文件）", e == "", e)
    v = runtask(tid); note("超过 nginx 默认 1 MB：", v.get("error")); check("超过服务器的大小限制时说清楚", v.get("status") == "failed" and re.search("太大|大小", str(v.get("error"))), v.get("error"))
    e, t = conf("https://127.0.0.1:8143", "/tls"); note("自签证书：", repr(e)); check("自签证书：提示是中文，说到证书", "证书" in e, e)
    e, t = conf("http://127.0.0.1:8180", "/tls"); note("http 跳 https：", repr(e)); check("地址会跳转时说清楚", "跳转" in e, e)
    e, t = conf("http://127.0.0.1:8999", "/x"); note("端口没开：", repr(e)); e, t = conf("http://no-such.invalid", "/x"); note("主机名不存在：", repr(e))
    e, t = conf("http://127.0.0.1:18700", "/x"); note("填的根本不是 WebDAV：", repr(e))
if not ONLY or "wrong" in ONLY:
    print("== 地址填错了，不能说检测通过（不然备份其实哪儿都没存）", flush=True)
    OL = "http://127.0.0.1:8105"
    for name, u, user in (("Nextcloud 只填了域名", "http://127.0.0.1:8104", "dav"), ("Nextcloud 填了浏览器里看文件的地址", "http://127.0.0.1:8104/index.php/apps/files", "dav"),
                          ("Nextcloud 路径打错一个字", "http://127.0.0.1:8104/remote.php/dav2/files/dav", "dav"), ("Nextcloud 用户名打错", "http://127.0.0.1:8104/remote.php/dav/files/nobody", "dav"),
                          ("OpenList 漏了 /dav", OL, "admin"), ("OpenList 存储名打错", OL + "/dav/no-such", "admin"), ("OpenList 没选存储", OL + "/dav", "admin")):
        A = {"Authorization": "Basic " + base64.b64encode(f"{user}:{PASS}".encode()).decode()}
        c, b = dav("PUT", u + "/wrong-test.txt", b"x", A); note(f"{name}：直接上传返回 HTTP {c}，", repr(b[:80]))
        e, t = conf(u, "/nodelux", user=user); check(f"{name}：检测要报错", e != "", (e, f"{t:.1f} 秒")); note("提示：", e)
    e, t = conf(OL + "/dav/local", "/备份 目录", user="admin"); check("OpenList：地址填对时检测通过", e == "", e)
    v = runtask(tid); check("OpenList：定时备份传上去", v.get("status") == "completed", v)
    A = {"Authorization": "Basic " + base64.b64encode(f"admin:{PASS}".encode()).decode()}
    loc = sorted(x["name"] for x in p.get("/api/admin/database-backups").get("data", {}).get("backups", []) if "auto" in x["name"])
    c, blob = dav("GET", OL + "/dav/local/" + urllib.parse.quote("备份 目录") + "/" + loc[-1], None, A); lb = open(f"{W}/p/backups/{loc[-1]}", "rb").read()
    check("OpenList：下载回来和本机的一模一样", c == 200 and blob == lb, (c, len(blob), len(lb)))
    r = p.req("DELETE", "/api/admin/database-backups/" + loc[-1]); check("OpenList：删除时远程的一起删", dav("GET", OL + "/dav/local/" + urllib.parse.quote("备份 目录") + "/" + loc[-1], None, A)[0] == 404, r)
    for i in range(4):
        e, t = conf(OL + "/dav/local", "/备份 目录", pw="wrong", user="admin"); check(f"OpenList：密码错第 {i + 1} 次提示对", "密码" in e, e)
    e, t = conf(OL + "/dav/local", "/备份 目录", user="admin"); check("OpenList：改对密码后马上能用", e == "", e)
if not ONLY or "sync" in ONLY:
    print("== 备份列表里的「同步到 WebDAV」按钮", flush=True)
    sync = lambda n, t=300: p.raw("POST", f"/api/admin/database-backups/{urllib.parse.quote(n, safe='')}/sync-webdav", {}, timeout=t)
    why = lambda b: json.loads(b or b"{}").get("message", b.decode("utf-8", "replace")[:200])
    marked = lambda n: next((x["storage"]["webdav"] for x in p.get("/api/admin/database-backups").get("data", {}).get("backups", []) if x["name"] == n), None)
    OL, root = "http://127.0.0.1:8105/dav/local", "/手动 同步/nodelux"
    conf(SRV["apache"], root, on=False)
    c = sqlite3.connect(W + "/p/nodelux.db"); c.execute("create table if not exists junk(b blob)"); c.execute("delete from junk"); c.execute("insert into junk values(randomblob(8000000))"); c.commit(); c.close()
    d, name = p.backup(); size = os.path.getsize(f"{W}/p/backups/{name}"); note(f"本机备份 {name}，{size} 字节")
    c, b, _ = sync(name); check("没启用 WebDAV：返回 400", c == 400 and "未启用" in why(b), (c, why(b)))
    for s, url in {**SRV, "openlist": OL}.items():
        user = "admin" if s == "openlist" else "dav"; A = {"Authorization": "Basic " + base64.b64encode(f"{user}:{PASS}".encode()).decode()}
        far = url + "/" + "/".join(urllib.parse.quote(x) for x in root.strip("/").split("/")) + "/" + name
        e, _ = conf(url, root, user=user); check(f"{s}：启用", e == "" and marked(name) is not True, (e, marked(name)))
        for bad in ("nodelux-20200101-000000.db.gz", "../nodelux.db", "nodelux.db"):
            c, b, _ = sync(bad); check(f"{s}：备份名 {bad} 不存在：返回 404", c == 404, (c, b[:200]))
        c, b, _ = sync(name); check(f"{s}：点「同步」成功", c == 200, (c, why(b))); g, blob = dav("GET", far, None, A)
        check(f"{s}：WebDAV 上的文件和本机字节数一致、内容一样", g == 200 and len(blob) == size and blob == open(f"{W}/p/backups/{name}", "rb").read(), (g, len(blob), size)); check(f"{s}：列表里标上已同步", marked(name) is True, marked(name))
        c, b, _ = sync(name); g, blob = dav("GET", far, None, A); check(f"{s}：再点一次还是好的", c == 200 and len(blob) == size, (c, why(b), len(blob)))
        # 写不进去时的原因
        conf(url, root, user=user, pw="wrong"); c, b, _ = sync(name); check(f"{s}：密码错时说清楚", c == 424 and "密码" in why(b), (c, why(b)))
        small = {"apache": url + "/small", "nginx": url + "/small", "rclone": "http://127.0.0.1:8113", "nextcloud": url + "2"}.get(s)
        if small:
            if s == "nextcloud":
                sh("docker exec -u www-data nc php occ user:setting dav2 files quota '3 MB'"); sh("docker exec -u www-data nc php occ security:bruteforce:reset 172.17.0.1")
            conf(small, "/x", user="dav2" if s == "nextcloud" else user); c, b, _ = sync(name); note(f"{s} 空间不够：", c, why(b)); check(f"{s}：空间不够时说清楚" + ("（nginx 只回 500）" if s == "nginx" else ""), c == 424 and "空间" in why(b), (c, why(b)))
        if s in ("apache", "nginx"):
            sh(f"mkdir -p /srv/dav/{s}/ro; chown root:root /srv/dav/{s}/ro; chmod 555 /srv/dav/{s}/ro"); e, _ = conf(url + "/ro", "/"); c, b, _ = sync(name); note(f"{s} 目录没有写入权限：检测 {e!r}，同步", c, why(b)); check(f"{s}：目录没有写入权限时说清楚", c == 424 and "权限" in why(b), (c, why(b)))
        if s in STOP:
            conf(url, root, user=user); sh(STOP[s]); time.sleep(1); c, b, _ = sync(name); check(f"{s}：服务器停着时说清楚", c == 424 and "连接被拒绝" in why(b), (c, why(b))); sh(START[s]); up(s)
        check(f"{s}：没传上去也不影响本机的备份", os.path.getsize(f"{W}/p/backups/{name}") == size)
    # 网速慢：上传要一分多钟，请求一直等着，不能中途断
    conf(SRV["nginx"], root); sh("iptables -I OUTPUT -o lo -p tcp --dport 8102 -m hashlimit --hashlimit-name sy --hashlimit-mode srcport --hashlimit-above 100kb/s --hashlimit-burst 500kb -j DROP")
    t0 = time.time(); c, b, _ = sync(name, 600); sec = time.time() - t0; sh("iptables -F OUTPUT"); g, blob = dav("GET", SRV["nginx"] + "/" + "/".join(urllib.parse.quote(x) for x in root.strip("/").split("/")) + "/" + name)
    check("网速慢、传一分多钟：也能等到成功，字节数一致", c == 200 and sec > 60 and len(blob) == size, (c, why(b), f"{sec:.0f} 秒", len(blob), size)); note(f"用时 {sec:.0f} 秒")
    c = sqlite3.connect(W + "/p/nodelux.db"); c.execute("delete from junk"); c.commit(); c.close()
if "slow" in ONLY:
    print("== 网速慢、备份大：传 10 分钟以上", flush=True)
    # 同时用已发布的旧版对照：一次请求最多 10 分钟，到点就断
    sh("mkdir -p /tmp/old-panel && curl -fsSL https://github.com/Aoliao-aoliao/nodelux/releases/download/v0.1.2/nodelux-0.1.2-linux-amd64.tar.gz | tar xz -C /tmp/old-panel")
    old = Panel(18702, W + "/old", exe="/tmp/old-panel/nodelux-panel"); old.start(); old.first(); old.reauth()
    conf("http://127.0.0.1:8102", "/slow"); old.post("/admin/setting", {K + "enabled": True, K + "base_url": "http://127.0.0.1:8102", K + "username": "dav", K + "password": PASS, K + "root_path": "/slow-old"}, timeout=60)
    for d in ("p", "old"):
        c = sqlite3.connect(f"{W}/{d}/nodelux.db"); c.execute("create table if not exists junk(b blob)"); c.executemany("insert into junk values(randomblob(5000000))", [()] * 20); c.commit(); c.close()
    sh("iptables -I OUTPUT -o lo -p tcp --dport 8102 -m hashlimit --hashlimit-name up --hashlimit-mode srcport --hashlimit-above 152kb/s --hashlimit-burst 1mb -j DROP")
    t0 = time.time(); ja = p.post("/api/admin/database-backups").get("data", {}).get("jobId"); jb = old.post("/api/admin/database-backups").get("data", {}).get("jobId"); res = {}

    def one(k, pan, j):
        v = pan.job("/api/admin/database-backups/jobs/" + j, 1500); d = f"/srv/dav/nginx/{'slow' if k == '新版' else 'slow-old'}"
        res[k] = (time.time() - t0, v.get("data") or v, {x: os.path.getsize(f"{pan.data}/backups/{x}") for x in os.listdir(pan.data + "/backups")}, {x: os.path.getsize(f"{d}/{x}") for x in os.listdir(d)} if os.path.isdir(d) else {})
    th = [threading.Thread(target=one, args=a) for a in (("新版", p, ja), ("旧版", old, jb))]; [x.start() for x in th]; [x.join() for x in th]; sh("iptables -F OUTPUT")
    for k, (sec, b, loc, rem) in res.items():
        note(f"{k}：{sec:.0f} 秒，", json.dumps(b, ensure_ascii=False)[:400], "本机：", loc, "远程：", rem)
    check("传 10 分钟以上也能传完，远程和本机一样大", res["新版"][0] > 600 and res["新版"][2] == res["新版"][3], res["新版"]); old.stop()
check("面板日志没有崩溃", not [l for l in p.errors() if "panic" in l], p.errors()[:3])
p.stop()
done()
