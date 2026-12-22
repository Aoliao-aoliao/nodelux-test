// Package agentsig 探针官方签名：发版时用 Ed25519 私钥给每个探针安装包签名，
// 探针升级前用内置公钥验签，面板被黑也推不了假探针。
//
// 签名内容 = "nodelux-agent-sig-v1\n" + 文件名 + "\n" + 文件 SHA256（小写十六进制）。
// 签名文件 = 安装包同目录的 <文件名>.sig，内容是 base64 编码的 64 字节签名。
package agentsig

import (
	"crypto/ed25519"
	"encoding/base64"
	"errors"
	"strings"
)

const prefix = "nodelux-agent-sig-v1\n"

// Message 被签名的内容
func Message(file, sha256hex string) []byte {
	return []byte(prefix + file + "\n" + strings.ToLower(sha256hex))
}

// Sign 用 32 字节种子（base64）签名，返回 base64 签名
func Sign(seedB64, file, sha256hex string) (string, error) {
	seed, err := base64.StdEncoding.DecodeString(strings.TrimSpace(seedB64))
	if err != nil || len(seed) != ed25519.SeedSize {
		return "", errors.New("签名私钥格式不对（要 base64 编码的 32 字节）")
	}
	sig := ed25519.Sign(ed25519.NewKeyFromSeed(seed), Message(file, sha256hex))
	return base64.StdEncoding.EncodeToString(sig), nil
}

// Verify 用 base64 公钥验 base64 签名
func Verify(pubB64, file, sha256hex, sigB64 string) error {
	pub, err := base64.StdEncoding.DecodeString(strings.TrimSpace(pubB64))
	if err != nil || len(pub) != ed25519.PublicKeySize {
		return errors.New("探针没有内置有效的签名公钥")
	}
	sig, err := base64.StdEncoding.DecodeString(strings.TrimSpace(sigB64))
	if err != nil || len(sig) != ed25519.SignatureSize {
		return errors.New("签名格式不对")
	}
	if !ed25519.Verify(ed25519.PublicKey(pub), Message(file, sha256hex), sig) {
		return errors.New("签名校验失败：不是官方发布的安装包")
	}
	return nil
}

// PublicFromSeed 由种子算公钥（base64）
func PublicFromSeed(seedB64 string) (string, error) {
	seed, err := base64.StdEncoding.DecodeString(strings.TrimSpace(seedB64))
	if err != nil || len(seed) != ed25519.SeedSize {
		return "", errors.New("签名私钥格式不对")
	}
	pub := ed25519.NewKeyFromSeed(seed).Public().(ed25519.PublicKey)
	return base64.StdEncoding.EncodeToString(pub), nil
}
