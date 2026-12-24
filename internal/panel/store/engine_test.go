package store

import (
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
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
	// PostgreSQL 装成中文版时，报错只有错误码是一样的
	for code, want := range map[string]string{"28P01": "用户名或密码不对", "3D000": "数据库不存在", "53300": "连接数满了", "53100": "硬盘满了", "57P03": "断开了", "25006": "只读"} {
		err := fmt.Errorf("连不上：%w", &pgconn.PgError{Severity: "致命错误", Code: code, Message: "中文写的原因"})
		if got := friendlyPGErr(err).Error(); !strings.Contains(got, want) {
			t.Errorf("%s → %s", code, got)
		}
	}
	if got := friendlyPGErr(errors.New("错误: 对模式 public 权限不够 (SQLSTATE 42501)")).Error(); !strings.Contains(got, "OWNER TO") {
		t.Errorf("中文版没有建表权限 → %s", got)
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
		{"用了中文引号", `{"type": “postgresql”, "postgresql": {"host": "db"}}`, false},
		{"空文件", "", false},
		{"类型写错", `{"type": "postgres", "postgresql": {"host": "db"}}`, false},
		{"类型那一行被删了", `{"postgresql": {"host": "db"}}`, false},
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
		if err != nil && (!strings.Contains(err.Error(), "文件：") || !strings.Contains(err.Error(), dbConfName) || !strings.Contains(err.Error(), "改法：")) {
			t.Errorf("%s：没说清楚是哪个文件、怎么改：%v", c.name, err)
		}
		if _, e := os.Stat(filepath.Join(dir, "nodelux.db")); !c.ok && e == nil {
			t.Errorf("%s：不该新建 SQLite 数据库", c.name)
		}
	}
}

// 面板自己写的 database.json、以前手动改过也一直能用的写法，都不能拦。
func TestGoodDBConfig(t *testing.T) {
	dir := t.TempDir()
	if err := CheckDBConfig(dir); err != nil {
		t.Errorf("新装的没有这个文件：%v", err)
	}
	pg := PGConfig{Enabled: true, Host: "db", Port: 5433, Database: "nodelux", Username: "u", Password: "p\"\\/@#% 密码"}
	for _, c := range []DBConfig{
		{Type: KindSQLite},
		{Type: KindSQLite, PG: pg, LastSwitch: &SwitchRecord{Status: "失败", ErrorSummary: "连接超时"}},
		{Type: KindPG, PG: pg, LastSwitch: &SwitchRecord{Status: "成功", Rows: 9}},
	} {
		if err := SaveDBConfig(dir, c); err != nil {
			t.Fatal(err)
		}
		if err := CheckDBConfig(dir); err != nil || Mode(dir) != c.Type {
			t.Errorf("面板自己写的 %s：%v，读出来是 %s", c.Type, err, Mode(dir))
		}
	}
	for _, body := range []string{
		"\xef\xbb\xbf" + `{"type": "postgresql", "postgresql": {"host": "db", "port": 5432}}`,                    // Windows 编辑器加的 BOM
		`{"type": "postgresql", "postgresql": {"host": "db", "port": "5432", "database": "n", "username": "u"}}`, // 端口加了引号
		`{"type": "postgresql", "postgresql": {"host": "db"}, "备注": "机房 A"}`,                                     // 多写了一项
	} {
		if err := os.WriteFile(filepath.Join(dir, dbConfName), []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := CheckDBConfig(dir); err != nil || Mode(dir) != KindPG || LoadDBConfig(dir).PG.Port != 5432 {
			t.Errorf("以前能用的写法：%v", err)
		}
	}
}

// 提示要写出第几行；在容器里时写服务器上的位置，容器里的 /data 在服务器上找不到。
func TestBrokenDBConfigText(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, dbConfName)
	if err := os.WriteFile(p, []byte("{\n  \"type\": \"postgresql\",\n  \"postgresql\": {\n    \"host\": \"db\"\n    \"port\": 5432\n  }\n}\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	old := containerMarks
	defer func() { containerMarks = old }()
	containerMarks = nil
	if err := CheckDBConfig(dir); err == nil || !strings.Contains(err.Error(), "第 5 行") || !strings.Contains(err.Error(), p) {
		t.Errorf("直接装的：%v", err)
	}
	containerMarks = []string{p}
	if err := CheckDBConfig(dir); err == nil || !strings.Contains(err.Error(), "/opt/nodelux/data/database.json") || strings.Contains(err.Error(), dir) {
		t.Errorf("容器里：%v", err)
	}
}
