#!/usr/bin/env python3
"""真实反向代理：配置原样取自用户文档、后台生成的片段和 1Panel 官方模板，逐项测：
https 访问、http 跳转、HTTP/2、登录 Cookie、真实来源 IP、WebSocket 实时推送、探针主动连接、终端长时间不动、
大文件上传、通行密钥来源地址、强制 HTTPS、前后台域名分离、特殊网络安装。
用法（在 cli 网络命名空间里、root）：proxy.py nginx,caddy,openresty,1panel,baota,traefik,npm,split-nginx,split-1panel,split-caddy,inner"""
import json, os, re, shutil, ssl, subprocess, sys, threading, time, urllib.parse, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)) + "/lib")
import docconf
from ws import WS, Term
from panel import Panel, check, done, note, sh, wait, PW, AGENT

HERE = os.path.dirname(os.path.abspath(__file__))
W, IP = "/tmp/nlx-px", "203.0.113.1"
WHICH = (sys.argv[1] if len(sys.argv) > 1 else "nginx,caddy").split(",")
host = lambda c, t=300: sh(["nsenter", "-t", "1", "-n", "bash", "-c", c], timeout=t)
bg = lambda c, log: subprocess.Popen(["nsenter", "-t", "1", "-n", "bash", "-c", c], stdout=open(log, "a"), stderr=subprocess.STDOUT, start_new_session=True)
sh(f"pkill -f 'listen :5555'; rm -rf {W}"); os.makedirs(W)
note("我是：", sh("ip -4 -o addr show v1 | awk '{print $4}'"))
p = Panel(5555, W + "/p", base="https://status.example.com", listen=":5555")
p.local, p.pre = f"http://{IP}:5555", ["nsenter", "-t", "1", "-n"]
check("面板启动", p.start(loop=True), p.tail())
q = Panel(5555, W + "/p", base=p.local, listen=":5555")  # 直连面板，用来做准备工作
check("登录", q.first())
q.reauth()
r = q.post("/admin/servers/add", {"name": "终端机", "status": 1, "data": {"ssh": {"host": "127.0.0.1", "port": 2222, "user": "term"}}})
TSID = re.search(r'"sid": "([a-z0-9]+)"', json.dumps(r)).group(1)
theme = W + "/t"; os.makedirs(theme)


def upload(pan, path, field, name, size, extra=None, fill=None):
    """表单上传一个大文件，返回 (状态码, 内容, 用时)。"""
    f = f"{W}/up.bin"
    with open(f, "wb") as o:
        o.write(fill or os.urandom(size))
    ck = "; ".join(f"{c.name}={c.value}" for c in pan.cj); t0 = time.time()
    out = sh(["curl", "-sk", "-m", "200", "-w", "\n%{http_code}", "-H", "Cookie: " + ck, "-H", "X-CSRF-Token: " + pan.csrf, "-H", "Origin: " + pan.b, "-F", f"{field}=@{f};filename={name}", pan.b + path], timeout=220)
    b, _, c = out.rpartition("\n")
    return int(c or 0), b[:400], time.time() - t0


