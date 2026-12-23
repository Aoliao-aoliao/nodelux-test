#!/usr/bin/env python3
"""把探针上报的数字和系统命令看到的（snap.sh 的输出）逐项对比。用法：compare.py stat.json snap.txt [disk=no] [net=网卡,网卡]"""
import json, re, sys
stat = json.load(open(sys.argv[1])); txt = open(sys.argv[2], errors="replace").read()
opt = dict(a.split("=", 1) for a in sys.argv[3:])
sec = {}
for part in re.split(r"^@@", txt, flags=re.M)[1:]:
    k, _, v = part.partition("\n"); sec[k.strip()] = v.rstrip("\n")
P = F = 0
def check(name, cond, info=""):
    global P, F
    if cond: P += 1; print(f"  PASS {name}：{info}")
    else: F += 1; print(f"  FAIL {name} :: {info}")
def near(a, b, tol): return abs(a - b) <= tol
def g(n): return f"{n/2**30:.2f}G"
if not stat: print("  FAIL 没有拿到探针上报的数据"); sys.exit(1)
sysname, kernel, mach = sec["uname"].split("\n")[:3]
h, mem, now = stat["host"], stat["mem"], int(sec["date"])
osr = dict(re.findall(r'^([A-Z_]+)="?([^"\n]*)"?$', sec.get("os", ""), re.M))
if sysname == "Darwin": osr = {"ID": "darwin", "VERSION_ID": re.search(r"ProductVersion:\s*(\S+)", sec["os"]).group(1)}
check("主机名", h.get("hostname", "").split(".")[0] == sec["hostname"].split(".")[0], f"{h.get('hostname')} / {sec['hostname']}")
print(f"  ---- 系统名称：探针 {h.get('platform')} {h.get('platformVersion')}（{h.get('platformFamily')}，{h.get('virtualizationSystem')}）；os-release {osr.get('ID')} {osr.get('VERSION_ID')} {osr.get('PRETTY_NAME','')}")
ver = osr.get("VERSION_ID", "")
check("系统版本", bool(h.get("platform")) and (not ver or (h.get("platformVersion") or "").startswith(ver.split("-")[0]) or ver.startswith(h.get("platformVersion") or "?")), f"{h.get('platform')} {h.get('platformVersion')!r} / {osr.get('ID')} {ver!r}")
check("内核版本", h.get("kernelVersion", "").lower() == kernel.lower(), f"{h.get('kernelVersion')} / {kernel}")
if sysname == "Linux": up = float(sec["uptime"].split()[0])
else: up = now - int(re.search(r"sec = (\d+)", sec["uptime"]).group(1))
check("运行时间", near(stat["uptime"], up, 15), f"{stat['uptime']} / {up:.0f} 秒")
check("CPU 核数", stat["cpu"].get("cores_logical") == int(sec["ncpu"]) and len(stat["cpu"]["single"]) == int(sec["ncpu"]), f"{stat['cpu'].get('cores_logical')}（每核数据 {len(stat['cpu']['single'])} 个）/ {sec['ncpu']}")
if sec.get("cpumodel") and not mach.startswith("arm"): check("CPU 型号", stat["cpu"]["model"].split() == sec["cpumodel"].split(), f"{stat['cpu']['model']} / {sec['cpumodel']}")
else: print(f"  ---- CPU 型号：探针 {stat['cpu']['model']!r}，系统 {sec.get('cpumodel')!r}")   # ARM 的 /proc/cpuinfo 没有型号，探针按芯片编号查
check("CPU 使用率在 0～100%", 0 <= stat["cpu"]["multi"] <= 1 and all(0 <= x <= 1 for x in stat["cpu"]["single"]), stat["cpu"]["multi"])
la = [float(x) for x in re.findall(r"[\d.]+", sec["loadavg"])[:3]]
check("负载", near(stat["load"][0], la[0], max(0.6, la[0] * .5)) and near(stat["load"][2], la[2], max(0.3, la[2] * .3)), f"{stat['load']} / {la}")
# 内存
v, sw = mem["virtual"], mem["swap"]
if sysname == "Linux":
    m = {k: int(x) * 1024 for k, x in re.findall(r"^(\S+):\s+(\d+)", sec["meminfo"], re.M)}
    total, avail, stot, sused = m["MemTotal"], m.get("MemAvailable", 0), m["SwapTotal"], m["SwapTotal"] - m["SwapFree"]
