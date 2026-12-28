#!/usr/bin/env python3
"""把 workflow 的 what 参数拆成各任务要跑的清单（JSON，写给 GitHub Actions 的 matrix 用）。"""
import json, os, sys

# 每一组放一台机器依次跑：总时长差不多，用同一个端口的几套分开放
BINS = {
    "a": "e2e e2e-nq e2e-oauth e2e-captcha e2e-mtrplan e2e-ssh e2e-mcp",
    "b": "e2e-notify e2e-split e2e-passkey e2e-demo e2e-2fa",
    "c": "e2e-options e2e-alertui e2e-ssh-lite e2e-discover",
    "d": "e2e-docs e2e-site e2e-plugins e2e-plugext e2e-official",
    "e": "e2e-stop e2e-dash e2e-prefs e2e-upgrade",
    "f": "e2e-pg e2e-oldbackup",
    "g": "e2e-inbound e2e-tgconfirm e2e-maint e2e-github e2e-access",
    "h": "e2e-move e2e-pwa e2e-savedui e2e-theme e2e-mcpops e2e-agentexec e2e-diag",
    "i": "e2e-passive e2e-agentsys",
    "j": "e2e-publicapi e2e-rare e2e-themeui e2e-sshinstall",
    "k": "e2e-mcpsdk",
}   # 没列的：e2e-route 要用 ICMP，GitHub 不放行；e2e-docker、e2e-dockerinstall 测的是镜像和安装，PostgreSQL 的由 docker:pg 测；e2e-clock* 自己就两种数据库一起测
REAL = ("compare", "outage", "pgconn", "mail", "webdav", "proxy", "docker")
NAMES = {"webdav": "apache nginx rclone nextcloud", "docker": "iperf install bind pg v6only", "suites": " ".join(BINS),
         "proxy": "nginx caddy openresty 1panel baota traefik npm split-nginx split-1panel split-caddy inner"}   # 冒号后面能写的名字
E2E = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
what = sys.argv[1].split() if len(sys.argv) > 1 else []
suites, real = [], []
if not what:
    what = ["suites@14", "suites@16", "suites@18", "compare@16", "outage@16", "pgconn@16", "mail", "webdav:apache,nginx", "webdav:rclone,nextcloud",
            "proxy:nginx,caddy,split-nginx", "proxy:1panel,split-1panel,baota", "proxy:openresty,traefik,split-caddy", "proxy:npm,inner", "docker:iperf", "docker:install,bind,pg,v6only"]
for w in what:
    head, _, names = w.partition(":")
    kind, _, ver = head.partition("@")
    ver = ver or "16"
    lost = [n for n in names.split(",") if n and (n not in NAMES[kind].split() if kind in NAMES else kind == "one" and not os.path.exists(os.path.join(E2E, n + ".sh")))]
    if lost:
        sys.exit(f"不认识的名字：{'、'.join(lost)}（{w}）")   # 不报错的话这一项不会跑，还显示成功
    if kind == "suites":
        suites += [{"db": ver, "name": k, "list": v} for k, v in BINS.items() if not names or k in names.split(",")]
    elif kind == "one":
        suites.append({"db": ver, "name": "one-" + str(len(suites)), "list": names.replace(",", " ")})
    elif kind in ("unit", "old", "oldpg"):  # 见 unit.sh，不用等编译
        pass
    elif kind in REAL:
        real.append({"kind": kind, "db": ver, "arg": names, "name": "-".join(x for x in (kind, ver if kind in REAL[:3] else "", names.replace(",", "-")) if x)})
    else:
        sys.exit(f"不认识的项：{w}")
print("suites=" + json.dumps(suites))
print("real=" + json.dumps(real))
print("rp=" + str(7 - min(4, len(suites))))  # real 同时跑几台：加上 suites 和单元测试一共不超过 8 台
