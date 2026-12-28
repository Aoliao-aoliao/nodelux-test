package server

// 节点公网地址（DDNS 等插件用）：探针每次 hello（连上面板、每小时、出口地址变化时）上报本机出口地址；
// 探针只看到内网地址时，用它连面板的来源地址。探针设置了 nlxa public-ip off 时不记录。地址变了通知插件（nodes.updated）。

import (
	"cmp"
	"net/netip"
	"strings"
	"sync"
	"time"

	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

const nodeIPDDL = `CREATE TABLE IF NOT EXISTS node_public_ip(sid TEXT PRIMARY KEY, ipv4 TEXT NOT NULL DEFAULT '', ipv6 TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL DEFAULT 0)`

func init() { store.RegisterSchema(nodeIPDDL) }

type pubIP struct {
	V4, V6 string
	At     int64
	last6  string // 最近一次报过的 IPv6：断了一会儿没报，回来还是它就不算变了
}

var nodeIPs struct {
	sync.Mutex
	loaded bool
	m      map[string]pubIP
}

func (s *Server) nodeIPLoad() {
	if nodeIPs.loaded {
		return
	}
	nodeIPs.m = map[string]pubIP{}
	_, _ = s.store.DB.Exec(nodeIPDDL)
	rows, err := s.store.DB.Query(`SELECT sid, ipv4, ipv6, updated_at FROM node_public_ip`)
	if err != nil {
		return // 数据库暂时读不到，下次再读
	}
	defer rows.Close()
	for rows.Next() {
		var sid string
		var v pubIP
		if rows.Scan(&sid, &v.V4, &v.V6, &v.At) == nil {
			v.last6 = v.V6
			nodeIPs.m[sid] = v
		}
	}
	nodeIPs.loaded = rows.Err() == nil
}

// nodePublicIP 记录里的公网地址（没有返回 false）
func (s *Server) nodePublicIP(sid string) (pubIP, bool) {
	nodeIPs.Lock()
	defer nodeIPs.Unlock()
	s.nodeIPLoad()
	v, ok := nodeIPs.m[sid]
	return v, ok && (v.V4 != "" || v.V6 != "")
}

// recordHelloIP 按 hello 更新公网地址；src 是探针连面板的来源地址
func (s *Server) recordHelloIP(sid string, h protocol.Hello, src string) {
	if h.PublicIPOff {
		s.dropNodeIP(sid)
		return
	}
	v4, v6 := publicIPOf(h.IPv4), publicIPOf(h.IPv6)
	if a, err := netip.ParseAddr(src); err == nil && publicIPOf(src) != "" {
		if a.Unmap().Is4() && v4 == "" {
			v4 = a.Unmap().String()
		} else if a.Is6() && !a.Is4In6() && v6 == "" {
			v6 = a.String()
		}
	}
	if v4 == "" && v6 == "" {
		return
	}
	now := time.Now().Unix()
	nodeIPs.Lock()
	s.nodeIPLoad()
	old := nodeIPs.m[sid]
	changed := old.V4 != v4 || old.V6 != v6
	nodeIPs.m[sid] = pubIP{V4: v4, V6: v6, At: now, last6: cmp.Or(v6, old.last6)}
	nodeIPs.Unlock()
	_, _ = s.store.DB.Exec(`INSERT INTO node_public_ip(sid, ipv4, ipv6, updated_at) VALUES(?,?,?,?)
		ON CONFLICT(sid) DO UPDATE SET ipv4=excluded.ipv4, ipv6=excluded.ipv6, updated_at=excluded.updated_at`, sid, v4, v6, now)
	if changed {
		s.log.Info("节点公网地址变化", "sid", sid, "ipv4", v4, "ipv6", v6)
		s.pluginNodeUpdated(sid)
	}
	s.syncHostIP(sid, v4, v6, old.last6 != "" && v6 != "" && old.last6 != v6)
}

// knownIP 写进通知的公网地址：先用探针报上来的，它没报的用面板里填着的补上。
// IPv6 要和服务器列表一样：手填了别的就用填的；关了「自动更新 IPv6」又清空的，也不拿报上来的补。
func (s *Server) knownIP(v *store.Server) pubIP {
	p, _ := s.nodePublicIP(v.SID)
	if a := publicIPOf(v.IPv6); strings.Contains(a, ":") || v.IPv6 == "" && !autoIPv6(apiData(v)) {
		p.V6 = a
	}
	for _, h := range []string{v.Host, v.IPv6} {
		if a := publicIPOf(h); strings.Contains(a, ":") {
			p.V6 = cmp.Or(p.V6, a)
		} else {
			p.V4 = cmp.Or(p.V4, a)
		}
	}
	return p
}

func (s *Server) dropNodeIP(sid string) {
	nodeIPs.Lock()
	s.nodeIPLoad()
	_, had := nodeIPs.m[sid]
	delete(nodeIPs.m, sid)
	nodeIPs.Unlock()
	if had {
		_, _ = s.store.DB.Exec(`DELETE FROM node_public_ip WHERE sid=?`, sid)
		s.pluginNodeUpdated(sid)
	}
}