elif sysname == "Darwin":
    L = sec["mem"].split("\n"); total = int(L[0]); pg = int(re.search(r"page size of (\d+)", sec["mem"]).group(1))
    c = lambda n: int(re.search(rf"^Pages {n}:\s+(\d+)", sec["mem"], re.M).group(1)) * pg
    avail = c("free") + c("inactive") + c("speculative")
    x = re.search(r"total = ([\d.]+)M\s+used = ([\d.]+)M", sec["mem"]); stot, sused = float(x.group(1)) * 2**20, float(x.group(2)) * 2**20
else:
    x = dict(re.findall(r"^(\S+): (\d+)$", sec["mem"], re.M)); q = lambda n: int(x["vm.stats.vm.v_%s_count" % n]) * int(x["vm.stats.vm.v_page_size"])
    total = int(x["hw.physmem"]); avail = q("free") + q("inactive") + q("laundry")
    r = [l.split() for l in sec["mem"].split("\n") if l.startswith("/dev/")]; stot = sum(int(l[1]) for l in r) * 1024; sused = sum(int(l[2]) for l in r) * 1024
check("内存总量", near(v["total"], total, total * .001), f"{g(v['total'])} / {g(total)}")
check("内存已用", near(v["used"], total - avail, total * .08), f"{g(v['used'])}（{v['usedPercent']}%）/ {g(total-avail)}")
check("Swap", near(sw["total"], stot, max(stot * .01, 2**20)) and near(sw["used"], sused, max(stot * .05, 2**20)), f"{g(sw['used'])}/{g(sw['total'])} / {g(sused)}/{g(stot)}")
# 硬盘：同一个文件系统（或同一个存储池）只算一次
df = {}
for l in sec["df"].split("\n")[1:]:
    q = re.match(r"^(.*?)\s+(\d+)\s+(\d+)\s+(-?\d+)\s+(\S+)\s+(/.*)$", l)
    if q: df[q.group(6)] = (q.group(1), int(q.group(2)) * 1024, int(q.group(3)) * 1024, int(q.group(4)) * 1024)
real, seen = [], set()
REAL = {"ext2", "ext3", "ext4", "xfs", "btrfs", "f2fs", "vfat", "zfs", "jfs", "reiserfs", "apfs", "hfs", "ufs", "msdosfs", "exfat", "ntfs", "fuseblk"}
if sysname == "Linux":
    for l in sec["mounts"].split("\n"):
        a, _, b = l.partition(" - "); a, b = a.split(), b.split(); mp, ty, src = a[4], b[0], b[1]
        if ty not in REAL or mp not in df or a[3] != "/" and ty != "btrfs": continue
        key = src if ty == "btrfs" else a[2]
        if key in seen: continue
        seen.add(key); real.append((mp, ty, src) + df[mp][1:])
elif sysname == "Darwin":
    for l in sec["mounts"].split("\n"):
        q = re.match(r"^(\S+) on (.*) \((\w+), (.*)\)$", l)
        if q and q.group(3) in REAL and q.group(2) in df and (q.group(2) == "/" or "read-only" not in q.group(4)): real.append((q.group(2), q.group(3), q.group(1)) + df[q.group(2)][1:])
else:
    for l in sec["mounts"].split("\n"):
        q = l.split()
        if len(q) > 2 and q[2] in REAL and q[1] in df: real.append((q[1], q[2], q[0]) + df[q[1]][1:])
def pool(ty, src): return src.split("/")[0] if ty == "zfs" else re.match(r"/dev/disk\d+", src).group(0) if ty == "apfs" else None
etot = eused = efree = 0; pools = set()
for mp, ty, src, t, u, f in real:
    k = pool(ty, src)
    if k: etot += u + (0 if k in pools else f); efree += 0 if k in pools else f; pools.add(k)
    else: etot += t; efree += f
    eused += u
if not real and "/" in df: etot, eused, efree = df["/"][1:]
d = stat.get("diskSummary") or {"total": 0, "used": 0}
if opt.get("disk") != "no":
    check("硬盘总量", near(d["total"], etot, etot * .01 + 2**20), f"{g(d['total'])} / {g(etot)}（{len(stat.get('disks') or [])} 个卷 / {len(real)} 个）")
    check("硬盘已用", near(d["used"], eused, max(etot * .01, 100 * 2**20)), f"{g(d['used'])} / {g(eused)}")
