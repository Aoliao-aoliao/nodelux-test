#!/usr/bin/env python3
"""把 -race 版程序报的「同时读写」整理成不重复的清单。用法：race.py <记录文件夹> [系统日志文件]；有就以 1 退出。"""
import glob, re, sys

text = "\n".join(open(f, encoding="utf-8", errors="replace").read() for f in glob.glob(sys.argv[1] + "/*"))
if len(sys.argv) > 2:
    text += open(sys.argv[2], encoding="utf-8", errors="replace").read()
seen = {}
for b in re.findall(r"WARNING: DATA RACE\n(.*?)\n={10,}", text, re.S):
    fn = [x for x in re.findall(r"^\s+(\S+?)\(.*?\)\n\s+(\S+?:\d+)", b, re.M) if "nodelux" in x[0] or "nodelux" in x[1]]
    key = " | ".join(f"{a.split('/')[-1]} {c.split('/')[-1]}" for a, c in fn[:2]) or b[:200]
    seen.setdefault(key, [0, b])[0] += 1
for k, (n, b) in list(seen.items())[:15]:
    print(f"== {n} 次：{k}\n{b[:3500]}\n")
print(f"结果：发现 {len(seen)} 处同时读写")
sys.exit(bool(seen))
