package agentsig

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"testing"
)

func TestSignVerify(t *testing.T) {
	seed := make([]byte, ed25519.SeedSize)
	_, _ = rand.Read(seed)
	k := base64.StdEncoding.EncodeToString(seed)
	pub, err := PublicFromSeed(k)
	if err != nil {
		t.Fatal(err)
	}
	sum := "ab12"
	sig, err := Sign(k, "nodelux-agent-linux-amd64", sum)
	if err != nil {
		t.Fatal(err)
	}
	if err := Verify(pub, "nodelux-agent-linux-amd64", sum, sig); err != nil {
		t.Fatal("好签名验不过：", err)
	}
	if Verify(pub, "nodelux-agent-linux-amd64", "ab13", sig) == nil {
		t.Fatal("文件被改了还验过了")
	}
	if Verify(pub, "nodelux-agent-linux-arm64", sum, sig) == nil {
		t.Fatal("换了文件名还验过了")
	}
	other := make([]byte, ed25519.SeedSize)
	_, _ = rand.Read(other)
	ok2, _ := Sign(base64.StdEncoding.EncodeToString(other), "nodelux-agent-linux-amd64", sum)
	if Verify(pub, "nodelux-agent-linux-amd64", sum, ok2) == nil {
		t.Fatal("别的私钥签的也验过了")
	}
	if Verify("", "nodelux-agent-linux-amd64", sum, sig) == nil {
		t.Fatal("没有公钥也验过了")
	}
}
