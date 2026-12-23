#!/usr/bin/env python3
"""和真实的邮件服务器（Postfix + Dovecot，见 mail-setup.sh）对接：各种端口和加密方式、登录、错误提示、
中文、多个收件人、灰名单。收到的信用 IMAP 取回来，再用标准的邮件解析库检查。"""
import email, email.policy, glob, imaplib, json, os, re, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)) + "/lib")
from panel import Panel, check, done, note, sh, wait

W = "/tmp/nlx-mail"
sh(f"pkill -f 'listen 127.0.0.1:1860'; rm -rf {W}")
os.makedirs(W)
p = Panel(18600, W + "/p")
check("面板启动", p.start() and p.first(), p.tail())
SITE = "节点监控 “主站”✅"
p.post("/admin/setting", {"site": {"name": SITE}})
N = "/api/admin/v1/notification"


def conf(**k):
    c = {"enabled": True, "host": "mail.test", "port": 587, "secure": False, "auth_user": "alice@mail.test", "auth_pass": "pw-alice-9", "from_name": "站长, \"小明\" <运维>", "from_address": "alice@mail.test",
         "default_to": ["bob@mail.test"], "default_cc": [], "default_bcc": [], "rate_limit_per_min": 600, **k}
    r = p.post(N + "/email/config", c)
    if r.get("success") is not True:
        note("保存邮件设置：", r)
    return r


def box(user, pw=None, clear=True):
    m = imaplib.IMAP4("127.0.0.1", 143)
    m.login(user + "@mail.test", pw or f"pw-{user}-9"); m.select("INBOX")
    out = []
    for i in m.search(None, "ALL")[1][0].split():
        out.append(m.fetch(i, "(RFC822)")[1][0][1])
        if clear:
            m.store(i, "+FLAGS", "\\Deleted")
    if clear:
        m.expunge()
    m.logout()
    return out


def got(user, k=1, sec=20):
    acc = []

    def f():
        acc.extend(box(user))
        return len(acc) >= k
    wait(f, sec, .5)
    return acc


def test():
    t0 = time.time()
    r = p.post(N + "/email/test", {}, timeout=70)
    return r, time.time() - t0


msg = lambda r: str(r.get("message") or (r.get("error") or {}).get("message") if isinstance(r.get("error"), dict) else r.get("message") or r.get("error") or r)
zh = lambda s: bool(re.search(r"[一-鿿]", re.sub(r"^发送失败[:：]|SMTP 认证失败[:：]", "", s)))


def sent(name, user="bob", **k):
    box(user); conf(**k); r, t = test()
    if not check(name, r.get("success") is True, f"{t:.1f}s {r}"):
        return None
    m = got(user)
    check(name + "：收件箱真的收到一封", len(m) == 1, len(m))
    return m[0] if m else None


def refused(name, want="", **k):
    """应该失败的：要快、要说中文、要说到点子上。"""
    conf(**k); r, t = test(); s = msg(r)
    note(f"{name}（{t:.1f} 秒）：{s}")
    check(name + "：提示失败", r.get("success") is not True, r)
    check(name + "：提示是看得懂的中文", zh(s) and (not want or re.search(want, s)), s)
    check(name + "：15 秒内有结果", t < 15, f"{t:.0f} 秒")


print("== 1 各种端口和加密方式", flush=True)
raw = sent("587 STARTTLS + 登录")
sent("465 SSL + 登录", port=465, secure=True)
sent("2525 不支持加密、不用登录", port=2525, auth_user="", auth_pass="")
sent("2527/LOGIN：服务器只支持 LOGIN 登录方式", port=2527) if "2527 inet" in open("/etc/postfix/master.cf").read() else None
# 默认安装的 Postfix 用自己签的证书开着 STARTTLS：服务器在本机或内网、不用登录、没开「安全连接」时按不加密发，别的情况照样拒绝
LAN = re.search(r"src (\S+)", sh("ip -4 route get 192.0.2.1")).group(1); note("本机的内网地址：", LAN); FREE = dict(port=25, auth_user="", auth_pass="")
for name, h in {"127.0.0.1": "127.0.0.1", "localhost": "localhost", "内网地址": LAN}.items():
    m = sent(f"本机默认安装的 Postfix（{name}:25，不登录）", host=h, **FREE)
    if m:
        top = m.split(b"\r\n\r\n")[0].decode("utf-8", "replace"); check(f"{name}：确实没有加密（没有认那张证书）", "Received" in top and not re.search(r"TLS|with (ESMTP|UTF8SMTP)S", top), top[:700])
