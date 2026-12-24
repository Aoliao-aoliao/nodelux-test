package server

// 远程 MCP 的操作能力：
//   - 工具权限：按类别（执行命令、读写文件、节点与分组、监控与告警、定时任务、账单插件、删除节点）开关；
//     全局默认 + 每个客户端可单独自定义。关闭立即生效（调用记为"已拦截"），列表在客户端重连 / 新对话后更新。
//   - 执行命令：单台或多台并行；前台最多等 30 秒，没跑完转后台，凭编号查输出；有并发和排队上限。
//     有 SSH 认证的节点经 SSH 执行；没有的，在节点允许运行脚本时经探针执行。
//   - 读写文件：覆盖前自动备份到节点上的 ~/.nodelux/file-backups/（每个文件留最近 3 份）。
//   - 安全输入：AI 生成链接，管理员在浏览器里填密码 / 私钥，AI 只拿到代号；执行时在面板内存里替换，输出里再遮回代号。
//   - 修改类工具经面板内部调用后台接口，校验和审计与后台页面一致（审计里写明来自哪个 MCP 客户端）。
//   - 调用记录：写操作、命令、文件操作和被拦截的调用，保留 30 天，每个凭据最多 200 条。

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"maps"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

// ---------- 调用方 ----------

type mcpCaller struct {
	CredKey string // token:<id> / oauth:<id>
	Name    string
	IP      string
	Origin  string          // 面板对外地址（安全输入链接用）
	Groups  map[string]bool // 本次生效的工具权限
}

type mcpCtxKey struct{}

func mcpCallerOf(r *http.Request) *mcpCaller {
	if r == nil {
		return nil
	}
	mc, _ := r.Context().Value(mcpCtxKey{}).(*mcpCaller)
	return mc
}

func credKeyOf(t mcpToken) string {
	if strings.HasPrefix(t.ID, "oauth:") {
		return t.ID
	}
	return "token:" + t.ID
}

// mcpAPI 以 MCP 客户端身份调用后台接口（不经过访问控制 / CSRF，凭据已在 /mcp 校验）。
func (s *Server) mcpAPI(ctx context.Context, mc *mcpCaller, method, path string, body any) (int, map[string]any) {
	var rd *strings.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = strings.NewReader(string(b))
	} else {
		rd = strings.NewReader("")
	}
	req := httptest.NewRequest(method, path, rd).WithContext(context.WithValue(ctx, mcpCtxKey{}, mc))
	req.Header.Set("Content-Type", "application/json")
	req.RemoteAddr = net.JoinHostPort(firstNonEmpty(mc.IP, "127.0.0.1"), "0")
	rec := httptest.NewRecorder()
	s.apiMux.ServeHTTP(rec, req)
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	if out == nil {
		out = map[string]any{"raw": cutUTF8(rec.Body.String(), 2000)}
	}
	return rec.Code, out
}

// apiResult 把后台接口的返回整理成工具结果；失败时返回错误信息。
func apiResult(code int, out map[string]any) (any, error) {
	succ := out["success"] == true || out["status"] == float64(1)
	if code >= 400 || !succ {
		msg := firstNonEmpty(fmt.Sprint(out["message"]), fmt.Sprint(out["msg"]))
		if msg == "" || msg == "<nil>" {
			msg = fmt.Sprintf("操作失败（HTTP %d）", code)
		}
		return nil, mcpError(msg)
	}
	res := map[string]any{"ok": true}
	if m, okM := out["message"].(string); okM && m != "" {
		res["message"] = m
	}
	if d, okD := out["data"]; okD && d != nil {
		res["data"] = d
	}
	return res, nil
}

// only 从 m 里取出 keys 这几项，空的不带。
func only(m map[string]any, keys ...string) map[string]any {
	out := map[string]any{}
	for _, k := range keys {
		if v := m[k]; v != nil && v != "" {
			out[k] = v
		}
	}
	return out
}

// apiBrief 同 apiResult，data 只留 keys 这几项。改配置的接口会把整份配置带回来，里面有脚本正文、通知对象这些，
// 只有「启停」权限的客户端不该看到。
func apiBrief(code int, out map[string]any, keys ...string) (any, error) {
	res, err := apiResult(code, out)
	if m := mm(res); err == nil {
		m["data"] = only(mm(m["data"]), keys...)
	}
	return res, err
}

// ---------- 工具权限 ----------

type mcpGroupDef struct {
	ID, Title, Desc string
	Default         bool
	Locked          bool
	NeedsWebSSH     bool
}

var mcpGroupDefs = []mcpGroupDef{
	{ID: "view", Title: "查看数据", Desc: "服务器状态、负载排行、流量与硬盘预测、告警记录、分组、定时任务与账单等只读查询，始终开启", Default: true, Locked: true},
	{ID: "terminal", Title: "执行命令", Desc: "在单台或多台节点上执行非交互命令（含安全输入）", Default: true, NeedsWebSSH: true},
	{ID: "files", Title: "读写服务器文件", Desc: "列目录、读取、写入、上传、下载节点文件；覆盖前自动备份", Default: true, NeedsWebSSH: true},
	{ID: "nodes", Title: "节点与分组（不含删除）", Desc: "修改节点、审批自动发现、批量升级探针、管理分组", Default: true},
	{ID: "monitor", Title: "监控与告警", Desc: "启停、测试告警规则，发起路由追踪、TCPing 与流媒体解锁检测", Default: true},
	{ID: "schedule", Title: "定时任务", Desc: "立即执行、启停定时任务", Default: true},
	{ID: "billing", Title: "账单、插件与个性化", Desc: "节点续费、插件开关", Default: true},
	{ID: "node_delete", Title: "删除节点", Desc: "直接删除节点（监控历史随之删除且无法恢复）", Default: false},
}

func (s *Server) mcpDefaultGroups(c mcpSettings) map[string]bool {
	m := map[string]bool{}
	for _, g := range mcpGroupDefs {
		m[g.ID] = g.Default
		if v, okV := c.ToolGroups[g.ID]; okV && !g.Locked {
			m[g.ID] = v
		}
	}
	return m
}

func normGroups(in map[string]bool) map[string]bool {
	out := map[string]bool{}
	for _, g := range mcpGroupDefs {
		if g.Locked {
			continue
		}
		if v, okV := in[g.ID]; okV {
			out[g.ID] = v
		}
	}
	return out
}

// mcpEffectiveGroups 凭据本次生效的权限：自定义 > 全局默认；网页终端关闭时执行命令、读写文件一律关。
func (s *Server) mcpEffectiveGroups(t mcpToken, c mcpSettings) map[string]bool {
	m := s.mcpDefaultGroups(c)
	if t.ToolGroups != nil {
		for _, g := range mcpGroupDefs {
			if g.Locked {
				continue
			}
			v, okV := t.ToolGroups[g.ID]
			m[g.ID] = okV && v
		}
	}
	m["view"] = true
	if s.misc().WebSSHOff {
		m["terminal"], m["files"] = false, false
	}
	return m
}

func (s *Server) mcpGroupRows(c mcpSettings) []any {
	def := s.mcpDefaultGroups(c)
	off := s.misc().WebSSHOff
	out := []any{}
	for _, g := range mcpGroupDefs {
		out = append(out, map[string]any{"id": g.ID, "title": g.Title, "desc": g.Desc, "locked": g.Locked, "defaultEnabled": g.Default,
			"enabled": def[g.ID], "blockedByWebssh": g.NeedsWebSSH && off})
	}
	return out
}

// widerGroups 权限有没有从关变成开（「查看数据」始终开着，不算）。
func widerGroups(was, now map[string]bool) bool {
	for k, v := range now {
		if v && !was[k] && k != "view" {
			return true
		}
	}
	return false
}

var (
	errNotVerified = errors.New("需要重新验证身份")
	errNoCred      = errors.New("授权不存在")
)

// mcpSetCredGroups 设置单个凭据的自定义权限：mode=default 改回默认；否则在当前（自定义或默认）基础上合并。
// 权限变宽时先调 ask：返回 true 表示还没验证身份（已经回复了页面），不保存。
func (s *Server) mcpSetCredGroups(kind, id string, mode string, patch map[string]bool, ask func() bool) (map[string]bool, error) {
	c := s.mcpSettings()
	deny := func(was, now map[string]bool) bool {
		def := s.mcpDefaultGroups(c)
		if was == nil {
			was = def
		}
		if now == nil {
			now = def
		}
		return widerGroups(was, now) && ask()
	}
	merge := func(cur map[string]bool) map[string]bool {
		if mode == "default" {
			return nil
		}
		base := map[string]bool{}
		if cur != nil {
			for k, v := range cur {
				base[k] = v
			}
		} else {
			for k, v := range s.mcpDefaultGroups(c) {
				base[k] = v
			}
		}
		for k, v := range normGroups(patch) {
			base[k] = v
		}
		delete(base, "view")
		return base
	}
	switch kind {
	case "tokens":
		mcpTokMu.Lock()
		defer mcpTokMu.Unlock()
		ts := s.mcpTokens()
		for i := range ts {
			if ts[i].ID == id {
				tg := merge(ts[i].ToolGroups)
				if deny(ts[i].ToolGroups, tg) {
					return nil, errNotVerified
				}
				ts[i].ToolGroups = tg
				return tg, s.store.SetSetting(settingMCPTokens, ts)
			}
		}
	case "oauth-grants":
		oauthMu.Lock()
		defer oauthMu.Unlock()
		d := s.oauthLoad()
		for i := range d.Grants {
			if d.Grants[i].ID == id {
				tg := merge(d.Grants[i].ToolGroups)
				if deny(d.Grants[i].ToolGroups, tg) {
					return nil, errNotVerified
				}
				d.Grants[i].ToolGroups = tg
				return tg, s.oauthSave(d)
			}
		}
	}
	return nil, errNoCred
}

var mcpTokMu, mcpSetMu sync.Mutex

// ---------- 调用记录 ----------

