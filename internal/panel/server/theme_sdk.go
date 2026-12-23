package server

// 前台主题 SDK v1：
//   主题包：manifest.json（format 1、type theme、theme.sdk 1、theme.entry、theme.pages、theme.settingsSchema）+ 构建产物。
//   接管页面：home（/）必选；node（/stats/<sid>）、network-quality、service-status（含单服务页）按声明接管；
//     登录页、后台、没声明的页面仍用官方界面；?nlx_theme=off 临时看官方界面；托管展示页固定官方界面。
//   主控注入：<base href="/_t/<id>/<digest>/"> 紧跟 <head>；<!--nlx:inject-->（老主题的 <!--ds:inject--> 也认）处放首屏守护脚本、#ds-theme（主题信息）、
//     #ds-bootstrap（站点启动配置 + 主题设置 + 预览状态）和 /_theme-sdk/v1.js（运行期 SDK）。
//     主题 10 秒内没 ready() 或就绪前出错，首屏守护把访客退回官方页面（管理员预览时不退，留现场）。
//   主题设置：settings.schema.json（JSON Schema 子集，同插件），后台自动生成表单；单套 ≤ 16 KiB；随访客页面公开下发。
//   限制：zip ≤ 50 MiB、单文件 ≤ 8 MiB、≤ 5000 个文件；一个站点最多 10 套主题。

