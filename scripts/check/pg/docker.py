#!/usr/bin/env python3
"""Docker 下的真实场景：
  iperf    不同系统自带的 iperf3 版本测速        install  一键安装、改端口、从旧数据升级、IPv6 访客的来源地址
  bind     自己挂数据目录（属于 root）            pg       面板和 PostgreSQL 写在同一个 compose 里
  v6only   只有 IPv6 的 Docker 网络
用法（root）：docker.py [节，逗号分开]；需要 dist/ 里编好的安装包。安装脚本和安装包从 scripts/check/fakegh.py 下载。"""
import glob, json, os, re, subprocess, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)) + "/lib")
from panel import Panel, check, done, note, sh, wait, PW, AGENT, EXE

W = "/tmp/nlx-dk"
SRC = os.path.abspath(os.path.dirname(__file__) + "/../../..")
WHICH = (sys.argv[1] if len(sys.argv) > 1 and sys.argv[1] else "iperf,install,bind,pg,v6only").split(",")
sh(f"rm -rf {W}"); os.makedirs(W)
VER = re.search(r'AppVersion = "([^"]+)"', open(SRC + "/internal/panel/server/server.go").read()).group(1)
SU = "http://127.0.0.1:18111"


class DP(Panel):
    """跑在容器里的面板：登录码用 docker exec 取。"""

    def __init__(s, port, name="nodelux", base=None):
        super().__init__(port, W + "/x", base=base)
        s.name = name

    def code(s):
        m = re.search(r"[A-Z0-9]{4}-[A-Z0-9]{4}", sh(["docker", "exec", s.name, "/app/entrypoint.sh", "login"])); return m.group(0) if m else ""

    def tail(s, k=1500):
        return sh(["docker", "logs", "--tail", "40", s.name])[-k:]

    def errors(s):
        return [x for x in sh(["docker", "logs", s.name]).splitlines() if "level=ERROR" in x or "panic" in x or "level=ERR" in x]


def image():
    """像发布时那样打出镜像，标上当前版本号。"""
    if VER in sh("docker images nodelux/nodelux --format '{{.Tag}}'").split():
        return
    c = W + "/img"; sh(f"rm -rf {c}; mkdir -p {c}; tar xzf {SRC}/dist/{VER}/nodelux-{VER}-linux-amd64.tar.gz -C {c}; cp {SRC}/Dockerfile.release {c}/Dockerfile; cp {SRC}/deploy/entrypoint.sh {c}/; mkdir -p {c}/data; touch {c}/data/.keep")
    o = sh(f"docker build -q -t nodelux/nodelux:{VER} {c}", 600); check("镜像打好", "sha256" in o, o[-500:])


