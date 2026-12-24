package tasks

// 手动诊断：TCPing（连续建 TCP 连接测延迟）和 iperf3（调用节点上的 iperf3 测带宽）。

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net"
	"os/exec"
	"slices"
	"strconv"
	"strings"
	"time"

	"nodelux/internal/agent/prober"
)

type TCPingParams struct {
	Host    string `json:"host"`
	Port    int    `json:"port"`
	Count   int    `json:"count"`
	Timeout int    `json:"timeout"` // 秒
	Family  string `json:"family"`  // auto | ipv4 | ipv6 | dual
}

type tcpingRow struct {
	Seq     int     `json:"seq"`
	Success bool    `json:"success"`
	Time    float64 `json:"time"`                  // 往返时间；靠重发才连上的填 0，页面显示「--」
	Dial    float64 `json:"dial_time,omitempty"`   // 靠重发才连上的，一共用了多久
	Resent  int     `json:"syn_retrans,omitempty"` // 1 = 第一个包丢了，系统重发才连上
	Error   string  `json:"error,omitempty"`
}

func RunTCPing(ctx context.Context, p TCPingParams) (map[string]any, error) {
	if p.Count < 1 || p.Count > 100 || p.Port < 1 || p.Port > 65535 || p.Host == "" {
		return nil, errors.New("参数无效")
	}
	if p.Family != "dual" {
		t0 := time.Now()
		res, err := tcpingOnce(ctx, p)
		if res != nil {
			res["durationMs"] = time.Since(t0).Milliseconds()
		}
		return res, err
	}
	out := map[string]any{"dual": true}
	for _, fam := range []string{"ipv4", "ipv6"} { // 双栈：两种地址各测一遍，一边失败不影响另一边
		q := p
		q.Family = fam
		t0 := time.Now()
		side := map[string]any{}
		if res, err := tcpingOnce(ctx, q); err != nil {
			side["error"] = err.Error()
		} else {
			side["result"] = res
		}
		side["durationMs"] = time.Since(t0).Milliseconds()
		out[fam] = side
	}
	return out, nil
}

const tcpingGap = 500 * time.Millisecond

// tcpingOnce 先解析一次域名，再连续连同一个 IP：延迟里只有建连耗时。
func tcpingOnce(ctx context.Context, p TCPingParams) (map[string]any, error) {
	to := time.Duration(min(max(p.Timeout, 1), 10)) * time.Second
	t0 := time.Now()
	ip, err := resolveHost(ctx, p.Host, p.Family)
	if err != nil {
		return nil, err
	}
	resolveMs := float64(time.Since(t0).Microseconds()) / 1000
	fam := "ipv4"
	if ip.To4() == nil {
		fam = "ipv6"
	}
	addr := net.JoinHostPort(ip.String(), strconv.Itoa(p.Port))
	rows := []tcpingRow{}
	var d net.Dialer
	for i := 1; i <= p.Count; i++ {
		if ctx.Err() != nil {
			break
		}
		c, cancel := context.WithTimeout(ctx, to)
		t0 := time.Now()
		conn, err := d.DialContext(c, "tcp", addr)
		ms := float64(time.Since(t0).Microseconds()) / 1000
		cancel()
		row := tcpingRow{Seq: i}
		if err != nil {
			row.Error = err.Error()
		} else {
			conn.Close()
			row.Success, row.Time = true, ms
		}
		rows = append(rows, row)
		if i < p.Count {
			select {
			case <-ctx.Done():
			case <-time.After(tcpingGap):
			}
		}
	}
	out := map[string]any{"host": p.Host, "port": p.Port, "count": len(rows), "results": rows,
		"requested_family": cmp.Or(p.Family, "auto"), "family": fam, "address": ip.String(), "requested_count": p.Count, "partial": len(rows) < p.Count}
	if net.ParseIP(strings.Trim(p.Host, "[]")) == nil {
		out["resolve_ms"] = math.Round(resolveMs*10) / 10
	}
	tcpingStats(rows, out)
	return out, nil
}

// tcpingStats 标出靠重发才连上的几次，算出合计：延迟只算第一个包就通的，页面上的丢包 = 没连上的 + 靠重发才连上的。
func tcpingStats(rows []tcpingRow, out map[string]any) {
	ms := make([]float64, len(rows))
	for i, r := range rows {
		if ms[i] = -1; r.Success {
			ms[i] = r.Time
		}
	}
	okN, lost := 0, 0
	var rtts []float64
	var sum, dial, dialMax float64
	for i, resent := range prober.Resent(ms) {
		if ms[i] < 0 {
			continue
		}
		okN++
		dial, dialMax = dial+ms[i], max(dialMax, ms[i])
		if resent {
			lost++
			rows[i].Time, rows[i].Dial, rows[i].Resent = 0, ms[i], 1
			continue
		}
		rtts, sum = append(rtts, ms[i]), sum+ms[i]
	}
	out["successful"], out["success_rate"] = okN, 0.0
	out["avg_time"], out["min_time"], out["max_time"] = nil, nil, nil
	out["retrans_attempts"], out["retrans_total"], out["retrans_source"] = lost, lost, "heuristic"
	if len(rows) > 0 {
		out["success_rate"] = float64(okN) / float64(len(rows))
	}
	if okN > 0 {
		out["dial_avg_time"], out["dial_max_time"] = dial/float64(okN), dialMax
	}
	if len(rtts) > 0 {
		out["avg_time"], out["min_time"], out["max_time"] = sum/float64(len(rtts)), slices.Min(rtts), slices.Max(rtts)
	}
}

