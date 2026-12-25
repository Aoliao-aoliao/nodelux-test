#!/usr/bin/env bash
# 发布前核对打好的包：文件不多不少、校验值对、每个探针的官方签名对、面板安装包里带的探针和单独那个包里的一样。
#   用法：bash scripts/check-release.sh <放包的目录> <版本号> <签名公钥> [all]
#   写 all 时还要有 Docker 镜像包，正式发布用；不写就只看面板和探针的包。
set -euo pipefail
export LC_ALL=C.UTF-8
cd "$1"; VER=$2; PUB=$3; ALL=${4:-}
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
want=("nodelux-agents-$VER.tar.gz")
for a in amd64 arm64; do
  want+=("nodelux-$VER-linux-$a.tar.gz"{,.sha256})
  [ -z "$ALL" ] || want+=("nodelux-image-$VER-linux-$a.tar.gz"{,.sha256})
done
ls -l
diff <(printf '%s\n' "${want[@]}" | sort) <(ls -A | sort) || { echo "文件不对（< 是缺的，> 是多的）"; exit 1; }
sha256sum -c ./*.sha256
for p in "nodelux-agents-$VER" "nodelux-$VER-linux-amd64" "nodelux-$VER-linux-arm64"; do mkdir "$T/$p"; tar xzf "$p.tar.gz" -C "$T/$p"; done
cd "$T/nodelux-agents-$VER"
printf '%s\n' '-----BEGIN PUBLIC KEY-----' "MCowBQYDK2VwAyEA$PUB" '-----END PUBLIC KEY-----' > "$T/pub.pem"
n=0
for f in nodelux-agent-*; do
  case "$f" in *.sig) continue ;; esac
  printf 'nodelux-agent-sig-v1\n%s\n%s' "$f" "$(sha256sum "$f" | cut -d' ' -f1)" > "$T/msg"
  base64 -d "$f.sig" > "$T/sig"
  openssl pkeyutl -verify -pubin -inkey "$T/pub.pem" -rawin -in "$T/msg" -sigfile "$T/sig" > /dev/null || { echo "$f 的签名不对"; exit 1; }
  n=$((n + 1))
done
[ "$n" -ge 10 ] || { echo "只有 $n 个探针，应该有 10 个"; exit 1; }
for a in amd64 arm64; do diff -r . "$T/nodelux-$VER-linux-$a/agents" || { echo "面板安装包（$a）里带的探针不一样"; exit 1; }; done
# 镜像是在一种机器上打两种架构的：里面的 node 和系统程序要是对的那种
if [ -n "$ALL" ]; then for a in amd64 arm64; do python3 - "$OLDPWD/nodelux-image-$VER-linux-$a.tar.gz" $a <<'P' || exit 1; done; fi
import io, json, sys, tarfile
want, seen = {"amd64": 0x3E, "arm64": 0xB7}[sys.argv[2]], {}
with tarfile.open(sys.argv[1]) as t:
    for l in json.load(t.extractfile("manifest.json"))[0]["Layers"]:
        with tarfile.open(fileobj=io.BytesIO(t.extractfile(l).read())) as x:
            for m in x:
                n = m.name.removeprefix("./")
                if m.isfile() and n.rsplit("/", 1)[-1] in ("node", "busybox", "nodelux-panel") or m.isfile() and "/libstdc++.so" in "/" + n:
                    h = x.extractfile(m).read(20)
                    if h[:4] == b"\x7fELF":
                        seen[n] = h[18] == want
if len(seen) < 4 or not all(seen.values()):
    sys.exit(f"镜像（{sys.argv[2]}）里的程序不对：{seen}")
P
echo "核对好了：${#want[@]} 个文件都在，$n 个探针的签名都对，面板安装包里带的也是这些"
