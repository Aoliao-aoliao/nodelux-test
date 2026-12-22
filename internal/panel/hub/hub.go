// Package hub 是实时中心：保存每台节点的最新采样（只在内存），并把汇总帧推给浏览器。
package hub

import (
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

// Subscriber 是一条浏览器长连接。
type Subscriber struct {
	Admin  bool
	C      chan []byte // 已编码好的帧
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
	s := &Subscriber{Admin: admin, C: make(chan []byte, 4), Events: make(chan []byte, 4)}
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
	h.mu.RLock()
	defer h.mu.RUnlock()
	for s := range h.subs {
		f := publicFrame
		if s.Admin {
			f = adminFrame
		}
		if f == nil {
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
