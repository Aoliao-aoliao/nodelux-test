// Package tasks 探针执行面板下发的一次性任务：MTR 路由检测、流媒体解锁检测。
package tasks

import (
	"context"
	"encoding/binary"
	"errors"
	"math"
	"math/rand"
	"net"
	"os"
	"runtime"
	"slices"
	"sort"
	"sync"
	"time"

	"golang.org/x/net/icmp"
	"golang.org/x/net/ipv4"
	"golang.org/x/net/ipv6"

	"nodelux/internal/protocol"
)

var mtrSem = make(chan struct{}, 2) // 同时最多跑 2 个 MTR

type probeKey struct{ round, ttl int }

type reply struct {
	from    string
	rtt     float64
	isFinal bool // 目标本身的回应（Echo Reply 或目标发出的不可达）
	unreach bool // 中途的路由器说"不可达"：到这里就被拦下了，不算到达目标
}

func resolveHost(ctx context.Context, host, family string) (net.IP, error) {
	if ip := net.ParseIP(host); ip != nil {
		if family == "ipv4" && ip.To4() == nil || family == "ipv6" && ip.To4() != nil {
			return nil, errors.New("目标地址与指定的 IP 协议不符")
		}
		return ip, nil
	}
	ips, err := net.DefaultResolver.LookupIP(ctx, "ip", host)
	if err != nil || len(ips) == 0 {
		return nil, errors.New("域名解析失败")
	}
	for _, ip := range ips {
		v4 := ip.To4() != nil
		if family == "ipv6" && !v4 || family != "ipv6" && v4 {
			return ip, nil
		}
	}
	if family == "auto" || family == "" {
		return ips[0], nil
	}
	return nil, errors.New("目标没有 " + family + " 地址")
}

// innerEcho 从 TimeExceeded / 不可达报文里取出原始 Echo 的 ID 和序号。
func innerEcho(data []byte, v6 bool) (id, seq int, ok bool) {
	off := 0
	if v6 {
		off = 40
	} else {
		if len(data) < 20 {
			return 0, 0, false
		}
		off = int(data[0]&0x0f) * 4
	}
	if len(data) < off+8 {
		return 0, 0, false
	}
	return int(binary.BigEndian.Uint16(data[off+4:])), int(binary.BigEndian.Uint16(data[off+6:])), true
}

// lastHop 没到终点时显示到第几跳：被中途拦下的，到拦截的那一跳；否则到最后一个有回应的跳 + 1。
func lastHop(got map[probeKey]reply, maxHops int) int {
	normal, blocked := 0, 0
	for k, r := range got {
		if !r.unreach {
			normal = max(normal, k.ttl)
		}
	}
	for k, r := range got {
		if r.unreach && k.ttl > normal && (blocked == 0 || k.ttl < blocked) {
			blocked = k.ttl
		}
	}
	if blocked > 0 {
		return blocked
	}
	if normal > 0 {
		return min(normal+1, maxHops)
	}
	return 0
}