sh("ip link add dmy0 type dummy; ip addr add 203.0.113.77/32 dev dmy0; ip link set dmy0 up")
refused("公网地址上的服务器用自签证书", "证书", host="203.0.113.77", **FREE)
refused("内网服务器用自签证书、要登录", "证书", host=LAN, port=2587)
refused("内网服务器用自签证书、只收加密的", "证书", host=LAN, port=2587, auth_user="", auth_pass="")
refused("内网服务器用自签证书、开了安全连接", "证书", host=LAN, port=2465, secure=True, auth_user="", auth_pass="")
sent("拒绝不合规范 HELO 名字的服务器", port=2528, auth_user="", auth_pass="")

print("== 2 收到的信内容对不对", flush=True)
if raw:
    m = email.message_from_bytes(raw, policy=email.policy.default)
    note("标题：", m["subject"], "｜发件人：", m["from"], "｜收件人：", m["to"])
    check("标题没有乱码", m["subject"] == f"[{SITE}] 测试邮件", m["subject"])
    a = m["from"].addresses[0]; check("发件人名字没有乱码", a.display_name == "站长, \"小明\" <运维>" and a.addr_spec == "alice@mail.test", (a.display_name, a.addr_spec))
    body = m.get_body(("plain", "html")); check("正文没有乱码", body and body.get_content().strip() == f"这是一封来自 {SITE} 的测试邮件。", body and body.get_content())
    check("解析时没有格式问题", not m.defects and not any(getattr(h, "defects", ()) for h in m.values()), (m.defects, [(k, getattr(h, "defects", ())) for k, h in m.items() if getattr(h, "defects", ())]))
    check("有日期、信件编号", m["date"] and m["message-id"] and m["message-id"].endswith("@mail.test>"), (m["date"], m["message-id"]))
    note("信的组成：", [(x.get_content_type(), x.get_content_charset()) for x in m.walk()])
    top = raw.split(b"\r\n\r\n")[0]; own = [l for l in top.split(b"\r\n") if not l.startswith((b"Received", b"Return-Path", b"Delivered", b"\t", b" ", b"X-"))]
    check("每行不超过 998 个字符", max(map(len, raw.split(b"\r\n"))) <= 998)

print("== 3 长标题、多行正文、大量收件人", flush=True)
long_name = "非常长的规则名字用来检查标题折行" * 5
r = p.post(N + "/alert-rules", {"name": long_name[:80], "type": "stats", "scope": {"mode": "all", "excludeSids": []}, "signal": {"metric": "cpu"}, "condition": {"thresholds": [90]}, "suppression": {"consecutiveHits": 1}, "actions": {"channelMode": "only", "channels": ["email"]}})
rid = (r.get("data") or {}).get("id", ""); check("建规则", rid, r)
conf(default_to=["bob@mail.test", "carol@mail.test"], default_cc=["dave@mail.test"], default_bcc=["erin@mail.test"])
for u in ("bob", "carol", "dave", "erin"):
    box(u)
r = p.post(N + f"/alert-rules/{rid}/actions/test", {}); note("规则测试发送：", str(r)[:300])
ms = {u: got(u) for u in ("bob", "carol", "dave", "erin")}
check("两个收件人、抄送、密送各收到一封", all(len(v) == 1 for v in ms.values()), {k: len(v) for k, v in ms.items()})
if ms["bob"]:
    m = email.message_from_bytes(ms["bob"][0], policy=email.policy.default); note("标题：", m["subject"]); note("正文：", m.get_body(("plain",)).get_content()[:400])
    check("长标题没有乱码", "�" not in str(m["subject"]) and "=?" not in str(m["subject"]), m["subject"]); check("看不到密送的人", b"erin@" not in ms["bob"][0].split(b"\r\n\r\n")[0].replace(b"for <erin", b"") or b"Bcc" not in ms["bob"][0])
    check("收件人、抄送显示正确", [a.addr_spec for a in m["to"].addresses] == ["bob@mail.test", "carol@mail.test"] and [a.addr_spec for a in m["cc"].addresses] == ["dave@mail.test"], (m["to"], m["cc"]))
many = [f"very.long.mailbox.name.number.{i:03d}@mail.test" for i in range(60)]
with open("/etc/postfix/vmail", "a") as f:
    f.write("".join(f"{x} ok\n" for x in many))
sh("postmap /etc/postfix/vmail; postfix reload")
box("bob"); conf(default_to=["bob@mail.test"] + many); r, t = test(); check("61 个收件人能发出去", r.get("success") is True, r)
g = got("bob"); check("61 个收件人：头部每行不超过 998 个字符（超了有些服务器会拒收）", g and max(map(len, g[0].split(b"\r\n"))) <= 998 and b"exa mple" not in g[0], g and max(map(len, g[0].split(b"\r\n"))))
if g:
    m = email.message_from_bytes(g[0], policy=email.policy.default); check("61 个收件人地址都完整", sorted(a.addr_spec for a in m["to"].addresses) == sorted(["bob@mail.test"] + many), str(m["to"])[-300:])