def basic(name, base="https://status.example.com", h2=None, body_limit=128, redirect=True, ws=True):
    """一种反向代理要过的全部检查。"""
    print(f"== {name}", flush=True)
    dom = base.split("//")[1]
    ok = wait(lambda: sh(["curl", "-s", "-o", "/dev/null", "-w", "%{http_code}", base + "/"]) == "200", 60, 1)
    o = sh(["curl", "-s", "-o", "/dev/null", "-w", "%{http_code} HTTP/%{http_version} 校验%{ssl_verify_result}", base + "/"])
    if not check(f"{name}：https 能打开首页，证书没问题", ok and "校验0" in o, o + sh(["curl", "-sv", base + "/"])[-600:]):
        return False
    note("协议：", o)
    if h2 is not None:
        check(f"{name}：支持 HTTP/2", ("HTTP/2" in o) == h2, o)
    if redirect:
        o = sh(["curl", "-s", "-o", "/dev/null", "-w", "%{http_code} %{redirect_url}", f"http://{dom}/stats/abc?x=1"]); check(f"{name}：http 自动跳到 https 的同一个页面", re.match(r"30[178] ", o) and f"{base}/stats/abc?x=1" in o, o)
    pan = Panel(5555, W + "/p", base=base, listen=":5555"); pan.local = p.local
    check(f"{name}：能登录后台", pan.login(), p.tail(300))
    ck = [c for c in pan.cj if "sess" in c.name.lower() or c.has_nonstandard_attr("HttpOnly")]
    check(f"{name}：登录 Cookie 带 Secure、HttpOnly", ck and all(c.secure and c.has_nonstandard_attr("HttpOnly") for c in ck), [(c.name, c.secure, c._rest) for c in pan.cj])
    a = pan.get("/api/admin/audit/logs?eventType=login_success"); rows = (a.get("data") or {}).get("logs") or (a.get("data") or {}).get("items") or a.get("logs") or []
    ips = [(x.get("event_data") or {}).get("ip") for x in rows if isinstance(x, dict)]; check(f"{name}：登录记录里是访客的真实 IP", ips and ips[0] == "203.0.113.2", (ips[:3], str(a)[:300]))
    r = sh(["curl", "-s", "-H", "X-Forwarded-For: 9.9.9.9", "-H", "X-Real-IP: 9.9.9.9", "-H", "Content-Type: application/json", "-d", '{"originalPassword":"nope"}', base + "/login"])
    a = pan.get("/api/admin/audit/logs?eventType=login_failure"); s0 = json.dumps(a)[:1500]; check(f"{name}：访客伪造来源 IP 没用", "9.9.9.9" not in s0 and "203.0.113.2" in s0, s0[:400])
    r = pan.post("/admin/setting", {"debug": False}); check(f"{name}：后台能保存设置（没被当成跨站请求）", r.get("success") is True, r)
    v = WS(pan, "/ws/stats?view=home&enc=deflate"); n0 = v.frames(8)
    if not ws:
        note(f"{name}：没开 WebSocket 时：", v.err)
        return pan
    check(f"{name}：首页实时推送（WebSocket）能连上、有数据", v.c and n0 >= 1, (n0, v.err))
    conf = f"{W}/agent-{re.sub('[^a-z0-9]', '', name.lower())}.json"
    m0 = os.path.getsize(p.log); sid = pan.agent(conf, base=base); check(f"{name}：探针主动连接，上线", pan.online(sid, 40), open(conf + ".log").read()[-400:] if os.path.exists(conf + ".log") else "没注册上")
    log = open(p.log, errors="replace").read()[m0:]; check(f"{name}：探针的来源 IP 正确", re.search(r"agent online.*ip=203\.0\.113\.2", log), re.findall(r"agent online.*", log)[-1:])
    n1 = v.frames(12); check(f"{name}：探针上报后，首页持续收到推送", n1 >= 3, (n1, v.err))
    pan.reauth(); t = Term(pan, TSID); check(f"{name}：网页终端能打开、能执行命令", t.said, (t.auth, t.err, t.text[-300:]))
    # 100 MB 以内的素材、50 MB 主题包、分片上传的备份
    size = min(body_limit, 95) - 5
    c, b, dt = upload(pan, "/api/admin/public-files/upload", "file", f"big-{int(time.time())}.png", size << 20); check(f"{name}：上传 {size} MB 素材", c == 200, (c, b, f"{dt:.0f}s"))
    if body_limit < 100:
        c, b, dt = upload(pan, "/api/admin/public-files/upload", "file", f"big-{int(time.time())}.png", 95 << 20); note(f"{name}：上传 95 MB 素材 → {c} {b[:120]!r}")
    c, b, dt = upload(pan, "/api/admin/frontend-theme/upload", "package", "t.zip", 45 << 20); check(f"{name}：45 MB 主题包能传到面板（随机内容，应提示不是有效的包）", c == 400 and "THEME_INVALID" in b, (c, b))
    pan.reauth(); blob = os.urandom(40 << 20); up = pan.post("/admin/db/restore/upload/init", {"filename": "x.db.gz", "size": len(blob)}); cs = up.get("chunkSize") or len(blob)
    bad = [i for i in range(0, len(blob), cs) if pan.req("POST", f"/admin/db/restore/upload/chunk?uploadId={up.get('uploadId')}&index={i // cs}", raw=blob[i:i + cs], ctype="application/octet-stream").get("success") is not True]
    check(f"{name}：40 MB 备份分片上传（每片 {cs >> 20} MB）", not bad and up.get("uploadId"), (up, len(bad))); pan.post("/admin/db/restore/upload/abort", {"uploadId": up.get("uploadId")})
    # 通行密钥
    r = pan.post("/api/admin/v1/auth/passkeys/actions/start", {}); note("通行密钥开始注册：", json.dumps(r, ensure_ascii=False)[:200])
    check(f"{name}：通行密钥认的域名是访客看到的域名", f'"id": "{dom.split(":")[0]}"' in json.dumps(r), r)
    # 强制 HTTPS + HSTS + 安全 Cookie
    s0 = pan.get("/api/admin/security/http-settings"); cur = s0.get("data") or s0.get("settings") or s0
    r = pan.post("/api/admin/security/http-settings", {**{k: v for k, v in cur.items() if isinstance(v, bool)}, "enableHSTS": True, "forceHTTPS": True, "forceSecureCookies": True}); check(f"{name}：强制 HTTPS、HSTS、安全 Cookie 能打开", (r.get("data") or {}).get("forceHTTPS") is True, r)
    o = sh(["curl", "-s", "-o", "/dev/null", "-D", "-", base + "/"]); check(f"{name}：开了强制 HTTPS 后首页正常，不会一直跳转", " 200" in o.split("\n")[0], o[:300]); check(f"{name}：带上了 HSTS 响应头", "strict-transport" in o.lower(), o[:600])
    x = WS(pan, "/ws/stats?view=home"); nx = x.frames(8); check(f"{name}：开了强制 HTTPS 后实时推送还能用", x.c and nx >= 1, (nx, x.err))
    x = WS(pan, f"/ws/stats/{sid}"); nx = x.frames(8); check(f"{name}：开了强制 HTTPS 后节点详情实时数据还能用", x.c and nx >= 1, (nx, x.err))
    r = pan.post("/api/admin/security/http-settings", {**{k: v for k, v in cur.items() if isinstance(v, bool)}, "enableHSTS": False, "forceHTTPS": False, "forceSecureCookies": False}); check(f"{name}：强制 HTTPS 能关掉", (r.get("data") or {}).get("forceHTTPS") is False, r)
    # 长时间不动
    n2 = len(re.findall(rf"agent online.*sid={sid}", open(p.log, errors="replace").read())); idle = 0
    if t.said:
        t.frames(2); time.sleep(95); idle = t.run(5); note(f"{name}：终端连着 95 秒什么都不发（浏览器实际每 25 秒发一次心跳）：", "还连着" if idle else "断了：" + t.err)
        t2 = Term(pan, TSID); end = time.time() + 80; okk = True
        while time.time() < end and okk:
            try:
                t2.c.send('{"type":"ping"}'); okk = t2.until("pong", 5); t2.text = ""; time.sleep(20)
            except Exception as e:
                okk = False; t2.err = str(e)
        check(f"{name}：网页终端有心跳时 80 秒不断、还能用", okk and t2.run(6), t2.err)
    else:
        note("终端没连上：", t.err); time.sleep(100)
    n3 = len(re.findall(rf"agent online.*sid={sid}", open(p.log, errors="replace").read())); check(f"{name}：探针一直没掉线重连", n3 == n2, (n2, n3))
    check(f"{name}：首页那条实时连接一直没断", v.frames(8) >= 1, v.err)
    sh(f"pkill -f 'run --config {conf}'")
    return pan


