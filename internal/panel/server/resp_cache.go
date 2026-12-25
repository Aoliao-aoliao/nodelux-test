package server

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"io"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"nodelux/internal/panel/store"
)

// 访客能反复打开的统计接口（网络质量、服务状态）每次都要从库里算很多数据，而探针上报用的是同一个库。
// 同样的请求 20 秒内只算一次，同时最多算两份，人多时也不会拖慢面板；同一个来源每分钟最多算 30 秒，换着参数一直刷也占不满。

const (
	respTTL      = 20 * time.Second
	respErrTTL   = 2 * time.Second // 出错的结果只留一会儿：数据库恢复后马上能看到数据，又不会让排队的人挨个去试
	respMaxBytes = 16 << 20
	respBudget   = 30 * time.Second // 每个来源每分钟能用的计算时间
)

type respEntry struct {
	mu   sync.Mutex // 同样的请求同时只算一次
	till time.Time
	out  *bufWriter // 算好后不再改
}

type respCache struct {
	mu   sync.Mutex
	m    map[string]*respEntry
	size int
	use  map[string]respUse // 按来源记这一分钟算了多久
}

type respUse struct {
	since time.Time
	used  time.Duration
}

// spend 给一个来源记上 d，返回这一分钟是不是已经用完了。
func (c *respCache) spend(ip string, d time.Duration) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := time.Now()
	if c.use == nil || len(c.use) > 5000 {
		keep := map[string]respUse{}
		for k, u := range c.use {
			if now.Sub(u.since) < time.Minute {
				keep[k] = u
			}
		}
		c.use = keep
	}
	u := c.use[ip]
	if now.Sub(u.since) >= time.Minute {
		u = respUse{since: now}
	}
	u.used += d
	c.use[ip] = u
	return u.used >= respBudget
}

// respSource 按哪个来源计时。内网地址不计：反向代理没把访客地址传过来时，所有人看着都是同一个。
func respSource(r *http.Request) string {
	a, err := netip.ParseAddr(clientIP(r))
	if err != nil || a.Unmap().IsLoopback() || a.Unmap().IsPrivate() {
		return ""
	}
	return limitKey(a.String())
}

var respSlots = make(chan struct{}, 2)

// clear 后台改了东西：访客马上看到新的，已经设成私有的节点也不会再从缓存里露出来。
func (c *respCache) clear() {
	c.mu.Lock()
	c.m, c.size = nil, 0
	c.mu.Unlock()
}

func (c *respCache) entry(key string) *respEntry {
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.m) > 500 || c.size > respMaxBytes {
		c.m, c.size = nil, 0
	}
	if c.m == nil {
		c.m = map[string]*respEntry{}
	}
	e := c.m[key]
	if e == nil {
		e = &respEntry{}
		c.m[key] = e
	}
	return e
}

// errUnread 要用的数据没从库里读出来
var errUnread = errors.New(dbDownText)

// unread 从现在起盯着；返回的函数说之后有没有数据没从库里读出来。缺了的结果不能当成「没有」给人看。
func unread() func() bool {
	n := store.ReadFails()
	return func() bool { return store.ReadFails() != n }
}

// lacking 回页面之前用：有数据没读出来就说没读到，返回 true。
func lacking(w http.ResponseWriter, lack func() bool) bool {
	if lack() {
		fail(w, 503, "DB_READ_FAILED", dbDownText)
		return true
	}
	return false
}

type bufWriter struct {
	head http.Header
	code int
	body bytes.Buffer
	lack bool // 算的时候有数据没从库里读出来
}

func (b *bufWriter) Header() http.Header { return b.head }
func (b *bufWriter) WriteHeader(c int) {
	if b.code == 0 {
		b.code = c
	}
}
func (b *bufWriter) Write(p []byte) (int, error) {
	b.WriteHeader(http.StatusOK)
	return b.body.Write(p)
}

func (b *bufWriter) sendTo(w http.ResponseWriter) {
	for k, v := range b.head {
		w.Header()[k] = v
	}
	w.WriteHeader(b.code)
	_, _ = w.Write(b.body.Bytes())
}

// cached 只缓存访客的请求：管理员要马上看到改动。params 是这个接口认的参数，别的一律去掉，不然随便加个参数就要重算一次。
// 看到的内容不一样的分开存：凭有效的分享链接能多看几台节点；还没输口令、进不了站；演示后台。POST 的再按请求内容分开。
func (s *Server) cached(h http.HandlerFunc, params ...string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess, err := s.session(r)
		if err != nil { // 不知道是不是管理员：当成访客的话，看到的会少一截
			dbDown(w, r)
			return
		}
		if sess != nil && !sess.Demo {
			h(w, r)
			return
		}
		shares, err := s.sharedSIDs(r)
		if err != nil { // 分不清能看哪些节点，算出来的不能给别人用
			dbDown(w, r)
			return
		}
		all, q := r.URL.Query(), url.Values{}
		for _, p := range params {
			if all.Has(p) {
				q.Set(p, all.Get(p))
			}
		}
		key := strings.Join([]string{r.URL.Path, q.Encode(), strconv.FormatBool(sess != nil), strconv.FormatBool(s.accessOpen(r, s.accessConf())), strings.Join(shares, ",")}, "\n")
		u := *r.URL
		u.RawQuery = q.Encode()
		r = r.WithContext(context.WithValue(r.Context(), sharedKey{}, shares)) // 算的时候只认上面查到的这几台
		r.URL = &u
		src := respSource(r)
		// run 占一个名额算出结果。算完就让出来，再慢慢发给访客：网速慢的人占着的话，别人都打不开
		run := func() (*bufWriter, bool) {
			wait := time.NewTimer(10 * time.Second)
			defer wait.Stop()
			select {
			case respSlots <- struct{}{}:
				defer func() { <-respSlots }()
				if src != "" {
					if s.resp.spend(src, 0) {
						b := &bufWriter{head: http.Header{}}
						fail(b, http.StatusTooManyRequests, "TOO_MANY_REQUESTS", "请求太频繁，请稍后再试")
						return b, false
					}
					start := time.Now()
					defer func() { s.resp.spend(src, time.Since(start)) }()
				}
				b, lack := &bufWriter{head: http.Header{}}, unread()
				h(b, r)
				b.WriteHeader(http.StatusOK)
				b.lack = lack()
				return b, true
			case <-wait.C:
			case <-r.Context().Done():
			}
			b := &bufWriter{head: http.Header{}}
			fail(b, http.StatusServiceUnavailable, "BUSY", "现在访问的人太多，请稍后再试")
			return b, false
		}
		if r.Method == http.MethodPost {
			b, _ := readBody(r)
			r.Body = io.NopCloser(bytes.NewReader(b))
			sum := sha256.Sum256(b)
			key += "#" + string(sum[:])
		}
		s.resp.get(key, run).sendTo(w)
	}
}

// get 不久前算过就用算过的，没有就算一次。没轮到算的不留：可能只是这一位访客自己关了网页。
func (c *respCache) get(key string, run func() (*bufWriter, bool)) *bufWriter {
	e := c.entry(key)
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.out != nil && time.Now().Before(e.till) {
		return e.out
	}
	b, ran := run()
	if !ran {
		return b
	}
	n, keep := b.body.Len(), respTTL
	if e.out != nil {
		n -= e.out.body.Len()
	}
	if b.code >= 500 || b.lack {
		keep = respErrTTL
	}
	c.mu.Lock()
	c.size += n
	c.mu.Unlock()
	e.out, e.till = b, time.Now().Add(keep)
	return b
}
