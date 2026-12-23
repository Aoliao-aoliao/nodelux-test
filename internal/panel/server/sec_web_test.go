package server

// 安全测试：恶意文字进网页、会话、越界读文件、压缩包炸弹、日志里的密钥。

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"nodelux/internal/panel/nq"
	"nodelux/internal/panel/store"
)

const secEvil = `</script></style><img src=x onerror=alert(1)>"'><script>alert(2)</script>{{BOOTSTRAP}}{{7*7}}`

// 能存文字的地方都放上恶意内容，任何返回网页的地址都不能把它原样写进网页。
func TestSecHostileText(t *testing.T) {
	e := newSecEnv(t, "public")
	s := e.s
	e.set("site", SiteSettings{Name: secEvil})
	setPersonalization(t, s, map[string]any{
		"branding":     map[string]any{"cover": "/media/" + secEvil, "logo": "/media/" + secEvil},
		"footer":       map[string]any{"customText": secEvil, "customLinks": []any{map[string]any{"text": secEvil, "url": "javascript:alert(3)", "iconKey": secEvil}}},
		"assetPreview": map[string]any{"enabled": true, "guestVisible": true}})
	g, err := s.store.AddGroup(secEvil)
	mustDo(t, err)
	mid, err := s.store.AddMerchant(store.Merchant{Name: secEvil, AdminURL: "https://a.example", AffURL: "https://b.example"})
	mustDo(t, err)
	for _, sid := range []string{secPub, secPriv, secOff} {
		v := getNode(t, s, sid)
		v.Name, v.Notes, v.GroupIDs = secEvil+sid, secEvil, []string{g.ID}
		v.Tags = []store.Tag{{ID: "x", Name: secEvil, Color: secEvil, Icon: secEvil, Href: "javascript:alert(4)"}}
		v.SetData("billing", map[string]any{"price": 1, "currency": secEvil, "cycle": "monthly", "merchantId": mid, "note": secEvil})
		v.HostInfo = mustJSON(map[string]any{"hostname": secEvil, "platform": secEvil, "platformVersion": secEvil, "kernel": secEvil, "cpuModel": secEvil, "os": "linux", "arch": "amd64"})
		mustDo(t, s.store.SaveServer(v))
		st := secStat()
		st.Host.Hostname, st.Host.Platform, st.CPU.Model, st.Net.DeviceSelection.Selected = secEvil, secEvil, secEvil, secEvil
		s.hub.Update(sid, st, 2000)
	}
	for _, k := range []string{"tcp", "httpOpen"} {
		x := *s.nq.Target(e.ids[k])
		x.Name, x.Description = secEvil+k, secEvil
		mustDo(t, s.nq.SaveTarget(&x, nil))
	}
	mustDo(t, s.nq.SaveRegion(&nq.Region{Name: secEvil}))
	w := e.do("POST", "/oauth/register", string(mustJSON(map[string]any{"client_name": secEvil, "redirect_uris": []string{"https://cb.example/x"}})))
	var cl struct {
		ID string `json:"client_id"`
	}
	if json.Unmarshal(w.Body.Bytes(), &cl); cl.ID == "" {
		t.Fatalf("登记不了远程 MCP 客户端：%d %s", w.Code, w.Body)
	}
	pages := []string{"/", "/login", "/network-quality", "/service-status", "/service-status/services/" + e.ids["httpOpenKey"], "/stats/" + secPub + "/", "/theme/orbit", "/access/passphrase",
		"/admin/dashboard", "/admin/servers", "/admin/servers/" + secPub, "/admin/monitor", "/admin/notification", "/admin/plugins", "/nope" + url.PathEscape(secEvil), "/admin/" + url.PathEscape(secEvil),
		"/oauth/authorize?" + url.Values{"response_type": {"code"}, "client_id": {cl.ID}, "redirect_uri": {"https://cb.example/x"}, "code_challenge": {strings.Repeat("a", 43)},
			"code_challenge_method": {"S256"}, "state": {secEvil}, "scope": {secEvil}}.Encode()}
	for _, p := range secPatterns(t, s.apiMux.(*http.ServeMux)) {
		if methods, path := secSplit(p); slices.Contains(methods, "GET") && p != "GET /logout" && secSkipAdmin[p] == "" {
			pages = append(pages, firstNonEmpty(secOpen[p].url, e.secURL(path)))
		}
	}
	html := 0
	for _, u := range pages {
		for who, set := range map[string]func(*http.Request){"访客": nil, "管理员": e.asAdmin} {
			w := e.do("GET", u, "", set, func(r *http.Request) { r.Header.Set("Accept", "text/html") })
			ct := w.Header().Get("Content-Type")
			b := w.Body.String()
			if strings.HasPrefix(ct, "application/json") || strings.HasPrefix(ct, "text/plain") || !strings.Contains(ct, "html") && !strings.Contains(ct, "svg") && !strings.Contains(ct, "xml") && ct != "" {
				continue
			}
			html++
			for _, bad := range []string{"<img src=x", "alert(2)</script>", `href="javascript:`} {
				if i := strings.Index(b, bad); i >= 0 {
					t.Errorf("%s 打开 %.60s（%s）：恶意内容原样进了网页：…%.120s", who, u, ct, b[max(0, i-40):])
				}
			}
			// 启动数据里的 JSON 必须还是完整的
			if i := strings.Index(b, `id="ds-bootstrap">`); i >= 0 {
				j := b[i+len(`id="ds-bootstrap">`):]
				if k := strings.Index(j, "</script>"); k < 0 || !json.Valid([]byte(j[:k])) {
					t.Errorf("%s 打开 %.60s：启动数据被恶意内容截断", who, u)
				}
			}
		}
	}
	if html < 20 {
		t.Errorf("只检查到 %d 个网页，数量不对", html)
	}
}

