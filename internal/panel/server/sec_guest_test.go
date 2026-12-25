package server

// 访客能看到什么：每种访问设置 × 每种访客身份，把对外接口（带各种参数）全部请求一遍，
// 检查有没有带出主机名、IP、SSH 信息、备注、价格、令牌、隐藏节点、只给管理员看的监控等内容。

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"regexp"
	"slices"
	"sort"
	"strings"
	"testing"
	"time"

	"nodelux/internal/protocol"

	"github.com/coder/websocket"
)

// guestURLs 只看某一台的接口，带上各种参数。
func (e *secEnv) guestURLs(sid string) (out []string) {
	add := func(f string, a ...any) { out = append(out, fmt.Sprintf(f, a...)) }
	for _, rng := range []string{"", "1h", "24h", "7d", "30d", "zz"} {
		add("/api/stats/%s/detail?range=%s", sid, rng)
		add("/api/stats/%s/bandwidth/history?range=%s", sid, rng)
		add("/api/stats/%s/chart-events?range=%s", sid, rng)
		add("/stats/%s/disk-history?range=%s", sid, rng)
		add("/api/monitor/data?node_id=%s&time_range=%s", sid, rng)
		add("/api/monitor/data?node_id=%s&time_range=%s&include_external=1", sid, rng)
		add("/api/network-quality/nodes-overview?view=series&timeRange=%s&sid=%s", rng, sid)
		add("/api/network-quality/nodes-overview?view=series&timeRange=%s&sid=%s&fields=range", rng, sid)
		add("/api/network-quality/nodes-overview?view=series&timeRange=%s&sids=%s,%s,%s", rng, secPub, secPriv, sid)
	}
	add("/api/stats/%s/detail?fields=cpu,mem,net,disk,load", sid)
	add("/stats/%s/latest", sid)
	add("/stats/%s/traffic", sid)
	add("/stats/%s/traffic?range=year", sid)
	add("/api/monitor/targets?node_id=%s", sid)
	add("/api/monitor/targets?node_id=%s&include_external=1", sid)
	add("/api/servers/%s/mtr/snapshots/board", sid)
	add("/api/servers/%s/mtr/snapshots/board?triggerType=manual&targetKey=x", sid)
	add("/api/servers/%s/streaming-unlock", sid)
	add("/api/servers/%s/ip-info", sid)
	add("/go/%s", sid)
	add("/stats/%s/", sid)
	add("/stats/%s", sid)
	for _, k := range []string{"tcp", "tcpPrivate", "httpHidden", "httpOpen"} {
		add("/api/monitor/data?node_id=%s&target_id=%s", sid, e.ids[k])
		add("/api/network-quality/target/%s?sid=%s", e.ids[k], sid)
		add("/api/network-quality/target/%s?sid=%s&full=1&timeRange=1h", e.ids[k], sid)
	}
	return
}

// guestSiteURLs 整站的接口和页面。
func (e *secEnv) guestSiteURLs() []string {
	out := []string{"/", "/network-quality", "/service-status", "/theme/orbit", "/api/public/bootstrap", "/api/allnode_status", "/api/groups", "/api/servers/billing",
		"/api/version", "/health", "/status", "/me", "/manifest.json", "/login", "/access/passphrase", "/api/exchange/cny/table",
		"/api/monitor/targets", "/api/monitor/targets?include_external=1", "/api/monitor/nodes", "/api/monitor/data", "/api/monitor/data?target_id=" + e.ids["tcp"],
		"/api/service-status", "/api/service-status/services/none"}
	for _, k := range []string{"tcp", "tcpPrivate", "httpHidden", "httpOpen"} {
		for _, rng := range []string{"24h", "7d", "30d", "90d"} {
			out = append(out, "/api/service-status/services/"+e.ids[k+"Key"]+"?range="+rng, "/api/service-status/services/"+e.ids[k]+"?range="+rng)
		}
		out = append(out, "/service-status/services/"+e.ids[k+"Key"], "/api/network-quality/target/"+e.ids[k])
	}
	for _, v := range []string{"", "slots", "board", "series"} {
		out = append(out, "/api/network-quality/nodes-overview?view="+v+"&timeRange=24h")
	}
	out = append(out, "/api/network-quality/nodes-overview?include=all&charts=1&full=1&series=1&q=zz", "/api/network-quality/nodes-overview?include=nodes,targets&status=all&maxPoints=50",
		"/api/network-quality/nodes-overview?region="+e.ids["region"], "/api/network-quality/nodes-overview?groupId="+e.ids["group"])
	return out
}

