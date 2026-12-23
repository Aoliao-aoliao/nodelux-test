package main

import (
	"bytes"
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
)

// visit 很多访客同时开着首页：每人一条实时连接（来源地址各不相同），页面打开时和之后每分钟再取一次网络质量。
func visit(args []string) {
	fs := flag.NewFlagSet("visit", flag.ExitOnError)
	panel := fs.String("panel", "http://127.0.0.1:18200", "面板地址")
	n := fs.Int("n", 100, "访客数")
	dur := fs.Duration("dur", 60*time.Second, "持续多久")
	view := fs.String("view", "home", "home 首页 / node 节点详情")
	file := fs.String("nodes", "nodes.json", "节点清单")
	pages := fs.Bool("pages", true, "像真的页面那样取接口数据")
	cookie := fs.String("cookie", "", "带上登录 Cookie（管理员）")
	_ = fs.Parse(args)
	list := readNodes(*file)
	ctx, stop := context.WithTimeout(context.Background(), *dur)
	defer stop()
	var open, refused, lost, frames, bytesIn, apiN, apiBad atomic.Int64
	var mu sync.Mutex
	var gaps, api []time.Duration
	cl := &http.Client{Timeout: 60 * time.Second, Transport: &http.Transport{MaxIdleConnsPerHost: 200}}
	var wg sync.WaitGroup
	for i := range *n {
		wg.Add(1)
		go func() {
			defer wg.Done()
			time.Sleep(time.Duration(i) * 5 * time.Second / time.Duration(*n))
			h := http.Header{"X-Forwarded-For": {fmt.Sprintf("12.%d.%d.%d", i/250/250, i/250%250, i%250+1)}, "User-Agent": {"Mozilla/5.0 load"}}
			if *cookie != "" {
				h.Set("Cookie", *cookie)
			}
			if *pages {
				go func() {
					get := func(method, path string, body any) {
						b, _ := json.Marshal(body)
						req, _ := http.NewRequestWithContext(ctx, method, *panel+path, bytes.NewReader(b))
						req.Header = h.Clone()
						req.Header.Set("Content-Type", "application/json")
						req.Header.Set("Accept-Encoding", "gzip")
						st := time.Now()
						resp, err := cl.Do(req)
						if err != nil {
							if ctx.Err() == nil {
								apiBad.Add(1)
							}
							return
						}
						_, _ = io.Copy(io.Discard, resp.Body)
						resp.Body.Close()
						apiN.Add(1)
						if resp.StatusCode != 200 {
							apiBad.Add(1)
						}
						mu.Lock()
						api = append(api, time.Since(st))
						mu.Unlock()
					}
					get("GET", "/", nil)
					for ctx.Err() == nil {
						for a := 0; a < len(list); a += 100 { // 页面一次最多问 100 台
							var ids []string
							for _, x := range list[a:min(a+100, len(list))] {
								ids = append(ids, x.SID)
							}
							get("POST", "/api/monitor/batch-network-summary", map[string]any{"serverIds": ids, "isp": true})
						}
						select {
						case <-ctx.Done():
						case <-time.After(60 * time.Second):
						}
					}
				}()
			}
			path := "/ws/stats?view=home&enc=deflate"
			if *view == "node" {
				path = "/ws/stats/" + list[i%len(list)].SID + "?enc=deflate"
			}
			for ctx.Err() == nil {
				c, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(*panel, "http")+path, &websocket.DialOptions{HTTPHeader: h})
				if err != nil {
					if ctx.Err() == nil {
						refused.Add(1)
					}
					time.Sleep(2 * time.Second)
					continue
				}
				c.SetReadLimit(64 << 20)
				open.Add(1)
				last := time.Now()
				for {
					_, b, err := c.Read(ctx)
					if err != nil {
						break
					}
					now := time.Now()
					frames.Add(1)
					bytesIn.Add(int64(len(b)))
					mu.Lock()
					gaps = append(gaps, now.Sub(last))
					mu.Unlock()
					last = now
				}
				c.CloseNow()
				if ctx.Err() == nil {
					lost.Add(1)
				}
			}
		}()
	}
	wg.Wait()
	sec := dur.Seconds()
	fmt.Printf("访客 %d（%s）：连上 %d 次、没连上 %d、中途断 %d；每人每秒 %.2f 帧，每帧 %.1f KB，合计下行 %.2f MB/s；两帧间隔 p50 %.0fms p95 %.0fms 最长 %.0fms；接口 %d 次（不正常 %d）p50 %.0fms p95 %.0fms 最慢 %.0fms\n",
		*n, *view, open.Load(), refused.Load(), lost.Load(), float64(frames.Load())/sec/float64(*n), float64(bytesIn.Load())/float64(max(1, frames.Load()))/1024,
		float64(bytesIn.Load())/sec/1e6, pct(gaps, .5), pct(gaps, .95), pct(gaps, 1), apiN.Load(), apiBad.Load(), pct(api, .5), pct(api, .95), pct(api, 1))
}
