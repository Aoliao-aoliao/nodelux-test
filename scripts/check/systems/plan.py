#!/usr/bin/env python3
"""把 what 里写的项目排成要跑的任务，输出给 GitHub Actions。what 留空 = 全部；可以写任务名或系统名，空格分开。"""
import json, sys
VMS = [["debian11", "debian12", "debian13"], ["ubuntu20", "ubuntu22", "ubuntu24"], ["ubuntu26", "centos7", "arch"],
       ["rocky8", "rocky9", "rocky10"], ["alma8", "alma9", "alma10"], ["fedora", "leap15", "leap16"], ["amzn2023", "oracle9", "alinux3"],
       ["openeuler22", "openeuler24", "anolis8"], ["anolis23", "opencloud8", "opencloud9"]]  # 面板和探针都装
AVMS = [["alpine", "openwrt24", "openwrt25"], ["freebsd14", "freebsd15", "openwrtmips"]]  # 只装探针
JOBS = ["mac", "arm", "armsuite", "emu", "data", "shell", "ufw"]
want = sys.argv[1].split() if len(sys.argv) > 1 else []
names, anames = [v for g in VMS for v in g], [v for g in AVMS for v in g]
bad = [w for w in want if w not in JOBS + names + anames + ["vm", "avm"]]
if bad: sys.exit("不认识：" + " ".join(bad))
def groups(word, table, every):
    pick = [w for w in want if w in every]
    return table if not want or word in want else [pick[i:i + 3] for i in range(0, len(pick), 3)]
vm, avm = groups("vm", VMS, names), groups("avm", AVMS, anames)
print("vm=" + json.dumps([" ".join(g) for g in vm]))
print("avm=" + json.dumps([" ".join(g) for g in avm]))
print("build=" + ("no" if want == ["armsuite"] else "yes"))  # armsuite 自己在 ARM 上编
for j in JOBS: print(f"{j}={'yes' if not want or j in want else 'no'}")
