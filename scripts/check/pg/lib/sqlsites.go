//go:build ignore

// 静态列出代码里所有执行 SQL 的地方和 SQL 文字，再和测试版面板记下的执行记录比对，
// 列出从来没有在 PostgreSQL 上执行过的，以及执行报过错、读出来类型对不上的。
//
//	go run scripts/check/pg/lib/sqlsites.go <仓库目录> <执行记录目录>
package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

type site struct {
	file, fn, text string
	from, to       int
	hit            bool
}

type rec struct {
	K, DB, Site, Fn, Q, Q2, Err, Type, Suite string
	Args                                     []string
	I, Ms                                    int
}

var (
	methods = map[string]bool{"Exec": true, "Query": true, "QueryRow": true, "ExecContext": true, "QueryContext": true, "QueryRowContext": true, "Prepare": true}
	verb    = regexp.MustCompile(`(?is)^\s*(SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|WITH|VACUUM|PRAGMA|SHOW)\s`)
	space   = regexp.MustCompile(`\s+`)
)

func norm(s string) string { return strings.TrimSpace(space.ReplaceAllString(s, " ")) }

// lits 表达式里出现的全部字符串
func lits(e ast.Node) (out []string) {
	ast.Inspect(e, func(n ast.Node) bool {
		if b, ok := n.(*ast.BasicLit); ok && b.Kind == token.STRING {
			if s, err := strconv.Unquote(b.Value); err == nil {
				out = append(out, s)
			}
		}
		return true
	})
	return
}

func main() {
	root, dir := os.Args[1], os.Args[2]
	var sites []*site
	type lit struct {
		pos, text string
		hit       bool
	}
	var texts []*lit
	fset := token.NewFileSet()
	for _, top := range []string{"internal/panel", "cmd/panel"} {
		_ = filepath.WalkDir(filepath.Join(root, top), func(p string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() || !strings.HasSuffix(p, ".go") || strings.HasSuffix(p, "_test.go") {
				return nil
			}
			rel, _ := filepath.Rel(root, p)
			rel = filepath.ToSlash(rel)
			if strings.HasSuffix(rel, "store/driver.go") || strings.HasSuffix(rel, "store/rewrite.go") {
				return nil
			}
			f, err := parser.ParseFile(fset, p, nil, 0)
			if err != nil {
				fmt.Println("解析失败", rel, err)
				return nil
			}
			fn := ""
			ast.Inspect(f, func(n ast.Node) bool {
				switch x := n.(type) {
				case *ast.FuncDecl:
					fn = x.Name.Name
				case *ast.BasicLit:
					if x.Kind == token.STRING {
						if s, err := strconv.Unquote(x.Value); err == nil && verb.MatchString(s) {
							texts = append(texts, &lit{pos: fmt.Sprintf("%s:%d", rel, fset.Position(x.Pos()).Line), text: norm(s)})
						}
					}
				case *ast.CallExpr:
					sel, ok := x.Fun.(*ast.SelectorExpr)
					if !ok || !methods[sel.Sel.Name] || len(x.Args) == 0 {
						return true
					}
					if in, ok := sel.X.(*ast.SelectorExpr); ok && in.Sel.Name == "URL" {
						return true
					}
					sites = append(sites, &site{file: rel, fn: fn, from: fset.Position(x.Pos()).Line, to: fset.Position(x.End()).Line,
						text: norm(strings.Join(lits(x), " … "))})
				}
				return true
			})
			return nil
		})
	}
	var bad []rec
	ran := map[string]bool{}
	liteOnly := map[string]bool{}
	files, _ := filepath.Glob(filepath.Join(dir, "**", "*.jsonl"))
	_ = filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err == nil && strings.HasSuffix(p, ".jsonl") {
			files = append(files, p)
		}
		return nil
	})
	seenFile := map[string]bool{}
	for _, p := range files {
		if seenFile[p] {
			continue
		}
		seenFile[p] = true
		f, err := os.Open(p)
		if err != nil {
			continue
		}
		rel, _ := filepath.Rel(dir, p)
		sc := bufio.NewScanner(f)
		sc.Buffer(make([]byte, 1<<20), 1<<26)
		for sc.Scan() {
			var r rec
			if json.Unmarshal(sc.Bytes(), &r) != nil {
				continue
			}
			r.Suite = filepath.ToSlash(filepath.Dir(rel))
			switch r.K {
			case "sql":
				if r.DB == "pg" {
					ran[norm(r.Q)] = true
					i := strings.LastIndexByte(r.Site, ':')
					ln, _ := strconv.Atoi(r.Site[i+1:])
					for _, s := range sites {
						if s.file == r.Site[:i] && ln >= s.from && ln <= s.to {
							s.hit = true
						}
					}
				} else {
					liteOnly[r.Site] = true
				}
			case "err", "scan", "arg", "slow":
				bad = append(bad, r)
			}
		}
		f.Close()
	}
	var all strings.Builder
	for q := range ran {
		all.WriteString(q)
		all.WriteByte('\n')
	}
	joined := all.String()
	for _, t := range texts {
		t.hit = strings.Contains(joined, t.text)
	}
	n := 0
	fmt.Printf("## 执行 SQL 的地方共 %d 处，没有在 PostgreSQL 上执行过的：\n", len(sites))
	sort.Slice(sites, func(i, j int) bool {
		return sites[i].file < sites[j].file || sites[i].file == sites[j].file && sites[i].from < sites[j].from
	})
	for _, s := range sites {
		if !s.hit {
			n++
			t := s.text
			if len(t) > 170 {
				t = t[:170] + "…"
			}
			fmt.Printf("  %s:%d (%s) %s\n", s.file, s.from, s.fn, t)
		}
	}
	fmt.Printf("  合计 %d 处\n\n", n)
	n = 0
	fmt.Printf("## SQL 文字共 %d 段，没有在 PostgreSQL 上出现过的：\n", len(texts))
	for _, t := range texts {
		if !t.hit {
			n++
			s := t.text
			if len(s) > 170 {
				s = s[:170] + "…"
			}
			fmt.Printf("  %s %s\n", t.pos, s)
		}
	}
	fmt.Printf("  合计 %d 段\n\n", n)
	for _, k := range []struct{ k, title string }{{"err", "执行报错"}, {"scan", "读出来的类型对不上"}, {"arg", "参数类型不常见"}, {"slow", "超过 1 秒"}} {
		m := map[string][]rec{}
		var keys []string
		for _, r := range bad {
			if r.K != k.k {
				continue
			}
			key := r.DB + " " + r.Site + " " + r.Err + r.Type
			if m[key] == nil {
				keys = append(keys, key)
			}
			m[key] = append(m[key], r)
		}
		sort.Strings(keys)
		fmt.Printf("## %s：%d 种\n", k.title, len(keys))
		for _, key := range keys {
			r := m[key][0]
			su := map[string]bool{}
			for _, x := range m[key] {
				su[x.Suite] = true
			}
			var names []string
			for s := range su {
				names = append(names, s)
			}
			sort.Strings(names)
			if len(names) > 4 {
				names = append(names[:4], "…")
			}
			fmt.Printf("  [%s] %s %s%s %s\n      SQL: %s\n      参数: %.200v\n      出现在: %s\n", r.DB, r.Site, r.Err, r.Type, map[bool]string{true: fmt.Sprint(r.Ms, " ms")}[r.Ms > 0], norm(r.Q), r.Args, strings.Join(names, " "))
		}
		fmt.Println()
	}
}