def lockout(q):
    """IPv6 直连的访客一直输错密码：来源都记成网关地址，会连累谁、锁多久、从域名进来的站长还能不能登录。"""
    print("== IPv6 直连的访客一直输错密码时，别人还能不能登录", flush=True)
    sh("apt-get install -y -qq nginx >/dev/null 2>&1", 300)
    open("/etc/nginx/conf.d/nlx.conf", "w").write("server {\n  listen 203.0.113.1:8088;\n  location / {\n    proxy_pass http://127.0.0.1:5601;\n    proxy_set_header Host $http_host;\n    proxy_set_header X-Real-IP $remote_addr;\n"
                                                  "    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\n    proxy_set_header X-Forwarded-Proto $scheme;\n  }\n}\n")
    note("反向代理：", sh("nginx -t; systemctl restart nginx; ip netns exec v6c ip addr add 203.0.113.3/24 dev d1; ip netns exec v6c ip addr add 203.0.113.4/24 dev d1; ip netns exec v6c ip -6 addr add 2001:db8:9::3/64 dev d1 nodad"))
    V6, V4, DOM = "http://[2001:db8:9::1]:5601", "http://203.0.113.1:5601", "http://203.0.113.1:8088"

    def go(base, pw=PW, src="", fwd="", ns=True):
        cmd = [*(["ip", "netns", "exec", "v6c"] if ns else []), "curl", "-s", "-m", "8", *(["--interface", src] if src else []), *(["-H", "X-Forwarded-For: " + fwd] if fwd else []),
               "-H", "Content-Type: application/json", "-d", json.dumps({"originalPassword": pw}), base + "/login"]
        o = sh(cmd)
        try:
            r = json.loads(o); return "能登录" if r.get("success") else str(r.get("errorCode") or r)
        except ValueError:
            return "不是正常的回答：" + o[:200]
    LOCK = "TOO_MANY_ATTEMPTS"
    sh("docker restart nodelux"); wait(lambda: "ok" in sh("curl -s http://127.0.0.1:5601/health"), 60, 1)  # 次数记在内存里，从零开始
    check("平时从域名、IPv4、IPv6 都能登录", (go(DOM), go(V4), go(V6)) == ("能登录",) * 3, (go(DOM), go(V4), go(V6)))
    t0 = time.time(); r = [go(V6, "nope") for _ in range(12)]; note("IPv6 连着输错 12 次：", r)
    check("第 11 次起被锁住", r[:10] == ["INVALID_PASSWORD"] * 10 and r[10:] == [LOCK] * 2, r)
    note("这时用对的密码：", {"另一个 IPv6 直连的人": go(V6, src="2001:db8:9::3"), "在服务器本机打开（SSH 隧道）": go("http://127.0.0.1:5601", ns=False)})
    check("从域名进来的站长照常登录（用过的 IP、没用过的 IP）", (go(DOM), go(DOM, src="203.0.113.3")) == ("能登录",) * 2, (go(DOM), go(DOM, src="203.0.113.3")))
    check("IPv4 直连的照常登录", go(V4) == "能登录"); check("已经登录的不受影响", q.raw("GET", "/api/admin/v1/servers/overview")[0] == 200)
    # 再加上伪造来源：全站合计 100 次
    r = [go(V6, "nope", fwd=f"9.8.{i // 250}.{i % 250 + 1}") for i in range(105)]; check("每次换一个假来源：100 次后被拦住", r[0] == "INVALID_PASSWORD" and r[-1] == LOCK, r[-8:]); t1 = time.time()
    who = {"域名 + 最近登录过的 IP": go(DOM), "域名 + 从没登录过的 IP": go(DOM, src="203.0.113.4"), "IPv4 直连": go(V4)}; note("这时用对的密码：", who)
    check("假来源刷满 100 次后，站长从登录过的 IP 走域名还能进", who["域名 + 最近登录过的 IP"] == "能登录", who); check("IPv4 直连的不受影响", who["IPv4 直连"] == "能登录", who)
    a = wait(lambda: go(V6) == "能登录" and time.time() - t0, 700, 10); note("停手以后，IPv6 直连的过了", a and f"{a:.0f}", "秒能登录（从第一次输错算起）")
    check("锁 10 分钟自动解开", a and 580 <= a <= 660, a)
    b = wait(lambda: go(DOM, src="203.0.113.4") == "能登录" and time.time() - t1, 700, 10); note("没登录过的 IP 走域名，停手后过了", b and f"{b:.0f}", "秒能登录"); check("合计次数也是 10 分钟内解开", b and b <= 660, b)
    sh("rm -f /etc/nginx/conf.d/nlx.conf; systemctl stop nginx")


