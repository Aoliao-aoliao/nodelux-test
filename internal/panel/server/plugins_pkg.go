package server

// 第三方插件包（插件协议 2，资料见官方 nodelux-plugin-sdk）：
//   一个插件 = 一个目录：manifest.json（身份、权限、贡献点）+ index.js（CommonJS，导出 start / stop）+ 可选 ui/（后台页面）。
//   这里负责：读清单并按规则校验、JSON Schema 子集校验（设置表单与工具入参）、权限分组（批准页显示）、
//   zip / 目录解包到 data/plugins/<id>/。运行见 plugins_run.go，接口见 plugins_api.go。

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"math"
	"net/mail"
	"net/netip"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

const (
	pkgMaxZip      = 50 << 20
	pkgMaxFile     = 8 << 20
	pkgMaxFiles    = 5000
	pluginMaxInst  = 40
	pluginProtocol = 2
)

var (
	pluginIDRe   = regexp.MustCompile(`^[a-z][a-z0-9-]{1,39}$`)
	pageIDRe     = regexp.MustCompile(`^[a-z][a-z0-9-]{0,39}$`)
	toolNameRe   = regexp.MustCompile(`^[a-z][a-z0-9_]{1,63}$`)
	eventKeyRe   = regexp.MustCompile(`^[A-Za-z0-9]{1,40}$`)
	semverRe     = regexp.MustCompile(`^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$`)
	hostPermRe   = regexp.MustCompile(`^(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$`)
	builtinIDs   = map[string]bool{"streaming-unlock": true, "local-vault": true}
	plainPerms   = []string{"storage", "secrets", "nodes:read", "metrics:read", "timers", "notify", "http:admin", "tools", "pages"}
	highRiskPerm = map[string]bool{"secrets": true, "http:admin": true, "pages": true}
)

type pmError struct {
	Code    string
	Message string
	Details any
	Status  int
}

func (e *pmError) Error() string { return e.Message }

func perr(code, msg string) *pmError { return &pmError{Code: code, Message: msg, Status: 400} }

// ---------- 清单 ----------

type pmPage struct {
	ID      string          `json:"id"`
	Title   string          `json:"title"`
	Entry   string          `json:"entry"`
	Icon    string          `json:"icon,omitempty"`
	Display string          `json:"display,omitempty"`
	Menu    json.RawMessage `json:"menu,omitempty"`
}

type pmTool struct {
	Name        string         `json:"name"`
	Title       string         `json:"title"`
	Category    string         `json:"category"`
	Description string         `json:"description"`
	DryRun      bool           `json:"dryRun"`
	InputSchema map[string]any `json:"inputSchema"`
}

type pmEvent struct {
	Key   string `json:"key"`
	Title string `json:"title"`
	Desc  string `json:"desc,omitempty"`
}

type pmManifest struct {
	Format      int    `json:"format"`
	Type        string `json:"type"`
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Version     string `json:"version"`
	Protocol    int    `json:"protocol"`
	Main        string `json:"main"`
	Defaults    struct {
		Fresh   *bool `json:"fresh"`
		Upgrade *bool `json:"upgrade"`
	} `json:"defaults"`
	Permissions      []string `json:"permissions"`
	OutboundPurposes []struct {
		Purpose string   `json:"purpose"`
		Hosts   []string `json:"hosts"`
	} `json:"outboundPurposes"`
	Engines     map[string]string `json:"engines"`
	DataVersion int               `json:"dataVersion"`
	Contributes struct {
		Pages              []pmPage  `json:"pages"`
		Tools              []pmTool  `json:"tools"`
		NotificationEvents []pmEvent `json:"notificationEvents"`
	} `json:"contributes"`
	UI struct {
		SettingsSchema string          `json:"settingsSchema"`
		Assets         string          `json:"assets"`
		Web            json.RawMessage `json:"web"`
	} `json:"ui"`
	Data struct {
		OnUninstall   string `json:"onUninstall"`
		RetentionDays int    `json:"retentionDays"`
	} `json:"data"`
	Resources struct {
		MemoryMb  int `json:"memoryMb"`
		StorageMb int `json:"storageMb"`
	} `json:"resources"`
	Author   string          `json:"author"`
	Homepage string          `json:"homepage"`
	License  string          `json:"license"`
	Group    string          `json:"group"`
	Category string          `json:"category"`
	Icon     string          `json:"icon"`
	Details  json.RawMessage `json:"details"`
	Showcase json.RawMessage `json:"showcase"`
	Pills    []string        `json:"pills"`

	settingsSchema map[string]any  // 读包时从 ui.settingsSchema 指向的文件载入
	settingsRaw    json.RawMessage // 原文：给前端时保留字段顺序（表单按这个顺序显示）
}

