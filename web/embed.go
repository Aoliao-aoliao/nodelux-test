// Package web 内嵌编译好的前端文件和入口页模板。
package web

import "embed"

//go:embed all:dist
var Dist embed.FS

//go:embed templates
var Templates embed.FS
