package server

import (
	"context"
	"encoding/json"
	"strings"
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

// 没有公网 IP 的节点点「立即查询 IP 信息」：回的只是原因。
// 页面会在前面加上「更新 IP 信息失败：」，接口再带一遍就成了「更新 IP 信息失败：IP 信息更新失败：…」。
func TestIPRefreshReason(t *testing.T) {
	e := newSecEnv(t, "public")
	v, err := e.s.store.Server(secPub)
	mustDo(t, err)
	v.Host, v.IPv6 = "10.0.0.2", "" // 内网地址：不会真的联网去查
	mustDo(t, e.s.store.SaveServer(v))
	w := e.do("POST", "/api/servers/"+secPub+"/ip-location/refresh", "", e.asAdmin)
	var b struct{ ErrorCode, Message string }
	_ = json.Unmarshal(w.Body.Bytes(), &b)
	if w.Code != 424 || b.ErrorCode != "IP_INFO_FAILED" || b.Message != errNoPublicIP.Error() || strings.Contains(b.Message, "失败") {
		t.Errorf("%d %s", w.Code, w.Body.String())
	}
}