func (m *pmManifest) memoryMb() int {
	if m.Resources.MemoryMb <= 0 {
		return 64
	}
	return m.Resources.MemoryMb
}

func (m *pmManifest) storageMb() int {
	if m.Resources.StorageMb <= 0 {
		return 8
	}
	return m.Resources.StorageMb
}

func (m *pmManifest) dataVersion() int {
	if m.DataVersion <= 0 {
		return 1
	}
	return m.DataVersion
}

func (m *pmManifest) assetsDir() string {
	if m.UI.Assets == "" {
		return "ui"
	}
	return strings.Trim(path.Clean(m.UI.Assets), "/")
}

func (m *pmManifest) has(perm string) bool {
	for _, p := range m.Permissions {
		if p == perm {
			return true
		}
	}
	return false
}

// outboundHosts 声明过的出站主机（可带 *. 通配）
func (m *pmManifest) outboundHosts() []string {
	var out []string
	for _, p := range m.Permissions {
		if h, ok := strings.CutPrefix(p, "net:outbound:"); ok {
			out = append(out, h)
		}
	}
	return out
}

func (m *pmManifest) tool(name string) *pmTool {
	for i := range m.Contributes.Tools {
		if m.Contributes.Tools[i].Name == name {
			return &m.Contributes.Tools[i]
		}
	}
	return nil
}

func (m *pmManifest) page(id string) *pmPage {
	for i := range m.Contributes.Pages {
		if m.Contributes.Pages[i].ID == id {
			return &m.Contributes.Pages[i]
		}
	}
	return nil
}

func (m *pmManifest) event(key string) *pmEvent {
	for i := range m.Contributes.NotificationEvents {
		if m.Contributes.NotificationEvents[i].Key == key {
			return &m.Contributes.NotificationEvents[i]
		}
	}
	return nil
}

// grants 需要站长批准的完整权限键（含每个 write 工具）
func (m *pmManifest) grants() []string {
	out := append([]string{}, m.Permissions...)
	for _, t := range m.Contributes.Tools {
		if t.Category == "write" {
			out = append(out, "tools:write:"+t.Name)
		}
	}
	sort.Strings(out)
	return out
}

func isHighGrant(k string) bool {
	return highRiskPerm[k] || strings.HasPrefix(k, "net:outbound:") || strings.HasPrefix(k, "tools:write:")
}

func (m *pmManifest) approvalRequired() bool {
	for _, g := range m.grants() {
		if isHighGrant(g) {
			return true
		}
	}
	return false
}

var permTitles = map[string][2]string{
	"storage":      {"数据存储", "在主控里保存自己的记录"},
	"secrets":      {"保存密钥", "加密保存 Token 等秘密，页面与日志只显示末 4 位"},
	"nodes:read":   {"读取节点", "读节点名称、分组、标签、在线状态、公网地址与到期时间（不含任何凭据）"},
	"metrics:read": {"读取监控数据", "读全部节点的流量用量与历史在线统计"},
	"timers":       {"定时运行", "按固定间隔在后台运行"},
	"notify":       {"发送通知", "经通知规则发通知，站长决定发不发、发到哪"},
	"http:admin":   {"后台接口", "提供后台接口，管理员登录后可调用"},
	"tools":        {"MCP 工具", "给远程 MCP 提供工具"},
	"pages":        {"后台页面", "在后台显示插件自己的页面"},
}

// grantGroups 批准页的分组显示：高风险逐项列出，常规权限合成标签
func (m *pmManifest) grantGroups() map[string]any {
	high := []any{}
	normal := []any{}
	var titles []string
	purposeOf := map[string]int{}
	for i, g := range m.OutboundPurposes {
		for _, h := range g.Hosts {
			purposeOf[h] = i
		}
	}
	netDone := map[int]bool{}
	for _, k := range m.Permissions {
		if h, ok := strings.CutPrefix(k, "net:outbound:"); ok {
			if i, okP := purposeOf[h]; okP {
				if netDone[i] {
					continue
				}
				netDone[i] = true
				g := m.OutboundPurposes[i]
				keys := []string{}
				for _, x := range g.Hosts {
					keys = append(keys, "net:outbound:"+x)
				}
				t := fmt.Sprintf("访问外网：%s（%d 个地址）", g.Purpose, len(g.Hosts))
				high = append(high, map[string]any{"title": t, "desc": strings.Join(g.Hosts, "、"), "keys": keys})
				titles = append(titles, t)
				continue
			}
			t := "访问外网：" + h
			high = append(high, map[string]any{"title": t, "desc": "向 " + h + " 发 HTTPS 请求", "keys": []string{k}})
			titles = append(titles, t)
			continue
		}
		pt, known := permTitles[k]
		if !known {
			pt = [2]string{k, ""}
		}
		if highRiskPerm[k] {
			high = append(high, map[string]any{"title": pt[0], "desc": pt[1], "keys": []string{k}})
			titles = append(titles, pt[0])
		} else {
			normal = append(normal, map[string]any{"title": pt[0], "desc": pt[1], "keys": []string{k}})
		}
	}
	for _, t := range m.Contributes.Tools {
		if t.Category != "write" {
			continue
		}
		title := "MCP 写入工具：" + firstNonEmpty(t.Title, t.Name)
		high = append(high, map[string]any{"title": title, "desc": t.Description, "keys": []string{"tools:write:" + t.Name}})
		titles = append(titles, title)
	}
	return map[string]any{"total": len(m.grants()), "highCount": len(high), "high": high, "normal": normal, "highTitles": strings.Join(titles, "、")}
}

