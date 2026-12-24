// Package site 内嵌官网（Astro 打包产物）。
package site

import "embed"

//go:embed all:files
var Files embed.FS
