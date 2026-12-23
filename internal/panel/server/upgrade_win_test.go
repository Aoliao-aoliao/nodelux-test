package server

import (
	"context"
	"errors"
	"strings"
	"testing"

	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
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

// 开了自动升级却还是旧版本：编辑页要说得出为什么。
func TestAutoUpNote(t *testing.T) {
	s := testServer(t)
	s.agents = map[string]*agentConn{}
	const sid = "auto-note"
	node := func(ver, goos, feats string) *store.Server {
		return &store.Server{SID: sid, Status: 1, AgentVersion: ver, HostInfo: []byte(`{"os":"` + goos + `","features":[` + feats + `]}`)}
	}
	see := func(name string, v *store.Server, want string, bad bool) {
		t.Helper()
		if n, b := s.autoUpNote(v); !strings.Contains(n, want) || (want == "") != (n == "") || b != bad {
			t.Errorf("%s：%q %v", name, n, b)
		}
	}
	v := node("0.3.6", "linux", `"upgrade"`)
	see("没开自动升级", v, "", false)
	if err := s.store.SetSetting("agents.strategy", agentStrategy{ReportInterval: 2, AutoUpgradeEnabled: true}); err != nil {
		t.Fatal(err)
	}
	see("离线", v, "连上后自动升级", true)
	s.setAgent(sid, &agentConn{})
	see("刚打开，还没轮到", v, "一小时内自动升级", false)
	see("不支持在线升级的旧版本", node("0.2.9", "linux", ""), "重新运行一次安装命令", true)
	see("旧的 Windows 探针", node("0.3.4", "windows", `"upgrade"`), "那台 Windows", true)
	claimUpgrade(sid)
	see("排队中", v, "正在自动升级", false)
	releaseUpgrade(sid, true)
	noteAutoUp(sid, "0.3.6", errors.New("下载失败"))
	see("没成功", v, "下载失败", true)
	noteAutoUp(sid, "0.3.6", context.DeadlineExceeded)
	see("没等到结果", v, "没有收到结果", true)
	noteAutoUp(sid, "0.3.6", nil)
	see("装好了还没重启", v, "等 Agent 重启", false)
	see("升好了", node(protocol.Version, "linux", `"upgrade"`), "从 v0.3.6 升到", false)
}
