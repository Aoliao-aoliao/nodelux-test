#!/usr/bin/env python3
"""同一份数据分别放在 SQLite 和 PostgreSQL 上，对比：
  1 只读接口逐个返回是否相同；2 同样的操作做一遍，返回和库里的数据是否相同；
  3 来回切换数据库、备份、恢复（SQLite 备份恢复到 PostgreSQL、反过来）后数据是否一条不少。"""
import concurrent.futures as cf, glob, json, os, re, shutil, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)) + "/lib")
import fill, pgdb
from panel import Panel, check, done, note, sh, wait, PW

W = "/tmp/nlx-cmp"
SRC = os.path.abspath(os.path.dirname(__file__) + "/../../..")
sh(f"pkill -f 'listen 127.0.0.1:1840'; rm -rf {W}")
os.makedirs(W)

# ---------- 造数据 ----------
print("== 1 造一份数据（SQLite）", flush=True)
a = Panel(18400, W + "/a")
check("面板启动", a.start(), a.tail())
check("登录", a.first())
a.reauth()
gs = [(a.post("/admin/groups/add", {"name": n}).get("data") or {}).get("id", "") for n in ("亚太", "Beta 欧洲", "alpha 美洲")]
now = int(time.time())
sids = [a.add(n, **k) for n, k in [
    ("香港-01", {}), ("Tokyo 东京", {}), ("美西 San José", {}), ("私有机", {"status": 2}), ("停用机", {"status": 0}), ("临时机", {})]]
check("建好 6 台节点", all(sids) and len(sids) == 6, sids)
edits = [
    {"traffic_limit": 2 << 40, "traffic_alert_percent": 80, "expire_time": now + 9 * 86400, "traffic_reset_day": 15, "group_ids": [gs[0], gs[1]], "tags": [{"name": "CN2 GIA", "color": "#f00"}, {"name": "双栈"}],
     "data": {"billing": {"price": 12.5, "currency": "USD", "cycle": "monthly"}}},
    {"traffic_limit": 500 << 30, "expire_time": now + 200 * 86400, "group_ids": [gs[1]], "location_code": "JP", "data": {"billing": {"price": 300, "currency": "CNY", "cycle": "yearly"}}},
    {"expire_time": 0, "group_ids": [gs[2]], "notes": "备注：引号\" 反斜杠\\ 换行\n第二行 🚀", "data": {"billing": {"price": 99, "currency": "EUR", "cycle": "quarterly"}}},
    {"expire_time": now - 86400, "data": {"billing": {"price": 5, "currency": "JPY", "cycle": "monthly"}}}]
for s, e in zip(sids, edits):
    r = a.post(f"/admin/servers/{s}/edit", e)
    if r.get("success") is not True:
        note("编辑节点", s, r)
a.post(f"/admin/groups/{gs[0]}/edit", {"name": "亚太 Asia"})
a.post("/admin/setting", {"site": {"name": "对比测试站 “引号”"}})
a.post("/api/admin/monitor/regions", {"name": "国内探测", "description": ""}); a.post("/api/admin/monitor/regions", {"name": "海外", "description": "x"})
rg = (a.get("/api/admin/monitor/regions").get("data") or [{}])
for t in [dict(name="上海电信", host="127.0.0.1", port=81, test_type="tcping", isp="telecom", region_id=rg[0].get("id")), dict(name="beta 联通", host="127.0.0.2", port=82, test_type="tcping", isp="unicom"),
          dict(name="Alpha 移动", host="127.0.0.3", test_type="ping", isp="mobile")]:
    r = a.post("/api/admin/monitor/targets", {"address_family": "auto", "mode": "all", "auto_assign": "all", "node_ids": [], "description": "", **t})
    if r.get("success") is not True:
        note("建监控目标", r)
r = a.post("/api/admin/monitor/targets", {"name": "官网", "test_type": "http", "mode": "all", "auto_assign": "all", "node_ids": [], "description": "示例",
           "probe_config": {"version": 2, "enabled": True, "url": "http://127.0.0.1:81/", "method": "GET", "bodyType": "json", "expectedStatus": [], "assertion": {"operator": "", "value": ""}, "followRedirects": True, "publicStatusEnabled": True}})
if r.get("success") is not True:
    note("建 HTTP 监控", r)
a.post("/admin/merchants/add", {"name": "示例商家", "admin_url": "https://example.com/admin", "aff_url": "https://example.com/?aff=1"})
a.post("/admin/merchants/add", {"name": "beta 商家", "admin_url": "", "aff_url": ""})
sh_ids = [((a.post("/api/admin/v1/stats-share-tokens", {"sid": s, "expiresInSec": 864000, "remark": "分享 " + s}).get("data")) or {}).get("id") for s in sids[:3]]
a.post("/api/admin/v1/notification/email/config", {"enabled": False, "host": "127.0.0.1", "port": 2525, "secure": False, "auth_user": "", "from_name": "站点", "from_address": "a@example.com", "default_to": ["b@example.com"], "default_cc": [], "default_bcc": [], "rate_limit_per_min": 60})
a.post("/api/admin/v1/notification/webhook/config", {"name": "本地", "enabled": True, "url": "http://127.0.0.1:9/hook", "method": "POST", "headers": {}, "body_template": "{\"t\":\"{{title}}\"}", "timeout": 5000})
for b in [{"name": "CPU 测试", "type": "stats", "scope": {"mode": "all", "excludeSids": []}, "signal": {"metric": "cpu"}, "condition": {"thresholds": [90]}, "suppression": {"consecutiveHits": 3}, "actions": {"channelMode": "only", "channels": ["webhook"]}},
          {"name": "memory", "type": "stats", "scope": {"mode": "all", "excludeSids": []}, "signal": {"metric": "mem"}, "condition": {"thresholds": [95]}, "suppression": {"consecutiveHits": 3}, "actions": {"channelMode": "only", "channels": ["webhook"]}}]:
    r = a.post("/api/admin/v1/notification/alert-rules", b)
    if r.get("success") is not True:
        note("建规则", r)
