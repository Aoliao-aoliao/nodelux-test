package tasks

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// 旧版 iperf3 不认识 --connect-timeout：去掉再跑；别的失败要带上它自己写的原因。
func TestIperfOldVersion(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("用脚本冒充 iperf3")
	}
	fake := func(body string) {
		dir := t.TempDir()
		if err := os.WriteFile(filepath.Join(dir, "iperf3"), []byte("#!/bin/sh\n"+body), 0o755); err != nil {
			t.Fatal(err)
		}
		t.Setenv("PATH", dir+":/bin:/usr/bin")
	}
	p := IperfParams{Host: "127.0.0.1", Port: 5201, Time: 1, Parallel: 1, Protocol: "tcp"}
	fake(`case "$*" in *connect-timeout*) echo "iperf3: unrecognized option '--connect-timeout'" >&2; exit 1;; esac
echo '{"intervals":[{"sum":{"start":0,"end":1,"bytes":1000,"bits_per_second":8000000}}],"end":{"sum_sent":{"start":0,"end":1,"bytes":1000,"bits_per_second":8000000,"retransmits":2},"sum_received":{"bytes":1000,"bits_per_second":8000000}}}'
`)
	r, err := RunIperf(context.Background(), p)
	if err != nil || r["success"] != true || r["total"].(map[string]any)["bitrate"] != 8.0 {
		t.Fatalf("旧版应去掉参数再跑：%v %v", r, err)
	}
	fake("echo 'iperf3: 某个原因' >&2; echo usage >&2; exit 1\n")
	if _, err := RunIperf(context.Background(), p); err == nil || !strings.Contains(err.Error(), "某个原因") || strings.Contains(err.Error(), "usage") {
		t.Fatalf("失败要写明原因：%v", err)
	}
}

func TestTcpingStats(t *testing.T) {
	rows := []tcpingRow{{Seq: 1, Success: true, Time: 40}, {Seq: 2, Success: true, Time: 1042}, {Seq: 3, Error: "超时"}, {Seq: 4, Success: true, Time: 44}}
	out := map[string]any{}
	tcpingStats(rows, out)
	if out["successful"] != 3 || out["success_rate"] != 0.75 || out["retrans_attempts"] != 1 {
		t.Errorf("次数不对：%v", out)
	}
	if out["avg_time"] != 42.0 || out["min_time"] != 40.0 || out["max_time"] != 44.0 || out["dial_max_time"] != 1042.0 {
		t.Errorf("延迟里不能有多等的那 1 秒：%v", out)
	}
	if r := rows[1]; r.Time != 0 || r.Dial != 1042 || r.Resent != 1 || rows[0].Resent != 0 {
		t.Errorf("第 2 次应该标成重发：%+v", r)
	}
	tcpingStats([]tcpingRow{{Seq: 1, Success: true, Time: 1100}}, out)
	if out["avg_time"] != nil || out["retrans_attempts"] != 1 {
		t.Errorf("只连上重发的，没有延迟可写：%v", out)
	}
	tcpingStats(nil, out)
	if out["successful"] != 0 || out["success_rate"] != 0.0 {
		t.Errorf("一次都没测：%v", out)
	}
}
