package server

// 插件与主题：
//   插件：内置插件（流媒体检测、本地保险箱）可启用 / 停用；第三方插件见 plugins_pkg.go / plugins_run.go / plugins_api.go。
//     停用流媒体检测：隐藏入口、停掉定时检测（计划、黑名单、历史报告都保留）。
//   前台主题：上传 zip 主题包（根目录要有 theme.json 和 index.html），启用后替换前台首页；
//     可先"预览"——只对当前管理员会话生效，访客仍看到原首页。主题包里的文件放在 data/themes/<id>/。
//     主题里的脚本运行在面板域名下，只有管理员能上传，请只用自己信任的主题包。

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
)

const (
	settingPlugins    = "plugins.enabled"
	settingFrontTheme = "theme.frontend"
	themeMaxZip       = 20 << 20
	themeMaxTotal     = 60 << 20
	themeMaxFiles     = 2000
)

var builtinPlugins = []map[string]any{
	{"id": "streaming-unlock", "name": "流媒体检测", "description": "检测节点能否解锁 Netflix、ChatGPT 等服务", "group": "网络与检测", "category": "网络与 DNS",
		"icon": "unlock-status", "pills": []string{"定时巡检"}, "default": true,
		"primaryAction": map[string]any{"href": "/admin/monitor#monitor-streaming", "label": "前往流媒体检测", "detailLabel": "前往流媒体检测"},
		"showcase": map[string]any{"overview": "由各节点定期发起真实连通探测，识别 Netflix、Disney+、YouTube Premium、TikTok、ChatGPT 等服务的解锁状态与落地地区。",
			"highlights": []any{
				map[string]any{"title": "多平台真实出站检测", "desc": "覆盖主流流媒体与 AI 服务，识别落地地区码。", "icon": "player-play"},
				map[string]any{"title": "按计划定期检测", "desc": "按每个节点的检测计划定期检测，发现 IP 被封或解锁地区变化。", "icon": "clock"},
			}, "screenshots": []any{}},
		"details": map[string]any{"settings": []any{map[string]any{"title": "检测范围与计划", "desc": "按节点配置检测计划与黑名单", "href": "/admin/monitor#monitor-streaming", "label": "前往流媒体检测"}},
			"whenDisabled": []any{map[string]any{"title": "入口隐藏", "desc": "隐藏流媒体检测入口和 IP 页结果"}, map[string]any{"title": "停止定时检测", "desc": "不再按计划发起检测"},
				map[string]any{"title": "数据保留", "desc": "保留计划、黑名单与历史报告"}}}},
	{"id": "local-vault", "name": "本地保险箱", "description": "浏览器本地加密保存 SSH 凭据，连接终端与部署 Agent 时自动填入", "group": "连接与安全", "category": "运维与安全",
		"icon": "key", "pills": []string{"浏览器加密", "SSH 自动填入", "终端联动"}, "default": false,
		"primaryAction": map[string]any{"href": "/admin/servers", "label": "前往服务器", "detailLabel": "前往服务器"},
		"showcase": map[string]any{"overview": "SSH 密码 / 私钥只在你的浏览器里用口令加密保存，面板不保存明文；连接终端、部署探针时自动填入。需要 HTTPS 访问后台才能使用。",
			"highlights": []any{map[string]any{"title": "只存在浏览器", "desc": "密文保存在本机浏览器，换浏览器需重新保存。", "icon": "lock"}}, "screenshots": []any{}},
		"details": map[string]any{"settings": []any{map[string]any{"title": "保存与解锁管理", "desc": "在服务器 SSH 卡片与终端连接设置中操作", "href": "/admin/servers", "label": "前往服务器"}},
			"whenDisabled": []any{map[string]any{"title": "入口隐藏", "desc": "隐藏保险箱入口并停止自动填入"}, map[string]any{"title": "数据保留", "desc": "浏览器本地密文保留，重新启用后用原口令解锁"}}}},
}