import (
	"archive/zip"
	"bytes"
	"cmp"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

const (
	themeSDKMaxFile   = 8 << 20
	themeSDKMaxZip    = 50 << 20
	themeSDKMaxFiles  = 5000
	themeSDKMaxTotal  = 200 << 20
	themeMaxInstalled = 10
	themeSettingsMax  = 16 << 10
	themeMetaFile     = ".meta.json" // 安装时写入的主题信息（SDK 主题）
	themeSDKDir       = "_nlx/sdk"   // 前端 vite.theme-sdk.config.ts 的输出目录
	themeInjectMark   = "<!--nlx:inject-->"
	themeInjectLegacy = "<!--ds:inject-->" // 早期主题用的占位符，照样认
)

var themePageRe = regexp.MustCompile(`^[a-z][a-z0-9-]{1,40}$`)

// themeKnownPages 主控能接管的页面（主题可声明更多，按交集接管）
var themeKnownPages = map[string]bool{"home": true, "node": true, "network-quality": true, "service-status": true}

type themeManifest struct {
	Format      int               `json:"format"`
	Type        string            `json:"type"`
	ID          string            `json:"id"`
	Name        string            `json:"name"`
	Description string            `json:"description"`
	Version     string            `json:"version"`
	Author      string            `json:"author"`
	License     string            `json:"license"`
	Homepage    string            `json:"homepage"`
	Engines     map[string]string `json:"engines"`
	Theme       struct {
		Schema         int               `json:"schema"`
		SDK            int               `json:"sdk"`
		Targets        map[string]string `json:"targets"`
		Entry          string            `json:"entry"`
		Pages          []string          `json:"pages"`
		SettingsSchema string            `json:"settingsSchema"`
		Preview        any               `json:"preview"`
	} `json:"theme"`
}

// themeLoad 读一套已安装主题的信息：SDK 主题读 .meta.json，旧格式读 theme.json
func (s *Server) themeLoad(id string) (themeMeta, bool) {
	if !themeIDRe.MatchString(id) {
		return themeMeta{}, false
	}
	dir := filepath.Join(s.themeDir(), id)
	var m themeMeta
	if b, err := os.ReadFile(filepath.Join(dir, themeMetaFile)); err == nil {
		if json.Unmarshal(b, &m) == nil && m.ID == id && m.SDK == 1 {
			return m, true
		}
		return themeMeta{}, false
	}
	b, err := os.ReadFile(filepath.Join(dir, "theme.json"))
	if err != nil || json.Unmarshal(b, &m) != nil || m.ID != id {
		return themeMeta{}, false
	}
	if _, err := os.Stat(filepath.Join(dir, "index.html")); err != nil {
		return themeMeta{}, false
	}
	m.SDK = 0
	return m, true
}

// zipRootOf 找主题包根目录（manifest.json 或 theme.json 所在目录，最多多包一层）。
// 有几个同名文件时取最外层的：构建产物里也可能带着自己的 manifest.json。depth 是包了几层，-1 表示没有
func zipRootOf(zr *zip.Reader, name string) (root string, depth int) {
	depth = -1
	for _, f := range zr.File {
		n := strings.ReplaceAll(f.Name, "\\", "/")
		if d := strings.Count(strings.Trim(n, "/"), "/"); path.Base(n) == name && d <= 1 && (depth < 0 || d < depth) {
			root, depth = strings.TrimSuffix(n, name), d
		}
	}
	return root, depth
}

// readThemeZip 读出主题包里的文件（相对根目录）；跳过隐藏文件，拒绝链接和可疑路径
func readThemeZip(zr *zip.Reader, root string, maxFile int64) (map[string][]byte, error) {
	files := map[string][]byte{}
	var total int64
	for _, f := range zr.File {
		n := strings.ReplaceAll(f.Name, "\\", "/")
		if !strings.HasPrefix(n, root) || f.FileInfo().IsDir() {
			continue
		}
		rel := strings.TrimPrefix(n, root)
		clean := path.Clean("/" + rel)[1:]
		if clean == "" || clean != rel || strings.HasPrefix(clean, "../") || strings.Contains(clean, "/../") {
			return nil, errors.New("主题包里有不安全的路径：" + cutUTF8(n, 80))
		}
		hidden := false
		for _, seg := range strings.Split(clean, "/") {
			if strings.HasPrefix(seg, ".") {
				hidden = true
			}
		}
		if hidden {
			continue
		}
		if f.Mode()&os.ModeSymlink != 0 || !f.Mode().IsRegular() {
			return nil, errors.New("主题包里不能有链接文件")
		}
		if f.UncompressedSize64 > uint64(maxFile) {
			return nil, fmt.Errorf("文件 %s 超过 %d MiB", cutUTF8(clean, 80), maxFile>>20)
		}
		rc, err := f.Open()
		if err != nil {
			return nil, errors.New("读取主题包失败")
		}
		b, err := io.ReadAll(io.LimitReader(rc, maxFile+1))
		rc.Close()
		if err != nil || int64(len(b)) > maxFile {
			return nil, errors.New("读取主题包失败")
		}
		if total += int64(len(b)); total > themeSDKMaxTotal {
			return nil, errors.New("主题包解压后太大")
		}
		files[clean] = b
	}
	return files, nil
}

// checkThemeManifest 校验 SDK 主题清单，返回整理后的信息
func checkThemeManifest(raw []byte, files map[string][]byte) (themeMeta, *themeManifest, error) {
	var m themeManifest
	if err := json.Unmarshal(raw, &m); err != nil {
		return themeMeta{}, nil, errors.New("manifest.json 不是合法的 JSON：" + err.Error())
	}
	bad := func(msg string) (themeMeta, *themeManifest, error) { return themeMeta{}, nil, errors.New(msg) }
	if m.Type == "plugin" {
		return bad("这是插件包，请到「插件」页安装")
	}
	if m.Format != 1 || m.Type != "theme" {
		return bad("manifest.json 里 format 要是 1、type 要是 theme")
	}
	m.ID = strings.TrimSpace(m.ID)
	if !themeIDRe.MatchString(m.ID) {
		return bad("主题 id 只能用小写字母、数字和 -，3～40 位")
	}
	if strings.HasPrefix(m.ID, "nodelux-") {
		return bad("id 不能以 nodelux- 开头（官方保留），请换一个前缀")
	}
	if m.Theme.SDK != 1 {
		return bad("theme.sdk 要写 1（主题 SDK v1）")
	}
	name := safeText(strings.TrimSpace(m.Name))
	if name == "" || len([]rune(name)) > 60 {
		return bad("name 必填，不超过 60 字")
	}
	if !semverRe.MatchString(m.Version) {
		return bad("version 要用三段语义版本，如 1.2.0")
	}
	if e := m.Engines["nodelux"]; e != "" {
		if okV, err := engineOK(e, NodeluxCompat); err != nil {
			return bad("engines.nodelux 写法不对：" + err.Error())
		} else if !okV {
			return bad("这套主题要求面板版本 " + cutUTF8(safeText(e), 60) + "，现在是 " + NodeluxCompat)
		}
	}
	entry, okE := cleanPkgPath(m.Theme.Entry)
	if !okE || !strings.HasSuffix(strings.ToLower(entry), ".html") {
		return bad("theme.entry 要指向包里的 .html 文件，如 dist/index.html")
	}
	eb, okF := files[entry]
	if !okF {
		return bad("找不到入口文件 " + entry)
	}
	if !hasInjectMark(eb) {
		return bad(entry + " 缺少 <!--nlx:inject--> 占位符，主控无法注入 SDK 与启动数据")
	}
	if !bytes.Contains(bytes.ToLower(eb), []byte("</body>")) {
		return bad(entry + " 缺少 </body>")
	}
	var pages []string
	seen := map[string]bool{}
	for _, p := range m.Theme.Pages {
		if !themePageRe.MatchString(p) {
			return bad("theme.pages 里的页面名写法不对：" + p)
		}
		if !seen[p] {
			seen[p] = true
			pages = append(pages, p)
		}
	}
	if !seen["home"] {
		return bad("theme.pages 必须包含 home（首页）")
	}
	meta := themeMeta{ID: m.ID, Name: cutUTF8(name, 60), Version: m.Version, Description: cutUTF8(safeText(strings.TrimSpace(m.Description)), 300),
		Author: cutUTF8(safeText(strings.TrimSpace(m.Author)), 100), SDK: 1, Entry: entry, Pages: pages, License: cutUTF8(safeText(m.License), 60)}
	if hp := strings.TrimSpace(m.Homepage); strings.HasPrefix(hp, "https://") && len(hp) <= 300 {
		meta.Homepage = hp
	}
	if m.Theme.SettingsSchema != "" {
		sp, okS := cleanPkgPath(m.Theme.SettingsSchema)
		if !okS {
			return bad("theme.settingsSchema 路径不对")
		}
		sb, okB := files[sp]
		if !okB {
			return bad("找不到设置表单文件 " + sp)
		}
		var sch map[string]any
		if json.Unmarshal(sb, &sch) != nil {
			return bad(sp + " 不是合法的 JSON 对象")
		}
		if t, _ := sch["type"].(string); t != "object" {
			return bad(sp + " 顶层 type 要是 object")
		}
		if err := checkSchema(sch, 0); err != nil {
			return bad(sp + "：" + err.Error())
		}
		meta.SettingsSchema = sp
	}
	return meta, &m, nil
}

// installSDKTheme 安装 SDK v1 主题包
func (s *Server) installSDKTheme(zr *zip.Reader, root string, data []byte, replaceActive string) (themeMeta, string, error) {
	files, err := readThemeZip(zr, root, themeSDKMaxFile)
	if err != nil {
		return themeMeta{}, "", err
	}
	meta, _, err := checkThemeManifest(files["manifest.json"], files)
	if err != nil {
		return themeMeta{}, "", err
	}
	if meta.ID == s.activeTheme() && replaceActive != meta.ID {
		return meta, "", errActiveTheme
	}
	if _, exists := s.themeLoad(meta.ID); !exists {
		if list, _ := s.themeList(); len(list) >= themeMaxInstalled {
			return themeMeta{}, "", fmt.Errorf("最多安装 %d 套主题，先删掉不用的", themeMaxInstalled)
		}
	}
	h := sha256.Sum256(data)
	meta.Digest = hex.EncodeToString(h[:8])
	meta.InstalledAt = time.Now().Unix()
	tmp, err := os.MkdirTemp(s.themeDir(), ".up-")
	if err != nil {
		return themeMeta{}, "", errors.New(saveText("创建主题目录失败", err))
	}
	defer os.RemoveAll(tmp)
	for rel, b := range files {
		p := filepath.Join(tmp, filepath.FromSlash(rel))
		if !strings.HasPrefix(p, tmp+string(os.PathSeparator)) {
			continue
		}
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			return themeMeta{}, "", errors.New(saveText("写入主题失败", err))
		}
		if err := os.WriteFile(p, b, 0o644); err != nil {
			return themeMeta{}, "", errors.New(saveText("写入主题失败", err))
		}
	}
	mb, _ := json.MarshalIndent(meta, "", "  ")
	if err := os.WriteFile(filepath.Join(tmp, themeMetaFile), mb, 0o644); err != nil {
		return themeMeta{}, "", errors.New(saveText("写入主题失败", err))
	}
	action, err := s.swapThemeDir(tmp, meta.ID)
	if err != nil {
		return themeMeta{}, "", err
	}
	return meta, action, nil
}

