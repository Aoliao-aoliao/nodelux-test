// Package prober 执行面板下发的网络质量探测（TCP 端口 / Ping / HTTP）。
package prober

import (
	"context"
	"crypto/tls"
	"errors"
	"io"
	"math"
	"net"
	"net/http"
	"os"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"

	probing "github.com/prometheus-community/pro-bing"

	"nodelux/internal/protocol"
)

// Prober 按配置循环探测，每轮结束通过 report 回调上报。
type Prober struct {
	mu     sync.Mutex
	cfg    protocol.ProbeConfig
	wake   chan struct{}
	report func(protocol.ProbeReport)
}

func New(report func(protocol.ProbeReport)) *Prober {
	return &Prober{wake: make(chan struct{}, 1), report: report}
}

// SetConfig 更新任务（立即开始新一轮）。
func (p *Prober) SetConfig(c protocol.ProbeConfig) {
	p.mu.Lock()
	p.cfg = c
	p.mu.Unlock()
	select {
	case p.wake <- struct{}{}:
	default:
	}
}

// Run 一直运行到 ctx 结束。轮次按整分钟对齐，方便面板按分钟汇总。
func (p *Prober) Run(ctx context.Context) {
	for {
		p.mu.Lock()
		cfg := p.cfg
		p.mu.Unlock()
		interval := time.Duration(max(cfg.IntervalSec, 10)) * time.Second
		if len(cfg.Tasks) > 0 {
			round := time.Now()
			res := RunAll(ctx, cfg)
			if ctx.Err() != nil {
				return
			}
			p.report(protocol.ProbeReport{Round: round.Unix(), Results: res})
		}
		next := time.Now().Truncate(interval).Add(interval)
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Until(next)):
		case <-p.wake:
		}
	}
}

// RunAll 并发执行全部任务。
func RunAll(ctx context.Context, cfg protocol.ProbeConfig) []protocol.ProbeResult {
	conc := cfg.Concurrency
	if conc <= 0 {
		conc = 15
	}
	sem := make(chan struct{}, conc)
	out := make([]protocol.ProbeResult, len(cfg.Tasks))
	var wg sync.WaitGroup
	for i, t := range cfg.Tasks {
		wg.Add(1)
		go func(i int, t protocol.ProbeTask) {
			defer wg.Done()
			select {
			case sem <- struct{}{}:
			case <-ctx.Done():
				return
			}
			defer func() { <-sem }()
			out[i] = Run(ctx, t, cfg)
		}(i, t)
	}
	wg.Wait()
	return out
}

// Run 执行单个任务。
func Run(ctx context.Context, t protocol.ProbeTask, cfg protocol.ProbeConfig) protocol.ProbeResult {
	count := cfg.Count
	if count <= 0 {
		count = 8
	}
	timeout := time.Duration(max(cfg.TimeoutSec, 1)) * time.Second
	gap := time.Duration(max(cfg.GapMs, 0)) * time.Millisecond
	switch t.Type {
	case "tcping":
		return tcping(ctx, t, count, timeout, gap)
	case "ping":
		return icmpPing(ctx, t, count, timeout, gap)
	case "http":
		return httpProbe(ctx, t)
	}
	return protocol.ProbeResult{ID: t.ID, At: time.Now().Unix(), FailureKind: "unsupported", Error: "不支持的探测类型"}
}

func network(base, family string) string {
	switch family {
	case "ipv4":
		return base + "4"
	case "ipv6":
		return base + "6"
	}
	return base
}

// hasIPv6 本机有没有能出网的 IPv6：只问系统有没有路由，不发数据包，一分钟查一次。
func hasIPv6() bool {
	v6mu.Lock()
	defer v6mu.Unlock()
	if time.Since(v6at) > time.Minute {
		c, err := net.Dial("udp6", "[2606:4700:4700::1111]:53")
		if err == nil {
			_ = c.Close()
		}
		v6ok, v6at = err == nil, time.Now()
	}
	return v6ok
}

var (
	v6mu sync.Mutex
	v6at time.Time
	v6ok bool
)

// unresolved 没拿到可用地址时的结果。本机没有 IPv6 不算丢包：Sent 为 0，面板显示「不适用」。
func unresolved(id string, count int, kind, msg string) protocol.ProbeResult {
	if kind == "no_ipv6" {
		count = 0
	}
	return protocol.ProbeResult{ID: id, At: time.Now().Unix(), Sent: count, FailureKind: kind, Error: msg}
}

// resolve 先解析一次地址，后面几次探测都连同一个 IP（排除 DNS 耗时）。
func resolve(ctx context.Context, host, family string) (net.IP, string, string) {
	ip, kind, msg := lookup(ctx, host, family)
	if ip != nil && ip.To4() == nil && !hasIPv6() {
		return nil, "no_ipv6", "本机没有 IPv6"
	}
	return ip, kind, msg
}

