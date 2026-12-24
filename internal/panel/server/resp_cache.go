package server

import (
	"bytes"
	"crypto/sha256"
	"errors"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"

	"nodelux/internal/panel/store"
)

// 访客能反复打开的统计接口（网络质量、服务状态）每次都要从库里算很多数据，而探针上报用的是同一个库。
// 同样的请求 20 秒内只算一次，同时最多算两份，人多时也不会拖慢面板。

const (
	respTTL      = 20 * time.Second
	respErrTTL   = 2 * time.Second // 出错的结果只留一会儿：数据库恢复后马上能看到数据，又不会让排队的人挨个去试
	respMaxBytes = 16 << 20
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

func hasShareCookie(r *http.Request) bool {
	for _, ck := range r.Cookies() {
		if strings.HasPrefix(ck.Name, shareCookie) {
			return true
		}
	}
	return r.URL.Query().Has("share_token")
}

// cached 只缓存普通访客的请求：管理员要马上看到改动；拿着分享链接的人能看到别人看不到的节点，不能混在一起。
// POST 的按请求内容分开算；还没输口令、进不了站的访客看到的也不一样，不缓存。
func (s *Server) cached(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess, err := s.session(r)
		if err != nil { // 不知道是不是管理员：当成访客的话，看到的会少一截
			dbDown(w, r)
			return
		}
		if sess != nil {
			h(w, r)
			return
		}
		// run 占一个名额算出结果。算完就让出来，再慢慢发给访客：网速慢的人占着的话，别人都打不开
		run := func() (*bufWriter, bool) {
			wait := time.NewTimer(10 * time.Second)
			defer wait.Stop()
			select {
			case respSlots <- struct{}{}:
				defer func() { <-respSlots }()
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
		key, own := r.URL.Path+"?"+r.URL.Query().Encode(), hasShareCookie(r)
		if r.Method == http.MethodPost {
			b, _ := readBody(r)
			r.Body = io.NopCloser(bytes.NewReader(b))
			sum := sha256.Sum256(b)
			key, own = key+"#"+string(sum[:]), own || !s.accessOpen(r, s.accessConf())
		}
		if own {
			b, _ := run()
			b.sendTo(w)
			return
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