for b in [{"name": "部署通知", "kind": "webhook", "source": "json"}, {"name": "宝塔", "kind": "webhook", "source": "baota"}, {"name": "夜间备份", "kind": "heartbeat", "source": "heartbeat", "schedule": {"type": "interval", "everySec": 86400}, "graceSec": 900}]:
    r = a.post("/api/admin/v1/notification/inbound/endpoints", b)
    if r.get("success") is not True:
        note("建接收入口", r)
for n, c in (("我的脚本", "deploy"), ("查看 负载", "Deploy"), ("apt", "alpha")):
    a.post("/admin/ssh_scripts/add", {"id": "", "name": n, "category": c, "tags": "a,b", "content": "echo ${NAME}", "variables": [{"name": "NAME", "description": "名字", "default": "x"}], "examples": []})
a.post("/api/admin/v1/mtr/policies", {"name": "亚太三网", "targets": [{"host": "1.1.1.1", "label": "上海电信"}, {"host": "www.example.com"}], "scope": {"mode": "all"}, "intervalType": "hourly", "mtrCount": 5})
a.post("/api/admin/v1/mcp/tokens", {"name": "Claude"})
a.post("/api/admin/scheduled-tasks", {"type": "database_backup", "name": "备份任务", "enabled": True, "cronExpr": "0 3 * * *", "params": {}})
tid = (a.get("/api/admin/scheduled-tasks").get("data") or {})
for t in (tid.get("tasks") or []):
    j = (a.post(f"/api/admin/scheduled-tasks/{t['id']}/run-now").get("data") or {}).get("jobId", "")
    a.job("/api/admin/scheduled-tasks/jobs/" + j)
a.post(f"/api/admin/servers/{sids[0]}/billing-adjustments", {"type": "credit", "amount": 2, "currency": "USD", "reason": "补偿"})
a.reauth(); r = a.post(f"/admin/servers/{sids[5]}/del", {})
note("删除一台有账单的节点：", str(r)[:100])
b, bname = a.backup()
check("能备份", bool(bname), b)
a.stop()
tot = fill.fill(W + "/a/nodelux.db", sids[:3])
note("补完历史数据，共", sum(tot.values()), "行：", json.dumps(tot))

# ---------- 另一份放 PostgreSQL ----------
print("== 2 同样的数据放进 PostgreSQL，两边一起启动", flush=True)
shutil.copytree(W + "/a", W + "/b")
for f in glob.glob(W + "/b/nodelux.db*"):
    os.remove(f)
pgdb.newdb("cmpb"); pgdb.use(W + "/b", "cmpb")
p = Panel(18401, W + "/b")
check("PostgreSQL 面板启动（建表）", p.start(), p.tail()); p.stop()
src = pgdb.read_sqlite(W + "/a/nodelux.db")
pgdb.load_pg("cmpb", src)
d = pgdb.diff(src, pgdb.read_pg("cmpb"))
check("两边数据一样", not d, d)
p.cj = a.cj  # 会话也在库里，两边共用同一个登录
p.op, p.csrf = a.op, a.csrf
T0 = time.time() - 1  # 两边从这一刻起各自产生的通知编号不同，不比
with cf.ThreadPoolExecutor(2) as ex:
    r1, r2 = ex.submit(a.start), ex.submit(p.start)
    check("两边都启动", r1.result() and r2.result(), a.tail() + p.tail())
check("登录状态都在", a.token() and p.token())
note("等 75 秒，让两边都做完汇总"); time.sleep(75)
TS = 10  # 汇总后的表对比
A, B = pgdb.read_sqlite(W + "/a/nodelux.db"), pgdb.read_pg("cmpb")


def clean(d):
    """去掉两边本来就会不同、和数据库无关的：「最后存活」时间、每天记的库大小、启动后各自新产生的通知、
    测试里特意新加的商家、刚好满 3 天正要清理的分钟数据。"""
    out = {}
    for t, (c, rs) in d.items():
        i = c.index
        if t == "node_events":
            rs = [r for r in rs if "alive" not in r]
        elif t == "settings":
            rs = [r for r in rs if r[i("k")] != "storage.size_hist"]
        elif t == "merchants":
            rs = [r for r in rs if not str(r[i("name")]).endswith("新加")]
        elif t in ("notify_events", "notify_deliveries"):
            rs = [r for r in rs if r[i("created_at")] < T0]
            if t == "notify_deliveries":  # 启动前后才真正发出去的，两边各发各的，用时差一两毫秒，发完的时间可能跨过一秒
                k, u = i("latency_ms"), i("updated_at")
                rs = [tuple(None if n in (k, u) else v for n, v in enumerate(r)) if r[u] > T0 - 300 else r for r in rs]
        elif t == "metrics_m":
            rs = [r for r in rs if r[i("ts")] > (time.time() - 72 * 3600 + 1800) * 1000]
        out[t] = (c, rs)
    return out


