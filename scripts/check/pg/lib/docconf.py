"""从用户文档的页面里原样取出配置示例，保证测的就是文档上写的那一份。"""
import html, os, re

DOCS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../../../web/docs/files/")


def blocks(page):
    s = open(DOCS + page + ".html", encoding="utf-8").read()
    out = []
    for m in re.finditer(r'<div class="language-([\w-]*)[^"]*"[^>]*>(.*?)</div>', s, re.S):
        c = re.search(r"<pre[^>]*>(.*?)</pre>", m.group(2), re.S)
        out.append((m.group(1), html.unescape(re.sub(r"<[^>]+>", "", c.group(1) if c else m.group(2))).strip("\n")))
    return out


def nginx():
    return next(t for l, t in blocks("quick-start") if "listen 443" in t)


def caddy():
    return next(t for l, t in blocks("quick-start") if "reverse_proxy" in t)


def baota_ws():
    return next(t for l, t in blocks("quick-start") if t.startswith("proxy_http_version"))
