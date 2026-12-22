// Package docs 内嵌文档站（VitePress 打包产物）。
// 默认链接（官网、客户中心、演示站、下载脚本、探针文件名等）由 website 程序在启动时替换成自己的。
package docs

import "embed"

//go:embed all:files
var Files embed.FS
