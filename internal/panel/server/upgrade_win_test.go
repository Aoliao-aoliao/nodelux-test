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
