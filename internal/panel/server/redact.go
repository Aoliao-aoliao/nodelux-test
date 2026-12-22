package server

// 命令输出脱敏（MCP 执行命令后回传结果前用）：认证头、Cookie、URL 里的 user:pass、私钥块，以及
// password / secret / token / api_key / private_key / access_key / credential / license_key 等键名的值，替换成 <REDACTED>。

import (
	"net/netip"
	"regexp"
	"strings"
)

var redactRules = []struct {
	re  *regexp.Regexp
	rep string
}{
	{regexp.MustCompile(`-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----`), "<REDACTED>"},
	{regexp.MustCompile(`(?i)(authorization\s*:\s*(?:bearer|basic|digest)\s+)[^\s"']+`), "${1}<REDACTED>"},
	{regexp.MustCompile(`(?i)((?:set-)?cookie\s*:\s*)[^\r\n]+`), "${1}<REDACTED>"},
	{regexp.MustCompile(`(?i)\b([a-z][a-z0-9+.-]*://[^/\s:@'"]+:)[^@\s/'"]+@`), "${1}<REDACTED>@"},
	{regexp.MustCompile(`(?i)\b([a-z0-9_.-]*(?:password|passwd|secret|token|api[_-]?key|private[_-]?key|access[_-]?key|credential|license[_-]?key)[a-z0-9_.-]*["']?\s*[:=]\s*["']?)([^\s"',;&]{3,})`), "${1}<REDACTED>"},
}

func maskCommandOutput(s string) string {
	for _, r := range redactRules {
		s = r.re.ReplaceAllString(s, r.rep)
	}
	return s
}

var (
	ip4Re     = regexp.MustCompile(`\b(?:\d{1,3}\.){3}\d{1,3}\b`)
	ip6Re     = regexp.MustCompile(`[0-9A-Fa-f]*:[0-9A-Fa-f:]*:[0-9A-Fa-f:]*`)
	urlTailRe = regexp.MustCompile(`(?i)\b([a-z][a-z0-9+.-]*://[^\s/"'?#]+)[!#-&(-~]*`)
	mailRe    = regexp.MustCompile(`[\w.+-]+@[\w-]+(?:\.[\w-]+)+`)
	dottedRe  = regexp.MustCompile(`(?i)\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}\b`)
	publicRe  = regexp.MustCompile(`(?i)(^|\.)(github\.com|githubusercontent\.com|telegram\.org|jsdelivr\.net|ipwho\.is|db-ip\.com)$`)
)

// hideIPs 把文字里的 IPv4、IPv6 换成 ***。
func hideIPs(s string) string {
	s = ip4Re.ReplaceAllString(s, "***")
	return ip6Re.ReplaceAllStringFunc(s, func(x string) string {
		pre, tail := "", ""
		if strings.HasPrefix(x, ":") && !strings.HasPrefix(x, "::") { // 前面标点的冒号
			pre, x = ":", x[1:]
		}
		if strings.HasSuffix(x, ":") && !strings.HasSuffix(x, "::") {
			tail, x = ":", x[:len(x)-1]
		}
		if a, err := netip.ParseAddr(x); err != nil || !a.Is6() { // 时间（12:30:05）、MAC 地址不算
			return pre + x + tail
		}
		return pre + "***" + tail
	})
}

// hideHosts 发给别人看之前用：IP、邮箱、域名打码，网址去掉后面的路径（里面可能有令牌）。
// 常见公共服务的域名留着，好判断是连不上谁。
func hideHosts(s string) string {
	s = hideIPs(mailRe.ReplaceAllString(urlTailRe.ReplaceAllString(s, "$1"), "***@***"))
	var b strings.Builder
	last := 0
	for _, m := range dottedRe.FindAllStringIndex(s, -1) {
		h, before := s[m[0]:m[1]], s[:m[0]]
		if publicRe.MatchString(h) || strings.HasSuffix(before, `\`) || strings.HasSuffix(before, "/") && !strings.HasSuffix(before, "//") {
			continue // 公共服务，或者只是文件路径
		}
		b.WriteString(s[last:m[0]] + "***")
		last = m[1]
	}
	return b.String() + s[last:]
}