var mcpDDL = []string{
	`CREATE TABLE IF NOT EXISTS mcp_records(id INTEGER PRIMARY KEY AUTOINCREMENT, cred TEXT NOT NULL, at INTEGER NOT NULL,
		tool TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '', sid TEXT NOT NULL DEFAULT '', server TEXT NOT NULL DEFAULT '',
		ok INTEGER NOT NULL DEFAULT 0, denied INTEGER NOT NULL DEFAULT 0, ip TEXT NOT NULL DEFAULT '')`,
	`CREATE INDEX IF NOT EXISTS mcp_records_cred ON mcp_records(cred, at)`,
}

func init() { store.RegisterSchema(mcpDDL...) }

func (s *Server) mcpInitDB() {
	for _, q := range mcpDDL {
		_, _ = s.store.DB.Exec(q)
	}
}

func (s *Server) mcpRecord(mc *mcpCaller, tool, title, detail, sid string, ok, denied bool) {
	if mc == nil {
		return
	}
	name := ""
	if sid != "" {
		if v, err := s.store.Server(sid); err == nil {
			name = v.Name
		}
	}
	now := time.Now().UnixMilli()
	_, _ = s.store.DB.Exec(`INSERT INTO mcp_records(cred,at,tool,title,detail,sid,server,ok,denied,ip) VALUES(?,?,?,?,?,?,?,?,?,?)`,
		mc.CredKey, now, tool, title, cutUTF8(detail, 500), sid, name, ok, denied, mc.IP)
	_, _ = s.store.DB.Exec(`DELETE FROM mcp_records WHERE at<?`, now-30*86400000)
	_, _ = s.store.DB.Exec(`DELETE FROM mcp_records WHERE cred=? AND id NOT IN (SELECT id FROM mcp_records WHERE cred=? ORDER BY id DESC LIMIT 200)`, mc.CredKey, mc.CredKey)
}

func (s *Server) mcpRecords(cred, sid string, limit int) []any {
	q := `SELECT at,tool,title,detail,sid,server,ok,denied,ip FROM mcp_records WHERE cred=?`
	args := []any{cred}
	if sid != "" {
		q += ` AND sid=?`
		args = append(args, sid)
	}
	rows, err := s.store.DB.Query(q+` ORDER BY id DESC LIMIT ?`, append(args, limit)...)
	out := []any{}
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var at int64
		var tool, title, detail, rsid, server, ip string
		var ok, denied bool
		if rows.Scan(&at, &tool, &title, &detail, &rsid, &server, &ok, &denied, &ip) == nil {
			out = append(out, map[string]any{"at": at, "tool": tool, "toolTitle": title, "detail": detail, "sid": nilIfEmpty(rsid),
				"serverName": nilIfEmpty(server), "ok": ok, "denied": denied, "ip": ip})
		}
	}
	return out
}

// ---------- 新网段 ----------

const settingMCPNets = "mcp.networks"

func netPrefix(ip string) string {
	p := net.ParseIP(ip)
	if p == nil {
		return ip
	}
	if v4 := p.To4(); v4 != nil {
		return fmt.Sprintf("%d.%d.%d.0/24", v4[0], v4[1], v4[2])
	}
	return (&net.IPNet{IP: p.Mask(net.CIDRMask(48, 128)), Mask: net.CIDRMask(48, 128)}).String()
}

var mcpNetMu sync.Mutex

// mcpSeenNetwork 记下凭据使用的网段；凭据已有别的网段、这次来自没见过的网段时发"登录与安全"通知。
func (s *Server) mcpSeenNetwork(cred, name, ip string) {
	if ip == "" {
		return
	}
	pre := netPrefix(ip)
	mcpNetMu.Lock()
	m := map[string]map[string]int64{}
	_, _ = s.store.GetSetting(settingMCPNets, &m)
	nets := m[cred]
	if nets == nil {
		nets = map[string]int64{}
		m[cred] = nets
	}
	_, seen := nets[pre]
	isNew := !seen && len(nets) > 0
	if !seen {
		nets[pre] = time.Now().UnixMilli()
		_ = s.store.SetSetting(settingMCPNets, m)
	}
	mcpNetMu.Unlock()
	if isNew {
		s.securityEvent("mcpTokenNewNetwork", "远程 MCP 凭据从新网段使用", fmt.Sprintf("「%s」从新网段 %s（%s）调用了远程 MCP。不是你本人操作的话，请立即在「安全与访问 → 远程操作」撤销。", name, pre, ip))
		s.audit(nil, "mcp_new_network", map[string]any{"credential": name, "ip": ip, "network": pre})
	}
}

// mcpNewNetwork 列表里的"新网段"标记：最近使用的网段是 7 天内第一次出现、且凭据之前用过别的网段。
func (s *Server) mcpNewNetwork(cred, lastIP string) bool {
	if lastIP == "" {
		return false
	}
	m := map[string]map[string]int64{}
	_, _ = s.store.GetSetting(settingMCPNets, &m)
	nets := m[cred]
	first, okF := nets[netPrefix(lastIP)]
	return okF && len(nets) > 1 && first > time.Now().Add(-7*24*time.Hour).UnixMilli()
}

func (s *Server) mcpDropNetworks(cred string) {
	mcpNetMu.Lock()
	defer mcpNetMu.Unlock()
	m := map[string]map[string]int64{}
	_, _ = s.store.GetSetting(settingMCPNets, &m)
	if _, okC := m[cred]; okC {
		delete(m, cred)
		_ = s.store.SetSetting(settingMCPNets, m)
	}
}

// ---------- 在节点上执行 ----------

var errNoExecPath = errors.New("这台节点没有保存 SSH 认证，也没有允许面板运行脚本：在服务器编辑页保存 SSH，或在节点上执行 sudo nlxa exec on")

// nodeExec 在节点上执行一段脚本：有 SSH 认证（含安全输入提供的）走 SSH，否则在允许运行脚本时经探针执行。
// 返回结果和走的通道；超时、取消时的错误同 sshScript。
func (s *Server) nodeExec(ctx context.Context, cred string, v *store.Server, script string, to time.Duration, maxOut int) (protocol.ExecResult, string, error) {
	none := protocol.ExecResult{ExitCode: -1}
	if s.misc().WebSSHOff {
		return none, "", errors.New("需先在「安全与访问 → 远程操作」开启「网页终端与命令执行」")
	}
	au, okA := s.savedAuth(v)
	if !okA {
		au.wipe()
		au, okA = s.secureSSHAuth(cred, v)
	}
	if okA {
		defer au.wipe()
		res, err := s.sshScript(ctx, v.SID, au, script, to, maxOut)
		return res, "ssh", err
	}
	state, _ := s.execStateOf(v)
	if state == "on" && s.agent(v.SID) != nil && hasFeature(v, protocol.FeatureExec) {
		sec := int(to / time.Second)
		if sec < 1 {
			sec = 1
		}
		res, err := s.agentExec(ctx, v.SID, script, sec, maxOut)
		return res, "agent", err
	}
	if state == "on" && s.agent(v.SID) == nil {
		return none, "", errors.New("节点不在线，且没有保存 SSH 认证")
	}
	return none, "", errNoExecPath
}

// ---------- 安全输入 ----------

type secureEntry struct {
	ID        string
	Cred      string
	Purpose   string
	Kind      string // password / private_key / secret
	SID       string
	Value     string
	Pass      string // 私钥自己的口令
	Filled    bool
	Saved     bool // 已加密保存到面板（作为节点 SSH 认证）
	CreatedAt time.Time
	Expires   time.Time
}

var (
	secureMu  sync.Mutex
	secureMap = map[string]*secureEntry{}
)

func secureGC() {
	now := time.Now()
	for k, e := range secureMap {
		if now.After(e.Expires) {
			e.Value, e.Pass = "", ""
			delete(secureMap, k)
		}
	}
}

func securePlaceholder(id string) string { return "{{secure:" + id + "}}" }

// secureApply 把命令里的代号换成（加了引号的）真实值；返回替换后的命令和用到的值（用于遮回输出）。
func (s *Server) secureApply(cred, cmd string) (string, map[string]string, error) {
	used := map[string]string{}
	secureMu.Lock()
	defer secureMu.Unlock()
	secureGC()
	var b strings.Builder
	for {
		i := strings.Index(cmd, "{{secure:")
		if i < 0 {
			break
		}
		j := strings.Index(cmd[i:], "}}")
		if j < 0 {
			break
		}
		id := cmd[i+9 : i+j]
		e := secureMap[id]
		if e == nil || e.Cred != cred {
			return "", nil, errors.New("安全输入代号 " + id + " 不存在或已过期")
		}
		if !e.Filled {
			return "", nil, errors.New("安全输入 " + id + " 还没在浏览器里填写")
		}
		if e.Saved && e.Value == "" {
			return "", nil, errors.New("安全输入 " + id + " 已保存为节点的 SSH 认证，执行命令时会自动使用，不需要放进命令")
		}
		used[securePlaceholder(id)] = e.Value
		b.WriteString(cmd[:i] + shQuote(e.Value))
		cmd = cmd[i+j+2:]
	}
	return b.String() + cmd, used, nil
}

func secureMask(out string, used map[string]string) string {
	for ph, v := range used {
		if v != "" {
			out = strings.ReplaceAll(out, v, ph)
		}
	}
	return out
}

// secureSSHAuth 安全输入里为这台节点填的 SSH 密码 / 私钥（只在内存，没保存到面板），只给发起安全输入的那个客户端用。
func (s *Server) secureSSHAuth(cred string, v *store.Server) (sshAuth, bool) {
	a := sshTarget(v)
	secureMu.Lock()
	defer secureMu.Unlock()
	secureGC()
	var best *secureEntry
	for _, e := range secureMap {
		if e.Cred == cred && e.SID == v.SID && e.Filled && e.Value != "" && (e.Kind == "password" || e.Kind == "private_key") {
			if best == nil || e.CreatedAt.After(best.CreatedAt) {
				best = e
			}
		}
	}
	if best == nil {
		return a, false
	}
	if best.Kind == "password" {
		a.Password = best.Value
	} else {
		a.PrivateKey, a.Passphrase = best.Value, best.Pass
	}
	return a, a.hasSecret()
}

