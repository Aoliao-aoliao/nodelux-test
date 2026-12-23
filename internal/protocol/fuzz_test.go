package protocol

import (
	"encoding/json"
	"testing"
	"unicode/utf8"
)

// 任何内容收拾过以后都能转成 JSON，文字不超长；再收拾一遍不会又变。
func FuzzClean(f *testing.F) {
	f.Add([]byte(`{"cpu":{"multi":1.7e308,"single":[1e300]},"host":{"hostname":"x"},"net":{"devices":{"a":{}}},"disksDisplay":[{"inodes":{"a":[1e300,"b"]}}]}`))
	f.Add([]byte(`{"load":[1,2,3],"mem":{"virtual":{"usedPercent":-1e300}}}`))
	f.Fuzz(func(t *testing.T, raw []byte) {
		var st Stat
		if json.Unmarshal(raw, &st) != nil {
			return
		}
		Clean(&st)
		a, err := json.Marshal(st)
		if err != nil {
			t.Fatal(err)
		}
		if len(st.Host.Hostname) > maxText || !utf8.ValidString(st.Host.Hostname) || len(st.Disks) > maxRows {
			t.Fatalf("没收拾干净：%d %d", len(st.Host.Hostname), len(st.Disks))
		}
		Clean(&st)
		if b, _ := json.Marshal(st); string(a) != string(b) {
			t.Fatal("第二遍结果不一样")
		}
	})
}