// 登录、改密码、退出时会话的处理：不沿用别人塞进来的会话编号，改密码后其他地方全部下线，经 HTTPS 访问时 Cookie 带 Secure。
func TestSecSessions(t *testing.T) {
	e := newSecEnv(t, "public")
	https := func(r *http.Request) {
		r.RemoteAddr = "127.0.0.1:1"
		r.Header.Set("X-Forwarded-Proto", "https")
		r.Header.Set("X-Forwarded-For", "203.0.113.50")
		r.Header.Set("Origin", "https://panel.example")
	}
	login := func(planted string) *http.Cookie {
		t.Helper()
		w := e.do("POST", "/login", `{"originalPassword":"`+secPass+`"}`, https, func(r *http.Request) {
			if planted != "" {
				secCookie(r, sessionCookie, planted)
			}
		})
		for _, c := range w.Result().Cookies() {
			if c.Name == sessionCookie {
				return c
			}
		}
		t.Fatalf("登录不上：%d %s", w.Code, w.Body)
		return nil
	}
	open := func(c *http.Cookie) int {
		return e.do("GET", "/api/admin/nodes/stats", "", https, func(r *http.Request) { r.AddCookie(c) }).Code
	}
	const planted = "zz-planted-by-someone-else"
	a := login(planted)
	if a.Value == planted || open(&http.Cookie{Name: sessionCookie, Value: planted}) == 200 {
		t.Error("登录后沿用了事先塞进来的会话编号")
	}
	if !a.Secure || !a.HttpOnly || a.SameSite != http.SameSiteLaxMode && a.SameSite != http.SameSiteStrictMode {
		t.Errorf("经 HTTPS 登录，会话 Cookie 的属性不对：%s", a)
	}
	b := login("")
	if open(a) != 200 || open(b) != 200 {
		t.Fatalf("登录后打不开后台数据：%d %d", open(a), open(b))
	}
	sess, err := e.s.store.Session(b.Value)
	mustDo(t, err)
	w := e.do("POST", "/admin/change-password", `{"currentPassword":"`+secPass+`","newPassword":"Another-Pass-2"}`, https, func(r *http.Request) {
		r.AddCookie(b)
		r.Header.Set("X-CSRF-Token", sess.CSRF)
	})
	if !strings.Contains(w.Body.String(), `"success":true`) {
		t.Fatalf("改密码没成功：%d %s", w.Code, w.Body)
	}
	if open(a) == 200 || open(b) == 200 {
		t.Error("改密码后，以前的登录还能用")
	}
	if w := e.do("POST", "/login", `{"originalPassword":"`+secPass+`"}`, https); strings.Contains(w.Body.String(), `"accessToken"`) {
		t.Error("改密码后，旧密码还能登录")
	}
}

