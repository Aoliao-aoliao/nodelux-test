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