def free():
    host("systemctl stop nginx; pkill -x caddy; pkill -x nginx; docker rm -f openresty traefik npm; pkill -x openresty; true"); time.sleep(1)
    o = host("ss -ltnpH '( sport = :80 or sport = :443 )'; ss -tBnpH '( sport = :80 or sport = :443 )' 2>&1")
    if o.strip():
        note("80 / 443 还被占着：", o[:900])
    if "LISTEN" in o:  # 测试机自带的程序占着，不能去停它
        check("这台测试机的 80 / 443 被别的程序占着，测不了，换一台重跑", False, o[:300]); done()


CERT = "/etc/ssl/status.example.com/"
if "nginx" in WHICH:
    free(); os.makedirs("/etc/nginx/conf.d", exist_ok=True); open("/etc/nginx/conf.d/nodelux.conf", "w").write(docconf.nginx()); o = host("nginx -t && systemctl start nginx"); check("文档里的 Nginx 配置原样写进去，nginx -t 通过", "successful" in o, o)
    basic("Nginx（文档原样）", h2=False); os.remove("/etc/nginx/conf.d/nodelux.conf")
if "caddy" in WHICH:
    free(); open(W + "/Caddyfile", "w").write("{\n\tlocal_certs\n\tpki {\n\t\tca local {\n\t\t\troot {\n\t\t\t\tcert /etc/mytls/ca.pem\n\t\t\t\tkey /etc/mytls/ca.key\n\t\t\t}\n\t\t}\n\t}\n}\n" + docconf.caddy() + "\n")  # 只有签证书的方式不同：测试机没有公网域名
    note(host(f"caddy validate --config {W}/Caddyfile --adapter caddyfile 2>&1 | tail -2")); bg(f"caddy run --config {W}/Caddyfile --adapter caddyfile", W + "/caddy.log"); basic("Caddy（文档原样）", h2=True)
if "openresty" in WHICH:
    free(); os.makedirs(W + "/or", exist_ok=True); open(W + "/or/nodelux.conf", "w").write(docconf.nginx())
    note(host(f"docker run -d --name openresty --network host -v {W}/or:/etc/nginx/conf.d -v /etc/ssl:/etc/ssl openresty/openresty:alpine", 600)[-200:]); basic("OpenResty（文档的 Nginx 配置）", h2=False)
