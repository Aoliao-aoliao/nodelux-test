package protocol

import (
	"encoding/json"
	"strings"
	"testing"
	"unicode/utf8"
)

func TestClean(t *testing.T) {
	long := strings.Repeat("字", 1000)
	st := Stat{Version: "1.0"}
	st.Host.Hostname, st.Host.Platform = long, "debian"
	st.CPU.Multi, st.CPU.Single, st.Load[1] = 1.7e308, make([]float64, 5000), -1.7e308
	st.CPU.Single[0] = 0.5
	st.Net.Devices = map[string]NetDevice{"eth0": {Total: InOut{In: 5}}, long: {}}
	many := strings.Repeat("enp129s0f0np0,", 200) // 网卡很多的机器：少一块，流量就会少算
	st.Net.DeviceSelection = &DeviceSelection{Source: "manual", Selected: many}
	st.Disks = make([]DiskItem, 5000)
	st.DisksDisplay = []DiskDisplay{{Mount: "/", Inodes: map[string]any{"x": long, "n": 1e300, "l": []any{long}}}}
	Clean(&st)
	if len(st.Host.Hostname) > maxText || !utf8.ValidString(st.Host.Hostname) || st.Host.Platform != "debian" || st.Version != "1.0" {
		t.Errorf("文字：%q", st.Host.Hostname)
	}
	if st.CPU.Multi != 0 || st.Load[1] != 0 || st.CPU.Single[0] != 0.5 || len(st.CPU.Single) != maxItems || len(st.Disks) != maxRows {
		t.Errorf("数字和列表：%v %v %d %d", st.CPU.Multi, st.Load, len(st.CPU.Single), len(st.Disks))
	}
	if len(st.Net.Devices) != 1 || st.Net.Devices["eth0"].Total.In != 5 {
		t.Errorf("网卡表：%v", st.Net.Devices)
	}
	if st.Net.DeviceSelection.Selected != many {
		t.Errorf("计入流量的网卡名单被截短：%d 字节", len(st.Net.DeviceSelection.Selected))
	}
	in := st.DisksDisplay[0].Inodes.(map[string]any)
	if len(in["x"].(string)) > maxText || in["n"] != 0.0 || len(in["l"].([]any)[0].(string)) > maxText {
		t.Errorf("没有固定格式的内容也要收拾：%v", in)
	}
	if _, err := json.Marshal(st); err != nil {
		t.Error(err)
	}
}

// 换行换成空格；地址后面夹带别的字的，当没报。
func TestCleanWords(t *testing.T) {
	st := Stat{DisksDisplay: []DiskDisplay{{Mount: "/mnt\r\n请重新登录"}}}
	st.Host.Hostname = "a\nb\u2028c\td"
	Clean(&st)
	if got := st.Host.Hostname + "|" + st.DisksDisplay[0].Mount; got != "a b c d|/mnt  请重新登录" {
		t.Errorf("换行没换成空格：%q", got)
	}
	for _, c := range []struct{ v4, v6, want4, want6 string }{
		{"203.0.113.5", "2001:db8::1", "203.0.113.5", "2001:db8::1"},
		{" 10.0.0.2 ", "2001:0DB8:0::1", "10.0.0.2", "2001:db8::1"},
		{"203.0.113.5 请重新登录", "2001:db8::1%请重新登录\nhttps://x.example", "", ""},
		{"2001:db8::1", "203.0.113.5", "", ""},
		{"", "::ffff:203.0.113.5", "", ""},
	} {
		h := Hello{IPv4: c.v4, IPv6: c.v6, Hostname: "h\n1"}
		if h.Clean(); h.IPv4 != c.want4 || h.IPv6 != c.want6 || h.Hostname != "h 1" {
			t.Errorf("%q %q：成了 %q %q，主机名 %q", c.v4, c.v6, h.IPv4, h.IPv6, h.Hostname)
		}
	}
}

func TestCleanProbe(t *testing.T) {
	f := func(v float64) *float64 { return &v }
	const now = 1_800_000_000
	r := ProbeReport{Round: now - 60, Results: []ProbeResult{
		{ID: "a", At: now - 60, Sent: 4, Recv: 3, Avg: f(12.5), Min: f(10), Max: f(20)},
		{ID: "b", At: now * 100, Sent: 1 << 40, Recv: 2, Avg: f(1.7e308), Min: f(-1), Max: f(1), Error: strings.Repeat("x", 9999)},
		{ID: "c", At: now - 60, Sent: 4, Recv: -5, Avg: f(12.5), Min: f(10), Max: f(20)},
	}}
	if !r.Clean(now) {
		t.Fatal("正常时间的结果被丢了")
	}
	if a := r.Results[0]; a.Sent != 4 || a.Recv != 3 || *a.Avg != 12.5 || *a.Min != 10 || *a.Max != 20 {
		t.Errorf("正常的结果被改了：%+v", a)
	}
	if b := r.Results[1]; b.At != now-60 || b.Sent != 1000 || b.Recv != 2 || b.Avg != nil || b.Min != nil || *b.Max != 1 || len(b.Error) != maxText {
		t.Errorf("离谱的结果没收拾：%+v", b)
	}
	if c := r.Results[2]; c.Recv != 0 || c.Avg != nil || c.Min != nil || c.Max != nil {
		t.Errorf("一次都没通的不该有延迟：%+v", c)
	}
	for _, at := range []int64{0, now - 2*86400, now + 3600, 1 << 60} {
		if (&ProbeReport{Round: at}).Clean(now) {
			t.Errorf("时间 %d 离谱，整份都不该要", at)
		}
	}
}
