package hub

import (
	"bytes"
	"compress/zlib"
	"io"
	"testing"
)

// 同一帧所有页面共用一份：只压缩一次，访客拿不到管理员的内容
func TestBroadcastShared(t *testing.T) {
	h := New()
	a, b, adm := h.Subscribe(false), h.Subscribe(false), h.Subscribe(true)
	h.Broadcast([]byte("public"), []byte("admin"))
	fa, fb, fm := <-a.C, <-b.C, <-adm.C
	if fa != fb || &fa.Deflated()[0] != &fb.Deflated()[0] {
		t.Error("两个访客应该共用同一份压缩好的数据")
	}
	if string(fa.Raw) != "public" || string(fm.Raw) != "admin" {
		t.Errorf("内容不对：%s / %s", fa.Raw, fm.Raw)
	}
	r, err := zlib.NewReader(bytes.NewReader(fa.Deflated()))
	if err != nil {
		t.Fatal(err)
	}
	if got, _ := io.ReadAll(r); string(got) != "public" {
		t.Errorf("解压后是 %q", got)
	}
	h.Broadcast([]byte("x"), nil)
	if len(a.C) != 1 || len(adm.C) != 0 {
		t.Error("没有管理员的帧时不该推给管理员")
	}
}
