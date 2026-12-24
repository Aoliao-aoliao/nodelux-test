package tasks

import (
	"context"
	"crypto/tls"
	"encoding/base64"
	"errors"
	"io"
	"net"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"nodelux/internal/protocol"
)

// 流媒体与 AI 服务可用性检测：从节点本机访问各平台的页面，按返回内容判断。
// 平台随时可能改页面，结果是"尽力判断"，拿不准的标 unknown。

type svcDef struct {
	ID, Name, Group string
	Check           func(ctx context.Context, c *http.Client) (status, region, reason string)
}

const ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

type page struct {
	Code  int
	URL   string
	Body  string
	Hdr   http.Header
	Error error
}

func fetch(ctx context.Context, c *http.Client, url string) page {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return page{Error: err}
	}
	req.Header.Set("User-Agent", ua)
	req.Header.Set("Accept-Language", "en-US,en;q=0.9")
	req.Header.Set("Accept", "text/html,application/json;q=0.9,*/*;q=0.8")
	resp, err := c.Do(req)
	if err != nil {
		return page{Error: err}
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	return page{Code: resp.StatusCode, URL: resp.Request.URL.String(), Body: string(b), Hdr: resp.Header}
}

func netErr(p page) (string, string, string) {
	return "network_error", "", "无法连接：" + shortErr(p.Error)
}

func shortErr(err error) string {
	s := err.Error()
	switch {
	case strings.Contains(s, "timeout") || strings.Contains(s, "deadline"):
		return "超时"
	case strings.Contains(s, "no such host"):
		return "域名解析失败"
	case strings.Contains(s, "refused"):
		return "连接被拒绝"
	case strings.Contains(s, "reset"):
		return "连接被重置"
	case strings.Contains(s, "network is unreachable") || strings.Contains(s, "no route"):
		return "网络不可达"
	}
	if len(s) > 80 {
		s = s[:80]
	}
	return s
}

func find(re *regexp.Regexp, s string) string {
	if m := re.FindStringSubmatch(s); len(m) > 1 {
		return strings.ToUpper(m[1])
	}
	return ""
}

// exitCountry 本机出口所在国家（Cloudflare trace）。
func exitCountry(ctx context.Context, c *http.Client) string {
	return cfTrace(ctx, c, "www.cloudflare.com")
}

// cfTrace 走 Cloudflare 的 trace 拿出口所在地区。
func cfTrace(ctx context.Context, c *http.Client, host string) string {
	p := fetch(ctx, c, "https://"+host+"/cdn-cgi/trace")
	return find(reLoc, p.Body)
}

var (
	reLoc       = regexp.MustCompile(`(?m)^loc=([A-Z]{2})`)
	reNFRegion  = regexp.MustCompile(`netflix\.com/([a-z]{2})(?:-[a-z]{2})?/title`)
	reNFCountry = regexp.MustCompile(`"requestCountry":\{"id":"([A-Z]{2})"`)
	reYTRegion  = regexp.MustCompile(`"INNERTUBE_CONTEXT_GL":"([A-Z]{2})"`)
	reYTRegion2 = regexp.MustCompile(`"countryCode":"([A-Z]{2})"`)
	rePrime     = regexp.MustCompile(`"currentTerritory":"([A-Z]{2})"`)
	reTikTok    = regexp.MustCompile(`"region":"([A-Z]{2})"`)
	reSteam     = regexp.MustCompile(`"priceCurrency" content="([A-Z]{3})"`)
	rePathCC    = regexp.MustCompile(`^https?://[^/]+/([a-z]{2})(?:[/-]|$)`)
	reViu       = regexp.MustCompile(`/ott/([a-z]{2})`)
	reSpotify   = regexp.MustCompile(`"(?:geoCountry|market)":"([A-Z]{2})"`)
	reSpotifyB  = regexp.MustCompile(`id="appServerConfig"[^>]*>([A-Za-z0-9+/=]+)<`)
	reDisney    = regexp.MustCompile(`"location":"([A-Z]{2})"`)
	reGemini    = regexp.MustCompile(`,2,1,200,"([A-Z]{3})"`) // 谷歌认为你在哪个国家
)

