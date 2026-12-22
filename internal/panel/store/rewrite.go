package store

// SQLite 写法 → PostgreSQL 写法（只处理本项目用到的部分）：
//   ? 占位符 → $1 $2 …
//   INTEGER PRIMARY KEY [AUTOINCREMENT] → BIGSERIAL PRIMARY KEY；INTEGER → BIGINT；REAL → DOUBLE PRECISION；BLOB → BYTEA
//   WITHOUT ROWID、COLLATE NOCASE 去掉；rowid → ctid；LIKE → ILIKE（SQLite 的 LIKE 不分大小写）
//   INSERT OR IGNORE → ON CONFLICT DO NOTHING；INSERT OR REPLACE → ON CONFLICT (主键) DO UPDATE

import (
	"strconv"
	"strings"
	"sync"
)

type tkind int

const (
	tWord tkind = iota
	tSpace
	tStr   // '...'
	tIdent // "..." 或 `...`
	tComment
	tSym
)

type tok struct {
	k tkind
	s string
}

func lex(q string) []tok {
	var out []tok
	i := 0
	for i < len(q) {
		c := q[i]
		switch {
		case c == '\'' || c == '"' || c == '`':
			j := i + 1
			for j < len(q) {
				if q[j] == c {
					if j+1 < len(q) && q[j+1] == c {
						j += 2
						continue
					}
					break
				}
				j++
			}
			if j < len(q) {
				j++
			}
			k := tIdent
			if c == '\'' {
				k = tStr
			}
			s := q[i:j]
			if c == '`' {
				s = `"` + strings.ReplaceAll(s[1:len(s)-1], `"`, `""`) + `"`
			}
			out = append(out, tok{k, s})
			i = j
		case c == '-' && i+1 < len(q) && q[i+1] == '-':
			j := strings.IndexByte(q[i:], '\n')
			if j < 0 {
				j = len(q) - i
			}
			out = append(out, tok{tComment, q[i : i+j]})
			i += j
		case c == '/' && i+1 < len(q) && q[i+1] == '*':
			j := strings.Index(q[i+2:], "*/")
			if j < 0 {
				j = len(q) - i - 2
			} else {
				j += 2
			}
			out = append(out, tok{tComment, q[i : i+2+j]})
			i += 2 + j
		case c == ' ' || c == '\t' || c == '\n' || c == '\r':
			j := i
			for j < len(q) && (q[j] == ' ' || q[j] == '\t' || q[j] == '\n' || q[j] == '\r') {
				j++
			}
			out = append(out, tok{tSpace, q[i:j]})
			i = j
		case c == '_' || c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c >= 0x80:
			j := i
			for j < len(q) && (q[j] == '_' || q[j] >= 'a' && q[j] <= 'z' || q[j] >= 'A' && q[j] <= 'Z' || q[j] >= '0' && q[j] <= '9' || q[j] >= 0x80 || q[j] == '.' && j > i && isNum(q[i:j])) {
				j++
			}
			out = append(out, tok{tWord, q[i:j]})
			i = j
		default:
			out = append(out, tok{tSym, q[i : i+1]})
			i++
		}
	}
	return out
}

func isNum(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return s != ""
}

var rwCache sync.Map // 原 SQL -> 翻译后（不含 INSERT OR REPLACE 的才缓存，那个要查主键）

func (c *wrapConn) rewrite(q string) (string, error) {
	if v, ok := rwCache.Load(q); ok {
		return v.(string), nil
	}
	out, cacheable := rewritePG(q, c.pkOf)
	if cacheable {
		rwCache.Store(q, out)
	}
	return out, nil
}

