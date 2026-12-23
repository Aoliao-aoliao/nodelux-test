package agentinstall

import (
	"regexp"
	"strings"
	"testing"
)

// 苹果自带的 bash 3.2 会把紧跟在 $变量 后面的中文当成变量名的一部分，脚本开了 set -u 就直接报错退出：这种地方要写成 ${变量}。
func TestNoChineseRightAfterVariable(t *testing.T) {
	re := regexp.MustCompile(`\$[A-Za-z_][A-Za-z0-9_]*[^\x00-\x7f]`)
	for i, l := range strings.Split(Script, "\n") {
		if m := re.FindString(l); m != "" {
			t.Errorf("install.sh 第 %d 行 %s：变量后面紧跟中文，要写成 ${变量}", i+1, m)
		}
	}
}
