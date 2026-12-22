// agentsign 给 bin/agents 里的探针安装包签名（发版流程用）。
//
//	agentsign <目录>          用环境变量 NODELUX_AGENT_SIGN_KEY（base64 种子）给目录里每个 nodelux-agent-* 写 .sig
//	agentsign -gen <私钥文件>  生成新密钥：私钥写进文件（权限 600），公钥打印到标准输出
package main

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"nodelux/internal/agentsig"
)

func main() {
	if len(os.Args) == 3 && os.Args[1] == "-gen" {
		seed := make([]byte, ed25519.SeedSize)
		if _, err := rand.Read(seed); err != nil {
			die(err)
		}
		s := base64.StdEncoding.EncodeToString(seed)
		if err := os.WriteFile(os.Args[2], []byte(s+"\n"), 0o600); err != nil {
			die(err)
		}
		pub, _ := agentsig.PublicFromSeed(s)
		fmt.Println(pub)
		return
	}
	if len(os.Args) != 2 {
		die(fmt.Errorf("用法：agentsign <目录> | agentsign -gen <私钥文件>"))
	}
	key := os.Getenv("NODELUX_AGENT_SIGN_KEY")
	if strings.TrimSpace(key) == "" {
		die(fmt.Errorf("没有设置 NODELUX_AGENT_SIGN_KEY"))
	}
	files, _ := filepath.Glob(filepath.Join(os.Args[1], "nodelux-agent-*"))
	n := 0
	for _, p := range files {
		if strings.HasSuffix(p, ".sig") {
			continue
		}
		b, err := os.ReadFile(p)
		if err != nil {
			die(err)
		}
		h := sha256.Sum256(b)
		sig, err := agentsig.Sign(key, filepath.Base(p), hex.EncodeToString(h[:]))
		if err != nil {
			die(err)
		}
		if err := os.WriteFile(p+".sig", []byte(sig+"\n"), 0o644); err != nil {
			die(err)
		}
		n++
	}
	if n == 0 {
		die(fmt.Errorf("%s 里没有探针安装包", os.Args[1]))
	}
	fmt.Printf("已签名 %d 个探针安装包\n", n)
}

func die(err error) {
	fmt.Fprintln(os.Stderr, "agentsign:", err)
	os.Exit(1)
}