// swapThemeDir 把临时目录整体换成正式主题目录；换不上就把旧的放回去
func (s *Server) swapThemeDir(tmp, id string) (string, error) {
	dst := filepath.Join(s.themeDir(), id)
	old := dst + ".old"
	action := "installed"
	if _, err := os.Stat(dst); err == nil {
		action = "updated"
		_ = os.RemoveAll(old)
		if err := os.Rename(dst, old); err != nil {
			return "", errors.New("替换旧主题失败，主题没有变")
		}
	}
	if err := os.Rename(tmp, dst); err != nil {
		if action == "updated" {
			_ = os.Rename(old, dst)
		}
		return "", errors.New("安装主题失败，请再试一次")
	}
	_ = os.RemoveAll(old)
	return action, nil
}

// ---------- 主题设置 ----------

type themeSettingsRec struct {
	Settings map[string]any `json:"settings"`
	Revision int            `json:"revision"`
}

func themeSettingsKey(id string) string { return "theme.settings." + id }

// themeSchemaRaw 设置表单原文：给前端时保留字段顺序（表单按这个顺序显示）
func (s *Server) themeSchemaRaw(m themeMeta) json.RawMessage {
	if m.SettingsSchema == "" {
		return nil
	}
	b, err := os.ReadFile(filepath.Join(s.themeDir(), m.ID, filepath.FromSlash(m.SettingsSchema)))
	if err != nil {
		return nil
	}
	return b
}