// guestPosts 访客能用的 POST 接口。
func guestPosts(sid string) map[string]string {
	ids := `["` + secPub + `","` + secPriv + `","` + secOff + `","` + sid + `"]`
	return map[string]string{
		"/api/stats/batch-traffic":           `{"serverIds":` + ids + `,"nodeIds":` + ids + `,"sids":` + ids + `,"ids":` + ids + `}`,
		"/api/monitor/batch-network-summary": `{"serverIds":` + ids + `,"nodeIds":` + ids + `,"isp":true,"ispTrend":true}`,
	}
}

const secPrice = "987.65"

// 站点名、节点名这些访客本来就能看到的内容不带标记；带标记的一律不该出现。
func (e *secEnv) guestLeaks(body string, allow *regexp.Regexp) []string {
	out := secMarks(body, "")
	if strings.Contains(body, secPrice) {
		out = append(out, "价格 "+secPrice)
	}
	if allow != nil {
		out = slices.DeleteFunc(out, func(m string) bool { return allow.MatchString(m) })
	}
	return out
}

func TestSecGuest(t *testing.T) {
	nav := func(public, node map[string]any) map[string]any {
		return map[string]any{"navigation": map[string]any{"public": map[string]any{"items": public}, "node": map[string]any{"items": node}}}
	}
	off := func(k string) map[string]any { return map[string]any{k: map[string]any{"guestVisible": false}} }
	admin := map[string]any{"network-quality": "admin", "service-status": "admin", "showcase": "admin"}
	tabs := map[string]any{"network-quality": "admin", "mtr-monitor": "admin", "ip-info": "admin"}
	merge := func(a, b map[string]any) map[string]any {
		for k, v := range b {
			a[k] = v
		}
		return a
	}
	sets := []struct {
		name string
		mode string
		pers map[string]any
	}{
		{"公开", "public", map[string]any{}},
		{"公开，访客能看金额以外都默认，路由追踪开放", "public", nav(nil, map[string]any{"mtr-monitor": "all"})},
		{"公开，关了节点详情", "public", off("nodeDetail")},
		{"公开，关了标签", "public", off("tagVisibility")},
		{"公开，页面全部仅管理员", "public", nav(admin, nil)},
		{"公开，详情标签全部仅管理员", "public", nav(nil, tabs)},
		{"公开，页面和标签都仅管理员", "public", nav(admin, tabs)},
		{"公开，页面仅管理员且关了节点详情", "public", merge(nav(admin, nil), off("nodeDetail"))},
		{"口令", "passphrase", map[string]any{}},
		{"口令，页面和标签都仅管理员", "passphrase", nav(admin, tabs)},
		{"严格私有", "private", map[string]any{}},
	}
	lines := regexp.MustCompile(`公开线路`)
	for _, st := range sets {
		t.Run(st.name, func(t *testing.T) {
			e := newSecEnv(t, st.mode)
			setPersonalization(t, e.s, st.pers)
			c := e.s.accessConf()
			exp := time.Now().Unix() + 3600
			priv, msg := e.s.createShare(secPriv, 3600, "")
			if msg != "" {
				t.Fatal(msg)
			}
			whos := []struct {
				secWho
				allow *regexp.Regexp // 分享的是私有节点时，它自己的名称、分组、标签本来就看得到
				only  string         // 只能看这一台
			}{
				{secWho{"没登录", nil}, nil, ""},
				{secWho{"口令访客", func(r *http.Request) { secCookie(r, guestCookie, signGuest(c.Secret, "p", exp)) }}, nil, ""},
				{secWho{"临时访问", func(r *http.Request) { secCookie(r, guestCookie, signGuest(c.Secret, "t-"+e.ids["site"], exp)) }}, nil, ""},
				{secWho{"过期的口令 Cookie", func(r *http.Request) { secCookie(r, guestCookie, signGuest(c.Secret, "p", time.Now().Unix()-5)) }}, nil, ""},
				{secWho{"伪造的口令 Cookie", func(r *http.Request) { secCookie(r, guestCookie, signGuest("zz", "p", exp)) }}, nil, ""},
				{secWho{"分享公开节点", func(r *http.Request) { secCookie(r, shareCookieName(secPub), e.ids["shareToken"]) }}, nil, secPub},
				{secWho{"分享私有节点", func(r *http.Request) { secCookie(r, shareCookieName(secPriv), priv.Token) }},
					regexp.MustCompile(`^zzleak-(private-node|private-group|tag-` + secPriv + `|private-line|region)$`), secPriv},
			}
			for _, who := range whos {
				open := st.mode == "public" || st.mode == "passphrase" && (who.name == "口令访客" || who.name == "临时访问")
				codes := map[int]int{}
				n := 0
				see := func(method, url, body string) *httptest.ResponseRecorder {
					w := e.do(method, url, body, who.set)
					n++
					codes[w.Code]++
					head := fmt.Sprint(w.Header())
					if x := e.guestLeaks(w.Body.String()+head, who.allow); len(x) > 0 {
						t.Errorf("%s 看 %s %s（%d）带出了 %v", who.name, method, url, w.Code, x)
					}
					if strings.Contains(w.Body.String(), e.dir) {
						t.Errorf("%s 看 %s 带出了面板的数据目录", who.name, url)
					}
					if w.Code >= 500 && w.Code != 503 {
						t.Errorf("%s 看 %s：返回 %d：%.200s", who.name, url, w.Code, w.Body)
					}
					return w
				}
				for _, sid := range []string{secPub, secPriv, secOff} {
					for _, u := range e.guestURLs(sid) {
						w := see("GET", u, "")
						if w.Code != 200 || sid == secPub && open || sid == who.only && st.mode != "private" {
							continue
						}
						// 看不到的节点：和不存在的节点一模一样，不能让人试出来有没有这台
						ghost := strings.ReplaceAll(u, sid, "nonode0999")
						none := e.do("GET", ghost, "", who.set)
						diff := func() string {
							return firstDiff(secNorm(w.Body.String(), sid), secNorm(none.Body.String(), "nonode0999"))
						}
						if none.Code == w.Code && diff() != "" { // 两次刚好在整 5 分钟的两边，曲线会差一格：重新算一遍再比
							e.s.resp.clear()
							w, none = e.do("GET", u, "", who.set), e.do("GET", ghost, "", who.set)
						}
						if d := diff(); none.Code != w.Code || d != "" {
							t.Errorf("%s 看 %s：%s 的回复和不存在的节点不一样（%d / %d）：%s", who.name, u, sid, w.Code, none.Code, d)
						}
					}
				}
				for _, u := range e.guestSiteURLs() {
					see("GET", u, "")
				}
				for u, b := range guestPosts("nonode0999") {
					see("POST", u, b)
				}
				t.Logf("%-20s 请求 %d 次，状态码 %v", who.name, n, codes)
			}

			// 逐个设置核对拦截是否生效
			all := func(who int, urls ...string) string {
				var b strings.Builder
				for _, u := range urls {
					b.WriteString(e.do("GET", u, "", whos[who].set).Body.String())
				}
				return b.String()
			}
			var nodeURLs []string
			nodeURLs = append(nodeURLs, e.guestURLs(secPub)...)
			switch {
			case st.mode == "private":
				for i, who := range whos {
					for _, u := range append(append(e.guestSiteURLs(), nodeURLs...), e.guestURLs(secPriv)...) {
						if slices.Contains([]string{"/api/public/bootstrap", "/api/version", "/health", "/status", "/me", "/manifest.json", "/login", "/access/passphrase"}, u) {
							continue
						}
						if w := e.do("GET", u, "", whos[i].set); w.Code != 403 && w.Header().Get("Location") != "/login" {
							t.Errorf("严格私有，%s 看 %s：%d %.120s", who.name, u, w.Code, w.Body)
						}
					}
				}
			case st.mode == "passphrase":
				for _, i := range []int{0, 3, 4} {
					for _, u := range append(e.guestSiteURLs(), nodeURLs...) {
						if slices.Contains([]string{"/api/public/bootstrap", "/api/version", "/health", "/status", "/me", "/manifest.json", "/login", "/access/passphrase"}, u) {
							continue
						}
						w := e.do("GET", u, "", whos[i].set)
						if w.Code == 401 && strings.Contains(w.Body.String(), "PASSPHRASE_REQUIRED") || strings.HasPrefix(w.Header().Get("Location"), "/access/passphrase?return=") {
							continue
						}
						if w.Code == 403 && strings.Contains(w.Body.String(), "NAV_ADMIN_ONLY") {
							continue
						}
						t.Errorf("口令模式，%s 看 %s：%d %.120s", whos[i].name, u, w.Code, w.Body)
					}
				}
			}
			switch st.name {
			case "公开，关了节点详情", "公开，页面仅管理员且关了节点详情":
				for _, u := range nodeURLs {
					if detailSID(strings.Split(u, "?")[0]) == "" {
						continue
					}
					if w := e.do("GET", u, ""); w.Code != 403 && w.Header().Get("Location") != "/" {
						t.Errorf("关了节点详情，没登录看 %s：%d", u, w.Code)
					}
				}
				if st.name == "公开，页面仅管理员且关了节点详情" && lines.MatchString(all(0, nodeURLs...)+all(0, e.guestSiteURLs()...)) {
					for _, u := range append(nodeURLs, e.guestSiteURLs()...) {
						if lines.MatchString(all(0, u)) {
							t.Errorf("网络质量页仅管理员、节点详情也关了，访客还能从 %s 看到线路名", u)
						}
					}
				}
			case "公开，关了标签":
				if x := all(0, "/api/allnode_status", "/", "/stats/"+secPub+"/", "/stats/"+secPub+"/latest"); strings.Contains(x, "公开标签") {
					t.Error("关了标签，访客还能看到标签")
				}
			case "公开，页面和标签都仅管理员", "口令，页面和标签都仅管理员":
				for i := range whos {
					for _, u := range append(append(e.guestSiteURLs(), nodeURLs...), e.guestURLs(secPriv)...) {
						b := all(i, u)
						if lines.MatchString(b) || strings.Contains(b, "公开网站") {
							t.Errorf("网络质量、服务状态都设为仅管理员，%s 还能从 %s 看到监控项名称", whos[i].name, u)
						}
					}
				}
			}
		})
	}
}