def fuzzy(a, b, skip=()):
    """浮点数允许最后几位不同，其余必须一样。"""
    a, b = clean(a), clean(b)
    rnd = lambda r: tuple(float("%.9g" % v) if isinstance(v, float) else v for v in r)
    A2 = {t: (c, [rnd(r) for r in rs]) for t, (c, rs) in a.items()}
    B2 = {t: (c, [rnd(r) for r in rs]) for t, (c, rs) in b.items()}
    return pgdb.diff(A2, B2, skip)


VOL = ("sessions", "audit_logs", "settings", "nq_kv")
d = fuzzy(A, B, VOL)
check("后台汇总、清理之后，两边每张表还是一样", not d, json.dumps(d, ensure_ascii=False, default=str)[:3000])
for t in ("settings", "nq_kv"):
    ka, kb = dict(A[t][1]), dict(B[t][1])
    x = {k: (str(ka.get(k))[:80], str(kb.get(k))[:80]) for k in set(ka) | set(kb) if ka.get(k) != kb.get(k)}
    if x:
        note(t, "里不同的项：", json.dumps(x, ensure_ascii=False)[:900])
note("行数：", json.dumps(pgdb.counts(B)))

# ---------- 接口对比 ----------
print("== 3 只读接口逐个对比", flush=True)
S0, S1, S2 = sids[:3]
tg = [t["id"] for t in (a.get("/api/admin/monitor/targets").get("data") or []) if isinstance(t, dict)] if isinstance(a.get("/api/admin/monitor/targets").get("data"), list) else []
if not tg:
    tg = [r[0] for r in A["nq_targets"][1]]
ix = {t: A[t][0].index for t in A}
http = [r[0] for r in A["nq_targets"][1] if r[ix["nq_targets"]("test_type")] == "http"]
rules = [r[0] for r in A["notify_rules"][1]]
eps = [r[0] for r in A["inbound_endpoints"][1]]
evid = sorted(r[0] for r in A["notify_events"][1] if r[A["notify_events"][0].index("created_at")] < T0)[:3]  # 启动后新产生的，两边编号不同
runs = [r[1] for r in A["sched_runs"][1]]
share = [r[0] for r in A["share_tokens"][1]]
pk = [json.loads(r[ix["nq_targets"]("probe_config")] or "{}") for r in A["nq_targets"][1]]
keys = [r[ix["nq_targets"]("public_status_key")] for r in A["nq_targets"][1] if r[ix["nq_targets"]("public_status_key")]]
G = []
g = G.append
RNG = ["10min", "1h", "24h", "7d", "30d", "60d", "90d"]
for s in sids[:4]:
    g(f"/api/stats/{s}/detail"); g(f"/stats/{s}/latest"); g(f"/stats/{s}/traffic"); g(f"/stats/{s}"); g(f"/api/admin/v1/servers/{s}/detail")
    for r in RNG:
        g(f"/api/stats/{s}/chart-events?range={r}")
        g(f"/api/stats/{s}/bandwidth/history?range={r}&fields=" + ",".join(fill.NAMES) + (",cpu_max,mem_max,ibw_max,temp_max" if r in ("7d", "30d", "60d", "90d") else ""))
    for r in ("7d", "30d", "90d", "all"):
        g(f"/stats/{s}/disk-history?range={r}")
    for r in ("1h", "6h", "24h", "7d", "30d"):
        g(f"/api/monitor/data?node_id={s}&time_range={r}"); g(f"/api/monitor/data?node_id={s}&time_range={r}&target_id={tg[0]}&include_external=1")
        for gr in ("m", "5m", "h", "d"):
            g(f"/api/monitor/data?node_id={s}&time_range={r}&granularity={gr}")
    for x in ("mtr/snapshots/board", "mtr/snapshots/board?triggerType=schedule", "mtr/snapshots/board?triggerType=manual", "mtr/schedules", "mtr/default-target", "mtr/capabilities", "tcping/capabilities", "address", "network-interfaces",
              f"mtr/nearest?at={now - 7200}&targetId={tg[0]}"):
        g(f"/api/admin/v1/servers/{s}/{x}")
    for x in ("mtr/snapshots/board", "tags", "ip-info", "streaming-unlock"):
        g(f"/api/servers/{s}/{x}")
    for x in ("billing-summary", "billing-adjustments", "isp-targets", "agent-config"):
        g(f"/api/admin/servers/{s}/{x}")
    g(f"/api/monitor/targets?node_id={s}&include_external=1"); g(f"/api/monitor/alert-events?sid={s}&from={now - 86400 * 20}&to={now}"); g(f"/api/admin/v1/notification/alert-events?sid={s}&from={now - 86400 * 20}")
    g(f"/api/admin/streaming-unlock/nodes/{s}/reports"); g(f"/admin/servers/{s}/agent-exec")
    g(f"/api/admin/servers/{s}/billing-summary?period_start={now - 86400 * 40}&period_end={now}")
for v in ("board", "slots"):
    for r in ("1h", "6h", "24h", "7d", "30d", "90d"):
        g(f"/api/network-quality/nodes-overview?view={v}&timeRange={r}")
