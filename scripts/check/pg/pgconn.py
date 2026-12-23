#!/usr/bin/env python3
"""各种 PostgreSQL 设置下，「测试连接」、切换过去、写中文、日常使用是否正常：
数据库编码不是 UTF-8、没有建表权限（15 以上的默认情况）、单独的 schema、PgBouncer、密码带特殊符号、只读账号、严格的会话设置。
用法（root）：pgconn.py <PostgreSQL 版本>"""
import json, os, re, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)) + "/lib")
import pgdb
from panel import Panel, check, done, note, sh, wait

V = sys.argv[1] if len(sys.argv) > 1 else "16"
W = "/tmp/nlx-conn"
sh(f"pkill -f 'listen 127.0.0.1:1880'; rm -rf {W}")
os.makedirs(W)
su = lambda q, db="postgres": sh(["su", "postgres", "-c", f"psql -d {db} -tAc \"{q}\""], timeout=60)
sh("sed -i 's/^# *en_US ISO-8859-1/en_US ISO-8859-1/; s/^# *zh_CN.UTF-8/zh_CN.UTF-8/; s/^# *zh_CN GB2312/zh_CN GB2312/' /etc/locale.gen; locale-gen; systemctl restart postgresql@%s-main" % V)
note(sh("locale -a | tr '\\n' ' '"))
port = 18800


def one(name, conf, expect="ok", want=""):
    """新面板测一遍连接、切过去、写中文、再读出来。expect=refuse 时要在「测试连接」就说清楚原因。"""
    global port
    port += 1
    print(f"== {name}", flush=True)
    p = Panel(port, f"{W}/{port}"); p.start(loop=True); p.first(); p.reauth()
    r = p.post("/admin/postgresql-config", {**conf, "testOnly": True}); msg = str((r.get("data") or r).get("message") or r.get("error") or r)
    note("测试连接：", msg)
    if expect == "refuse":
        check(f"{name}：测试连接时就说清楚不能用", r.get("success") is not True or "能连上" in msg and "但" in msg, msg); check(f"{name}：提示是看得懂的中文，说到怎么办", re.search(want, msg) and not re.search("SQLSTATE", msg.split("（")[0]), msg)
        p.stop(); return msg
    check(f"{name}：测试连接通过", r.get("success") is True and "通过" in msg, r)
    p.post("/admin/setting", {"site": {"name": "切换前的站名"}}); sid = p.add("香港-01 🚀")
    p.post("/admin/postgresql-config", conf); r = p.post("/admin/database-switch", {"targetMode": "postgresql"}); last = {}

    def f():
        nonlocal last
        m = p.get("/admin/migration-progress", timeout=3); last = m.get("data") or m or last
        s = p.get("/admin/postgresql-status", timeout=3); return (s.get("data") or s).get("currentMode") == "postgresql" or "失败" in str(last.get("message"))
    wait(f, 60, .5); s = p.get("/admin/postgresql-status"); cur = (s.get("data") or s).get("currentMode")
    if not check(f"{name}：能切换过去", cur == "postgresql", (r, last, p.tail(700))):
        p.stop(); return
    p.csrf = ""; p.token()
    v = json.dumps(p.get(f"/api/admin/v1/servers/{sid}/detail"), ensure_ascii=False); check(f"{name}：中文和表情没有变成乱码", "香港-01 🚀" in v and "切换前的站名" in p.raw("GET", "/")[1].decode("utf-8", "replace"), v[:300])
    r = p.post(f"/admin/servers/{sid}/edit", {"name": "日本语 café ñ €", "notes": "中文备注"}); v = json.dumps(p.get(f"/api/admin/v1/servers/{sid}/detail"), ensure_ascii=False); check(f"{name}：切过去以后能保存中文", "日本语 café ñ €" in v, (r, v[:300]))
    a = json.dumps(p.get("/api/admin/audit/logs?keyword=%E6%97%A5%E6%9C%AC"), ensure_ascii=False); j, b = p.backup(); check(f"{name}：能备份", bool(b), j)
    e = [l for l in open(p.log, errors="replace") if "SQLSTATE" in l or "level=ERR" in l or "panic" in l]; check(f"{name}：日志里没有数据库报错", not e, "".join(e[:4])); p.stop()