if "1panel" in WHICH or "split-1panel" in WHICH:
    free(); host(f"cd {W} && git clone -q --depth 1 --filter=blob:none --sparse https://github.com/1Panel-dev/appstore as && cd as && git sparse-checkout set apps/openresty", 300)
    vs = sorted(os.listdir(W + "/as/apps/openresty")); ver = [x for x in vs if x[0].isdigit()][-1]; app = f"{W}/as/apps/openresty/{ver}"; note("1Panel 应用商店里的 OpenResty：", ver)
    raw = lambda f: urllib.request.urlopen(f"https://raw.githubusercontent.com/1Panel-dev/1Panel/dev-v2/agent/cmd/server/nginx_conf/{f}", timeout=30).read().decode()

    def tpl(f):
        """下到文件里再读：接在管道后面的话，下到一半断了重试时，前半截内容和报错会混进模板，写出来的配置 nginx 起不来。"""
        for _ in range(3):
            o = host(f"curl -fsSL --retry 5 --retry-all-errors -o {W}/tpl-{f} https://raw.githubusercontent.com/1Panel-dev/1Panel/dev-v2/agent/cmd/server/nginx_conf/{f} 2>&1; echo rc=$?")
            s = open(f"{W}/tpl-{f}").read() if os.path.exists(f"{W}/tpl-{f}") else ""
            if o.strip().endswith("rc=0") and s.strip() and "curl: (" not in s:
                return s
            time.sleep(5)
        check("1Panel 官方模板没下载下来（GitHub 那边的问题），测不了，换一台重跑", False, o[-300:]); done()
    TPL = {f: tpl(f) for f in ("proxy.conf", "website_default.conf", "ssl.conf")}

    def site1p(dom, body=None):
        """照 1Panel 的做法建一个反向代理网站并开 HTTPS（http 自动跳 https）。"""
        d = f"{W}/www/sites/{dom}"; os.makedirs(d + "/log", exist_ok=True); os.makedirs(d + "/ssl", exist_ok=True); os.makedirs(d + "/proxy", exist_ok=True); os.makedirs(W + "/www/conf.d", exist_ok=True)
        shutil.copy(CERT + "fullchain.pem", d + "/ssl/"); shutil.copy(CERT + "privkey.pem", d + "/ssl/")
        loc = TPL["proxy.conf"].replace("location ^~ /test", "location ^~ /").replace("http://1panel.cloud/", "http://127.0.0.1:5555")
        open(d + "/proxy/root.conf", "w").write(body or loc)
        s = TPL["website_default.conf"].replace("ko.wp-1.com", dom).replace("/www/sites/domain/", f"/www/sites/{dom}/").replace("listen 80;", "listen 80;\n    listen 443 ssl;\n    http2 on;")
        sslc = TPL["ssl.conf"].replace("1panel.pro", dom)
        s = s.rstrip().rstrip("}") + f"\n    if ($scheme = http) {{ return 301 https://$host$request_uri; }}\n    include /www/sites/{dom}/proxy/*.conf;\n{sslc}\n}}\n"
        open(f"{W}/www/conf.d/{dom}.conf", "w").write(s)
        return s

    def run1p():
        env = "CONTAINER_NAME=openresty WEBSITE_DIR=" + W + "/www RESTY_CONFIG_OPTIONS_MORE= RESTY_ADD_PACKAGE_BUILDDEPS= CONTAINER_PACKAGE_URL="
        os.makedirs(W + "/www/stream.d", exist_ok=True); o = host(f"cd {app} && {env} docker compose up -d --no-build 2>&1 | tail -3", 600); time.sleep(4)
        return o + host("docker logs openresty 2>&1 | grep -E 'emerg|error' | tail -5")
if "1panel" in WHICH:
    note("网站配置：", site1p("status.example.com")[:1500]); note(run1p()); basic("1Panel（官方默认配置）", h2=True, body_limit=50)