for r in ("1h", "6h", "24h", "7d", "30d", "90d"):
    g(f"/api/network-quality/nodes-overview?view=series&timeRange={r}&sid={S0}"); g(f"/api/network-quality/nodes-overview?view=series&timeRange={r}&sids={S0},{S1}"); g(f"/api/network-quality/nodes-overview?view=series&timeRange={r}&sid={S0}&fields=range")
    g(f"/api/network-quality/nodes-overview?timeRange={r}"); g(f"/api/network-quality/nodes-overview?timeRange={r}&charts=detailed&maxPoints=200&series=all&include=all")
    for t in tg[:2]:
        g(f"/api/network-quality/target/{t}?timeRange={r}&full=1"); g(f"/api/network-quality/target/{t}?timeRange={r}&sid={S1}")
g(f"/api/network-quality/nodes-overview?view=slots&timeRange=24h&end={now - 90000}")
for m in ("load", "uptime", "traffic_usage", "traffic"):
    for r in ("7d", "30d", "90d"):
        g(f"/api/admin/v1/dashboard/trends?metric={m}&range={r}")
for r in ("7d", "30d", "90d"):
    g(f"/api/admin/v1/dashboard/timeline?range={r}"); g(f"/api/admin/v1/dashboard/timeline?range={r}&resolution=event")
g(f"/api/admin/v1/dashboard/timeline?from={now - 86400 * 10}&to={now - 86400 * 8}")
for x in ("versions", "disk-forecast", "cost", "idle", "idle?page=1&pageSize=2"):
    g("/api/admin/v1/dashboard/" + x)
for x in ("alert-rules", "alert-rules/message-catalog", "email/config", "telegram/config", "webhook/configs", "inbound/sources", "inbound/endpoints", "policy", "stats"):
    g("/api/admin/v1/notification/" + x)
for e in eps:
    g("/api/admin/v1/notification/inbound/endpoints/" + e)
for r in rules:
    g(f"/api/admin/v1/notification/alert-rules/{r}/runtime-targets")
for r in ("24h", "7d", "30d"):
    g("/api/admin/v1/notifications/incidents?range=" + r)
for e in evid:
    g("/api/admin/v1/notifications/events/" + e)
for q in ("", "?limit=20&offset=40", "?status=failed&limit=50", "?status=skipped", f"?since={now - 86400 * 25}&limit=200"):
    g("/api/admin/v1/notifications/deliveries" + q)
g("/api/admin/v1/notifications/stats"); g(f"/api/admin/v1/notifications/stats?since={now - 86400 * 25}")
from urllib.parse import quote
for q in ("", "?page=2&pageSize=20", "?keyword=" + quote("name_1"), "?keyword=" + quote("NAME_1"), "?keyword=" + quote("100%"), "?keyword=" + quote("C:\\x"), "?keyword=" + quote("香港"), "?keyword=" + quote("tokyo"), "?keyword=LOGIN", "?eventType=login_success", "?group=auth", "?group=ai", "?group=security", "?group=important", f"?startTime={(now - 86400 * 5) * 1000}"):
    g("/api/admin/audit/logs" + q)
g("/api/admin/audit/export")
for k in keys:
    g("/api/service-status/services/" + k); g("/service-status/services/" + k)
for t in http:
    for r in ("24h", "7d", "30d", "90d"):
        g(f"/api/admin/monitor/targets/{t}/http-history?range={r}")
for t in tg:
    g("/api/admin/monitor/targets/" + t); g("/api/admin/monitor/alert-owner?id=" + t)
for t in share:
    g(f"/api/admin/v1/stats-share-tokens/{t}/access-logs")
for r in runs:
    g("/api/admin/scheduled-tasks/runs/" + r)
for x in ("", "&state=enabled", "&search=" + quote("香港"), "&policyId=__standalone__", "&targetHost=1.1.1.1"):
    g("/api/admin/v1/mtr/nodes?x=1" + x)
for x in gs:
    g(f"/api/admin/v1/groups/{x}/usage")