// pluginEnabled 插件是否启用（没设置过就用默认值）
func (s *Server) pluginEnabled(id string) bool {
	m := map[string]bool{}
	_, _ = s.store.GetSetting(settingPlugins, &m)
	if v, ok := m[id]; ok {
		return v
	}
	for _, p := range builtinPlugins {
		if p["id"] == id {
			return p["default"] == true
		}
	}
	return false
}

func (s *Server) pluginFlags() map[string]any {
	out := map[string]any{}
	for _, p := range builtinPlugins {
		id := p["id"].(string)
		out[id] = s.pluginEnabled(id)
	}
	return out
}

// pushPluginFlags 内置插件的开关变了：已经打开的页面跟着显示或隐藏入口，不用刷新。
func (s *Server) pushPluginFlags() {
	raw, _ := json.Marshal(map[string]any{"type": "plugins_change", "data": s.pluginFlags()})
	s.hub.Notify(raw)
}

func (s *Server) pluginView(p map[string]any) map[string]any {
	id := p["id"].(string)
	on := s.pluginEnabled(id)
	st := "disabled"
	if on {
		st = "enabled"
	}
	v := map[string]any{"version": AppVersion, "source": "builtin", "official": true, "placement": "in-process", "protocol": 1, "format": 1,
		"author": nil, "homepage": nil, "permissions": []any{}, "grants": []any{},
		"grantGroups":      map[string]any{"total": 0, "highCount": 0, "high": []any{}, "normal": []any{}, "highTitles": ""},
		"approvalRequired": false, "hasSettingsSchema": false, "pages": []any{}, "tools": []any{},
		"enabled": on, "state": st, "error": nil, "failure": nil, "dev": false, "revoked": nil}
	for k, x := range p {
		if k != "default" {
			v[k] = x
		}
	}
	return v
}

// ---------- 主题 ----------

type themeMeta struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Version     string `json:"version"`
	Description string `json:"description"`
	Author      string `json:"author"`
	// SDK v1 主题（manifest.json）才有下面这些
	SDK            int      `json:"sdk,omitempty"`
	Entry          string   `json:"entry,omitempty"`
	Pages          []string `json:"pages,omitempty"`
	SettingsSchema string   `json:"settingsSchema,omitempty"`
	Digest         string   `json:"digest,omitempty"`
	License        string   `json:"license,omitempty"`
	Homepage       string   `json:"homepage,omitempty"`
	InstalledAt    int64    `json:"installedAt,omitempty"`
}

type frontTheme struct {
	Active string `json:"active"`
}