// ---------- 读包与校验 ----------

// pkgFS 插件包内容（已去掉 zip 里的顶层目录）
type pkgFS map[string][]byte

func (p pkgFS) totalSize() int64 {
	var n int64
	for _, b := range p {
		n += int64(len(b))
	}
	return n
}

func (p pkgFS) digest() string {
	names := make([]string, 0, len(p))
	for k := range p {
		names = append(names, k)
	}
	sort.Strings(names)
	h := sha256.New()
	for _, k := range names {
		sum := sha256.Sum256(p[k])
		fmt.Fprintf(h, "%s\x00%x\n", k, sum)
	}
	return hex.EncodeToString(h.Sum(nil))
}

func skipPkgPath(name string) bool {
	base := path.Base(name)
	if strings.HasPrefix(name, ".nodelux/") || strings.Contains(name, "/.nodelux/") || name == ".nodelux" {
		return true
	}
	return base == ".DS_Store" || strings.HasPrefix(name, "__MACOSX/") || base == "Thumbs.db" || strings.HasPrefix(name, ".git/")
}

func cleanPkgPath(name string) (string, bool) {
	name = strings.ReplaceAll(name, "\\", "/")
	if strings.HasPrefix(name, "/") || strings.Contains(name, "\x00") {
		return "", false
	}
	c := path.Clean(name)
	if c == "." || c == ".." || strings.HasPrefix(c, "../") {
		return "", false
	}
	return c, true
}

// readZipPkg 读 zip：根目录可以是包目录（名字要等于清单 id）或直接是包内容
func readZipPkg(data []byte) (pkgFS, string, error) {
	if len(data) > pkgMaxZip {
		return nil, "", perr("PLUGIN_PACKAGE_TOO_LARGE", "插件包超过 50 MiB")
	}
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, "", perr("PLUGIN_PACKAGE_INVALID", "不是有效的 zip 文件")
	}
	files := pkgFS{}
	var total int64
	for _, f := range zr.File {
		if f.FileInfo().IsDir() {
			continue
		}
		if f.Mode()&os.ModeSymlink != 0 {
			return nil, "", perr("PLUGIN_PACKAGE_INVALID", "插件包里不能有符号链接："+f.Name)
		}
		name, okN := cleanPkgPath(f.Name)
		if !okN {
			return nil, "", perr("PLUGIN_PACKAGE_INVALID", "插件包里有不合法的路径："+f.Name)
		}
		if skipPkgPath(name) {
			continue
		}
		if len(files) >= pkgMaxFiles {
			return nil, "", perr("PLUGIN_PACKAGE_TOO_LARGE", "插件包文件数超过 5000")
		}
		if f.UncompressedSize64 > pkgMaxFile {
			return nil, "", perr("PLUGIN_PACKAGE_TOO_LARGE", "单个文件超过 8 MiB："+name)
		}
		rc, err := f.Open()
		if err != nil {
			return nil, "", perr("PLUGIN_PACKAGE_INVALID", "读取 "+name+" 失败")
		}
		b, err := io.ReadAll(io.LimitReader(rc, pkgMaxFile+1))
		rc.Close()
		if err != nil || len(b) > pkgMaxFile {
			return nil, "", perr("PLUGIN_PACKAGE_TOO_LARGE", "单个文件超过 8 MiB："+name)
		}
		total += int64(len(b))
		if total > 3*pkgMaxZip {
			return nil, "", perr("PLUGIN_PACKAGE_TOO_LARGE", "插件包解压后太大")
		}
		files[name] = b
	}
	return stripTopDir(files)
}

