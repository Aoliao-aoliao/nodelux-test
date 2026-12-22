package server

import (
	"net"
	"strings"
	"time"
)

// 演示站节点用的是文档保留地址（203.0.113.x 等），查不到 IP 信息。
// 演示模式下按节点名里的城市给一份示例数据，让「IP 信息」页能正常展示；不对外查询。
type demoCity struct {
	key, city, region, cc, country, continent, contCode, tz string
	lat, lon                                                float64
	asn                                                     int
	org                                                     string
}

var demoCities = []demoCity{
	{"北京", "Beijing", "Beijing", "CN", "China", "Asia", "AS", "Asia/Shanghai", 39.9042, 116.4074, 4808, "China Unicom Beijing"},
	{"上海", "Shanghai", "Shanghai", "CN", "China", "Asia", "AS", "Asia/Shanghai", 31.2304, 121.4737, 4809, "China Telecom CN2"},
	{"广州", "Guangzhou", "Guangdong", "CN", "China", "Asia", "AS", "Asia/Shanghai", 23.1291, 113.2644, 9808, "China Mobile"},
	{"香港", "Hong Kong", "Hong Kong", "HK", "Hong Kong", "Asia", "AS", "Asia/Hong_Kong", 22.3193, 114.1694, 4809, "China Telecom Global"},
	{"东京", "Tokyo", "Tokyo", "JP", "Japan", "Asia", "AS", "Asia/Tokyo", 35.6762, 139.6503, 2516, "KDDI"},
	{"大阪", "Osaka", "Osaka", "JP", "Japan", "Asia", "AS", "Asia/Tokyo", 34.6937, 135.5023, 9370, "Sakura Internet"},
	{"新加坡", "Singapore", "Singapore", "SG", "Singapore", "Asia", "AS", "Asia/Singapore", 1.3521, 103.8198, 16509, "Amazon.com"},
	{"洛杉矶", "Los Angeles", "California", "US", "United States", "North America", "NA", "America/Los_Angeles", 34.0522, -118.2437, 25820, "IT7 Networks"},
	{"圣何塞", "San Jose", "California", "US", "United States", "North America", "NA", "America/Los_Angeles", 37.3382, -121.8863, 906, "DMIT"},
	{"纽约", "New York", "New York", "US", "United States", "North America", "NA", "America/New_York", 40.7128, -74.0060, 20473, "The Constant Company"},
	{"达拉斯", "Dallas", "Texas", "US", "United States", "North America", "NA", "America/Chicago", 32.7767, -96.7970, 46475, "Limestone Networks"},
	{"法兰克福", "Frankfurt am Main", "Hesse", "DE", "Germany", "Europe", "EU", "Europe/Berlin", 50.1109, 8.6821, 24940, "Hetzner Online"},
	{"阿姆斯特丹", "Amsterdam", "North Holland", "NL", "Netherlands", "Europe", "EU", "Europe/Amsterdam", 52.3676, 4.9041, 60781, "LeaseWeb Netherlands"},
	{"伦敦", "London", "England", "GB", "United Kingdom", "Europe", "EU", "Europe/London", 51.5074, -0.1278, 20473, "The Constant Company"},
}

// demoReservedIP 文档/私有地址：真实查询必然失败。
func demoReservedIP(ip string) bool {
	p := net.ParseIP(ip)
	if p == nil {
		return false
	}
	for _, c := range []string{"192.0.2.0/24", "198.51.100.0/24", "203.0.113.0/24", "2001:db8::/32"} {
		if _, n, _ := net.ParseCIDR(c); n.Contains(p) {
			return true
		}
	}
	return p.IsPrivate() || p.IsLoopback()
}

func demoIPInfo(name, ip string) map[string]any {
	c := demoCities[0]
	for _, x := range demoCities {
		if strings.Contains(name, x.key) {
			c = x
			break
		}
	}
	flag := ""
	for _, r := range c.cc {
		flag += string(rune(0x1F1E6 + r - 'A'))
	}
	return map[string]any{
		"success": true, "geoStatus": "resolved", "cityConfidence": "normal", "geoSources": []string{"演示数据"}, "attributions": []any{},
		"country": c.country, "countryCode": c.cc, "countryNameZh": countryZh[c.cc], "continent": c.continent, "continentCode": c.contCode,
		"emojiFlag": flag, "flag": nil, "city": c.city, "region": c.region, "isEu": c.contCode == "EU" && c.cc != "GB",
		"latitude": c.lat, "longitude": c.lon, "postalCode": nil,
		"asn":     map[string]any{"asn": c.asn, "name": c.org, "route": ip, "domain": "", "type": "hosting"},
		"asnName": c.org, "organization": c.org, "timezone": tzInfo(c.tz), "currency": nil, "callingCode": nil,
		"languages": []any{}, "company": map[string]any{"name": c.org, "type": "hosting"},
		"threat":           map[string]any{"isDatacenter": true, "isHosting": true, "isProxy": false, "isVpn": false, "isTor": false},
		"aggregatedScores": nil, "divergence": map[string]any{"hasConflict": false, "fields": []any{}},
		"evidence": []any{}, "providerStats": providerStats([]map[string]any{{"name": "演示数据", "success": true}}),
		"provider": "演示数据", "limited": false, "historyWarning": nil, "queriedAt": time.Now().UnixMilli(), "queriedIP": ip,
	}
}