var secTimeRe = regexp.MustCompile(`\d{9,}`)

// secNorm 去掉节点编号和时间后再比较两份回复。
func secNorm(b, sid string) string {
	return secTimeRe.ReplaceAllString(strings.ReplaceAll(b, sid, "SID"), "N")
}

// firstDiff 两份内容从哪里开始不一样，各取一小段；一样时为空。
func firstDiff(a, b string) string {
	if a == b {
		return ""
	}
	i := 0
	for i < len(a) && i < len(b) && a[i] == b[i] {
		i++
	}
	cut := func(s string) string { return s[max(0, i-60):min(len(s), i+120)] }
	return fmt.Sprintf("%q / %q", cut(a), cut(b))
}

// 探针上报的每个文字字段填上自己的名字，看哪些会出现在访客拿到的内容里。
// 新加的字段默认不许给访客看；确实要显示的，在 guestFields 里写明在哪里用。
var guestFields = map[string]string{
	"Host.OS": "详情页的系统", "Host.Platform": "详情页的系统", "Host.PlatformFamily": "详情页的系统", "Host.PlatformVersion": "详情页的系统",
	"Host.KernelArch": "详情页的架构", "Host.VirtualizationSystem": "详情页的虚拟化", "Host.VirtualizationRole": "详情页的虚拟化",
	"CPU.Model":     "详情页的处理器型号",
	"Disks[].Mount": "详情页按挂载点列硬盘", "Disks[].FSType": "详情页的文件系统",
	"DisksDisplay[].Mount": "详情页按挂载点列硬盘", "DisksDisplay[].FSType": "详情页的文件系统", "DisksDisplay[].Inodes": "详情页的 inode 用量",
	"DisksOther[].Mount": "详情页按挂载点列硬盘", "DisksOther[].FSType": "详情页的文件系统", "DisksOther[].Inodes": "详情页的 inode 用量",
	"DiskSummary.Source": "合计方式", "FullestDisk.Mount": "最满的挂载点", "FullestDisk.MountID": "挂载点编号（散列）",
	"Net.DeviceSelection.Source":        "自动 / 手动选网卡",
	"Diagnostics.LoadStatus.CPU.Detail": "负载说明", "Diagnostics.LoadStatus.CPU.Label": "负载说明", "Diagnostics.LoadStatus.CPU.Message": "负载说明", "Diagnostics.LoadStatus.CPU.State": "负载说明", "Diagnostics.LoadStatus.CPU.Unit": "负载说明",
	"Diagnostics.LoadStatus.IO.Detail": "负载说明", "Diagnostics.LoadStatus.IO.Label": "负载说明", "Diagnostics.LoadStatus.IO.Message": "负载说明", "Diagnostics.LoadStatus.IO.State": "负载说明", "Diagnostics.LoadStatus.IO.Unit": "负载说明",
	"Diagnostics.LoadStatus.Memory.Detail": "负载说明", "Diagnostics.LoadStatus.Memory.Label": "负载说明", "Diagnostics.LoadStatus.Memory.Message": "负载说明", "Diagnostics.LoadStatus.Memory.State": "负载说明", "Diagnostics.LoadStatus.Memory.Unit": "负载说明",
	"Diagnostics.TemperatureSensors.State": "温度", "Diagnostics.TemperatureSensors.Message": "温度", "Diagnostics.TemperatureSensors.Items[].SensorKey": "温度传感器名",
	"Diagnostics.TCPRetrans.State": "TCP 重传", "Diagnostics.TCPRetrans.Message": "TCP 重传",
	"Diagnostics.FanSensors.State": "风扇", "Diagnostics.FanSensors.Message": "风扇", "Diagnostics.FanSensors.Items[]": "风扇",
	"Diagnostics.GPU.State": "显卡", "Diagnostics.GPU.Message": "显卡", "Diagnostics.GPU.Items[]": "显卡",
	"Diagnostics.Pressure[key]": "系统压力", "Diagnostics.Pressure[].Message": "系统压力", "Diagnostics.Pressure[].State": "系统压力",
}

