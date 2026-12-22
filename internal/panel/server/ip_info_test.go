package server

import (
	"context"
	"testing"

	"nodelux/internal/panel/store"
)

// 内网、本机地址不能拿去查归属；IPv4 是内网时用 IPv6。
func TestPublicNodeIP(t *testing.T) {
	for _, c := range []struct{ host, v6, want string }{
		{"", "", ""}, {"127.0.0.1", "", ""}, {"192.168.1.5", "", ""}, {"100.64.0.3", "", ""}, {"1.1.1.1", "", "1.1.1.1"},
		{"10.0.0.2", "2606:4700::1111", "2606:4700::1111"}, {"[2606:4700::1111]", "", "2606:4700::1111"}, {"https://x/y", "", ""},
	} {
		if got := publicNodeIP(context.Background(), &store.Server{Host: c.host, IPv6: c.v6}); got != c.want {
			t.Errorf("%q %q -> %q，应为 %q", c.host, c.v6, got, c.want)
		}
	}
}
