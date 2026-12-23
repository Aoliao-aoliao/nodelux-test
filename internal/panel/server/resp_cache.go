package server

import (
	"bytes"
	"crypto/sha256"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
)

// 访客能反复打开的统计接口（网络质量、服务状态）每次都要从库里算很多数据，而探针上报用的是同一个库。
// 同样的请求 20 秒内只算一次，同时最多算两份，人多时也不会拖慢面板。

const (
	respTTL      = 20 * time.Second
	respMaxBytes = 16 << 20
)

type respEntry struct {
	mu   sync.Mutex // 同样的请求同时只算一次
	at   time.Time
	code int
	head http.Header
	body []byte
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

type bufWriter struct {
	head http.Header
	code int
	body bytes.Buffer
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
		if s.currentSession(r) != nil {
			h(w, r)
			return
		}
		wait := time.NewTimer(10 * time.Second)
		defer wait.Stop()
		slot := func() bool {
			select {
			case respSlots <- struct{}{}:
				return true
			case <-wait.C:
			case <-r.Context().Done():
			}
			fail(w, http.StatusServiceUnavailable, "BUSY", "现在访问的人太多，请稍后再试")
			return false
		}
		key, own := r.URL.Path+"?"+r.URL.Query().Encode(), hasShareCookie(r)
		if r.Method == http.MethodPost {
			b, _ := readBody(r)
			r.Body = io.NopCloser(bytes.NewReader(b))
			sum := sha256.Sum256(b)
			key, own = key+"#"+string(sum[:]), own || !s.accessOpen(r, s.accessConf())
		}
		if own {
			if slot() {
				defer func() { <-respSlots }()
				h(w, r)
			}
			return
		}
		e := s.resp.entry(key)
		e.mu.Lock()
		defer e.mu.Unlock()
		if e.code == 0 || time.Since(e.at) > respTTL {
			if !slot() {
				return
			}
			b := &bufWriter{head: http.Header{}}
			func() {
				defer func() { <-respSlots }()
				h(b, r)
			}()
			b.WriteHeader(http.StatusOK)
			s.resp.mu.Lock()
			s.resp.size += b.body.Len() - len(e.body)
			s.resp.mu.Unlock()
			e.at, e.code, e.head, e.body = time.Now(), b.code, b.head, b.body.Bytes()
		}
		for k, v := range e.head {
			w.Header()[k] = v
		}
		w.WriteHeader(e.code)
		_, _ = w.Write(e.body)
	}
}