func stripTopDir(files pkgFS) (pkgFS, string, error) {
	if _, ok := files["manifest.json"]; ok {
		return files, "", nil
	}
	top := ""
	for k := range files {
		i := strings.IndexByte(k, '/')
		if i < 0 {
			return nil, "", perr("PLUGIN_PACKAGE_INVALID", "包根目录缺少 manifest.json")
		}
		if top == "" {
			top = k[:i]
		} else if top != k[:i] {
			return nil, "", perr("PLUGIN_PACKAGE_INVALID", "包根目录缺少 manifest.json")
		}
	}
	if top == "" {
		return nil, "", perr("PLUGIN_PACKAGE_INVALID", "插件包是空的")
	}
	out := pkgFS{}
	for k, v := range files {
		out[strings.TrimPrefix(k, top+"/")] = v
	}
	if _, ok := out["manifest.json"]; !ok {
		return nil, "", perr("PLUGIN_PACKAGE_INVALID", "包根目录缺少 manifest.json")
	}
	return out, top, nil
}

// readDirPkg 从主控本机目录读包（开发包）；跳过 .nodelux/ 与 .git/
func readDirPkg(dir string) (pkgFS, error) {
	st, err := os.Stat(dir)
	if err != nil || !st.IsDir() {
		return nil, perr("PLUGIN_DEV_DIR_INVALID", "目录不存在或不是文件夹："+dir)
	}
	files := pkgFS{}
	var total int64
	err = filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(dir, p)
		rel = filepath.ToSlash(rel)
		if rel == "." {
			return nil
		}
		if d.IsDir() {
			if rel == ".nodelux" || rel == ".git" || strings.HasSuffix(rel, "/.git") {
				return filepath.SkipDir
			}
			return nil
		}
		if d.Type()&os.ModeSymlink != 0 || !d.Type().IsRegular() {
			return nil
		}
		if skipPkgPath(rel) {
			return nil
		}
		if len(files) >= pkgMaxFiles {
			return perr("PLUGIN_PACKAGE_TOO_LARGE", "目录文件数超过 5000")
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		if info.Size() > pkgMaxFile {
			return perr("PLUGIN_PACKAGE_TOO_LARGE", "单个文件超过 8 MiB："+rel)
		}
		b, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		total += int64(len(b))
		if total > 3*pkgMaxZip {
			return perr("PLUGIN_PACKAGE_TOO_LARGE", "目录内容太大")
		}
		files[rel] = b
		return nil
	})
	if err != nil {
		var pe *pmError
		if errors.As(err, &pe) {
			return nil, pe
		}
		return nil, perr("PLUGIN_DEV_DIR_INVALID", "读取目录失败："+err.Error())
	}
	if _, ok := files["manifest.json"]; !ok {
		return nil, perr("PLUGIN_PACKAGE_INVALID", "目录里没有 manifest.json")
	}
	return files, nil
}

var knownManifestKeys = map[string]bool{"format": true, "type": true, "id": true, "name": true, "description": true, "version": true, "protocol": true,
	"main": true, "defaults": true, "permissions": true, "outboundPurposes": true, "engines": true, "dataVersion": true, "contributes": true, "ui": true,
	"data": true, "resources": true, "author": true, "homepage": true, "license": true, "group": true, "category": true, "icon": true, "details": true,
	"showcase": true, "pills": true, "keywords": true, "repository": true, "$schema": true}