G += """/ /api/public/bootstrap /api/allnode_status /api/groups /api/servers/billing /api/servers/tags/catalog /api/version /api/service-status /service-status /network-quality /api/monitor/targets /api/monitor/targets?include_external=1
/api/monitor/nodes /api/analytics/snapshot /api/exchange/cny?base=USD /api/exchange/cny/table?bases=USD,EUR,JPY /api/settings/performance-mode /me /health /manifest.json
/admin /admin/servers /admin/analytics /admin/notifications /admin/groups /admin/monitor /admin/billing /admin/logs /admin/settings /admin/storage /admin/security /admin/scheduled-tasks /admin/ssh_scripts /admin/merchants /admin/db
/api/admin/v1/groups /api/admin/v1/merchants /api/admin/v1/merchants/aff-tag-settings /api/admin/v1/servers/overview /api/admin/v1/servers/add-context /api/admin/v1/servers/ssh-key-sources /api/admin/v1/servers/ssh-key-sources?q=HK
/api/admin/v1/ssh-scripts /api/admin/v1/stats-share-tokens /api/admin/v1/mcp /api/admin/v1/onboarding /api/admin/v1/access-control /api/admin/v1/monitor/health/overview /api/admin/v1/monitor/target-catalog /api/admin/v1/mtr/policies /api/admin/v1/mtr/policies?search=ASIA
/api/admin/v1/security/context /api/admin/v1/security/sessions /api/admin/v1/auth/reauth /api/admin/v1/auth/second-factor /api/admin/v1/auth/second-factor/reminder /api/admin/v1/auth/password-context /api/admin/v1/auth/passkeys
/api/admin/v1/ai/webssh/entries /api/admin/v1/logs/stats /api/admin/v1/logs/stats?hours=48 /api/admin/v1/notification/alert-rules
/api/admin/monitor/regions /api/admin/monitor/targets /api/admin/monitor/schedule-config /api/admin/monitor/scheduler-settings /api/admin/monitor/status-page-settings /api/admin/monitor/isp-display-targets /api/admin/nodes/stats
/api/admin/billing-report/summary /api/admin/billing-report/history /api/admin/settings/overview /api/admin/config/health /api/admin/scheduled-tasks?runLimit=50 /api/admin/scheduled-tasks/nodes/settings /api/admin/scheduled-tasks/cron/validate?expr=0+3+*+*+*
/api/admin/streaming-unlock/nodes /api/admin/security/stats /api/admin/security/csp-domains /api/admin/security/http-settings /api/admin/security/auth-settings /api/admin/security/captcha-settings /api/admin/security/domain-split /api/admin/security/ssh-encryption/status
/api/admin/2fa/status /api/admin/personalization /api/admin/themes /api/admin/frontend-theme /api/admin/public-files /api/admin/public-files/settings /api/admin/packages/dev-mode /api/admin/plugins/ /api/admin/plugins/usage /api/admin/autodiscovery/config
/admin/autodiscovery/pending /admin/autodiscovery/discovered /api/admin/servers/active-probes/status /api/admin/servers/active-probes/strategy /admin/notification/servers /admin/advanced-settings/network-quality /admin/login-path /admin/login-path/config
/api/storage/thresholds /api/storage/retention /api/preferences /api/admin/github/config /api/admin/github/whitelist /admin/settings/agent-releases /api/admin/database-backups /api/admin/database-backups/protection
/api/storage/status /api/storage/history /api/system/capabilities /admin/postgresql-status /api/admin/db/export-preflight""".split()
P = [("/api/stats/batch-traffic", {"serverIds": sids}), ("/api/stats/batch-traffic", {"sids": sids, "nodeIds": sids}), ("/api/monitor/batch-network-summary", {"serverIds": sids, "isp": True, "ispTrend": True}),
     ("/api/monitor/batch-network-summary", {"nodeIds": sids}), ("/admin/servers/orphan-stats", {"includeBilling": True}), ("/admin/ssh_scripts/get", {}), ("/admin/ssh_scripts/get", {"id": 1}), (f"/admin/servers/{S0}/stats", {}),
     (f"/admin/servers/{S0}/traffic-preview", {"traffic_reset_day": 3, "cycle": "monthly"})]
# 本来就该不同的：数据库类型、大小、耗时、随机票据、最近会话等
IGN = re.compile(r"(^|\.)(asOf|generatedAt|serverTime|now|timestamp|ts_ms|csrfToken|ticket|nonce|uptime|elapsedMs|durationMs|ageSec|ageSeconds|lastSeenAt|last_seen|expiresIn|remainingMs|sizeBytes|dbSize|updatedAgo|jobId|modified|totalSize|dbType|autoBackup|files\.size)$")
KNOWN = {  # 两种数据库说明本来就不一样的接口，不逐字对比，下面单独看
    "/api/storage/status", "/api/storage/history", "/api/system/capabilities", "/admin/postgresql-status", "/api/admin/db/export-preflight"}


def flat(v, p="", out=None):
    out = {} if out is None else out
    if isinstance(v, dict):
        for k, x in v.items():
            flat(x, p + "." + str(k), out)
        if not v:
            out[p] = "{}"
    elif isinstance(v, list):
        for i, x in enumerate(v):
            flat(x, f"{p}[{i}]", out)
        if not v:
            out[p] = "[]"
    else:
        out[p] = v
    return out


LAST = set()  # 只差末位的


def same(x, y):
    if x == y:
        return True
    if isinstance(x, float) and isinstance(y, float) and abs(x - y) < 0.0011 and round(x, 3) == x and round(y, 3) == y:
        LAST.add((x, y)); return True  # 平均值正好卡在四舍五入的界线上：两边相加的先后不同，第三位小数会差 1
    if isinstance(x, (int, float)) and isinstance(y, (int, float)) and not isinstance(x, bool) and not isinstance(y, bool):
        return abs(x - y) <= 1e-6 * max(1, abs(x), abs(y))
    return False


def parse(t):
    s = t.decode("utf-8", "replace")
    try:
        return json.loads(s)
    except ValueError:
        s = re.sub(r"[0-9a-f]{64}", "<hash>", s).replace("18401", "18400")
        m = re.findall(r"<script[^>]*type=\"application/json\"[^>]*>(.*?)</script>", s, re.S)
        blobs = {}
        for i, x in enumerate(m):
            try:
                blobs[str(i)] = json.loads(x)
            except ValueError:
                blobs[str(i)] = x
        return {"html": re.sub(r"nonce=\"[^\"]+\"|nonce-[^' ]+", "", re.sub(r"<script[^>]*>.*?</script>", "", s, flags=re.S)), "json": blobs} if m else {"text": re.sub(r"nonce=\"[^\"]+\"|nonce-[^' ]+", "", s)}