func (s *Server) secureRoutes(m *http.ServeMux) {
	page := func(w http.ResponseWriter, status int, body string) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "same-origin") // 同授权页：no-referrer 时表单提交会被当成跨站
		w.WriteHeader(status)
		_, _ = fmt.Fprintf(w, `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>安全输入</title>
<style>body{font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;background:#f5f6f8;color:#1f2329;margin:0;padding:40px 16px}
.box{max-width:460px;margin:0 auto;background:#fff;border-radius:12px;padding:28px;box-shadow:0 2px 12px rgba(0,0,0,.06)}h1{font-size:20px;margin:0 0 12px}
p{color:#646a73;line-height:1.6;font-size:14px}textarea,input[type=password]{width:100%%;box-sizing:border-box;padding:10px;border:1px solid #d0d3d6;border-radius:8px;font:14px ui-monospace,monospace}
textarea{height:160px}button{margin-top:16px;width:100%%;padding:11px;border:0;border-radius:8px;background:#3370ff;color:#fff;font-size:15px;cursor:pointer}
label.ck{display:flex;gap:8px;align-items:center;margin-top:12px;font-size:14px;color:#1f2329}.tag{display:inline-block;background:#eef3ff;color:#3370ff;border-radius:6px;padding:2px 8px;font-size:12px}
@media(prefers-color-scheme:dark){body{background:#141518;color:#e6e7e9}.box{background:#1e1f23}p{color:#9a9ca3}textarea,input{background:#141518;color:#e6e7e9;border-color:#3a3b40}}</style></head><body><div class="box">%s</div></body></html>`, body)
	}
	get := func(r *http.Request) (*secureEntry, bool) {
		secureMu.Lock()
		defer secureMu.Unlock()
		secureGC()
		e := secureMap[r.PathValue("id")]
		if e == nil {
			return nil, false
		}
		x := *e // 复制一份，锁外读
		return &x, true
	}
	m.HandleFunc("GET /secure-input/{id}", func(w http.ResponseWriter, r *http.Request) {
		sess := s.currentSession(r)
		if sess == nil || sess.Demo {
			http.Redirect(w, r, "/login?redirect="+url.QueryEscape(r.URL.Path), http.StatusFound)
			return
		}
		e, okE := get(r)
		if !okE {
			page(w, 404, `<h1>链接已失效</h1><p>安全输入链接 30 分钟内有效，请让 AI 重新生成。</p>`)
			return
		}
		if e.Filled {
			page(w, 200, `<h1>已填写</h1><p>这个安全输入已经填过了，可以关闭本页回到 AI 对话。</p>`)
			return
		}
		srv := ""
		if v, err := s.store.Server(e.SID); err == nil {
			srv = `<p>节点：<b>` + html.EscapeString(v.Name) + `</b></p>`
		}
		field := `<input type="password" name="value" autocomplete="off" required autofocus>`
		label := map[string]string{"password": "SSH 密码", "private_key": "SSH 私钥", "secret": "密码 / 密钥"}[e.Kind]
		if e.Kind == "private_key" {
			field = `<textarea name="value" required autofocus spellcheck="false" placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"></textarea>
<p>私钥口令（没设过就留空）</p><input type="password" name="passphrase" autocomplete="off">`
		}
		save := ""
		if e.SID != "" && (e.Kind == "password" || e.Kind == "private_key") {
			save = `<label class="ck"><input type="checkbox" name="save" value="1"> 保存到主控（加密保存为这台节点的 SSH 认证；不勾选则只存在内存，最长 2 小时）</label>`
		}
		page(w, 200, `<h1>安全输入 <span class="tag">`+html.EscapeString(label)+`</span></h1><p>用途：`+html.EscapeString(e.Purpose)+`</p>`+srv+
			`<p>这里填的内容不会发给 AI。AI 只拿到代号 <code>`+securePlaceholder(e.ID)+`</code>，执行时由面板在内存里替换，输出里会再遮回代号。</p>
<form method="post"><input type="hidden" name="csrf" value="`+sess.CSRF+`">`+field+save+`<button type="submit">提交</button></form>`)
	})
	m.HandleFunc("POST /secure-input/{id}", func(w http.ResponseWriter, r *http.Request) {
		r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
		sess := s.currentSession(r)
		if sess == nil || sess.Demo || !sameOrigin(r) || r.FormValue("csrf") != sess.CSRF {
			page(w, 403, `<h1>请求无效</h1><p>请重新打开链接再提交。</p>`)
			return
		}
		val := r.FormValue("value")
		if strings.TrimSpace(val) == "" {
			page(w, 400, `<h1>内容为空</h1><p>请返回重新填写。</p>`)
			return
		}
		secureMu.Lock()
		secureGC()
		e := secureMap[r.PathValue("id")]
		if e == nil || e.Filled {
			secureMu.Unlock()
			page(w, 404, `<h1>链接已失效或已填写</h1>`)
			return
		}
		pass := ""
		if e.Kind == "private_key" {
			val, pass = strings.TrimSpace(strings.ReplaceAll(val, "\r\n", "\n"))+"\n", r.FormValue("passphrase") // 浏览器提交的换行是 \r\n，OpenSSH 不认
			if err := checkKey(val, pass); err != nil {                                                          // 现在就检查，免得 AI 连接时才发现用不了
				secureMu.Unlock()
				page(w, 400, `<h1>私钥用不了</h1><p>`+html.EscapeString(err.Error())+`</p><p><a href="">重新填写</a></p>`)
				return
			}
		}
		e.Filled, e.Expires, e.Value, e.Pass = true, time.Now().Add(2*time.Hour), val, pass
		saveIt := r.FormValue("save") == "1" && e.SID != "" && (e.Kind == "password" || e.Kind == "private_key")
		sid, kind := e.SID, e.Kind
		secureMu.Unlock()
		note := ""
		if saveIt {
			v, err := s.store.Server(sid)
			if err == nil {
				f := map[string]any{"password": val}
				if kind == "private_key" {
					f = map[string]any{"privateKey": val, "passphrase": pass}
				}
				err = s.saveCredFromForm(v, f)
			}
			if err == nil {
				secureMu.Lock()
				e.Saved, e.Value, e.Pass = true, "", "" // 已加密存库，内存里不再留
				secureMu.Unlock()
				note = `<p>已加密保存为这台节点的 SSH 认证。</p>`
			} else {
				saveIt = false
				note = `<p><b>没有保存到主控：` + html.EscapeString(err.Error()) + `</b>。这次填的只放在内存里，最长 2 小时。</p>`
			}
		}
		s.audit(r, "mcp_secure_input_filled", map[string]any{"id": e.ID, "kind": kind, "sid": sid, "saved": saveIt})
		page(w, 200, `<h1>已提交</h1>`+note+`<p>可以关闭本页，回到 AI 对话继续。</p>`)
	})
}

// ---------- 命令任务 ----------

type mcpJob struct {
	ID       string
	Cred     string
	SID      string
	Server   string
	Command  string // 用于显示（代号未替换）
	Status   string // queued / running / done / failed / cancelled
	Output   string
	Lost     string // 输出不完整的原因；空 = 完整
	ExitCode int
	Via      string
	Error    string
	Started  time.Time
	Finished time.Time
	cancel   context.CancelFunc
	done     chan struct{}
}

var (
	jobMu   sync.Mutex
	mcpJobs = map[string]*mcpJob{}
	// 并发 / 排队计数
	runAll, waitAll int
	runCred         = map[string]int{}
	waitCred        = map[string]int{}
)

func (j *mcpJob) view(maxBytes, offset int) map[string]any {
	out := j.Output
	if offset > 0 && offset < len(out) {
		out = out[offset:]
	} else if offset >= len(out) && offset > 0 {
		out = ""
	}
	trunc := false
	if len(out) > maxBytes {
		out, trunc = trimRune(out[:maxBytes]), true
	}
	v := map[string]any{"jobId": j.ID, "sid": j.SID, "server": j.Server, "status": j.Status, "output": out, "outputBytes": len(j.Output),
		"startedAt": j.Started.UnixMilli()}
	if trunc {
		v["truncated"], v["nextOffset"] = true, offset+len(out)
	} else if j.Lost != "" {
		v["truncated"], v["note"] = true, j.Lost
	}
	if j.Status == "done" || j.Status == "failed" {
		v["exitCode"], v["via"] = j.ExitCode, j.Via
		v["finishedAt"] = j.Finished.UnixMilli()
	}
	if j.Error != "" {
		v["error"] = j.Error
	}
	return v
}

func jobGC(ttl time.Duration) {
	for k, j := range mcpJobs {
		if !j.Finished.IsZero() && time.Since(j.Finished) > ttl {
			delete(mcpJobs, k)
		}
	}
}

// jobTrim 命令输出都放在内存里：合计超过 32MB 时，从最早结束的命令开始清掉。
func jobTrim(keep *mcpJob) {
	total := 0
	var old []*mcpJob
	for _, j := range mcpJobs {
		total += len(j.Output)
		if j != keep && j.Output != "" {
			old = append(old, j)
		}
	}
	sort.Slice(old, func(a, b int) bool { return old[a].Finished.Before(old[b].Finished) })
	for _, j := range old {
		if total <= 32<<20 {
			return
		}
		total -= len(j.Output)
		j.Output, j.Lost = "", "这条命令的输出已被后来的命令挤掉，需要的话重新执行"
	}
}

// trimRune 去掉末尾被切断的半个字（UTF-8 一个字最多 4 字节）。
func trimRune[T string | []byte](b T) T {
	for i := 1; i < utf8.UTFMax && i <= len(b); i++ {
		if utf8.RuneStart(b[len(b)-i]) {
			if !utf8.FullRuneInString(string(b[len(b)-i:])) {
				return b[:len(b)-i]
			}
			break
		}
	}
	return b
}