func (s *Server) themeSchema(m themeMeta) map[string]any {
	var sch map[string]any
	if json.Unmarshal(s.themeSchemaRaw(m), &sch) != nil {
		return nil
	}
	return sch
}

func (s *Server) themeSettingsRec(id string) themeSettingsRec {
	rec := themeSettingsRec{Settings: map[string]any{}}
	_, _ = s.store.GetSetting(themeSettingsKey(id), &rec)
	if rec.Settings == nil {
		rec.Settings = map[string]any{}
	}
	return rec
}

// themeResolved 默认值 + 已保存的值；新版本删掉的设置项自动忽略
func themeResolved(sch map[string]any, saved map[string]any) map[string]any {
	out := map[string]any{}
	props, _ := sch["properties"].(map[string]any)
	for k, p := range props {
		pm, _ := p.(map[string]any)
		if v, okV := saved[k]; okV && (pm == nil || validateValue(pm, v, k) == "") {
			out[k] = v
		} else if d, okD := pm["default"]; okD {
			out[k] = d
		}
	}
	return out
}

func (s *Server) themeSettingsView(m themeMeta) map[string]any {
	sch := s.themeSchema(m)
	rec := s.themeSettingsRec(m.ID)
	if sch == nil {
		return map[string]any{"schema": nil, "settings": map[string]any{}, "resolved": map[string]any{}, "revision": rec.Revision}
	}
	res := themeResolved(sch, rec.Settings)
	cur := map[string]any{}
	props, _ := sch["properties"].(map[string]any)
	for k, v := range rec.Settings {
		if _, okP := props[k]; okP {
			cur[k] = v
		}
	}
	return map[string]any{"schema": s.themeSchemaRaw(m), "settings": cur, "resolved": res, "revision": rec.Revision}
}