box("bob"); conf(default_to=["gone@mail.test", "bob@mail.test"]); r, t = test(); g = got("bob", sec=8); note("其中一个收件人不存在：", msg(r))
check("一个收件人地址失效时，其他人照样收得到", len(g) == 1, (len(g), msg(r)))
conf(default_to=["gone@mail.test"]); r, _ = test(); check("唯一的收件人不存在：提示失败", r.get("success") is not True, r); note(msg(r))

print("== 4 出错时的提示", flush=True)
refused("密码错", "密码|授权码", auth_pass="wrong")
refused("用户名错", "密码|授权码|用户名", auth_user="nobody@mail.test", auth_pass="x")
refused("自签证书 STARTTLS", "证书", port=2587)
refused("自签证书 SSL", "证书", port=2465, secure=True)
refused("证书和填的主机名对不上", "证书", host="strict.test")
refused("要登录但服务器不支持加密", "加密", port=2526)
refused("587 端口却选了 SSL", "不是加密的", port=587, secure=True)
sent("465 端口忘了开 SSL：自动按加密连", port=465, secure=False)
refused("端口没开", "拒绝", port=2999)
refused("主机名不存在", "找不到", host="no-such-host.invalid")
refused("必须登录却没填用户名", "服务器拒绝|先登录", auth_user="", auth_pass="")
refused("服务器不让用这个发件人 / 转发到外面", "服务器拒绝", port=2528, auth_user="", auth_pass="", default_to=["x@outside.example"])

print("== 5 国际化、老服务器、灰名单", flush=True)
sent("密码是中文", auth_user="zhpw@mail.test", auth_pass="密码-9")
sh("rm -f /tmp/sink/m.*"); conf(default_to=["old@legacy.test"]); r, t = test(); check("发到不支持国际化邮件的老服务器：本地收下", r.get("success") is True, r)
ok = wait(lambda: glob.glob("/tmp/sink/m.*"), 20, 1); log = sh("grep -E 'legacy.test' /var/log/postfix-test.log | tail -4")
check("老服务器真的收到了（没有因为 SMTPUTF8 被退信）", ok, log); note(log[-600:])
box("bob"); conf(port=2530, auth_user="", auth_pass=""); r, t = test(); note("灰名单第一次：", msg(r))
r = p.post(N + f"/alert-rules/{rid}/actions/test", {}); g = got("bob", sec=60); check("灰名单（第一次请稍后再试）：自动重试后送到", len(g) >= 1, len(g))
for x in ("/api/admin/v1/notifications/deliveries?limit=5",):
    d = p.get(x).get("data"); note("投递记录：", json.dumps(d, ensure_ascii=False)[:900])
for l in p.errors()[:5]:
    note("面板报错：", l)
check("面板没有崩溃", not [l for l in p.errors() if "panic" in l])
p.stop()

print("== 6 面板装在 Docker 里，邮件服务器就装在这台服务器上", flush=True)


class DP(Panel):
    def code(s):
        m = re.search(r"[A-Z0-9]{4}-[A-Z0-9]{4}", sh("docker exec nxm /panel login --data /data")); return m.group(0) if m else ""

    def tail(s, k=800):
        return sh("docker logs --tail 30 nxm")[-k:]


sh("systemctl start docker; docker rm -f nxm; docker network create nxmnet", 60)
sh("docker run -d --name nxm --network nxmnet -p 127.0.0.1:18602:8080 -v /opt/nodelux/nodelux-panel:/panel:ro debian:12-slim /panel serve --listen :8080 --data /data", 200)
p = DP(18602, W + "/dk"); check("容器里的面板启动、登录", p.healthy(60) and p.first(), p.tail())
GW = "172.17.0.1"; note("Docker 里看到的这台服务器：", sh("ip -4 -o addr show docker0")[:80], "｜容器地址：", sh("docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' nxm"))
refused("容器里填 127.0.0.1", "拒绝", host="127.0.0.1", **FREE)
sent(f"容器里填 {GW}、收件人在这台服务器上", host=GW, **FREE); sent(f"容器里填内网地址 {LAN}", host=LAN, **FREE)
refused("Postfix 默认不给容器转发到外面", "服务器拒绝", host=GW, default_to=["old@legacy.test"], **FREE)
note(sh('postconf -e "mynetworks = 127.0.0.0/8 [::1]/128 172.16.0.0/12"; postfix reload; sleep 2; rm -f /tmp/sink/m.*'))
r, t = test(); check("mynetworks 加上容器网段后能发到外面", r.get("success") is True and wait(lambda: glob.glob("/tmp/sink/m.*"), 20, 1), (r, sh("tail -5 /var/log/postfix-test.log")))
sh("docker rm -f nxm; docker network rm nxmnet")
done()
