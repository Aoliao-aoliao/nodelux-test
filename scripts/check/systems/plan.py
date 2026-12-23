#!/usr/bin/env python3
"""把 what 里写的项目排成要跑的任务，输出给 GitHub Actions。what 留空 = 全部；可以写任务名或系统名，空格分开。"""
import json, sys
VMS = [["debian11", "debian12", "debian13"], ["ubuntu20", "ubuntu22", "ubuntu24"], ["ubuntu26", "centos7", "arch"],
       ["rocky8", "rocky9", "rocky10"], ["alma8", "alma9", "alma10"], ["fedora", "leap15", "leap16"], ["amzn2023"]]
JOBS = ["mac", "arm", "armsuite", "emu", "openwrt", "freebsd", "alpine", "data"]
want = sys.argv[1].split() if len(sys.argv) > 1 else []
names = [v for g in VMS for v in g]
bad = [w for w in want if w not in JOBS + names + ["vm", "probe"]]
if bad: sys.exit("不认识：" + " ".join(bad))
pick = [w for w in want if w in names]
groups = VMS if not want or "vm" in want else [pick[i:i + 3] for i in range(0, len(pick), 3)]
print("vm=" + json.dumps([" ".join(g) for g in groups]))
for j in JOBS: print(f"{j}={'yes' if not want or j in want else 'no'}")
