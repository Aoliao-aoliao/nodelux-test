package server

import (
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
)

func TestLimiterConcurrent(t *testing.T) {
	var l limiter
	var n atomic.Int32
	var wg sync.WaitGroup
	for range 200 {
		wg.Go(func() {
			if l.take("1.2.3.4", loginMax) {
				n.Add(1)
			}
		})
	}
	wg.Wait()
	if n.Load() != loginMax || l.allow("1.2.3.4") {
		t.Fatalf("放行 %d 次", n.Load())
	}
	l.refund("1.2.3.4")
	if !l.allow("1.2.3.4") {
		t.Fatal("退回后应可用")
	}
}

func TestLimitKey(t *testing.T) {
	for in, want := range map[string]string{
		"1.2.3.4": "1.2.3.4", "::ffff:1.2.3.4": "1.2.3.4", "agent:1.2.3.4": "agent:1.2.3.4",
		"2001:db8:1:2:3::9": "2001:db8:1:2::/64", "pass:2001:db8:1:2:ffff::1": "pass:2001:db8:1:2::/64", twoFAKey: twoFAKey,
	} {
		if got := limitKey(in); got != want {
			t.Errorf("%s → %s，应为 %s", in, got, want)
		}
	}
}

func TestClientIP(t *testing.T) {
	for _, c := range []struct{ peer, xff, real, cf, want string }{
		{"8.8.8.8:1", "1.1.1.1", "1.1.1.1", "1.1.1.1", "8.8.8.8"},                  // 直连：不看任何头
		{"127.0.0.1:1", "6.6.6.6, 9.9.9.9", "9.9.9.9", "6.6.6.6", "9.9.9.9"},       // Nginx：伪造的都不认
		{"127.0.0.1:1", "9.9.9.9", "6.6.6.6", "", "9.9.9.9"},                       // Caddy：X-Real-IP 是伪造的
		{"127.0.0.1:1", "9.9.9.9, 172.68.1.1", "172.68.1.1", "9.9.9.9", "9.9.9.9"}, // Cloudflare → Nginx
		{"127.0.0.1:1", "6.6.6.6, 9.9.9.9, 127.0.0.1", "127.0.0.1", "9.9.9.9", "9.9.9.9"},
		{"172.18.0.1:1", "", "9.9.9.9", "6.6.6.6", "9.9.9.9"},
		{"127.0.0.1:1", "", "", "6.6.6.6", "127.0.0.1"},
		{"127.0.0.1:1", "192.168.1.5", "", "", "192.168.1.5"},
	} {
		r := httptest.NewRequest("GET", "/", nil)
		r.RemoteAddr = c.peer
		for k, v := range map[string]string{"X-Forwarded-For": c.xff, "X-Real-IP": c.real, "CF-Connecting-IP": c.cf} {
			if v != "" {
				r.Header.Set(k, v)
			}
		}
		if got := clientIP(r); got != c.want {
			t.Errorf("%+v → %s", c, got)
		}
	}
}

func TestSafeReturn(t *testing.T) {
	for in, want := range map[string]string{"/a?b=1": "/a?b=1", "//x.com": "/", "/\t/x.com": "/", "/\\x.com": "/", "https://x.com": "/"} {
		if got := safeReturn(in); got != want {
			t.Errorf("%q → %q", in, got)
		}
	}
}
