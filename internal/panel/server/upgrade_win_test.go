package server

import (
	"testing"

	"nodelux/internal/panel/store"
)

func TestWinNeedsReinstall(t *testing.T) {
	for _, c := range []struct {
		os, ver string
		want    bool
	}{{"windows", "0.3.4", true}, {"windows", "0.3.5", false}, {"windows", "0.4.0", false}, {"linux", "0.3.0", false}} {
		v := &store.Server{AgentVersion: c.ver, HostInfo: []byte(`{"os":"` + c.os + `","arch":"amd64"}`)}
		if winNeedsReinstall(v) != c.want {
			t.Errorf("%s %s：应该是 %v", c.os, c.ver, c.want)
		}
	}
}

func TestAutoUpgradeQueue(t *testing.T) {
	if !claimUpgrade("q1") || !claimUpgrade("q2") {
		t.Fatal("第一次应该能排上")
	}
	if claimUpgrade("q1") {
		t.Fatal("已经在排队的节点又排了一次")
	}
	releaseUpgrade("q1", false) // 轮到时已经断线，没试
	if !claimUpgrade("q1") {
		t.Fatal("没试过的节点重新连上后应该能马上再排")
	}
	releaseUpgrade("q1", true)
	if claimUpgrade("q1") {
		t.Fatal("30 分钟内试过的不该再试")
	}
	if claimUpgrade("q2") {
		t.Fatal("q1 的结果不该影响还在排队的 q2")
	}
}
