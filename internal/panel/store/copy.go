package store

// 在 SQLite 和 PostgreSQL 之间整库复制：切换数据库、PostgreSQL 下的备份（导出成 SQLite 文件）和恢复都用它。

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"slices"
	"strings"
)

// Tables 列出库里的业务表。
func Tables(db *sql.DB, kind string) ([]string, error) {
	q := `SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name`
	if kind == KindPG {
		q = `SELECT table_name FROM information_schema.tables WHERE table_schema=current_schema() AND table_type='BASE TABLE' ORDER BY table_name`
	}
	rows, err := db.Query(q)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var n string
		if rows.Scan(&n) == nil {
			out = append(out, n)
		}
	}
	return out, rows.Err()
}

// ownTables Nodelux 自己的表（小写）。PostgreSQL 库里可能还住着别的程序，清空、改序列时只碰这份清单里的。
func ownTables() (map[string]bool, error) {
	db, err := sql.Open(drvSQLiteNoGate, ":memory:")
	if err != nil {
		return nil, err
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if err := InitSchema(db); err != nil {
		return nil, err
	}
	list, err := Tables(db, KindSQLite)
	if err != nil {
		return nil, err
	}
	own := map[string]bool{}
	for _, t := range list {
		own[strings.ToLower(t)] = true
	}
	return own, nil
}

// PGTargetProblem 切换前检查目标库：空库或本来就是 Nodelux 的库才能用，否则返回原因。
func PGTargetProblem(p PGConfig) (string, error) {
	db, err := OpenPGRaw(p, false)
	if err != nil {
		return "", err
	}
	defer db.Close()
	tables, err := Tables(db, KindPG)
	if err != nil {
		return "", friendlyPGErr(err)
	}
	if len(tables) == 0 {
		return "", nil
	}
	var v string
	if db.QueryRow(`SELECT v FROM settings WHERE k='schema_version'`).Scan(&v) == nil {
		return "", nil // 以前就是 Nodelux 在用
	}
	names := strings.Join(tables[:min(3, len(tables))], "、")
	if len(tables) > 3 {
		names += " 等"
	}
	return fmt.Sprintf("这个库里已经有别的程序的 %d 张表（%s），请给 Nodelux 单独新建一个空库", len(tables), names), nil
}

func columns(db *sql.DB, table string) ([]string, error) {
	rows, err := db.Query(`SELECT * FROM ` + quoteIdent(table) + ` LIMIT 0`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return rows.Columns()
}

func quoteIdent(s string) string { return `"` + strings.ReplaceAll(s, `"`, `""`) + `"` }

func count(db *sql.DB, table string) int64 {
	var n int64
	_ = db.QueryRow(`SELECT COUNT(*) FROM ` + quoteIdent(table)).Scan(&n)
	return n
}

// CopyProgress 复制进度：已复制行数 / 总行数，当前表。
type CopyProgress func(done, total int64, table string)

// CopyAll 把 src 的全部数据复制到 dst（dst 先建好全部表，同名表原有数据清空）。返回复制的行数。
func CopyAll(ctx context.Context, src *sql.DB, srcKind string, dst *sql.DB, dstKind string, prog CopyProgress) (int64, error) {
	tables, err := Tables(src, srcKind)
	if err != nil {
		return 0, fmt.Errorf("读取源库表失败：%w", friendlyPGErr(err))
	}
	if !slices.ContainsFunc(tables, func(t string) bool { return strings.EqualFold(t, "settings") }) { // 往下走会把目标库清空，还算成功
		return 0, errors.New("源库里没有 Nodelux 的数据，没有复制")
	}
	if err := InitSchema(dst); err != nil {
		return 0, fmt.Errorf("在目标库建表失败：%w", friendlyPGErr(err))
	}
	ResetPKCache()
	dstTables, err := Tables(dst, dstKind)
	if err != nil {
		return 0, err
	}
	own, err := ownTables()
	if err != nil {
		return 0, err
	}
	has := map[string]bool{}
	for _, t := range dstTables {
		has[strings.ToLower(t)] = own[strings.ToLower(t)]
	}
	type plan struct {
		name string
		cols []string
		n    int64
	}
	var plans []plan
	var total int64
	for _, t := range tables {
		if !has[strings.ToLower(t)] {
			continue // 旧版本留下、目标库没有的表
		}
		sc, err := columns(src, t)
		if err != nil {
			return 0, fmt.Errorf("读取表 %s 失败：%w", t, friendlyPGErr(err))
		}
		dc, err := columns(dst, t)
		if err != nil {
			return 0, err
		}
		in := map[string]bool{}
		for _, c := range dc {
			in[strings.ToLower(c)] = true
		}
		var cols []string
		for _, c := range sc {
			if in[strings.ToLower(c)] {
				cols = append(cols, c)
			}
		}
		if len(cols) == 0 {
			continue
		}
		n := count(src, t)
		plans = append(plans, plan{t, cols, n})
		total += n
	}
	if dstKind == KindSQLite {
		// 用 WAL 的话整库要先写一份 -wal 再并进主文件，占两倍硬盘；合并时硬盘满了，事务却已经算提交成功，留下的主文件是残缺的
		var mode string
		if err := dst.QueryRowContext(ctx, `PRAGMA journal_mode=DELETE`).Scan(&mode); err != nil {
			return 0, err
		}
		if mode == "wal" {
			return 0, errors.New("目标库正被别的程序打开")
		}
	}
	// 整个复制在一个事务里：中途失败目标库不变
	tx, err := dst.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback() //nolint:errcheck
	inSrc := map[string]bool{}
	for _, t := range tables {
		inSrc[strings.ToLower(t)] = true
	}
	for _, t := range dstTables { // 源库没有的表（比如备份来自旧版本）清空；别的程序的表不碰
		if own[strings.ToLower(t)] && !inSrc[strings.ToLower(t)] {
			if _, err := tx.ExecContext(ctx, `DELETE FROM `+quoteIdent(t)); err != nil {
				return 0, err
			}
		}
	}
	var done int64
	for _, p := range plans {
		if err := ctx.Err(); err != nil {
			return done, err
		}
		if prog != nil {
			prog(done, total, p.name)
		}
		n, err := copyTable(ctx, src, tx, dstKind, p.name, p.cols, func(k int64) {
			if prog != nil {
				prog(done+k, total, p.name)
			}
		})
		if err != nil {
			return done, fmt.Errorf("复制表 %s 失败：%w", p.name, friendlyPGErr(err))
		}
		done += n
	}
	if dstKind == KindPG {
		if err := fixSequences(tx, own); err != nil {
			return done, err
		}
	}
	if err := tx.Commit(); err != nil {
		return done, friendlyPGErr(err)
	}
	if prog != nil {
		prog(total, total, "")
	}
	return done, nil
}

func copyTable(ctx context.Context, src *sql.DB, tx *sql.Tx, dstKind, table string, cols []string, step func(int64)) (int64, error) {
	qc := make([]string, len(cols))
	for i, c := range cols {
		qc[i] = quoteIdent(c)
	}
	rows, err := src.QueryContext(ctx, `SELECT `+strings.Join(qc, ",")+` FROM `+quoteIdent(table))
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	// 源库和目标库是两个连接池，可以边读边写（不整表进内存）
	if _, err := tx.Exec(`DELETE FROM ` + quoteIdent(table)); err != nil {
		return 0, err
	}
	batch := 500 / len(cols)
	if batch < 1 {
		batch = 1
	}
	one := "(" + strings.TrimSuffix(strings.Repeat("?,", len(cols)), ",") + ")"
	head := `INSERT INTO ` + quoteIdent(table) + `(` + strings.Join(qc, ",") + `) VALUES `
	var n int64
	var buf []any
	k := 0
	flush := func() error {
		if k == 0 {
			return nil
		}
		ph := strings.TrimSuffix(strings.Repeat(one+",", k), ",")
		if _, err := tx.ExecContext(ctx, head+ph, buf...); err != nil {
			return err
		}
		n += int64(k)
		step(n)
		buf, k = buf[:0], 0
		return nil
	}
	for rows.Next() {
		vals := make([]any, len(cols))
		ptrs := make([]any, len(cols))
		for i := range vals {
			ptrs[i] = &vals[i]
		}
		if err := rows.Scan(ptrs...); err != nil {
			return n, err
		}
		for _, v := range vals {
			switch x := v.(type) {
			case []byte:
				v = append([]byte(nil), x...)
			case string:
				if dstKind == KindPG {
					v = pgText(x)
				}
			}
			buf = append(buf, v)
		}
		k++
		if k >= batch {
			if err := flush(); err != nil {
				return n, err
			}
		}
	}
	if err := rows.Err(); err != nil {
		return n, err
	}
	if err := flush(); err != nil {
		return n, err
	}
	return n, nil
}

// fixSequences 复制了带编号的行后，把自增序列推到最大值之后。
func fixSequences(db *sql.Tx, own map[string]bool) error {
	rows, err := db.Query(`SELECT table_name, column_name FROM information_schema.columns
		WHERE table_schema=current_schema() AND column_default LIKE 'nextval(%'`)
	if err != nil {
		return err
	}
	type tc struct{ t, c string }
	var list []tc
	for rows.Next() {
		var x tc
		if rows.Scan(&x.t, &x.c) == nil && own[strings.ToLower(x.t)] {
			list = append(list, x)
		}
	}
	rows.Close()
	for _, x := range list {
		if _, err := db.Exec(`SELECT setval(pg_get_serial_sequence(?, ?), COALESCE((SELECT MAX(`+quoteIdent(x.c)+`) FROM `+
			quoteIdent(x.t)+`), 0) + 1, false)`, x.t, x.c); err != nil {
			return fmt.Errorf("重置 %s 序列失败：%w", x.t, err)
		}
	}
	return nil
}

// ExportSQLite 把当前库导出成一个 SQLite 文件（PostgreSQL 下的备份用）。
func (s *Store) ExportSQLite(ctx context.Context, path string) error {
	_ = os.Remove(path)
	src := s.DB
	if s.IsPG() { // 单独开一条连接读，不占面板的主连接
		db, err := OpenPGRaw(s.InUse(), false)
		if err != nil {
			return err
		}
		defer db.Close()
		src = db
	}
	dst, err := OpenSQLiteRaw(path, false)
	if err != nil {
		return err
	}
	_, err = CopyAll(ctx, src, s.Kind, dst, KindSQLite, nil)
	dst.Close()
	if err != nil {
		for _, suf := range []string{"", "-wal", "-shm", "-journal"} {
			_ = os.Remove(path + suf)
		}
		return err
	}
	return os.Chmod(path, 0o600)
}