if "baota" in WHICH:
    old = """location ^~ /
{
    proxy_pass http://127.0.0.1:5555;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
%s
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header REMOTE-HOST $remote_addr;
    add_header X-Cache $upstream_cache_status;
    set $static_filebt 0;
    if ( $uri ~* "\\.(gif|png|jpg|css|js|woff|woff2)$" )
    {
        set $static_filebt 1;
        expires 1m;
    }
    if ( $static_filebt = 0 )
    {
    add_header Cache-Control no-cache;
    }
}
""" % docconf.baota_ws()
    free(); open("/etc/nginx/conf.d/bt.conf", "w").write("client_max_body_size 50m;\nserver {\n    listen 80;\n    listen 443 ssl http2;\n    server_name status.example.com;\n    ssl_certificate " + CERT + "fullchain.pem;\n    ssl_certificate_key " + CERT + "privkey.pem;\n    if ($server_port !~ 443){ rewrite ^(/.*)$ https://$host$1 permanent; }\n    error_page 497 https://$host$request_uri;\n" + old + "}\n")
    o = host("nginx -t; systemctl start nginx"); note(o); basic("宝塔（常见反代模板 + 文档第 4、5 步加的行）", h2=True, body_limit=50); os.remove("/etc/nginx/conf.d/bt.conf")
if "traefik" in WHICH:
    free(); os.makedirs(W + "/tr", exist_ok=True)
    open(W + "/tr/traefik.yml", "w").write("entryPoints:\n  web:\n    address: ':80'\n    http:\n      redirections:\n        entryPoint: { to: websecure, scheme: https }\n  websecure:\n    address: ':443'\nproviders:\n  file: { filename: /etc/traefik/dyn.yml }\n")
    open(W + "/tr/dyn.yml", "w").write("http:\n  routers:\n    nodelux: { rule: 'Host(`status.example.com`)', service: nodelux, tls: {} , entryPoints: [websecure] }\n  services:\n    nodelux: { loadBalancer: { servers: [ { url: 'http://127.0.0.1:5555' } ] } }\ntls:\n  certificates:\n    - { certFile: " + CERT + "fullchain.pem, keyFile: " + CERT + "privkey.pem }\n")
    note(host(f"docker run -d --name traefik --network host -v {W}/tr:/etc/traefik -v /etc/ssl:/etc/ssl traefik:v3", 600)[-100:]); basic("Traefik v3（默认配置）", h2=True)
if "npm" in WHICH:
    free(); note(host(f"docker run -d --name npm -p 80:80 -p 443:443 -p 81:81 -v {W}/npm-data:/data -v {W}/npm-le:/etc/letsencrypt -e INITIAL_ADMIN_EMAIL=admin@example.com -e INITIAL_ADMIN_PASSWORD=changeme-1 jc21/nginx-proxy-manager:latest", 600)[-100:])
    api = f"http://{IP}:81/api"; tk = None

    def napi(m, path, body=None, files=None):
        a = ["curl", "-s", "-X", m, api + path] + (["-H", "Authorization: Bearer " + tk] if tk else [])
        if files:
            for k, v in files.items():
                a += ["-F", f"{k}=@{v}"]
        elif body is not None:
            a += ["-H", "Content-Type: application/json", "-d", json.dumps(body)]
        o = sh(a)
        try:
            return json.loads(o)
        except ValueError:
            return {"_raw": o[:300]}
    for pw in ("changeme-1", "changeme"):
        tk = tk or wait(lambda: napi("POST", "/tokens", {"identity": "admin@example.com", "secret": pw}).get("token"), 120 if pw == "changeme-1" else 20, 2)
    if not check("Nginx Proxy Manager 装好、能登录它的后台", tk, sh("curl -s " + api + "/")):
        note(host("docker ps -a --format '{{.Names}} {{.Status}}'; docker logs --tail 40 npm 2>&1")[-3000:])
    ct = napi("POST", "/nginx/certificates", {"provider": "other", "nice_name": "t"}); napi("POST", f"/nginx/certificates/{ct.get('id')}/upload", files={"certificate": CERT + "fullchain.pem", "certificate_key": CERT + "privkey.pem"})
    ph = napi("POST", "/nginx/proxy-hosts", {"domain_names": ["status.example.com"], "forward_scheme": "http", "forward_host": "172.17.0.1", "forward_port": 5555, "certificate_id": ct.get("id"), "ssl_forced": True, "http2_support": True, "block_exploits": True, "caching_enabled": True,
              "allow_websocket_upgrade": False, "access_list_id": 0, "hsts_enabled": False, "hsts_subdomains": False, "advanced_config": "", "locations": [], "meta": {}}); note("建代理：", str(ph)[:200])
    basic("Nginx Proxy Manager（没勾 Websockets Support）", h2=True, ws=False)
    r = napi("PUT", f"/nginx/proxy-hosts/{ph.get('id')}", {"allow_websocket_upgrade": True}); time.sleep(3); note("生成的配置：", host("docker exec npm sh -c 'cat /data/nginx/proxy_host/*.conf /etc/nginx/conf.d/include/proxy.conf'")[:3000])
    basic("Nginx Proxy Manager（勾了 Websockets Support）", h2=True)


