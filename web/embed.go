// Package web 内嵌前端产物（与演示站同一套界面）和入口页模板。
package web

import "embed"

//go:embed all:dist
var Dist embed.FS

//go:embed templates
var Templates embed.FS
