package server

// 个性化（前台外观、访客可见开关）和公开素材（/media/ 下的图片视频）。

import (
	"encoding/json"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"nodelux/internal/panel/store"
)

var (
	persMu        sync.Mutex
	persCache     map[string]any
	persVer       atomic.Int64 // 每次保存加一
	hideGuestTags atomic.Bool  // 个性化里关闭了"访客查看服务器标签"
)

func cloneJSON(v any) any {
	b, _ := json.Marshal(v)
	var out any
	_ = json.Unmarshal(b, &out)
	return out
}

// deepMerge 把 patch 合并进 dst（对象逐层合并，其余直接替换）。
func deepMerge(dst, patch map[string]any) {
	for k, v := range patch {
		if pm, okP := v.(map[string]any); okP {
			if dm, okD := dst[k].(map[string]any); okD {
				deepMerge(dm, pm)
				continue
			}
		}
		dst[k] = cloneJSON(v)
	}
}

// persMeta 默认外观（演示站同款）+ 当前前台模板里的外观，作为"恢复默认"的基准。
func (s *Server) persMeta() map[string]any {
	var meta map[string]any
	_ = json.Unmarshal(s.persDefaultsRaw, &meta)
	if meta == nil {
		meta = map[string]any{}
	}
	set, _ := meta["settings"].(map[string]any)
	if set == nil {
		set = map[string]any{}
		meta["settings"] = set
	}
	var legacy map[string]any
	if json.Unmarshal(s.nqPers, &legacy) == nil {
		deepMerge(set, legacy)
	}
	return meta
}

func (s *Server) persDefaults() map[string]any {
	set, _ := s.persMeta()["settings"].(map[string]any)
	return set
}

// keepWallpaper 只存了一张壁纸、没单独设日间夜间图的：不能让默认的日间夜间图盖住它。
func keepWallpaper(saved map[string]any) {
	w, _ := saved["wallpaper"].(map[string]any)
	if fmtStr(w["url"]) == "" {
		return
	}
	for _, k := range []string{"dayUrl", "nightUrl"} {
		if _, has := w[k]; !has {
			w[k] = ""
		}
	}
}

// personalization 当前生效的外观设置（返回副本）。
func (s *Server) personalization() map[string]any {
	persMu.Lock()
	defer persMu.Unlock()
	if persCache == nil {
		cur := s.persDefaults()
		var saved map[string]any
		_, err := s.store.GetSetting("personalization", &saved)
		if saved != nil {
			keepWallpaper(saved)
			deepMerge(cur, saved)
		}
		if err != nil { // 数据库暂时读不到：这次先用默认的，不记住，下次再读
			return cur
		}
		persCache = cur
		hideGuestTags.Store(!visibleIn(cur, "tagVisibility"))
	}
	out, _ := cloneJSON(persCache).(map[string]any)
	return out
}

func visibleIn(p map[string]any, sec string) bool {
	m, _ := p[sec].(map[string]any)
	if m == nil {
		return sec != "assetPreview"
	}
	v, has := m["guestVisible"].(bool)
	if !has {
		return sec != "assetPreview"
	}
	return v
}

// guestVisible 访客可见开关：nodeDetail / tags / assetAmount。
func (s *Server) guestVisible(k string) bool {
	p := s.personalization()
	switch k {
	case "nodeDetail":
		return visibleIn(p, "nodeDetail")
	case "tags":
		return visibleIn(p, "tagVisibility")
	case "assetAmount":
		return visibleIn(p, "assetPreview")
	case "purchasePremium":
		m, _ := p["assetPreview"].(map[string]any)
		return m["premiumGuestVisible"] == true
	}
	return true
}

var colorRe = regexp.MustCompile(`^(#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6})?$`)

