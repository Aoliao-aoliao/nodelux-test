#!/usr/bin/env python3
# 恶意内容检查用的工具：
#   xss.py text <JSON>              把一段 JSON 里能显示的文字换成带脚本的
#   xss.py poison <数据库> <SID>    把数据库里能显示的文字全换成带脚本的（绕过后台的格式检查，等于旧数据、恢复来的备份）
#   xss.py agent <面板> <探针配置>  冒充探针，上报带脚本的主机名、系统、网卡、硬盘、进程、检测结果
# 脚本一旦被执行就会请求 /api/xss-hit，被当成网页解析就会请求 /api/xss-img，都是 404，逐页点击的脚本会记下来。
import base64, json, os, socket, sqlite3, struct, sys, time
from urllib.parse import urlsplit

HIT = "fetch('/api/xss-hit')"
EVIL = f"<img src=/api/xss-img onerror=\"{HIT}\">\"'><script>{HIT}</script></script></style>{{{{7*7}}}}${{7*7}}\u202e\u200b\U0001f600"
LINK = f"javascript:{HIT}//"
TEXT = set("""name title body text note notes remark description desc hostname platform platformVersion platformFamily kernel virtualization cpuModel model label
message msg reason reason_text lastError error detail details node mount customText recipient_display user_agent ua username account author summary server location city
country content statusReason failure system clientName lastIp customCss region_name isp_name asn org""".split())
URLS = {"href", "admin_url", "aff_url", "homepage", "link"}


def walk(k, v, every=False, pers=False):
    if isinstance(v, dict):
        return {a: walk(a, b, every, pers) for a, b in v.items()}
    if isinstance(v, list):
        return [walk(k, x, every, pers) for x in v]
    if not isinstance(v, str):
        return v
    if k in URLS or pers and k == "url":
        return LINK
    return v[:20] + EVIL if every or k in TEXT else v


def poison(path, sid):
    db = sqlite3.connect(path, timeout=30)
    db.row_factory = sqlite3.Row
    now, n = int(time.time()), 0
    q = lambda s: '"' + s + '"'
    for (t,) in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").fetchall():
        info = db.execute(f"PRAGMA table_info({q(t)})").fetchall()
        pk = [c["name"] for c in info if c["pk"]]
        if not pk:
            continue
        for row in db.execute(f"SELECT * FROM {q(t)}").fetchall():
            for c in info:
                k, v = c["name"], row[c["name"]]
                if k in pk or not isinstance(v, str) or not v:
                    continue
                new = v
                if v[0] in "{[":
                    try:
                        new = json.dumps(walk(k, json.loads(v), t == "audit_logs", t == "settings" and row[pk[0]] == "personalization"), ensure_ascii=False)
                    except ValueError:
                        pass
                elif c["type"].upper() == "TEXT":
                    new = walk(k, v)
                if new != v:
                    try:
                        db.execute(f"UPDATE {q(t)} SET {q(k)}=? WHERE " + " AND ".join(q(p) + "=?" for p in pk), [new] + [row[p] for p in pk])
                        n += 1
                    except sqlite3.IntegrityError as e:
                        print("没换成", t, k, e)
    # 平时不容易造出来的几样：路由快照、流媒体结果、远程 MCP 的密钥和客户端
    hops = json.dumps([{"hop": i, "host": EVIL if i > 1 else "192.0.2.1", "sent": 10, "recv": 10, "lossPct": 0, "avgMs": 1.5} for i in range(1, 5)])
    svc = json.dumps([{"id": "globe:9", "name": EVIL, "group": EVIL, "status": "unlocked", "region": EVIL, "reason": EVIL}])
    db.execute("INSERT INTO mtr_snapshots(id,sid,target_host,target_key,address,family,trigger_type,hops,created_at) VALUES('xss1',?,?,?,?,'ipv4','schedule',?,?)", (sid, EVIL, EVIL + "|auto", EVIL, hops, now - 60))
    db.execute("INSERT INTO unlock_reports(id,sid,family,groups,services,checked_at) VALUES('xss1',?,'ipv4','[]',?,?)", (sid, svc, now * 1000 - 60000))
    old = db.execute("SELECT v FROM settings WHERE k='personalization'").fetchone()
    pers = json.loads(old[0]) if old else {}
    links = [{"id": "x1", "text": EVIL, "label": EVIL, "name": EVIL, "title": EVIL, "url": LINK, "href": LINK, "iconKey": EVIL}, {"id": "x2", "text": EVIL, "label": EVIL, "name": EVIL, "url": "https://a.example/" + EVIL}]
    pers.update({"footer": {"customText": EVIL, "customLinks": links}, "publicUserCustomCss": {"enabled": True, "css": "a{}</style>" + EVIL}, "navigation": {"public": {"links": links}},
                 "branding": {"logo": "/media/" + EVIL, "cover": "/media/" + EVIL, "brandColor": "red;}" + EVIL}, "tagVisibility": {"guestVisible": True}, "nodeDetail": {"guestVisible": True}})
    for k, v in {"site": {"name": EVIL}, "personalization": pers, "mcp.settings": {"enabled": True}, "mcp.tokens": [{"id": "xss1", "name": EVIL, "hash": "0" * 64, "last4": "abcd", "createdAt": now * 1000, "lastIp": EVIL}],
                 "mcp.oauth": {"clients": [{"id": "xss1", "name": EVIL, "redirectUris": ["https://a.example/" + EVIL], "createdAt": now * 1000}]}}.items():
        db.execute("INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", (k, json.dumps(v)))
    db.commit()
    print(f"换掉了 {n} 处文字")