def both(m, path, body=None):
    with cf.ThreadPoolExecutor(2) as ex:
        x, y = ex.submit(a.raw, m, path, body), ex.submit(p.raw, m, path, body)
        x, y = x.result(), y.result()
    return x, y


def canon(v, p=""):
    """去掉不比的内容，列表里的对象按内容排好：排好以后一样，说明只是先后不同。"""
    if isinstance(v, dict):
        return {k: canon(x, p + "." + k) for k, x in v.items() if not IGN.search(p + "." + k)}
    if isinstance(v, list):
        new = lambda x: isinstance(x, dict) and any(isinstance(x.get(k), (int, float)) and T0 <= x[k] / (1000 if x[k] > 1e11 else 1) for k in ("created_at", "createdAt", "startedAt", "event_created_at", "at"))
        xs = [canon(x, p) for x in v if not new(x)]
        return sorted(xs, key=lambda x: json.dumps(x, sort_keys=True, ensure_ascii=False, default=str)) if any(isinstance(x, (dict, list)) for x in xs) else xs
    return float("%.7g" % v) if isinstance(v, float) else v


ORDER = {}  # 内容一样、只是先后不同的请求 → 第一处不同


def once(m, path, body=None):
    (c1, t1, _), (c2, t2, _) = both(m, path, body)
    if c1 != c2:
        return {"状态码": (c1, c2, t1[:200].decode("utf-8", "replace"), t2[:300].decode("utf-8", "replace"))}, c1
    v1, v2 = parse(t1.replace(b"18401", b"18400")), parse(t2.replace(b"18401", b"18400"))

    def cmp(x, y):
        f1, f2 = flat(x), flat(y)
        close = lambda q: q.endswith("latency_ms") and all(isinstance(f.get(q), (int, float)) for f in (f1, f2)) and abs(f1[q] - f2[q]) <= 5
        return {q: (f1.get(q, "无"), f2.get(q, "无")) for q in list(f1) + [z for z in f2 if z not in f1] if not same(f1.get(q, "无"), f2.get(q, "无")) and not close(q) and not IGN.search(re.sub(r"\[\d+\]", "", q))}
    d = cmp(v1, v2); ORDER.pop(path, None)
    if d:
        d2 = cmp(canon(v1), canon(v2))
        if not d2:
            ORDER[path] = next(iter(d.items()))
        d = d2
    return d, c1


def compare(reqs):
    """全部比一遍，不同的隔一会再比（访客接口有 20 秒缓存，两边不一定同时更新），最后还不同的才算。"""
    left, res, codes = list(reqs), {}, {}
    for w in (2, 22, 2, 22, 0):
        nxt = []
        for q in left:
            k = " ".join(q[:2]) if q[0] != "GET" else q[1]
            d, codes[k] = once(*q)
            if d:
                res[k] = d; nxt.append(q)
            else:
                res.pop(k, None)
        left = nxt
        if not left:
            break
        print(f"    还有 {len(left)} 个不同，{w} 秒后再比", flush=True); time.sleep(w)
    return res, codes


bad, codes = compare([("GET", x) for x in dict.fromkeys(G)] + [("POST", x, b) for x, b in P])
for x in KNOWN:
    note("数据库相关的接口：", x, json.dumps(bad.pop(x, None), ensure_ascii=False, default=str)[:700])
n4 = [f"{c} {x}" for x, c in codes.items() if c >= 400]
T = [{b.get("dbType") for b in ((x.get("/api/admin/database-backups").get("data") or {}).get("backups") or [])} for x in (a, p)]
check("备份列表里各写各的数据库类型", T == [{"sqlite"}, {"postgresql"}], T)
note(f"只差第三位小数的 {len(LAST)} 处：", sorted(LAST)[:5])
note(f"内容一样、只是先后不同的 {len(ORDER)} 个：", json.dumps({re.sub(r"[a-z0-9]{10,}", "…", k): str(v)[:120] for k, v in ORDER.items()}, ensure_ascii=False)[:3500])
check(f"{len(dict.fromkeys(G)) + len(P)} 个请求两边返回一样", not bad, f"{len(bad)} 个不同")
for k, d in bad.items():
    items = list(d.items())
    print(f"    不同 {k}（{len(items)} 处）：" + json.dumps(items[:5], ensure_ascii=False, default=str)[:900])
if n4:
    note("返回 4xx/5xx 的请求（两边相同）：", "；".join(n4))
pub = [x for x in G if x.startswith(("/api/stats", "/api/network", "/api/monitor", "/stats", "/api/servers", "/api/service", "/api/allnode", "/api/groups", "/")) and "/admin" not in x]
ja, jp = a.op, p.op
import urllib.request
a.op, p.op = urllib.request.build_opener(), urllib.request.build_opener()
bad, _ = compare([("GET", x) for x in dict.fromkeys(pub)])
check(f"访客身份 {len(dict.fromkeys(pub))} 个请求两边返回一样", not bad, json.dumps({k: list(v.items())[:3] for k, v in list(bad.items())[:12]}, ensure_ascii=False, default=str)[:4000])
a.op, p.op = ja, jp
e1, e2 = a.errors(), p.errors()
check("两边日志都没有报错", not e1 and not e2, (e1[:3], e2[:6]))
warn = [l for l in open(p.log, errors="replace") if "SQLSTATE" in l or "syntax error" in l]
check("PostgreSQL 面板日志里没有数据库报错", not warn, "".join(warn[:6]))