// RunMTR 逐跳发 ICMP Echo（递增 TTL），统计每跳丢包与延迟。需要 root。
func RunMTR(ctx context.Context, p protocol.MTRParams) (*protocol.MTRResult, error) {
	if runtime.GOOS == "windows" {
		return nil, errors.New("Windows 探针暂不支持路由检测")
	}
	if os.Geteuid() != 0 {
		return nil, errors.New("路由检测需要以 root 运行探针")
	}
	count := min(max(p.Count, 1), 30)
	maxHops := p.MaxHops
	if maxHops <= 0 || maxHops > 40 {
		maxHops = 30
	}
	dst, err := resolveHost(ctx, p.Host, p.Family)
	if err != nil {
		return nil, err
	}
	v6 := dst.To4() == nil
	network, listen, proto := "ip4:icmp", "0.0.0.0", 1
	if v6 {
		network, listen, proto = "ip6:ipv6-icmp", "::", 58
	}
	conn, err := icmp.ListenPacket(network, listen)
	if err != nil {
		return nil, errors.New("打开 ICMP 套接字失败：" + err.Error())
	}
	defer conn.Close()
	id := rand.Intn(0xffff)
	res := &protocol.MTRResult{Target: p.Host, Address: dst.String(), Family: map[bool]string{true: "ipv6", false: "ipv4"}[v6], Started: time.Now().Unix()}

	var mu sync.Mutex
	sentAt := map[probeKey]time.Time{}
	got := map[probeKey]reply{}
	done := make(chan struct{})
	go func() { // 收包
		defer close(done)
		buf := make([]byte, 1500)
		for {
			_ = conn.SetReadDeadline(time.Now().Add(500 * time.Millisecond))
			n, from, err := conn.ReadFrom(buf)
			if err != nil {
				if ne, ok := err.(net.Error); ok && ne.Timeout() {
					select {
					case <-ctx.Done():
						return
					default:
						if ctx.Err() != nil {
							return
						}
						continue
					}
				}
				return
			}
			now := time.Now()
			msg, err := icmp.ParseMessage(proto, buf[:n])
			if err != nil {
				continue
			}
			var rid, seq int
			final, unreach := false, false
			switch b := msg.Body.(type) {
			case *icmp.Echo:
				if msg.Type != ipv4.ICMPTypeEchoReply && msg.Type != ipv6.ICMPTypeEchoReply {
					continue
				}
				rid, seq, final = b.ID, b.Seq, true
			case *icmp.TimeExceeded:
				var ok bool
				if rid, seq, ok = innerEcho(b.Data, v6); !ok {
					continue
				}
			case *icmp.DstUnreach:
				var ok bool
				if rid, seq, ok = innerEcho(b.Data, v6); !ok {
					continue
				}
				unreach = true
			default:
				continue
			}
			if rid != id {
				continue
			}
			k := probeKey{seq >> 6, seq & 63}
			ip := from.String()
			if h, _, e := net.SplitHostPort(ip); e == nil {
				ip = h
			}
			mu.Lock()
			if t0, ok := sentAt[k]; ok {
				if _, dup := got[k]; !dup {
					final = final || ip == dst.String()
					got[k] = reply{ip, float64(now.Sub(t0).Microseconds()) / 1000, final, unreach && !final}
				}
			}
			mu.Unlock()
		}
	}()

	destTTL := 0
	for round := 0; round < count && ctx.Err() == nil; round++ {
		limit := maxHops
		if destTTL > 0 {
			limit = destTTL
		}
		for ttl := 1; ttl <= limit; ttl++ {
			if v6 {
				_ = conn.IPv6PacketConn().SetHopLimit(ttl)
			} else {
				_ = conn.IPv4PacketConn().SetTTL(ttl)
			}
			typ := icmp.Type(ipv4.ICMPTypeEcho)
			if v6 {
				typ = ipv6.ICMPTypeEchoRequest
			}
			b, _ := (&icmp.Message{Type: typ, Body: &icmp.Echo{ID: id, Seq: round<<6 | ttl, Data: []byte("nodelux-mtr")}}).Marshal(nil)
			mu.Lock()
			sentAt[probeKey{round, ttl}] = time.Now()
			mu.Unlock()
			_, _ = conn.WriteTo(b, &net.IPAddr{IP: dst})
			time.Sleep(4 * time.Millisecond)
		}
		select {
		case <-time.After(1500 * time.Millisecond):
		case <-ctx.Done():
		}
		if destTTL == 0 {
			mu.Lock()
			for ttl := 1; ttl <= maxHops; ttl++ {
				if r, ok := got[probeKey{round, ttl}]; ok && r.isFinal {
					destTTL = ttl
					break
				}
			}
			mu.Unlock()
		}
	}
	_ = conn.Close()
	<-done

	mu.Lock()
	defer mu.Unlock()
	last := destTTL
	if last == 0 {
		last = lastHop(got, maxHops)
	}
	res.Reached = destTTL > 0
	for ttl := 1; ttl <= last; ttl++ {
		h := protocol.MTRHop{Hop: ttl, Host: "*"}
		var rtts []float64
		votes := map[string]int{}
		var lastRTT *float64
		for round := 0; round < count; round++ {
			k := probeKey{round, ttl}
			if _, sent := sentAt[k]; !sent {
				continue
			}
			h.Sent++
			if r, ok := got[k]; ok {
				h.Recv++
				rtts = append(rtts, r.rtt)
				votes[r.from]++
				v := r.rtt
				lastRTT = &v
			}
		}
		if h.Sent == 0 {
			continue
		}
		best := 0
		for ip, n := range votes {
			if n > best {
				h.Host, best = ip, n
			}
		}
		h.Loss = math.Round(float64(h.Sent-h.Recv)/float64(h.Sent)*1000) / 10
		if len(rtts) > 0 {
			sort.Float64s(rtts)
			sum := 0.0
			for _, v := range rtts {
				sum += v
			}
			avg := sum / float64(len(rtts))
			sd := 0.0
			for _, v := range rtts {
				sd += (v - avg) * (v - avg)
			}
			sd = math.Sqrt(sd / float64(len(rtts)))
			r1 := func(v float64) *float64 { x := math.Round(v*100) / 100; return &x }
			h.Avg, h.Best, h.Worst, h.StdDev, h.Last = r1(avg), r1(rtts[0]), r1(rtts[len(rtts)-1]), r1(sd), r1(*lastRTT)
		}
		res.Hops = append(res.Hops, h)
	}
	res.Hops = cutHops(res.Hops, dst.String())
	res.Finished = time.Now().Unix()
	return res, nil
}

// cutHops 第一轮到目标的那个包丢了时，下一跳也会是目标：只留前一个，不然目标列两遍、跳数多一。
func cutHops(hops []protocol.MTRHop, dst string) []protocol.MTRHop {
	if i := slices.IndexFunc(hops, func(h protocol.MTRHop) bool { return h.Host == dst }); i >= 0 {
		return hops[:i+1]
	}
	return hops
}