// checkPers 拒绝可能注入脚本的内容。
func checkPers(v any, path string) string {
	switch x := v.(type) {
	case map[string]any:
		for k, c := range x {
			if m := checkPers(c, path+"."+k); m != "" {
				return m
			}
		}
	case []any:
		for _, c := range x {
			if m := checkPers(c, path); m != "" {
				return m
			}
		}
	case string:
		l := strings.ToLower(x)
		if strings.Contains(l, "javascript:") || strings.Contains(l, "vbscript:") || strings.Contains(l, "data:text/html") {
			return "内容包含不允许的地址"
		}
		if strings.HasSuffix(path, "publicUserCustomCss.css") {
			if len(x) > 128<<10 {
				return "自定义 CSS 不能超过 128 KB"
			}
			if strings.Contains(l, "</style") || strings.Contains(l, "<script") || strings.Contains(l, "expression(") {
				return "自定义 CSS 里有不允许的内容（</style、<script 或 expression）"
			}
		} else if len(x) > 4096 {
			return "单项内容过长"
		}
		if strings.HasPrefix(path, ".branding.") && strings.Contains(path, "Color") && !colorRe.MatchString(x) {
			return "颜色格式需为 #RGB 或 #RRGGBB"
		}
	}
	return ""
}

func (s *Server) savePers(patch map[string]any, reset bool) (map[string]any, string) {
	def := s.persDefaults()
	for k := range patch {
		if _, okK := def[k]; !okK {
			return nil, "未知的设置项：" + k
		}
	}
	if !reset {
		if m := checkPers(patch, ""); m != "" {
			return nil, m
		}
	}
	persMu.Lock()
	defer persMu.Unlock()
	var saved map[string]any
	_, _ = s.store.GetSetting("personalization", &saved)
	if saved == nil {
		saved = map[string]any{}
	}
	if reset { // 只给了一部分子项的（导航、自定义 CSS），就只恢复这几项，别的保持不变
		for k, v := range patch {
			if partOf(v, def[k]) {
				deepMerge(saved, map[string]any{k: v})
			} else {
				delete(saved, k)
			}
		}
	} else {
		deepMerge(saved, patch)
	}
	if err := s.store.SetSetting("personalization", saved); err != nil {
		return nil, saveText("保存失败")
	}
	cur := def
	deepMerge(cur, saved)
	persCache = cur
	persVer.Add(1)
	hideGuestTags.Store(!visibleIn(cur, "tagVisibility"))
	return cur, ""
}

// partOf v 是不是只包含 whole 的一部分子项；什么都没给算整块。
func partOf(v, whole any) bool {
	a, okA := v.(map[string]any)
	b, okB := whole.(map[string]any)
	if !okA || !okB || len(a) == 0 {
		return false
	}
	for k := range b {
		if _, has := a[k]; !has {
			return true
		}
	}
	return false
}

// persScript 前台模板里的外观数据块（json.Marshal 会转义 < > &，可安全放进 <script>）。
// themeDefault 前台默认主题（light/dark/system）与是否强制使用默认主题。
func (s *Server) themeDefault() (string, string) {
	th, _ := s.personalization()["theme"].(map[string]any)
	mode, _ := th["defaultMode"].(string)
	if mode != "light" && mode != "dark" && mode != "system" {
		mode = "system"
	}
	enforce := "false"
	if b, _ := th["enforceDefault"].(bool); b {
		enforce = "true"
	}
	return mode, enforce
}

// ---------- 公开素材 ----------

var mediaExt = map[string]string{".jpg": "image", ".jpeg": "image", ".png": "image", ".webp": "image", ".gif": "image", ".svg": "image",
	".mp4": "video", ".webm": "video", ".mov": "video"}

var mediaNameRe = regexp.MustCompile(`^[^/\\\x00-\x1f]{1,120}$`)

type mediaLimit struct {
	mu   sync.Mutex
	hits map[string][]time.Time
}

var mediaRL mediaLimit

func (l *mediaLimit) allow(ip string, per int) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.hits == nil || len(l.hits) > 10000 {
		l.hits = map[string][]time.Time{}
	}
	cut := time.Now().Add(-time.Minute)
	keep := l.hits[ip][:0]
	for _, t := range l.hits[ip] {
		if t.After(cut) {
			keep = append(keep, t)
		}
	}
	if len(keep) >= per {
		l.hits[ip] = keep
		return false
	}
	l.hits[ip] = append(keep, time.Now())
	return true
}

type mediaConf struct {
	RateLimit bool `json:"rateLimit"`
	PerMinute int  `json:"perMinute"`
}

func (s *Server) mediaConf() mediaConf {
	c := mediaConf{RateLimit: true, PerMinute: 120}
	_, _ = s.store.GetSetting("media.config", &c)
	return c
}

func (s *Server) mediaDir() string { return filepath.Join(s.cfg.DataDir, "media") }

