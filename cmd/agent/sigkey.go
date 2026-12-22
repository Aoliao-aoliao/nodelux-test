package main

// agentSignPub 官方探针签名公钥（Ed25519，base64）。探针升级前用它验安装包签名，
// 私钥只在 GitHub 加密保管（AGENT_SIGN_KEY），不在任何面板上。
// 测试时可以用 -ldflags "-X main.agentSignPub=..." 换成临时公钥。
var agentSignPub = "oaA7treK1forEroBngsB/JSAN3VY36Jcb0aL1qE7Qhc="
