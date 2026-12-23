package tasks

import "testing"

// 路由检测收到的回包来自网络上的任何人：短的、乱的都不能让探针崩溃。
func FuzzInnerEcho(f *testing.F) {
	f.Add([]byte{0x45, 0, 0, 28, 0, 0, 0, 0, 1, 1, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 8, 0, 0, 0, 0x12, 0x34, 0, 7}, false)
	f.Add(make([]byte, 48), true)
	f.Add([]byte{0x4f}, false)
	f.Fuzz(func(t *testing.T, b []byte, v6 bool) {
		if id, seq, ok := innerEcho(b, v6); !ok && (id != 0 || seq != 0) {
			t.Fatalf("没认出来却返回了 %d %d", id, seq)
		}
	})
}
