"""PostgreSQL 建库、读写整库，和 SQLite 逐行对比。"""
import json, math, os, sqlite3, psycopg2, psycopg2.extras
from psycopg2 import sql as S

HOST = dict(host="127.0.0.1", port=5432, user="nlxtest", password="nlxtest-pw")


def admin(q, db="postgres"):
    c = psycopg2.connect(dbname=db, **HOST)
    c.autocommit = True
    with c.cursor() as k:
        k.execute(q)
        r = k.fetchall() if k.description else None
    c.close()
    return r


def newdb(name, extra=""):
    admin(f"DROP DATABASE IF EXISTS {name}")
    admin(f"CREATE DATABASE {name} {extra}")
    return name


def conf(name, enabled=True, **kw):
    return {"enabled": enabled, "host": "127.0.0.1", "port": 5432, "database": name, "username": HOST["user"], "password": HOST["password"], **kw}


def use(data, name):
    """让数据目录直接用这个 PostgreSQL 库。"""
    p = data + "/database.json"
    with open(p, "w") as f:
        json.dump({"type": "postgresql", "postgresql": conf(name)}, f)
    os.chmod(p, 0o600)


def norm(v):
    if isinstance(v, (bytes, memoryview)):
        return bytes(v).hex()
    if isinstance(v, bool):
        return int(v)
    if isinstance(v, float) and v == int(v) and abs(v) < 2**53:
        return int(v)
    return v


def read_sqlite(path):
    c = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    out = {}
    for (t,) in c.execute("select name from sqlite_master where type='table' and name not like 'sqlite_%'").fetchall():
        cur = c.execute(f'select * from "{t}"')
        cols = [d[0] for d in cur.description]
        out[t] = (cols, [tuple(norm(v) for v in r) for r in cur.fetchall()])
    c.close()
    return out


def read_pg(name):
    c = psycopg2.connect(dbname=name, **HOST)
    k = c.cursor()
    k.execute("select table_name from information_schema.tables where table_schema='public' order by 1")
    out = {}
    for (t,) in k.fetchall():
        k.execute(S.SQL("select * from {}").format(S.Identifier(t)))
        cols = [d[0] for d in k.description]
        out[t] = (cols, [tuple(norm(v) for v in r) for r in k.fetchall()])
    c.close()
    return out


def load_pg(name, src, skip=()):
    """把 read_sqlite 读出来的数据原样写进已经建好表的 PostgreSQL 库（不经过产品自己的复制代码）。"""
    c = psycopg2.connect(dbname=name, **HOST)
    k = c.cursor()
    for t, (cols, rows) in src.items():
        if t in skip:
            continue
        k.execute(S.SQL("delete from {}").format(S.Identifier(t)))
        q = S.SQL("insert into {} ({}) values %s").format(S.Identifier(t), S.SQL(",").join(map(S.Identifier, cols))).as_string(c)
        psycopg2.extras.execute_values(k, q, rows, page_size=1000)
        if "id" in cols:
            k.execute("select pg_get_serial_sequence(%s,'id')", (t,))
            q = k.fetchone()[0]
            if q:
                k.execute(S.SQL("select setval(%s, coalesce((select max(id) from {}),0)+1, false)").format(S.Identifier(t)), (q,))
    c.commit()
    c.close()


def diff(a, b, skip=(), only=None):
    """两份整库内容的差别：{表: (只在 a 的行数, 只在 b 的行数, 例子)}。列顺序不同没关系。"""
    out = {}
    for t in sorted(set(a) | set(b)):
        if t in skip or only and t not in only:
            continue
        if t not in a or t not in b:
            out[t] = ("没有这张表", t in a, t in b)
            continue
        (ca, ra), (cb, rb) = a[t], b[t]
        if sorted(ca) != sorted(cb):
            out[t] = ("列不同", sorted(set(ca) ^ set(cb)), "")
            continue
        ix = [cb.index(x) for x in ca]
        rb = [tuple(r[i] for i in ix) for r in rb]
        sa, sb = {}, {}
        for r in ra:
            sa[r] = sa.get(r, 0) + 1
        for r in rb:
            sb[r] = sb.get(r, 0) + 1
        x = [r for r in sa if sa[r] > sb.get(r, 0)]
        y = [r for r in sb if sb[r] > sa.get(r, 0)]
        if x or y:
            out[t] = (len(x), len(y), {"a": x[:2], "b": y[:2]})
    return out


def counts(d):
    return {t: len(r) for t, (_, r) in d.items()}