func validMediaName(n string) bool {
	return mediaNameRe.MatchString(n) && !strings.HasPrefix(n, ".") && mediaExt[strings.ToLower(filepath.Ext(n))] != "" && filepath.Base(n) == n
}

func (s *Server) mediaRoutes(m *http.ServeMux, a func(string, http.HandlerFunc)) {
	m.HandleFunc("GET /media/{name}", func(w http.ResponseWriter, r *http.Request) {
		n := r.PathValue("name")
		if !validMediaName(n) {
			http.NotFound(w, r)
			return
		}
		if c := s.mediaConf(); c.RateLimit && s.currentSession(r) == nil && !mediaRL.allow(clientIP(r), c.PerMinute) {
			http.Error(w, "请求过于频繁", http.StatusTooManyRequests)
			return
		}
		f, err := os.Open(filepath.Join(s.mediaDir(), n))
		if err != nil {
			http.NotFound(w, r)
			return
		}
		defer f.Close()
		st, err := f.Stat()
		if err != nil || st.IsDir() {
			http.NotFound(w, r)
			return
		}
		if ct := mime.TypeByExtension(strings.ToLower(filepath.Ext(n))); ct != "" {
			w.Header().Set("Content-Type", ct)
		}
		// SVG 里可能带脚本：禁止执行
		w.Header().Set("Content-Security-Policy", "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; media-src 'self'; sandbox")
		w.Header().Set("Cache-Control", "public, max-age=86400")
		http.ServeContent(w, r, n, st.ModTime(), f)
	})

	list := func() []map[string]any {
		out := []map[string]any{}
		ents, _ := os.ReadDir(s.mediaDir())
		for _, e := range ents {
			if e.IsDir() || !validMediaName(e.Name()) {
				continue
			}
			info, err := e.Info()
			if err != nil {
				continue
			}
			out = append(out, map[string]any{"name": e.Name(), "type": mediaExt[strings.ToLower(filepath.Ext(e.Name()))],
				"size": info.Size(), "mtime": info.ModTime().UTC().Format(time.RFC3339), "mtimeMs": info.ModTime().UnixMilli(), "url": "/media/" + url.PathEscape(e.Name()), "blocked": false})
		}
		sort.Slice(out, func(i, j int) bool { return out[i]["mtimeMs"].(int64) > out[j]["mtimeMs"].(int64) })
		return out
	}
	a("GET /api/admin/public-files", func(w http.ResponseWriter, r *http.Request) { okMsg(w, "ok", list()) })
	a("GET /api/admin/public-files/settings", func(w http.ResponseWriter, r *http.Request) {
		c := s.mediaConf()
		okMsg(w, "ok", map[string]any{"urlPrefix": "/media", "rateLimit": map[string]any{"enabled": c.RateLimit, "perMinute": c.PerMinute}})
	})
	a("POST /api/admin/public-files/upload", func(w http.ResponseWriter, r *http.Request) {
		r.Body = http.MaxBytesReader(w, r.Body, 100<<20+1<<20)
		if err := r.ParseMultipartForm(8 << 20); err != nil {
			fail(w, 400, "FILE_TOO_LARGE", "文件不能超过 100 MB")
			return
		}
		f, hd, err := r.FormFile("file")
		if err != nil {
			fail(w, 400, "NO_FILE", "选择要上传的素材文件")
			return
		}
		defer f.Close()
		name := strings.TrimSpace(r.FormValue("filename"))
		if name == "" {
			name = filepath.Base(strings.ReplaceAll(hd.Filename, "\\", "/"))
		}
		if !validMediaName(name) {
			fail(w, 400, "INVALID_NAME", "仅支持 JPG、PNG、WebP、GIF、SVG、MP4、WebM、MOV，文件名不能含斜杠或以点开头")
			return
		}
		if hd.Size <= 0 {
			fail(w, 400, "EMPTY_FILE", "不能上传空文件")
			return
		}
		if err := os.MkdirAll(s.mediaDir(), 0o755); err != nil {
			fail(w, 500, "SAVE_FAILED", "保存失败")
			return
		}
		dst := filepath.Join(s.mediaDir(), name)
		if _, err := os.Lstat(dst); err == nil { // 覆盖后访客浏览器还会用一天的旧图，不如换个名字
			fail(w, 409, "FILE_EXISTS", "已有同名文件「"+name+"」，请换个文件名，或先删除旧文件")
			return
		}
		tmp, err := os.CreateTemp(s.mediaDir(), ".up-*")
		if store.NoteErr(err) != nil {
			fail(w, 500, "SAVE_FAILED", "保存失败")
			return
		}
		_, err = io.Copy(tmp, f)
		tmp.Close()
		if store.NoteErr(err) != nil || os.Rename(tmp.Name(), dst) != nil {
			os.Remove(tmp.Name())
			fail(w, 500, "SAVE_FAILED", "保存失败")
			return
		}
		s.audit(r, "public_file_uploaded", map[string]any{"name": name, "size": hd.Size})
		for _, it := range list() {
			if it["name"] == name {
				okMsg(w, "上传成功", it)
				return
			}
		}
		okMsg(w, "上传成功", nil)
	})
	a("DELETE /api/admin/public-files/{name}", func(w http.ResponseWriter, r *http.Request) {
		n := r.PathValue("name")
		if !validMediaName(n) || os.Remove(filepath.Join(s.mediaDir(), n)) != nil {
			fail(w, 404, "NOT_FOUND", "文件不存在")
			return
		}
		s.audit(r, "public_file_deleted", map[string]any{"name": n})
		okMsg(w, "已删除", nil)
	})

	// 个性化
	a("GET /api/admin/personalization", func(w http.ResponseWriter, r *http.Request) {
		meta := s.persMeta()
		set := s.personalization()
		meta["settings"] = set
		meta["siteName"] = s.site().Name
		meta["adminMenu"] = s.adminMenu()
		// 前台导航「大屏」一项：按大屏主题实际是否开启显示（之前模板里写死未开启）
		if nm, _ := meta["navigationModel"].(map[string]any); nm != nil {
			sc := map[string]any{"enabled": false, "label": nil}
			if s.screenTheme() == "orbit" {
				sc = map[string]any{"enabled": true, "label": "Orbit 值守大屏"}
			}
			nm["showcase"] = sc
			nm["websshEnabled"] = !s.misc().WebSSHOff
			s.addPluginMenus(nm, set)
		}
		okMsg(w, "ok", meta)
	})
	a("POST /api/admin/personalization", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			Personalization map[string]any `json:"personalization"`
			Action          string         `json:"action"`
		}
		if err := readJSON(r, &b); err != nil || b.Personalization == nil {
			fail(w, 400, "INVALID_REQUEST", "请求格式错误")
			return
		}
		cur, msg := s.savePers(b.Personalization, b.Action == "reset")
		if msg != "" {
			fail(w, 400, "INVALID_SETTINGS", msg)
			return
		}
		keys := make([]string, 0, len(b.Personalization))
		for k := range b.Personalization {
			keys = append(keys, k)
		}
		s.audit(r, "personalization_updated", map[string]any{"sections": keys, "reset": b.Action == "reset"})
		okMsg(w, "已保存", map[string]any{"settings": cur})
	})
	// 右上角主题菜单（前台、后台）里的「壁纸 / 毛玻璃 / 配色预设 / 自定义样式」开关：存到站点设置，回 code:1
	a("POST /admin/personalization", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			Personalization map[string]any `json:"personalization"`
		}
		if err := readJSON(r, &b); err != nil || b.Personalization == nil {
			writeJSON(w, 400, map[string]any{"code": 0, "success": false, "msg": "请求格式错误", "message": "请求格式错误"})
			return
		}
		cur, msg := s.savePers(b.Personalization, false)
		if msg != "" {
			writeJSON(w, 400, map[string]any{"code": 0, "success": false, "msg": msg, "message": msg})
			return
		}
		keys := make([]string, 0, len(b.Personalization))
		for k := range b.Personalization {
			keys = append(keys, k)
		}
		s.audit(r, "personalization_updated", map[string]any{"sections": keys, "source": "theme-menu"})
		writeJSON(w, 200, map[string]any{"code": 1, "success": true, "msg": "已保存", "message": "已保存", "data": map[string]any{"settings": cur}})
	})
}

