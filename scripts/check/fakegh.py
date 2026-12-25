#!/usr/bin/env python3
"""测试用的假 GitHub：安装脚本、最新版本号、安装包都从这里取，没发布的版本也能照真的流程装一遍、升级一遍。

用法：python3 scripts/check/fakegh.py --listen 127.0.0.1:18131 --site-url http://127.0.0.1:18131 --releases 目录 [--repo 仓库目录]
目录里放 manifest.json（{"stable": "0.1.3", "dev": "0.1.3"}）和 <版本>/<文件>。每次请求都重新读，测试中途换版本、换文件马上生效；
把 manifest.json 拿走，就是查不到最新版本；放一个叫 flaky 的文件（每次 touch 重新算），每个地址第一次来都回 503，第二次才给，GitHub 偶尔就是这样。发出去的脚本里，GitHub 的地址都换成了 --site-url。
"""
import argparse
import json
import os
import re
import shutil
import socketserver
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlsplit

NAME = "Aoliao-aoliao/nodelux"
# 先换前两个，再换 github.com
ADDR = ((f"https://raw.githubusercontent.com/{NAME}/main", ""), (f"https://api.github.com/repos/{NAME}", "/api"), (f"https://github.com/{NAME}", ""))
SCRIPTS = {"install.sh", "install-native.sh", "scripts/reset-password.sh", "internal/agentinstall/install.sh", "internal/agentinstall/install.ps1"}
# GitHub 的地址是 /releases/download/v<版本>/<文件>；v0.1.2 和更早的安装脚本用 /releases/<版本>/<文件>。文件名里不能有斜杠，跳不出目录
PACKAGE = re.compile(r"/releases/(?:download/v)?([0-9][0-9A-Za-z.-]*)/([0-9A-Za-z][0-9A-Za-z._-]*)")


SEEN, LOCK = set(), threading.Lock()


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def do_GET(self):
        try:
            self.answer(unquote(urlsplit(self.path).path))
        except (BrokenPipeError, ConnectionResetError):  # 对方中途断开（测磁盘写满时会这样）
            self.close_connection = True

    do_HEAD = do_GET

    def answer(self, p):
        opt, latest = self.server.opt, self.versions()
        script = "install.sh" if p == "/" else p[1:]
        if p == "/health":
            self.text("ok")
        elif self.busy(p):
            self.text("503 Backend.max_conn reached", 503)
        elif script in SCRIPTS:
            with open(os.path.join(opt.repo, script), encoding="utf-8", newline="") as f:
                s = f.read()
            for a, b in ADDR:
                s = s.replace(a, opt.site_url + b)
            self.text(s)
        elif p == "/releases/latest" and latest.get("stable"):
            self.text("", 302, f"{opt.site_url}/releases/tag/v{latest['stable']}")
        elif p.startswith("/releases/tag/v"):
            self.text(p.rsplit("/", 1)[1])
        elif p == "/api/releases/latest" and latest.get("stable"):
            self.text(json.dumps({"tag_name": "v" + latest["stable"]}))
        elif p == "/api/releases":
            self.text(json.dumps([{"tag_name": "v" + latest["dev"]}] if latest.get("dev") else []))
        else:
            self.package(p)

    def busy(self, p):
        try:
            key = (os.stat(os.path.join(self.server.opt.releases, "flaky")).st_mtime_ns, self.command, p)
        except OSError:
            return False
        with LOCK:
            first = key not in SEEN
            SEEN.add(key)
        return first

    def package(self, p):
        m = PACKAGE.fullmatch(p)
        name = os.path.join(*m.groups()) if m else "manifest.json" if p == "/releases/manifest.json" else ""
        name = os.path.join(self.server.opt.releases, name)
        if not os.path.isfile(name):
            self.text("Not Found", 404)
            return
        with open(name, "rb") as f:
            self.head(200, os.fstat(f.fileno()).st_size, "application/octet-stream")
            if self.command != "HEAD":
                shutil.copyfileobj(f, self.wfile)

    def versions(self):
        try:
            with open(os.path.join(self.server.opt.releases, "manifest.json"), encoding="utf-8") as f:
                return json.load(f)
        except (OSError, ValueError):
            return {}

    def text(self, s, code=200, location=""):
        b = s.encode()
        self.head(code, len(b), "text/plain; charset=utf-8", location)
        if self.command != "HEAD":
            self.wfile.write(b)

    def head(self, code, size, kind, location=""):
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(size))
        if location:
            self.send_header("Location", location)
        self.end_headers()


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def server_bind(self):  # 不去反查主机名，有的机器上要等好几秒
        socketserver.TCPServer.server_bind(self)
        self.server_name, self.server_port = self.server_address[:2]


def main():
    a = argparse.ArgumentParser(description="测试用的假 GitHub")
    a.add_argument("--listen", required=True, help="监听地址，如 127.0.0.1:18131")
    a.add_argument("--site-url", required=True, type=lambda s: s.rstrip("/"), help="别的机器访问它用的地址")
    a.add_argument("--releases", required=True, help="安装包目录：manifest.json + <版本>/<文件>")
    a.add_argument("--repo", default=os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), help="仓库目录，安装脚本从这里取")
    opt = a.parse_args()
    host, _, port = opt.listen.rpartition(":")
    s = Server((host, int(port)), Handler)
    s.opt = opt
    print(f"假 GitHub 已启动：{opt.listen}（对外地址 {opt.site_url}），安装包在 {opt.releases}", flush=True)
    s.serve_forever()


if __name__ == "__main__":
    main()