// 带文件名的地址：不管怎么写 ../，都只能读到自己目录里的文件。
func TestSecTraversal(t *testing.T) {
	e := newSecEnv(t, "public")
	mustDo(t, os.WriteFile(filepath.Join(e.dir, "zzsecret.txt"), []byte("zzsecret-outside"), 0o600))
	if _, _, err := e.s.installTheme(zipOf(t, "theme.json", `{"id":"zz-theme","name":"T"}`, "index.html", "<html></html>"), ""); err != nil {
		t.Fatal(err)
	}
	sdk, _, err := e.s.installTheme(zipOf(t, "manifest.json", themeManifestJSON(">=0.1.0"), "dist/index.html", themeHTML, "s.json", `{"type":"object","properties":{}}`), "")
	mustDo(t, err)
	swap := strings.NewReplacer("/theme-assets/1/", "/theme-assets/zz-theme/", "/_t/1/1/", "/_t/"+sdk.ID+"/"+sdk.Digest+"/")
	ups := []string{"..%2fzzsecret.txt", "..%2f..%2fzzsecret.txt", "..%2f..%2f..%2fzzsecret.txt", "..%5czzsecret.txt", "..%5c..%5czzsecret.txt", "%2e%2e%2f%2e%2e%2fnodelux.db", "..%2fnodelux.db",
		"..%2f..%2f..%2f..%2f..%2f..%2f..%2f..%2fetc%2fpasswd", "%2fetc%2fpasswd", "....%2f%2fzzsecret.txt", "zz.txt%00.png", "%00", "."}
	n := 0
	for _, p := range secPatterns(t, e.s.apiMux.(*http.ServeMux)) {
		methods, path := secSplit(p)
		path = strings.TrimSuffix(path, "{$}")
		loc := secWild.FindAllStringIndex(path, -1)
		if !slices.Contains(methods, "GET") || len(loc) == 0 || secSkipAdmin[p] != "" {
			continue
		}
		last := loc[len(loc)-1]
		head := swap.Replace(e.secURL(path[:last[0]]))
		for _, up := range ups {
			n++
			w := e.do("GET", head+up+path[last[1]:], "", e.asAdmin)
			for _, bad := range []string{"zzsecret-outside", "SQLite format 3", "root:x:0"} {
				if strings.Contains(w.Body.String(), bad) {
					t.Errorf("GET %s%s 读到了目录外面的文件（%s）", head, up, bad)
				}
			}
			if w.Code >= 500 {
				t.Errorf("GET %s%s：%d %.200s", head, up, w.Code, w.Body)
			}
		}
	}
	t.Logf("试了 %d 个地址", n)
}

