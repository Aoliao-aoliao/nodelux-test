package server

// 插件市场：只有随主控附带的官方包（pluginbundled/<id>/，不用联网）。
//   在线市场已取消（全部免费后不再跑市场服务），第三方插件、主题在后台手动上传。

import (
	"context"
	"embed"
	"encoding/json"
	"io/fs"
	"maps"
	"slices"
	"strings"
)

//go:embed all:pluginbundled
var pluginBundled embed.FS

// bundledPkgs 随附官方包（id → 文件）
func bundledPkgs() map[string]pkgFS {
	out := map[string]pkgFS{}
	ents, err := fs.ReadDir(pluginBundled, "pluginbundled")
	if err != nil {
		return out
	}
	for _, e := range ents {
		if !e.IsDir() {
			continue
		}
		files := pkgFS{}
		root := "pluginbundled/" + e.Name()
		_ = fs.WalkDir(pluginBundled, root, func(p string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return nil
			}
			b, err := pluginBundled.ReadFile(p)
			if err == nil {
				files[strings.TrimPrefix(p, root+"/")] = b
			}
			return nil
		})
		if _, ok := files["manifest.json"]; ok {
			out[e.Name()] = files
		}
	}
	return out
}

type marketPkg struct {
	Type        string            `json:"type"`
	ID          string            `json:"id"`
	Name        string            `json:"name"`
	Description string            `json:"description"`
	Version     string            `json:"version"`
	Icon        string            `json:"icon"`
	Category    string            `json:"category"`
	Author      string            `json:"author"`
	Official    bool              `json:"official"`
	SHA256      string            `json:"sha256"`
	Size        int64             `json:"size"`
	URL         string            `json:"url"`
	Engines     map[string]string `json:"engines"`
	Permissions []string          `json:"permissions"`
	Tools       []pmTool          `json:"tools"`
	Showcase    json.RawMessage   `json:"showcase"`
	Revoked     json.RawMessage   `json:"revoked"`
	Outbound    json.RawMessage   `json:"outboundPurposes"`
}

// fetchMarket 在线市场已取消（全部免费后不再跑市场服务）：只列随附的官方插件和主题
func (s *Server) fetchMarket(refresh bool) ([]marketPkg, int64, string) {
	return nil, 0, ""
}

func (s *Server) pluginMarket(refresh bool) map[string]any {
	p := s.plugins()
	pkgs := []any{}
	updates := []any{}
	seen := map[string]bool{}
	add := func(v map[string]any) {
		pkgs = append(pkgs, v)
		if v["relation"] == "upgrade" {
			updates = append(updates, v)
		}
	}
	relation := func(id, ver string) (bool, any, string) {
		r := p.get(id)
		if r == nil {
			return false, nil, "new"
		}
		if cmpSemver(ver, r.Version) > 0 {
			return true, r.Version, "upgrade"
		}
		return true, r.Version, "same"
	}
	runState := func(v map[string]any, id string) {
		if r := p.get(id); r != nil {
			p.mu.Lock()
			v["enabled"], v["state"] = r.Enabled, r.State
			if r.Failure != "" {
				v["failure"] = r.Failure
			} else {
				v["failure"] = nil
			}
			p.mu.Unlock()
		}
	}
	bundled := bundledPkgs()
	for _, id := range slices.Sorted(maps.Keys(bundled)) {
		files := bundled[id]
		m, err := parseManifest(files, "", true)
		if err != nil {
			s.log.Error("随附插件包有问题", "plugin", id, "err", err)
			continue
		}
		inst, iv, rel := relation(m.ID, m.Version)
		compat := true
		if e := m.Engines["nodelux"]; e != "" {
			compat, _ = engineOK(e, NodeluxCompat)
		}
		v := map[string]any{"type": "plugin", "id": m.ID, "name": m.Name, "description": m.Description, "version": m.Version, "icon": gnIcon(m.Icon),
			"category": nilIfEmpty(m.Category), "author": nilIfEmpty(m.Author), "official": true, "source": "bundled", "installed": inst, "installedVersion": iv,
			"relation": rel, "compatible": compat, "revoked": nil, "approvalRequired": m.approvalRequired(), "grants": m.grants(), "grantGroups": m.grantGroups(),
			"engines": m.Engines, "sha256": files.digest(), "showcase": rawOr(m.Showcase, nil)}
		runState(v, m.ID)
		seen[m.ID] = true
		add(v)
	}
	remote, syncedAt, warning := s.fetchMarket(refresh)
	activeTheme := s.activeTheme()
	for _, x := range remote {
		if x.Type == "theme" && !seen["theme:"+x.ID] {
			seen["theme:"+x.ID] = true
			tm, inst := s.themeLoad(x.ID)
			var iv any
			rel := "new"
			if inst {
				iv, rel = tm.Version, "same"
				if cmpSemver(x.Version, tm.Version) > 0 {
					rel = "upgrade"
				}
			}
			compat := true
			if e := x.Engines["nodelux"]; e != "" {
				compat, _ = engineOK(e, NodeluxCompat)
			}
			add(map[string]any{"type": "theme", "id": x.ID, "name": x.Name, "description": x.Description, "version": x.Version, "icon": "palette",
				"category": "主题外观", "author": nilIfEmpty(x.Author), "official": x.Official, "source": "market", "installed": inst, "installedVersion": iv,
				"relation": rel, "compatible": compat, "revoked": rawOr(x.Revoked, nil), "approvalRequired": false, "grants": []any{},
				"grantGroups": map[string]any{"total": 0, "highCount": 0, "high": []any{}, "normal": []any{}, "highTitles": ""},
				"engines":     x.Engines, "sha256": x.SHA256, "showcase": rawOr(x.Showcase, nil), "active": inst && activeTheme == x.ID})
			continue
		}
		if x.Type != "plugin" || seen[x.ID] {
			continue
		}
		mm := &pmManifest{ID: x.ID, Name: x.Name, Permissions: x.Permissions}
		mm.Contributes.Tools = x.Tools
		_ = json.Unmarshal(x.Outbound, &mm.OutboundPurposes)
		inst, iv, rel := relation(x.ID, x.Version)
		compat := true
		if e := x.Engines["nodelux"]; e != "" {
			compat, _ = engineOK(e, NodeluxCompat)
		}
		v := map[string]any{"type": "plugin", "id": x.ID, "name": x.Name, "description": x.Description, "version": x.Version, "icon": gnIcon(x.Icon),
			"category": nilIfEmpty(x.Category), "author": nilIfEmpty(x.Author), "official": x.Official, "source": "market", "installed": inst, "installedVersion": iv,
			"relation": rel, "compatible": compat, "revoked": rawOr(x.Revoked, nil), "approvalRequired": mm.approvalRequired(), "grants": mm.grants(),
			"grantGroups": mm.grantGroups(), "engines": x.Engines, "sha256": x.SHA256, "showcase": rawOr(x.Showcase, nil)}
		runState(v, x.ID)
		add(v)
	}
	var url, synced, warn any
	if syncedAt > 0 {
		synced = syncedAt
	}
	if warning != "" {
		warn = warning
	}
	return map[string]any{"url": url, "syncedAt": synced, "warning": warn, "packages": pkgs, "updates": updates}
}