func lookup(ctx context.Context, host, family string) (net.IP, string, string) {
	host = strings.Trim(host, "[]")
	if ip := net.ParseIP(host); ip != nil {
		if family == "ipv4" && ip.To4() == nil || family == "ipv6" && ip.To4() != nil {
			return nil, "family", "目标没有该类地址"
		}
		return ip, "", ""
	}
	rctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	ips, err := net.DefaultResolver.LookupIP(rctx, network("ip", family), host)
	if err != nil || len(ips) == 0 {
		if family != "auto" && family != "" { // 分清是域名解析不了，还是只缺这一类地址
			if all, e := net.DefaultResolver.LookupIP(rctx, "ip", host); e == nil && len(all) > 0 {
				return nil, "family", "目标没有该类地址"
			}
		}
		return nil, "dns", "域名解析失败"
	}
	for _, ip := range ips { // auto 优先 IPv4
		if ip.To4() != nil || family == "ipv6" {
			return ip, "", ""
		}
	}
	return ips[0], "", ""
}

func stats(id string, sent int, rtts []float64) protocol.ProbeResult {
	r := protocol.ProbeResult{ID: id, At: time.Now().Unix(), Sent: sent, Recv: len(rtts)}
	if len(rtts) == 0 {
		return r
	}
	sum, mn, mx := 0.0, math.Inf(1), 0.0
	for _, v := range rtts {
		sum += v
		mn = math.Min(mn, v)
		mx = math.Max(mx, v)
	}
	avg := math.Round(sum/float64(len(rtts))*100) / 100
	mn, mx = math.Round(mn*100)/100, math.Round(mx*100)/100
	r.Avg, r.Min, r.Max = &avg, &mn, &mx
	return r
}

func classify(err error) (string, string) {
	var ne net.Error
	switch {
	case errors.As(err, &ne) && ne.Timeout():
		return "timeout", "连接超时"
	case errors.Is(err, syscall.ECONNREFUSED), errors.Is(err, syscall.Errno(10061)): // 10061 是 Windows 的「拒绝连接」
		return "refused", "连接被拒绝"
	case errors.Is(err, syscall.ENETUNREACH), errors.Is(err, syscall.EHOSTUNREACH):
		return "unreachable", "网络不可达"
	}
	var de *net.DNSError
	if errors.As(err, &de) {
		return "dns", "域名解析失败"
	}
	return "error", "目标无响应"
}

func sleepCtx(ctx context.Context, d time.Duration) bool {
	if d <= 0 {
		return ctx.Err() == nil
	}
	select {
	case <-ctx.Done():
		return false
	case <-time.After(d):
		return true
	}
}

// resentMs 连接用了 1 秒以上，说明第一个包（或它的回应）丢了：系统等 1 秒没有回应会自动重发，靠重发的包才连上。
const resentMs = 1000

// Resent 一轮里哪几次是第一个包丢了、靠重发才连上的；没连上的用时传 -1。
// 每次都连上、又都在 1 秒以上的，是线路本来就这么慢，不算丢；次数太少分不出来，按丢包算。
func Resent(ms []float64) []bool {
	out, n := make([]bool, len(ms)), 0
	for i, v := range ms {
		if v >= resentMs {
			out[i] = true
			n++
		}
	}
	if n == len(ms) && n >= 4 {
		clear(out)
	}
	return out
}

func tcping(ctx context.Context, t protocol.ProbeTask, count int, timeout, gap time.Duration) protocol.ProbeResult {
	ip, kind, msg := resolve(ctx, t.Host, t.Family)
	if ip == nil {
		return unresolved(t.ID, count, kind, msg)
	}
	addr := net.JoinHostPort(ip.String(), itoa(t.Port))
	var ms []float64 // 每次的用时，没连上的是 -1
	var lastErr error
	for i := 0; i < count; i++ {
		if i > 0 && !sleepCtx(ctx, gap) {
			break
		}
		d := net.Dialer{Timeout: timeout}
		st := time.Now()
		c, err := d.DialContext(ctx, "tcp", addr)
		if err != nil {
			lastErr = err
			ms = append(ms, -1)
			continue
		}
		ms = append(ms, float64(time.Since(st).Microseconds())/1000)
		_ = c.Close()
	}
	var rtts []float64
	for i, resent := range Resent(ms) { // 靠重发才连上的算丢包，多等的那 1 秒也不能算进延迟
		if ms[i] >= 0 && !resent {
			rtts = append(rtts, ms[i])
		}
	}
	r := stats(t.ID, count, rtts)
	r.Address = ip.String()
	if len(rtts) == 0 {
		r.FailureKind, r.Error = "timeout", "连接超时"
		if lastErr != nil {
			r.FailureKind, r.Error = classify(lastErr)
		}
	}
	return r
}