# ---------- 同样的操作 ----------
print("== 4 两边做同样的修改，结果是否一样", flush=True)


def act(name, m, path, body=None):
    (c1, t1, _), (c2, t2, _) = both(m, path, body)
    x, y = parse(t1), parse(t2.replace(b"18401", b"18400"))
    f1, f2 = flat(x), flat(y)
    df = {q: (f1.get(q), f2.get(q)) for q in set(f1) | set(f2) if not same(f1.get(q), f2.get(q)) and not IGN.search(q) and not re.search(r"\.(id|token|createdAt|updatedAt|created_at|updated_at)$", q)}
    check(f"{name}：两边返回一样", c1 == c2 and not df, (c1, c2, str(list(df.items())[:3])[:500]))
    return x, y


a.reauth(); p.reauth()
act("分组改名", "POST", f"/admin/groups/{gs[1]}/edit", {"name": "欧洲 Europe"})
act("分组排序", "POST", "/admin/groups/order", {"groups": [gs[2], gs[0], gs[1]]})
act("节点排序", "POST", "/admin/servers/ord", {"servers": [sids[2], sids[0], sids[1]]})
act("编辑节点", "POST", f"/admin/servers/{S1}/edit", {"name": "Tokyo 改名", "notes": "NUL\x00 和 非法字符\ud83d".encode("utf-8", "ignore").decode()})
act("删分组", "POST", f"/admin/groups/{gs[0]}/del", {})
act("续费", "POST", f"/api/admin/servers/{S0}/renew", {"period": "3m"})
act("重置流量周期", "POST", f"/admin/servers/{S0}/reset-traffic-period", {})
act("改公开节点的标签", "POST", f"/api/servers/{S0}/tags", {"tags": [{"name": "新 标签", "color": "#00ff00"}]})
act("改监控目标", "PUT", f"/api/admin/monitor/targets/{tg[0]}", {"name": "上海电信 改", "host": "127.0.0.1", "port": 81, "test_type": "tcping", "address_family": "auto", "mode": "all", "auto_assign": "all", "node_ids": [], "isp": "telecom", "description": ""})
act("删监控目标", "DELETE", f"/api/admin/monitor/targets/{tg[-1]}")
act("清理遗留数据", "POST", "/admin/servers/cleanup-orphans", {"includeBilling": True})
act("清理过期数据", "POST", "/api/admin/cleanup-expired", {})
act("撤销分享", "POST", f"/api/admin/v1/stats-share-tokens/{share[0]}/actions/revoke", {})
act("删除节点", "POST", f"/admin/servers/{S2}/del", {})
act("存储清理", "POST", "/api/storage/cleanup", {"targets": ["audit_logs", "metrics", "traffic"], "days": 30})
act("整理数据库", "POST", "/api/storage/optimize", {})
time.sleep(8)
A, B = pgdb.read_sqlite(W + "/a/nodelux.db"), pgdb.read_pg("cmpb")
d = fuzzy(A, B, VOL)
check("改完之后两边每张表还是一样", not d, json.dumps(d, ensure_ascii=False, default=str)[:3000])
LIST = ("/api/admin/v1/groups", "/api/admin/v1/servers/overview", "/api/groups", "/api/allnode_status", "/api/admin/monitor/targets", "/api/admin/monitor/regions")
bad, _ = compare([("GET", x) for x in LIST])
for path in LIST:
    check(f"改完之后 {path} 顺序和内容一样", path not in bad, json.dumps(list(bad.get(path, {}).items())[:4], ensure_ascii=False, default=str)[:700])

# ---------- 切换、备份、恢复 ----------
print("== 5 来回切换、备份、恢复，数据一条不少", flush=True)
p.stop(); a.stop()
base = pgdb.read_sqlite(W + "/a/nodelux.db")
AUD = lambda d: {t: (c, [r for r in rs if not (t == "audit_logs" and r[c.index("id")] > maxid)]) for t, (c, rs) in d.items()}
maxid = max(r[0] for r in base["audit_logs"][1])


def settings_diff(x, y):
    kx, ky = dict(x["settings"][1]), dict(y["settings"][1])
    return {k: (str(kx.get(k))[:60], str(ky.get(k))[:60]) for k in set(kx) | set(ky) if kx.get(k) != ky.get(k)}


# 时间在走，面板自己会继续汇总、清理：这几张表只要求"原来有的都在"
GROW = {"sessions", "audit_logs", "settings", "nq_kv", "nq_5m", "nq_h", "nq_d", "nq_m", "metrics_h", "metrics_m", "traffic_hourly", "notify_events", "notify_deliveries", "sched_runs", "inbound_incidents", "inbound_endpoints", "agent_tasks"}


KEEP = {"metrics_m": (3, 1000), "metrics_h": (91, 1000), "nq_m": (3, 1), "nq_5m": (8, 1), "nq_h": (32, 1), "nq_d": (90, 1), "nq_http": (91, 1)}  # 保留天数、时间单位


