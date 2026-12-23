"""往一个停着的 SQLite 数据目录里补历史数据：各时间范围的负载、流量、硬盘、网络质量、通知、审计等，固定随机种子，每次一样。"""
import json, random, sqlite3, time

R = random.Random(20260101)
NAMES = ["cpu", "mem", "swap", "ibw", "obw", "load1", "load5", "load15", "disk_r", "disk_w", "tcp", "tcp_est", "temp"]


def many(c, t, cols, rows):
    c.executemany(f'INSERT OR REPLACE INTO "{t}"({",".join(cols)}) VALUES({",".join("?" * len(cols))})', rows)


def hid():
    return "".join(R.choice("0123456789abcdef") for _ in range(20))


def fill(path, sids, now=None, minutes=3 * 1440):
    now = int(now or time.time())
    ms, hour, day = now * 1000, now // 3600 * 3600, 86400
    c = sqlite3.connect(path)
    q = lambda s, *a: c.execute(s, a).fetchall()
    targets = [r[0] for r in q("select id from nq_targets order by id")]
    http = [r[0] for r in q("select id from nq_targets where test_type='http'")]

    def vec(i, k):
        v = [R.random() * 100, 20 + R.random() * 60, R.random() * 5, R.random() * 3e7, R.random() * 9e7, R.random() * 4, R.random() * 3, R.random() * 2,
             R.random() * 1e6, R.random() * 1e6, R.randint(10, 900), R.randint(1, 200), 35 + R.random() * 30]
        if k == 1:  # 第二台没有温度和负载，留空
            v[5] = v[6] = v[7] = v[12] = None
        if i % 97 == 0:
            v[2] = None
        return v
    live = sids[:3]
    cols = ["sid", "ts"] + NAMES
    many(c, "metrics_m", cols, ([s, (now // 60 - i) * 60000] + vec(i, k) for k, s in enumerate(live) for i in range(1, minutes) if not (k == 2 and 600 < i < 900)))
    hcols = cols + [n + "_max" for n in NAMES]

    def hrow(k, s, i):
        v = vec(i, k)
        return [s, (hour - i * 3600) * 1000] + v + [None if x is None else x * 1.3 for x in v]
    # 最近 3 天的小时数据留给面板自己汇总，更早的直接给
    many(c, "metrics_h", hcols, (hrow(k, s, i) for k, s in enumerate(live) for i in range(80, 91 * 24) if i % 53))
    many(c, "traffic_hourly", ["sid", "ts", "rx", "tx"], ([s, (hour - i * 3600) * 1000, R.randint(0, 9 << 30), R.randint(0, 40 << 30)]
         for k, s in enumerate(live) for i in range(0, 430 * 24) if i % 31))  # 一年以前的由面板合并成每天一条
    many(c, "traffic_last", ["sid", "at", "boot", "rx", "tx", "devs"], ([s, ms - 60000, ms - 9 * 86400000, 5 << 40, 7 << 41, json.dumps({"eth0": {"in": 1 << 40, "out": 1 << 41}})] for s in live))
    mounts = ["/", "/boot", "/data/备份 盘", "/Data", "/data-2", "C:"]
    many(c, "disk_h", ["sid", "mount", "ts", "used", "total", "avail"], ([s, m, (hour - i * 3600) * 1000, (40 << 30) + (800 - i) * (30 << 20) * (j + 1), 200 << 30,
         (160 << 30) - (800 - i) * (30 << 20) * (j + 1)] for s in live[:2] for j, m in enumerate(mounts) for i in range(0, 800, 1 if j < 2 else 3)))
    ev = []
    for s in live:
        for d in range(1, 80, 6):
            at = (now - d * day - R.randint(0, 80000)) // 60 * 60000
            ev += [[s, "offline", at], [s, "online", at + R.randint(3, 400) * 60000]]
            if d % 4 == 1:
                ev.append([s, "reboot", at + 120000])
    many(c, "node_events", ["sid", "kind", "at"], ev)
    ncols = ["sid", "tid", "ts", "avg", "min", "max", "loss", "lossmax", "jit", "sent", "recv"]

    def nq(s, t, ts):
        if R.random() < .03:  # 全丢包：没有延迟
            return [s, t, ts, None, None, None, 100.0, 100.0, None, 4, 0]
        a = 20 + R.random() * 200
        lo = R.choice([0, 0, 0, 0, 25.0, 50.0])
        return [s, t, ts, a, a * .8, a * 1.6, lo, lo, R.random() * 9, 4, int(4 - lo / 25)]
    keep = [t for t in targets if t not in http]
    for tab, step, n, first in (("nq_m", 60, 3 * 1440 - 5, 1), ("nq_5m", 300, 8 * 288, 3 * 288), ("nq_h", 3600, 31 * 24, 3 * 24), ("nq_d", 86400, 88, 4)):
        base = (now + 28800) // 86400 * 86400 - 28800 if step == 86400 else now // step * step
        many(c, tab, ncols, (nq(s, t, base - i * step) for s in live for t in keep for i in range(first, n)))
    for t in http:
        many(c, "nq_m", ncols, (nq(s, t, (now // 60 - i) * 60) for s in live for i in range(1, 2 * 1440, 1)))
        many(c, "nq_http", ["tid", "ts", "ok", "fail", "lat_sum", "lat_n"], ([t, hour - i * 3600, 55 - i % 7, i % 7, 55 * R.random() * 90, 55] for i in range(0, 88 * 24)))
    svcs = [{"id": "netflix", "name": "Netflix", "status": "full", "region": "JP"}, {"id": "chatgpt", "name": "ChatGPT", "status": "blocked", "reason": "地区不支持"}]
    rows, tasks = [], []
    for s in live:
        for i in range(12):
            for f in ("ipv4", "ipv6"):
                rows.append([hid(), s, f, '["streaming","ai"]', json.dumps(svcs, ensure_ascii=False), ms - i * 86400000 - (0 if f == "ipv4" else 900)])
                tasks.append([rows[-1][0], s, "unlock", json.dumps({"family": f}), "done", json.dumps({"family": f, "services": svcs}, ensure_ascii=False), "", "schedule" if i % 2 else "manual",
                              now - i * day - 40, now - i * day - 40, now - i * day - 12, now - i * day + 200])
        for i in range(5):
            tasks.append([hid(), s, "mtr", '{"host":"1.1.1.1"}', R.choice(["done", "failed", "running"]), None, R.choice(["", "下发到节点失败"]), "manual", now - 300 - i * 20, now - 299 - i * 20, now - 250 - i * 20, now + 100])
    many(c, "unlock_reports", ["id", "sid", "family", "groups", "services", "checked_at"], rows)
    many(c, "agent_tasks", ["id", "sid", "kind", "params", "status", "result", "error", "source", "created_at", "started_at", "finished_at", "expire_at"], tasks)

    def hops(n, seed):
        o = []
        for h in range(1, n):
            ip = "*" if h == 3 else ("192.168.1.%d" % h if h < 3 else f"202.97.{seed}.{h}")
            o.append({"hop": h, "host": ip, "hopIp": ip, "sent": 5, "loss": 0 if ip != "*" else 100, "lossPct": 0, "avgMs": h * 3.25, "bestMs": h * 3.0, "worstMs": h * 4.5, "lastMs": h * 3.1,
                      "stdDev": .5, "avg": h * 3.25, "best": h * 3.0, "worst": h * 4.5, "last": h * 3.1, "asn": "4134", "org": "CHINANET", "country": "CN", "city": "上海", "latitude": 31.2, "longitude": 121.5})
        return o
    snaps = []
    for s in live:
        for key, host, trig in (("sch:abc123", "1.1.1.1", "schedule"), ("sch:def456", "www.example.com", "schedule"), ("manual:ipv4:8.8.8.8", "8.8.8.8", "manual")):
            for i in range(60 if trig == "schedule" else 15):
                ok = i % 9 != 0
                snaps.append([hid(), s, key, host, "上海电信" if host == "1.1.1.1" else "", "ipv4", trig, key[4:] if trig == "schedule" else "", "203.0.113.9", int(ok), 88.125 + i / 7 if ok else None,
                              0 if ok else 100, "h%d" % (i // 20), json.dumps(hops(9, i // 20), ensure_ascii=False), now - i * 1800 - 60])
    many(c, "mtr_snapshots", ["id", "sid", "target_key", "target_host", "label", "family", "trigger_type", "schedule_id", "address", "reached", "endpoint_avg", "endpoint_loss", "route_hash", "hops", "created_at"], snaps)
    many(c, "mtr_changes", ["id", "sid", "target_key", "started_at", "from_line", "to_line", "samples", "avg", "loss", "hops"],
         ([hid(), s, "sch:abc123", now - i * 36000 - 500, "163", "CN2 GIA", 3 + i, 88.5 if i % 2 else None, 0.5, json.dumps(hops(8, i))] for s in live for i in range(1, 8)))
    rules = [r[0] for r in q("select id from notify_rules order by id")] or ["r1"]
    evs, dls = [], []
    for i in range(900):
        s = live[i % len(live)]
        rid, ph = rules[i % len(rules)], ["triggered", "recovered", "notice", "repeated", "escalated"][i % 5]
        pl = {"type": R.choice(["stats-threshold", "monitor", "offline"]), "sid": s, "metric": "cpu", "value": 91.5, "threshold": 90, "unit": "%", "targetId": keep[0] if keep else "", "note": "引号\" 反斜杠\\ 百分号% 下划线_"}
        at = now - i * 2900 - 5
        e = hid()
        evs.append([e, rid, f"sid:{s}" if i % 11 else "test", ph, R.choice(["critical", "warning", "info", ""]), R.choice(["threshold", "status", "other"]), f"节点 {i} CPU 过高 🚨", "正文\n第二行 <b>&amp;", "香港-01", "/data" if i % 7 == 0 else "", json.dumps(pl, ensure_ascii=False), at])
        for ch in ("email", "webhook", "telegram")[:1 + i % 3]:
            st = R.choice(["success", "failed", "skipped", "pending"])
            dls.append([hid(), e, ch, "k%d" % (i % 4), "收件人%d" % (i % 4), st, {"failed": "SEND_FAILED", "skipped": R.choice(["NOTIFICATION_UNAVAILABLE", "QUIET_HOURS", "GROUP_SKIPPED"])}.get(st, ""), "对方拒收" if st == "failed" else "",
                        R.randint(5, 900) if st == "success" else None, 1 + i % 3, at, at + 2])
    many(c, "notify_events", ["id", "rule_id", "target_key", "phase", "severity", "category", "title", "body", "node", "mount", "payload", "created_at"], evs)
    many(c, "notify_deliveries", ["id", "event_id", "channel", "recipient_key", "recipient_display", "status", "reason_code", "reason_text", "latency_ms", "attempt_count", "created_at", "updated_at"], dls)
    kinds = ["login_success", "login_failure", "server_updated", "webssh_open", "sftp_download", "mcp_exec", "2fa_enabled", "server_auto_renewed", "Login_Mixed"]
    c.executemany("INSERT INTO audit_logs(event_type,event_data,ip,user_agent,created_at) VALUES(?,?,?,?,?)",
                  ([kinds[i % len(kinds)], json.dumps({"sid": live[i % 3], "name": "测试 Name_%d%%" % i, "path": "C:\\x"}, ensure_ascii=False), R.choice(["203.0.113.7", "2001:db8::1", ""]), "Mozilla/5.0 测试", ms - i * 1700000] for i in range(1500)))
    toks = [r[0] for r in q("select id from share_tokens order by id")]
    c.executemany("INSERT INTO share_access_logs(token_id,accessed_at,ip_masked,path,referer,ua) VALUES(?,?,?,?,?,?)", ([t, now - i * 700, "203.0.*.*", "/stats/x", "", "UA 中文"] for t in toks for i in range(120)))
    eps = q("select id,kind,name from inbound_endpoints order by id")
    im = []
    for e, k, _ in eps:
        for i in range(150):
            im.append([hid(), e, k, "标题 %d" % i, "Summary 摘要 %d" % i, R.choice(["critical", "warning", "info", ""]), "biz-%d" % (i % 5), R.choice(["delivered", "suppressed", "failed", "accepted"]), "", "{}", "", ms - i // 2 * 60000, ""])
    many(c, "inbound_messages", ["id", "endpoint_id", "kind", "title", "summary", "level", "biz_key", "status", "status_reason", "extra", "last_error", "received_at", "event_id"], im)
    c.executemany("INSERT INTO mcp_records(cred,at,tool,title,detail,sid,server,ok,denied,ip) VALUES(?,?,?,?,?,?,?,?,?,?)",
                  ([R.choice(["token:t1", "client:c1"]), ms - i * 90000, "exec", "执行命令", "uptime %d" % i, live[i % 3], "香港-01", i % 4 != 0, i % 9 == 0, "203.0.113.8"] for i in range(60)))
    many(c, "node_public_ip", ["sid", "ipv4", "ipv6", "updated_at"], ([s, "203.0.113.%d" % (10 + i), "2001:db8::%d" % i, ms - 1000] for i, s in enumerate(live)))
    # 已经删除的节点留下的数据
    many(c, "metrics_h", hcols, (hrow(0, "goneabc1", i) for i in range(100, 130)))
    many(c, "disk_h", ["sid", "mount", "ts", "used", "total", "avail"], [["goneabc1", "/", hour * 1000, 1, 2, 1]])
    c.commit()
    n = {t: q(f'select count(*) from "{t}"')[0][0] for (t,) in q("select name from sqlite_master where type='table' and name not like 'sqlite_%'")}
    c.close()
    return n
