// Package site 内嵌官网（Astro 打包产物）和一键安装脚本。
package site

import "embed"

//go:embed all:files
var Files embed.FS

//go:embed install.sh
var Install string // Docker 版

//go:embed install-native.sh
var InstallNative string // 直装版（systemd，不用 Docker）

//go:embed reset-password.sh
var ResetPassword string // 救援脚本（重置密码 / 恢复 /login / 关闭 2FA / 查看状态）
