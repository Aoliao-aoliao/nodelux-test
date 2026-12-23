package store

import (
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// 连接时固定编码和引号规则：库的编码是 SQL_ASCII、账号改过默认值时也要能连。
func TestPGDSN(t *testing.T) {
	u, err := url.Parse(PGConfig{Host: "::1", Port: 5432, Database: "库 a", Username: "u@x", Password: "p:/?#%"}.DSN())
	if err != nil {
		t.Fatal(err)
	}
	pw, _ := u.User.Password()
	if q := u.Query(); q.Get("client_encoding") != "UTF8" || q.Get("standard_conforming_strings") != "on" || u.Host != "[::1]:5432" || u.Path != "/库 a" || u.User.Username() != "u@x" || pw != "p:/?#%" {
		t.Errorf("连接串：%s", u)
	}
}

func TestFriendlyPGErr(t *testing.T) {
	for in, want := range map[string]string{
		"ERROR: permission denied for schema public (SQLSTATE 42501)":                                            "OWNER TO",
		"ERROR: cannot execute CREATE TABLE in a read-only transaction (SQLSTATE 25006)":                         "只读",
		`failed SASL auth: FATAL: password authentication failed for user "x" (SQLSTATE 28P01)`:                  "用户名或密码不对",
		`FATAL: too many connections for role "x" (SQLSTATE 53300)`:                                              "连接数满了",
		"FATAL: remaining connection slots are reserved for roles with the SUPERUSER attribute (SQLSTATE 53300)": "连接数满了",
		`ERROR: could not extend file "base/1/2": No space left on device (SQLSTATE 53100)`:                      "硬盘满了",
		"FATAL: terminating connection due to administrator command (SQLSTATE 57P01)":                            "断开了",
		"read tcp 127.0.0.1:40848->127.0.0.1:5432: read: connection timed out":                                   "断开了",
		"unexpected EOF": "断开了",
		"failed to connect to `user=x database=x`: 192.0.2.1:5432 (192.0.2.1): dial error: dial tcp 192.0.2.1:5432: i/o timeout": "连接超时",
		"没见过的错误": "没见过的错误",
	} {
		if got := friendlyPGErr(errors.New(in)).Error(); !strings.Contains(got, want) {
			t.Errorf("%s → %s", in, got)
		}
	}
}

// DATABASE_URL 的密码里有没转义的符号时，要说是它写得不对，不能说没填主机地址。
func TestBrokenDatabaseURL(t *testing.T) {
	t.Setenv("DB_TYPE", "postgresql")
	t.Setenv("DATABASE_URL", "postgresql://u:50%off@db:5432/nodelux")
	if _, err := Open(t.TempDir()); err == nil || !strings.Contains(err.Error(), "DATABASE_URL") {
		t.Errorf("err=%v", err)
	}
}

// 手动改 database.json 写错一个符号、或者读不了时不能启动：悄悄换回 SQLite 的话，看到的是切换以前的旧数据，新数据也会写错地方。
func TestBrokenDBConfig(t *testing.T) {
	for _, c := range []struct {
		name, body string
		ok         bool
	}{
		{"少一个引号", `{"type": "postgresql", "postgresql": {"host": "db", "password": "abc}}`, false},
		{"多一个逗号", "{\n  \"type\": \"postgresql\",\n  \"postgresql\": {\"host\": \"db\",}\n}", false},
		{"空文件", "", false},
		{"本来就用 SQLite", `{"type": "sqlite", "postgresql": {"host": ""},}`, true},
	} {
		dir := t.TempDir()
		if err := os.WriteFile(filepath.Join(dir, dbConfName), []byte(c.body), 0o600); err != nil {
			t.Fatal(err)
		}
		s, err := Open(dir)
		if err == nil {
			s.DB.Close()
		}
		if (err == nil) != c.ok {
			t.Errorf("%s：err=%v", c.name, err)
		}
		if err != nil && !strings.Contains(err.Error(), dbConfName) {
			t.Errorf("%s：没说是哪个文件的问题：%v", c.name, err)
		}
		if _, e := os.Stat(filepath.Join(dir, "nodelux.db")); !c.ok && e == nil {
			t.Errorf("%s：不该新建 SQLite 数据库", c.name)
		}
	}
}