def db(name, opt="", owner="nlxtest"):
    su(f"DROP DATABASE IF EXISTS {name}"); o = su(f"CREATE DATABASE {name} OWNER {owner} TEMPLATE template0 {opt}"); note(name, o)
    return name


one("普通 UTF-8 库", pgdb.conf(db("c_utf8", "ENCODING 'UTF8'")))
one("UTF-8、排序规则 C", pgdb.conf(db("c_c", "ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C'")))
if "zh_CN.utf8" in sh("locale -a"):
    one("UTF-8、中文排序规则", pgdb.conf(db("c_zh", "ENCODING 'UTF8' LC_COLLATE 'zh_CN.utf8' LC_CTYPE 'zh_CN.utf8'")))
one("SQL_ASCII 编码（系统语言是 C 时装出来的默认编码）", pgdb.conf(db("c_ascii", "ENCODING 'SQL_ASCII' LC_COLLATE 'C' LC_CTYPE 'C'")))
one("LATIN1 编码（存不了中文）", pgdb.conf(db("c_latin", "ENCODING 'LATIN1' LC_COLLATE 'C' LC_CTYPE 'C'")), "refuse", "编码|UTF")
one("EUC_CN 编码（存不了表情和生僻字）", pgdb.conf(db("c_euc", "ENCODING 'EUC_CN' LC_COLLATE 'C' LC_CTYPE 'C'")), "refuse", "编码|UTF")
# 整个数据库都是老编码装出来的：提示里给的建库命令要真的能用
sh(f"pg_dropcluster --stop {V} latin"); note(sh(f"pg_createcluster --locale=en_US.ISO-8859-1 -e LATIN1 -p 5434 {V} latin --start")[-200:])
su4 = lambda q: sh(["su", "postgres", "-c", f'psql -p 5434 -tAc "{q}"'], timeout=60)
note(su4("CREATE ROLE nlxtest LOGIN PASSWORD 'nlxtest-pw'"), su4("CREATE DATABASE latdb OWNER nlxtest"), su4("SHOW lc_ctype"))
m = re.search(r"CREATE DATABASE .*template0", one("整个 PostgreSQL 都是 LATIN1", pgdb.conf("latdb", port=5434), "refuse", "编码|UTF") or "")
if check("提示里有建库命令", m):
    note("照提示建库：", su4(m.group(0).replace("库名", "utfdb").replace("用户名", "nlxtest"))); one("照提示新建的库", pgdb.conf("utfdb", port=5434))
sh(f"pg_dropcluster --stop {V} latin")
# 装成中文版时，报错也是中文：原因照样要认得出来，说到怎么办
su("ALTER SYSTEM SET lc_messages='zh_CN.UTF-8'"); su("SELECT pg_reload_conf()"); time.sleep(1); o = su("SELECT 1/0"); note("服务器报错的样子：", o)
if check("（测试准备）服务器报错是中文", re.search("[\u4e00-\u9fff]", o), o):
    one("中文版：密码错", {**pgdb.conf("c_utf8"), "password": "wrong"}, "refuse", "用户名或密码不对"); one("中文版：库不存在", pgdb.conf("c_none"), "refuse", "数据库不存在")
    su("CREATE ROLE zhuser LOGIN PASSWORD 'zh-pw' CONNECTION LIMIT 0"); su("CREATE DATABASE c_zhgrant"); one("中文版：连接数满", {**pgdb.conf("c_zhgrant"), "username": "zhuser", "password": "zh-pw"}, "refuse", "连接数满了")
    su("ALTER ROLE zhuser CONNECTION LIMIT -1")
    if int(V) >= 15:
        one("中文版：没有建表权限", {**pgdb.conf("c_zhgrant"), "username": "zhuser", "password": "zh-pw"}, "refuse", "OWNER")