print("  ---- 各卷：" + "；".join(f"{x['mount']}({x['fstype']}) {g(x['used'])}/{g(x['total'])} {x['percent']:.0f}%" for x in stat.get("disks") or []))
# 流量
net = {}
if sysname == "Linux":
    for l in sec["netdev"].split("\n")[2:]:
        n, _, r = l.partition(":"); r = r.split(); net[n.strip()] = (int(r[0]), int(r[8]))
else:
    H = None
    for l in sec["netdev"].split("\n"):
        q = l.split()
        if q and q[0] == "Name": H = l; continue
        if len(q) > 6 and "<Link#" in l:
            o = 1 if re.match(r"^([0-9a-f]{2}:){5}[0-9a-f]{2}$", q[3]) else 0
            if sysname == "FreeBSD": net.setdefault(q[0], (int(q[o+6]), int(q[o+9])))
            else: net.setdefault(q[0].rstrip("*"), (int(q[o+5]), int(q[o+8])))
sel = (stat["net"].get("deviceSelection") or {}).get("selected", "")
print("  ---- 计入流量的网卡：" + sel + "；系统里有：" + "，".join(f"{n} {a/2**20:.1f}M/{b/2**20:.1f}M" for n, (a, b) in net.items()))
want = opt.get("net")
if want: check("计入流量的网卡", sorted(sel.split(",")) == sorted(want.split(",")), f"{sel} / {want}")
use = [n for n in (want or sel).split(",") if n in net]; ei, eo = sum(net[n][0] for n in use), sum(net[n][1] for n in use); T = stat["net"]["total"]
check("累计流量", bool(use) and near(T["in"], ei, ei * .05 + 3 * 2**20) and near(T["out"], eo, eo * .05 + 3 * 2**20), f"{T['in']/2**20:.1f}M/{T['out']/2**20:.1f}M / {ei/2**20:.1f}M/{eo/2**20:.1f}M")
# 连接数、进程数
c = stat["net"]["connections"]; t = [int(x) for x in sec["tcp"].split()]; u = int(sec["udp"])
# 已建立的连接几秒里就能差好几条（正在下载、刚断开），分开比：监听的和其余状态的要对得上
check("TCP 连接数", near(c["tcp_total"] - c["tcp_established"], t[0] - t[1], max(6, t[0] * .4)) and near(c["tcp_established"], t[1], max(12, t[1] * .6)) and near(c["tcp_listen"], t[2], 2), f"共 {c['tcp_total']}、已建立 {c['tcp_established']}、监听 {c['tcp_listen']} / {t}")
check("UDP 连接数", near(c["udp_total"], u, max(4, u * .3)), f"{c['udp_total']} / {u}")
check("进程数", near(h.get("procs", 0), int(sec["procs"]), max(12, int(sec["procs"]) * .15)), f"{h.get('procs')} / {sec['procs'].strip()}")
io = stat.get("diskio")
print("  ---- 硬盘读写：" + (", ".join(f"{k} 读{x['total']['read_bytes']/2**20:.0f}M 写{x['total']['write_bytes']/2**20:.0f}M" for k, x in (io.get("devices") or {}).items()) if io else "没有数据"))
if sysname == "Linux" and io:
    ds = {l.split()[2]: l.split() for l in sec["diskstats"].split("\n") if len(l.split()) > 10}
    for k, x in (io.get("devices") or {}).items():
        if k in ds and (int(ds[k][5]) + int(ds[k][9])) * 512 > 20 * 2**20: check(f"读写累计 {k}", near(x["total"]["read_bytes"], int(ds[k][5]) * 512, int(ds[k][5]) * 52 + 2**24) and near(x["total"]["write_bytes"], int(ds[k][9]) * 512, int(ds[k][9]) * 52 + 2**25), f"{x['total']['read_bytes']>>20}M/{x['total']['write_bytes']>>20}M / {int(ds[k][5])>>11}M/{int(ds[k][9])>>11}M")
print(f"数据核对：通过 {P}，失败 {F}")
sys.exit(1 if F else 0)