// saveMediaSettings 系统设置里的公开素材访问配置（/admin/setting）。
func (s *Server) saveMediaSettings(b map[string]any) string {
	c := s.mediaConf()
	changed := false
	if v, has := b["public_files_url_prefix"]; has {
		if p, _ := v.(string); p != "" && strings.TrimRight(p, "/") != "/media" {
			return "素材地址前缀固定为 /media"
		}
	}
	if v, okV := b["public_files_rate_limit.enabled"].(bool); okV {
		c.RateLimit, changed = v, true
	}
	if v, has := b["public_files_rate_limit.per_minute"]; has {
		f, _ := v.(float64)
		if f < 1 || f > 10000 {
			return "每分钟请求数需为 1–10000"
		}
		c.PerMinute, changed = int(f), true
	}
	if changed {
		if err := s.store.SetSetting("media.config", c); err != nil {
			return saveText("保存失败")
		}
	}
	return ""
}

// pluginMenu 已启用插件想放进后台左侧菜单的页面；默认不显示，要在「后台菜单」里打开。
type pluginMenu struct{ ID, Plugin, Name, Title, Icon, Path, Group, After string }

func (s *Server) pluginMenus() []pluginMenu {
	var out []pluginMenu
	p := s.plugins()
	for _, r := range p.list() {
		p.mu.Lock()
		m, on := r.m, r.Enabled
		p.mu.Unlock()
		if m == nil || !on {
			continue
		}
		for _, pg := range m.Contributes.Pages {
			var at struct{ Group, After string }
			if json.Unmarshal(pg.Menu, &at) != nil {
				continue
			}
			switch at.Group {
			case "core", "tools", "servers", "monitor", "notification":
			default:
				at.Group = "tools"
			}
			out = append(out, pluginMenu{"plugin:" + r.ID + ":" + pg.ID, r.ID, m.Name, pg.Title, gnIcon(pg.Icon),
				"/admin/plugins/" + r.ID + "/pages/" + pg.ID, at.Group, at.After})
		}
	}
	return out
}

