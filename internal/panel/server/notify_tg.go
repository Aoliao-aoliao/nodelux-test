package server

import (
	"cmp"
	"encoding/json"
	"html"
	"math"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"unicode/utf16"
	"unicode/utf8"

	"nodelux/internal/panel/store"
)

// Telegram 通知的排版：粗体标题、这台服务器的资料、出了什么事和时间，最下面一排按钮。
// 邮件和 Webhook 照旧是纯文字，见 outMsg.text。

// tgMsg 排好版的一条 Telegram 消息。
type tgMsg struct {
	rich  string              // HTML
	plain string              // 同样的内容不带排版，Telegram 不认前一种时改发它
	keys  []map[string]string // 按钮：text、url
}

// noKeys 不带按钮：验证码、登录入口里不放别的链接。
func (m tgMsg) noKeys() tgMsg {
	m.keys = nil
	return m
}

var tgEsc = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;").Replace

// tgMessage 把一条通知排成 Telegram 消息。private 为假是发到群或频道：别人也看得到，不列服务器的 IP，也不放没公开过的面板地址。
func (s *Server) tgMessage(m outMsg, sourceDisplay string, private bool) tgMsg {
	var out tgMsg
	home := s.homeURL(private)
	if home != "" {
		out.keys = append(out.keys, map[string]string{"text": "📊 进入面板", "url": home})
	}
	title, info, body, gap := m.Title, "", m.Body, "\n\n"
	if m.SID != "" {
		if v, err := s.store.Server(m.SID); err == nil { // 刚被删掉的就不列资料
			info = s.tgInfo(v, private) + "\n\n"
			if !m.OwnTitle {
				title = tgTitle(title, m.Server)
			}
			if rest, ok := strings.CutPrefix(body, "服务器「"+m.Server+"」"); ok && !m.OwnBody {
				body, gap = "状态："+rest, "\n"
			}
			if home != "" {
				out.keys = append(out.keys, map[string]string{"text": "🌐 服务器详情", "url": home + "/stats/" + url.PathEscape(m.SID) + "/"})
			}
		}
	}
	if body == "" {
		gap = ""
	}
	head := strings.TrimSpace(tgIcons(cmp.Or(m.Icon, tgTypeIcon(m))) + " " + m.Tag + title)
	foot := gap + "时间：" + m.At.In(cst).Format("2006-01-02 15:04:05") + "（北京时间）"
	from, link := "", ""
	if sourceDisplay != "none" && m.Site != "" {
		from, link = "\n来源："+m.Site, "\n来源："+tgEsc(m.Site)
		if sourceDisplay != "name" && home != "" {
			from, link = from+" ("+home+")", "\n来源：<a href=\""+html.EscapeString(home)+"\">"+tgEsc(m.Site)+"</a>"
		}
	}
	body = cutTelegram(body, tgMax-tgLen(head+info+foot+from)) // 太长时截正文，时间和来源留着
	out.rich = "<b>" + tgEsc(head) + "</b>\n\n" + tgEsc(info+body+foot) + link
	out.plain = head + "\n\n" + info + body + foot + from
	return out
}

func tgLen(s string) (n int) {
	for _, r := range s {
		n += max(1, utf16.RuneLen(r))
	}
	return n
}

// tgTitle 服务器的名字在下面单独有一行，标题里就不再写：「hk 离线」写成「服务器离线通知」，「hk：CPU达到告警线」写成「CPU达到告警线」。
func tgTitle(title, name string) string {
	rest, ok := strings.CutPrefix(title, name)
	switch {
	case name == "":
		return title
	case !ok:
		return strings.TrimSuffix(title, "："+name)
	case rest == " 离线":
		return "服务器离线通知"
	case rest == " 恢复在线":
		return "服务器上线通知"
	}
	for _, sep := range []string{"：", " → "} {
		if x, has := strings.CutPrefix(rest, sep); has && x != "" {
			return x
		}
	}
	if x, has := strings.CutPrefix(rest, " "); has && x != "" {
		return "服务器" + x
	}
	return title
}

// tgInfo 一台服务器的资料；ip 为假时不列 IP。
func (s *Server) tgInfo(v *store.Server, ip bool) string {
	name := v.Name
	if f := flagOf(v.LocationCode); f != "" {
		name += " [" + f + "]"
	}
	out := []string{"服务器：" + name}
	if c := s.tgSpec(v); c != "" {
		out = append(out, "配置："+c)
	}
	if p, ok := s.nodePublicIP(v.SID); ok && ip {
		out = append(out, "IPv4："+cmp.Or(p.V4, "无"), "IPv6："+cmp.Or(p.V6, "无"))
	}
	limit := "不限"
	if v.TrafficLimit > 0 {
		limit = humanBytes(v.TrafficLimit, unitBase(v)) + "（" + trafficDirZh[v.TrafficDirection()] + "）"
	}
	return strings.Join(append(out, "流量限额："+limit), "\n")
}

// trafficDirZh 流量怎么算，和后台「统计方向」的叫法一样。
var trafficDirZh = map[string]string{"both": "双向", "out": "仅出站", "in": "仅入站", "max": "取较大"}