// fillText 给结构里每个文字字段填上自己的路径，空的指针、列表、表也建出来。
func fillText(v reflect.Value, path string) {
	switch v.Kind() {
	case reflect.String:
		v.SetString("zzfield<" + path + ">")
	case reflect.Pointer:
		v.Set(reflect.New(v.Type().Elem()))
		fillText(v.Elem(), path)
	case reflect.Interface:
		v.Set(reflect.ValueOf("zzfield<" + path + ">"))
	case reflect.Slice:
		v.Set(reflect.MakeSlice(v.Type(), 1, 1))
		fillText(v.Index(0), path+"[]")
	case reflect.Map:
		k, x := reflect.New(v.Type().Key()).Elem(), reflect.New(v.Type().Elem()).Elem()
		k.SetString("zzfield<" + path + "[key]>")
		fillText(x, path+"[]")
		v.Set(reflect.MakeMap(v.Type()))
		v.SetMapIndex(k, x)
	case reflect.Struct:
		for i := range v.NumField() {
			p := v.Type().Field(i).Name
			if path != "" {
				p = path + "." + p
			}
			fillText(v.Field(i), p)
		}
	case reflect.Int32, reflect.Int64, reflect.Int:
		v.SetInt(1)
	case reflect.Uint64:
		v.SetUint(1)
	case reflect.Float64:
		v.SetFloat(1)
	}
}

