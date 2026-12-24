package tasks

import (
	"context"
	"encoding/base64"
	"io"
	"net/http"
	"slices"
	"strings"
	"testing"
)

type fakePage string

func (f fakePage) RoundTrip(r *http.Request) (*http.Response, error) {
	return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(string(f))), Request: r}, nil
}

// 各平台网页里写着地区的那一小段。
func TestUnlockPages(t *testing.T) {
	for _, c := range []struct{ name, page, status, region string }{
		{"Gemini", `["",2,1,200,"SGP",null,null]`, "unlocked", ""},
		{"Gemini", `["",2,1,200,"HKG",null,null]`, "unlocked", ""},
		{"Gemini", `["",2,1,200,"CHN",null,null]`, "blocked", "CN"},
		{"Gemini", `<title>Google</title>`, "unknown", ""},
		{"Spotify", `<script id="appServerConfig" type="text/plain">` + base64.StdEncoding.EncodeToString([]byte(`{"market":"SG","locale":{}}`)) + `</script>`, "unlocked", "SG"},
		{"Spotify", `{"geoCountry":"JP"}`, "unlocked", "JP"},
		{"Spotify", `<title>Spotify</title>`, "unlocked", ""},
		{"Disney+", `{"urlLanguage":"en","urlRegion":"us","location":"SG","pathname":"/"}`, "unlocked", "SG"},
	} {
		i := slices.IndexFunc(services, func(s svcDef) bool { return s.Name == c.name })
		st, region, why := services[i].Check(context.Background(), &http.Client{Transport: fakePage(c.page)})
		if st != c.status || region != c.region {
			t.Errorf("%s 网页是 %.40q：%s %q（%s），应该是 %s %q", c.name, c.page, st, region, why, c.status, c.region)
		}
	}
}
