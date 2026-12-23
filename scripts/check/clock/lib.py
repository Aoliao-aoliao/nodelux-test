"""跨日期测试的公用部分：改系统时间、起面板、模拟节点（流量按设定的数走）、收通知。"""
import base64, collections, datetime, hashlib, http.cookiejar, http.server, json, os, re, socket, sqlite3, subprocess, sys, threading, time, urllib.error, urllib.request

CN = datetime.timezone(datetime.timedelta(hours=8))
PASS = FAIL = 0
MB = 1 << 20


def say(*a):
    print(*a, flush=True)


def check(name, ok, detail=""):
    global PASS, FAIL
    if ok:
        PASS += 1
        say("  PASS", name)
    else:
        FAIL += 1
        say("  FAIL", name, "::", str(detail)[:900])
    return ok


def same(name, got, want):
    """两边要完全一样；不一样时把两边都打出来。"""
    return check(name, got == want, f"实际 {got}，应该是 {want}")


def ts(s):
    """北京时间的日期或时刻 → 秒。"""
    s = s if ":" in s else s + " 00:00"
    return int(datetime.datetime.strptime(s, "%Y-%m-%d %H:%M" + (":%S" if s.count(":") == 2 else "")).replace(tzinfo=CN).timestamp())


def cn(t, f="%Y-%m-%d %H:%M"):
    return datetime.datetime.fromtimestamp(t, CN).strftime(f) if t else "无"


def last(day):
    """到期日按当天最后一秒存。"""
    return ts(day + " 23:59:59")


# ---------- 系统时间 ----------

class Clock:
    """面板开着以后只往后拨；结束时按开机秒数算回真实时间。"""

    def __init__(self):
        subprocess.run("timedatectl set-ntp false; systemctl stop chrony systemd-timesyncd ntpsec 2>/dev/null", shell=True)
        self.base, self.up = time.time(), time.monotonic()
        self.tz = os.path.realpath("/etc/localtime")

    def set(self, t, start=False):
        assert start or t > time.time(), f"只能往后拨：现在 {cn(time.time())}，要拨到 {cn(t)}"
        subprocess.run(["date", "-u", "-s", "@%d" % t], check=True, stdout=subprocess.DEVNULL)

    def zone(self, name):
        subprocess.run(["timedatectl", "set-timezone", name], check=True)

    def back(self):
        subprocess.run(["date", "-u", "-s", "@%d" % (self.base + time.monotonic() - self.up)], stdout=subprocess.DEVNULL)
        subprocess.run(["ln", "-sfn", self.tz, "/etc/localtime"])
        subprocess.run(["timedatectl", "set-ntp", "true"])


def wait_until(t, what=""):
    while time.time() < t:
        time.sleep(min(1, max(0.05, t - time.time())))


# ---------- 收通知、当探测目标 ----------

class Hook(http.server.BaseHTTPRequestHandler):
    got = []  # (面板名, 收到的时刻, 标题, 正文)
    lock = threading.Lock()

    def do_POST(self):
        b = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        try:
            d = json.loads(b)
        except ValueError:
            d = {"t": b.decode("utf-8", "replace"), "m": ""}
        with Hook.lock:
            Hook.got.append((self.path.rsplit("/", 1)[-1], time.time(), d.get("t", ""), d.get("m", "")))
        self.send_response(200)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Length", "2")
        self.end_headers()
        self.wfile.write(b"ok")

    def log_message(self, *a):
        pass


def serve_hook(port):
    s = http.server.ThreadingHTTPServer(("127.0.0.1", port), Hook)
    s.daemon_threads = True
    threading.Thread(target=s.serve_forever, daemon=True).start()


# ---------- 模拟节点 ----------