// menuOrder 后台菜单每一组里的顺序；没排过的插件页面放到它声明的位置。
func menuOrder(nav map[string]any, plugs []pluginMenu) map[string][]string {
	out := map[string][]string{}
	for g, ids := range mm(nav["order"]) {
		out[g] = strs(ids)
	}
	for _, p := range plugs {
		l := out[p.Group]
		if slices.Contains(l, p.ID) {
			continue
		}
		i := slices.Index(l, p.After) + 1
		if i == 0 {
			i = len(l)
		}
		out[p.Group] = slices.Insert(l, i, p.ID)
	}
	return out
}

// adminMenu 后台左侧菜单：按「个性化 → 后台菜单」的隐藏和顺序生成，加上设为显示的插件页面。
func (s *Server) adminMenu() []any {
	nav := mm(mm(s.personalization()["navigation"])["admin"])
	plugs := s.pluginMenus()
	order := menuOrder(nav, plugs)
	hidden, shown := strs(nav["hidden"]), strs(nav["shown"])
	if s.misc().WebSSHOff {
		hidden = append(hidden, "ssh-scripts")
	}
	id := func(x any) string { return fmtStr(mm(x)["id"]) }
	arrange := func(group string, items []any) []any {
		for _, p := range plugs {
			if p.Group == group && slices.Contains(shown, p.ID) {
				items = append(items, map[string]any{"id": p.ID, "path": p.Path, "icon": p.Icon, "text": p.Title, "fixed": false, "badge": nil})
			}
		}
		items = slices.DeleteFunc(items, func(x any) bool { return mm(x)["fixed"] != true && slices.Contains(hidden, id(x)) })
		rank := func(x any) int { // 固定的在最前，没排过的在最后
			if mm(x)["fixed"] == true {
				return -1
			}
			if i := slices.Index(order[group], id(x)); i >= 0 {
				return i
			}
			return len(order[group])
		}
		slices.SortStableFunc(items, func(a, b any) int { return rank(a) - rank(b) })
		return items
	}
	menu, _ := mm(clone(s.bootAdmin)["admin"])["menu"].([]any)
	out := []any{}
	for _, x := range menu {
		sec := mm(x)
		items, _ := sec["items"].([]any)
		for _, it := range items {
			if kids, _ := mm(it)["children"].([]any); len(kids) > 0 {
				mm(it)["children"] = arrange(id(it), kids)
			}
		}
		if items = arrange(id(sec), items); len(items) > 0 {
			sec["items"] = items
			out = append(out, sec)
		}
	}
	return out
}