// rewritePG 翻译一段（可能多条语句的）SQL。
func rewritePG(q string, pkOf func(string) []string) (string, bool) {
	toks := lex(q)
	n := 0
	cacheable := true
	var stmts [][]tok
	cur := []tok{}
	for _, t := range toks {
		if t.k == tSym && t.s == "?" {
			n++
			t = tok{tSym, "$" + strconv.Itoa(n)}
		}
		cur = append(cur, t)
		if t.k == tSym && t.s == ";" {
			stmts = append(stmts, cur)
			cur = []tok{}
		}
	}
	stmts = append(stmts, cur)
	var b strings.Builder
	for _, st := range stmts {
		st, ok := rewriteStmt(st, pkOf)
		if !ok {
			cacheable = false
		}
		for _, t := range st {
			b.WriteString(t.s)
		}
	}
	return b.String(), cacheable
}

// words 返回语句里非空白、非注释的 token 下标。
func words(st []tok) []int {
	var idx []int
	for i, t := range st {
		if t.k != tSpace && t.k != tComment {
			idx = append(idx, i)
		}
	}
	return idx
}

func up(t tok) string {
	if t.k != tWord {
		return ""
	}
	return strings.ToUpper(t.s)
}

func rewriteStmt(st []tok, pkOf func(string) []string) ([]tok, bool) {
	w := words(st)
	at := func(i int) string {
		if i < 0 || i >= len(w) {
			return ""
		}
		return up(st[w[i]])
	}
	blank := func(i int) { st[w[i]] = tok{tSpace, ""} }
	isDDL := at(0) == "CREATE" || at(0) == "ALTER"
	for i := 0; i < len(w); i++ {
		switch at(i) {
		case "INTEGER":
			if isDDL && at(i+1) == "PRIMARY" && at(i+2) == "KEY" {
				st[w[i]].s = "BIGSERIAL"
				if at(i+3) == "AUTOINCREMENT" {
					blank(i + 3)
				}
			} else {
				st[w[i]].s = "BIGINT"
			}
		case "REAL":
			st[w[i]].s = "DOUBLE PRECISION"
		case "BLOB":
			st[w[i]].s = "BYTEA"
		case "AUTOINCREMENT":
			blank(i)
		case "WITHOUT":
			if at(i+1) == "ROWID" {
				blank(i)
				blank(i + 1)
			}
		case "COLLATE":
			if at(i+1) == "NOCASE" {
				blank(i)
				blank(i + 1)
			}
		case "ROWID":
			st[w[i]].s = "ctid"
		case "LIKE":
			st[w[i]].s = "ILIKE"
		}
	}
	// INSERT OR IGNORE / INSERT OR REPLACE
	if at(0) != "INSERT" || at(1) != "OR" {
		return st, true
	}
	mode := at(2)
	if mode != "IGNORE" && mode != "REPLACE" {
		return st, true
	}
	blank(1)
	blank(2)
	suffix := " ON CONFLICT DO NOTHING"
	cacheable := true
	if mode == "REPLACE" && at(3) == "INTO" && len(w) > 5 {
		table := strings.Trim(st[w[4]].s, `"`)
		var cols []string
		if st[w[5]].s == "(" {
			for j := 6; j < len(w) && st[w[j]].s != ")"; j++ {
				if t := st[w[j]]; t.k == tWord || t.k == tIdent {
					cols = append(cols, strings.Trim(t.s, `"`))
				}
			}
		}
		cacheable = false
		pk := pkOf(table)
		if len(pk) > 0 {
			isPK := map[string]bool{}
			for _, p := range pk {
				isPK[strings.ToLower(p)] = true
			}
			var set []string
			for _, c := range cols {
				if !isPK[strings.ToLower(c)] {
					set = append(set, c+"=EXCLUDED."+c)
				}
			}
			if len(set) > 0 {
				suffix = " ON CONFLICT (" + strings.Join(pk, ",") + ") DO UPDATE SET " + strings.Join(set, ",")
			}
		}
	}
	// 插到 RETURNING 或语句末尾（分号之前）
	pos := len(st)
	for i := len(w) - 1; i >= 0; i-- {
		if st[w[i]].s == ";" {
			pos = w[i]
		}
		if at(i) == "RETURNING" {
			pos = w[i]
			break
		}
	}
	out := append([]tok{}, st[:pos]...)
	out = append(out, tok{tSym, suffix + " "})
	out = append(out, st[pos:]...)
	return out, cacheable
}
