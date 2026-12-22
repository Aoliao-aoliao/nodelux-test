package store

import (
	"crypto/sha256"
	"encoding/hex"
	"strings"
	"testing"
)

// 用户的库里按序号记着升级到第几步：已经发布过的步骤不能改、不能删，新的只能加在最后，插在中间会让老用户升级后起不来。
func TestMigrationsOnlyAppended(t *testing.T) {
	const released, want = 24, "bf8b5d81f4e4bb99" // v0.1.2 发布时的步骤
	h := sha256.Sum256([]byte(strings.Join(migrations[:released], "\n")))
	if got := hex.EncodeToString(h[:8]); got != want {
		t.Fatalf("已经发布过的升级步骤被改动了（%s）：新步骤只能加在最后", got)
	}
}