// geminiOff 谷歌公布的 Gemini 网页版支持名单里没有的国家和地区；中国大陆只对 Workspace 企业用户开放。
var geminiOff = map[string]string{"CHN": "CN", "RUS": "RU", "BLR": "BY", "IRN": "IR", "PRK": "KP", "CUB": "CU", "SYR": "SY", "AFG": "AF"}

var services = []svcDef{
	{"globe:9", "Netflix", "globe", func(ctx context.Context, c *http.Client) (string, string, string) {
		// 81280792 是非自制剧（有授权才能看），70143836 是《绝命毒师》
		a := fetch(ctx, c, "https://www.netflix.com/title/81280792")
		if a.Error != nil {
			return netErr(a)
		}
		region := find(reNFRegion, a.URL)
		if region == "" {
			region = find(reNFCountry, a.Body)
		}
		if a.Code == 403 {
			return "banned", "", "IP 被 Netflix 封禁"
		}
		if a.Code == 200 {
			if region == "" {
				region = "US"
			}
			return "unlocked", region, ""
		}
		b := fetch(ctx, c, "https://www.netflix.com/title/70143836")
		if b.Error == nil && b.Code == 200 {
			return "unlocked", region, ""
		}
		return "restricted", region, "仅自制剧"
	}},
	{"globe:6", "Disney+", "globe", func(ctx context.Context, c *http.Client) (string, string, string) {
		p := fetch(ctx, c, "https://www.disneyplus.com/")
		if p.Error != nil {
			return netErr(p)
		}
		if strings.Contains(p.URL, "unavailable") || strings.Contains(p.URL, "preview") || p.Code == 403 {
			return "blocked", "", "所在地区未开通"
		}
		if p.Code == 200 {
			return "unlocked", find(reDisney, p.Body), ""
		}
		return "unknown", "", "HTTP " + strconv.Itoa(p.Code)
	}},
	{"globe:1", "Prime Video", "globe", func(ctx context.Context, c *http.Client) (string, string, string) {
		p := fetch(ctx, c, "https://www.primevideo.com/")
		if p.Error != nil {
			return netErr(p)
		}
		if r := find(rePrime, p.Body); r != "" {
			return "unlocked", r, ""
		}
		if strings.Contains(p.Body, "isServiceRestricted") {
			return "blocked", "", "所在地区未开通"
		}
		return "unknown", "", "未识别到地区"
	}},
	{"globe:21", "YouTube Premium", "globe", func(ctx context.Context, c *http.Client) (string, string, string) {
		p := fetch(ctx, c, "https://www.youtube.com/premium")
		if p.Error != nil {
			return netErr(p)
		}
		region := find(reYTRegion, p.Body)
		if region == "" {
			region = find(reYTRegion2, p.Body)
		}
		if strings.Contains(p.Body, "www.google.cn") {
			return "blocked", "CN", "被重定向到中国站"
		}
		if strings.Contains(p.Body, "Premium is not available in your country") {
			return "blocked", region, "所在地区未开通"
		}
		if strings.Contains(p.Body, "ad-free") || strings.Contains(p.Body, "YouTube Premium") {
			return "unlocked", region, ""
		}
		return "unknown", region, "页面内容无法识别"
	}},
	{"globe:12", "Spotify", "globe", func(ctx context.Context, c *http.Client) (string, string, string) {
		p := fetch(ctx, c, "https://open.spotify.com/")
		if p.Error != nil {
			return netErr(p)
		}
		if p.Code == 200 {
			body := p.Body
			if m := reSpotifyB.FindStringSubmatch(body); m != nil { // 地区写在一段 base64 的配置里
				if b, err := base64.StdEncoding.DecodeString(m[1]); err == nil {
					body = string(b)
				}
			}
			return "unlocked", find(reSpotify, body), ""
		}
		if p.Code == 403 || p.Code == 451 {
			return "blocked", "", "所在地区不可用"
		}
		return "unknown", "", "HTTP " + strconv.Itoa(p.Code)
	}},
	{"globe:14", "TikTok", "globe", func(ctx context.Context, c *http.Client) (string, string, string) {
		p := fetch(ctx, c, "https://www.tiktok.com/explore")
		if p.Error != nil {
			return netErr(p)
		}
		if r := find(reTikTok, p.Body); r != "" {
			return "unlocked", r, ""
		}
		if p.Code == 403 || strings.Contains(p.URL, "not-available") {
			return "blocked", "", "所在地区不可用"
		}
		return "unknown", "", "未识别到地区"
	}},
	{"sea:1", "Max", "sea", func(ctx context.Context, c *http.Client) (string, string, string) {
		p := fetch(ctx, c, "https://www.max.com/")
		if p.Error != nil {
			return netErr(p)
		}
		loc := exitCountry(ctx, c)
		if strings.Contains(p.URL, "geo-availability") || strings.Contains(p.URL, "unavailable") || p.Code == 403 {
			return "blocked", loc, "所在地区未开通"
		}
		if r := find(rePathCC, p.URL); r != "" {
			return "unlocked", r, ""
		}
		if p.Code == 200 {
			return "unlocked", loc, ""
		}
		return "unknown", loc, "HTTP " + strconv.Itoa(p.Code)
	}},
	{"globe:16", "Viu", "globe", func(ctx context.Context, c *http.Client) (string, string, string) {
		p := fetch(ctx, c, "https://www.viu.com/")
		if p.Error != nil {
			return netErr(p)
		}
		if strings.Contains(p.URL, "no-service") {
			return "blocked", "", "所在地区未开通"
		}
		if r := find(reViu, p.URL); r != "" {
			return "unlocked", r, ""
		}
		return "unknown", "", "未识别到地区"
	}},
	{"na:17", "Hulu", "na", func(ctx context.Context, c *http.Client) (string, string, string) {
		// Hulu 只在美国提供，页面本身在海外也能打开，所以按出口所在地判断
		loc := exitCountry(ctx, c)
		if loc == "" {
			return "unknown", "", "无法确定出口所在地"
		}
		if loc != "US" {
			return "blocked", loc, "仅限美国"
		}
		p := fetch(ctx, c, "https://www.hulu.com/welcome")
		if p.Error != nil {
			return netErr(p)
		}
		if strings.Contains(p.URL, "unavailable") || p.Code == 403 {
			return "blocked", loc, "IP 被识别为非美国住宅网络"
		}
		return "unlocked", "US", ""
	}},
	{"globe:13", "Steam", "globe", func(ctx context.Context, c *http.Client) (string, string, string) {
		p := fetch(ctx, c, "https://store.steampowered.com/app/761830")
		if p.Error != nil {
			return netErr(p)
		}
		if cur := find(reSteam, p.Body); cur != "" {
			return "unlocked", cur, "货币 " + cur
		}
		return "unknown", "", "未识别到货币"
	}},
	{"ai:1", "ChatGPT", "ai", func(ctx context.Context, c *http.Client) (string, string, string) {
		a := fetch(ctx, c, "https://api.openai.com/compliance/cookie_requirements")
		b := fetch(ctx, c, "https://ios.chat.openai.com/")
		if a.Error != nil && b.Error != nil {
			return netErr(a)
		}
		loc := cfTrace(ctx, c, "chatgpt.com")
		if strings.Contains(a.Body, "unsupported_country") || strings.Contains(b.Body, "unsupported_country") {
			return "blocked", loc, "所在地区不支持"
		}
		if strings.Contains(b.Body, "VPN") {
			return "restricted", loc, "仅网页版可用（App 检测到 VPN）"
		}
		return "unlocked", loc, ""
	}},
	{"ai:2", "Claude", "ai", func(ctx context.Context, c *http.Client) (string, string, string) {
		p := fetch(ctx, c, "https://claude.ai/")
		if p.Error != nil {
			return netErr(p)
		}
		loc := cfTrace(ctx, c, "claude.ai")
		if strings.Contains(p.URL, "unavailable-in-region") {
			return "blocked", loc, "所在地区不支持"
		}
		if p.Code == 200 || p.Code == 403 && loc != "" {
			return "unlocked", loc, ""
		}
		return "unknown", loc, "HTTP " + strconv.Itoa(p.Code)
	}},
	{"ai:4", "Gemini", "ai", func(ctx context.Context, c *http.Client) (string, string, string) {
		p := fetch(ctx, c, "https://gemini.google.com/")
		if p.Error != nil {
			return netErr(p)
		}
		cc := find(reGemini, p.Body)
		if geminiOff[cc] != "" || strings.Contains(p.Body, "not available in your country") || strings.Contains(p.Body, "isn't currently supported in your country") {
			return "blocked", geminiOff[cc], "所在地区不支持"
		}
		if cc != "" || strings.Contains(p.Body, "45631641,null,true") {
			return "unlocked", "", ""
		}
		if p.Code == 200 {
			return "unknown", "", "页面内容无法识别"
		}
		return "unknown", "", "HTTP " + strconv.Itoa(p.Code)
	}},
	{"ai:3", "Copilot", "ai", func(ctx context.Context, c *http.Client) (string, string, string) {
		p := fetch(ctx, c, "https://copilot.microsoft.com/")
		if p.Error != nil {
			return netErr(p)
		}
		if strings.Contains(strings.ToLower(p.Body), "not available in your region") || p.Code == 451 {
			return "blocked", "", "所在地区不支持"
		}
		if p.Code == 200 {
			return "unlocked", "", ""
		}
		return "unknown", "", "HTTP " + strconv.Itoa(p.Code)
	}},
}

