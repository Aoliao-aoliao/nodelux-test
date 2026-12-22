package server

// 命令输出脱敏（MCP 执行命令后回传结果前用）：认证头、Cookie、URL 里的 user:pass、私钥块，以及
// password / secret / token / api_key / private_key / access_key / credential / license_key 等键名的值，替换成 <REDACTED>。

import "regexp"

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