// ---------- 接管访客页面 ----------

// themeFor 这次请求用哪套主题、是不是管理员预览
func (s *Server) themeFor(r *http.Request) (string, bool) {
	if sess := s.currentSession(r); sess != nil {
		themePrevMu.Lock()
		p := themePrev[sess.ID]
		themePrevMu.Unlock()
		if p != "" && s.themeExists(p) {
			return p, true
		}
	}
	return s.activeTheme(), false
}

// themeTakeover 主题声明了这个页面就由主题接管，返回 true 表示已处理
func (s *Server) themeTakeover(w http.ResponseWriter, r *http.Request, page string) bool {
	if r.URL.Query().Get("nlx_theme") == "off" {
		return false
	}
	id, preview := s.themeFor(r)
	if id == "" {
		return false
	}
	m, okM := s.themeLoad(id)
	if !okM {
		return false
	}
	if m.SDK != 1 {
		return page == "home" && s.serveThemeHome(w, r, id) // 旧格式主题只换首页
	}
	if !contains(m.Pages, page) {
		return false
	}
	return s.serveSDKTheme(w, r, m, preview)
}

func (s *Server) serveSDKTheme(w http.ResponseWriter, r *http.Request, m themeMeta, preview bool) bool {
	eb, err := os.ReadFile(filepath.Join(s.themeDir(), m.ID, filepath.FromSlash(m.Entry)))
	if err != nil || !hasInjectMark(eb) {
		return false
	}
	base := "/_t/" + m.ID + "/" + m.Digest + "/"
	boot := s.publicBootstrap(r)
	boot["themeSettings"] = s.themeSettingsFor(m)
	pv := map[string]any{"active": false, "themeId": nil, "isolated": false, "dataMode": "live", "mock": nil}
	if preview {
		pv["active"], pv["themeId"] = true, m.ID
	}
	boot["preview"] = pv
	mode := "system"
	if th, okT := boot["theme"].(map[string]any); okT {
		if dm, _ := th["defaultMode"].(string); dm == "light" || dm == "dark" {
			mode = dm
		}
	}
	var pages []string
	for _, p := range m.Pages {
		if themeKnownPages[p] {
			pages = append(pages, p)
		}
	}
	tm, _ := json.Marshal(map[string]any{"id": m.ID, "version": m.Version, "sdk": 1, "base": base, "pages": pages})
	bb, _ := json.Marshal(boot) // 默认转义 < > &，可以放进 <script>
	fp, _ := fs.ReadFile(s.assets, themeSDKDir+"/first-paint.js")
	var inj strings.Builder
	fmt.Fprintf(&inj, `<script data-default-mode="%s" data-theme-preview="%t">%s</script>`, mode, preview, strings.ReplaceAll(string(fp), "</script", `<\/script`))
	fmt.Fprintf(&inj, `<script type="application/json" id="ds-theme">%s</script>`, tm)
	fmt.Fprintf(&inj, `<script type="application/json" id="ds-bootstrap">%s</script>`, bb)
	// 直接写带指纹的地址：SDK 分成几个文件，后面几个按这个地址引用入口，写别的地址入口会被执行两遍
	inj.WriteString(`<script type="module" src="` + cmp.Or(s.themeSDKEntry(), "/_theme-sdk/v1.js") + `"></script>`)
	mark := themeInjectMark
	if !bytes.Contains(eb, []byte(mark)) {
		mark = themeInjectLegacy
	}
	out := bytes.Replace(eb, []byte(mark), []byte(inj.String()), 1)
	baseTag := []byte(`<base href="` + base + `">` + s.shareTags(r))
	low := bytes.ToLower(out)
	if i := bytes.Index(low, []byte("<head")); i >= 0 {
		if j := bytes.IndexByte(out[i:], '>'); j >= 0 {
			k := i + j + 1
			out = append(append(append([]byte{}, out[:k]...), baseTag...), out[k:]...)
		}
	} else {
		out = append(baseTag, out...)
	}
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	h.Set("X-Frame-Options", "SAMEORIGIN")
	h.Set("X-Content-Type-Options", "nosniff")
	_, _ = w.Write(out)
	return true
}