// slotAcquire 并发 / 排队上限：有空位直接跑；没有就排队（队列满报错）。
func slotAcquire(ctx context.Context, cred string, c mcpSettings) error {
	jobMu.Lock()
	if runAll < c.TerminalConcurrency && runCred[cred] < c.TerminalCredentialConcurrency {
		runAll++
		runCred[cred]++
		jobMu.Unlock()
		return nil
	}
	if waitAll >= c.TerminalQueue || waitCred[cred] >= c.TerminalCredentialQueue {
		jobMu.Unlock()
		return errors.New("命令排队已满，请等前面的命令结束后再试（可在「限额与失效」调整并发和队列）")
	}
	waitAll++
	waitCred[cred]++
	jobMu.Unlock()
	defer func() {
		jobMu.Lock()
		waitAll--
		waitCred[cred]--
		jobMu.Unlock()
	}()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(200 * time.Millisecond):
		}
		jobMu.Lock()
		if runAll < c.TerminalConcurrency && runCred[cred] < c.TerminalCredentialConcurrency {
			runAll++
			runCred[cred]++
			jobMu.Unlock()
			return nil
		}
		jobMu.Unlock()
	}
}

func slotRelease(cred string) {
	jobMu.Lock()
	runAll--
	runCred[cred]--
	jobMu.Unlock()
}

// mcpCancelCred 撤销凭据 / 停用 MCP 时取消它（或全部）正在运行的命令。
func mcpCancelCred(cred string) int {
	jobMu.Lock()
	defer jobMu.Unlock()
	n := 0
	for _, j := range mcpJobs {
		if (cred == "" || j.Cred == cred) && (j.Status == "queued" || j.Status == "running") {
			j.cancel()
			n++
		}
	}
	return n
}

func (s *Server) mcpStartJob(mc *mcpCaller, v *store.Server, display, cmd string, used map[string]string, to time.Duration, c mcpSettings) *mcpJob {
	ctx, cancel := context.WithCancel(context.Background())
	j := &mcpJob{ID: "cmd_" + randHex(8), Cred: mc.CredKey, SID: v.SID, Server: v.Name, Command: display, Status: "queued",
		Started: time.Now(), ExitCode: -1, cancel: cancel, done: make(chan struct{})}
	jobMu.Lock()
	jobGC(time.Duration(c.ArtifactTtlHours) * time.Hour)
	mcpJobs[j.ID] = j
	jobMu.Unlock()
	go func() {
		defer close(j.done)
		defer cancel()
		fin := func(status string, res protocol.ExecResult, via string, err error) {
			out, code := maskCommandOutput(secureMask(ansiRe.ReplaceAllString(res.Output, ""), used)), res.ExitCode
			jobMu.Lock()
			j.Status, j.Output, j.ExitCode, j.Via, j.Finished = status, out, code, via, time.Now()
			if res.Truncated {
				j.Lost = "输出太长，后面的内容没有保留：请把输出写进文件，再用 read_file 分段读取"
			}
			if err != nil {
				j.Error = secureMask(err.Error(), used)
			}
			jobTrim(j)
			jobMu.Unlock()
			s.mcpRecord(mc, "run_command", "执行命令", display, v.SID, status == "done" && code == 0, false)
			s.audit(nil, "mcp_exec", map[string]any{"via": "mcp", "mcpClient": mc.Name, "sid": v.SID, "server": v.Name,
				"command": cutUTF8(display, 500), "exitCode": code, "ok": status == "done" && code == 0})
		}
		if err := slotAcquire(ctx, mc.CredKey, c); err != nil {
			st := "failed"
			if errors.Is(err, context.Canceled) {
				st, err = "cancelled", errors.New("已取消")
			}
			fin(st, protocol.ExecResult{ExitCode: -1}, "", err)
			return
		}
		defer slotRelease(mc.CredKey)
		jobMu.Lock()
		j.Status = "running"
		jobMu.Unlock()
		// 收集上限比单次返回的大，后面的可以用 offset 接着读
		res, via, err := s.nodeExec(ctx, mc.CredKey, v, cmd, to, min(max(4*c.OutputReadBytes, 1<<20), 16<<20))
		switch {
		case err == nil:
			fin("done", res, via, nil)
		case errors.Is(ctx.Err(), context.Canceled):
			fin("cancelled", res, via, errors.New("已取消"+stopNote(err)))
		case errors.Is(err, context.DeadlineExceeded):
			fin("failed", res, via, fmt.Errorf("命令执行超时（%d 秒）%s", int(to/time.Second), stopNote(err)))
		default:
			fin("failed", res, via, err)
		}
	}()
	return j
}

// ---------- 文件 ----------

const maxFileWrite = 1 << 20

func fileScriptRead(path string, offset, n int) string {
	return fmt.Sprintf(`p=%s
[ -e "$p" ] || { echo "NLX_ERR:文件不存在"; exit 3; }
[ -d "$p" ] && { echo "NLX_ERR:这是一个目录，请用 list_files"; exit 3; }
[ -r "$p" ] || { echo "NLX_ERR:没有读取权限"; exit 3; }
echo "NLX_SIZE:$(wc -c < "$p")"
tail -c +%d "$p" 2>/dev/null | head -c %d | base64 | tr -d '\n'
echo`, shQuote(path), offset+1, n)
}

// fileScriptWrite 覆盖前先备份。备份名 = 路径（/ 换成 _，原有的 _ 写成 %5F，免得两个文件撞名）+ 14 位时间；
// 清理只认这个文件自己的备份，按名字里的时间排（cp -p 会保留原文件的修改时间，不能拿它排）。
func fileScriptWrite(path, b64 string, appendMode bool) string {
	op, old := ">", `[ -f "$p" ]`
	if appendMode { // 追加不会丢掉原内容；分段上传大文件时每段都备份，反而会把真正的原文件挤掉
		op, old = ">>", "false"
	}
	return fmt.Sprintf(`set -e
p=%s
d=$(dirname "$p")
[ -d "$p" ] && { echo "NLX_ERR:这是一个目录"; exit 3; }
if %s; then
  bd="${HOME:-/root}/.nodelux/file-backups"; mkdir -p "$bd"; chmod 700 "$(dirname "$bd")" "$bd" 2>/dev/null || true
  key=$(printf '%%s' "$p" | sed 's/_/%%5F/g; s#/#_#g')
  b="$bd/$key.$(date +%%Y%%m%%d%%H%%M%%S)"
  while [ -e "$b" ]; do sleep 1; b="$bd/$key.$(date +%%Y%%m%%d%%H%%M%%S)"; done
  cp -p "$p" "$b"
  n=[0-9][0-9]; ls -1r "$bd/$key".$n$n$n$n$n$n$n 2>/dev/null | tail -n +4 | while read -r old; do rm -f "$old"; done
  echo "NLX_BACKUP:$b"
fi
mkdir -p "$d"
printf '%%s' %s | base64 -d %s "$p"
echo "NLX_SIZE:$(wc -c < "$p")"`, shQuote(path), old, shQuote(b64), op)
}

const maxListItems = 1000

func fileScriptList(path string) string {
	return fmt.Sprintf(`p=%s
[ -d "$p" ] || { echo "NLX_ERR:目录不存在"; exit 3; }
[ -r "$p" ] && cd "$p" 2>/dev/null || { echo "NLX_ERR:没有权限查看这个目录"; exit 3; }
for f in .* *; do [ "$f" = . ] || [ "$f" = .. ] || [ ! -e "$f" ] && [ ! -L "$f" ] && continue
  if [ -L "$f" ]; then t=l; elif [ -d "$f" ]; then t=d; else t=f; fi
  printf '%%s\t%%s\t%%s\t%%s\n' "$t" "$(stat -c %%s "$f" 2>/dev/null || echo 0)" "$(stat -c %%Y "$f" 2>/dev/null || echo 0)" "$f"
done | head -n %d`, shQuote(path), maxListItems+1) // 多取一条，用来判断有没有列全
}

func scanMarker(out, key string) (string, bool) {
	for _, ln := range strings.Split(out, "\n") {
		if v, okV := strings.CutPrefix(strings.TrimSpace(ln), key); okV {
			return v, true
		}
	}
	return "", false
}

func validNodePath(p string) bool {
	return strings.HasPrefix(p, "/") && len(p) <= 1024 && !strings.ContainsAny(p, "\x00\n")
}

// mcpBilling 账单汇总，数字和控制台首页的花费是同一份。账单页的原始数据带着每台节点的实时状态，节点一多 AI 就装不下，所以不用它。
func mcpBilling(code int, raw map[string]any) (any, error) {
	res, err := apiResult(code, raw)
	if err != nil {
		return nil, err
	}
	d, now := mm(mm(res)["data"]), time.Now().Unix()
	yuan := func(cents any) any {
		if f, okF := cents.(float64); okF {
			return f / 100
		}
		return nil
	}
	totals, nodes, soon := []any{}, []any{}, []map[string]any{}
	buckets, _ := d["currencyBuckets"].([]any)
	for _, x := range buckets {
		b := mm(x)
		totals = append(totals, map[string]any{"currency": b["currency"], "perMonth": yuan(b["monthlyDueCents"]), "perYear": yuan(b["annualizedCents"]), "due30Days": yuan(b["next30dExpiringCents"])})
	}
	rows, _ := d["nodes"].([]any)
	for _, x := range rows {
		n := mm(x)
		row := map[string]any{"sid": n["sid"], "name": n["name"]}
		if p := yuan(n["totalFeeCents"]); p != nil {
			row["price"], row["currency"], row["cycle"] = p, n["currency"], n["cycle"]
			if n["cycle"] == "custom" {
				row["periodDays"] = n["periodDays"]
			}
		}
		if exp := int64(fnum(n["expireTime"], 0)); exp > 0 {
			row["expireDays"] = daysLeft(exp, now)
			if exp <= now+30*86400 {
				soon = append(soon, row)
			}
		}
		nodes = append(nodes, row)
	}
	sort.SliceStable(soon, func(i, j int) bool { return soon[i]["expireDays"].(int) < soon[j]["expireDays"].(int) })
	q := mm(d["quality"])
	return map[string]any{"totals": totals, "expiring": soon, "nodes": nodes, "missingPrice": q["missingPrice"], "missingExpire": q["missingExpire"],
		"note": "perMonth / perYear 按付款周期折算，一次性付款不算；due30Days 是未来 30 天要续费的钱，含过期不久还没续的；expireDays 负数 = 已过期"}, nil
}