sh("systemctl start docker")
if "iperf" in WHICH:
    print("== 不同系统自带的 iperf3 版本", flush=True)
    p = Panel(18900, W + "/ip"); p.start(); p.first(); srv = subprocess.Popen(["iperf3", "-s", "-p", "15301"], stdout=subprocess.DEVNULL)
    IMG = {"ubuntu:18.04": "apt", "centos:7": "yum7", "ubuntu:20.04": "apt", "ubuntu:22.04": "apt", "debian:12": "apt", "debian:13": "apt", "alpine:latest": "apk", "almalinux:8": "dnf", "fedora:latest": "dnf"}
    cmd = {"apt": "apt-get update -qq >/dev/null 2>&1; apt-get install -y -qq iperf3 >/dev/null 2>&1", "apk": "apk add -q iperf3", "dnf": "dnf install -y -q iperf3 >/dev/null 2>&1",
           "yum7": "sed -i 's/mirrorlist/#mirrorlist/; s|#baseurl=http://mirror.centos.org|baseurl=http://vault.centos.org|' /etc/yum.repos.d/*.repo; yum install -y -q iperf3 >/dev/null 2>&1"}
    for i, (im, k) in enumerate(IMG.items()):
        n = f"ipf{i}"; sh(["docker", "rm", "-f", n]); sh(["docker", "run", "-d", "--name", n, "--network", "host", "-v", f"{AGENT}:/agent:ro", im, "sleep", "9999"], 300); sh(["docker", "exec", n, "sh", "-c", cmd[k]], 300)
        v = sh(["docker", "exec", n, "sh", "-c", "iperf3 --version | head -1"]); tok = p.enroll(); o = sh(["docker", "exec", n, "/agent", "register", "--panel", p.b, "--key", tok, "--config", "/a.json"]); m = re.search(r'"sid": "([a-z0-9]+)"', sh(["docker", "exec", n, "cat", "/a.json"]))
        if not check(f"{im}（{v}）：探针能注册", m, o):
            continue
        sid = m.group(1); sh(["docker", "exec", "-d", n, "/agent", "run", "--config", "/a.json"]); p.online(sid)
        for t, b in {"TCP": {}, "TCP 4 线程": {"parallel": 4}, "反向": {"reverse": True}, "UDP": {"protocol": "udp"}}.items():
            r = p.post(f"/api/admin/v1/servers/{sid}/iperf3/diagnose", {"host": "127.0.0.1", "port": 15301, "time": 2, "parallel": 1, "protocol": "tcp", "reverse": False, **b}); tid = (r.get("data") or {}).get("taskId") or (r.get("data") or {}).get("id", ""); d = {}

            def f():
                global d
                d = p.get(f"/api/admin/v1/servers/{sid}/manual-diagnosis/tasks/{tid}").get("data") or {}; return d.get("status") in ("completed", "done", "failed", "canceled", "expired")
            wait(f, 30, .5); res = d.get("result") or {}; tot = res.get("total") or {}
            check(f"{im}：{t} 测出带宽", res.get("success") and (tot.get("bitrate") or 0) > 1, json.dumps(d, ensure_ascii=False)[:400] or r); note(f"{im} {t}：{tot.get('bitrate', 0):.0f} Mbps，重传 {tot.get('retr')}，丢包 {tot.get('lossPct')}") if tot else None
        sh(["docker", "rm", "-f", n])
    srv.terminate(); p.stop()

