#!/usr/bin/env python3
# 取已发布的旧版本，给「从旧版升级」这类测试用：面板（Linux amd64）和当时的全部探针。
# 用法：python3 oldver.py <版本号> <目录> [测试用的公钥]，放好 <目录>/nodelux-panel 和 <目录>/agents/…
#   测探针升级的要写第三项（可以是空的）：另外放好当时的探针安装脚本 <目录>/install.sh、install.ps1；
#   公钥不是空的，就把探针里写死的官方公钥换成它（一样长，直接替换）：测试机上的新探针是用临时钥匙签的，不换的话旧探针不认
# 0.1.3 起从 GitHub 下载；更早的从 Docker 镜像里取，是同一份程序（不用装 Docker，Windows 上也能跑），安装脚本用 old/ 里存的 0.1.2 那份（0.1.1 的 install.sh 和它一样）
import glob, hashlib, io, json, os, re, sys, tarfile, time, urllib.request

REPO, IMG, HERE = "Aoliao-aoliao/nodelux", "aoliao-aoliao/nodelux", os.path.dirname(os.path.abspath(__file__))
sys.stdout.reconfigure(encoding="utf-8")


class Hop(urllib.request.HTTPRedirectHandler):  # 镜像的内容存在另一个网站上，转过去时不能带着凭证
    def redirect_request(self, *a):
        r = super().redirect_request(*a)
        if r is not None:
            r.headers.pop("Authorization", None)
        return r


def get(url, **headers):
    for i in range(8):
        try:
            with urllib.request.build_opener(Hop).open(urllib.request.Request(url, headers=headers), timeout=120) as r:
                return r.read()
        except Exception as e:
            err = e
            time.sleep(2 * i + 1)
    sys.exit(f"下载失败 {url}：{err}")


def same(blob, sha, what):
    if hashlib.sha256(blob).hexdigest() != sha:
        sys.exit(what + " 的校验值不对")
    return blob


def release(ver):  # GitHub Releases 里的安装包
    f = f"nodelux-{ver}-linux-amd64.tar.gz"
    u = f"https://github.com/{REPO}/releases/download/v{ver}/{f}"
    return [(same(get(u), get(u + ".sha256").split()[0].decode(), f), "")]


def image(ver):  # 公开镜像里放面板和探针的那两层
    auth = {"Authorization": "Bearer " + json.loads(get(f"https://ghcr.io/token?scope=repository:{IMG}:pull"))["token"]}
    kinds = ", ".join(f"application/vnd.{k}+json" for k in ("oci.image.index.v1", "oci.image.manifest.v1", "docker.distribution.manifest.list.v2", "docker.distribution.manifest.v2"))
    man = lambda ref: json.loads(get(f"https://ghcr.io/v2/{IMG}/manifests/{ref}", Accept=kinds, **auth))
    blob = lambda d: same(get(f"https://ghcr.io/v2/{IMG}/blobs/{d}", **auth), d.split(":")[1], d[:19])
    m = man(ver)
    if "manifests" in m:
        m = man(next(x["digest"] for x in m["manifests"] if x["platform"]["architecture"] == "amd64"))
    steps = [x.get("created_by", "") for x in json.loads(blob(m["config"]["digest"]))["history"] if not x.get("empty_layer")]
    if len(steps) != len(m["layers"]):
        sys.exit(f"镜像 {ver} 的层数对不上：{len(steps)} / {len(m['layers'])}")
    return [(blob(x["digest"]), "app/") for s, x in zip(steps, m["layers"]) if re.search(r"COPY .*(nodelux-panel|agents)", s)]


def unpack(parts, out):
    n = 0
    for blob, root in parts:
        with tarfile.open(fileobj=io.BytesIO(blob), mode="r:*") as t:
            for m in t:
                p = re.sub(r"^(\./)+", "", m.name)
                if not m.isfile() or not p.startswith(root) or not re.fullmatch(r"nodelux-panel|agents/[A-Za-z0-9._-]+", p[len(root):]):
                    continue
                f = os.path.join(out, p[len(root):])
                os.makedirs(os.path.dirname(f), exist_ok=True)
                with open(f, "wb") as w:
                    w.write(t.extractfile(m).read())
                os.chmod(f, 0o755)
                n += 1
    return n


def rekey(out, pub):
    src = open(os.path.join(HERE, "..", "..", "cmd", "agent", "sigkey.go"), encoding="utf-8").read()
    old, new = re.search(r'agentSignPub = "([^"]+)"', src).group(1).encode(), pub.strip().encode()
    if len(old) != len(new):
        sys.exit("公钥长度不对，换不了")
    for f in glob.glob(out + "/agents/*"):
        if f.endswith(".sig"):
            continue
        b = open(f, "rb").read()
        if b.count(old) != 1:
            sys.exit(f"{os.path.basename(f)} 里官方公钥出现了 {b.count(old)} 次，换不了")
        with open(f, "wb") as w:
            w.write(b.replace(old, new))


ver, out = sys.argv[1:3]
new = tuple(int(x) for x in ver.split(".")) >= (0, 1, 3)
os.makedirs(out, exist_ok=True)
for f in ("install.sh", "install.ps1") if len(sys.argv) > 3 else ():
    b = get(f"https://raw.githubusercontent.com/{REPO}/v{ver}/internal/agentinstall/{f}") if new else open(os.path.join(HERE, "old", f), "rb").read()
    with open(os.path.join(out, f), "wb") as w:
        w.write(b)
n = unpack(release(ver) if new else image(ver), out)
if not os.path.exists(out + "/nodelux-panel") or not glob.glob(out + "/agents/nodelux-agent-linux-amd64"):
    sys.exit(f"{ver} 里没有找到面板或者探针")
if len(sys.argv) > 3 and sys.argv[3]:
    rekey(out, sys.argv[3])
print(f"{ver}：从{'安装包' if new else '镜像'}里取到面板和 {n - 1} 个探针文件" + ("，公钥换成了测试用的" if len(sys.argv) > 3 and sys.argv[3] else ""))