// mcpPluginList 插件列表里 AI 用得上的几项；界面用的图标、宣传文字、权限说明不带
func mcpPluginList(code int, raw map[string]any) (any, error) {
	res, err := apiResult(code, raw)
	if err != nil {
		return nil, err
	}
	rows, _ := res.(map[string]any)["data"].([]any)
	out := []any{}
	for _, x := range rows {
		out = append(out, only(mm(x), "id", "name", "description", "enabled", "state", "version", "official", "error"))
	}
	return map[string]any{"plugins": out}, nil
}

// ---------- 工具定义 ----------

var mcpToolGroup = map[string]string{
	"status": "view", "servers": "view", "server": "view", "alerts": "view", "groups": "view",
	"load_ranking": "view", "disk_forecast": "view", "idle_servers": "view", "list_discoveries": "view",
	"alert_rules": "view", "list_scheduled_tasks": "view", "billing_summary": "view", "list_plugins": "view",
	"run_command": "terminal", "command_output": "terminal", "cancel_command": "terminal", "secure_input": "terminal", "secure_input_status": "terminal",
	"list_files": "files", "read_file": "files", "write_file": "files",
	"update_server": "nodes", "approve_discovery": "nodes", "reject_discovery": "nodes", "upgrade_agents": "nodes", "create_group": "nodes",
	"delete_server":  "node_delete",
	"set_alert_rule": "monitor", "test_alert_rule": "monitor", "network_diagnose": "monitor", "diagnose_result": "monitor", "unlock_check": "monitor",
	"run_scheduled_task": "schedule", "set_scheduled_task": "schedule",
	"renew_server": "billing", "set_plugin": "billing",
}

var mcpToolTitle = map[string]string{}

// mcpExtraTools 启动时建一次，之后只读：以前每次列工具都写 mcpToolTitle，两个客户端同时列会让面板崩溃
var mcpExtraTools = mcpExtraToolDefs()

func mcpExtraToolDefs() []any {
	obj := func(props map[string]any, req ...string) map[string]any {
		o := map[string]any{"type": "object", "properties": props, "additionalProperties": false}
		if len(req) > 0 {
			o["required"] = req
		}
		return o
	}
	str := func(d string) map[string]any { return map[string]any{"type": "string", "description": d} }
	oneOf := func(d string, opts ...string) map[string]any {
		return map[string]any{"type": "string", "enum": opts, "description": d}
	}
	num := func(d string, lo int) map[string]any {
		return map[string]any{"type": "integer", "minimum": lo, "description": d}
	}
	sw := func(d string) map[string]any { return map[string]any{"type": "boolean", "description": d} }
	ro := map[string]any{"readOnlyHint": true, "openWorldHint": false}
	wr := map[string]any{"readOnlyHint": false, "destructiveHint": false, "openWorldHint": false}
	out := map[string]any{"readOnlyHint": false, "destructiveHint": false, "openWorldHint": true} // 会连到外面，但不改东西
	dz := map[string]any{"readOnlyHint": false, "destructiveHint": true, "openWorldHint": false}
	ex := map[string]any{"readOnlyHint": false, "destructiveHint": true, "openWorldHint": true} // 能对节点做任何事
	t := func(name, title, desc string, ann map[string]any, schema map[string]any) map[string]any {
		mcpToolTitle[name] = title
		return map[string]any{"name": name, "title": title, "description": desc, "annotations": ann, "inputSchema": schema}
	}
	sids := map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "maxItems": 20, "description": "多台节点 ID（并行执行）"}
	return []any{
		t("load_ranking", "负载排行", "按 CPU / 内存 / 硬盘 / 网速给在线节点排序。", ro, obj(map[string]any{
			"by":    oneOf("默认 cpu", "cpu", "memory", "disk", "netIn", "netOut"),
			"limit": map[string]any{"type": "integer", "minimum": 1, "maximum": 100, "description": "返回前几台，默认 10"}})),
		t("disk_forecast", "硬盘写满预测", "按最近 7 天硬盘使用趋势估算各挂载点多少天写满。", ro, obj(map[string]any{})),
		t("idle_servers", "疑似闲置节点", "近 30 天 CPU 和流量都很低的节点，附月费和到期提醒。", ro, obj(map[string]any{})),
		t("list_discoveries", "自动发现待审核", "列出自动发现里等待审核的节点。", ro, obj(map[string]any{})),
		t("alert_rules", "告警规则", "列出告警规则及启用状态。", ro, obj(map[string]any{})),
		t("list_scheduled_tasks", "定时任务", "列出定时任务、上次执行结果和下次执行时间。传 id 再看这个任务的脚本正文和最近一次输出（需要「执行命令」权限）。", ro, obj(map[string]any{"id": str("任务 ID，可不填")})),
		t("billing_summary", "账单汇总", "按币种汇总每月、每年的花费和未来 30 天要续费的钱，列出每台节点的价格和到期天数，以及已过期和 30 天内到期的节点。", ro, obj(map[string]any{})),
		t("list_plugins", "插件", "列出插件及启用状态。", ro, obj(map[string]any{})),

		t("run_command", "执行命令", "在单台（sid）或多台（sids，并行）节点上执行非交互 shell 命令。前台最多等 30 秒，没跑完会转后台并返回 jobId，用 command_output 查询输出，不要重复提交。"+
			"需要密码时先用 secure_input 让管理员在浏览器里填写，再把返回的代号（如 {{secure:xxxx}}）写进命令，面板会替换成加了引号的真实值，输出里会遮回代号。", ex,
			obj(map[string]any{"sid": str("节点 ID"), "sids": sids, "command": str("要执行的命令（bash，非交互）"),
				"timeoutMs": map[string]any{"type": "integer", "minimum": 1000, "maximum": 3600000, "description": "单条命令超时（毫秒），默认取面板设置"}}, "command")),
		t("command_output", "查看命令输出", "按 jobId 查询后台命令的状态和输出；输出太长时用 offset 分段读取。", ro,
			obj(map[string]any{"jobId": str("run_command 返回的 jobId"), "offset": num("从输出的第几个字节开始，填上次返回的 nextOffset 接着读", 0)}, "jobId")),
		t("cancel_command", "取消命令", "取消排队中或正在运行的命令。", wr, obj(map[string]any{"jobId": str("run_command 返回的 jobId")}, "jobId")),
		t("secure_input", "安全输入", "需要 SSH 密码、私钥或其他密码时调用：返回一个链接（30 分钟有效）让管理员在浏览器里填写，AI 只拿到代号。"+
			"kind=password/private_key 并带 sid 时，填写后这台节点执行命令会自动用它做 SSH 认证（管理员可选择加密保存到面板）。", wr,
			obj(map[string]any{"purpose": str("用途，会显示给管理员"), "kind": oneOf("password 密码 / private_key 私钥 / secret 其他要保密的内容", "password", "private_key", "secret"),
				"sid": str("用作这台节点的 SSH 认证时填写")}, "purpose", "kind")),
		t("secure_input_status", "安全输入状态", "查询安全输入是否已经填写。", ro, obj(map[string]any{"id": str("secure_input 返回的 id")}, "id")),

		t("list_files", "列目录", "列出节点上某个目录的文件（类型 f/d/l、大小、修改时间）。", ro, obj(map[string]any{"sid": str("节点 ID"), "path": str("绝对路径")}, "sid", "path")),
		t("read_file", "读取文件", "读取节点上的文件。文本直接返回；二进制（或 encoding=base64，即下载）返回 base64。大文件用 offset / maxBytes 分段。", ro,
			obj(map[string]any{"sid": str("节点 ID"), "path": str("绝对路径"),
				"offset":   num("从第几个字节开始，默认 0；接着读填上次返回的 nextOffset", 0),
				"maxBytes": map[string]any{"type": "integer", "minimum": 1, "maximum": 1048576, "description": "这次最多读多少字节，默认 262144"},
				"encoding": oneOf("默认 auto：文本直接返回，二进制返回 base64；填 base64 一律返回 base64", "auto", "base64")}, "sid", "path")),
		t("write_file", "写入文件", "写入（或 append 追加）节点上的文件，最大 1MB；encoding=base64 用于上传二进制。覆盖前自动备份到节点的 ~/.nodelux/file-backups/（每个文件留最近 3 份，追加不备份）。", ex,
			obj(map[string]any{"sid": str("节点 ID"), "path": str("绝对路径"), "content": str("文件内容；写 JSON 时先转成文本，要清空文件就传空字符串"),
				"encoding": oneOf("content 是普通文本还是 base64，默认 text", "text", "base64"),
				"append":   sw("true = 追加到文件末尾，默认 false 覆盖整个文件")}, "sid", "path", "content")),

		t("update_server", "修改节点", "修改节点名称、可见性、分组、到期时间、流量上限。只传要改的字段。", wr, obj(map[string]any{"sid": str("节点 ID"), "name": str("新名称"),
			"visibility":        oneOf("public 所有人可见 / private 只有管理员可见 / disabled 停用", "public", "private", "disabled"),
			"groupIds":          map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "分组 ID（groups 返回的 id），会替换掉原来的全部分组"},
			"expireAt":          map[string]any{"type": "integer", "description": "到期时间，Unix 秒；0 = 不设到期"},
			"trafficLimitBytes": map[string]any{"type": "integer", "minimum": 0, "description": "每月流量上限（字节），0 = 不限"}}, "sid")),
		t("approve_discovery", "批准自动发现", "批准自动发现里等待审核的节点。", wr, obj(map[string]any{"sid": str("节点 ID")}, "sid")),
		t("reject_discovery", "拒绝自动发现", "拒绝自动发现里等待审核的节点，并从面板移除（想再接入要重新安装探针）。", dz, obj(map[string]any{"sid": str("节点 ID")}, "sid")),
		t("upgrade_agents", "升级探针", "让节点的探针升级到面板自带的最新版本，多台同时进行。45 秒内没完成的返回 running，面板在后台继续；过一会儿用同样的 sids 再调用一次就能看到结果，不会重复升级。", wr, obj(map[string]any{"sids": sids}, "sids")),
		t("create_group", "新建分组", "新建节点分组。", wr, obj(map[string]any{"name": str("分组名称")}, "name")),
		t("delete_server", "删除节点", "删除节点，监控历史随之删除且无法恢复（服务器本身和上面的 Agent 不受影响）。", dz, obj(map[string]any{"sid": str("节点 ID")}, "sid")),

		t("set_alert_rule", "启停告警规则", "启用或停用告警规则。", wr, obj(map[string]any{"id": str("规则 ID（alert_rules 返回的 id）"), "enabled": sw("true 启用 / false 停用")}, "id", "enabled")),
		t("test_alert_rule", "测试告警规则", "按规则配置的渠道发一条测试通知。", out, obj(map[string]any{"id": str("规则 ID（alert_rules 返回的 id）")}, "id")),
		t("network_diagnose", "网络诊断", "从节点发起路由追踪（mtr）或 TCPing，返回 taskId，用 diagnose_result 查结果。", out, obj(map[string]any{"sid": str("节点 ID"),
			"type": oneOf("mtr 路由追踪 / tcping 测端口通不通", "mtr", "tcping"), "target": str("域名或 IP"),
			"port": map[string]any{"type": "integer", "minimum": 1, "maximum": 65535, "description": "tcping 测的端口，默认 443"}}, "sid", "type", "target")),
		t("diagnose_result", "诊断结果", "查询网络诊断任务的结果。", ro, obj(map[string]any{"sid": str("节点 ID"), "taskId": str("network_diagnose 返回的 taskId")}, "sid", "taskId")),
		t("unlock_check", "流媒体解锁检测", "在节点上立即跑一次流媒体解锁检测。这里只提交，结果在面板的节点详情「IP 信息」里看。", out, obj(map[string]any{"sid": str("节点 ID")}, "sid")),

		t("run_scheduled_task", "立即执行定时任务", "立即执行一次定时任务（节点脚本任务会在节点上运行它的脚本，内容用 list_scheduled_tasks 带 id 查看）。", ex, obj(map[string]any{"id": str("任务 ID（list_scheduled_tasks 返回的 id）")}, "id")),
		t("set_scheduled_task", "启停定时任务", "启用或停用定时任务。", wr, obj(map[string]any{"id": str("任务 ID（list_scheduled_tasks 返回的 id）"), "enabled": sw("true 启用 / false 停用")}, "id", "enabled")),
		t("renew_server", "节点续费", "把节点到期时间顺延一个周期。", wr, obj(map[string]any{"sid": str("节点 ID"),
			"period": oneOf("1m 一个月 / 3m 三个月 / 6m 半年 / 1y 一年", "1m", "3m", "6m", "1y")}, "sid", "period")),
		t("set_plugin", "插件开关", "启用或停用插件。", wr, obj(map[string]any{"id": str("插件 ID（list_plugins 返回的 id）"), "enabled": sw("true 启用 / false 停用")}, "id", "enabled")),
	}
}

