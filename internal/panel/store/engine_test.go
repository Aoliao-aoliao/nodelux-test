package store

import (
	"errors"
	"net/url"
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
		"ERROR: permission denied for schema public (SQLSTATE 42501)":                           "OWNER TO",
		"ERROR: cannot execute CREATE TABLE in a read-only transaction (SQLSTATE 25006)":        "只读",
		`failed SASL auth: FATAL: password authentication failed for user "x" (SQLSTATE 28P01)`: "用户名或密码不对",
		"没见过的错误": "没见过的错误",
	} {
		if got := friendlyPGErr(errors.New(in)).Error(); !strings.Contains(got, want) {
			t.Errorf("%s → %s", in, got)
		}
	}
}