// ServiceCatalog 支持检测的平台（面板展示用）。
func ServiceCatalog() []protocol.UnlockService {
	out := make([]protocol.UnlockService, 0, len(services))
	for _, s := range services {
		out = append(out, protocol.UnlockService{ID: s.ID, Name: s.Name, Group: s.Group})
	}
	return out
}

func familyClient(family string) *http.Client {
	nw := "tcp4"
	if family == "ipv6" {
		nw = "tcp6"
	}
	d := &net.Dialer{Timeout: 8 * time.Second}
	tr := &http.Transport{
		DialContext:         func(ctx context.Context, _, addr string) (net.Conn, error) { return d.DialContext(ctx, nw, addr) },
		TLSClientConfig:     &tls.Config{MinVersion: tls.VersionTLS12},
		TLSHandshakeTimeout: 8 * time.Second,
		ForceAttemptHTTP2:   true,
		MaxIdleConnsPerHost: 2,
	}
	return &http.Client{Transport: tr, Timeout: 15 * time.Second, CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) >= 8 {
			return errors.New("重定向过多")
		}
		return nil
	}}
}

// hasFamily 本机是否有这个协议的出口。
func hasFamily(ctx context.Context, family string) bool {
	nw, addr := "tcp4", "1.1.1.1:443"
	if family == "ipv6" {
		nw, addr = "tcp6", "[2606:4700:4700::1111]:443"
	}
	d := &net.Dialer{Timeout: 5 * time.Second}
	c, err := d.DialContext(ctx, nw, addr)
	if err != nil {
		return false
	}
	c.Close()
	return true
}