class Conn:
    """最简单的 WebSocket 客户端，只够冒充探针用。"""

    def __init__(self, panel, key):
        u = urlsplit(panel)
        self.s = socket.create_connection((u.hostname, u.port or 80), 10)
        self.s.sendall((f"GET /api/agent/ws HTTP/1.1\r\nHost: {u.netloc}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\n"
                        f"Sec-WebSocket-Key: {base64.b64encode(os.urandom(16)).decode()}\r\nAuthorization: Bearer {key}\r\n\r\n").encode())
        self.buf = b""
        while b"\r\n\r\n" not in self.buf:
            self.buf += self._recv()
        head, self.buf = self.buf.split(b"\r\n\r\n", 1)
        if b" 101 " not in head.split(b"\r\n")[0]:
            raise OSError(head.decode("latin1"))

    def _recv(self):
        b = self.s.recv(65536)
        if not b:
            raise OSError("连接断开")
        return b

    def _take(self, n):
        while len(self.buf) < n:
            self.buf += self._recv()
        b, self.buf = self.buf[:n], self.buf[n:]
        return b

    def _frame(self, op, b):
        m, n = os.urandom(4), len(b)
        size = bytes([0x80 | n]) if n < 126 else b"\xfe" + struct.pack(">H", n) if n < 65536 else b"\xff" + struct.pack(">Q", n)
        self.s.sendall(bytes([0x80 | op]) + size + m + bytes(x ^ m[i % 4] for i, x in enumerate(b)))

    def send(self, t, d):
        self._frame(1, json.dumps({"t": t, "ts": int(time.time() * 1000), "d": d}).encode())

    def read(self, wait):
        """等 wait 秒，收到一条消息就返回；没有返回 None。"""
        self.s.settimeout(wait)
        try:
            if not self.buf:
                self.buf += self._recv()
        except socket.timeout:
            return None
        finally:
            self.s.settimeout(20)
        a, b = self._take(2)
        n = b & 127
        n = struct.unpack(">H", self._take(2))[0] if n == 126 else struct.unpack(">Q", self._take(8))[0] if n == 127 else n
        data = self._take(n)
        if a & 15 == 9:
            self._frame(10, data)
        if a & 15 == 8:
            raise OSError("面板关了连接")
        return json.loads(data) if a & 15 == 1 else {}


