package server

import (
	"net/netip"
	"strings"
	"sync"
	"testing"
	"time"

	"nodelux/internal/protocol"
)

func TestSecureApply(t *testing.T) {
	put := func(id, cred, val string) {
		secureMu.Lock()
		secureMap[id] = &secureEntry{ID: id, Cred: cred, Value: val, Filled: true, Expires: time.Now().Add(time.Minute)}
		secureMu.Unlock()
	}
	put("aa", "c1", "x{{secure:aa}}y") // 内容里带自己的代号：以前会死循环
	put("bb", "c2", "z")
	s := &Server{}
	got, used, err := s.secureApply("c1", "echo {{secure:aa}} end")
	if err != nil || got != "echo "+shQuote("x{{secure:aa}}y")+" end" || len(used) != 1 {
		t.Fatalf("%q %v %v", got, used, err)
	}
	if _, _, err := s.secureApply("c1", "echo {{secure:bb}}"); err == nil {
		t.Fatal("用到了别的客户端的安全输入")
	}
}

func TestMCPToolsConcurrent(t *testing.T) {
	var wg sync.WaitGroup
	for range 50 {
		wg.Go(func() { _ = append(mcpToolDefs(), mcpExtraTools...); _ = mcpToolTitle["run_command"] })
	}
	wg.Wait()
	if mcpToolTitle["delete_server"] != "删除节点" {
		t.Fatal("工具名称没建好")
	}
}

func TestCleanUnlock(t *testing.T) {
	out := cleanUnlock([]protocol.UnlockService{
		{ID: "ai:1", Name: strings.Repeat("a", 500), Status: "<b>", Group: "x", Region: "toolongregion"},
		{ID: "ai:1", Status: "unlocked"}, {ID: "evil", Status: "unlocked"},
	})
	if len(out) != 1 || out[0].Status != "unknown" || out[0].Group != "ai" || out[0].Region != "" || len(out[0].Name) > 70 {
		t.Fatalf("%+v", out)
	}
}

func TestBlockedAddr(t *testing.T) {
	for a, want := range map[string]bool{"127.0.0.1": true, "::ffff:10.0.0.1": true, "64:ff9b::7f00:1": true, "64:ff9b::a9fe:a9fe": true,
		"fd00::1": true, "1.1.1.1": false, "64:ff9b::101:101": false, "2606:4700::1111": false} {
		if blockedAddr(netip.MustParseAddr(a)) != want {
			t.Errorf("%s 应为 %v", a, want)
		}
	}
}