def snippets(origin="127.0.0.1:5555"):
    r = q.post("/api/admin/security/domain-split/snippets", {"frontendDomain": "front.example.com", "backendDomain": "admin.example.com", "sourceOrigin": origin})
    return (r.get("data") or {}).get("snippets") or r.get("snippets") or r.get("data") or r


def split(name):
    """前后台域名分离：预检、启用、前台看不到后台、后台能用、关掉。"""
    print(f"== {name}", flush=True)
    F, A = "https://front.example.com", "https://admin.example.com"
    ok = wait(lambda: sh(["curl", "-s", "-o", "/dev/null", "-w", "%{http_code}", A + "/"]) == "200", 40, 1); check(f"{name}：两个站点都能打开", ok and sh(["curl", "-s", "-o", "/dev/null", "-w", "%{http_code}", F + "/"]) == "200", sh(["curl", "-sv", A + "/"])[-500:])
    for d in ("front", "admin"):
        o = sh(["curl", "-s", "-o", "/dev/null", "-w", "%{http_code} %{redirect_url}", f"http://{d}.example.com/stats/"]); check(f"{name}：http://{d} 自动跳到 https 的同一个页面", re.fullmatch(rf"30[178] https://{d}\.example\.com/stats/", o), o)
    pan = Panel(5555, W + "/p", base=A, listen=":5555"); pan.local = p.local; check(f"{name}：从后台域名登录", pan.login()); pan.reauth()
    d = {"frontendDomain": "front.example.com", "backendDomain": "admin.example.com", "sourceOrigin": "127.0.0.1:5555"}
    r = pan.post("/api/admin/security/domain-split/precheck", d); ck = re.findall(r'"passed": (true|false)', json.dumps(r)); check(f"{name}：预检 5 项全部通过", ck.count("true") == 5 and "false" not in ck, r)
    r = pan.post("/api/admin/security/domain-split/enable", d); check(f"{name}：能启用", r.get("success") is True, r)
    code = lambda u, *x: sh(["curl", "-s", "-o", "/dev/null", "-w", "%{http_code}", *x, u])
    check(f"{name}：前台能看状态页", code(F + "/") == "200"); got = {u: code(F + u) for u in ("/admin", "/login", "/api/admin/settings/overview", "/logout", "/mcp", "/oauth/authorize")}; check(f"{name}：前台域名打不开后台", set(got.values()) == {"404"}, got)
    check(f"{name}：后台域名照常", pan.raw("GET", "/api/admin/v1/servers/overview")[0] == 200); check(f"{name}：用 IP 打不开后台", code(p.local + "/login") == "404", code(p.local + "/login"))
    v = Panel(5555, W + "/p", base=F, listen=":5555"); x = WS(v, "/ws/stats?view=home"); check(f"{name}：前台实时推送正常", x.c and x.frames(8) >= 1, x.err); x = WS(pan, "/ws/stats?view=home"); check(f"{name}：后台实时推送正常", x.c and x.frames(8) >= 1, x.err)
    conf = f"{W}/agent-{re.sub('[^a-z0-9]', '', name.lower())}.json"; sid = pan.agent(conf, base=F); check(f"{name}：探针用前台域名能接入、上报", pan.online(sid, 40), open(conf + ".log").read()[-300:] if os.path.exists(conf + ".log") else "没注册上"); sh(f"pkill -f 'run --config {conf}'")
    c, b, dt = upload(pan, "/api/admin/public-files/upload", "file", f"sp-{int(time.time())}.png", 90 << 20); check(f"{name}：后台能上传 90 MB 素材", c == 200, (c, b))
    bad = front_page(F, sid); check(f"{name}：前台页面打开后没有请求失败", not bad, bad)
    r = pan.post("/api/admin/security/domain-split/disable", {}); check(f"{name}：能关闭分离", r.get("success") is True, r); q.login()


def front_page(base, sid):
    """用真浏览器打开前台首页、节点详情、网络质量、服务状态，收集失败的请求和控制台报错。"""
    js = W + "/pw/f.js"
    if not os.path.exists(W + "/pw/node_modules"):
        os.makedirs(W + "/pw", exist_ok=True); host(f"cd {W}/pw && npm init -y >/dev/null && npm i -s playwright-core@1.49 >/dev/null", 200)
    open(js, "w").write("""const {chromium}=require('playwright-core');(async()=>{const b=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox','--ignore-certificate-errors']});const p=await b.newPage();const bad=[];
p.on('response',r=>{if(r.status()>=400)bad.push(r.status()+' '+r.url())});p.on('requestfailed',r=>{const e=r.failure().errorText;if(!/ERR_ABORTED/.test(e))bad.push(e+' '+r.url())});p.on('pageerror',e=>bad.push('脚本报错 '+e.message));
for(const u of process.argv.slice(3)){await p.goto(process.argv[2]+u,{waitUntil:'load',timeout:40000}).catch(e=>bad.push('打不开 '+u+' '+e.message.slice(0,100)));await p.waitForTimeout(4000)}console.log('BAD='+JSON.stringify([...new Set(bad)].filter(x=>x.includes('example.com')||/报错|打不开/.test(x))));await b.close()})()""")
    o = sh(["node", js, base, "/", f"/stats/{sid}", "/network-quality", "/service-status"], timeout=200); m = re.search(r"BAD=(.*)", o)
    return json.loads(m.group(1)) if m else [o[-400:]]


