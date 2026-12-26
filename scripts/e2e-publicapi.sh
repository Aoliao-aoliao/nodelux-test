#!/usr/bin/env bash
# 文档「公开接口」页写给第三方用的每个接口：字段齐不齐、单位和范围对不对、和真实数据对得上、访客看不到不该看的。
# 独立面板（端口 18250）+ 真实探针。顺带核对几个没有别的脚本看过结果的后台接口（TCPing、IP 信息刷新、流媒体立即检测、清空已删节点账单、三网锁定清除）。
set -u
D=/tmp/nlx-pubapi
pkill -f "listen :18250" 2>/dev/null; pkill -f "$D/agent run" 2>/dev/null; sleep 1
rm -rf $D; mkdir -p $D/data/agents; chmod 700 $D
cp /opt/nodelux/data/agents/* $D/data/agents/; cp $D/data/agents/nodelux-agent-linux-amd64 $D/agent
cat > $D/t.py <<'PY'
import http.cookiejar, json, os, re, shutil, subprocess, time, urllib.error, urllib.request
from datetime import datetime
D = "/tmp/nlx-pubapi"; EXE = "/opt/nodelux/nodelux-panel"; B = "http://127.0.0.1:18250"; PW = "Test-Pass-123"
n = [0, 0]
def check(name, cond, info=""):
    n[0 if cond else 1] += 1
    print(("  PASS " if cond else "  FAIL ") + name + ("" if cond else " :: " + str(info)[:900]), flush=True)
cj = http.cookiejar.CookieJar(); op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj)); csrf = [""]
def raw(m, path, body=None, guest=False):
    r = urllib.request.Request(B + path, data=None if body is None else json.dumps(body).encode(), method=m, headers={"Content-Type": "application/json", **({} if guest else {"X-CSRF-Token": csrf[0]})})
    try: x = (urllib.request.build_opener() if guest else op).open(r, timeout=120); return x.status, x.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e: return e.code, e.read().decode("utf-8", "replace")
def req(m, path, body=None):
    t = raw(m, path, body)[1]
    try: return json.loads(t)
    except ValueError: return {"_raw": t[:500]}
def pub(path, body=None): # 第三方程序的调法：没有登录
    c, t = raw("POST" if body is not None else "GET", path, body, guest=True)
    try: return c, json.loads(t)
    except ValueError: return c, {"_raw": t[:500]}
S = lambda v: json.dumps(v, ensure_ascii=False)
def wait(f, sec, step=1):
    t = time.time()
    while time.time() - t < sec:
        v = f()
        if v: return v
        time.sleep(step)
    return f()
num = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool)
near = lambda a, b, p: num(a) and num(b) and abs(a - b) <= p * max(abs(b), 1)
has = lambda d, *k: isinstance(d, dict) and not [x for x in k if x not in d]
miss = lambda d, *k: [x for x in k if not isinstance(d, dict) or x not in d]
panel = subprocess.Popen([EXE, "serve", "--listen", ":18250", "--data", D + "/data"], stdout=open(D + "/panel.log", "a"), stderr=subprocess.STDOUT)
def up():
    try: return b"ok" in urllib.request.urlopen(B + "/health", timeout=2).read()
    except Exception: return False
wait(up, 30, .5)
def token():
    m = re.search(r'"csrfToken":"([0-9a-f]{64})"', raw("GET", "/admin/servers")[1]); csrf[0] = m.group(1) if m else ""; return bool(m)
code = re.search(r"[A-Z0-9]{4}-[A-Z0-9]{4}", subprocess.run([EXE, "login", "--data", D + "/data"], capture_output=True, text=True).stdout).group(0)
req("POST", "/login/first-code", {"code": code}); token(); req("POST", "/admin/change-password", {"newPassword": PW})
cj.clear(); req("POST", "/login", {"originalPassword": PW}); check("准备：登录", token()); req("POST", "/api/admin/v1/auth/reauth", {"secret": PW})
def add(name, status=1, **k): return re.search(r'"sid": "([a-z0-9]+)"', S(req("POST", "/admin/servers/add", {"name": name, "status": status, **k}))).group(1)
tok = req("POST", "/api/admin/v1/node-enrollments", {"validityMinutes": 30})["data"]["token"]
subprocess.run([D + "/agent", "register", "--panel", B, "--key", tok, "--config", D + "/agent.json"], capture_output=True)
A = json.load(open(D + "/agent.json"))["sid"]
agent = subprocess.Popen([D + "/agent", "run", "--config", D + "/agent.json"], stdout=open(D + "/agent.log", "a"), stderr=subprocess.STDOUT)
OFF, PRIV, STOP = add("没上线过的"), add("私有的", 2), add("停用的", 0)
req("POST", f"/admin/servers/{A}/edit", {"traffic_limit": 1000 * 1000 ** 3, "data": {"traffic": {"unitBase": 1000}}})
T1 = req("POST", "/api/admin/monitor/targets", {"name": "本机端口", "host": "127.0.0.1", "test_type": "tcping", "port": 18250, "address_family": "auto", "mode": "all", "auto_assign": "all", "node_ids": []})
H1 = req("POST", "/api/admin/monitor/targets", {"name": "本机网页", "test_type": "http", "mode": "all", "auto_assign": "all", "node_ids": [],
     "probe_config": {"version": 2, "enabled": True, "url": B + "/health", "method": "GET", "bodyType": "json", "expectedStatus": [], "assertion": {"operator": "", "value": ""}, "followRedirects": True, "tlsSkipVerify": False, "timeoutSec": 5, "publicStatusEnabled": True}})
check("准备：两个监控目标", T1.get("success") and H1.get("success"), (T1, H1))
def node(k=None):
    d = pub("/api/allnode_status")[1].get("data") or {}; return d if k is None else d.get(k) or {}
check("准备：探针在线", wait(lambda: (node(A).get("stat") or {}).get("cpu") and not node(A)["stat"].get("offline"), 40), node(A))
time.sleep(5)

print("== 1 全部节点实时状态", flush=True)
c, r = pub("/api/allnode_status"); d = r.get("data") or {}; now = time.time()
check("外层：success、timestamp、order、data", c == 200 and has(r, "success", "timestamp", "order", "data") and near(r["timestamp"], now, 0) or abs(r["timestamp"] - now) < 5, r.get("timestamp"))
check("访客只看到公开节点，没有私有和停用的", set(d) == {A, OFF} and set(r["order"]) == {A, OFF} and "私有的" not in S(r), (list(d), r.get("order")))
x = d[A]; st = x["stat"]
check("节点字段都在", not miss(x, "name", "status", "group_id", "group_ids", "group_name", "groups", "last_online", "sampleUpdatedAt", "expire_time", "expire", "days_until_expiry", "protocolBadge", "data", "stat", "traffic_stats"), miss(x, "name", "status", "group_id", "group_ids", "group_name", "groups", "last_online", "sampleUpdatedAt", "expire_time", "expire", "days_until_expiry", "protocolBadge", "data", "stat", "traffic_stats"))
check("状态、时间、到期的口径", x["status"] == 1 and abs(x["last_online"] - now) < 30 and abs(x["sampleUpdatedAt"] - now * 1000) < 30000 and x["expire_time"] == 0 and x["expire"] == "" and x["days_until_expiry"] is None and x["protocolBadge"] in ("ipv4", "ipv6", "dual", "none"), {k: x.get(k) for k in ("status", "last_online", "sampleUpdatedAt", "expire_time", "expire", "days_until_expiry", "protocolBadge")})
mem = {l.split(":")[0]: int(l.split()[1]) * 1024 for l in open("/proc/meminfo")}; du = shutil.disk_usage("/")
check("CPU 是 0–1，核数和本机一致", 0 <= st["cpu"]["multi"] <= 1 and st["cpu"]["cores_logical"] == os.cpu_count() and 1 <= st["cpu"]["cores"] <= os.cpu_count(), st["cpu"])
v = st["mem"]["virtual"]; check("内存是字节，和本机一致", near(v["total"], mem["MemTotal"], .02) and near(v["used"] + v["available"], v["total"], .02) and near(v["usedPercent"], v["used"] / v["total"] * 100, .02), v)
f = st["fullestDisk"]; check("最满的硬盘：字段和范围", has(f, "mount", "percent", "used", "total", "free") and 0 <= f["percent"] <= 100 and f["used"] <= f["total"], f)
f = st["diskSummary"]; check("硬盘合计：不小于系统盘，百分比对得上", f["total"] >= du.total * .98 and 0 <= f["usedPercent"] <= 100 and f["used"] + f["free"] <= f["total"] * 1.02, (f, du))
check("网速和累计流量", num(st["net"]["delta"]["in"]) and num(st["net"]["delta"]["out"]) and st["net"]["total"]["in"] > 0 and st["offline"] is False, st["net"])
t = x["traffic_stats"]; check("流量字段都在，口径对", not miss(t, "used", "used_in", "used_out", "today_used", "limit", "remaining", "ratio", "unlimited", "unit_base", "next_reset", "status") and t["unit_base"] == 1000 and t["limit"] == 1000 * 1000 ** 3 and t["unlimited"] is False and near(t["remaining"], t["limit"] - t["used"], .001) and t["status"] == "normal", t)
o = d[OFF]; check("没上线过的：offline、数值为空、last_online 为 0、流量不限", o["stat"]["offline"] is True and o["last_online"] == 0 and o["sampleUpdatedAt"] is None and o["traffic_stats"]["limit"] == 0 and o["traffic_stats"]["remaining"] == -1 and o["traffic_stats"]["unlimited"] is True, o)
check("没识别出地区时 location 是空对象", o["data"]["location"] == {} and isinstance(o["data"]["tags"], list), o["data"])

print("== 2 分组和版本", flush=True)
c, r = pub("/api/groups"); g = r["data"]; check("分组：默认分组在最前", c == 200 and g[0]["id"] == "default" and g[0]["is_default"] == 1 and has(g[0], "name", "top"), r)
c, r = pub("/api/version"); check("版本号", c == 200 and re.fullmatch(r"\d+\.\d+\.\d+", r["version"]), r)

print("== 3 历史曲线、流量、硬盘", flush=True)
c, r = pub(f"/api/stats/{A}/bandwidth/history"); d = r["data"]
check("曲线默认 24 小时、网速", c == 200 and r["status"] == "success" and has(d, "timestamps", "ibw", "obw") and "cpu" not in d, list(d))
H = f"/api/stats/{A}/bandwidth/history?range=10min&fields=cpu,mem,swap,ibw,obw,disk_r,disk_w,load1,load5,load15,tcp,tcp_est,temp"
wait(lambda: pub(H)[1]["data"]["timestamps"], 150, 3); now = time.time(); c, r = pub(H); d = r["data"] # 刚上线时还没有历史，等第一批写进来
F = ("cpu", "mem", "swap", "ibw", "obw", "disk_r", "disk_w", "load1", "load5", "load15", "tcp", "tcp_est", "temp")
check("能要的字段都有，每条和时间一样长", not miss(d, *F) and len(d["timestamps"]) > 0 and all(len(d[k]) == len(d["timestamps"]) for k in F), {k: len(d.get(k) or []) for k in ("timestamps",) + F})
check("时间是毫秒，CPU 和内存是 0–100", abs(d["timestamps"][-1] - now * 1000) < 120000 and all(y is None or 0 <= y <= 100 for k in ("cpu", "mem", "swap") for y in d[k]) and near([y for y in d["mem"] if y is not None][-1], v["usedPercent"], .25), (d["timestamps"][-1:], d["mem"][-3:]))
check("不支持的范围返回 400", pub(f"/api/stats/{A}/bandwidth/history?range=5h")[0] == 400, "")
for g in ("1h", "24h", "7d", "30d", "60d", "90d"): check(f"范围 {g}", pub(f"/api/stats/{A}/bandwidth/history?range={g}&fields=cpu,cpu_max")[0] == 200, "")
c, r = pub(f"/stats/{A}/traffic"); d = r["data"]
check("流量序列：24 小时、31 天、12 个月，每项 [入站, 出站]", (len(d["hs"]), len(d["ds"]), len(d["ms"])) == (24, 31, 12) and all(len(y) == 2 for k in ("hs", "ds", "ms") for y in d[k]), {k: len(d[k]) for k in ("hs", "ds", "ms")})
M = ("used", "used_in", "used_out", "today_used", "limit", "remaining", "ratio", "status", "period_type", "period_label", "next_reset")
check("本月和周期用量的字段", not miss(d["monthly"], *M) and not miss(d["period"], *M), (miss(d["monthly"], *M), miss(d["period"], *M)))
y = d["history"]; check("分段信息和序列一一对应", all(len(y[k]) == len(d[k]) and not miss(y[k][-1], "start", "end", "in", "out", "status") and y[k][-1]["status"] == "partial" for k in ("hs", "ds", "ms")) and y["hs"][-1]["start"] > 1e12, S(y)[:500])
c, r = pub("/api/stats/batch-traffic", {"serverIds": [A, OFF, PRIV, "none"]}); m = r["summary"]
check("批量流量：只给可见的，汇总数对得上", c == 200 and set(r["data"]) == {A, OFF} and m["requestedServers"] == 4 and m["serversWithData"] == 2 and m["timestamp"] > 1e12 and has(r["data"][A], "monthly", "period", "today") and num(r["data"][A]["today"]["used"]), (m, list(r["data"])))
check("批量流量：没传编号返回 400", pub("/api/stats/batch-traffic", {"serverIds": []})[0] == 400 and pub("/api/stats/batch-traffic", {})[0] == 400, "")
c, r = pub(f"/stats/{A}/disk-history"); d = r["data"]; ready = d["state"] == "ready"
check("硬盘历史：字段和口径", c == 200 and d["sid"] == A and d["range"] == "7d" and d["granularity"] == "hourly" and d["state"] in ("ready", "empty") and (not ready or has(d["series"][0], "mount", "points") and has(d["series"][0]["points"][0], "t", "usedBytes", "totalBytes", "availableBytes", "usedPct", "gapAfter")), d)
for p in (f"/api/stats/{PRIV}/bandwidth/history", f"/stats/{PRIV}/traffic", f"/stats/{PRIV}/disk-history", f"/api/stats/{STOP}/bandwidth/history", "/stats/none/traffic", f"/api/network-quality/target/x?sid={A}"): check("看不到的返回 404：" + p.replace(PRIV, "私有").replace(STOP, "停用").replace(A, "公开"), pub(p)[0] == 404, pub(p))

print("== 4 网络质量", flush=True)
ID = (T1.get("data") or {}).get("id") or S(T1)
def lines():
    d = pub("/api/network-quality/nodes-overview?timeRange=1h&series=packetloss")[1]["data"]; return d if any(t["metrics"]["hasData"] for x in d["nodes"] for t in x["targets"]) else None
d = wait(lines, 150, 5) or pub("/api/network-quality/nodes-overview?timeRange=1h")[1]["data"]; N = {x["nodeId"]: x for x in d["nodes"]}
check("按节点概览：字段都在", set(N) == {A, OFF} and not miss(N[A], "nodeId", "nodeName", "realtimeOnline", "groupId", "groupName", "location", "nodeMetrics", "targets") and N[A]["realtimeOnline"] is True and N[OFF]["realtimeOnline"] is False and abs(d["lastUpdated"] - time.time() * 1000) < 10000, d)
t = (N[A]["targets"] or [{}])[0]; check("线路有数据：延迟、丢包、可用率", len(N[A]["targets"]) == 1 and t["targetName"] == "本机端口" and t["testType"] == "tcping" and t["metrics"]["packetLoss"] == 0 and t["metrics"]["availability"] == 100 and num(t["metrics"]["avgLatency"]), t)
z = t["chartData"]; check("曲线时间是 ISO，长度一致", len(z["times"]) == len(z["latencies"]) == len(z["packetLoss"]) > 0 and abs(datetime.fromisoformat(z["times"][-1].replace("Z", "+00:00")).timestamp() - time.time()) < 300, z)
check("汇总：组合数、健康分", d["summary"]["totalNodes"] == 2 and d["summary"]["totalTargets"] == 2 and d["summary"]["avgAvailability"] == 100 and d["summary"]["healthScore"] == 100, d["summary"])
c, r = pub(f"/api/network-quality/target/{ID}?sid={A}&timeRange=1h"); d = r.get("data") or {}; w = (d.get("rawData") or [{}])[0]
check("单个目标：字段和单位", c == 200 and d["target"] == {"id": ID, "name": "本机端口", "region": d["target"]["region"], "test_type": "tcping"} and w["success_rate"] == 1 and abs(w["created_at"] - time.time()) < 3600 and has(w, "avg_time", "min_time", "max_time"), d)
check("没填节点返回 404，不支持的范围返回 400", pub(f"/api/network-quality/target/{ID}")[0] == 404 and pub("/api/network-quality/nodes-overview?timeRange=2h")[0] == 400, "")

print("== 5 公开服务状态", flush=True)
c, r = pub("/api/service-status"); d = r.get("data") or {}
check("总览：字段都在", c == 200 and d["overall"]["state"] in ("operational", "degraded", "outage", "unknown") and has(d["summary"], "active_incidents", "availability_90d") and has(d, "services", "current_incident", "recent_incidents", "recent_incident_total"), r)
w = (d.get("services") or [{}])[0]; check("服务：名称、90 天日轨", w.get("name") == "本机网页" and len(w["history"]) == 90 and not miss(w, "public_key", "state", "latency_ms", "availability_90d") and not miss(w["history"][-1], "start_at", "state", "availability", "avg_latency_ms", "quality"), w if len(S(w)) < 900 else {k: w[k] for k in w if k != "history"})
check("公开状态里没有真实网址", "18250" not in S(r) and "127.0.0.1" not in S(r), S(r)[:400])
for g, k in (("24h", 24), ("7d", 168), ("30d", 30), ("90d", 90)):
    c, r = pub(f"/api/service-status/services/{w.get('public_key')}?range={g}"); d = r.get("data") or {}; check(f"单个服务 {g}：{k} 段", c == 200 and abs(len(d["history"]) - k) <= 1 and has(d, "service", "summary", "incidents", "has_data"), (c, len(d.get("history") or [])))
check("不存在的服务返回 404", pub("/api/service-status/services/none")[0] == 404, "")

print("== 6 后台里没人核对过结果的几个接口", flush=True)
r = req("POST", f"/api/admin/v1/servers/{A}/tcping/diagnose", {"host": "127.0.0.1", "port": 18250, "count": 3, "timeout": 2}); check("TCPing：下发成功", r.get("success"), r)
for bad, code in (({"host": "", "port": 80, "count": 1}, "INVALID_TARGET"), ({"host": "a.com", "port": 0, "count": 1}, "INVALID_PORT"), ({"host": "a.com", "port": 80, "count": 101}, "INVALID_COUNT")):
    r = req("POST", f"/api/admin/v1/servers/{A}/tcping/diagnose", bad); check(f"TCPing：{code}", code in S(r), r)
r = req("POST", f"/api/servers/{A}/ip-location/refresh", {}); d = r.get("data") or {}
check("刷新 IP 信息：给出国家和 ASN，或说清楚原因", r.get("success") and re.fullmatch("[A-Z]{2}", d.get("countryCode") or "") or not r.get("success") and r.get("errorCode") == "IP_INFO_FAILED" and len(r.get("message", "")) >= 4 and "失败：" not in r.get("message", ""), r)  # 没查到时只回原因（页面自己会加「更新 IP 信息失败：」）
c, x = pub(f"/api/servers/{A}/ip-location/refresh", {}); check("访客不能刷新 IP 信息", c in (401, 403), (c, x))
c, x = pub(f"/api/servers/{A}/ip-info"); y = x.get("data") or x; check("访客看到的 IP 信息不带 IP、ASN、运营商", c != 200 or not re.search(r'"(asn|isp|org|as)[A-Za-z]*": "[^"]+', S(y)) and not y.get("queriedIP"), S(x)[:600])
r = req("POST", "/api/admin/streaming-unlock/runs", {"ids": [A, OFF]}); d = {v["sid"]: v for v in r.get("data") or []}; check("流媒体立即检测：在线的下发，离线的说原因", d.get(A, {}).get("success") is True and d.get(OFF, {}).get("success") is False and d[OFF].get("error"), r)
req("POST", f"/admin/servers/{OFF}/edit", {"expire_time": int(time.time()) + 86400 * 30, "data": {"billing": {"price": 9.5, "currency": "USD", "cycle": "monthly"}}})
r = req("GET", "/api/admin/v1/dashboard/cost"); d = r.get("data") or {}; check("到期和费用：价格按分、币种、续费日历", any(v["sid"] == OFF and v["totalFeeCents"] == 950 and v["currency"] == "USD" for v in d.get("nodes") or []) and "9.5" in S(d), S(d)[:600])
req("POST", f"/admin/servers/{OFF}/del", {"retainBillingHistory": True}); rep = req("GET", "/api/admin/billing-report/history"); check("删掉的节点留在账单历史里", "没上线过的" in S(rep), S(rep)[:400])
r = req("POST", "/api/admin/billing-report/history/clear-deleted", {}); rep = req("GET", "/api/admin/billing-report/history"); check("清空后就没有了", (r.get("success") or r.get("status") == 1) and "没上线过的" not in S(rep), (r, S(rep)[:400]))
r = req("POST", "/api/admin/monitor/isp-display-targets/clear-overrides", {}); check("清除三网锁定", r.get("success") and (r.get("data") or {}).get("cleared") == 0, r)
c, t = raw("POST", "/api/auth/refresh", {}); check("登录还有效时续得上，没登录返回 401", c == 200 and pub("/api/auth/refresh", {})[0] == 401, (c, t))
r = req("GET", "/api/admin/packages/dev-folders"); check("开发者模式关着时说清楚", "开发者模式关着" in S(r), r)

print("== 7 关掉「访客查看节点详情」后", flush=True)
r = req("POST", "/api/admin/personalization", {"personalization": {"nodeDetail": {"guestVisible": False}}})
got = {p: pub(p)[0] for p in (f"/api/stats/{A}/bandwidth/history", f"/stats/{A}/traffic", f"/stats/{A}/disk-history", "/api/allnode_status")}
check("单节点接口都是 403，实时状态还在", list(got.values()) == [403, 403, 403, 200], (got, r))
c, x = pub("/api/stats/batch-traffic", {"serverIds": [A]}); check("批量流量也是 403", c == 403, (c, x))
log = open(D + "/panel.log", errors="replace").read(); check("面板日志没有崩溃", "panic" not in log, log[-800:])
agent.terminate(); panel.terminate(); panel.wait(20)
print(f"结果：通过 {n[0]}，失败 {n[1]}", flush=True)
PY
python3 $D/t.py || { echo "测试脚本自己出错了"; tail -30 $D/panel.log; echo "结果：通过 0，失败 1"; exit 1; }