var (
	themeIDRe   = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{2,39}$`)
	themeMu     sync.Mutex
	themePrevMu sync.Mutex
	themePrev   = map[string]string{} // 会话 ID → 预览的主题
)

func (s *Server) themeDir() string { return filepath.Join(s.cfg.DataDir, "themes") }

func (s *Server) themeList() ([]themeMeta, []any) {
	ents, _ := os.ReadDir(s.themeDir())
	var out []themeMeta
	broken := []any{}
	for _, e := range ents {
		if !e.IsDir() || strings.HasPrefix(e.Name(), ".") {
			continue
		}
		if strings.HasSuffix(e.Name(), ".old") {
			continue
		}
		m, okM := s.themeLoad(e.Name())
		if !okM {
			broken = append(broken, map[string]any{"id": e.Name(), "dir": e.Name(), "error": map[string]any{"code": "THEME_INVALID", "message": "主题清单缺失或格式错误"}})
			continue
		}
		out = append(out, m)
	}
	if id := s.chosenTheme(); id != "" {
		if _, err := os.Stat(filepath.Join(s.themeDir(), id)); os.IsNotExist(err) {
			broken = append(broken, map[string]any{"id": id, "dir": id, "error": map[string]any{"code": "THEME_MISSING",
				"message": "正在用的主题文件不在了（备份里没有主题文件），访客现在看到的是官方页面。重新上传这个主题就能恢复，它的设置还在"}})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out, broken
}

func (s *Server) themeExists(id string) bool {
	_, ok := s.themeLoad(id)
	return ok
}

// chosenTheme 站长启用的主题；文件可能已经不在了，访客页面用 activeTheme
func (s *Server) chosenTheme() string {
	var f frontTheme
	_, _ = s.store.GetSetting(settingFrontTheme, &f)
	if !themeIDRe.MatchString(f.Active) {
		return ""
	}
	return f.Active
}

func (s *Server) activeTheme() string {
	if id := s.chosenTheme(); id != "" && s.themeExists(id) {
		return id
	}
	return ""
}

// hiddenPath 路径里有一段以 . 开头就算隐藏。.git、.vscode 这类文件夹里常有仓库地址、令牌，不装，已经装进去的也不对外提供。
func hiddenPath(p string) bool {
	return strings.HasPrefix(p, ".") || strings.Contains(p, "/.") || strings.Contains(p, "\\.")
}

// oddName 文件名里有控制字符（\x00、换行这类）：正常的主题包不会有，写到硬盘上要么失败、要么留下名字很怪的文件。
func oddName(p string) bool {
	return strings.ContainsFunc(p, func(r rune) bool { return r < 0x20 || r == 0x7f })
}

// serveThemeFile 发主题包里的一个文件。不用 http.ServeFile：碰到 index.html 它会跳转到所在的文件夹，子目录里的页面就打不开了。
func serveThemeFile(w http.ResponseWriter, r *http.Request, p, cache string) {
	fi, err := os.Lstat(p)
	if err != nil || !fi.Mode().IsRegular() {
		http.NotFound(w, r)
		return
	}
	f, err := os.Open(p)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	w.Header().Set("Cache-Control", cache)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	http.ServeContent(w, r, fi.Name(), fi.ModTime(), f)
}

// serveThemeHome 用主题的 index.html 作首页；资源路径以 /theme-assets/<id>/ 为基准
func (s *Server) serveThemeHome(w http.ResponseWriter, r *http.Request, id string) bool {
	b, err := os.ReadFile(filepath.Join(s.themeDir(), id, "index.html"))
	if err != nil {
		return false
	}
	base := `<base href="/theme-assets/` + id + `/">` + s.shareTags(string(b), r)
	low := bytes.ToLower(b)
	if i := bytes.Index(low, []byte("<head")); i >= 0 {
		if j := bytes.IndexByte(b[i:], '>'); j >= 0 {
			k := i + j + 1
			b = append(append(append([]byte{}, b[:k]...), []byte(base)...), b[k:]...)
		}
	} else {
		b = append([]byte(base), b...)
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write(b)
	return true
}

// installTheme 校验并解压主题包
func (s *Server) installTheme(data []byte, replaceActive string) (themeMeta, string, error) {
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return themeMeta{}, "", errors.New("不是有效的 zip 文件")
	}
	root, legacy := zipRootOf(zr, "theme.json")
	sdkRoot, sdk := zipRootOf(zr, "manifest.json")
	if legacy < 0 && sdk < 0 {
		return themeMeta{}, "", errors.New("主题包里找不到 manifest.json（主题 SDK v1）或 theme.json（简单主题）")
	}
	if legacy < 0 || sdk >= 0 && sdk < legacy { // 没有 theme.json，或者它在更里层：按主题 SDK v1 包（manifest.json）处理
		if len(zr.File) > themeSDKMaxFiles {
			return themeMeta{}, "", errors.New("主题包文件太多（最多 5000 个）")
		}
		return s.installSDKTheme(zr, sdkRoot, data, replaceActive)
	}
	if len(data) > themeMaxZip {
		return themeMeta{}, "", errors.New("旧格式主题包不能超过 20MB")
	}
	if len(zr.File) > themeMaxFiles {
		return themeMeta{}, "", errors.New("主题包文件太多（最多 2000 个）")
	}
	var meta themeMeta
	var total int64
	files := map[string][]byte{}
	for _, f := range zr.File {
		n := strings.ReplaceAll(f.Name, "\\", "/")
		if !strings.HasPrefix(n, root) || f.FileInfo().IsDir() {
			continue
		}
		rel := strings.TrimPrefix(n, root)
		clean := path.Clean("/" + rel)[1:]
		if clean == "" || clean != rel || hiddenPath(clean) || oddName(clean) {
			continue // 跳过隐藏的文件、文件夹和可疑路径
		}
		if f.Mode()&os.ModeSymlink != 0 || !f.Mode().IsRegular() {
			return themeMeta{}, "", errors.New("主题包里不能有链接文件")
		}
		rc, err := f.Open()
		if err != nil {
			return themeMeta{}, "", errors.New("读取主题包失败")
		}
		b, err := io.ReadAll(io.LimitReader(rc, themeMaxTotal+1))
		rc.Close()
		if err != nil || int64(len(b)) > themeMaxTotal {
			return themeMeta{}, "", errors.New("读取主题包失败")
		}
		if total += int64(len(b)); total > themeMaxTotal {
			return themeMeta{}, "", errors.New("主题包解压后太大（最多 60MB）")
		}
		files[clean] = b
	}
	mb, okM := files["theme.json"]
	if !okM || json.Unmarshal(mb, &meta) != nil {
		return themeMeta{}, "", errors.New("主题包根目录缺少 theme.json，或格式不对")
	}
	if _, okI := files["index.html"]; !okI {
		return themeMeta{}, "", errors.New("主题包根目录缺少 index.html")
	}
	meta.ID = strings.TrimSpace(meta.ID)
	if !themeIDRe.MatchString(meta.ID) {
		return themeMeta{}, "", errors.New("theme.json 里的 id 只能用小写字母、数字和 -，3～40 位")
	}
	if strings.HasPrefix(meta.ID, "nodelux-") {
		return themeMeta{}, "", errors.New("id 不能以 nodelux- 开头（官方保留），请换一个前缀")
	}
	meta.Name = safeText(strings.TrimSpace(meta.Name))
	if meta.Name == "" {
		meta.Name = meta.ID
	}
	meta.Name, meta.Version = cutUTF8(meta.Name, 60), cutUTF8(safeText(strings.TrimSpace(meta.Version)), 20)
	meta.Description, meta.Author = cutUTF8(safeText(meta.Description), 300), cutUTF8(safeText(meta.Author), 60)
	if meta.Version == "" {
		meta.Version = "1.0.0"
	}
	if err := s.mayReplace(meta.ID, replaceActive); err != nil {
		return meta, "", err
	}
	if _, exists := s.themeLoad(meta.ID); !exists {
		if list, _ := s.themeList(); len(list) >= themeMaxInstalled {
			return themeMeta{}, "", errors.New("最多安装 10 套主题，先删掉不用的")
		}
	}
	// 先写到临时目录，再整体替换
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
		if rel == "theme.json" {
			b, _ = json.MarshalIndent(meta, "", "  ")
		}
		if err := os.WriteFile(p, b, 0o644); err != nil {
			return themeMeta{}, "", errors.New(saveText("写入主题失败", err))
		}
	}
	action, err := s.swapThemeDir(tmp, meta.ID)
	if err != nil {
		return themeMeta{}, "", err
	}
	return meta, action, nil
}

var errActiveTheme = errors.New("active")

// mayReplace 正在前台用的主题，要管理员确认过才换（confirmed 是确认过的那一套）；没读到正在用哪套时先不装。
func (s *Server) mayReplace(id, confirmed string) error {
	if confirmed == id {
		return nil
	}
	cur := s.activeTheme()
	if s.store.ReadFailed(settingFrontTheme) {
		return errUnread
	}
	if cur == id {
		return errActiveTheme
	}
	return nil
}

func (s *Server) pluginThemeRoutes(m *http.ServeMux, a func(string, http.HandlerFunc)) {
	_ = os.MkdirAll(s.themeDir(), 0o755)
	if id := s.chosenTheme(); id != "" && !s.themeExists(id) {
		s.log.Warn("正在用的前台主题缺少文件，访客暂时看到官方页面，请到「插件」页重新上传", "theme", id)
	}
	s.pluginExtRoutes(m, a)

	// 主题
	frontView := func(r *http.Request) map[string]any {
		list, broken := s.themeList()
		themes := []any{}
		for _, t := range list {
			v := map[string]any{"id": t.ID, "name": t.Name, "version": t.Version, "description": t.Description,
				"author": t.Author, "hasSettingsSchema": t.SettingsSchema != "", "sdk": t.SDK, "pages": t.Pages, "type": "theme", "installed": true}
			if t.SDK != 1 {
				v["pages"] = []string{"home"}
			}
			if t.Homepage != "" {
				v["homepage"] = t.Homepage
			}
			themes = append(themes, v)
		}
		var act, prev any
		if a := s.activeTheme(); a != "" {
			act = a
		}
		if sess := s.currentSession(r); sess != nil {
			themePrevMu.Lock()
			if p := themePrev[sess.ID]; p != "" {
				prev = p
			}
			themePrevMu.Unlock()
		}
		return map[string]any{"active": act, "preview": prev, "themes": themes, "broken": broken}
	}
	a("GET /api/admin/frontend-theme", func(w http.ResponseWriter, r *http.Request) {
		lack := unread()
		if v := frontView(r); !lacking(w, lack) { // 没读到正在用哪套主题，不能说成在用官方页面
			ok(w, v)
		}
	})
	// 插件页「已安装 → 主题」列表：已安装的前台主题（启用 / 停用 / 预览 / 设置都在这里）
	a("GET /api/admin/themes", func(w http.ResponseWriter, r *http.Request) {
		lack := unread()
		if v := frontView(r); !lacking(w, lack) {
			writeJSON(w, 200, map[string]any{"success": true, "data": v["themes"], "broken": v["broken"]})
		}
	})
	a("PUT /api/admin/frontend-theme", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			ID *string `json:"id"`
		}
		_ = readJSON(r, &b)
		id := ""
		if b.ID != nil {
			id = *b.ID
		}
		if id != "" && !s.themeExists(id) {
			fail(w, 404, "THEME_NOT_FOUND", "主题不存在")
			return
		}
		if err := s.store.SetSetting(settingFrontTheme, frontTheme{Active: id}); err != nil {
			fail(w, 500, "INTERNAL", "保存失败", err)
			return
		}
		s.audit(r, "frontend_theme", map[string]any{"active": id})
		ok(w, frontView(r))
	})
	a("PUT /api/admin/frontend-theme/preview", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			ID *string `json:"id"`
		}
		_ = readJSON(r, &b)
		sess, err := s.session(r) // 预览按登录会话记，先认出是谁再加锁
		if err != nil {
			fail(w, 503, "DB_READ_FAILED", dbDownText)
			return
		}
		if sess == nil { // 刚在别处退出登录
			fail(w, 401, "AUTH_REQUIRED", "未授权")
			return
		}
		if b.ID != nil && *b.ID != "" && !s.themeExists(*b.ID) {
			fail(w, 404, "THEME_NOT_FOUND", "主题不存在")
			return
		}
		themePrevMu.Lock()
		if b.ID == nil || *b.ID == "" {
			delete(themePrev, sess.ID)
		} else {
			themePrev[sess.ID] = *b.ID
		}
		themePrevMu.Unlock()
		ok(w, frontView(r))
	})
	a("POST /api/admin/frontend-theme/upload", func(w http.ResponseWriter, r *http.Request) {
		r.Body = http.MaxBytesReader(w, r.Body, themeSDKMaxZip+1<<20)
		if err := r.ParseMultipartForm(themeSDKMaxZip + 1<<20); err != nil {
			fail(w, 400, "THEME_TOO_LARGE", "主题包不能超过 50MB")
			return
		}
		f, _, err := r.FormFile("package")
		if err != nil {
			fail(w, 400, "THEME_FILE_REQUIRED", "请选择主题包（zip）")
			return
		}
		data, err := io.ReadAll(io.LimitReader(f, themeSDKMaxZip+1))
		f.Close()
		if err != nil || len(data) > themeSDKMaxZip {
			fail(w, 400, "THEME_TOO_LARGE", "主题包不能超过 50MB")
			return
		}
		themeMu.Lock()
		meta, action, err := s.installTheme(data, r.FormValue("replaceActiveId"))
		themeMu.Unlock()
		if errors.Is(err, errActiveTheme) {
			writeJSON(w, 409, map[string]any{"success": false, "code": "THEME_ACTIVE_CONFIRM_REQUIRED", "errorCode": "THEME_ACTIVE_CONFIRM_REQUIRED",
				"message": "主题「" + meta.Name + "」正在前台使用，替换后访客会立即看到新版本。", "details": map[string]any{"id": meta.ID}})
			return
		}
		if errors.Is(err, errUnread) {
			fail(w, 503, "DB_READ_FAILED", dbDownText)
			return
		}
		if err != nil {
			fail(w, 400, "THEME_INVALID", err.Error())
			return
		}
		s.audit(r, "frontend_theme_upload", map[string]any{"id": meta.ID, "version": meta.Version, "action": action})
		ok(w, map[string]any{"action": action, "id": meta.ID, "name": meta.Name, "version": meta.Version})
	})
	a("DELETE /api/admin/frontend-theme/{id}", func(w http.ResponseWriter, r *http.Request) {
		s.deleteThemeHandler(w, r, r.PathValue("id"))
	})
	// 主题资源文件
	s.themeSDKRoutes(m, a)
	m.HandleFunc("GET /theme-assets/{id}/{file...}", func(w http.ResponseWriter, r *http.Request) {
		id, file := r.PathValue("id"), r.PathValue("file")
		if mt, okT := s.themeLoad(id); !okT || mt.SDK == 1 || file == "" || file == "theme.json" {
			http.NotFound(w, r)
			return
		}
		clean := path.Clean("/" + file)[1:]
		if clean != file || hiddenPath(clean) {
			http.NotFound(w, r)
			return
		}
		serveThemeFile(w, r, filepath.Join(s.themeDir(), id, filepath.FromSlash(clean)), "public, max-age=300")
	})
}

// deleteThemeHandler 卸载前台主题；正在使用的先换回官方页面再删
func (s *Server) deleteThemeHandler(w http.ResponseWriter, r *http.Request, id string) {
	if !themeIDRe.MatchString(id) {
		fail(w, 404, "THEME_NOT_FOUND", "主题不存在")
		return
	}
	cur := s.chosenTheme()
	if s.store.ReadFailed(settingFrontTheme) { // 不知道它是不是正在用：先不删，不然访客看到的首页会突然换掉
		fail(w, 503, "DB_READ_FAILED", dbDownText)
		return
	}
	if cur == id {
		if err := s.store.SetSetting(settingFrontTheme, frontTheme{}); err != nil {
			fail(w, 500, "INTERNAL", "没能换回官方页面，主题没有删除", err)
			return
		}
	}
	themeMu.Lock()
	err := os.RemoveAll(filepath.Join(s.themeDir(), id))
	themeMu.Unlock()
	themePrevMu.Lock()
	for k, v := range themePrev {
		if v == id {
			delete(themePrev, k)
		}
	}
	themePrevMu.Unlock()
	if err != nil {
		fail(w, 500, "INTERNAL", "删除失败", err)
		return
	}
	s.audit(r, "frontend_theme_delete", map[string]any{"id": id})
	okMsg(w, "已删除", nil)
}
