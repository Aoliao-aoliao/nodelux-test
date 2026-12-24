package server

import (
	"net/netip"
	"strings"
	"sync"
	"time"
)

// 三网回程线路：根据最近的路由检测结果识别走的是哪条线（CN2 GIA、9929、CMI 等），显示在首页延迟旁边。

type ispLine struct {
	Tag, Label, Tier string
	rank             int // 越大越好
}

var ispLines = map[string][]ispLine{
	"telecom": {{"cn2-gia", "CN2 GIA", "premium", 9}, {"ct-ctgnet", "CTGNet", "premium", 8}, {"cn2-gt", "CN2 GT", "optimized", 6}, {"ct-163", "163", "standard", 3}},
	"unicom":  {{"cu-9929", "9929", "premium", 9}, {"cu-10099", "CUG", "optimized", 6}, {"cu-4837", "4837", "standard", 3}},
	"mobile":  {{"cm-cmin2", "CMIN2", "premium", 9}, {"cm-cmi", "CMI", "optimized", 6}, {"cm-domestic", "直连", "standard", 3}},
}

func lineByTag(carrier, tag string) *ispLine {
	for i := range ispLines[carrier] {
		if ispLines[carrier][i].Tag == tag {
			return &ispLines[carrier][i]
		}
	}
	return nil
}

var cn2Net, ct163Net = netip.MustParsePrefix("59.43.0.0/16"), netip.MustParsePrefix("202.97.0.0/16")

// detectLine 从各跳的运营商编号和地址判断线路；认不出返回 nil。
func detectLine(carrier string, hops []map[string]any) *ispLine {
	as := map[string]bool{}
	for _, a := range asPath(hops) {
		as[a] = true
	}
	var cn2, ct163 bool
	for _, h := range hops {
		host, _ := h["host"].(string)
		if ip, err := netip.ParseAddr(strings.TrimSpace(host)); err == nil {
			cn2, ct163 = cn2 || cn2Net.Contains(ip), ct163 || ct163Net.Contains(ip)
		}
	}
	tag := ""
	switch carrier {
	case "telecom":
		cn2 = cn2 || as["AS4809"]
		switch {
		case as["AS23764"]:
			tag = "ct-ctgnet"
		case cn2 && !ct163: // 全程不经过 163 骨干才是 GIA
			tag = "cn2-gia"
		case cn2:
			tag = "cn2-gt"
		case ct163 || as["AS4134"]:
			tag = "ct-163"
		}
	case "unicom":
		switch {
		case as["AS9929"]:
			tag = "cu-9929"
		case as["AS10099"]:
			tag = "cu-10099"
		case as["AS4837"], unicomSeen(hops): // 骨干那几跳常常不回应，看到省网也算；走 9929、CUG 的上面已经认出来了
			tag = "cu-4837"
		}
	case "mobile":
		switch {
		case as["AS58807"]:
			tag = "cm-cmin2"
		case as["AS58453"]:
			tag = "cm-cmi"
		case as["AS9808"]:
			tag = "cm-domestic"
		}
	}
	return lineByTag(carrier, tag)
}

// unicomSeen 中间有没有经过国内联通的网络。最后一跳是目标自己，不算。
func unicomSeen(hops []map[string]any) bool {
	for i, h := range hops {
		org, _ := h["org"].(string)
		org = strings.ToLower(org)
		if i < len(hops)-1 && h["country"] == "CN" && h["asn"] != "AS138421" && // 138421 是 9929 用的地址
			(strings.Contains(org, "unicom") || strings.Contains(org, "china169")) {
			return true
		}
	}
	return false
}

type lineSample struct {
	line *ispLine
	name string // 访客也看得到：只用内置目标的名字，自己加的目标写「电信线路」这样
	at   int64
}

type routeLines struct {
	mu   sync.Mutex
	at   time.Time
	data map[string]map[string][]lineSample // sid → 运营商 → 各目标的最新结果
}

func (s *Server) lineSamples(sid, carrier string) []lineSample {
	c := &s.lines
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.data == nil || time.Since(c.at) > time.Minute {
		c.data, c.at = map[string]map[string][]lineSample{}, time.Now()
		seen := map[string]bool{}
		for _, m := range s.snaps(`created_at>? AND (sid,target_key,created_at) IN (SELECT sid,target_key,MAX(created_at) FROM mtr_snapshots GROUP BY sid,target_key) ORDER BY created_at DESC`,
			time.Now().Unix()-8*86400) { // 每周检测一次的也要算进来
			label := m.Label
			if label == "" {
				label = mtrLabel(m.TargetHost)
			}
			isp := carrierOf(label, m.TargetHost)
			if k := m.SID + "|" + m.TargetHost; ispLines[isp] == nil || seen[k] {
				continue
			} else {
				seen[k] = true
			}
			if l := detectLine(isp, m.Hops); l != nil {
				name := mtrLabel(m.TargetHost)
				if name == m.TargetHost {
					name = ispLabels[isp] + "线路"
				}
				if c.data[m.SID] == nil {
					c.data[m.SID] = map[string][]lineSample{}
				}
				c.data[m.SID][isp] = append(c.data[m.SID][isp], lineSample{l, name, m.CreatedAt})
			}
		}
	}
	return c.data[sid][carrier]
}

// ispRoute 节点某个运营商的回程线路：手动指定优先，其次按路由检测识别；没有结果返回 nil。
func (s *Server) ispRoute(cfg *ispCfg, sid, carrier string) any {
	if name, _ := cfg.Nodes[sid].RouteOverrides[carrier].(string); strings.TrimSpace(name) != "" {
		tier := "standard"
		for _, l := range ispLines[carrier] {
			if strings.EqualFold(l.Label, name) {
				tier = l.Tier
			}
		}
		return map[string]any{"label": name, "tier": tier, "source": "manual"}
	}
	list := s.lineSamples(sid, carrier) // 新的在前
	if len(list) == 0 {
		return nil
	}
	best, src := list[0], "auto"
	cands := []map[string]any{}
	for _, x := range list {
		cands = append(cands, map[string]any{"targetName": x.name, "label": x.line.Label, "tag": x.line.Tag, "tier": x.line.Tier, "sampledAt": x.at})
	}
	if cfg.RoutePolicy["preferBest"] != false && len(list) > 1 {
		src = "auto-best"
		for _, x := range list {
			if x.line.rank > best.line.rank {
				best = x
			}
		}
	}
	return map[string]any{"label": best.line.Label, "tag": best.line.Tag, "tier": best.line.Tier, "source": src, "sampledAt": best.at,
		"candidateCount": len(list), "candidates": cands}
}