type IperfParams struct {
	Host     string `json:"host"`
	Port     int    `json:"port"`
	Time     int    `json:"time"` // 秒
	Parallel int    `json:"parallel"`
	Protocol string `json:"protocol"` // tcp | udp
	Reverse  bool   `json:"reverse"`
}

// iperf3 -J 输出里用到的字段
type iperfJSON struct {
	Intervals []struct {
		Sum struct {
			Start, End    float64
			Bytes         float64
			BitsPerSecond float64 `json:"bits_per_second"`
		} `json:"sum"`
	} `json:"intervals"`
	End struct {
		SumSent struct {
			Start, End    float64
			Bytes         float64
			BitsPerSecond float64 `json:"bits_per_second"`
			Retransmits   float64 `json:"retransmits"`
		} `json:"sum_sent"`
		SumReceived struct {
			Bytes         float64
			BitsPerSecond float64 `json:"bits_per_second"`
		} `json:"sum_received"`
		Sum struct { // UDP
			Start, End    float64
			Bytes         float64
			BitsPerSecond float64  `json:"bits_per_second"`
			LostPercent   *float64 `json:"lost_percent"`
		} `json:"sum"`
	} `json:"end"`
	Error string `json:"error"`
}

// cmdErr 命令失败的原因：优先用它自己写在标准错误里的第一行。
func cmdErr(err error) string {
	if err == nil {
		return ""
	}
	var ee *exec.ExitError
	if errors.As(err, &ee) {
		if l, _, _ := strings.Cut(strings.TrimSpace(string(ee.Stderr)), "\n"); l != "" {
			return l
		}
	}
	return err.Error()
}

func RunIperf(ctx context.Context, p IperfParams) (map[string]any, error) {
	bin, err := exec.LookPath("iperf3")
	if err != nil {
		return nil, errors.New("节点未安装 iperf3，请先在节点上安装（如 apt install iperf3）")
	}
	if p.Host == "" || strings.HasPrefix(p.Host, "-") || strings.ContainsAny(p.Host, " \t\r\n") || p.Port < 1 || p.Port > 65535 || p.Time < 1 || p.Time > 3600 || p.Parallel < 1 || p.Parallel > 10 {
		return nil, errors.New("参数无效")
	}
	args := []string{"-c", p.Host, "-p", strconv.Itoa(p.Port), "-t", strconv.Itoa(p.Time), "-P", strconv.Itoa(p.Parallel), "-J"}
	if p.Protocol == "udp" {
		args = append(args, "-u", "-b", "0")
	}
	if p.Reverse {
		args = append(args, "-R")
	}
	t0 := time.Now()
	out, runErr := exec.CommandContext(ctx, bin, append(args, "--connect-timeout", "10000")...).Output()
	if strings.Contains(cmdErr(runErr), "connect-timeout") { // 3.2 以前的版本（Ubuntu 18.04、CentOS 7 自带的）没有这个参数
		t0 = time.Now()
		out, runErr = exec.CommandContext(ctx, bin, args...).Output()
	}
	took := time.Since(t0).Milliseconds()
	var j iperfJSON
	if err := json.Unmarshal(out, &j); err != nil {
		if ctx.Err() != nil {
			return nil, errors.New("测试超时")
		}
		if runErr != nil {
			return nil, errors.New("iperf3 运行失败：" + cmdErr(runErr))
		}
		return nil, errors.New("无法解析 iperf3 输出")
	}
	if j.Error != "" {
		return nil, errors.New("iperf3：" + j.Error)
	}
	mbps := func(b float64) float64 { return b / 1e6 }
	iv := func(a, b float64) string { return fmt.Sprintf("%.2f-%.2f", a, b) }
	stats := []map[string]any{}
	for _, x := range j.Intervals {
		stats = append(stats, map[string]any{"interval": iv(x.Sum.Start, x.Sum.End), "bitrate": mbps(x.Sum.BitsPerSecond), "transfer": x.Sum.Bytes})
	}
	var total map[string]any
	if p.Protocol == "udp" {
		s := j.End.Sum
		bps, bytes := j.End.SumReceived.BitsPerSecond, j.End.SumReceived.Bytes // 新版 iperf3 会给出接收端实际收到的
		if bps == 0 {
			bps, bytes = s.BitsPerSecond, s.Bytes
			if s.LostPercent != nil {
				got := 1 - min(max(*s.LostPercent, 0), 100)/100
				bps, bytes = bps*got, bytes*got
			}
		}
		total = map[string]any{"interval": iv(s.Start, s.End), "bitrate": mbps(bps), "transfer": bytes}
		if s.LostPercent != nil {
			total["lossPct"] = *s.LostPercent
		}
	} else {
		s, rcv := j.End.SumSent, j.End.SumReceived
		bps, bytes := rcv.BitsPerSecond, rcv.Bytes
		if bps == 0 {
			bps, bytes = s.BitsPerSecond, s.Bytes
		}
		total = map[string]any{"interval": iv(s.Start, s.End), "bitrate": mbps(bps), "transfer": bytes, "retr": s.Retransmits}
	}
	return map[string]any{"success": len(stats) > 0, "total": total, "stats": stats, "host": p.Host, "port": p.Port, "protocol": p.Protocol, "durationMs": took}, nil
}