// parseManifest 读清单并按规则校验（不认识的贡献点、不支持的 schema 关键字都拒绝）
func parseManifest(files pkgFS, topDir string, allowOfficial bool) (*pmManifest, error) {
	raw := files["manifest.json"]
	var keys map[string]json.RawMessage
	if json.Unmarshal(raw, &keys) != nil {
		return nil, perr("PLUGIN_MANIFEST_INVALID", "manifest.json 不是合法的 JSON 对象")
	}
	for k := range keys {
		if !knownManifestKeys[k] {
			return nil, perr("PLUGIN_MANIFEST_INVALID", "清单里有不认识的字段 "+k)
		}
	}
	var m pmManifest
	dec := json.NewDecoder(bytes.NewReader(raw))
	if err := dec.Decode(&m); err != nil {
		return nil, perr("PLUGIN_MANIFEST_INVALID", "清单字段格式不对："+err.Error())
	}
	bad := func(msg string) error { return perr("PLUGIN_MANIFEST_INVALID", msg) }
	if m.Format != 1 {
		return nil, bad("format 必须是 1")
	}
	if m.Type == "theme" {
		return nil, perr("PLUGIN_PACKAGE_UNSUPPORTED", "这是前台主题包，请到「插件 → 已安装 → 主题」上传")
	}
	if m.Type != "plugin" {
		return nil, bad("type 必须是 plugin")
	}
	if !pluginIDRe.MatchString(m.ID) {
		return nil, bad("id 要以小写字母开头，只含小写字母、数字、连字符，2–40 位")
	}
	if builtinIDs[m.ID] {
		return nil, bad("id 不能与内置插件同名")
	}
	if strings.HasPrefix(m.ID, "nodelux-") && !allowOfficial {
		return nil, &pmError{Code: "PLUGIN_OFFICIAL_ID", Message: "nodelux- 前缀是官方插件专用的，换一个 id", Status: 400}
	}
	if topDir != "" && topDir != m.ID {
		return nil, bad(fmt.Sprintf("目录名与清单 id 不一致（目录 %s，id %s）", topDir, m.ID))
	}
	m.Name = strings.TrimSpace(m.Name)
	m.Description = strings.TrimSpace(m.Description)
	if m.Name == "" || len([]rune(m.Name)) > 40 {
		return nil, bad("name 必填，不超过 40 字")
	}
	if m.Description == "" || len([]rune(m.Description)) > 300 {
		return nil, bad("description 必填，不超过 300 字")
	}
	if !semverRe.MatchString(m.Version) {
		return nil, bad("version 要用三段语义版本，如 1.2.0")
	}
	if m.Protocol != pluginProtocol {
		return nil, bad("protocol 必须是 2")
	}
	if m.Defaults.Fresh == nil || m.Defaults.Upgrade == nil {
		return nil, bad("defaults.fresh 与 defaults.upgrade 必填（布尔）")
	}
	if len(m.UI.Web) > 0 && string(m.UI.Web) != "null" {
		return nil, perr("PLUGIN_PACKAGE_UNSUPPORTED", "ui.web（访客页区块）主控尚未开放，先别写")
	}
	if m.Main != "" {
		mp, okP := cleanPkgPath(m.Main)
		if !okP || !strings.HasSuffix(mp, ".js") && !strings.HasSuffix(mp, ".cjs") {
			return nil, bad("main 要指向包里的 .js 文件")
		}
		if _, ok := files[mp]; !ok {
			return nil, bad("找不到入口文件 " + m.Main)
		}
		m.Main = mp
	}
	if e := m.Engines["nodelux"]; e != "" {
		if _, err := engineOK(e, NodeluxCompat); err != nil {
			return nil, bad("engines.nodelux 写法不对：" + err.Error())
		}
	}
	seen := map[string]bool{}
	for _, p := range m.Permissions {
		if seen[p] {
			return nil, bad("权限重复：" + p)
		}
		seen[p] = true
		if h, ok := strings.CutPrefix(p, "net:outbound:"); ok {
			if !hostPermRe.MatchString(h) {
				return nil, bad("出站主机写法不对：" + p)
			}
			continue
		}
		known := false
		for _, x := range plainPerms {
			if x == p {
				known = true
			}
		}
		if !known {
			return nil, bad("不认识的权限 " + p)
		}
	}
	inPurpose := map[string]bool{}
	for _, g := range m.OutboundPurposes {
		if strings.TrimSpace(g.Purpose) == "" || len(g.Hosts) == 0 {
			return nil, bad("outboundPurposes 每组要有 purpose 和 hosts")
		}
		for _, h := range g.Hosts {
			if !seen["net:outbound:"+h] {
				return nil, bad("outboundPurposes 里的 " + h + " 没有在 permissions 里声明")
			}
			if inPurpose[h] {
				return nil, bad(h + " 出现在多个 outboundPurposes 分组里")
			}
			inPurpose[h] = true
		}
	}
	if m.DataVersion < 0 {
		return nil, bad("dataVersion 要是正整数")
	}
	if r := m.Resources.MemoryMb; r != 0 && (r < 16 || r > 256) {
		return nil, bad("resources.memoryMb 范围 16–256")
	}
	if r := m.Resources.StorageMb; r != 0 && (r < 1 || r > 64) {
		return nil, bad("resources.storageMb 范围 1–64")
	}
	if u := m.Data.OnUninstall; u != "" && u != "keep" && u != "delete" {
		return nil, bad("data.onUninstall 只能是 keep 或 delete")
	}
	if m.Data.RetentionDays < 0 {
		return nil, bad("data.retentionDays 不能是负数")
	}
	// 贡献点
	var contrib map[string]json.RawMessage
	_ = json.Unmarshal(keys["contributes"], &contrib)
	for k := range contrib {
		if k != "pages" && k != "tools" && k != "notificationEvents" {
			return nil, bad("不认识的贡献点 contributes." + k)
		}
	}
	assets := m.assetsDir()
	if _, ok := cleanPkgPath(assets); !ok {
		return nil, bad("ui.assets 路径不对")
	}
	if len(m.Contributes.Pages) > 0 && !m.has("pages") {
		return nil, bad("声明了 contributes.pages 就必须申请 pages 权限")
	}
	pageSeen := map[string]bool{}
	for i := range m.Contributes.Pages {
		p := &m.Contributes.Pages[i]
		if !pageIDRe.MatchString(p.ID) || pageSeen[p.ID] {
			return nil, bad("页面 id 要以小写字母开头、只含字母数字连字符，且不能重复")
		}
		pageSeen[p.ID] = true
		if strings.TrimSpace(p.Title) == "" {
			return nil, bad("页面 " + p.ID + " 缺少 title")
		}
		ep, okP := cleanPkgPath(p.Entry)
		if !okP || !strings.HasPrefix(ep, assets+"/") {
			return nil, bad("页面 " + p.ID + " 的入口要在 " + assets + "/ 目录里")
		}
		if _, ok := files[ep]; !ok {
			return nil, bad("找不到页面入口文件 " + p.Entry)
		}
		p.Entry = ep
		if p.Display != "" && p.Display != "page" && p.Display != "drawer" {
			return nil, bad("页面 display 只能是 page 或 drawer")
		}
	}
	if len(m.Contributes.Tools) > 0 && !m.has("tools") {
		return nil, bad("声明了 contributes.tools 就必须申请 tools 权限")
	}
	toolSeen := map[string]bool{}
	for _, t := range m.Contributes.Tools {
		if !toolNameRe.MatchString(t.Name) || toolSeen[t.Name] {
			return nil, bad("工具名要小写字母开头、只含字母数字下划线，且不能重复：" + t.Name)
		}
		toolSeen[t.Name] = true
		if t.Category != "read" && t.Category != "write" {
			return nil, bad("工具 " + t.Name + " 的 category 只能是 read 或 write")
		}
		if strings.TrimSpace(t.Description) == "" {
			return nil, bad("工具 " + t.Name + " 缺少 description")
		}
		if t.InputSchema == nil {
			return nil, bad("工具 " + t.Name + " 缺少 inputSchema")
		}
		if err := checkSchema(t.InputSchema, 0); err != nil {
			return nil, bad("工具 " + t.Name + " 的 inputSchema " + err.Error())
		}
		if t.InputSchema["type"] != "object" {
			return nil, bad("工具 " + t.Name + " 的 inputSchema 顶层要是 object")
		}
	}
	if len(m.Contributes.NotificationEvents) > 0 && !m.has("notify") {
		return nil, bad("声明了通知事件就必须申请 notify 权限")
	}
	evSeen := map[string]bool{}
	for _, e := range m.Contributes.NotificationEvents {
		if !eventKeyRe.MatchString(e.Key) || evSeen[e.Key] {
			return nil, bad("通知事件 key 只能用字母和数字，且不能重复：" + e.Key)
		}
		evSeen[e.Key] = true
		if strings.TrimSpace(e.Title) == "" {
			return nil, bad("通知事件 " + e.Key + " 缺少 title")
		}
	}
	if m.UI.SettingsSchema != "" {
		sp, okP := cleanPkgPath(m.UI.SettingsSchema)
		b, ok := files[sp]
		if !okP || !ok {
			return nil, bad("找不到设置表单文件 " + m.UI.SettingsSchema)
		}
		var sch map[string]any
		if json.Unmarshal(b, &sch) != nil {
			return nil, bad("设置表单文件不是合法 JSON")
		}
		if err := checkSchema(sch, 0); err != nil {
			return nil, bad("设置表单 " + err.Error())
		}
		if sch["type"] != "object" {
			return nil, bad("设置表单顶层要是 object")
		}
		m.settingsSchema = sch
		m.settingsRaw = json.RawMessage(b)
	}
	return &m, nil
}

