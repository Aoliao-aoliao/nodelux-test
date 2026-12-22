package metrics

import (
	"testing"

	"nodelux/internal/protocol"
)

func TestTraffic(t *testing.T) {
	type dev = map[string]uint64
	mk := func(sel string, d dev) *protocol.Net {
		n := &protocol.Net{Devices: map[string]protocol.NetDevice{}, DeviceSelection: &protocol.DeviceSelection{Selected: sel}}
		for k, v := range d {
			n.Devices[k] = protocol.NetDevice{Total: protocol.InOut{In: v, Out: v * 2}}
		}
		return n
	}
	last := map[string]protocol.InOut{"eth0": {In: 1000, Out: 2000}, "eth1": {In: 500000, Out: 1000000}}
	for _, c := range []struct {
		name string
		cur  *protocol.Net
		want uint64
	}{
		{"正常增长", mk("eth0,eth1", dev{"eth0": 1100, "eth1": 500010}), 110},
		{"只留一块网卡：不能多出来", mk("eth1", dev{"eth0": 1100, "eth1": 500010}), 10},
		{"换成另一块网卡：不能多出来", mk("eth0", dev{"eth0": 1100, "eth1": 500010}), 100},
		{"新出现的网卡从现在起算", mk("eth0,ppp0", dev{"eth0": 1100, "ppp0": 99999}), 100},
		{"网卡消失", mk("eth0", dev{"eth0": 1100}), 100},
		{"计数器清零", mk("eth0", dev{"eth0": 30}), 30},
	} {
		n := &node{lastDevs: last, hasNet: true}
		if in, out := n.traffic(c.cur, 0); in != c.want || out != c.want*2 {
			t.Errorf("%s：入 %d 出 %d，应该是 %d / %d", c.name, in, out, c.want, c.want*2)
		}
	}
	n := &node{lastNet: protocol.InOut{In: 100, Out: 100}, hasNet: true} // 没有逐块网卡数据的
	if in, out := n.traffic(&protocol.Net{Total: protocol.InOut{In: 150, Out: 40}}, 0); in != 50 || out != 40 {
		t.Errorf("只有合计：%d %d", in, out)
	}
}
