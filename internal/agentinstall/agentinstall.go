// Package agentinstall 探针安装脚本：由面板的 /nodelux/install-nodelux-agent.sh（.ps1）提供；官网的老地址会转到 GitHub 上的同一份。
package agentinstall

import _ "embed"

// Script Linux / macOS / FreeBSD（含 OpenWrt、Alpine、群晖、Unraid）安装脚本，用法见 install.sh 开头。
//
//go:embed install.sh
var Script string

// PowerShell Windows 安装脚本：定义 Install-NodeluxAgent / Uninstall-NodeluxAgent，用法见 install.ps1 开头。
//
//go:embed install.ps1
var PowerShell string