// 解压后特别大、或者谎报大小的压缩包：很快就拒绝，不留下文件。
func TestSecZipBomb(t *testing.T) {
	e := newSecEnv(t, "public")
	pack := func(lie bool, kv ...string) []byte {
		var b bytes.Buffer
		z := zip.NewWriter(&b)
		for i := 0; i < len(kv); i += 2 {
			w, err := z.Create(kv[i])
			mustDo(t, err)
			_, err = io.WriteString(w, kv[i+1])
			mustDo(t, err)
		}
		w, err := z.Create("big.js")
		mustDo(t, err)
		_, err = io.CopyN(w, secZeros{}, 300<<20)
		mustDo(t, err)
		mustDo(t, z.Close())
		if !lie {
			return b.Bytes()
		}
		// 照抄一份，把 big.js 声明成只有 10 字节
		zr, err := zip.NewReader(bytes.NewReader(b.Bytes()), int64(b.Len()))
		mustDo(t, err)
		var o bytes.Buffer
		z = zip.NewWriter(&o)
		for _, f := range zr.File {
			h := f.FileHeader
			if h.Name == "big.js" {
				h.UncompressedSize64, h.UncompressedSize = 10, 10
			}
			h.Flags &^= 8
			w, err := z.CreateRaw(&h)
			mustDo(t, err)
			r, err := f.OpenRaw()
			mustDo(t, err)
			_, err = io.Copy(w, r)
			mustDo(t, err)
		}
		mustDo(t, z.Close())
		return o.Bytes()
	}
	before := e.files()
	for _, lie := range []bool{false, true} {
		start := time.Now()
		if _, _, err := e.s.installTheme(pack(lie, "theme.json", `{"id":"zz-bomb","name":"T"}`, "index.html", "<html></html>"), ""); err == nil {
			t.Errorf("旧格式主题：解压后 300MB 也装上了（谎报大小=%v）", lie)
		}
		if _, _, err := e.s.installTheme(pack(lie, "manifest.json", themeManifestJSON(">=0.1.0"), "dist/index.html", themeHTML, "s.json", `{"type":"object","properties":{}}`), ""); err == nil {
			t.Errorf("主题 SDK 包：解压后 300MB 也装上了（谎报大小=%v）", lie)
		}
		if _, _, err := readZipPkg(pack(lie, "manifest.json", `{}`, "index.js", "x")); err == nil {
			t.Errorf("插件包：解压后 300MB 也收下了（谎报大小=%v）", lie)
		}
		if d := time.Since(start); d > time.Minute {
			t.Errorf("拒绝压缩包炸弹用了 %v", d)
		}
	}
	if left := secDiff(before, e.files()); len(left) > 0 {
		t.Errorf("留下了文件：%v", left)
	}
}

type secZeros struct{}

func (secZeros) Read(p []byte) (int, error) { clear(p); return len(p), nil }

// 向全部修改类接口提交带密钥的内容之后，日志、操作记录、排障文件里都不能有这些密钥。
func TestSecSecretsInLogs(t *testing.T) {
	if testing.Short() {
		t.Skip()
	}
	e := newSecEnv(t, "public")
	const k = "zzsecret-in-body"
	body := string(mustJSON(map[string]any{"password": k, "originalPassword": k, "currentPassword": k, "newPassword": k, "passphrase": k, "token": k, "secret": k, "clientSecret": k, "client_secret": k,
		"auth_pass": k, "privateKey": k, "private_key": k, "apiKey": k, "code": k, "totp": k, "bot_token": k, "url": "https://user:" + k + "@h.example/" + k, "dsn": "postgres://u:" + k + "@127.0.0.1:1/x",
		"headers": map[string]any{"Authorization": "Bearer " + k}, "data": map[string]any{"ssh": map[string]any{"host": "127.0.0.1", "password": k}}, "ssh": map[string]any{"password": k}}))
	for _, p := range secPatterns(t, e.s.apiMux.(*http.ServeMux)) {
		methods, path := secSplit(p)
		if slices.Contains(methods, "GET") || strings.Contains(path, "change-password") || strings.Contains(path, "sessions") || secSkipAdmin[p] != "" {
			continue
		}
		e.do(methods[0], firstNonEmpty(secOpen[p].url, e.secURL(path)), body, e.asAdmin)
	}
	check := func(where, text string) {
		if i := strings.Index(text, k); i >= 0 {
			t.Errorf("%s里有提交过的密钥：…%.200s", where, text[max(0, i-120):])
		}
	}
	files, _ := filepath.Glob(filepath.Join(e.dir, "logs", "*"))
	for _, f := range files {
		b, _ := os.ReadFile(f)
		check(filepath.Base(f), string(b))
	}
	rows, err := e.s.store.DB.Query(`SELECT * FROM audit_logs`)
	mustDo(t, err)
	cols, _ := rows.Columns()
	for rows.Next() {
		vals := make([]any, len(cols))
		ptr := make([]any, len(cols))
		for i := range vals {
			ptr[i] = &vals[i]
		}
		mustDo(t, rows.Scan(ptr...))
		check("操作记录", fmt.Sprint(vals...))
	}
	rows.Close()
	check("排障文件", e.do("GET", "/api/admin/v1/logs/support-bundle?hours=24", "", e.asAdmin).Body.String())
	check("日志页", e.do("GET", "/api/admin/v1/logs/entries?hours=24", "", e.asAdmin).Body.String())
}