// mcpToolSchema 自带工具的参数定义，核对客户端传来的参数用
var mcpToolSchema = func() map[string]map[string]any {
	out := map[string]map[string]any{}
	for _, x := range append(mcpToolDefs(), mcpExtraTools...) {
		m := x.(map[string]any)
		b, _ := json.Marshal(m["inputSchema"])
		var sch map[string]any
		_ = json.Unmarshal(b, &sch)
		out[m["name"].(string)] = sch
	}
	return out
}()

// mcpArgError 按工具的参数定义核对，说清楚哪个参数不对、该怎么传；空串表示没问题。
// 参数写错以前会被当成没传，结果看着成功其实没改，或者没筛选就全返回了。
func mcpArgError(name string, a map[string]any) string {
	sch := mcpToolSchema[name]
	props, _ := sch["properties"].(map[string]any)
	for _, k := range slices.Sorted(maps.Keys(a)) {
		p, okP := props[k].(map[string]any)
		if !okP {
			if len(props) == 0 {
				return "这个工具不用传参数，去掉 " + k
			}
			return "没有 " + k + " 这个参数，可以用的有：" + strings.Join(slices.Sorted(maps.Keys(props)), "、")
		}
		if a[k] == nil { // 有的客户端把没填的选项写成 null
			delete(a, k)
			continue
		}
		if en, okE := p["enum"].([]any); okE && !slices.Contains(en, a[k]) {
			opts := []string{}
			for _, x := range en {
				opts = append(opts, fmt.Sprint(x))
			}
			return k + " 只能是 " + strings.Join(opts, " / ")
		}
		if msg := validateValue(p, a[k], k); msg != "" {
			return msg + argHint(p)
		}
	}
	req, _ := sch["required"].([]any)
	for _, x := range req {
		k, _ := x.(string)
		if _, has := a[k]; !has {
			p, _ := props[k].(map[string]any)
			return "缺少参数 " + k + argHint(p)
		}
	}
	return ""
}

func argHint(p map[string]any) string {
	if d, _ := p["description"].(string); d != "" {
		return "（" + d + "）"
	}
	return ""
}

// mcpVisibleTools tools/list：只列出这个凭据有权限的工具。
func (s *Server) mcpVisibleTools(groups map[string]bool) []any {
	all := append(mcpToolDefs(), mcpExtraTools...)
	out := s.mcpPluginTools(groups)
	for _, x := range all {
		m := x.(map[string]any)
		name, _ := m["name"].(string)
		if g := mcpToolGroup[name]; groups[g] {
			out = append(out, m)
		}
	}
	return out
}

func groupTitle(id string) string {
	for _, g := range mcpGroupDefs {
		if g.ID == id {
			return g.Title
		}
	}
	return id
}

func argBool(a map[string]any, k string) (bool, bool) {
	v, okV := a[k].(bool)
	return v, okV
}

func argStrs(a map[string]any, k string) []string {
	arr, _ := a[k].([]any)
	var out []string
	for _, x := range arr {
		if s, okS := x.(string); okS && strings.TrimSpace(s) != "" {
			out = append(out, strings.TrimSpace(s))
		}
	}
	return out
}

// mcpGrantHint 权限没开时去哪里开：全局有默认的，单个客户端也能单独设
const mcpGrantHint = "可在面板「安全与访问 → 远程操作 → 默认工具权限」开启；这个客户端单独设过权限的，在它那一行的「权限」里开。"