class Node:
    """一条真的探针连接。每 2 秒上报一次，网卡累计值按 rate 涨；每次涨了多少、什么时候报的都记下来，好和面板上的数对。"""
    BOOT = 1767225600  # 开机时间固定在 2026-01-01，时间往后跳也不会被当成重启

    def __init__(self, port, sid, key, name):
        self.port, self.sid, self.key, self.name = port, sid, key, name
        self.rx, self.rate, self.extra, self.log = 5 << 30, 0, 0, []
        self.sock, self.buf, self.seq, self.off, self.fails = None, b"", 0, False, 0

    def connect(self):
        s = socket.create_connection(("127.0.0.1", self.port), 5)
        s.sendall((f"GET /api/agent/ws HTTP/1.1\r\nHost: 127.0.0.1:{self.port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\n"
                   f"Sec-WebSocket-Key: {base64.b64encode(os.urandom(16)).decode()}\r\nAuthorization: Bearer {self.key}\r\n\r\n").encode())
        head = b""
        while b"\r\n\r\n" not in head:
            c = s.recv(4096)
            if not c:
                raise OSError("连接被关掉：" + head[:200].decode("utf-8", "replace"))
            head += c
        if b" 101 " not in head.split(b"\r\n", 1)[0]:
            s.close()
            raise OSError(head[:200].decode("utf-8", "replace"))
        self.sock, self.buf = s, head.split(b"\r\n\r\n", 1)[1]
        s.settimeout(5)
        self.send("hello", {"version": "0.3.7", "hostname": self.sid, "machineId": "clock-" + self.sid, "os": "linux", "arch": "amd64", "platform": "debian",
                            "platformVersion": "13", "kernel": "6.12", "virtualization": "kvm", "cpuModel": "sim", "cpuCores": 1, "ipv4": "", "ipv6": "", "features": []})

    def frame(self, op, data):
        n = len(data)
        h = bytes([0x80 | op]) + (bytes([0x80 | n]) if n < 126 else bytes([0xFE]) + n.to_bytes(2, "big") if n < 65536 else bytes([0xFF]) + n.to_bytes(8, "big"))
        self.sock.sendall(h + b"\0\0\0\0" + data)  # 掩码全 0，内容不用再处理

    def send(self, t, d):
        self.seq += 1
        self.frame(1, json.dumps({"t": t, "seq": self.seq, "ts": int(time.time() * 1000), "d": d}).encode())

    def drain(self):
        """读掉面板发来的内容，只回应 ping。"""
        self.sock.setblocking(False)
        try:
            while True:
                c = self.sock.recv(65536)
                if not c:
                    raise OSError("面板断开了连接")
                self.buf += c
        except BlockingIOError:
            pass
        finally:
            self.sock.settimeout(5)
        while len(self.buf) >= 2:
            op, n, i = self.buf[0] & 15, self.buf[1] & 127, 2
            if n == 126:
                n, i = int.from_bytes(self.buf[2:4], "big"), 4
            elif n == 127:
                n, i = int.from_bytes(self.buf[2:10], "big"), 10
            if len(self.buf) < i + n:
                break
            body, self.buf = self.buf[i:i + n], self.buf[i + n:]
            if op == 9:
                self.frame(10, body)
            elif op == 8:
                raise OSError("面板关闭了连接：" + body[2:].decode("utf-8", "replace"))

    def tick(self):
        if self.off:
            return
        try:
            if self.sock is None:
                self.connect()
            self.drain()
            add, self.extra = self.rate + self.extra, 0
            self.rx += add
            now = time.time()
            self.send("stat", {"cpu": {"multi": 0.1, "single": [0.1], "model": "sim", "cores": 1}, "load": [0.1, 0.1, 0.1],
                               "mem": {"virtual": {"used": 1 << 28, "total": 1 << 30, "usedPercent": 25, "available": 3 << 28}, "swap": {}},
                               "net": {"delta": {"in": add // 2, "out": 0}, "total": {"in": self.rx, "out": 1000}, "connections": {}},
                               "host": {"hostname": self.sid, "uptime": int(now) - self.BOOT, "bootTime": self.BOOT, "os": "linux", "platform": "debian"},
                               "uptime": int(now) - self.BOOT, "observedAt": int(now * 1000), "version": "0.3.7",
                               "disks": [{"device": "/dev/vda1", "mount": "/", "fstype": "ext4", "used": 5 << 30, "total": 20 << 30, "free": 15 << 30, "percent": 25}]})
            if add:
                self.log.append((now, add))
        except OSError as e:
            self.fails += 1
            self.why = str(e)
            try:
                self.sock and self.sock.close()
            finally:
                self.sock = None

    def moved(self, a, b):
        """[a, b) 这段时间里报上去的流量。"""
        return sum(n for t, n in self.log if a <= t < b)


class Fleet(threading.Thread):
    EVERY = 2.0

    def __init__(self):
        super().__init__(daemon=True)
        self.nodes, self.on = [], True

    def run(self):
        nxt = time.monotonic()
        while self.on:
            for n in list(self.nodes):
                n.tick()
            nxt = max(nxt + self.EVERY, time.monotonic())
            time.sleep(nxt - time.monotonic())


# ---------- 面板 ----------

class Panel:
    BIN = os.environ.get("PANEL_BIN", "/opt/nodelux/nodelux-panel")
    PW = "Test-Pass-123"

    def __init__(self, name, port, root, pg=None):
        self.name, self.port, self.dir, self.pg = name, port, f"{root}/{name}", pg
        self.base, self.csrf, self.proc = f"http://127.0.0.1:{port}", "", None
        os.makedirs(self.dir + "/data/agents", exist_ok=True)
        subprocess.run(f"cp /opt/nodelux/data/agents/* {self.dir}/data/agents/", shell=True)
        self.jar = http.cookiejar.CookieJar()

    def start(self):
        env = dict(os.environ)
        env.pop("TZ", None)
        if self.pg:
            env.update(DB_TYPE="postgresql", DATABASE_URL=self.pg)
        self.out = open(self.dir + "/panel.log", "ab")
        self.proc = subprocess.Popen([self.BIN, "serve", "--listen", f"127.0.0.1:{self.port}", "--data", self.dir + "/data"], stdout=self.out, stderr=self.out, env=env)
        self.up = time.monotonic()
        for _ in range(100):
            try:
                if b"ok" in urllib.request.urlopen(self.base + "/health", timeout=2).read():
                    return
            except OSError:
                time.sleep(0.3)
        raise SystemExit("面板没起来：" + self.log()[-1500:])

    def stop(self):
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            self.proc.wait(20)

    def log(self):
        return open(self.dir + "/panel.log", encoding="utf-8", errors="replace").read()

    def raw(self, method, path, body=None, cookies=True):
        r = urllib.request.Request(self.base + path, method=method, data=None if body is None else json.dumps(body).encode())
        r.add_header("Content-Type", "application/json")
        if cookies:
            r.add_header("X-CSRF-Token", self.csrf)
            r.add_header("Cookie", "; ".join(f"{c.name}={c.value}" for c in self.jar))  # 自己带，不看浏览器那种过期时间
        try:
            with urllib.request.urlopen(r, timeout=60) as resp:
                if cookies:
                    self.jar.extract_cookies(resp, r)
                return resp.status, resp.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            return e.code, e.read().decode("utf-8", "replace")

    def api(self, method, path, body=None, cookies=True, must=False):
        code, text = self.raw(method, path, body, cookies)
        try:
            d = json.loads(text)
        except ValueError:
            d = {"code": code, "text": text[:300]}
        if must and not (code == 200 and d.get("success", True)):
            check(f"{method} {path}", False, f"{code} {text[:300]}")
        return d

    def get(self, path, **k):
        return self.api("GET", path, **k)

    def post(self, path, body=None, **k):
        return self.api("POST", path, {} if body is None else body, must=True, **k)

    def token(self):
        m = re.search(r'"csrfToken":"([0-9a-f]{64})"', self.raw("GET", "/admin/servers")[1])
        self.csrf = m.group(1) if m else ""
        return bool(m)

    def first_login(self):
        out = subprocess.run([self.BIN, "login", "--data", self.dir + "/data"], capture_output=True, text=True,
                             env=dict(os.environ, **({"DB_TYPE": "postgresql", "DATABASE_URL": self.pg} if self.pg else {}))).stdout
        self.raw("POST", "/login/first-code", {"code": re.search(r"[A-Z0-9]{4}-[A-Z0-9]{4}", out).group(0)})
        self.token()
        self.raw("POST", "/admin/change-password", {"newPassword": self.PW})
        return self.login()

    def login(self):
        self.jar = http.cookiejar.CookieJar()
        self.raw("POST", "/login", {"originalPassword": self.PW})
        ok = self.token()
        if not ok:
            check(self.name + "：登录", False, self.log()[-600:])
        self.raw("POST", "/api/admin/v1/auth/second-factor/reminder/actions/snooze", {})
        return ok

    def sql(self, q, *args):
        """直接查库（两种数据库都用 ? 占位，参数只有数字和测试自己的短文本）。"""
        if not self.pg:
            c = sqlite3.connect(self.dir + "/data/nodelux.db", timeout=30)
            try:
                rows = c.execute(q, args).fetchall()
                c.commit()
                return rows
            finally:
                c.close()
        for a in args:
            q = q.replace("?", str(a) if isinstance(a, int) else "'" + str(a).replace("'", "''") + "'", 1)
        r = subprocess.run(["psql", self.pg, "-v", "ON_ERROR_STOP=1", "-tA", "-F", "\x1f", "-c", q], capture_output=True, text=True)
        if r.returncode:
            raise RuntimeError(r.stderr[:500])
        return [tuple(int(x) if re.fullmatch(r"-?\d+", x) else x for x in l.split("\x1f")) for l in r.stdout.splitlines() if "\x1f" in l or l.strip()]

    def told(self, since=0):
        """收到的通知：时刻、标题（去掉前面的图标）、正文。"""
        with Hook.lock:
            return [(t, re.sub(r"^\W+", "", a), b) for n, t, a, b in Hook.got if n == self.name and t >= since]
