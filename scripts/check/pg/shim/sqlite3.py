"""测试脚本里 import sqlite3 时先找到这个文件：打开的是面板数据库、而面板正在用 PostgreSQL 时，改连 PostgreSQL；
其余情况原样用 Python 自带的 sqlite3。只做测试脚本用到的那些写法。"""
import json, os, re, sys

_here = os.path.dirname(os.path.abspath(__file__))


def _load_real():
    me = sys.modules.pop("sqlite3")
    saved = sys.path[:]
    sys.path[:] = [p for p in saved if os.path.abspath(p or ".") != _here]
    try:
        import sqlite3 as real
        return real
    finally:
        sys.path[:] = saved
        sys.modules["sqlite3"] = me


_real = _load_real()
for _k in dir(_real):
    if not _k.startswith("__") and _k != "connect":
        globals()[_k] = getattr(_real, _k)


def pg_conf(path):
    """面板数据库文件对应的 PostgreSQL 连接信息；没在用 PostgreSQL 返回 None。"""
    path = re.sub(r"^file:", "", str(path)).split("?")[0]
    if os.path.basename(path) != "nodelux.db":
        return None
    try:
        c = json.load(open(os.path.join(os.path.dirname(path) or ".", "database.json")))
    except (OSError, ValueError):
        return None
    return c["postgresql"] if c.get("type") == "postgresql" else None


def split_sql(q):
    """拆成 [是不是引号里的内容, 文字]"""
    out, i = [], 0
    for m in re.finditer(r"'(?:[^']|'')*'", q):
        out += [(False, q[i:m.start()]), (True, m.group())]
        i = m.end()
    return out + [(False, q[i:])]


def translate(q, cur, has_args):
    out = []
    for lit, s in split_sql(q):
        if not lit:
            s = s.replace("%", "%%") if has_args else s
            s = s.replace("?", "%s") if has_args else s
            s = re.sub(r"\browid\b", "ctid", s, flags=re.I)
            s = re.sub(r"\blike\b", "ILIKE", s, flags=re.I)
            s = re.sub(r"\bgroup_concat\(([^()]*)\)", r"string_agg(\1, ',')", s, flags=re.I)
        elif has_args:
            s = s.replace("%", "%%")
        out.append(s)
    q = "".join(out)
    q = re.sub(r"from\s+sqlite_master\s+where\s+type\s*=\s*'table'", "FROM (SELECT table_name AS name FROM information_schema.tables WHERE table_schema='public') t WHERE true", q, flags=re.I)
    m = re.match(r"\s*insert\s+or\s+(ignore|replace)\s+into\s+(\w+)\s*(\(([^)]*)\))?", q, flags=re.I)
    if m:
        q = re.sub(r"insert\s+or\s+\w+", "INSERT", q, count=1, flags=re.I).rstrip().rstrip(";")
        if m.group(1).lower() == "ignore":
            return q + " ON CONFLICT DO NOTHING"
        cur.execute("SELECT a.attname FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey) WHERE i.indrelid=to_regclass(%s) AND i.indisprimary", (m.group(2),))
        pk = [r[0] for r in cur.fetchall()]
        if m.group(4):
            cols = [c.strip() for c in m.group(4).split(",")]
        else:
            cur.execute("SELECT column_name FROM information_schema.columns WHERE table_name=%s ORDER BY ordinal_position", (m.group(2),))
            cols = [r[0] for r in cur.fetchall()]
        sets = [f"{c}=EXCLUDED.{c}" for c in cols if c not in pk]
        q += f" ON CONFLICT ({','.join(pk)}) DO " + ("UPDATE SET " + ",".join(sets) if sets else "NOTHING")
    return q


class Cur:
    def __init__(self, con):
        self.con, self.c = con, con.pg.cursor()

    def execute(self, q, args=()):
        if re.match(r"\s*(pragma|vacuum)\b", q, flags=re.I):
            return self
        args = tuple(args)
        self.c.execute(translate(q, self.c, bool(args)), args or None)
        return self

    def executemany(self, q, rows):
        for r in rows:
            self.execute(q, r)
        return self

    def _wrap(self, r):
        if r is None or self.con.row_factory is None:
            return r
        return Row2([d[0] for d in self.c.description], r)

    # 改数据的语句没有结果：和自带的 sqlite3 一样给空的，不报错（报错的话后面的 commit 也跑不到，等于没改）
    def fetchone(self):
        return self._wrap(self.c.fetchone()) if self.c.description else None

    def fetchall(self):
        return [self._wrap(r) for r in self.c.fetchall()] if self.c.description else []

    def __iter__(self):
        return iter(self.fetchall())

    @property
    def rowcount(self):
        return self.c.rowcount

    @property
    def description(self):
        return self.c.description


class Row2(tuple):
    def __new__(cls, cols, vals):
        t = super().__new__(cls, vals)
        t.cols = cols
        return t

    def __getitem__(self, k):
        return super().__getitem__(self.cols.index(k) if isinstance(k, str) else k)

    def keys(self):
        return self.cols


class Con:
    row_factory = None

    def __init__(self, c):
        import psycopg2
        self.pg = psycopg2.connect(host=c["host"], port=c["port"], dbname=c["database"], user=c["username"], password=c["password"])

    def cursor(self):
        return Cur(self)

    def execute(self, q, args=()):
        return Cur(self).execute(q, args)

    def executemany(self, q, rows):
        return Cur(self).executemany(q, rows)

    def executescript(self, q):
        return self.execute(q)

    def iterdump(self):
        """每张表的每一行，给「整个库里有没有某段文字」这类检查用。"""
        c = self.pg.cursor()
        c.execute("SELECT table_name FROM information_schema.tables WHERE table_schema='public'")
        for (t,) in c.fetchall():
            c.execute(f'SELECT * FROM "{t}"')
            for r in c.fetchall():
                yield f"INSERT INTO {t} VALUES{tuple(bytes(v) if isinstance(v, memoryview) else v for v in r)!r};"

    def commit(self):
        self.pg.commit()

    def rollback(self):
        self.pg.rollback()

    def close(self):
        self.pg.close()

    def __enter__(self):
        return self

    def __exit__(self, t, *a):
        self.pg.rollback() if t else self.pg.commit()


def connect(path, *a, **kw):
    c = pg_conf(path)
    return Con(c) if c else _real.connect(path, *a, **kw)