if "install" in WHICH:
    print("== 一键安装、改端口、升级、IPv6 访客", flush=True)
    image(); os.makedirs(W + "/rel/" + VER, exist_ok=True); sh(f"cp -r {SRC}/dist/{VER}/. {W}/rel/{VER}/; docker save nodelux/nodelux:{VER} | gzip -1 > {W}/rel/{VER}/nodelux-image-{VER}-linux-amd64.tar.gz; cd {W}/rel/{VER} && sha256sum nodelux-image-{VER}-linux-amd64.tar.gz > nodelux-image-{VER}-linux-amd64.tar.gz.sha256", 600)
    open(W + "/rel/manifest.json", "w").write(json.dumps({"stable": VER, "dev": VER})); subprocess.Popen([sys.executable, SRC + "/scripts/check/fakegh.py", "--listen", "127.0.0.1:18111", "--site-url", SU, "--releases", W + "/rel"], stdout=open(W + "/site.log", "w"), stderr=subprocess.STDOUT); wait(lambda: sh(f"curl -s {SU}/health"), 20)
    I = "/opt/nodelux-check"; inst = lambda a="": sh(f"curl -fsSL {SU}/install.sh | bash -s -- {a}", 600); o = inst(f"--port=5599 --install-dir={I}"); check("安装完成", "安装完成" in o, o[-800:])
    p = DP(5599); check("登录", p.first()); sid = p.add("升级前的节点")
    o = sh("nlx update --port=5601", 600); q = DP(5601); q.cj, q.op = p.cj, p.op; check("换端口：新端口能用，登录还在，数据还在", "设置已生效" in o and q.token() and sid in json.dumps(q.get("/api/admin/v1/servers/overview")), o[-500:]); check("换端口：旧端口已经关掉", sh("curl -s -o /dev/null -m 3 -w '%{http_code}' http://127.0.0.1:5599/")[:3] == "000")
    open(I + "/docker-compose.override.yml", "w").write("services:\n  nodelux:\n    ports: !override\n      - \"127.0.0.1:5602:8080\"\n"); o = sh(f"cd {I} && docker compose -p nodelux up -d 2>&1"); check("自己在 docker-compose.override.yml 里换端口也行", wait(lambda: "ok" in sh("curl -s http://127.0.0.1:5602/health"), 60, 1), o); note("这时 nlx status：", sh("nlx status")[-200:]); os.remove(I + "/docker-compose.override.yml")
    # IPv6 访客直接访问端口：Docker 的转发会把来源变成网桥地址
    o = sh("nlx ip on", 600); note(sh("docker port nodelux")); host6 = sh("ip -6 addr show scope global | grep -oE 'inet6 [0-9a-f:]+' | grep -v 'inet6 f[cd]' | head -1").replace("inet6 ", "")
    sh("ip netns add v6c; ip link add d0 type veth peer name d1 netns v6c; ip addr add 203.0.113.1/24 dev d0; ip -6 addr add 2001:db8:9::1/64 dev d0 nodad; ip link set d0 up; ip netns exec v6c sh -c 'ip link set lo up; ip addr add 203.0.113.2/24 dev d1; ip -6 addr add 2001:db8:9::2/64 dev d1 nodad; ip link set d1 up'")
    q = DP(5601); q.login(); bad = lambda base, *h: sh(["ip", "netns", "exec", "v6c", "curl", "-s", "-m", "8", *sum([["-H", x] for x in h], []), "-H", "Content-Type: application/json", "-d", '{"originalPassword":"nope"}', base + "/login"])
    def last():
        a = q.get("/api/admin/audit/logs?eventType=login_failure"); m = [(x.get("event_data") or {}).get("ip") for x in ((a.get("data") or a).get("logs") or (a.get("data") or a).get("items") or []) if isinstance(x, dict)] or re.findall(r'"ip": "([^"]*)"', json.dumps(a)); return m[0] if m and m[0] else ""
    r = bad("http://203.0.113.1:5601"); check("IPv4 访客直连端口：记录的是真实 IP", last() == "203.0.113.2", (last(), r[:100]))
    r = bad("http://203.0.113.1:5601", "X-Forwarded-For: 9.9.9.9"); check("IPv4 访客伪造来源 IP 没用", last() == "203.0.113.2", last())
    r = bad("http://[2001:db8:9::1]:5601"); note("IPv6 访客直连端口（Docker 默认网络只有 IPv4，来源会变成网关），记录的 IP：", last())
    # 来源是网关时，转发头能随便写：换着假地址猜密码，全站合计最多 100 次
    codes = [json.loads(bad("http://[2001:db8:9::1]:5601", f"X-Forwarded-For: 9.9.{i // 250}.{i % 250 + 1}") or "{}").get("errorCode") for i in range(115)]
    check("IPv6 访客每次换一个假来源猜密码：100 次以后被拦住", codes[5] == "INVALID_PASSWORD" and set(codes[-10:]) == {"TOO_MANY_ATTEMPTS"}, codes[-12:])
    lockout(q)
    # database.json 写错：容器里日志写的要是服务器上的位置，照着提示做就能好
    f = I + "/data/database.json"; open(f, "w").write('{\n  "type": "postgresql"\n  "postgresql": {"host": "127.0.0.1"}\n}\n'); sh(f"chown 10001:10001 {f}; docker restart nodelux"); time.sleep(8); lg = q.tail(); note("database.json 写错时 docker logs：", lg[-600:])
    check("database.json 写错：面板不启动，日志说清楚文件在哪、第几行、怎么改", "ok" not in sh("curl -s -m 3 http://127.0.0.1:5601/health") and all(x in lg for x in ("/opt/nodelux/data/database.json", "第 3 行", "nlx restart")), lg)
    os.rename(f, f + ".bak"); o = sh("nlx restart", 200); check("照提示改名、再 nlx restart：能用，原来的数据都在", wait(lambda: "ok" in sh("curl -s http://127.0.0.1:5601/health"), 60, 1) and (q.token() or q.login()) and sid in json.dumps(q.get("/api/admin/v1/servers/overview")), o[-300:] + q.tail())
    # 从已发布的旧版本升级（旧数据是直装版攒的，拷过来属于 root）
    old = "0.1.1"; sh(f"mkdir -p {W}/old; curl -fsSL https://github.com/Aoliao-aoliao/nodelux/releases/download/v{old}/nodelux-{old}-linux-amd64.tar.gz | tar xz -C {W}/old", 300); ox = (glob.glob(W + "/old/**/nodelux-panel", recursive=True) + [""])[0]
    if check("下载已发布的旧版本", ox):
        c = W + "/oimg"; sh(f"mkdir -p {c}; cp -r {os.path.dirname(ox)}/. {c}/; cp {SRC}/Dockerfile.release {c}/Dockerfile; cp {SRC}/deploy/entrypoint.sh {c}/; mkdir -p {c}/data; touch {c}/data/.keep"); o = sh(f"docker build -q -t nodelux/nodelux:{old} {c}", 600)
        note("旧版镜像放到更新源：", sh(f"mkdir -p {W}/rel/{old}; docker save nodelux/nodelux:{old} | gzip -1 > {W}/rel/{old}/nodelux-image-{old}-linux-amd64.tar.gz; cd {W}/rel/{old} && sha256sum nodelux-image-{old}-linux-amd64.tar.gz > nodelux-image-{old}-linux-amd64.tar.gz.sha256; ls -l", 600)[-200:])
        sh("nlx uninstall --purge-data --yes", 200); sh(f"docker load < {W}/rel/{VER}/nodelux-image-{VER}-linux-amd64.tar.gz", 300); o = inst(f"--port=5599 --install-dir={I} --image-tag={old}"); check("装已发布的旧版本", "安装完成" in o, o[-600:]); p = DP(5599); p.first(); sid = p.add("旧版的节点"); note("旧版数据目录：", sh(f"ls -ln {I}/data | head -8"))
        tag = lambda: sh("docker inspect -f '{{.Config.Image}}' nodelux").split(":")[-1]
        o = inst(f"--update --auto --install-dir={I}"); check("装的时候写了版本号的，每天的自动更新不动它", tag() == old, (tag(), o[-300:]))
        o = sh("nlx update", 600); p.token(); check("nlx update 从旧版升级：数据、登录都在", f"已升级到 {VER}" in o and sid in json.dumps(p.get("/api/admin/v1/servers/overview")), o[-600:]); check("升级前自动备份了数据库", sh(f"ls {I}/data/backups/protection/"), sh(f"ls -R {I}/data/backups")); check("升级后数据目录都归容器用户", not sh(f"find {I}/data ! -uid 10001 | head -3"), sh(f"find {I}/data ! -uid 10001 | head -3"))
        a = sh(["docker", "exec", "nodelux", "sh", "-c", "ls /data/agents | wc -l"]); note("数据目录里的探针安装包：", a, "个"); check("日志没有报错", not p.errors(), p.errors()[:3])
    sh("nlx uninstall --purge-data --yes; ip netns del v6c", 200)