// ---------- 版本 ----------

func parseSemver(v string) ([3]int, string, bool) {
	mt := semverRe.FindStringSubmatch(strings.TrimSpace(v))
	if mt == nil {
		return [3]int{}, "", false
	}
	var out [3]int
	for i := 0; i < 3; i++ {
		out[i], _ = strconv.Atoi(mt[i+1])
	}
	return out, mt[4], true
}

// cmpSemver a<b 返回 -1，相等 0，a>b 1（预发布版本低于正式版）
func cmpSemver(a, b string) int {
	va, pa, okA := parseSemver(a)
	vb, pb, okB := parseSemver(b)
	if !okA || !okB {
		return strings.Compare(a, b)
	}
	for i := 0; i < 3; i++ {
		if va[i] != vb[i] {
			if va[i] < vb[i] {
				return -1
			}
			return 1
		}
	}
	switch {
	case pa == pb:
		return 0
	case pa == "":
		return 1
	case pb == "":
		return -1
	}
	return strings.Compare(pa, pb)
}

// panelSemver 主控版本取前三段（2.27.1-dev.3 → 2.27.1）
// NodeluxCompat 插件清单 engines.nodelux 按这个版本判断：就是面板自己的版本号（0.1.0 起）
var NodeluxCompat = panelSemver(AppVersion)

