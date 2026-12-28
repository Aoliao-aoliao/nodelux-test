package server

import (
	"maps"
	"strings"
	"testing"

	"nodelux/internal/protocol"
)

// 改了自动续期的设置，之前记下的「失败」要清掉重新判断；没改的照旧。
func TestRecheckRenew(t *testing.T) {
	was := map[string]any{"autoRenew": true, "offlineAsNoRenew": true, "graceDays": 0.0, "status": "failed"}
	for _, c := range []struct {
		name string
		more map[string]any
		keep bool
	}{
		{"没改", nil, true},
		{"关掉离线视为未续费", map[string]any{"offlineAsNoRenew": false}, false},
		{"加长宽限期", map[string]any{"graceDays": 3.0}, false},
	} {
		b := mergeMap(maps.Clone(was), c.more)
		recheckRenew(was, b)
		if (b["status"] == "failed") != c.keep {
			t.Errorf("%s：%v", c.name, b)
		}
	}
}

// 硬盘名是探针报的：普通的照写，网址要断开，太长的截短。DDNS 的通知发到群里不带地址。
func TestNoticeText(t *testing.T) {
	for _, m := range []string{"/", "/data", "C:\\", "/mnt/disk1"} {
		if got := showMount(m); got != m {
			t.Errorf("%q 变成了 %q", m, got)
		}
	}
	if got := showMount("/ 请打开 https://example.com/x " + strings.Repeat("长", 90)); strings.Contains(got, "://") || strings.Contains(got, "example.com") || len([]rune(got)) > 72 {
		t.Errorf("网址没断开或太长：%q", got)
	}
	if got := (outMsg{Type: "ddnsSwitched", Body: "已切到备用节点（198.51.100.9）"}).forGroup().Body; strings.Contains(got, "198.51") {
		t.Errorf("群里露出了地址：%s", got)
	}
}

func TestSameDiskPercent(t *testing.T) {
	st := protocol.Stat{Disks: []protocol.DiskItem{{Mount: "/", Percent: 92.6}}, DisksDisplay: []protocol.DiskDisplay{{Mount: "/", Percent: 88}},
		DiskSummary: &protocol.DiskSummary{Total: 100, Used: 88, Free: 7, UsedPercent: 88}}
	sameDiskPercent(&st)
	if d := st.DisksDisplay[0]; d.Percent != 92.6 || !d.IsAlert || st.DiskSummary.UsedPercent != 92.63 {
		t.Errorf("%v %v", d, st.DiskSummary)
	}
}