if "bind" in WHICH:
    print("== 自己写 docker run / compose，数据目录属于 root", flush=True)
    image(); sh("docker rm -f nxb"); sh(f"docker run -d --name nxb -p 127.0.0.1:5603:8080 -v {W}/bind:/data nodelux/nodelux:{VER}"); time.sleep(6); lg = sh("docker logs nxb"); note("目录是 Docker 自动建的（属于 root）时：", sh("docker inspect -f '{{.State.Status}} 重启 {{.RestartCount}}' nxb"), lg[-300:])
    okk = "ok" in sh("curl -s -m 3 http://127.0.0.1:5603/health"); check("数据目录没有写权限时：要么能用，要么日志用中文说清楚怎么改", okk or re.search(r"[一-鿿]", lg) and "chown" in lg, lg[-500:])
    sh(f"chown -R 10001:10001 {W}/bind; docker restart nxb"); check("改好属主后能启动", wait(lambda: "ok" in sh("curl -s http://127.0.0.1:5603/health"), 40, 1), sh("docker logs --tail 5 nxb")); sh("docker rm -f nxb")
    sh(f"docker volume rm nxv; docker run -d --name nxv -p 127.0.0.1:5604:8080 -v nxv:/data nodelux/nodelux:{VER}"); check("用 Docker 数据卷（不挂目录）直接能用", wait(lambda: "ok" in sh("curl -s http://127.0.0.1:5604/health"), 40, 1), sh("docker logs --tail 5 nxv")); sh("docker rm -f nxv; docker volume rm nxv")

