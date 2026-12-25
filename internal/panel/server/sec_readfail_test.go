package server

// 数据库有一部分读不到时，后台不能把没读出来的当成没有，访客也不能因此看到本来藏着的内容。
// 轮流把每张表拿走，再把全部 GET 接口打开一遍。

import (
	"fmt"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"nodelux/internal/panel/store"
)

func TestSecReadFail(t *testing.T) {
	if testing.Short() {
		t.Skip()
	}
	e := newSecEnv(t, "public")
	outer, inner := e.h, e.s.apiMux // 直接问接口：外层的访问控制每次都要读设置，那里没读到不算接口的
	type page struct{ route, url string }
	var pages []page
	for _, p := range secPatterns(t, e.s.apiMux.(*http.ServeMux)) {
		methods, path := secSplit(p)
		if !slices.Contains(methods, "GET") || p == "GET /logout" {
			continue
		}
		url := e.secURL(path)
		if r := secOpen[p]; r.url != "" {
			url = r.url
		}
		n := store.ReadFails()
		e.do("GET", url, "", e.asAdmin) // 第一次打开的可能要先准备东西
		at := time.Now()
		w := e.do("GET", url, "", e.asAdmin)
		if store.ReadFails() != n {
			t.Errorf("GET %s：平时就有查询失败", url)
		}
		if w.Code < 400 && time.Since(at) < 300*time.Millisecond { // 一直推送的、要上网的不看
			pages = append(pages, page{p, url})
		}
	}
	found := map[string][]string{}
	tables := e.tables()
	for _, name := range tables {
		secResetGlobals()
		e.s.resp.clear()
		e.exec(`ALTER TABLE ` + name + ` RENAME TO zz_away`)
		for _, x := range pages {
			// 首页的流量 5 秒内算过的直接用，读不出来先用上次的（有意这样，不能显示成 0，TestLiveDBDown 单独测）。
			// 这里让它一直算「刚算过」：不然机器慢、隔了 5 秒它会去读，读不到又用了上次的，会被下面当成「没读到却说成功」，时过时不过。
			e.s.trafMu.Lock()
			if e.s.trafCache != nil {
				e.s.trafAt = time.Now()
			}
			e.s.trafMu.Unlock()
			e.h = inner
			n := store.ReadFails()
			w := e.do("GET", x.url, "", e.asAdmin)
			lost := store.ReadFails() != n
			e.h = outer
			if lost && w.Code < 400 {
				if strings.HasPrefix(w.Header().Get("Content-Type"), "application/json") {
					t.Errorf("没读到 %s，GET %s 却说成功：%.200s", name, x.url, w.Body)
				} else {
					found[x.route] = append(found[x.route], name) // 页面和下载的文件，列出来人工看
				}
			}
			r, open := secOpen[x.route]
			if !open {
				continue
			}
			w = e.do("GET", x.url, "")
			if l := e.guestLeaks(w.Body.String()+fmt.Sprint(w.Header()), r.shows); len(l) > 0 {
				t.Errorf("没读到 %s 时，访客看 %s 带出了 %v", name, x.url, l)
			}
		}
		e.exec(`DROP TABLE IF EXISTS ` + name) // 有的表打开页面时会顺手再建一张空的
		e.exec(`ALTER TABLE zz_away RENAME TO ` + name)
	}
	for _, x := range pages {
		if l := found[x.route]; len(l) > 0 {
			t.Logf("没读到却说成功 %s：%s", x.route, strings.Join(l, " "))
		}
	}
	t.Logf("%d 张表 × %d 个接口，%d 个页面和文件要看", len(tables), len(pages), len(found))
}
