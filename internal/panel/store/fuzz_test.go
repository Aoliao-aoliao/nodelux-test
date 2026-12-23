package store

import (
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
)

// 后台填的主机、用户名、密码拼成连接串以后，不能串到别的参数里去。
func FuzzPGDSN(f *testing.F) {
	f.Add("db.example", 5432, "nlx", "user", "pa:ss@/?#%")
	f.Add("::1", 1, "a?sslmode=disable", "u&x=1", "")
	f.Add("h/x", 65535, "d", "u@evil.example:1/", "\n")
	f.Fuzz(func(t *testing.T, host string, port int, db, user, pass string) {
		p := PGConfig{Host: host, Port: port, Database: db, Username: user, Password: pass}
		if p.Validate() != nil || strings.HasPrefix(db, "/") {
			return
		}
		c, err := pgx.ParseConfig(p.DSN())
		if err != nil {
			return
		}
		if c.User != user || c.Password != pass || c.Database != db || c.RuntimeParams["application_name"] != "nodelux" {
			t.Fatalf("连接串对不上：%+v → 用户 %q 密码 %q 库 %q", p, c.User, c.Password, c.Database)
		}
		if q, err := ParsePGURL(p.DSN()); err == nil && (q.Username != user || q.Password != pass || q.Database != db) {
			t.Fatalf("再解析回来对不上：%+v → %+v", p, q)
		}
	})
}