func TestSecGuestFields(t *testing.T) {
	e := newSecEnv(t, "public")
	var st protocol.Stat
	fillText(reflect.ValueOf(&st).Elem(), "")
	st.Offline = false
	for _, sid := range []string{secPub, secPriv, secOff} {
		e.s.hub.Update(sid, st, 2000)
		e.s.metrics.Add(sid, &st, time.Now())
	}
	re := regexp.MustCompile(`zzfield(?:<|\\u003c)(.+?)(?:>|\\u003e)`)
	seen := map[string][]string{}
	scan := func(from, body string) {
		for _, m := range re.FindAllStringSubmatch(body, -1) {
			if !slices.Contains(seen[m[1]], from) {
				seen[m[1]] = append(seen[m[1]], from)
			}
		}
		if strings.Contains(body, "zzfield") && !re.MatchString(body) {
			t.Errorf("%s 里有认不出的标记", from)
		}
	}
	for _, u := range append(e.guestURLs(secPub), e.guestSiteURLs()...) {
		scan(strings.Split(u, "?")[0], e.do("GET", u, "").Body.String())
	}
	for u, b := range guestPosts(secPub) {
		scan(u, e.do("POST", u, b).Body.String())
	}
	scan("/ws/stats", wsFirst(t, e, "/ws/stats?view=home", nil))
	scan("/ws/stats/{sid}", wsFirst(t, e, "/ws/stats/"+secPub, nil))
	keys := []string{}
	for k := range seen {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		why := guestFields[k]
		if why == "" {
			t.Errorf("访客能看到探针上报的 %s（%v）：没有登记过", k, seen[k])
			continue
		}
		t.Logf("访客能看到 %-55s %s", k, why)
	}
}