func panelSemver(v string) string {
	v = strings.TrimPrefix(strings.TrimSpace(v), "v")
	if mt := regexp.MustCompile(`^(\d+)\.(\d+)\.(\d+)`).FindString(v); mt != "" {
		return mt
	}
	return "0.0.0"
}

// engineOK 检查主控版本是否满足 engines.nodelux（只支持 >= > <= < = 与裸版本、*，空格分隔表示同时满足）
func engineOK(expr, panel string) (bool, error) {
	expr = strings.TrimSpace(expr)
	if expr == "" || expr == "*" {
		return true, nil
	}
	cur := panelSemver(panel)
	okAll := true
	for _, part := range strings.Fields(expr) {
		op := ""
		for _, o := range []string{">=", "<=", ">", "<", "="} {
			if strings.HasPrefix(part, o) {
				op = o
				break
			}
		}
		ver := strings.TrimPrefix(part, op)
		if strings.ContainsAny(ver, "^~|") {
			return false, errors.New("不支持 ^ ~ ||")
		}
		if _, _, ok := parseSemver(ver); !ok {
			return false, errors.New("版本号 " + ver + " 不对")
		}
		c := cmpSemver(cur, ver)
		var pass bool
		switch op {
		case ">=":
			pass = c >= 0
		case ">":
			pass = c > 0
		case "<=":
			pass = c <= 0
		case "<":
			pass = c < 0
		default:
			pass = c == 0
		}
		if !pass {
			okAll = false
		}
	}
	return okAll, nil
}

// ---------- JSON Schema 子集 ----------

var schemaKeys = map[string]bool{"type": true, "title": true, "description": true, "default": true, "enum": true, "const": true, "nullable": true,
	"minLength": true, "maxLength": true, "pattern": true, "format": true, "minimum": true, "maximum": true, "items": true, "minItems": true,
	"maxItems": true, "uniqueItems": true, "properties": true, "required": true, "additionalProperties": true}

var schemaFormats = map[string]bool{"uri": true, "email": true, "hostname": true, "date-time": true, "ipv4": true, "ipv6": true, "color": true}

// checkSchema 校验 schema 本身只用了支持的关键字（嵌套最多 6 层）
func checkSchema(s map[string]any, depth int) error {
	if depth > 6 {
		return errors.New("嵌套超过 6 层")
	}
	for k := range s {
		if !schemaKeys[k] {
			return errors.New("用了不支持的关键字 " + k)
		}
	}
	t, _ := s["type"].(string)
	switch t {
	case "string", "number", "integer", "boolean", "array", "object":
	default:
		return errors.New("type 要是 string / number / integer / boolean / array / object")
	}
	if f, ok := s["format"].(string); ok && !schemaFormats[f] {
		return errors.New("不支持 format " + f)
	}
	if p, ok := s["pattern"].(string); ok {
		if _, err := regexp.Compile(p); err != nil {
			return errors.New("pattern 不是合法正则")
		}
	}
	if props, ok := s["properties"].(map[string]any); ok {
		for name, v := range props {
			sub, okS := v.(map[string]any)
			if !okS {
				return errors.New("属性 " + name + " 要是对象")
			}
			if err := checkSchema(sub, depth+1); err != nil {
				return fmt.Errorf("属性 %s %w", name, err)
			}
		}
	}
	if it, ok := s["items"]; ok {
		sub, okS := it.(map[string]any)
		if !okS {
			return errors.New("items 要是对象")
		}
		if err := checkSchema(sub, depth+1); err != nil {
			return fmt.Errorf("items %w", err)
		}
	}
	if ap, ok := s["additionalProperties"]; ok {
		if _, isBool := ap.(bool); !isBool {
			sub, okS := ap.(map[string]any)
			if !okS {
				return errors.New("additionalProperties 要是布尔或对象")
			}
			if err := checkSchema(sub, depth+1); err != nil {
				return fmt.Errorf("additionalProperties %w", err)
			}
		}
	}
	return nil
}

