package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"nodelux/internal/panel/store"
)

// IP 信息：节点公网 IP 的归属地、ASN、机房判断。数据来自 ipwho.is（免费、无需密钥），
// 结果缓存在 nq_kv（ipinfo.<sid>），24 小时内复用；管理员可"立即查询"强制刷新。

type ipInfoCache struct {
	Data    map[string]any   `json:"data"`
	History []map[string]any `json:"history"`
}

var (
	ipInfoMu   sync.Mutex
	ipInfoBusy = map[string]*ipInfoLock{} // 每台节点一把锁：一台查得慢，不耽误别的
	ipInfoSem  = make(chan struct{}, 4)   // 同时最多查 4 台
)

type ipInfoLock struct {
	mu     sync.Mutex
	failIP string
	failAt time.Time
	err    error
}

func ipInfoLockOf(sid string) *ipInfoLock {
	ipInfoMu.Lock()
	defer ipInfoMu.Unlock()
	l := ipInfoBusy[sid]
	if l == nil {
		l = &ipInfoLock{}
		ipInfoBusy[sid] = l
	}
	return l
}

// withHistory 补上节点名和查询记录（新的在前）；旧缓存里的时区是一段文字，换成页面要的格式。
func (c *ipInfoCache) withHistory(name string) map[string]any {
	h := slices.Clone(c.History)
	slices.Reverse(h)
	c.Data["serverName"], c.Data["history"] = name, h
	if tz, okS := c.Data["timezone"].(string); okS {
		c.Data["timezone"] = tzInfo(tz)
	}
	return c.Data
}

func tzInfo(name string) any {
	if name == "" {
		return nil
	}
	return map[string]any{"name": name}
}

var hostingWords = []string{"cloud", "host", "server", "data center", "datacenter", "idc", "vps", "amazon", "google", "microsoft",
	"alibaba", "tencent", "huawei", "oracle", "digitalocean", "linode", "akamai", "vultr", "ovh", "hetzner", "contabo", "choopa",
	"leaseweb", "cloudflare", "m247", "colo", "云", "数据"}

// ipLookupErr 查询网站连不上的原因，不带网址：里面有节点的 IP。
func ipLookupErr(err error) error {
	var ue *url.Error
	if errors.As(err, &ue) {
		if ue.Timeout() {
			return errors.New("查询网站 ipwho.is 没有回应")
		}
		err = ue.Err
	}
	return errors.New("连不上查询网站 ipwho.is：" + zhNetErr(err))
}

