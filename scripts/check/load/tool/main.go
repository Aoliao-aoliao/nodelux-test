// 压测和坏环境测试用的工具：造节点、模拟大量探针和访客、量接口耗时和资源占用、假的 Telegram / Webhook。
//
//	load seed    建节点和监控目标，写出节点清单
//	load agents  一个进程模拟几百台探针（真实协议），另开一个控制口
//	load visit   很多访客同时开着首页的实时连接
//	load bench   逐个接口量耗时（p50 / p95 / 最慢）
//	load watch   按固定间隔记录面板的 CPU、内存、协程、句柄、数据库大小
//	load stall   不停地请求，看面板有没有卡住
//	load hook    假的 Telegram 接口和 Webhook，可以按频率返回 429
//	load gz      同一个文件用不同档位压缩各要多久
package main

import (
	"fmt"
	"os"
	"sort"
	"time"
)

func main() {
	cmds := map[string]func([]string){"seed": seed, "agents": agents, "visit": visit, "bench": bench, "watch": watch, "hook": hook, "stall": stall, "gz": gz}
	if len(os.Args) < 2 || cmds[os.Args[1]] == nil {
		fmt.Fprintln(os.Stderr, "用法：load seed|agents|visit|bench|watch|stall|hook|gz [参数]")
		os.Exit(2)
	}
	cmds[os.Args[1]](os.Args[2:])
}

func must(err error) {
	if err != nil {
		fmt.Fprintln(os.Stderr, "出错：", err)
		os.Exit(1)
	}
}

// pct 取第 p 百分位（毫秒，一位小数）。
func pct(d []time.Duration, p float64) float64 {
	if len(d) == 0 {
		return 0
	}
	s := append([]time.Duration(nil), d...)
	sort.Slice(s, func(i, j int) bool { return s[i] < s[j] })
	i := int(float64(len(s)-1)*p + 0.5)
	return float64(s[i].Microseconds()/100) / 10
}