// validateValue 按 schema 校验一个值，返回中文原因（空串表示合法）
func validateValue(s map[string]any, v any, where string) string {
	if v == nil {
		if s["nullable"] == true {
			return ""
		}
		return where + " 不能为空"
	}
	label := where
	if t, ok := s["title"].(string); ok && t != "" && where != "" {
		label = t
	}
	if label == "" {
		label = "值"
	}
	if c, ok := s["const"]; ok && !jsonEqual(c, v) {
		return label + " 只能是固定值"
	}
	if en, ok := s["enum"].([]any); ok {
		hit := false
		for _, x := range en {
			if jsonEqual(x, v) {
				hit = true
			}
		}
		if !hit {
			return label + " 不在可选范围内"
		}
	}
	switch s["type"] {
	case "string":
		str, ok := v.(string)
		if !ok {
			return label + " 要是文字"
		}
		n := len([]rune(str))
		if mn, ok := numOf(s["minLength"]); ok && float64(n) < mn {
			return fmt.Sprintf("%s 至少 %v 个字", label, mn)
		}
		if mx, ok := numOf(s["maxLength"]); ok && float64(n) > mx {
			return fmt.Sprintf("%s 不超过 %v 个字", label, mx)
		}
		if p, ok := s["pattern"].(string); ok {
			if re, err := regexp.Compile(p); err == nil && !re.MatchString(str) {
				return label + " 格式不对"
			}
		}
		if f, ok := s["format"].(string); ok && str != "" && !formatOK(f, str) {
			return label + " 格式不对"
		}
	case "number", "integer":
		f, ok := v.(float64)
		if !ok {
			return label + " 要是数字"
		}
		if s["type"] == "integer" && f != math.Trunc(f) {
			return label + " 要是整数"
		}
		if mn, ok := numOf(s["minimum"]); ok && f < mn {
			return fmt.Sprintf("%s 不能小于 %v", label, mn)
		}
		if mx, ok := numOf(s["maximum"]); ok && f > mx {
			return fmt.Sprintf("%s 不能大于 %v", label, mx)
		}
	case "boolean":
		if _, ok := v.(bool); !ok {
			return label + " 要是布尔值"
		}
	case "array":
		arr, ok := v.([]any)
		if !ok {
			return label + " 要是数组"
		}
		if mn, ok := numOf(s["minItems"]); ok && float64(len(arr)) < mn {
			return fmt.Sprintf("%s 至少 %v 项", label, mn)
		}
		if mx, ok := numOf(s["maxItems"]); ok && float64(len(arr)) > mx {
			return fmt.Sprintf("%s 最多 %v 项", label, mx)
		}
		if s["uniqueItems"] == true {
			for i := range arr {
				for j := i + 1; j < len(arr); j++ {
					if jsonEqual(arr[i], arr[j]) {
						return label + " 有重复项"
					}
				}
			}
		}
		if it, ok := s["items"].(map[string]any); ok {
			for i, x := range arr {
				if msg := validateValue(it, x, fmt.Sprintf("%s[%d]", where, i)); msg != "" {
					return msg
				}
			}
		}
	case "object":
		obj, ok := v.(map[string]any)
		if !ok {
			return label + " 要是对象"
		}
		props, _ := s["properties"].(map[string]any)
		if req, ok := s["required"].([]any); ok {
			for _, r := range req {
				k, _ := r.(string)
				if _, has := obj[k]; !has {
					t := k
					if ps, okP := props[k].(map[string]any); okP {
						if tt, okT := ps["title"].(string); okT && tt != "" {
							t = tt
						}
					}
					return "缺少 " + t
				}
			}
		}
		for k, x := range obj {
			if ps, okP := props[k].(map[string]any); okP {
				if msg := validateValue(ps, x, k); msg != "" {
					return msg
				}
				continue
			}
			switch ap := s["additionalProperties"].(type) {
			case bool:
				if !ap {
					return "不认识的字段 " + k
				}
			case map[string]any:
				if msg := validateValue(ap, x, k); msg != "" {
					return msg
				}
			}
		}
	}
	return ""
}

func numOf(v any) (float64, bool) {
	f, ok := v.(float64)
	return f, ok
}

func jsonEqual(a, b any) bool {
	ja, _ := json.Marshal(a)
	jb, _ := json.Marshal(b)
	return bytes.Equal(ja, jb)
}

var hostnameRe = regexp.MustCompile(`^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$`)
var hexColorRe = regexp.MustCompile(`^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$`)

func formatOK(f, s string) bool {
	switch f {
	case "uri":
		u, err := url.Parse(s)
		return err == nil && u.Scheme != "" && (u.Host != "" || u.Opaque != "")
	case "email":
		_, err := mail.ParseAddress(s)
		return err == nil && !strings.Contains(s, "<")
	case "hostname":
		return len(s) <= 253 && hostnameRe.MatchString(s)
	case "date-time":
		_, err := time.Parse(time.RFC3339, s)
		return err == nil
	case "ipv4":
		a, err := netip.ParseAddr(s)
		return err == nil && a.Is4()
	case "ipv6":
		a, err := netip.ParseAddr(s)
		return err == nil && a.Is6()
	case "color":
		return hexColorRe.MatchString(s)
	}
	return true
}