// mcpCallOp 有权限检查的工具调用（含查看类以外的全部工具）。
func (s *Server) mcpCallOp(ctx context.Context, mc *mcpCaller, name string, a map[string]any) (any, error) {
	g, known := mcpToolGroup[name]
	if !known {
		if t := s.pluginTool(name); t != nil {
			return s.mcpPluginCall(ctx, mc, *t, a)
		}
		return nil, errUnknownTool
	}
	if !mc.Groups[g] {
		why, how := "「"+groupTitle(g)+"」权限已关闭", mcpGrantHint
		if (g == "terminal" || g == "files") && s.misc().WebSSHOff {
			why, how = "需先在「安全与访问 → 远程操作」开启「网页终端与命令执行」", ""
		}
		if g != "view" {
			s.mcpRecord(mc, name, firstNonEmpty(mcpToolTitle[name], name), why, argStr(a, "sid"), false, true)
		}
		return nil, mcpError("已拦截：" + why + "。" + how)
	}
	if a == nil {
		a = map[string]any{}
	}
	if msg := mcpArgError(name, a); msg != "" {
		return nil, mcpError(msg)
	}
	switch name {
	case "status", "servers", "server", "alerts", "groups":
		return s.mcpCall(name, a)
	}
	c := s.mcpSettings()
	rec := func(sid, detail string, err error) {
		s.mcpRecord(mc, name, firstNonEmpty(mcpToolTitle[name], name), detail, sid, err == nil, false)
	}
	api := func(method, path string, body any) (any, error) {
		return apiResult(s.mcpAPI(ctx, mc, method, path, body))
	}
	// 拼进接口路径的编号一律转义：带 / 或 ? 的编号会指到别的接口，绕过工具权限
	pid := func(k string) string { return url.PathEscape(argStr(a, k)) }
	srv := func(sid string) (*store.Server, error) {
		v, err := s.store.Server(sid)
		if errors.Is(err, store.ErrNotFound) {
			return nil, mcpError("找不到节点 " + sid + "，先用 servers 工具查看节点 ID")
		}
		if err != nil {
			return nil, mcpError(dbDownText)
		}
		return v, nil
	}
	switch name {
	case "load_ranking":
		views, lives, order, err := s.mcpNodes()
		if err != nil {
			return nil, err
		}
		by := firstNonEmpty(argStr(a, "by"), "cpu")
		key := map[string]string{"cpu": "cpuPct", "memory": "memPct", "disk": "diskPct", "netIn": "netInBps", "netOut": "netOutBps"}[by]
		if key == "" {
			return nil, mcpError("by 只能是 cpu / memory / disk / netIn / netOut")
		}
		now := time.Now()
		rows := []map[string]any{}
		for i, v := range views {
			if r := mcpRow(v, order[i], lives[order[i]], now); r["online"] == true {
				rows = append(rows, r)
			}
		}
		num := func(x any) float64 { f, _ := strconv.ParseFloat(fmt.Sprint(x), 64); return f }
		sort.SliceStable(rows, func(i, j int) bool { return num(rows[i][key]) > num(rows[j][key]) })
		if n := argInt(a, "limit", 10, 1, 100); len(rows) > n {
			rows = rows[:n]
		}
		return map[string]any{"by": by, "servers": rows}, nil
	case "disk_forecast":
		return apiResult(s.mcpAPI(ctx, mc, "GET", "/api/admin/v1/dashboard/disk-forecast?pageSize=100", nil))
	case "idle_servers":
		return apiResult(s.mcpAPI(ctx, mc, "GET", "/api/admin/v1/dashboard/idle?pageSize=100", nil))
	case "list_discoveries":
		lack := unread()
		list := s.discoveryList("pending")
		if lack() { // 没读到：不能说成没有待审核的
			return nil, mcpError(dbDownText)
		}
		if !mc.Groups["nodes"] { // 待审核节点的 IP 和名称（默认就是主机名）只给能管理节点的客户端
			for i, v := range list {
				list[i] = map[string]any{"sid": v["sid"], "system": v["system"], "stat": v["stat"], "last_online_time": v["last_online_time"]}
			}
			return map[string]any{"pending": list, "note": "名称、IP 和主机名需要「节点与分组」权限才能看"}, nil
		}
		return map[string]any{"pending": list}, nil
	case "alert_rules":
		return apiResult(s.mcpAPI(ctx, mc, "GET", "/api/admin/v1/notification/alert-rules", nil))
	case "list_scheduled_tasks":
		return s.mcpSchedList(argStr(a, "id"), mc.Groups["terminal"])
	case "billing_summary":
		return mcpBilling(s.mcpAPI(ctx, mc, "GET", "/api/admin/v1/dashboard/cost", nil))
	case "list_plugins":
		return mcpPluginList(s.mcpAPI(ctx, mc, "GET", "/api/admin/plugins/", nil))

	case "run_command":
		cmd := argStr(a, "command")
		if cmd == "" || len(cmd) > 64<<10 {
			return nil, mcpError("命令为空或太长（最多 64KB）")
		}
		targets := argStrs(a, "sids")
		if sid := argStr(a, "sid"); sid != "" {
			targets = append([]string{sid}, targets...)
		}
		if len(targets) == 0 {
			return nil, mcpError("请指定 sid 或 sids")
		}
		if len(targets) > 20 {
			return nil, mcpError("一次最多 20 台")
		}
		real, used, err := s.secureApply(mc.CredKey, cmd)
		if err != nil {
			s.mcpRecord(mc, name, "执行命令", cmd, targets[0], false, false)
			return nil, mcpError(err.Error())
		}
		to := time.Duration(argInt(a, "timeoutMs", c.TerminalDefaultTimeoutMs, 1000, 3600000)) * time.Millisecond
		var nodes []*store.Server // 先全部核对，免得一部分已经执行了却返回失败
		seen := map[string]bool{}
		for _, sid := range targets {
			if seen[sid] {
				continue
			}
			seen[sid] = true
			v, err := srv(sid)
			if err != nil {
				return nil, err
			}
			nodes = append(nodes, v)
		}
		var jobs []*mcpJob
		for _, v := range nodes {
			jobs = append(jobs, s.mcpStartJob(mc, v, cmd, real, used, to, c))
		}
		wctx, stopWait := context.WithTimeout(ctx, 30*time.Second) // 所有节点合计最多等 30 秒
		defer stopWait()
		results := []any{}
		for _, j := range jobs {
			select {
			case <-j.done:
			case <-wctx.Done():
			}
		}
		pending := 0
		for _, j := range jobs {
			jobMu.Lock()
			v := j.view(c.OutputReadBytes, 0)
			jobMu.Unlock()
			if v["status"] == "queued" || v["status"] == "running" {
				pending++
				v["hint"] = "命令超过 30 秒还没结束，已转后台：用 command_output 查询这个 jobId"
			}
			results = append(results, v)
		}
		return map[string]any{"results": results, "running": pending}, nil
	case "command_output":
		jobMu.Lock()
		j := mcpJobs[argStr(a, "jobId")]
		var v map[string]any
		if j != nil && j.Cred == mc.CredKey {
			v = j.view(c.OutputReadBytes, argInt(a, "offset", 0, 0, 1<<30))
		}
		jobMu.Unlock()
		if v == nil {
			return nil, mcpError("找不到这个 jobId（输出保留 " + strconv.Itoa(c.ArtifactTtlHours) + " 小时）")
		}
		return v, nil
	case "cancel_command":
		jobMu.Lock()
		j := mcpJobs[argStr(a, "jobId")]
		okJ := j != nil && j.Cred == mc.CredKey && (j.Status == "queued" || j.Status == "running")
		if okJ {
			j.cancel()
		}
		jobMu.Unlock()
		if !okJ {
			return nil, mcpError("没有可取消的命令（可能已结束）")
		}
		select { // 等命令真的停下，把确认的结果告诉它
		case <-j.done:
		case <-ctx.Done():
		case <-time.After(20 * time.Second):
		}
		jobMu.Lock()
		defer jobMu.Unlock()
		if j.Status == "running" || j.Status == "queued" {
			return map[string]any{"ok": true, "message": "已通知节点停止，还没确认停下：稍后用 command_output 查看"}, nil
		}
		return map[string]any{"ok": j.Status == "cancelled", "status": j.Status, "message": firstNonEmpty(j.Error, "命令在取消之前已经执行完")}, nil
	case "secure_input":
		kind := argStr(a, "kind")
		if kind != "password" && kind != "private_key" && kind != "secret" {
			return nil, mcpError("kind 只能是 password / private_key / secret")
		}
		purpose := cutUTF8(safeText(argStr(a, "purpose")), 200)
		if purpose == "" {
			return nil, mcpError("请写明用途，会显示给管理员")
		}
		sid := argStr(a, "sid")
		if sid != "" {
			if _, err := srv(sid); err != nil {
				return nil, err
			}
		}
		e := &secureEntry{ID: randHex(8), Cred: mc.CredKey, Purpose: purpose, Kind: kind, SID: sid, CreatedAt: time.Now(), Expires: time.Now().Add(30 * time.Minute)}
		secureMu.Lock()
		secureGC()
		n := 0
		for _, x := range secureMap {
			if x.Cred == mc.CredKey {
				n++
			}
		}
		if n >= 20 {
			secureMu.Unlock()
			return nil, mcpError("未完成的安全输入太多，请稍后再试")
		}
		secureMap[e.ID] = e
		secureMu.Unlock()
		url := mc.Origin + "/secure-input/" + e.ID
		s.mcpRecord(mc, name, "安全输入", purpose, sid, true, false)
		hint := "把链接发给管理员，在浏览器里登录面板后填写（30 分钟内有效）。填好后用 secure_input_status 确认，再在命令里使用代号。"
		if sid != "" && kind != "secret" {
			hint = "把链接发给管理员填写（30 分钟内有效）。填好后直接对这台节点用 run_command，面板会自动用它做 SSH 认证，不需要把代号写进命令。"
		}
		return map[string]any{"id": e.ID, "url": url, "placeholder": securePlaceholder(e.ID), "expiresAt": e.Expires.UnixMilli(), "hint": hint}, nil
	case "secure_input_status":
		secureMu.Lock()
		secureGC()
		e := secureMap[argStr(a, "id")]
		var v map[string]any
		if e != nil && e.Cred == mc.CredKey {
			v = map[string]any{"id": e.ID, "filled": e.Filled, "savedToPanel": e.Saved, "placeholder": securePlaceholder(e.ID), "expiresAt": e.Expires.UnixMilli()}
		}
		secureMu.Unlock()
		if v == nil {
			return nil, mcpError("安全输入不存在或已过期")
		}
		return v, nil

	case "list_files", "read_file", "write_file":
		v, err := srv(argStr(a, "sid"))
		if err != nil {
			return nil, err
		}
		path := argStr(a, "path")
		if !validNodePath(path) {
			return nil, mcpError("path 需要是绝对路径")
		}
		var script string
		wantSize := -1 // 写完应有的大小；追加时不核对
		switch name {
		case "list_files":
			script = fileScriptList(path)
		case "read_file":
			script = fileScriptRead(path, argInt(a, "offset", 0, 0, 1<<40), argInt(a, "maxBytes", 256<<10, 1, 1<<20))
		case "write_file":
			content, okC := a["content"].(string)
			if !okC { // 漏传或传成对象时不能当成空内容，否则会把文件清空
				return nil, mcpError("content 必须是字符串：写 JSON 时先转成文本；确实要清空文件就传空字符串")
			}
			raw := []byte(content)
			if argStr(a, "encoding") == "base64" {
				raw, err = base64.StdEncoding.DecodeString(strings.TrimSpace(content))
				if err != nil {
					return nil, mcpError("content 不是有效的 base64")
				}
			}
			if len(raw) > maxFileWrite {
				return nil, mcpError("文件最大 1MB")
			}
			ap, _ := argBool(a, "append")
			script = fileScriptWrite(path, base64.StdEncoding.EncodeToString(raw), ap)
			if !ap {
				wantSize = len(raw)
			}
		}
		cctx, cancel := context.WithTimeout(ctx, 45*time.Second) // 很多客户端一次最多等 60 秒，加上等它停下的时间，要赶在它放弃之前说清楚原因
		defer cancel()
		run, via, err := s.nodeExec(cctx, mc.CredKey, v, script, 40*time.Second, 3<<20)
		out := run.Output
		sz, _ := scanMarker(out, "NLX_SIZE:")
		sz = strings.TrimSpace(sz)
		size, errSz := strconv.Atoi(sz)
		bk, hasBk := scanMarker(out, "NLX_BACKUP:")
		switch {
		case errors.Is(err, context.DeadlineExceeded):
			err = errors.New("操作超时" + stopNote(err))
		case err == nil && run.ExitCode != 0:
			if m, okM := scanMarker(out, "NLX_ERR:"); okM {
				err = errors.New(m)
			} else {
				err = fmt.Errorf("执行失败（退出码 %d）：%s", run.ExitCode, cutUTF8(strings.TrimSpace(out), 300))
			}
		case err == nil && errSz == nil && size < wantSize:
			err = fmt.Errorf("没有写完整：应为 %d 字节，实际 %d 字节，请检查节点磁盘空间", wantSize, size)
		}
		if err != nil && hasBk {
			err = errors.New(err.Error() + "。原文件备份在 " + bk)
		}
		rec(v.SID, path, err) // 文件操作（含读取 / 下载）都记录
		if err != nil {
			return nil, mcpError(err.Error())
		}
		switch name {
		case "list_files":
			items := []any{}
			for _, ln := range strings.Split(strings.TrimSpace(out), "\n") {
				f := strings.SplitN(ln, "\t", 4)
				if len(f) != 4 {
					continue
				}
				size, _ := strconv.ParseInt(f[1], 10, 64)
				mt, _ := strconv.ParseInt(f[2], 10, 64)
				items = append(items, map[string]any{"type": f[0], "size": size, "modifiedAt": mt * 1000, "name": f[3]})
			}
			res := map[string]any{"path": path, "items": items, "via": via}
			if len(items) > maxListItems || run.Truncated {
				items = items[:min(len(items), maxListItems)]
				res["items"], res["truncated"] = items, true
				res["note"] = fmt.Sprintf("文件太多，只列出前 %d 项，没列出的不代表不存在", len(items))
			}
			return res, nil
		case "read_file":
			lines := strings.Split(strings.TrimSpace(out), "\n")
			b64 := strings.TrimSpace(lines[len(lines)-1])
			if strings.HasPrefix(b64, "NLX_SIZE:") {
				b64 = ""
			}
			b64 = b64[:len(b64)/4*4] // 输出到上限被切断时，只取完整的部分，剩下的用 nextOffset 接着读
			raw, errB := base64.StdEncoding.DecodeString(b64)
			if errB != nil {
				return nil, mcpError("读取失败：节点返回的内容不完整，请重试")
			}
			total, off := size, argInt(a, "offset", 0, 0, 1<<40)
			if t := trimRune(raw); argStr(a, "encoding") != "base64" && off+len(raw) < total && len(t) > 0 && utf8.Valid(t) {
				raw = t // 末尾切开的半个字留到下一段
			}
			res := map[string]any{"path": path, "size": total, "offset": off, "bytes": len(raw), "via": via}
			if off+len(raw) < total {
				res["nextOffset"] = off + len(raw)
			}
			if argStr(a, "encoding") != "base64" && utf8.Valid(raw) {
				res["encoding"], res["content"] = "text", string(raw)
			} else {
				res["encoding"], res["content"] = "base64", b64
			}
			return res, nil
		default:
			res := map[string]any{"ok": true, "path": path, "size": sz, "via": via}
			if hasBk {
				res["backup"] = bk
			}
			s.audit(nil, "mcp_file_write", map[string]any{"via": "mcp", "mcpClient": mc.Name, "sid": v.SID, "path": path, "backup": bk})
			return res, nil
		}

	case "update_server":
		v, err := srv(argStr(a, "sid"))
		if err != nil {
			return nil, err
		}
		body := map[string]any{}
		var ch []string
		if n := argStr(a, "name"); n != "" {
			body["name"] = n
			ch = append(ch, "名称")
		}
		if vis := argStr(a, "visibility"); vis != "" {
			st, okS := map[string]int{"public": 1, "private": 2, "disabled": 0}[vis]
			if !okS {
				return nil, mcpError("visibility 只能是 public / private / disabled")
			}
			body["status"] = st
			ch = append(ch, "可见性")
		}
		if gs := argStrs(a, "groupIds"); len(gs) > 0 {
			body["group_ids"] = gs
			ch = append(ch, "分组")
		}
		if x, okX := a["expireAt"].(float64); okX && x >= 0 {
			body["expire_time"] = int64(x)
			ch = append(ch, "到期时间")
		}
		if x, okX := a["trafficLimitBytes"].(float64); okX && x >= 0 {
			body["traffic_limit"] = int64(x)
			ch = append(ch, "流量上限")
		}
		if len(ch) == 0 {
			return nil, mcpError("没有要修改的字段")
		}
		res, err := api("POST", "/admin/servers/"+v.SID+"/edit", body)
		rec(v.SID, "修改"+strings.Join(ch, "、"), err)
		return res, err
	case "approve_discovery", "reject_discovery":
		sid := argStr(a, "sid")
		act := map[string]string{"approve_discovery": "approve", "reject_discovery": "reject"}[name]
		res, err := api("POST", "/admin/autodiscovery/"+act+"/"+url.PathEscape(sid), map[string]any{})
		rec(sid, act, err)
		return res, err
	case "upgrade_agents":
		ids := argStrs(a, "sids")
		if len(ids) == 0 || len(ids) > 20 {
			return nil, mcpError("sids 需要 1–20 台")
		}
		out := make([]any, len(ids))
		var wg sync.WaitGroup
		for i, sid := range ids {
			item := map[string]any{"sid": sid, "ok": false}
			out[i] = item
			wg.Go(func() {
				defer guard(s.log, "升级探针")
				code, raw := s.mcpAPI(ctx, mc, "POST", "/admin/servers/"+url.PathEscape(sid)+"/probe-upgrade", map[string]any{})
				if raw["pending"] == true {
					item["running"], item["note"] = true, "还在升级，过一会儿再调用一次查看结果"
					rec(sid, "升级探针（转后台继续）", nil)
					return
				}
				res, err := apiResult(code, raw)
				rec(sid, "升级探针", err)
				if item["ok"] = err == nil; err != nil {
					item["error"] = err.Error()
				} else {
					item["result"] = res
				}
			})
		}
		wg.Wait()
		return map[string]any{"results": out}, nil
	case "create_group":
		n := argStr(a, "name")
		if n == "" {
			return nil, mcpError("分组名称不能为空")
		}
		res, err := api("POST", "/admin/groups/add", map[string]any{"name": n})
		rec("", "新建分组："+n, err)
		return res, err
	case "delete_server":
		v, err := srv(argStr(a, "sid"))
		if err != nil {
			return nil, err
		}
		res, err := api("POST", "/admin/servers/"+v.SID+"/del", map[string]any{})
		s.mcpRecord(mc, name, "删除节点", "删除节点："+v.Name, "", err == nil, false)
		return res, err
	case "set_alert_rule":
		on, okB := argBool(a, "enabled")
		if !okB {
			return nil, mcpError("enabled 需要 true / false")
		}
		code, raw := s.mcpAPI(ctx, mc, "POST", "/api/admin/v1/notification/alert-rules/"+pid("id")+"/actions/"+map[bool]string{true: "enable", false: "disable"}[on], map[string]any{})
		res, err := apiBrief(code, raw, "id", "name", "enabled")
		rec("", map[bool]string{true: "启用", false: "停用"}[on]+"规则 "+argStr(a, "id"), err)
		return res, err
	case "test_alert_rule":
		res, err := api("POST", "/api/admin/v1/notification/alert-rules/"+pid("id")+"/actions/test", map[string]any{})
		rec("", "测试规则 "+argStr(a, "id"), err)
		return res, err
	case "network_diagnose":
		sid, target := argStr(a, "sid"), argStr(a, "target")
		var res any
		var err error
		switch argStr(a, "type") {
		case "mtr":
			res, err = api("POST", "/api/admin/v1/servers/"+pid("sid")+"/mtr/diagnose", map[string]any{"host": target, "count": 10})
		case "tcping":
			res, err = api("POST", "/api/admin/v1/servers/"+pid("sid")+"/tcping/diagnose", map[string]any{"host": target, "port": argInt(a, "port", 443, 1, 65535), "count": 4, "timeout": 3})
		default:
			return nil, mcpError("type 只能是 mtr / tcping")
		}
		rec(sid, argStr(a, "type")+" "+target, err)
		return res, err
	case "diagnose_result":
		return apiResult(s.mcpAPI(ctx, mc, "GET", "/api/admin/v1/servers/"+pid("sid")+"/manual-diagnosis/tasks/"+pid("taskId"), nil))
	case "unlock_check":
		res, err := api("POST", "/api/admin/streaming-unlock/nodes/"+pid("sid")+"/run", map[string]any{})
		rec(argStr(a, "sid"), "流媒体解锁检测", err)
		return res, err
	case "run_scheduled_task":
		code, raw := s.mcpAPI(ctx, mc, "POST", "/api/admin/scheduled-tasks/"+pid("id")+"/run-now", map[string]any{})
		d := mm(raw["data"])
		if d["job"] != nil {
			d["job"] = only(mm(d["job"]), "id", "taskId", "taskName", "status", "startedAt")
		}
		res, err := apiBrief(code, raw, "jobId", "job")
		rec("", "立即执行任务 "+argStr(a, "id"), err)
		return res, err
	case "set_scheduled_task":
		on, okB := argBool(a, "enabled")
		if !okB {
			return nil, mcpError("enabled 需要 true / false")
		}
		code, raw := s.mcpAPI(ctx, mc, "PATCH", "/api/admin/scheduled-tasks/"+pid("id"), map[string]any{"enabled": on})
		res, err := apiBrief(code, raw, "id", "name", "enabled", "nextRunAt")
		rec("", map[bool]string{true: "启用", false: "停用"}[on]+"任务 "+argStr(a, "id"), err)
		return res, err
	case "renew_server":
		sid := argStr(a, "sid")
		res, err := api("POST", "/api/admin/servers/"+pid("sid")+"/renew", map[string]any{"period": argStr(a, "period")})
		rec(sid, "续费 "+argStr(a, "period"), err)
		return res, err
	case "set_plugin":
		on, okB := argBool(a, "enabled")
		if !okB {
			return nil, mcpError("enabled 需要 true / false")
		}
		code, raw := s.mcpAPI(ctx, mc, "PUT", "/api/admin/plugins/"+pid("id"), map[string]any{"enabled": on})
		res, err := apiBrief(code, raw, "id", "name", "enabled", "state", "version", "error")
		rec("", map[bool]string{true: "启用", false: "停用"}[on]+"插件 "+argStr(a, "id"), err)
		return res, err
	}
	return nil, errUnknownTool
}