func (s *Server) ipLookup(ctx context.Context, ip string) (map[string]any, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "GET", "https://ipwho.is/"+ip+"?lang=zh-CN", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Nodelux-Panel")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, ipLookupErr(err)
	}
	defer resp.Body.Close()
	var w struct {
		Success       bool    `json:"success"`
		Message       string  `json:"message"`
		Continent     string  `json:"continent"`
		ContinentCode string  `json:"continent_code"`
		Country       string  `json:"country"`
		CountryCode   string  `json:"country_code"`
		Region        string  `json:"region"`
		City          string  `json:"city"`
		Lat           float64 `json:"latitude"`
		Lon           float64 `json:"longitude"`
		IsEU          bool    `json:"is_eu"`
		Postal        string  `json:"postal"`
		Calling       string  `json:"calling_code"`
		Flag          struct {
			Emoji string `json:"emoji"`
		} `json:"flag"`
		Conn struct {
			ASN    int    `json:"asn"`
			Org    string `json:"org"`
			ISP    string `json:"isp"`
			Domain string `json:"domain"`
		} `json:"connection"`
		TZ struct {
			ID string `json:"id"`
		} `json:"timezone"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&w); err != nil {
		return nil, fmt.Errorf("查询网站 ipwho.is 返回的内容不对（HTTP %d）", resp.StatusCode)
	}
	if !w.Success {
		if w.Message == "Reserved range" {
			return nil, errors.New("这是内网或保留地址，查不到归属地")
		}
		return nil, fmt.Errorf("查询网站 ipwho.is 没有给出结果（%s）", w.Message)
	}
	org := w.Conn.ISP
	if org == "" {
		org = w.Conn.Org
	}
	low := strings.ToLower(org + " " + w.Conn.Org + " " + w.Conn.Domain)
	hosting := false
	for _, k := range hostingWords {
		if strings.Contains(low, k) {
			hosting = true
			break
		}
	}
	typ := "isp"
	if hosting {
		typ = "hosting"
	}
	cc := strings.ToUpper(w.CountryCode)
	zh := countryZh[cc]
	asn := map[string]any{"asn": w.Conn.ASN, "name": w.Conn.Org, "route": ip, "domain": w.Conn.Domain, "type": typ}
	now := time.Now().UnixMilli()
	evidence := []map[string]any{}
	threat := map[string]any{"isDatacenter": hosting, "isHosting": hosting}
	providers := []map[string]any{{"name": "ipwho.is", "success": true}}
	if px, hs, err := ipAPIFlags(ctx, ip); err == nil {
		threat["isProxy"], threat["isVpn"], threat["isTor"] = px, false, false
		if px { // 对方只说"是代理、VPN 或 Tor 之一"，分不出是哪种
			threat["isVpn"], threat["isTor"] = nil, nil
		}
		threat["isHosting"], threat["isDatacenter"] = hs || hosting, hs || hosting
		hosting = hs || hosting
		providers = append(providers, map[string]any{"name": "ip-api.com", "success": true})
		evidence = append(evidence, map[string]any{"provider": "ip-api.com", "field": "isProxy", "value": px},
			map[string]any{"provider": "ip-api.com", "field": "isHosting", "value": hs})
	} else {
		providers = append(providers, map[string]any{"name": "ip-api.com", "success": false})
	}
	if hosting {
		typ = "hosting"
		asn["type"] = typ
	}
	return map[string]any{
		"success": true, "geoStatus": "resolved", "cityConfidence": "normal", "geoSources": []string{"ipwho.is"}, "attributions": []any{},
		"country": w.Country, "countryCode": cc, "countryNameZh": zh, "continent": w.Continent, "continentCode": w.ContinentCode,
		"emojiFlag": nilIfEmpty(w.Flag.Emoji), "flag": nil, "city": w.City, "region": w.Region, "isEu": w.IsEU,
		"latitude": w.Lat, "longitude": w.Lon, "postalCode": nilIfEmpty(w.Postal),
		"asn": asn, "asnName": w.Conn.Org, "organization": org, "timezone": tzInfo(w.TZ.ID), "currency": nil, "callingCode": callingCode(w.Calling),
		"languages": []any{}, "company": map[string]any{"name": org, "type": typ},
		// 代理/VPN/机房来自 ip-api.com；风险分两家免费源都不提供，保持"未确定"，不编造。
		"threat":           threat,
		"aggregatedScores": nil, "divergence": map[string]any{"hasConflict": false, "fields": []any{}},
		"evidence": evidence, "providerStats": providerStats(providers),
		"provider": "ipwho.is", "limited": false, "historyWarning": nil, "queriedAt": now, "queriedIP": ip,
	}, nil
}

func nodeIP(hostField, ipv6 string) string {
	if hostField != "" {
		return hostField
	}
	return ipv6
}

// ipInfo 读缓存；没有缓存或过期（force 时总是）就重新查询。
var errNoPublicIP = errors.New("这台节点没有公网 IP")

// publicNodeIP 查归属用的公网 IP：主机地址是域名就先解析，内网地址不算；都没有返回空。
func publicNodeIP(ctx context.Context, v *store.Server) string {
	for _, h := range []string{v.Host, v.IPv6} {
		h = strings.Trim(strings.TrimSpace(h), "[]")
		switch {
		case h == "":
		case net.ParseIP(h) != nil:
			if isPublicIP(h) || demoEnabled() && demoReservedIP(h) {
				return h
			}
		case validHost(h):
			c, cancel := context.WithTimeout(ctx, 3*time.Second)
			ips, _ := net.DefaultResolver.LookupIPAddr(c, h)
			cancel()
			for _, ip := range ips {
				if isPublicIP(ip.IP.String()) {
					return ip.IP.String()
				}
			}
		}
	}
	return ""
}

func (s *Server) ipInfo(ctx context.Context, sid, ip, name string, force bool) (map[string]any, error) {
	lk := ipInfoLockOf(sid)
	lk.mu.Lock()
	defer lk.mu.Unlock()
	key := "ipinfo." + sid
	var c ipInfoCache
	lack := unread()
	has := s.nq.GetKV(key, &c) && c.Data != nil
	if !has && lack() { // 不知道以前查过没有：当成没查过，存回去时以前的记录就没了
		return nil, errUnread
	}
	if has && !force {
		at, _ := c.Data["queriedAt"].(float64)
		if c.Data["queriedIP"] == ip && time.Since(time.UnixMilli(int64(at))) < 24*time.Hour {
			return c.withHistory(name), nil
		}
	}
	if ip == "" {
		return nil, errNoPublicIP
	}
	var d map[string]any
	var err error
	switch {
	case demoEnabled() && demoReservedIP(ip):
		d = demoIPInfo(name, ip)
	case !force && lk.failIP == ip && time.Since(lk.failAt) < 5*time.Minute: // 刚查失败过，别每打开一次页面就再等一遍
		err = lk.err
	default:
		select {
		case ipInfoSem <- struct{}{}:
			d, err = s.ipLookup(ctx, ip)
			<-ipInfoSem
		case <-ctx.Done():
			return nil, ctx.Err()
		}
		if err != nil && ctx.Err() == nil {
			lk.failIP, lk.failAt, lk.err = ip, time.Now(), err
			s.log.Warn("IP 信息查询失败", "node", name, "err", strings.ReplaceAll(err.Error(), ip, "…"))
		}
	}
	if err != nil {
		if has { // 查询失败时保留上次结果
			d = c.withHistory(name)
			d["historyWarning"] = "IP 信息更新失败，已保留上次结果"
			return d, nil
		}
		return nil, err
	}
	lk.failIP = ""
	c.History = append(c.History, map[string]any{"queriedAt": d["queriedAt"], "riskScore": nil, "confidence": nil, "riskLevel": nil})
	if len(c.History) > 30 {
		c.History = c.History[len(c.History)-30:]
	}
	c.Data = d
	_ = s.nq.SetKV(key, c)
	if _, err := s.store.Server(sid); errors.Is(err, store.ErrNotFound) { // 查的时候节点被删掉了，刚存的也不留
		_ = s.nq.DropKV(key)
	}
	return c.withHistory(name), nil
}

// 访客看不到具体 IP、ASN、运营商等敏感字段。
func redactIPInfo(d map[string]any) map[string]any {
	out := map[string]any{}
	for _, k := range []string{"success", "geoStatus", "cityConfidence", "geoSources", "attributions", "country", "countryCode", "countryNameZh",
		"continent", "continentCode", "emojiFlag", "flag", "city", "region", "isEu", "latitude", "longitude", "threat", "aggregatedScores",
		"divergence", "provider", "history", "historyWarning", "queriedAt", "serverName"} {
		out[k] = d[k]
	}
	out["queriedIP"] = nil
	out["limited"] = true
	out["limitedReason"] = "非管理员权限，敏感信息已隐藏"
	return out
}

func (s *Server) apiIPInfo(w http.ResponseWriter, r *http.Request) {
	v, err := s.visibleNode(r, r.PathValue("sid"))
	if err != nil {
		nodeErr(w, err)
		return
	}
	d, err := s.ipInfo(r.Context(), v.SID, publicNodeIP(r.Context(), v), v.Name, false)
	if errors.Is(err, errNoPublicIP) { // 不是出错，页面显示"暂无"
		ok(w, nil)
		return
	}
	if errors.Is(err, errUnread) {
		fail(w, 503, "DB_READ_FAILED", dbDownText)
		return
	}
	if err != nil {
		msg := "IP 信息暂时读取不到，请稍后再试"
		if s.currentSession(r) != nil { // 报错原文里有节点的 IP，只给管理员看
			msg = err.Error() // 只回原因：页面会在前面加上「读取 IP 信息失败：」
		}
		fail(w, 424, "IP_INFO_FAILED", msg)
		return
	}
	if s.currentSession(r) == nil {
		d = redactIPInfo(d)
	}
	ok(w, d)
}

func (s *Server) apiIPRefresh(w http.ResponseWriter, r *http.Request) {
	v, err := s.store.Server(r.PathValue("sid"))
	if err != nil {
		nodeErr(w, err)
		return
	}
	d, err := s.ipInfo(r.Context(), v.SID, publicNodeIP(r.Context(), v), v.Name, true)
	if errors.Is(err, errUnread) {
		fail(w, 503, "DB_READ_FAILED", dbDownText)
		return
	}
	if err != nil {
		fail(w, 424, "IP_INFO_FAILED", err.Error()) // 只回原因：页面会在前面加上「更新 IP 信息失败：」，这里再带一遍就说了两遍
		return
	}
	okMsg(w, "IP 信息已更新", d)
}

func callingCode(c string) any {
	c = strings.TrimPrefix(c, "+")
	if c == "" {
		return nil
	}
	return "+" + c
}

// ipAPIFlags 第二数据源：是否代理/VPN/Tor 出口、是否机房 IP。
func ipAPIFlags(ctx context.Context, ip string) (proxy, hosting bool, err error) {
	req, err := http.NewRequestWithContext(ctx, "GET", "http://ip-api.com/json/"+ip+"?fields=status,message,proxy,hosting", nil)
	if err != nil {
		return false, false, err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return false, false, err
	}
	defer resp.Body.Close()
	var v struct {
		Status  string `json:"status"`
		Message string `json:"message"`
		Proxy   bool   `json:"proxy"`
		Hosting bool   `json:"hosting"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&v); err != nil {
		return false, false, err
	}
	if v.Status != "success" {
		return false, false, fmt.Errorf("%s", v.Message)
	}
	return v.Proxy, v.Hosting, nil
}

func providerStats(ps []map[string]any) map[string]any {
	okN := 0
	for _, p := range ps {
		if p["success"] == true {
			okN++
		}
	}
	return map[string]any{"total": len(ps), "successful": okN, "failed": len(ps) - okN, "providers": ps}
}