if "pg" in WHICH:
    print("== 面板和 PostgreSQL 写在同一个 compose 里", flush=True)
    image()
    for pv in ("postgres:16-alpine", "postgres:18"):
        d = f"{W}/pg-{pv.split(':')[1]}"; os.makedirs(d); mnt = "/var/lib/postgresql" if pv.endswith(":18") else "/var/lib/postgresql/data"
        open(d + "/docker-compose.yml", "w").write(f"""services:
  nodelux:
    image: nodelux/nodelux:{VER}
    container_name: nxpg
    restart: unless-stopped
    ports: ["127.0.0.1:5605:8080"]
    volumes: ["ndata:/data"]
    environment: {{ TZ: Asia/Shanghai, DB_TYPE: postgresql, DATABASE_URL: "postgresql://nlx:p%40ss@db:5432/nlx" }}
  db:
    image: {pv}
    restart: unless-stopped
    environment: {{ POSTGRES_USER: nlx, POSTGRES_PASSWORD: "p@ss", POSTGRES_DB: nlx }}
    volumes: ["pdata:{mnt}"]
volumes: {{ ndata: {{}}, pdata: {{}} }}
""")
        dc = lambda a, t=300: sh(f"cd {d} && docker compose {a}", t); o = dc("up -d 2>&1"); p = DP(5605, "nxpg"); check(f"{pv}：一条命令起来，面板等到数据库好了再启动", p.healthy(90), o[-300:] + p.tail()); check(f"{pv}：登录", p.first()); sid = p.add("容器里的节点")
        s = p.get("/admin/postgresql-status"); s = s.get("data") or s; check(f"{pv}：确实在用 PostgreSQL，网页上不能切换", s.get("currentMode") == "postgresql" and s.get("switch_guide", {}).get("envControlled") is True, s); j, name = p.backup(); check(f"{pv}：能备份", bool(name), j)
        dc("restart 2>&1"); p.healthy(120); check(f"{pv}：两个容器一起重启后自动恢复，数据和登录都在", p.token() and sid in json.dumps(p.get("/api/admin/v1/servers/overview")), p.tail()); dc("stop db"); time.sleep(5); c = p.raw("GET", "/api/admin/v1/servers/overview", timeout=30)[0]; dc("start db"); ok = wait(lambda: p.raw("GET", "/api/admin/v1/servers/overview", timeout=8)[0] == 200, 60, 1); check(f"{pv}：数据库容器停一下再起来，面板自己恢复", ok, (c, p.tail()))
        dc("down && docker compose up -d 2>&1"); check(f"{pv}：down 再 up 数据还在", p.healthy(120) and p.token() and sid in json.dumps(p.get("/api/admin/v1/servers/overview")), p.tail()); check(f"{pv}：健康检查 healthy", wait(lambda: "healthy" in sh("docker inspect -f '{{.State.Health.Status}}' nxpg"), 60, 2), sh("docker inspect -f '{{json .State.Health}}' nxpg")[-300:]); dc("down -v")

