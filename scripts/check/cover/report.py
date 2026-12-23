#!/usr/bin/env python3
"""汇总覆盖率：哪些 Go 代码从来没被任何测试跑到过。
用法（在项目根目录）：python scripts/check/cover/report.py <下载好的 cov-* 文件夹> [要看的包，如 internal/panel/server]
先在 GitHub 上跑 test.yml / ui-crawl.yml（cover=1），再 gh run download <run> -p 'cov-*' -D <文件夹>。
输出：每个文件的比例、一次都没跑到的函数、跑过的函数里没走到的分支（报错返回这类一两句的不列，加 --all 全列）。"""
import collections, glob, os, re, subprocess, sys, tempfile
args = [a for a in sys.argv[1:] if not a.startswith("--")]; ALL = "--all" in sys.argv
root, only = args[0], (args[1] if len(args) > 1 else "")
dirs = [os.path.abspath(d) for d in glob.glob(os.path.join(root, "**"), recursive=True) if glob.glob(os.path.join(d, "covmeta.*"))]
out = tempfile.mkdtemp(); txt = os.path.join(out, "cov.txt")
subprocess.run(["go", "tool", "covdata", "merge", "-pcombine", "-i=" + ",".join(dirs), "-o=" + out], check=True)
subprocess.run(["go", "tool", "covdata", "textfmt", "-i=" + out, "-o=" + txt], check=True)
blocks = collections.defaultdict(dict)  # 文件 -> {(起行,起列,止行,止列): [语句数, 次数]}
for line in open(txt, encoding="utf-8").read().splitlines()[1:]:
    m = re.match(r"(?:nodelux/)?(.+?):(\d+)\.(\d+),(\d+)\.(\d+) (\d+) (\d+)$", line)
    if m:
        k = tuple(map(int, m.groups()[1:5])); b = blocks[m[1]].setdefault(k, [int(m[6]), 0]); b[1] = max(b[1], int(m[7]))
fn = re.compile(r"^func (?:\(\w*\s*\*?(\w+)(?:\[.*?\])?\) )?(\w+)")
tot = hit = 0; rows = []
for f, bs in sorted(blocks.items()):
    if not os.path.exists(f) or f.endswith("zz_cover.go") or only not in f: continue
    src = open(f, encoding="utf-8").read().splitlines()
    funcs = [(i + 1, (m[1] + "." if m[1] else "") + m[2]) for i, l in enumerate(src) if (m := fn.match(l))]
    n = sum(b[0] for b in bs.values()); h = sum(b[0] for b in bs.values() if b[1]); tot += n; hit += h
    zero, part = [], []
    for j, (ln, name) in enumerate(funcs):
        end = funcs[j + 1][0] if j + 1 < len(funcs) else len(src) + 1
        mine = {k: b for k, b in bs.items() if ln <= k[0] < end}
        if not mine: continue
        if not any(b[1] for b in mine.values()): zero.append(f"{name}:{ln}({sum(b[0] for b in mine.values())})"); continue
        for k, b in sorted(mine.items()):
            if b[1]: continue
            body = [l.strip() for l in src[k[0] - 1:k[2]]]; code = " ".join(body)
            if not ALL and b[0] <= 2 and re.search(r"return|continue|break", code) and not re.search(r"Exec|Set|Send|Go\(|go func", code): continue
            part.append(f"    {name}:{k[0]}-{k[2]}  {code[:230]}")
    rows.append((f, h, n, zero, part))
print(f"合计 {hit}/{tot} 句，{hit * 100 // max(tot, 1)}%")
for f, h, n, zero, part in rows:
    if h == n: continue
    print(f"\n## {f} {h * 100 // n}%（没跑到 {n - h} 句）")
    if zero: print("  没跑过的函数：" + "，".join(zero))
    if part: print("\n".join(part))
