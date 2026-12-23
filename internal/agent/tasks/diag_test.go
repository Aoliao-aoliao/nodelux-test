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
