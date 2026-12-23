// Package hub 是实时中心：保存每台节点的最新采样（只在内存），并把汇总帧推给浏览器。
package hub

import (
	"bytes"
	"compress/zlib"
	"sync"
	"time"

	"nodelux/internal/protocol"
)

// StaleAfter 超过这么久没收到采样就当离线。
const StaleAfter = 30 * time.Second

type Live struct {
	Stat       protocol.Stat
	UpdatedAt  int64 // 毫秒
	IntervalMs int
	Connected  bool
}

// Online 判断节点当前是否在线。
func (l *Live) Online(now time.Time) bool {
	if l == nil || !l.Connected || l.UpdatedAt == 0 {
		return false
	}
	return now.UnixMilli()-l.UpdatedAt < max(StaleAfter.Milliseconds(), int64(l.IntervalMs)*3) // 上报间隔调得很长时，等够三次
}

// Frame 一帧编码好的数据。压缩版第一次有人要时才做，之后全部页面共用：一百个人同时看，也只压缩一次。
type Frame struct {
	Raw  []byte
	once sync.Once
	z    []byte
}

func (f *Frame) Deflated() []byte {
	f.once.Do(func() {
		var buf bytes.Buffer
		zw, _ := zlib.NewWriterLevel(&buf, zlib.BestSpeed)
		_, _ = zw.Write(f.Raw)
		_ = zw.Close()
		f.z = buf.Bytes()
	})
	return f.z
}

// Subscriber 是一条浏览器长连接。
type Subscriber struct {
	Admin  bool
	C      chan *Frame
	Events chan []byte // 不定时的通知（插件开关变了等），单独排队，不会被数据帧挤掉
}

// AgentHandle 用来在删除节点、重置密钥时踢掉探针连接。
type AgentHandle interface{ Kick(reason string) }

type Hub struct {
	mu     sync.RWMutex
	live   map[string]*Live
	agents map[string]AgentHandle
	subs   map[*Subscriber]struct{}
}

func New() *Hub {
	return &Hub{live: map[string]*Live{}, agents: map[string]AgentHandle{}, subs: map[*Subscriber]struct{}{}}
}

// AgentConnected 登记探针连接；同一节点重复连接时踢掉旧的。
func (h *Hub) AgentConnected(sid string, a AgentHandle) {
	h.mu.Lock()
	old := h.agents[sid]
	h.agents[sid] = a
	if l := h.live[sid]; l != nil {
		l.Connected = true
	} else {
		h.live[sid] = &Live{Connected: true}
	}
	h.mu.Unlock()
	if old != nil && old != a {
		old.Kick("replaced")
	}
}

func (h *Hub) AgentDisconnected(sid string, a AgentHandle) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.agents[sid] != a {
		return
	}
	delete(h.agents, sid)
	if l := h.live[sid]; l != nil {
		l.Connected = false
	}
}

func (h *Hub) Kick(sid, reason string) {
	h.mu.Lock()
	a := h.agents[sid]
	delete(h.live, sid)
	h.mu.Unlock()
	if a != nil {
		a.Kick(reason)
	}
}

func (h *Hub) Update(sid string, st protocol.Stat, intervalMs int) {
	h.mu.Lock()
	l := h.live[sid]
	if l == nil {
		l = &Live{}
		h.live[sid] = l
	}
	l.Stat = st
	l.UpdatedAt = time.Now().UnixMilli()
	l.IntervalMs = intervalMs
	l.Connected = true
	h.mu.Unlock()
}

// Get 一台节点的实时数据；从没连上过的返回 false。
func (h *Hub) Get(sid string) (Live, bool) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	if l := h.live[sid]; l != nil {
		return *l, true
	}
	return Live{}, false
}

// Snapshot 返回所有节点实时数据的拷贝。
func (h *Hub) Snapshot() map[string]Live {
	h.mu.RLock()
	defer h.mu.RUnlock()
	out := make(map[string]Live, len(h.live))
	for k, v := range h.live {
		out[k] = *v
	}
	return out
}

func (h *Hub) Subscribe(admin bool) *Subscriber {
	s := &Subscriber{Admin: admin, C: make(chan *Frame, 4), Events: make(chan []byte, 4)}
	h.mu.Lock()
	h.subs[s] = struct{}{}
	h.mu.Unlock()
	return s
}

func (h *Hub) Unsubscribe(s *Subscriber) {
	h.mu.Lock()
	delete(h.subs, s)
	h.mu.Unlock()
}

func (h *Hub) HasSubscribers() (public, admin bool) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	for s := range h.subs {
		if s.Admin {
			admin = true
		} else {
			public = true
		}
	}
	return
}

// Broadcast 把帧发给订阅者；慢的连接直接丢帧，不阻塞。
func (h *Hub) Broadcast(publicFrame, adminFrame []byte) {
	pub, adm := &Frame{Raw: publicFrame}, &Frame{Raw: adminFrame}
	h.mu.RLock()
	defer h.mu.RUnlock()
	for s := range h.subs {
		f := pub
		if s.Admin {
			f = adm
		}
		if f.Raw == nil {
			continue
		}
		select {
		case s.C <- f:
		default:
		}
	}
}

// Notify 给所有打开着的页面发一条通知。
func (h *Hub) Notify(frame []byte) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	for s := range h.subs {
		select {
		case s.Events <- frame:
		default:
		}
	}
}