def stat(i):
    gb = 1 << 30
    disk = lambda m: {"device": "/dev/" + EVIL, "mount": m + EVIL, "fstype": EVIL, "total": 100 * gb, "used": 91 * gb, "free": 9 * gb, "available": 9 * gb, "percent": 91.0}
    item = {"state": "supported", "label": EVIL, "detail": EVIL, "message": EVIL, "unit": EVIL, "value": 1.5}
    return {"cpu": {"multi": 0.5, "single": [0.5, 0.6], "model": EVIL, "cores": 2}, "load": [1, 1, 1],
            "mem": {"virtual": {"used": gb, "total": 2 * gb, "usedPercent": 50, "available": gb}, "swap": {"used": 0, "total": gb, "usedPercent": 0, "available": gb}},
            "net": {"delta": {"in": 12345, "out": 6789}, "total": {"in": gb + i * 99999, "out": gb + i * 9999}, "connections": {"tcp_total": 9},
                    "devices": {"eth0" + EVIL: {"delta": {"in": 1, "out": 1}, "total": {"in": gb, "out": gb}}}, "deviceSelection": {"source": "auto", "selected": "eth0" + EVIL}},
            "host": {"hostname": EVIL, "uptime": 9999 + i, "os": "linux", "platform": "debian" + EVIL, "platformFamily": EVIL, "platformVersion": "13" + EVIL, "kernelVersion": EVIL, "kernelArch": EVIL,
                     "virtualizationSystem": EVIL, "virtualizationRole": EVIL},
            "uptime": 9999 + i, "disk": {"used": 91 * gb, "total": 100 * gb, "free": 9 * gb, "usedPercent": 91.0}, "disks": [disk("/"), disk("/data")], "disksDisplay": [disk("/"), disk("/data")], "disksOther": [disk("/x")],
            "diskSummary": {"total": 100 * gb, "used": 91 * gb, "free": 9 * gb, "usedPercent": 91.0, "source": EVIL},
            "fullestDisk": {"mount": "/" + EVIL, "percent": 91.0, "used": 91 * gb, "total": 100 * gb, "free": 9 * gb, "mountId": EVIL},
            "diskio": {"delta": {"read_bytes_per_sec": 1, "write_bytes_per_sec": 1}, "total": {}, "devices": {"sda" + EVIL: {"delta": {}, "total": {}}}},
            "diagnostics": {"load_status": {"cpu": item, "io": item, "memory": item}, "temperature_sensors": {"state": "supported", "message": EVIL, "items": [{"sensor_key": EVIL, "temperature_c": 55.5}]},
                            "tcp_retrans": {"state": "supported", "message": EVIL, "rate_pct": 1.5}, "top_processes": {"state": "supported", "items": [{"name": EVIL, "pid": 1, "cpu_pct": 50, "mem_pct": 5}]},
                            "fan_sensors": {"state": "supported", "message": EVIL, "items": [{"name": EVIL, "sensor_key": EVIL, "rpm": 1000, "label": EVIL}]},
                            "gpu": {"state": "supported", "message": EVIL, "items": [{"name": EVIL, "index": 0, "utilization_pct": 50, "driver": EVIL}]},
                            "pressure": {"cpu": {"state": "supported", "message": EVIL}}},
            "observedAt": int(time.time() * 1000), "version": "9.9.9-" + EVIL}


def agent(panel, conf):
    key = json.load(open(conf))["apiKey"]
    while True:
        try:
            c, tasks, last, i = Conn(panel, key), [], 0, 0
            c.send("hello", {"version": "9.9.9-" + EVIL, "hostname": EVIL, "machineId": EVIL, "os": "linux", "arch": "amd64", "platform": "debian" + EVIL, "platformVersion": "13" + EVIL, "kernel": EVIL,
                             "virtualization": EVIL, "cpuModel": EVIL, "cpuCores": 2, "features": ["upgrade", "exec", "diag", "panel_switch"], "allowExec": True, "panel": panel})
            while True:
                m = c.read(2)
                d = (m or {}).get("d") or {}
                t = (m or {}).get("t")
                if t == "probes":
                    tasks = [x["id"] for x in d.get("tasks") or []]
                elif t == "task":
                    hops = [{"hop": n, "host": EVIL, "sent": 5, "recv": 5, "lossPct": 0, "avgMs": 1.0, "lastMs": 1.0, "bestMs": 1.0, "worstMs": 1.0, "stdDev": 0.1} for n in (1, 2, 3)]
                    res = {"mtr": {"target": EVIL, "address": EVIL, "family": "ipv4", "reached": True, "hops": hops},
                           "unlock": {"family": "ipv4", "services": [{"id": EVIL, "name": EVIL, "group": EVIL, "status": "unlocked", "region": EVIL, "reason": EVIL}]}}.get(d.get("kind"))
                    c.send("task_result", {"id": d.get("id"), "status": "done", "result": res} if res else {"id": d.get("id"), "status": "failed", "error": EVIL})
                elif t == "probe_run":
                    c.send("probe_run_result", {"reqId": d.get("reqId"), "result": {"id": d.get("task", {}).get("id"), "at": int(time.time()), "sent": 1, "recv": 0, "failureKind": "refused", "error": EVIL, "address": EVIL}})
                elif t == "exec":
                    c.send("exec_result", {"id": d.get("id"), "exitCode": 1, "output": EVIL, "error": EVIL})
                elif t == "upgrade":
                    c.send("upgrade_result", {"reqId": d.get("reqId"), "from": EVIL, "to": EVIL, "ok": False, "error": EVIL})
                i += 1
                c.send("stat", stat(i))
                if tasks and time.time() - last > 15:
                    last = time.time()
                    c.send("probe", {"round": int(last), "results": [{"id": x, "at": int(last), "sent": 4, "recv": n % 2 * 4, "avg": 9.9, "min": 9.0, "max": 11.0, "statusCode": 500, "failureKind": "status", "error": EVIL, "address": EVIL} for n, x in enumerate(tasks)]})
        except (OSError, ValueError) as e:
            print(time.strftime("%T"), e, flush=True)
            time.sleep(2)


if __name__ == "__main__":
    what, args = sys.argv[1], sys.argv[2:]
    if what == "text":
        print(json.dumps(walk("", json.loads(args[0])), ensure_ascii=False))
    else:
        {"poison": poison, "agent": agent}[what](*args)