// addPluginMenus 「后台菜单」设置里列出插件页面；顺序里也要有它们，设置页才显示得出来。
func (s *Server) addPluginMenus(model, settings map[string]any) {
	plugs := s.pluginMenus()
	if len(plugs) == 0 {
		return
	}
	put := func(group string, list any, where string) any {
		out, _ := list.([]any)
		for _, p := range plugs {
			if p.Group == group {
				out = append(out, map[string]any{"id": p.ID, "text": p.Title, "fixed": false, "defaultHidden": true, "plugin": p.Plugin, "pluginName": p.Name, "location": where, "feature": nil})
			}
		}
		return out
	}
	secs, _ := model["admin"].([]any)
	for _, x := range secs {
		sec := mm(x)
		items, _ := sec["items"].([]any)
		for _, it := range items {
			if mm(it)["children"] != nil {
				mm(it)["children"] = put(fmtStr(mm(it)["id"]), mm(it)["children"], fmtStr(sec["section"])+" › "+fmtStr(mm(it)["text"]))
			}
		}
		sec["items"] = put(fmtStr(sec["id"]), items, fmtStr(sec["section"]))
	}
	nav := sub(sub(settings, "navigation"), "admin")
	nav["order"] = menuOrder(nav, plugs)
}

// customCSS 个性化里的自定义 CSS，只给前台用；on 是开关。
func (s *Server) customCSS() (css string, on bool) {
	c := mm(s.personalization()["publicUserCustomCss"])
	css, _ = c["css"].(string)
	if strings.TrimSpace(css) == "" {
		css = ""
	}
	return css, c["enabled"] == true
}

// applyBootTheme 前台启动配置里的主题（默认主题、壁纸、玻璃、配色）跟随当前个性化设置，
// 不用模板里写死的值。
func (s *Server) applyBootTheme(th map[string]any) {
	p := s.personalization()
	if t, _ := p["theme"].(map[string]any); t != nil {
		if m, _ := t["defaultMode"].(string); m == "light" || m == "dark" || m == "system" {
			th["defaultMode"] = m
		}
		if v, ok := t["pageTransitionsEnabled"].(bool); ok {
			th["pageTransitions"] = v
		}
	}
	if wp, _ := p["wallpaper"].(map[string]any); wp != nil {
		w := map[string]any{"sourceMode": "static", "dominantColor": ""}
		for k, v := range wp {
			w[k] = v
		}
		th["wallpaper"] = w
	}
	if g, _ := p["glassmorphism"].(map[string]any); g != nil {
		gl, _ := th["glass"].(map[string]any)
		if gl == nil {
			gl = map[string]any{}
		}
		for _, k := range []string{"enabled", "blur", "lightOpacity", "darkOpacity", "saturation", "dayAutoLift"} {
			if v, ok := g[k]; ok {
				gl[k] = v
			}
		}
		th["glass"] = gl
	}
	if br, _ := p["branding"].(map[string]any); br != nil {
		for _, k := range []string{"brandColor", "surfaceColor", "surfaceColorDark"} {
			if v, ok := br[k].(string); ok {
				th[k] = v
			}
		}
	}
}