// RunUnlock 并发检测各平台。
func RunUnlock(ctx context.Context, p protocol.UnlockParams) (*protocol.UnlockResult, error) {
	fam := p.Family
	if fam != "ipv6" {
		fam = "ipv4"
	}
	want := map[string]bool{}
	for _, id := range p.Services {
		want[id] = true
	}
	res := &protocol.UnlockResult{Family: fam, CheckedAt: time.Now().UnixMilli()}
	var picked []svcDef
	for _, s := range services {
		if len(want) == 0 || want[s.ID] {
			picked = append(picked, s)
		}
	}
	res.Services = make([]protocol.UnlockService, len(picked))
	if !hasFamily(ctx, fam) {
		for i, s := range picked {
			st := "network_error"
			if fam == "ipv6" {
				st = "ipv6_unsupported"
			}
			res.Services[i] = protocol.UnlockService{ID: s.ID, Name: s.Name, Group: s.Group, Status: st, Reason: "本机没有 " + fam + " 出口"}
		}
		return res, nil
	}
	c := familyClient(fam)
	sem := make(chan struct{}, 4)
	var wg sync.WaitGroup
	for i, s := range picked {
		wg.Add(1)
		go func(i int, s svcDef) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			cctx, cancel := context.WithTimeout(ctx, 25*time.Second)
			defer cancel()
			st, region, reason := s.Check(cctx, c)
			res.Services[i] = protocol.UnlockService{ID: s.ID, Name: s.Name, Group: s.Group, Status: st, Region: region, Reason: reason}
		}(i, s)
	}
	wg.Wait()
	res.CheckedAt = time.Now().UnixMilli()
	return res, nil
}