// tgSpec 核数 / 内存 / 硬盘，例如 2C / 2G / 15G。面板启动以后还没上报过的，只知道核数。
func (s *Server) tgSpec(v *store.Server) string {
	var hi struct {
		CPUCores int `json:"cpuCores"`
	}
	_ = json.Unmarshal(v.HostInfo, &hi)
	out := []string{}
	if hi.CPUCores > 0 {
		out = append(out, strconv.Itoa(hi.CPUCores)+"C")
	}
	l, _ := s.hub.Get(v.SID)
	disk := uint64(0)
	if d := l.Stat.DiskSummary; d != nil {
		disk = d.Total
	} else if d := l.Stat.Disk; d != nil {
		disk = d.Total
	}
	for _, b := range []uint64{l.Stat.Mem.Virtual.Total, disk} {
		if b > 0 {
			out = append(out, sizeShort(b))
		}
	}
	return strings.Join(out, " / ")
}

// sizeShort 内存、硬盘的大小取整：1.9 GB 写成 2G，不到 768 MB 的写成多少 M，1000 GB 以上的写成多少 T。
func sizeShort(b uint64) string {
	g := float64(b) / (1 << 30)
	switch {
	case g < 0.75:
		return fmtNum(math.Round(g*1024)) + "M"
	case g < 1000:
		return fmtNum(math.Round(g)) + "G"
	}
	return fmtNum(math.Round(g/1024*10)/10) + "T"
}

// flagOf 国家代码换成国旗表情，例如 HK 换成 🇭🇰。
func flagOf(cc string) string {
	if len(cc) != 2 {
		return ""
	}
	out := ""
	for _, r := range strings.ToUpper(cc) {
		if r < 'A' || r > 'Z' {
			return ""
		}
		out += string(0x1F1E6 + r - 'A')
	}
	return out
}

// tgIcons 一个表情的图标连写三个，在一堆消息里一眼看得出是好事还是坏事；自己填了别的字的照原样。
func tgIcons(icon string) string {
	r, n := utf8.DecodeRuneInString(icon)
	emoji := r >= 0x2190 && r < 0x2C00 || r >= 0x1F000 && r < 0x1FC00
	if emoji && strings.Trim(icon[n:], "\uFE0F") == "" {
		return icon + " " + icon + " " + icon
	}
	return icon
}

// tgTypeIcon 默认没有图标的通知在 Telegram 里用哪个；外部推来的、插件发的不加。
func tgTypeIcon(m outMsg) string {
	switch m.Type {
	case "test", "digest":
		return "🔔"
	case "newServerDiscovered", "serverApproved":
		return "🆕"
	case "renewalFailed", "renewalGrace":
		return "🚨"
	case "renewalSuccess":
		return "✅"
	case "storageCapacity", "storageGrowth", "backupFailed", "pluginStatus":
		return "⚠️"
	}
	return map[string]string{"billing": "💰", "security": "🔐", "summary": "📊", "alert": "🚨"}[m.Category]
}

// ---------- 按钮打开的地址 ----------

const keySeenURL = "site.seen_url"

// homeURL 面板地址：填了「站点网址」用它，前后台分开的用前台域名；都没有就用站长平时打开后台的地址，
// 那个没说过能公开，只在私聊里用。
func (s *Server) homeURL(private bool) string {
	u := ""
	_, _ = s.store.GetSetting("site.url", &u)
	if u = strings.TrimRight(strings.TrimSpace(u), "/"); u != "" {
		return u
	}
	if c := s.splitConf(); c.Enabled && c.PublicDomain != "" {
		return "https://" + c.PublicDomain
	}
	if private {
		_, _ = s.store.GetSetting(keySeenURL, &u)
	}
	return u
}

// sawAdmin 记下站长用哪个地址打开后台，见 homeURL：登录、保存时才记，只是查看的请求不写数据。
// 平时用域名、偶尔用 IP 打开一次的，记的还是域名。
func (s *Server) sawAdmin(r *http.Request) {
	u := origin(r)
	for _, h := range []string{r.Header.Get("Origin"), r.Referer()} {
		if p, err := url.Parse(h); err == nil && p.Scheme == "https" && strings.EqualFold(p.Host, reqHost(r)) {
			u = "https://" + p.Host // 反向代理没告诉面板外面是 https，浏览器知道
		}
	}
	if last := s.seenURL.Load(); last != nil && *last == u {
		return
	}
	if !validHTTPURL(u) || loopbackURL(u) {
		return
	}
	old := ""
	if _, err := s.store.GetSetting(keySeenURL, &old); err != nil {
		return
	}
	if old != u && urlRank(u) >= urlRank(old) && s.store.SetSetting(keySeenURL, u) != nil {
		return
	}
	s.seenURL.Store(&u)
}

// urlRank 哪个地址更像对外用的：https 的好过 http 的，域名好过 IP。
func urlRank(u string) int {
	p, err := url.Parse(u)
	if err != nil || p.Host == "" {
		return -1
	}
	n := 0
	if p.Scheme == "https" {
		n += 2
	}
	if net.ParseIP(p.Hostname()) == nil {
		n++
	}
	return n
}
