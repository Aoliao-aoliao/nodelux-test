// Package agentinstall 探针安装脚本：面板 /nodelux/install-nodelux-agent.sh（.ps1）和官网 /scripts/install-nodelux-agent.sh（.ps1）共用。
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