if "v6only" in WHICH:
    print("== 只有 IPv6 的 Docker 网络", flush=True)
    image(); note(sh("docker version --format '{{.Server.Version}}'")); sh("docker rm -f nx6 ag6; docker network rm only6"); o = sh("docker network create --ipv6 --ipv4=false --subnet fd00:6666::/64 only6"); note("建网络：", o)
    if not re.fullmatch(r"[0-9a-f]{64}", o):
        check("这个 Docker 版本支持只有 IPv6 的网络", False, o)
    else:
        sh(f"docker run -d --name nx6 --network only6 -p 5606:8080 -v {W}/v6:/data nodelux/nodelux:{VER}; mkdir -p {W}/v6; chown -R 10001:10001 {W}/v6; docker restart nx6"); p = DP(5606, "nx6", "http://[::1]:5606"); p.local = p.b  # 只有 IPv6 的网络，Docker 只在宿主机的 IPv6 地址上开端口
        check("面板在只有 IPv6 的网络里能启动", p.healthy(60), p.tail()); note(sh("docker exec nx6 ip addr | grep inet"), sh("docker port nx6"))
        check("从宿主机的 [::1] 能访问、登录", p.first(), p.tail()); note("宿主机的 127.0.0.1：", sh("curl -s -m 3 -o /dev/null -w '%{http_code}' http://127.0.0.1:5606/health")); a6 = sh("docker inspect -f '{{range .NetworkSettings.Networks}}{{.GlobalIPv6Address}}{{end}}' nx6"); check("用容器的 IPv6 地址能访问", "ok" in sh(f"curl -s -m 5 'http://[{a6}]:8080/health'"), a6); check("健康检查 healthy", wait(lambda: "healthy" == sh("docker inspect -f '{{.State.Health.Status}}' nx6"), 60, 2), sh("docker inspect -f '{{json .State.Health}}' nx6")[-300:])
        for i, base in enumerate((f"http://[{a6}]:8080", "http://nx6:8080")):
            n = f"ag6{i}"; sh(["docker", "rm", "-f", n]); sh(["docker", "run", "-d", "--name", n, "--network", "only6", "-v", f"{AGENT}:/agent:ro", "debian:12-slim", "sleep", "9999"], 200); o = sh(["docker", "exec", n, "/agent", "register", "--panel", base, "--key", p.enroll(), "--config", "/a.json"]); m = re.search(r'"sid": "([a-z0-9]+)"', sh(["docker", "exec", n, "cat", "/a.json"])); sid = m.group(1) if m else ""
            sh(["docker", "exec", "-d", n, "/agent", "run", "--config", "/a.json"]); check(f"同一个网络里的探针用 {'IPv6 地址' if i == 0 else '容器名'} 能注册、上线", sid and p.online(sid), o[-300:]); d = json.dumps(p.get(f"/api/admin/v1/servers/{sid}/detail"), ensure_ascii=False); note("节点地址：", re.findall(r'"(?:host|ipv6|ip)": "([^"]*)"', d)[:4]); sh(["docker", "rm", "-f", n])
        check("日志没有报错", not p.errors(), p.errors()[:3]); sh("docker rm -f nx6; docker network rm only6")
done()
