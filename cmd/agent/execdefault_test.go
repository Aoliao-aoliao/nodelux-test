package main

import "testing"

// 配置里没有 allowExec 字段时必须当"不允许"（默认拒绝）
func TestExecDefaultDeny(t *testing.T) {
	if (config{}).execAllowed() {
		t.Fatal("没有 allowExec 字段却允许运行脚本")
	}
	f, tr := false, true
	if (config{AllowExec: &f}).execAllowed() {
		t.Fatal("allowExec=false 却允许")
	}
	if !(config{AllowExec: &tr}).execAllowed() {
		t.Fatal("allowExec=true 却不允许")
	}
}