// applyBootHome 把后台「个性化」里的首页、页脚、Logo 设置写进前台启动数据（#ds-bootstrap 的 home / site）。
// 缺省值与后台个性化页的规整规则一致。
func (s *Server) applyBootHome(home, site map[string]any, admin bool) {
	p := s.personalization()
	sec := func(k string) map[string]any {
		m, _ := p[k].(map[string]any)
		if m == nil {
			m = map[string]any{}
		}
		return m
	}
	on := func(m map[string]any, k string) bool { v, ok := m[k].(bool); return !ok || v } // 缺省开
	is := func(m map[string]any, k string) bool { v, _ := m[k].(bool); return v }         // 缺省关
	str := func(m map[string]any, k, def string) string {
		if v, _ := m[k].(string); v != "" {
			return v
		}
		return def
	}
	view := func(v, def string) string {
		if v == "list" || v == "card" {
			return v
		}
		return def
	}

	vs := sec("viewSettings")
	dv := view(str(vs, "defaultView", ""), "list")
	home["view"] = dv
	home["views"] = map[string]any{"desktop": view(str(vs, "desktopView", ""), dv), "mobile": view(str(vs, "mobileView", ""), dv)}
	home["listStyle"] = str(vs, "listStyle", "framed")
	if u, _ := p["speedUnit"].(string); u == "bits" || u == "bytes" {
		home["speedUnit"] = u
	}
	ns, nw := sec("nodesStatus"), sec("networkStatus")
	home["nodesEnabled"] = on(ns, "enabled")
	home["offlineNodesLast"] = is(ns, "offlineNodesLast")
	home["networkEnabled"] = on(nw, "enabled")
	home["networkHasTargets"] = len(s.usedTargets(s.latencyTargets(), s.nqNodes(admin))) > 0
	home["metricPill"] = str(nw, "metricPill", "auto")
	home["tagsVisible"] = admin || visibleIn(p, "tagVisibility")
	rd := sec("regionDisplay")
	mv := "2d"
	if str(rd, "mapView", "") == "3d" {
		mv = "3d"
	}
	home["region"] = map[string]any{"enabled": on(rd, "enabled"), "showGlobe": on(rd, "showGlobe"), "hideMobileGlobe": is(rd, "hideMobileGlobe"),
		"mapFlags": on(rd, "mapFlags"), "mapSpeed": is(rd, "mapSpeed"), "mapArcs": is(rd, "mapArcs"), "mapView": mv}
	ap := sec("assetPreview")
	dp := 2.0
	if v, ok := ap["decimalPlaces"].(float64); ok {
		dp = v
	}
	vm := "remaining"
	if str(ap, "valueDisplayMode", "") == "created" {
		vm = "created"
	}
	home["assetPreview"] = map[string]any{"visible": is(ap, "enabled") && (admin || is(ap, "guestVisible")),
		"valueDisplayMode": vm, "decimalPlaces": dp, "enableAnimation": on(ap, "enableAnimation")}
	fv := sec("homeFieldVisibility")
	home["fields"] = map[string]any{"latency": on(fv, "latency"), "packetLoss": on(fv, "packetLoss"), "expireTime": on(fv, "expireTime"),
		"uptime": on(fv, "uptime"), "resourceValues": is(fv, "resourceValues")}

	// 页脚：按后台「页脚」设置；Nodelux / GitHub 链接默认显示（和后台默认一致），不再有致谢行
	ft := sub(site, "footer")
	// 后台「页脚」存在 footer 里（老数据可能在 footerView）
	fw := sec("footer")
	if len(fw) == 0 {
		fw = sec("footerView")
	}
	ft["showNodeluxLink"] = true
	ft["showGithub"] = true
	ft["showCredits"] = false
	for _, k := range []string{"showFooter", "showVersion", "showNodeluxLink", "showGithub"} {
		if v, ok := fw[k].(bool); ok {
			ft[k] = v
		}
	}
	if v, ok := fw["customLinks"].([]any); ok {
		for _, x := range v {
			if l, okL := x.(map[string]any); okL {
				l["icon"] = footerIcon(fmtStr(l["iconKey"]))
			}
		}
		ft["customLinks"] = v
	}
	if v, ok := fw["customText"].(string); ok {
		ft["customText"] = v
	}
	if lg := str(sec("branding"), "logo", ""); lg != "" {
		site["logoUrl"] = lg
		site["iconUrl"] = lg
	}
}

var camelRe = regexp.MustCompile(`([a-z])([A-Z])`)

// footerIcon 后台存的图标名换成前台图标库的写法，例如 brandGithub → brand-github。
func footerIcon(k string) string {
	switch k {
	case "info", "alert":
		return k + "-circle"
	case "warning":
		return "alert-triangle"
	}
	return strings.ToLower(camelRe.ReplaceAllString(k, "$1-$2"))
}

