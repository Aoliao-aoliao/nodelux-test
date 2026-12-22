package server

import (
	"testing"

	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

func TestReinstalledKeepsOtherMachines(t *testing.T) {
	s := testServer(t)
	s.agents = map[string]*agentConn{}
	add := func(sid, machine string) {
		if err := s.store.SaveServer(&store.Server{SID: sid, Name: sid, Status: 1, TrafficReset: 1, APIKey: "k-" + sid}); err != nil {
			t.Fatal(err)
		}
		if err := s.store.SetMachineID(sid, machineKey(machine)); err != nil {
			t.Fatal(err)
		}
	}
	online := func(sid, ip, host string) {
		ac := &agentConn{ip: ip}
		ac.hostname.Store(host)
		s.agents[sid] = ac
	}
	got := func(machine, host, ip string) string {
		if v := s.reinstalled(protocol.Hello{MachineID: machine, Hostname: host}, ip); v != nil {
			return v.SID
		}
		return ""
	}
	add("a", "m1")
	for _, c := range []struct {
		name, machine, host, ip, want string
		up                            bool
	}{
		{"没装过", "m2", "h", "1.1.1.1", "", false},
		{"没有机器 ID", "", "h", "1.1.1.1", "", false},
		{"重装时原探针已停", "m1", "h", "2.2.2.2", "a", false},
		{"原探针没停，同一台", "m1", "h", "1.1.1.1", "a", true},
		{"克隆机，地址不同", "m1", "h", "2.2.2.2", "", true},
		{"同一出口的另一个容器", "m1", "h2", "1.1.1.1", "", true},
	} {
		delete(s.agents, "a")
		if c.up {
			online("a", "1.1.1.1", "h")
		}
		if g := got(c.machine, c.host, c.ip); g != c.want {
			t.Errorf("%s：得到 %q，应为 %q", c.name, g, c.want)
		}
	}
	// 原节点离线时：主机名和公网地址都变了的是克隆机，只变一样的是重装
	add("c", "m3")
	if err := s.store.SetAgentInfo("c", "0.3.7", []byte(`{"hostname":"web-1"}`), "", ""); err != nil {
		t.Fatal(err)
	}
	nodeIPs.Lock()
	s.nodeIPLoad()
	nodeIPs.m["c"] = pubIP{V4: "1.1.1.1"}
	nodeIPs.Unlock()
	defer func() {
		nodeIPs.Lock()
		delete(nodeIPs.m, "c")
		nodeIPs.Unlock()
	}()
	for _, c := range [][3]string{{"web-1", "2.2.2.2", "c"}, {"web-2", "1.1.1.1", "c"}, {"web-2", "2.2.2.2", ""}} {
		if g := got("m3", c[0], c[1]); g != c[2] {
			t.Errorf("离线后 %s（%s）：得到 %q，应为 %q", c[0], c[1], g, c[2])
		}
	}
	add("b", "m1") // 克隆机自己重装：第一台在线，应找回第二台
	if g := got("m1", "h", "2.2.2.2"); g != "b" {
		t.Errorf("克隆机重装得到 %q，应为 b", g)
	}
}