if "split-nginx" in WHICH:
    free(); sn = snippets()
    for k, d in (("nativeFrontendNginx", "front"), ("nativeBackendNginx", "admin")):
        t = sn[k].replace("# ssl_certificate     /path/to/fullchain.pem;", f"ssl_certificate     {CERT}fullchain.pem;").replace("# ssl_certificate_key /path/to/privkey.pem;", f"ssl_certificate_key {CERT}privkey.pem;"); open(f"/etc/nginx/conf.d/{d}.conf", "w").write(t)
    o = host("nginx -t; systemctl start nginx"); note("nginx -t：", o); check("生成的原生 Nginx 片段能通过检查", "successful" in o, o); split("域名分离：原生 Nginx 片段"); sh("rm -f /etc/nginx/conf.d/front.conf /etc/nginx/conf.d/admin.conf")
if "split-1panel" in WHICH:
    free(); sn = snippets(); sh(f"rm -f {W}/www/conf.d/*"); site1p("front.example.com", sn["panelFrontendNginx"]); site1p("admin.example.com", sn["panelBackendNginx"]); note(run1p()); host("docker restart openresty"); split("域名分离：1Panel 片段")
if "split-caddy" in WHICH:
    free(); sn = snippets(); open(W + "/Caddyfile2", "w").write("{\n\tlocal_certs\n\tpki {\n\t\tca local {\n\t\t\troot {\n\t\t\t\tcert /etc/mytls/ca.pem\n\t\t\t\tkey /etc/mytls/ca.key\n\t\t\t}\n\t\t}\n\t}\n}\n" + sn["caddyfile"]); o = host(f"caddy validate --config {W}/Caddyfile2 --adapter caddyfile 2>&1 | tail -3"); check("生成的 Caddyfile 能通过检查", "Valid configuration" in o, o)
    bg(f"caddy run --config {W}/Caddyfile2 --adapter caddyfile", W + "/caddy2.log"); split("域名分离：Caddy 片段")
