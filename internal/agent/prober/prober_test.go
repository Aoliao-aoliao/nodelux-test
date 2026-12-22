package prober

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"nodelux/internal/protocol"
)

func TestHTTPBody(t *testing.T) {
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/ok" {
			_, _ = w.Write([]byte("hello"))
			return
		}
		w.Header().Set("Content-Length", "1000")
		_, _ = w.Write([]byte("half"))
		if r.URL.Path == "/stall" {
			w.(http.Flusher).Flush()
			select {
			case <-r.Context().Done():
			case <-time.After(5 * time.Second):
			}
		}
	}))
	defer s.Close()
	for path, want := range map[string]string{"/ok": "", "/stall": "timeout", "/cut": "error"} {
		r := httpProbe(context.Background(), protocol.ProbeTask{HTTP: &protocol.HTTPProbe{URL: s.URL + path, TimeoutSec: 1}})
		if r.FailureKind != want || (r.Recv == 1) != (want == "") {
			t.Errorf("%s：%q %q 收到 %d", path, r.FailureKind, r.Error, r.Recv)
		}
	}
}