// themeSettingsFor 下发给访客页面的主题设置（合并默认值）
func (s *Server) themeSettingsFor(m themeMeta) map[string]any {
	sch := s.themeSchema(m)
	if sch == nil {
		return map[string]any{}
	}
	return themeResolved(sch, s.themeSettingsRec(m.ID).Settings)
}

// bootstrapThemeSettings /api/public/bootstrap 里的 themeSettings：当前请求所用主题的设置
func (s *Server) bootstrapThemeSettings(r *http.Request) map[string]any {
	id, _ := s.themeFor(r)
	if m, okM := s.themeLoad(id); okM && m.SDK == 1 {
		return s.themeSettingsFor(m)
	}
	return map[string]any{}
}

// themeSDKRoutes 运行期 SDK、主题文件、主题设置接口
func (s *Server) themeSDKRoutes(m *http.ServeMux, a func(string, http.HandlerFunc)) {
	m.HandleFunc("GET /_theme-sdk/v1.js", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-cache")
		entry := s.themeSDKEntry()
		if entry == "" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		_, _ = io.WriteString(w, `import "`+entry+`";`+"\n") // 不用跳转：跳转后浏览器会把两个地址当成两份程序
	})
	m.HandleFunc("GET /_theme-sdk/v1.d.ts", func(w http.ResponseWriter, r *http.Request) {
		b, err := fs.ReadFile(s.assets, themeSDKDir+"/theme-contract-v1.d.ts")
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = w.Write(b)
	})
	// 主题包里的文件：/_t/<id>/<digest>/<相对入口目录的路径>；摘要对不上（主题已更新）就 404
	m.HandleFunc("GET /_t/{id}/{digest}/{file...}", func(w http.ResponseWriter, r *http.Request) {
		id, dg, file := r.PathValue("id"), r.PathValue("digest"), r.PathValue("file")
		meta, okM := s.themeLoad(id)
		if !okM || meta.SDK != 1 || dg != meta.Digest || file == "" {
			http.NotFound(w, r)
			return
		}
		clean := path.Clean("/" + file)[1:]
		if clean != file {
			http.NotFound(w, r)
			return
		}
		for _, seg := range strings.Split(clean, "/") {
			if strings.HasPrefix(seg, ".") {
				http.NotFound(w, r)
				return
			}
		}
		rel := path.Join(path.Dir(meta.Entry), clean)
		if rel == meta.Entry || rel == "manifest.json" {
			http.NotFound(w, r) // 入口页只经注入后提供
			return
		}
		p := filepath.Join(s.themeDir(), id, filepath.FromSlash(rel))
		if !strings.HasPrefix(p, filepath.Join(s.themeDir(), id)+string(os.PathSeparator)) {
			http.NotFound(w, r)
			return
		}
		fi, err := os.Lstat(p)
		if err != nil || !fi.Mode().IsRegular() {
			http.NotFound(w, r)
			return
		}
		if ct := mime.TypeByExtension(path.Ext(clean)); ct != "" {
			w.Header().Set("Content-Type", ct)
		}
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable") // 路径里带摘要，更新主题会换地址
		w.Header().Set("X-Content-Type-Options", "nosniff")
		http.ServeFile(w, r, p)
	})

	a("GET /api/admin/frontend-theme/{id}/settings", func(w http.ResponseWriter, r *http.Request) {
		meta, okM := s.themeLoad(r.PathValue("id"))
		if !okM {
			fail(w, 404, "THEME_NOT_FOUND", "主题不存在")
			return
		}
		ok(w, s.themeSettingsView(meta))
	})
	a("PUT /api/admin/frontend-theme/{id}/settings", func(w http.ResponseWriter, r *http.Request) {
		meta, okM := s.themeLoad(r.PathValue("id"))
		if !okM {
			fail(w, 404, "THEME_NOT_FOUND", "主题不存在")
			return
		}
		sch := s.themeSchema(meta)
		if sch == nil {
			fail(w, 400, "THEME_SETTINGS_UNSUPPORTED", "这套主题没有可调的设置")
			return
		}
		var b struct {
			Settings         map[string]any `json:"settings"`
			ExpectedRevision *int           `json:"expectedRevision"`
		}
		if readJSON(r, &b) != nil || b.Settings == nil {
			fail(w, 400, "BAD_REQUEST", "请求格式错误")
			return
		}
		if raw, _ := json.Marshal(b.Settings); len(raw) > themeSettingsMax {
			fail(w, 400, "THEME_SETTINGS_TOO_LARGE", "主题设置超过 16 KiB")
			return
		}
		if msg := validateValue(sch, b.Settings, ""); msg != "" {
			fail(w, 400, "THEME_SETTINGS_INVALID", msg)
			return
		}
		themeMu.Lock()
		rec := s.themeSettingsRec(meta.ID)
		if b.ExpectedRevision != nil && *b.ExpectedRevision != rec.Revision {
			themeMu.Unlock()
			fail(w, 409, "THEME_SETTINGS_CONFLICT", "设置已在别处修改，请刷新后再改")
			return
		}
		rec = themeSettingsRec{Settings: b.Settings, Revision: rec.Revision + 1}
		err := s.store.SetSetting(themeSettingsKey(meta.ID), rec)
		themeMu.Unlock()
		if err != nil {
			fail(w, 500, "INTERNAL", "保存失败")
			return
		}
		s.audit(r, "frontend_theme_settings", map[string]any{"id": meta.ID, "revision": rec.Revision})
		okMsg(w, "已保存", s.themeSettingsView(meta))
	})
	a("DELETE /api/admin/frontend-theme/{id}/settings", func(w http.ResponseWriter, r *http.Request) {
		meta, okM := s.themeLoad(r.PathValue("id"))
		if !okM {
			fail(w, 404, "THEME_NOT_FOUND", "主题不存在")
			return
		}
		themeMu.Lock()
		rec := s.themeSettingsRec(meta.ID)
		err := s.store.SetSetting(themeSettingsKey(meta.ID), themeSettingsRec{Settings: map[string]any{}, Revision: rec.Revision + 1})
		themeMu.Unlock()
		if err != nil {
			fail(w, 500, "INTERNAL", "保存失败")
			return
		}
		s.audit(r, "frontend_theme_settings_reset", map[string]any{"id": meta.ID})
		okMsg(w, "已恢复默认", s.themeSettingsView(meta))
	})
}

// hasInjectMark 主题入口页里有没有注入占位符（新的 nlx 或老的 ds 都行）。
func hasInjectMark(b []byte) bool {
	return bytes.Contains(b, []byte(themeInjectMark)) || bytes.Contains(b, []byte(themeInjectLegacy))
}

// themeSDKEntry 运行期 SDK 入口地址（文件名带内容指纹，每次编译都会变）
func (s *Server) themeSDKEntry() string {
	s.themeSDKOnce.Do(func() {
		if m, _ := fs.Glob(s.assets, themeSDKDir+"/theme-sdk-*.js"); len(m) > 0 {
			s.themeSDKPath = "/" + m[0]
		}
	})
	return s.themeSDKPath
}