def kept(name, x, y):
    """x 里的每一行都要还在 y 里。测试跑着的时候刚好过了保留天数、被正常清理的，单独数出来，不算丢。"""
    x, y = AUD(clean(x)), AUD(clean(y))
    d = pgdb.diff(x, y, GROW)
    lost = {}
    for t in GROW - {"settings", "sessions", "nq_kv"}:
        (ca, ra), (cb, rb) = x[t], y[t]
        ix = [cb.index(z) for z in ca]
        have = {tuple(r[i] for i in ix) for r in rb}
        miss = [r for r in ra if r not in have]
        if t in KEEP and miss:
            days, unit = KEEP[t]; k = ca.index("ts"); old = [r for r in miss if r[k] < (time.time() - days * 86400) * unit]
            note(f"  {t}：{len(old)} 行刚满 {days} 天，正常清理"); miss = [r for r in miss if r not in old]
        if miss:
            lost[t] = (len(miss), miss[:2])
    check(name, not d and not lost, json.dumps({"不同": d, "少了": lost}, ensure_ascii=False, default=str)[:2500])
    note("  设置里不同的项：", json.dumps(settings_diff(x, y), ensure_ascii=False)[:600])


def switch(x, target, sec=240):
    x.reauth()
    r = x.post("/admin/database-switch", {"targetMode": target})
    ok = "已开始" in json.dumps(r, ensure_ascii=False)
    t0, last = time.time(), {}

    def f():
        nonlocal last
        s = x.get("/admin/postgresql-status", timeout=3)
        m = x.get("/admin/migration-progress", timeout=3)
        last = m or last
        return (s.get("data") or s).get("currentMode") == target
    got = wait(f, sec, 1)
    check(f"切换到 {target}", ok and got, (r, last, x.tail(800)))
    return time.time() - t0


c = Panel(18402, W + "/c")
shutil.copytree(W + "/a", W + "/c", dirs_exist_ok=True)
pgdb.newdb("cmpc")
check("启动", c.start(loop=True), c.tail()); c.login(); c.reauth()
c.post("/admin/postgresql-config", pgdb.conf("cmpc"))
t = switch(c, "postgresql"); note(f"SQLite → PostgreSQL 用时 {t:.0f} 秒，共 {sum(pgdb.counts(base).values())} 行")
kept("SQLite → PostgreSQL 后数据一条不少", base, pgdb.read_pg("cmpc"))
mid = pgdb.read_pg("cmpc")
r = c.post("/admin/merchants/add", {"name": "切换后新加", "admin_url": "", "aff_url": ""}); check("切换后能继续新增（编号接着往后）", ((r.get("data") or r).get("id") or 0) > max(x[0] for x in base["merchants"][1]), r)
switch(c, "sqlite")
c.stop(); kept("PostgreSQL → SQLite 后数据一条不少", mid, pgdb.read_sqlite(W + "/c/nodelux.db")); kept("来回一圈和最初的一样", base, pgdb.read_sqlite(W + "/c/nodelux.db"))
check("启动", c.start(loop=True), c.tail()); c.login(); c.reauth()
switch(c, "postgresql"); switch(c, "sqlite"); switch(c, "postgresql")
kept("连着再切三次，还是一条不少", base, pgdb.read_pg("cmpc"))

j, name = c.backup(); check("PostgreSQL 下能备份", bool(name), j)
blobP = open(f"{W}/c/backups/{name}", "rb").read()
snapP = pgdb.read_pg("cmpc")
check("SQLite 面板启动", a.start(loop=True), a.tail()); a.login()
j, name = a.backup(); blobS = open(f"{W}/a/backups/{name}", "rb").read(); snapS = pgdb.read_sqlite(W + "/a/nodelux.db")
note("备份大小：PostgreSQL", len(blobP), "SQLite", len(blobS))
new = Panel(18403, W + "/d"); new.start(loop=True); new.first("Fresh-Pass-1")
st = new.restore(blobP, pw="Fresh-Pass-1"); check("PostgreSQL 的备份恢复到新装的 SQLite 面板", st.get("restarted") or st.get("status") == "completed", st)
new.stop(); kept("恢复后数据一条不少（PostgreSQL → SQLite）", snapP, pgdb.read_sqlite(W + "/d/nodelux.db"))
pgdb.newdb("cmpe"); e = Panel(18404, W + "/e"); os.makedirs(W + "/e", exist_ok=True); pgdb.use(W + "/e", "cmpe"); e.start(loop=True); e.first("Fresh-Pass-1")
st = e.restore(blobS, pw="Fresh-Pass-1"); check("SQLite 的备份恢复到 PostgreSQL 面板", st.get("restarted") or st.get("status") == "completed", st)
e.login(); kept("恢复后数据一条不少（SQLite → PostgreSQL）", snapS, pgdb.read_pg("cmpe"))
r = e.post("/admin/merchants/add", {"name": "恢复后新加", "admin_url": "", "aff_url": ""}); check("恢复后能继续新增", ((r.get("data") or r).get("id") or 0) > max(x[0] for x in base["merchants"][1]), r)
j, name = e.backup(); st = e.restore(name=name); check("PostgreSQL 面板恢复自己的备份", st.get("restarted") or st.get("status") == "completed", st)
e.login(); kept("恢复自己的备份后一条不少", snapS, pgdb.read_pg("cmpe"))
for x in (a, c, e):
    x.stop()
for x in (c, e, new):
    er = [l for l in open(x.log, errors="replace") if "SQLSTATE" in l or "panic" in l]
    check(f"{os.path.basename(x.data)} 的日志里没有数据库报错", not er, "".join(er[:5]))
done()
