#!/usr/bin/env python3
"""生成 go build -overlay 用的替换表：编一个"测试版"面板，不改仓库里的代码。

测试版比正式版多三样：
  1. 数据目录还是空的时，自动建一个 PostgreSQL 库并写好 database.json（读 /etc/nodelux-pgtest 里的管理员连接串）；
     这样现有的测试脚本不用改，就能在 PostgreSQL 上跑。没有这个文件时和正式版一样。
  2. 把执行过的 SQL（代码位置、原文、翻译后、报错）记到 /var/tmp/nlx-trace/，用来核对哪些 SQL 没跑到、哪些报了错却被忽略。
  3. 数据库里读出来的值和代码要的类型对不上（Scan 报错）时也记下来：很多地方会直接跳过这一行，看不出来。
用法：overlay.py <仓库目录> <输出目录>，输出 <输出目录>/overlay.json
"""
import json, os, re, subprocess, sys

repo, out = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
os.makedirs(out, exist_ok=True)
goroot = subprocess.check_output(["go", "env", "GOROOT"], text=True, cwd=repo).strip()
rep = {}


def patch(path, subs, name):
    src = open(path, encoding="utf-8").read()
    for a, b, n in subs:
        got = src.count(a)
        if got != n:
            sys.exit(f"{path}：要替换的内容应有 {n} 处，实际 {got} 处：{a[:80]!r}")
        src = src.replace(a, b)
    dst = os.path.join(out, name)
    open(dst, "w", encoding="utf-8", newline="\n").write(src)
    rep[path] = dst


st = os.path.join(repo, "internal", "panel", "store")
patch(os.path.join(st, "driver.go"), [
    ("""	r, err := e.ExecContext(ctx, q2, args)
""", """	t0 := time.Now()
	r, err := e.ExecContext(ctx, q2, args)
	traceSQL(c.pg, q, q2, args, err, time.Since(t0))
""", 1),
    ("""	rows, err := e.QueryContext(ctx, q2, args)
""", """	t0 := time.Now()
	rows, err := e.QueryContext(ctx, q2, args)
	traceSQL(c.pg, q, q2, args, err, time.Since(t0))
""", 1),
    # 先预编译、再执行的：预编译时记下 SQL，执行时记下位置
    ("""	return &wrapStmt{inner: st, pg: c.pg, write: c.gate && isWrite(q), c: c}, nil
""", """	traceSQL(c.pg, q, q2, nil, nil, 0)
	return &wrapStmt{inner: st, pg: c.pg, write: c.gate && isWrite(q), c: c}, nil
""", 1),
    ("""	if e, ok := s.inner.(driver.StmtQueryContext); ok {
""", """	traceSQL(s.pg, "（预编译）", "（预编译）", args, nil, 0)
	if e, ok := s.inner.(driver.StmtQueryContext); ok {
""", 1),
], "driver.go")
patch(os.path.join(st, "engine.go"), [
    ("""func LoadDBConfig(dir string) DBConfig {
""", """func LoadDBConfig(dir string) DBConfig { pgTestPrepare(dir) // 写在同一行，后面的行号才和仓库里的对得上
""", 1),
], "engine.go")
rep[os.path.join(st, "zz_pgtest.go")] = os.path.join(os.path.dirname(os.path.abspath(__file__)), "zz_pgtest.go.txt")
sqlgo = os.path.join(goroot, "src", "database", "sql", "sql.go")
patch(sqlgo, [
    ("				return fmt.Errorf(`sql: Scan error on column index %d, name %q: %w`, i, rs.rowsi.Columns()[i], err)",
     "				return scanFail(fmt.Errorf(`sql: Scan error on column index %d, name %q: %w`, i, rs.rowsi.Columns()[i], err))", 1),
    ("""			return fmt.Errorf(`sql: Scan error on column index %d, name %q: %w`, i, rs.rowsi.Columns()[i], err)
		}
	}
	return nil
}
""", """			return scanFail(fmt.Errorf(`sql: Scan error on column index %d, name %q: %w`, i, rs.rowsi.Columns()[i], err))
		}
	}
	return nil
}

// ScanFailed 读出来的值转不成要的类型时调用（只在测试版里有）。
var ScanFailed func(error)

func scanFail(err error) error {
	if ScanFailed != nil {
		ScanFailed(err)
	}
	return err
}
""", 1),
], "sql.go")
json.dump({"Replace": rep}, open(os.path.join(out, "overlay.json"), "w"), indent=1)
print(os.path.join(out, "overlay.json"))