// applyBootStat 节点详情页标签（#ds-bootstrap 的 stat 与 site.navigation.nodeInfoAllowed），按后台「导航」设置：
// all = 访客和管理员都能看，admin = 只有管理员，其余隐藏；终端、手动诊断只给管理员。
func (s *Server) applyBootStat(b, site map[string]any, admin bool) {
	p := s.personalization()
	nav, _ := p["navigation"].(map[string]any)
	node, _ := nav["node"].(map[string]any)
	order := []string{"ip-info", "network-quality", "mtr-monitor"}
	if o, okO := node["order"].([]any); okO && len(o) > 0 {
		order = order[:0]
		for _, v := range o {
			if id, _ := v.(string); id != "" {
				order = append(order, id)
			}
		}
	}
	visible, allowed := []string{"status"}, []string{"status"}
	allowedInfo := map[string]any{}
	for _, id := range order {
		m := nodeTabMode(p, id)
		allowedInfo[id] = m == "all"
		if m == "all" || (admin && m == "admin") {
			visible = append(visible, id)
		}
		if m != "admin" || admin { // 隐藏入口的：标签栏不显示，直接打开链接还能看
			allowed = append(allowed, id)
		}
	}
	tools := []string{}
	if admin {
		tOrder := []string{"terminal", "manual-diagnosis"}
		if o, okO := node["toolOrder"].([]any); okO && len(o) > 0 {
			tOrder = tOrder[:0]
			for _, v := range o {
				if id, _ := v.(string); id != "" {
					tOrder = append(tOrder, id)
				}
			}
		}
		tm, _ := node["tools"].(map[string]any)
		for _, id := range tOrder {
			if id == "terminal" && s.misc().WebSSHOff { // 总开关关了，终端入口不显示
				continue
			}
			if on, okT := tm[id].(bool); !okT || on {
				tools = append(tools, id)
			}
		}
	}
	sub(site, "navigation")["nodeInfoAllowed"] = allowedInfo
	b["stat"] = map[string]any{"websshEnabled": admin && slices.Contains(tools, "terminal"),
		"tabs": map[string]any{"visible": visible, "allowed": allowed, "tools": tools}, "guestDetailEnabled": visibleIn(p, "nodeDetail")}
}

// applyBootNav 前台顶部导航：按后台「前台导航」的顺序、可见范围、自定义链接和滚动方式生成。
func (s *Server) applyBootNav(site map[string]any, admin bool) {
	nav, _ := s.personalization()["navigation"].(map[string]any)
	if nav == nil {
		return
	}
	scroll := "fixed"
	if nav["scrollBehavior"] == "scroll" {
		scroll = "scroll"
	}
	sub(site, "nav")["scroll"] = scroll
	pub, _ := nav["public"].(map[string]any)
	if pub == nil {
		return
	}
	show := func(m any) bool { return m == nil || m == "all" || (admin && m == "admin") }
	builtin := map[string]map[string]any{
		"network-quality": {"href": "/network-quality", "label": "网络质量", "icon": "network-quality"},
		"service-status":  {"href": "/service-status", "label": "服务状态", "icon": "heartbeat"},
	}
	if scr := s.screenTheme(); scr != "" {
		builtin["showcase"] = map[string]any{"href": "/theme/" + scr, "label": "大屏", "icon": "device-tv"}
	}
	modes, _ := pub["items"].(map[string]any)
	links := map[string]map[string]any{}
	ll, _ := pub["links"].([]any)
	for _, x := range ll {
		if m := mm(x); m["id"] != nil {
			links[fmt.Sprint(m["id"])] = m
		}
	}
	items := []map[string]any{{"id": "home", "kind": "builtin", "href": "/", "label": "首页", "icon": "home", "newWindow": false}}
	order, _ := pub["order"].([]any)
	done := map[string]bool{}
	for _, x := range append(slices.Clone(order), "network-quality", "service-status", "showcase") {
		id := fmt.Sprint(x)
		if done[id] {
			continue
		}
		done[id] = true
		if l := links[id]; l != nil {
			u, _ := l["url"].(string)
			if show(l["visibility"]) && navURL(u) {
				items = append(items, map[string]any{"id": id, "kind": "link", "href": u, "label": l["text"], "icon": l["icon"], "newWindow": l["newWindow"] == true})
			}
			continue
		}
		b := builtin[id]
		if b == nil || !show(modes[id]) {
			continue
		}
		b["id"], b["kind"], b["newWindow"] = id, "builtin", false
		items = append(items, b)
	}
	sub(site, "navigation")["items"] = items
}

// navURL 自定义链接只允许站内路径和 http(s) 地址。
func navURL(u string) bool {
	return (strings.HasPrefix(u, "/") && !strings.HasPrefix(u, "//")) || strings.HasPrefix(u, "https://") || strings.HasPrefix(u, "http://")
}