func (s *Server) installBundled(id string) (*plugRec, string, error) {
	files, ok := bundledPkgs()[id]
	if !ok {
		return nil, "", &pmError{Code: "PLUGIN_NOT_FOUND", Message: "没有这个随附插件", Status: 404}
	}
	return s.plugins().install(files, installOpts{source: "bundled"})
}

// installMarket 从官方市场下载、核对 SHA-256 后安装
func (s *Server) installMarket(ctx context.Context, id, typ, version, sum string) (*plugRec, string, error) {
	if typ != "" && typ != "plugin" {
		return nil, "", perr("PLUGIN_PACKAGE_UNSUPPORTED", "不认识的包类型")
	}
	hit, data, err := s.marketDownload(ctx, id, "plugin", version, sum)
	if err != nil {
		return nil, "", err
	}
	files, top, err := readZipPkg(data)
	if err != nil {
		return nil, "", err
	}
	if m, err := parseManifest(files, top, true); err != nil {
		return nil, "", err
	} else if m.ID != id || m.Version != hit.Version {
		return nil, "", &pmError{Code: "PLUGIN_SIGNATURE_INVALID", Message: "插件包的 id 或版本与市场目录不符，已拒绝安装", Status: 409}
	}
	return s.plugins().install(files, installOpts{source: "market", topDir: top})
}

// installMarketTheme 从市场装前台主题（SDK v1）；装好不会自动启用
func (s *Server) installMarketTheme(ctx context.Context, id, version, sum string) (themeMeta, string, error) {
	hit, data, err := s.marketDownload(ctx, id, "theme", version, sum)
	if err != nil {
		return themeMeta{}, "", err
	}
	themeMu.Lock()
	meta, action, err := s.installTheme(data, id)
	themeMu.Unlock()
	if err != nil {
		return themeMeta{}, "", &pmError{Code: "THEME_INVALID", Message: err.Error(), Status: 400}
	}
	if meta.ID != id || meta.Version != hit.Version {
		return themeMeta{}, "", &pmError{Code: "PLUGIN_SIGNATURE_INVALID", Message: "主题包的 id 或版本与市场目录不符", Status: 409}
	}
	return meta, action, nil
}

// marketDownload 在线市场已取消，没有可下载的包
func (s *Server) marketDownload(ctx context.Context, id, typ, version, sum string) (*marketPkg, []byte, error) {
	return nil, nil, &pmError{Code: "PLUGIN_NOT_FOUND", Message: "没有在线市场，请在「插件」页手动上传插件包", Status: 404}
}
