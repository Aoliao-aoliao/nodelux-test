package prober

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"

	"nodelux/internal/protocol"
)

func TestHTTPBody(t *testing.T) {
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/ok" {
			_, _ = w.Write([]byte("hello"))
			return
		}
		w.Header().Set("Content-Length", "1000")
		_, _ = w.Write([]byte("half"))
		if r.URL.Path == "/stall" {
			w.(http.Flusher).Flush()
			select {
			case <-r.Context().Done():
			case <-time.After(5 * time.Second):
			}
		}
	}))
	defer s.Close()
	for path, want := range map[string]string{"/ok": "", "/stall": "timeout", "/cut": "error"} {
		r := httpProbe(context.Background(), protocol.ProbeTask{HTTP: &protocol.HTTPProbe{URL: s.URL + path, TimeoutSec: 1}})
		if r.FailureKind != want || (r.Recv == 1) != (want == "") {
			t.Errorf("%s：%q %q 收到 %d", path, r.FailureKind, r.Error, r.Recv)
		}
	}
}

// HTTP 监控的各个选项：请求方法、请求头、请求内容、允许的状态码、内容检查、跳转、证书。
func TestHTTPOptions(t *testing.T) {
	h := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/to":
			http.Redirect(w, r, "/", http.StatusFound)
		case "/500":
			w.WriteHeader(500)
		default:
			b, _ := io.ReadAll(r.Body)
			fmt.Fprintf(w, "%s host=%s ct=%s x=%s body=%s", r.Method, r.Host, r.Header.Get("Content-Type"), r.Header.Get("X-Test"), b)
		}
	})
	s, tl := httptest.NewServer(h), httptest.NewTLSServer(h)
	defer s.Close()
	defer tl.Close()
	const has, not = "contains", "not_contains"
	for name, c := range map[string]struct {
		h    protocol.HTTPProbe
		want string
	}{
		"默认用 GET":        {protocol.HTTPProbe{URL: s.URL, AssertOperator: has, AssertValue: "GET host="}, ""},
		"小写的方法":          {protocol.HTTPProbe{URL: s.URL, Method: "post", AssertOperator: has, AssertValue: "POST host="}, ""},
		"请求内容默认是 JSON":   {protocol.HTTPProbe{URL: s.URL, Method: "POST", Body: `{"a":1}`, AssertOperator: has, AssertValue: `ct=application/json x= body={"a":1}`}, ""},
		"请求内容是文字":        {protocol.HTTPProbe{URL: s.URL, Method: "PUT", Body: "你好", BodyType: "text", AssertOperator: has, AssertValue: "ct=text/plain; charset=utf-8 x= body=你好"}, ""},
		"请求头，自己写的类型优先":   {protocol.HTTPProbe{URL: s.URL, Method: "POST", Body: "a=1", Headers: map[string]string{"X-Test": "v", "content-type": "application/x-www-form-urlencoded"}, AssertOperator: has, AssertValue: "ct=application/x-www-form-urlencoded x=v body=a=1"}, ""},
		"改 Host":         {protocol.HTTPProbe{URL: s.URL, Headers: map[string]string{"host": "a.example"}, AssertOperator: has, AssertValue: "host=a.example "}, ""},
		"内容里没有":          {protocol.HTTPProbe{URL: s.URL, AssertOperator: has, AssertValue: "没有这段"}, "assertion"},
		"不该出现的没出现":       {protocol.HTTPProbe{URL: s.URL, AssertOperator: not, AssertValue: "没有这段"}, ""},
		"不该出现的出现了":       {protocol.HTTPProbe{URL: s.URL, AssertOperator: not, AssertValue: "GET"}, "assertion"},
		"500 默认算失败":      {protocol.HTTPProbe{URL: s.URL + "/500"}, "status"},
		"写明 500 也算正常":    {protocol.HTTPProbe{URL: s.URL + "/500", ExpectedStatus: []int{200, 500}}, ""},
		"200 不在允许的状态码里":  {protocol.HTTPProbe{URL: s.URL, ExpectedStatus: []int{204}}, "status"},
		"跳转，不跟着走":        {protocol.HTTPProbe{URL: s.URL + "/to"}, "status"},
		"跳转，不跟着走但允许 302": {protocol.HTTPProbe{URL: s.URL + "/to", ExpectedStatus: []int{302}}, ""},
		"跳转，跟着走":         {protocol.HTTPProbe{URL: s.URL + "/to", FollowRedirects: true, AssertOperator: has, AssertValue: "GET host="}, ""},
		"证书不受信任":         {protocol.HTTPProbe{URL: tl.URL}, "tls"},
		"跳过证书校验":         {protocol.HTTPProbe{URL: tl.URL, TLSSkipVerify: true}, ""},
		"没人听的端口":         {protocol.HTTPProbe{URL: "http://127.0.0.1:1"}, "refused"},
		"网址写错":           {protocol.HTTPProbe{URL: "http://a b/"}, "config"},
		"没填网址":           {protocol.HTTPProbe{}, "config"},
	} {
		c.h.TimeoutSec = 5
		r := httpProbe(context.Background(), protocol.ProbeTask{ID: "x", HTTP: &c.h})
		if r.FailureKind != c.want || (r.Recv == 1) != (c.want == "") || (r.Avg != nil) != (c.want == "") || c.want != "" && r.Error == "" {
			t.Errorf("%s：%q %q 收到 %d", name, r.FailureKind, r.Error, r.Recv)
		}
	}
}

// 解析地址：分得清「域名解析不了」和「没有这一类地址」。
func TestLookup(t *testing.T) {
	for _, c := range []struct{ host, family, ip, kind string }{
		{"127.0.0.1", "auto", "127.0.0.1", ""}, {"127.0.0.1", "ipv6", "", "family"}, {"[::1]", "ipv6", "::1", ""}, {"::1", "ipv4", "", "family"},
		{"localhost", "auto", "127.0.0.1", ""}, {"localhost", "ipv4", "127.0.0.1", ""}, {"no-such-host.invalid", "ipv4", "", "dns"}, {"no-such-host.invalid", "", "", "dns"},
	} {
		ip, kind, msg := lookup(context.Background(), c.host, c.family)
		if kind != c.kind || (ip == nil) != (c.ip == "") || ip != nil && ip.String() != c.ip || kind != "" && msg == "" {
			t.Errorf("%s（%s）：%v %q %q", c.host, c.family, ip, kind, msg)
		}
	}
}

func TestResent(t *testing.T) {
	for _, c := range []struct {
		name string
		ms   []float64
		want []bool
	}{
		{"没丢", []float64{40, 753, 41}, []bool{false, false, false}},
		{"丢了一个", []float64{40, 1049, 41, 3044}, []bool{false, true, false, true}},
		{"有没连上的", []float64{-1, 1100, 1100, 1100}, []bool{false, true, true, true}},
		{"线路本来就要 1 秒多", []float64{1200, 1180, 1300, 1250}, []bool{false, false, false, false}},
		{"次数太少，按丢包算", []float64{1100}, []bool{true}},
		{"一次都没测", nil, nil},
	} {
		if got := Resent(c.ms); !slices.Equal(got, c.want) {
			t.Errorf("%s：%v，应该是 %v", c.name, got, c.want)
		}
	}
}