if "inner" in WHICH:
    print("== 特殊网络安装：内网机器只能连反代机器", flush=True)
    # 面板在 https://status.example.com（文档的 Nginx 配置），反代机器 = 203.0.113.2（cli），内网机器 = 命名空间 lan（10.9.0.2，只能到 10.9.0.1）
    free(); open("/etc/nginx/conf.d/nodelux.conf", "w").write(docconf.nginx()); host("systemctl start nginx")
    sh("ip netns add lan; ip link add w0 type veth peer name w1; ip link set w1 netns lan; ip addr add 10.9.0.1/24 dev w0; ip link set w0 up"); sh("ip netns exec lan sh -c 'ip link set lo up; ip addr add 10.9.0.2/24 dev w1; ip link set w1 up'")
    os.makedirs(W + "/pw", exist_ok=True); host(f"cd {W}/pw && npm init -y >/dev/null && npm i -s playwright-core@1.49 >/dev/null", 200)
    open(W + "/pw/g.js", "w").write("""const {chromium}=require('playwright-core');(async()=>{const b=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox','--ignore-certificate-errors']});const p=await b.newPage({viewport:{width:1400,height:1000}});
const B='https://status.example.com';await p.goto(B+'/login');await p.fill('input[type=password]','Test-Pass-123');await p.keyboard.press('Enter');await p.waitForURL(/admin/,{timeout:20000}).catch(()=>{});
await p.evaluate(async()=>{const c=(document.documentElement.innerHTML.match(/"csrfToken":"([0-9a-f]{64})"/)||[])[1];await fetch('/api/admin/v1/auth/second-factor/reminder/actions/snooze',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':c},body:'{}'})});
await p.goto(B+'/admin/autodiscovery');await p.waitForTimeout(3000);const btn=p.getByText('特殊网络安装',{exact:true}).first();await btn.click({timeout:15000});await p.waitForTimeout(1000);
const inp=p.locator('input[placeholder*="http"]:visible').last();await inp.fill('http://10.9.0.1:8080');await p.waitForTimeout(800);
const grab=async()=>(await p.locator('pre:visible, textarea:visible, code:visible').allInnerTexts()).concat(await p.locator('textarea:visible').evaluateAll(a=>a.map(x=>x.value)));
let a=await grab();const c=p.getByText('Caddy',{exact:true}).first();if(await c.count()){await c.click().catch(()=>{});await p.waitForTimeout(500);a=a.concat(await grab())}
console.log('OUT='+JSON.stringify(a));await p.screenshot({path:process.argv[2]});await b.close()})().catch(e=>{console.log('ERR='+e.message);process.exit(1)})""")
    o = sh(["node", W + "/pw/g.js", W + "/inner.png"], timeout=120); m = re.search(r"OUT=(.*)", o); txt = json.loads(m.group(1)) if m else []; ng = next((x for x in txt if "proxy_pass" in x), ""); cd = next((x for x in txt if "reverse_proxy" in x), "")
    check("从后台「特殊网络安装」里取到 Nginx 和 Caddy 配置", ng and cd, o[-600:]); note(ng); note(cd)
    lan = lambda c, t=120: sh(["ip", "netns", "exec", "lan", "bash", "-c", c], timeout=t)
    for kind, conf in (("Nginx", ng), ("Caddy", cd)):
        if not conf:
            continue
        sh("pkill -f inner-proxy"); time.sleep(1)
        if kind == "Nginx":
            open(W + "/inner-proxy.conf", "w").write("user www-data;\npid " + W + "/inner.pid;\nevents {}\nhttp {\n" + "".join(f"{k}_temp_path {W}/inner-{k};\n" for k in ("proxy", "client_body", "fastcgi", "uwsgi", "scgi")) + "access_log " + W + "/inner.log;\nerror_log " + W + "/inner.err;\n" + conf + "\n}\n"); o = sh(f"nginx -t -c {W}/inner-proxy.conf"); check("特殊网络 Nginx 配置能通过检查", "successful" in o, o); subprocess.Popen(["nginx", "-g", "daemon off;", "-c", W + "/inner-proxy.conf"])
        else:
            open(W + "/inner-proxy.caddy", "w").write("{\n\tadmin off\n}\n" + conf + "\n"); o = sh(f"caddy validate --config {W}/inner-proxy.caddy --adapter caddyfile 2>&1 | tail -2"); check("特殊网络 Caddy 配置能通过检查", "Valid" in o, o); subprocess.Popen(["caddy", "run", "--config", W + "/inner-proxy.caddy", "--adapter", "caddyfile"], stdout=open(W + "/ic.log", "a"), stderr=subprocess.STDOUT)
        time.sleep(3); o = lan("curl -fsSL http://10.9.0.1:8080/api/version"); check(f"特殊网络 {kind}：内网机器能连通（文档里的检查命令）", "version" in o, o); check(f"特殊网络 {kind}：内网机器自己上不了外网", lan("curl -s -m 5 https://status.example.com/ -o /dev/null -w '%{http_code}'")[:3] in ("000", ""))
        o = lan(f"curl -fsSL http://10.9.0.1:8080/nodelux/install-nodelux-agent.sh | head -5"); check(f"特殊网络 {kind}：能下载安装脚本", "#!" in o, o[:200]); o = lan(f"curl -fsSL -o {W}/ag-{kind} http://10.9.0.1:8080/nodelux/agent/nodelux-agent-linux-amd64 -w '%{{http_code}} %{{size_download}}'"); check(f"特殊网络 {kind}：能下载探针", os.path.exists(f"{W}/ag-{kind}") and open(f"{W}/ag-{kind}", "rb").read() == open(AGENT, "rb").read(), (o, sh(f"tail -3 {W}/inner.err /var/log/nginx/error.log")[-900:]))
        q.login(); tok = q.enroll(); cf = f"{W}/inner-{kind}.json"; o = lan(f"{AGENT} register --panel http://10.9.0.1:8080 --key {tok} --config {cf}"); sid = json.load(open(cf)).get("sid", "") if os.path.exists(cf) else ""
        ag = subprocess.Popen(["ip", "netns", "exec", "lan", AGENT, "run", "--config", cf], stdout=open(cf + ".log", "a"), stderr=subprocess.STDOUT); check(f"特殊网络 {kind}：探针注册、上线", sid and q.online(sid, 40), o + (open(cf + ".log").read()[-300:] if os.path.exists(cf + ".log") else "")); ag.terminate()
    sh("rm -f /etc/nginx/conf.d/nodelux.conf")
free()
check("面板全程没有崩溃", not [l for l in p.errors() if "panic" in l], p.errors()[:3])
for l in p.errors()[:6]:
    note("面板报错：", l[:300])
p.stop()
done()
