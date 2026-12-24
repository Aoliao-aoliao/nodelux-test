package tasks

import (
	"testing"

	"nodelux/internal/protocol"
)

func TestLastHop(t *testing.T) {
	r, x := reply{from: "r"}, reply{from: "x", unreach: true}
	for _, c := range []struct {
		name string
		got  map[probeKey]reply
		want int
	}{
		{"全无回应", nil, 0},
		{"后面都没回应", map[probeKey]reply{{0, 1}: r, {0, 3}: r}, 4},
		{"第 4 跳被拦下", map[probeKey]reply{{0, 1}: r, {0, 3}: r, {0, 4}: x, {0, 5}: x, {1, 9}: x}, 4},
		{"偶尔一次不可达，后面还通", map[probeKey]reply{{0, 2}: x, {1, 2}: r, {0, 6}: r}, 7},
		{"最多到上限", map[probeKey]reply{{0, 30}: r}, 30},
	} {
		if g := lastHop(c.got, 30); g != c.want {
			t.Errorf("%s：%d，应该是 %d", c.name, g, c.want)
		}
	}
}

func TestCutHops(t *testing.T) {
	hops := func(ips ...string) (out []protocol.MTRHop) {
		for i, ip := range ips {
			out = append(out, protocol.MTRHop{Hop: i + 1, Host: ip})
		}
		return
	}
	for _, c := range []struct {
		hops []protocol.MTRHop
		want int
	}{
		{hops("a", "*", "dst", "dst"), 3},
		{hops("a", "dst"), 2},
		{hops("a", "b", "*"), 3},
		{nil, 0},
	} {
		if got := cutHops(c.hops, "dst"); len(got) != c.want {
			t.Errorf("%v：剩 %d 跳，应该是 %d", c.hops, len(got), c.want)
		}
	}
}
