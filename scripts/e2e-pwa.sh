#!/usr/bin/env bash
# 「添加到主屏幕」和「分享封面」端到端测试：面板（18280）。清单跟着站点名称和 Logo 走、图标打得开；有 Chrome 时按手机的样子实际打开看提示。
set -u
B=http://127.0.0.1:18280
D=/tmp/nlx-pwa
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
stop() { kill $(pgrep -f "$D/panel serve") 2>/dev/null; sleep 0.5; }
stop; rm -rf $D; mkdir -p $D/data
cp /opt/nodelux/nodelux-panel $D/panel
( $D/panel serve --listen 127.0.0.1:18280 --data $D/data > $D/panel.log 2>&1 & )
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$($D/panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
post -d '{"name":"测试机-香港","status":1}' $B/admin/servers/add >/dev/null

# man：访客拿到的清单里，名称 + 每个图标「地址 写的尺寸 实际尺寸」
man() { python3 - $B <<'PY'
import json, struct, sys, urllib.request
B = sys.argv[1]; r = urllib.request.urlopen(B + "/manifest.json"); d = json.loads(r.read())
out = [d["name"], d["short_name"], d["display"], d["start_url"], r.headers["Content-Type"].split(";")[0]]
for i in d["icons"]:
    try: b = urllib.request.urlopen(B + i["src"]).read(); size = "%dx%d" % struct.unpack(">II", b[16:24]) if b[:4] == b"\x89PNG" else "非PNG"
    except Exception as e: size = str(e)
    out.append("%s %s %s %s" % (i["src"], i["sizes"], size, i["purpose"]))
print("|".join(out))
PY
}
echo "== 1 清单"
R=$(man); check "默认：自带的大图标打得开，尺寸和写的一样" '[[ $R == "Nodelux|Nodelux|standalone|/|application/manifest+json|"*"512x512 512x512 any|"*"512x512 512x512 maskable" ]]' "$R"
post -d '{"site":{"name":"草地探针"}}' $B/admin/setting >/dev/null
R=$(man); check "站点名称跟着设置走" '[[ $R == "草地探针|草地探针|"* ]]' "$R"
mkdir -p $D/data/media; python3 - $D/data/media <<'PY'
import struct, sys, zlib
def png(f, n):
    c = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    open(f, "wb").write(b"\x89PNG\r\n\x1a\n" + c(b"IHDR", struct.pack(">IIBBBBB", n, n, 8, 2, 0, 0, 0)) + c(b"IDAT", zlib.compress((b"\0" + b"\x20\x90\x40" * n) * n)) + c(b"IEND", b""))
png(sys.argv[1] + "/big.png", 256); png(sys.argv[1] + "/small.png", 48)
PY
logo() { post -d "{\"personalization\":{\"branding\":{\"logo\":\"$1\"}}}" $B/api/admin/personalization >/dev/null; }
logo /media/small.png; R=$(man); check "Logo 太小：改用自带的大图标" '[[ $R == *"/_nlx/assets/logo-"*"512x512 512x512 any"* && $R != *small.png* ]]' "$R"
logo /media/big.png; R=$(man); check "Logo 够大：桌面图标就用它" '[[ $R == *"|/media/big.png 256x256 256x256 any" ]]' "$R"

# card：像聊天软件那样读页面，取出标题、说明、图片地址和卡片样式，再打开图片看看
card() { python3 - "$B$1" <<'PY'
import sys, urllib.error, urllib.request
from html.parser import HTMLParser
def get(u):
    q = urllib.request.Request(u, headers={"User-Agent": "TelegramBot (like TwitterBot)", "Accept": "text/html"})
    try: return urllib.request.urlopen(q)
    except urllib.error.HTTPError as e: return e
m = {}
class P(HTMLParser):
    def handle_starttag(self, tag, attrs):
        a = dict(attrs); k = a.get("property") or a.get("name") or ""
        if tag == "meta" and k.startswith(("og:", "twitter:")): m[k] = a["content"]
P().feed(get(sys.argv[1]).read().decode())
i = m.get("og:image", "")
print("|".join([m.get("og:title", ""), m.get("og:description", ""), i, m.get("twitter:card", ""), get(i).headers["Content-Type"] if i else ""]))
PY
}
set_brand() { post -d "{\"personalization\":{\"branding\":$1}}" $B/api/admin/personalization; }
echo "== 2 分享封面"
R=$(card /); check "没设封面：有标题和说明，没有图片" '[[ $R == "草地探针|服务器状态监控|||" ]]' "$R"
R=$(set_brand '{"cover":"javascript:alert(1)"}'); check "不正常的地址存不进去" '[[ $R == *不允许的地址* ]]' "$R"
set_brand '{"cover":"/media/big.png"}' >/dev/null
W="草地探针|服务器状态监控|$B/media/big.png|summary_large_image|image/png"
for p in / /network-quality /service-status /login /nosuchpage; do R=$(card $p); check "聊天软件读 $p：有标题、说明和大图，图片打得开" '[[ $R == "$W" ]]' "$R"; done
R=$(curl -s -b $J $B/admin/servers); check "后台页面不带" '[[ $R == *ds-admin-bootstrap* && $R != *og:image* ]]' "${#R}"
post -d '{"passphrase":"open-sesame-1","enable":true}' $B/api/admin/v1/access-control/passphrase >/dev/null
R=$(card /); check "开了站点口令：分享出去照样有封面" '[[ $R == "$W" ]]' "$R"
post -d '{"mode":"private"}' $B/api/admin/v1/access-control/mode >/dev/null
R=$(card /); check "严格私有：也有封面" '[[ $R == "$W" ]]' "$R"
post -d '{"mode":"public"}' $B/api/admin/v1/access-control/mode >/dev/null
orbit() { post -d "{\"personalization\":{\"themeSettings\":{\"themes\":{\"orbit\":{\"enabled\":$1}}}}}" $B/api/admin/personalization >/dev/null; }
orbit true; R=$(card /theme/orbit); H=$(curl -s $B/theme/orbit)
check "大屏：也有封面，浏览器标签上的图标跟着 Logo 换" '[[ $R == "$W" && $H == *"<link rel=\"icon\" href=\"/media/big.png\" />"* && $H != *"<link rel=\"icon\" href=\"/_nlx/"* ]]' "$R"
orbit false
R=$(curl -s -b $J $B/api/admin/personalization); check "只改封面，Logo 不受影响" '[[ $R == *"\"logo\":\"/media/big.png\""* && $R == *"\"cover\":\"/media/big.png\""* ]]' "$(grep -o '"branding":{[^}]*' <<<"$R" | head -c 300)"
set_brand '{"cover":""}' >/dev/null; R=$(card /); check "清空封面：只剩标题和说明" '[[ $R == "草地探针|服务器状态监控|||" ]]' "$R"

echo "== 3 手机上打开"
if command -v google-chrome >/dev/null && command -v xvfb-run >/dev/null && command -v npm >/dev/null; then
  HERE=$(cd "$(dirname "$0")" && pwd); mkdir -p $D/pw; (cd $D/pw && npm init -y >/dev/null 2>&1; npm i -s playwright-core@1.49 >/dev/null 2>&1)
  R=$(NODE_PATH=$D/pw/node_modules xvfb-run -a node $HERE/ui-crawl/pwa.js $B 草地探针 $D 2>&1); echo "$R"
  check "安卓和苹果手机上都会提示添加，电脑上不弹" '[[ $R == *全部正常* ]]' "见上面的「不对」"
else echo "  跳过：这台机器没有 Chrome 或 xvfb"; fi
check "面板日志没有报错" '! grep -qE "level=ERROR|panic" $D/panel.log' "$(grep -E 'level=ERROR|panic' $D/panel.log | head -3)"
stop; rm -rf $D
echo "结果：通过 $PASS，失败 $FAILN"
[[ $FAILN == 0 ]]