func icmpPing(ctx context.Context, t protocol.ProbeTask, count int, timeout, gap time.Duration) protocol.ProbeResult {
	ip, kind, msg := resolve(ctx, t.Host, t.Family)
	if ip == nil {
		return unresolved(t.ID, count, kind, msg)
	}
	pg := probing.New(ip.String())
	pg.Count = count
	pg.Interval = max(gap, 100*time.Millisecond)
	pg.Timeout = time.Duration(count)*pg.Interval + timeout
	pg.SetPrivileged(os.Geteuid() == 0 || runtime.GOOS == "windows") // root 用原始套接字，否则用无特权 UDP ping；Windows 只支持前一种，且不需要管理员
	var rtts []float64
	pg.OnRecv = func(p *probing.Packet) { rtts = append(rtts, float64(p.Rtt.Microseconds())/1000) }
	if err := pg.RunWithContext(ctx); err != nil {
		return protocol.ProbeResult{ID: t.ID, At: time.Now().Unix(), Sent: count, FailureKind: "error", Error: "Ping 失败：" + err.Error(), Address: ip.String()}
	}
	r := stats(t.ID, count, rtts)
	r.Address = ip.String()
	if len(rtts) == 0 {
		r.FailureKind, r.Error = "timeout", "目标无响应"
	}
	return r
}

func httpProbe(ctx context.Context, t protocol.ProbeTask) protocol.ProbeResult {
	h := t.HTTP
	r := protocol.ProbeResult{ID: t.ID, At: time.Now().Unix(), Sent: 1}
	if h == nil || h.URL == "" {
		r.FailureKind, r.Error = "config", "缺少网址"
		return r
	}
	if t.Family == "ipv6" && !hasIPv6() {
		return unresolved(t.ID, 0, "no_ipv6", "本机没有 IPv6")
	}
	timeout := time.Duration(max(h.TimeoutSec, 1)) * time.Second
	var addr string
	dialer := &net.Dialer{Timeout: timeout}
	tr := &http.Transport{
		Proxy:             nil,
		DisableKeepAlives: true,
		TLSClientConfig:   &tls.Config{InsecureSkipVerify: h.TLSSkipVerify}, //nolint:gosec // 用户可选跳过证书校验
		DialContext: func(ctx context.Context, nw, a string) (net.Conn, error) {
			c, err := dialer.DialContext(ctx, network("tcp", t.Family), a)
			if err == nil {
				addr, _, _ = net.SplitHostPort(c.RemoteAddr().String())
			}
			return c, err
		},
	}
	cl := &http.Client{Transport: tr, Timeout: timeout}
	if !h.FollowRedirects {
		cl.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	}
	method := strings.ToUpper(h.Method)
	if method == "" {
		method = "GET"
	}
	var body io.Reader
	if h.Body != "" {
		body = strings.NewReader(h.Body)
	}
	req, err := http.NewRequestWithContext(ctx, method, h.URL, body)
	if err != nil {
		r.FailureKind, r.Error = "config", "网址无效"
		return r
	}
	req.Header.Set("User-Agent", "Nodelux-Agent/1.0")
	if h.Body != "" {
		if h.BodyType == "text" {
			req.Header.Set("Content-Type", "text/plain; charset=utf-8")
		} else {
			req.Header.Set("Content-Type", "application/json")
		}
	}
	for k, v := range h.Headers {
		if strings.EqualFold(k, "host") { // Host 不走普通请求头
			req.Host = v
			continue
		}
		req.Header.Set(k, v)
	}
	st := time.Now()
	resp, err := cl.Do(req)
	if err != nil {
		r.FailureKind, r.Error = classify(err)
		var ce *tls.CertificateVerificationError
		if errors.As(err, &ce) {
			r.FailureKind, r.Error = "tls", "证书校验失败"
		}
		return r
	}
	defer resp.Body.Close()
	data, readErr := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	ms := float64(time.Since(st).Microseconds()) / 1000
	ms = math.Round(ms*100) / 100
	r.StatusCode, r.Address = resp.StatusCode, addr
	okStatus := resp.StatusCode >= 200 && resp.StatusCode < 300
	if len(h.ExpectedStatus) > 0 {
		okStatus = false
		for _, c := range h.ExpectedStatus {
			if c == resp.StatusCode {
				okStatus = true
			}
		}
	}
	if !okStatus {
		r.FailureKind, r.Error = "status", "HTTP 状态码 "+itoa(resp.StatusCode)
		return r
	}
	if readErr != nil { // 状态码正常，但内容没传完
		var ne net.Error
		if errors.As(readErr, &ne) && ne.Timeout() {
			r.FailureKind, r.Error = "timeout", "网页内容传输超时"
		} else {
			r.FailureKind, r.Error = "error", "网页内容没有传完"
		}
		return r
	}
	switch h.AssertOperator {
	case "contains":
		if !strings.Contains(string(data), h.AssertValue) {
			r.FailureKind, r.Error = "assertion", "响应内容不包含指定文本"
			return r
		}
	case "not_contains":
		if strings.Contains(string(data), h.AssertValue) {
			r.FailureKind, r.Error = "assertion", "响应内容包含了不应出现的文本"
			return r
		}
	}
	r.Recv = 1
	r.Avg, r.Min, r.Max = &ms, &ms, &ms
	return r
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	neg := n < 0
	if neg {
		n = -n
	}
	var b [20]byte
	i := len(b)
	for n > 0 {
		i--
		b[i] = byte('0' + n%10)
		n /= 10
	}
	if neg {
		i--
		b[i] = '-'
	}
	return string(b[i:])
}