su("ALTER SYSTEM RESET lc_messages"); su("SELECT pg_reload_conf()"); time.sleep(1)
su("DROP DATABASE IF EXISTS c_grant"); su("DROP ROLE IF EXISTS lowuser"); su("CREATE ROLE lowuser LOGIN PASSWORD 'low-pw'"); su("CREATE DATABASE c_grant"); su("GRANT ALL PRIVILEGES ON DATABASE c_grant TO lowuser")
if int(V) >= 15:
    one("只 GRANT ALL ON DATABASE（15 以上不能建表，网上教程常见写法）", {**pgdb.conf("c_grant"), "username": "lowuser", "password": "low-pw"}, "refuse", "权限.*OWNER|OWNER.*|所有者")
    note("照文档「切换到 PostgreSQL 失败」改所有者：", sh(["su", "postgres", "-c", 'psql -c "ALTER DATABASE c_grant OWNER TO lowuser;"'])); one("照文档改了数据库所有者以后", {**pgdb.conf("c_grant"), "username": "lowuser", "password": "low-pw"}); su("ALTER DATABASE c_grant OWNER TO postgres")
    su("DROP OWNED BY lowuser CASCADE", "c_grant"); su("GRANT ALL PRIVILEGES ON DATABASE c_grant TO lowuser")
su("CREATE SCHEMA app AUTHORIZATION lowuser", "c_grant"); su("ALTER ROLE lowuser SET search_path=app"); one("放在单独的 schema 里", {**pgdb.conf("c_grant"), "username": "lowuser", "password": "low-pw"})
sp = "p@ss:/?#[]&=%+ \\'\\\"中文"; pw = "p@ss:/?#[]&=%+ '\"中文"
open(W + "/r.sql", "w").write("DROP ROLE IF EXISTS \"特殊 user@x\"; CREATE ROLE \"特殊 user@x\" LOGIN PASSWORD '" + pw.replace("'", "''") + "'; DROP DATABASE IF EXISTS \"库 a-b\"; CREATE DATABASE \"库 a-b\" OWNER \"特殊 user@x\";")
note(sh(["su", "postgres", "-c", f"psql -f {W}/r.sql"])); one("用户名、密码、库名带特殊符号和中文", {**pgdb.conf("库 a-b"), "username": "特殊 user@x", "password": pw})
su("ALTER ROLE nlxtest SET standard_conforming_strings=off"); one("账号被设成 standard_conforming_strings=off", pgdb.conf(db("c_scs"))); su("ALTER ROLE nlxtest RESET standard_conforming_strings")
su("ALTER ROLE nlxtest SET client_encoding='LATIN1'"); one("账号默认 client_encoding 不是 UTF-8", pgdb.conf(db("c_ce"))); su("ALTER ROLE nlxtest RESET client_encoding")
su("ALTER ROLE nlxtest SET default_transaction_isolation='serializable'"); one("默认事务隔离级别 serializable", pgdb.conf(db("c_ser"))); su("ALTER ROLE nlxtest RESET default_transaction_isolation")
su("ALTER ROLE nlxtest SET default_transaction_read_only=on"); one("只读账号", pgdb.conf(db("c_ro")), "refuse", "只读|权限"); su("ALTER ROLE nlxtest RESET default_transaction_read_only")
# PgBouncer 事务模式
sh("DEBIAN_FRONTEND=noninteractive apt-get install -y -qq pgbouncer"); db("c_bnc"); open("/etc/pgbouncer/userlist.txt", "w").write('"nlxtest" "nlxtest-pw"\n')
open("/etc/pgbouncer/pgbouncer.ini", "w").write("[databases]\n* = host=127.0.0.1 port=5432\n[pgbouncer]\nlisten_addr=127.0.0.1\nlisten_port=6432\nauth_type=plain\nauth_file=/etc/pgbouncer/userlist.txt\npool_mode=transaction\nlogfile=/tmp/pgb.log\npidfile=/tmp/pgb.pid\n")
sh("pkill pgbouncer; chmod 644 /etc/pgbouncer/*; su postgres -s /bin/sh -c 'pgbouncer -d /etc/pgbouncer/pgbouncer.ini'"); time.sleep(1); one("经过 PgBouncer（事务模式）", pgdb.conf("c_bnc", port=6432)); note(sh("tail -3 /tmp/pgb.log"))
done()
