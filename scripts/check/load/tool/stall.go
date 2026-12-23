package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"
)

// stall 不停地请求几个地址，看这段时间里面板有没有卡住：最慢多久、累计卡了多久、从什么时候开始卡。
// 上一次没回来之前不发下一次；卡住的一次就按它等了多久算。
func stall(args []string) {
	fs := flag.NewFlagSet("stall", flag.ExitOnError)
	panel := fs.String("panel", "http://127.0.0.1:18200", "面板地址")
	cookie := fs.String("cookie", "", "管理员 Cookie")
	dur := fs.Duration("dur", 0, "多久（0 = 等信号）")
	every := fs.Duration("every", 300*time.Millisecond, "间隔")
	label := fs.String("label", "响应", "小结的名字")
	slow := fs.Duration("slow", time.Second, "超过多久算卡")
	_ = fs.Parse(args)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if *dur > 0 {
		var c context.CancelFunc
		ctx, c = context.WithTimeout(ctx, *dur)
		defer c()
	}
	urls := []struct{ name, path string }{{"进程(不查库)", "/health"}, {"首页数据", "/api/allnode_status?view=home"}}
	if *cookie != "" {
		urls = append(urls, struct{ name, path string }{"后台", "/api/admin/nodes/stats"})
	}
	t0 := time.Now()
	out := make([]string, len(urls))
	var wg sync.WaitGroup
	for i, u := range urls {
		wg.Add(1)
		go func() {
			defer wg.Done()
			cl := &http.Client{Timeout: 15 * time.Minute}
			var ds []time.Duration
			var bad int
			var stuck, worst time.Duration
			var worstAt time.Time
			codes := map[string]int{}
			for ctx.Err() == nil {
				req, _ := http.NewRequest("GET", *panel+u.path, nil)
				req.Header.Set("Accept-Encoding", "gzip")
				if u.name == "后台" {
					req.Header.Set("Cookie", *cookie)
				}
				st := time.Now()
				resp, err := cl.Do(req)
				if err == nil {
					_, err = io.Copy(io.Discard, resp.Body)
					resp.Body.Close()
				}
				d := time.Since(st)
				if err != nil || resp.StatusCode != 200 {
					bad++
					k := "连不上"
					if err == nil {
						k = fmt.Sprint(resp.StatusCode)
					}
					codes[k]++
				}
				ds = append(ds, d)
				if d > *slow {
					stuck += d
				}
				if d > worst {
					worst, worstAt = d, st
				}
				select {
				case <-ctx.Done():
				case <-time.After(*every):
				}
			}
			s := fmt.Sprintf("  %-14s %5d 次  p50 %.0fms  p95 %.0fms  最慢 %.1fs（开始后第 %.0f 秒）  卡住合计 %.1fs", u.name, len(ds), pct(ds, .5), pct(ds, .95), worst.Seconds(), worstAt.Sub(t0).Seconds(), stuck.Seconds())
			if bad > 0 {
				s += fmt.Sprintf("  不正常 %d %v", bad, codes)
			}
			out[i] = s
		}()
	}
	wg.Wait()
	fmt.Printf("%s（%.0f 秒）\n%s\n", *label, time.Since(t0).Seconds(), strings.Join(out, "\n"))
}