// wsFirst 连上实时通道，返回收到的第一份数据。
func wsFirst(t *testing.T, e *secEnv, path string, set func(r *http.Request)) string {
	t.Helper()
	srv := httptest.NewServer(e.h)
	defer srv.Close()
	h := http.Header{}
	if set != nil {
		r := httptest.NewRequest("GET", path, nil)
		set(r)
		h = r.Header
	}
	c, resp, err := websocket.Dial(t.Context(), srv.URL+path, &websocket.DialOptions{HTTPHeader: h})
	if err != nil {
		if resp != nil {
			return fmt.Sprint("HTTP ", resp.StatusCode)
		}
		t.Fatal(err)
	}
	defer c.CloseNow()
	c.SetReadLimit(4 << 20)
	_, b, err := c.Read(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// 实时通道：访客只收到公开节点；别的网站的页面连不上；撤销会话后几秒内断开。
func TestSecStatsSocket(t *testing.T) {
	e := newSecEnv(t, "public")
	if x := e.guestLeaks(wsFirst(t, e, "/ws/stats?view=home", nil), nil); len(x) > 0 {
		t.Errorf("访客的实时通道带出了 %v", x)
	}
	if x := e.guestLeaks(wsFirst(t, e, "/ws/stats/"+secPub, nil), nil); len(x) > 0 {
		t.Errorf("访客的单台实时通道带出了 %v", x)
	}
	for _, sid := range []string{secPriv, secOff, "nonode0999"} {
		if x := wsFirst(t, e, "/ws/stats/"+sid, nil); x != "HTTP 404" {
			t.Errorf("访客连 %s 的实时通道：%.200s", sid, x)
		}
	}
	cookie := func(r *http.Request) { secCookie(r, sessionCookie, e.admin.ID) }
	if x := wsFirst(t, e, "/ws/stats?view=home", cookie); !strings.Contains(x, "zzleak-private-node") {
		t.Errorf("管理员的实时通道里没有私有节点：%.200s", x)
	}
	for _, o := range []string{"https://evil.example", "null", "http://127.0.0.1.evil.example"} {
		for _, p := range []string{"/ws/stats", "/ws/stats/" + secPub} {
			if x := wsFirst(t, e, p, func(r *http.Request) { cookie(r); r.Header.Set("Origin", o) }); x != "HTTP 403" {
				t.Errorf("来源 %s 连 %s：%.120s", o, p, x)
			}
		}
	}

	srv := httptest.NewServer(e.h)
	defer srv.Close()
	live := e.session("ws-session", time.Hour, false)
	c, _, err := websocket.Dial(t.Context(), srv.URL+"/ws/stats", &websocket.DialOptions{HTTPHeader: http.Header{"Cookie": {sessionCookie + "=" + live.ID}}})
	mustDo(t, err)
	defer c.CloseNow()
	c.SetReadLimit(4 << 20)
	if _, _, err := c.Read(t.Context()); err != nil {
		t.Fatal(err)
	}
	mustDo(t, e.s.store.DeleteAllSessions())
	at := time.Now()
	for {
		if _, _, err := c.Read(t.Context()); err != nil {
			break
		}
		if time.Since(at) > 15*time.Second {
			t.Fatal("会话撤销 15 秒后实时通道还开着")
		}
	}
	t.Logf("会话撤销 %.1f 秒后断开", time.Since(at).Seconds())
}

// 没登录、口令模式和严格私有下每个对外接口的结果，以及有没有顺手改数据。
func TestSecOpenRoutes(t *testing.T) {
	for _, mode := range []string{"public", "passphrase", "private"} {
		t.Run(mode, func(t *testing.T) {
			e := newSecEnv(t, mode)
			for _, p := range secPatterns(t, e.s.apiMux.(*http.ServeMux)) {
				rule, open := secOpen[p]
				if !open {
					continue
				}
				methods, path := secSplit(p)
				url := e.secURL(firstNonEmpty(rule.url, path))
				for _, m := range methods {
					n, sums, files := e.dbChanges(), e.tableSums(), e.files()
					w := e.do(m, url, rule.body)
					var wrote []string
					if e.dbChanges() != n {
						wrote = secDiff(sums, e.tableSums())
					}
					wrote = append(wrote, secDiff(files, e.files())...)
					t.Logf("%-8s %-52s %d %-8s %s", m, path, w.Code, strings.Join(wrote, ","), rule.why)
					if wrote = slices.DeleteFunc(wrote, func(x string) bool { return x == rule.writes }); len(wrote) > 0 {
						t.Errorf("没登录 %s %s 改了数据：%v", m, p, wrote)
					}
					if rule.refuse && w.Code == 200 && !strings.Contains(w.Body.String(), `"success":false`) {
						t.Errorf("没登录 %s %s 应该不成功：%.200s", m, p, w.Body)
					}
					if w.Code >= 500 && w.Code != 503 {
						t.Errorf("没登录 %s %s：%d %.200s", m, p, w.Code, w.Body)
					}
					if x := e.guestLeaks(w.Body.String()+fmt.Sprint(w.Header()), rule.shows); len(x) > 0 {
						t.Errorf("没登录 %s %s 带出了 %v", m, p, x)
					}
					loc := w.Header().Get("Location")
					switch {
					case !rule.gate || mode == "public":
						if !slices.Contains(rule.anon, w.Code) {
							t.Errorf("没登录 %s %s：返回 %d，登记的是 %v：%.200s", m, p, w.Code, rule.anon, w.Body)
						}
					case mode == "passphrase":
						if !(w.Code == 401 && strings.Contains(w.Body.String(), "PASSPHRASE_REQUIRED")) && !strings.HasPrefix(loc, "/access/passphrase") {
							t.Errorf("口令模式没输口令 %s %s：返回 %d %s %.200s", m, p, w.Code, loc, w.Body)
						}
					default:
						if !(w.Code == 403 && strings.Contains(w.Body.String(), "PRIVATE_MODE")) && loc != "/login" {
							t.Errorf("严格私有没登录 %s %s：返回 %d %s %.200s", m, p, w.Code, loc, w.Body)
						}
					}
				}
			}
		})
	}
}

// 私密内容不能被 CDN、浏览器缓存：带数据的回复都要有 no-store / private；所有回复都要有基本的安全响应头。
func TestSecHeaders(t *testing.T) {
	e := newSecEnv(t, "public")
	urls := map[string]bool{} // 地址 → 是不是管理员的数据
	for _, p := range secPatterns(t, e.s.apiMux.(*http.ServeMux)) {
		methods, path := secSplit(p)
		if !slices.Contains(methods, "GET") || p == "GET /logout" || secSkipAdmin[p] != "" {
			continue
		}
		urls[firstNonEmpty(secOpen[p].url, e.secURL(path))] = secOpen[p].why == ""
	}
	keys := []string{}
	for u := range urls {
		keys = append(keys, u)
	}
	sort.Strings(keys)
	for _, u := range keys {
		w := e.do("GET", u, "", e.asAdmin)
		h := w.Header()
		cc := h.Get("Cache-Control")
		if urls[u] && !strings.Contains(cc, "no-store") && !strings.Contains(cc, "private") && !strings.Contains(cc, "no-cache") {
			t.Errorf("GET %s（%d）是管理员的数据，但没有禁止缓存：Cache-Control=%q", u, w.Code, cc)
		}
		if strings.Contains(cc, "public") && len(secMarks(w.Body.String(), "")) > 0 {
			t.Errorf("GET %s 允许公共缓存，内容里却有 %v", u, secMarks(w.Body.String(), ""))
		}
		if h.Get("X-Content-Type-Options") != "nosniff" {
			t.Errorf("GET %s 没有 nosniff", u)
		}
		if strings.HasPrefix(h.Get("Content-Type"), "text/html") {
			csp := h.Get("Content-Security-Policy")
			if h.Get("X-Frame-Options") == "" && !strings.Contains(csp, "frame-ancestors") && !strings.Contains(csp, "sandbox") {
				t.Errorf("GET %s 是网页，别的网站能把它套在框里", u)
			}
			if csp == "" {
				t.Errorf("GET %s 是网页，没有 CSP", u)
			}
		}
		if x := h.Get("Access-Control-Allow-Origin"); x != "" && !strings.HasPrefix(u, "/oauth") && !strings.HasPrefix(u, "/.well-known") {
			t.Logf("GET %s 允许跨站读取：%s（%s）", u, x, h.Get("Access-Control-Allow-Credentials"))
			if h.Get("Access-Control-Allow-Credentials") == "true" || urls[u] {
				t.Errorf("GET %s 允许别的网站读取管理员的数据", u)
			}
		}
	}
	var v map[string]any
	_ = json.Unmarshal(e.do("GET", "/api/allnode_status", "").Body.Bytes(), &v)
	if len(mm(v["data"])) != 1 {
		t.Errorf("访客看到 %d 台节点，应该是 1 台", len(mm(v["data"])))
	}
}
