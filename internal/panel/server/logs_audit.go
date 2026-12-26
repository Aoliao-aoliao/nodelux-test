package server

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	"nodelux/internal/panel/logs"
)

// SetLogs 接入运行日志存储（main 里创建）。
func (s *Server) SetLogs(l *logs.Store) { s.logStore = l }

// ---------- 审计日志 ----------

// audit 记一条审计日志。r 可以为 nil（系统内部操作）。没记上只写进运行日志，不耽误这次操作。
func (s *Server) audit(r *http.Request, eventType string, data map[string]any) {
	_ = s.auditErr(r, eventType, data)
}

// unrecorded 查看、导出保存的密码之前先记审计（auditErr），没记上就不给看：已经回了页面，返回 true。msg 写清楚这次没给什么。
// 不然数据库写不进去的那段时间里，谁看过密码事后查不到（「密码被查看」的通知也要先写库，同样发不出去）。
func unrecorded(w http.ResponseWriter, err error, msg string) bool {
	if err == nil {
		return false
	}
	if explain(http.StatusInternalServerError, msg) == msg { // 知道原因（硬盘满了这类）的，fail 会自己补在后面
		msg += "，请稍后再试"
	}
	fail(w, http.StatusInternalServerError, "AUDIT_FAILED", msg)
	return true
}

// auditErr 同 audit，没记上时把错误还回来。
func (s *Server) auditErr(r *http.Request, eventType string, data map[string]any) error {
	if data == nil {
		data = map[string]any{}
	}
	ip, ua := "", ""
	if r != nil {
		ip, ua = clientIP(r), r.UserAgent()
		if mc := mcpCallerOf(r); mc != nil { // 远程 MCP 发起的操作：写明是哪个客户端
			ip, ua = mc.IP, "remote-mcp"
			data["via"], data["mcpClient"] = "mcp", mc.Name
		}
		if _, ok := data["username"]; !ok && s.currentSession(r) != nil {
			data["username"] = "admin"
		}
	}
	b, _ := json.Marshal(data)
	_, err := s.store.DB.Exec(`INSERT INTO audit_logs(event_type,event_data,ip,user_agent,created_at) VALUES(?,?,?,?,?)`,
		eventType, string(b), ip, truncate(ua, 300), time.Now().UnixMilli())
	if err != nil {
		s.log.Error("audit", "err", err, "event", eventType)
	}
	return err
}

// truncate 最多 n 个字节，不留半个汉字；非法字符去掉（PostgreSQL 存不了，会连整条记录一起丢）。
func truncate(s string, n int) string {
	if len(s) > n {
		s = s[:n]
	}
	return strings.ToValidUTF8(s, "")
}

// 审计分类按事件名分：登录与认证、远程操作（在服务器上执行命令、读写文件、装探针），其余的都算「安全与设置变更」。
// 诊断、自动清理这类只在「全部」里看，不占「常用记录」。
var (
	auditAuth   = regexp.MustCompile(`^(login|logout|password_|passkey_|2fa_|reauth_|github_|telegram_login_|send_login_path|session_|captcha_)`)
	auditRemote = regexp.MustCompile(`^(webssh_|sftp_|ssh_script_|mcp_(exec|file_write|secure_input)|agent_(exec|install|uninstall|upgrade)|plugin_tool)|_diagnose$`)
	auditMinor  = regexp.MustCompile(`_diagnose$|^(server_auto_renewed|expired_records_cleaned|storage_cleanup|storage_optimize)$`)
)

func auditInGroup(group, t string) bool {
	auth, remote := auditAuth.MatchString(t), auditRemote.MatchString(t)
	switch group {
	case "important":
		return !auditMinor.MatchString(t)
	case "auth":
		return auth
	case "ai":
		return remote
	case "security":
		return !auth && !remote
	}
	return true
}

type auditRow struct {
	ID        int64          `json:"id"`
	EventType string         `json:"event_type"`
	EventData map[string]any `json:"event_data"`
	IP        string         `json:"ip_address"`
	UA        string         `json:"user_agent"`
	Timestamp int64          `json:"timestamp"`
}

// auditWhere 时间、事件、关键词条件。关键词也能搜事件的中文名（页面换成代号放在 keywordTypes 里）和节点名。
func (s *Server) auditWhere(q map[string]string) (string, []any) {
	where, args := []string{"1=1"}, []any{}
	if st, _ := strconv.ParseInt(q["startTime"], 10, 64); st > 0 {
		where, args = append(where, "created_at>=?"), append(args, st)
	}
	if et := q["eventType"]; et != "" {
		where, args = append(where, "event_type=?"), append(args, et)
	}
	if kw := strings.TrimSpace(q["keyword"]); kw != "" {
		like := "%" + strings.NewReplacer(`\`, `\\`, "%", `\%`, "_", `\_`).Replace(kw) + "%"
		or := []string{`event_type LIKE ? ESCAPE '\'`, `event_data LIKE ? ESCAPE '\'`, `ip LIKE ? ESCAPE '\'`}
		args = append(args, like, like, like)
		for i, t := range strings.Split(q["keywordTypes"], ",") {
			if t != "" && i < 200 {
				or, args = append(or, "event_type=?"), append(args, t)
			}
		}
		n := 0
		for sid, name := range s.serverNames() {
			if n < 50 && strings.Contains(strings.ToLower(name), strings.ToLower(kw)) {
				n++
				or, args = append(or, "event_data LIKE ?"), append(args, `%"sid":"`+sid+`"%`)
			}
		}
		where = append(where, "("+strings.Join(or, " OR ")+")")
	}
	return strings.Join(where, " AND "), args
}

// auditCounts 符合条件的记录里，每种事件有多少条。
func (s *Server) auditCounts(where string, args []any) map[string]int {
	out := map[string]int{}
	rows, err := s.store.DB.Query(`SELECT event_type,COUNT(*) FROM audit_logs WHERE `+where+` GROUP BY event_type`, args...)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var t string
		var n int
		if rows.Scan(&t, &n) == nil {
			out[t] = n
		}
	}
	return out
}

// auditQuery 按分类取一段记录，新的在前；同时返回总数和每种事件的条数。
func (s *Server) auditQuery(q map[string]string, limit, offset int) (list []auditRow, total int, counts map[string]int) {
	list = []auditRow{}
	where, args := s.auditWhere(q)
	counts = s.auditCounts(where, args)
	var types []any
	for t, n := range counts {
		if auditInGroup(q["eventGroup"], t) {
			types, total = append(types, t), total+n
		}
	}
	if len(types) == 0 {
		return
	}
	if len(types) < len(counts) {
		where, args = where+` AND event_type IN (?`+strings.Repeat(",?", len(types)-1)+`)`, append(args, types...)
	}
	rows, err := s.store.DB.Query(`SELECT id,event_type,event_data,ip,user_agent,created_at FROM audit_logs WHERE `+where+
		` ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`, append(args, limit, offset)...)
	if err != nil {
		return
	}
	for rows.Next() {
		var a auditRow
		var d string
		if rows.Scan(&a.ID, &a.EventType, &d, &a.IP, &a.UA, &a.Timestamp) == nil {
			_ = json.Unmarshal([]byte(d), &a.EventData)
			list = append(list, a)
		}
	}
	rows.Close()
	names := s.serverNames()
	for _, a := range list { // 记录里只有节点编号，补上名称
		if sid, _ := a.EventData["sid"].(string); names[sid] != "" && a.EventData["server"] == nil {
			a.EventData["server"] = names[sid]
		}
	}
	return
}

func qmap(r *http.Request) map[string]string {
	m := map[string]string{}
	for k, v := range r.URL.Query() {
		if len(v) > 0 {
			m[k] = v[0]
		}
	}
	return m
}

func (s *Server) auditRoutes(a func(string, http.HandlerFunc)) {
	a("GET /api/admin/audit/logs", func(w http.ResponseWriter, r *http.Request) {
		q := qmap(r)
		page, _ := strconv.Atoi(q["page"])
		size, _ := strconv.Atoi(q["pageSize"])
		if page < 1 {
			page = 1
		}
		if size < 1 || size > 100 {
			size = 20
		}
		lack := unread()
		list, total, byType := s.auditQuery(q, size, (page-1)*size)
		if lacking(w, lack) { // 没读到：不能显示成一条记录都没有
			return
		}
		out := map[string]any{"success": true, "logs": list,
			"pagination": map[string]any{"page": page, "pageSize": size, "total": total, "totalPages": (total + size - 1) / size}}
		if q["includeCounts"] == "1" {
			counts := map[string]int{}
			for _, g := range []string{"important", "ai", "auth", "security", "all"} {
				counts[g] = 0
				for t, n := range byType {
					if auditInGroup(g, t) {
						counts[g] += n
					}
				}
			}
			out["groupCounts"] = counts
		}
		writeJSON(w, 200, out)
	})
	a("GET /api/admin/audit/export", func(w http.ResponseWriter, r *http.Request) {
		q := qmap(r)
		lack := unread()
		list, _, _ := s.auditQuery(q, 50000, 0)
		if lacking(w, lack) {
			return
		}
		name := fmt.Sprintf("audit-logs-%s", time.Now().In(cst).Format("20060102-150405"))
		if q["format"] == "csv" {
			var buf bytes.Buffer
			buf.WriteString("\uFEFF")
			cw := csv.NewWriter(&buf)
			_ = cw.Write([]string{"时间（北京时间）", "事件", "IP", "User-Agent", "详情"})
			for _, x := range list {
				d, _ := json.Marshal(x.EventData)
				_ = cw.Write([]string{time.UnixMilli(x.Timestamp).In(cst).Format("2006-01-02 15:04:05"), x.EventType, csvSafe(firstNonEmpty(x.IP, fmtStr(x.EventData["ip"]))), csvSafe(x.UA), csvSafe(string(d))})
			}
			cw.Flush()
			w.Header().Set("Content-Type", "text/csv; charset=utf-8")
			w.Header().Set("Content-Disposition", `attachment; filename="`+name+`.csv"`)
			_, _ = w.Write(buf.Bytes())
		} else {
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			w.Header().Set("Content-Disposition", `attachment; filename="`+name+`.json"`)
			_ = json.NewEncoder(w).Encode(list)
		}
		s.audit(r, "admin_logs_exported", map[string]any{"file": "audit", "format": q["format"]})
	})
}

// csvSafe 防止表格软件把内容当公式执行。
func csvSafe(v string) string {
	if v != "" && strings.ContainsRune("=+-@\t\r", rune(v[0])) {
		return "'" + v
	}
	return v
}

// ---------- 运行日志 ----------

var nodeRe = regexp.MustCompile(`\bsid=([a-z0-9]{6,16})\b`)
var numRe = regexp.MustCompile(`\d+(\.\d+)?`)

// problemOf 警告和错误怎么归类：级别、来源、第一段文字相同，且错误原因除了数字都一样的算同一类。返回标题和这一类的编号。
func problemOf(e logs.Entry) (title, key string) {
	title = strings.SplitN(e.Message, " ", 2)[0]
	if msg, ok := e.Attrs["err"]; ok {
		title += "：" + numRe.ReplaceAllString(fmt.Sprint(msg), "N")
	}
	return title, fmt.Sprintf("%x", hashStr(e.Level+"|"+e.Source+"|"+title))
}

func (s *Server) logEntries(r *http.Request) ([]logs.Entry, int) {
	hours, _ := strconv.Atoi(r.URL.Query().Get("hours"))
	if hours <= 0 || hours > 720 {
		hours = 24
	}
	if s.logStore == nil {
		return nil, hours
	}
	return s.logStore.Since(time.Now().Add(-time.Duration(hours) * time.Hour).UnixMilli()), hours
}

func (s *Server) logRoutes(a func(string, http.HandlerFunc)) {
	const base = "/api/admin/v1/logs"
	a("GET "+base+"/stats", func(w http.ResponseWriter, r *http.Request) {
		if s.logStore == nil {
			fail(w, 503, "UNAVAILABLE", "日志未启用")
			return
		}
		files, total := s.logStore.Files()
		if files == nil {
			files = []logs.File{}
		}
		ok(w, map[string]any{"files": files, "totalFiles": len(files), "totalSize": total, "fileOutput": map[string]any{"mode": s.logStore.Mode()},
			"lifecycle": map[string]any{"thresholds": logs.Thresholds(), "retentionDays": logs.Retention, "maxFileSize": logs.MaxFileSize(),
				"lastCleanup": s.logStore.LastCleanup()}})
	})
	a("GET "+base+"/problems", func(w http.ResponseWriter, r *http.Request) {
		ents, hours := s.logEntries(r)
		src, kw := r.URL.Query().Get("source"), strings.ToLower(r.URL.Query().Get("q"))
		now := time.Now().UnixMilli()
		from := now - int64(hours)*3600*1000
		const nb = 24
		groups := map[string]map[string]any{}
		names := s.serverNames()
		for _, e := range ents {
			if e.Level != "ERROR" && e.Level != "WARN" || (src != "" && e.Source != src) {
				continue
			}
			if kw != "" && !strings.Contains(strings.ToLower(e.Message), kw) {
				continue
			}
			title, key := problemOf(e)
			g := groups[key]
			if g == nil {
				g = map[string]any{"key": key, "title": title, "level": e.Level, "source": e.Source, "count": 0,
					"firstAt": e.Timestamp, "lastAt": e.Timestamp, "nodes": []map[string]any{}, "samples": []map[string]any{}, "buckets": make([]int, nb)}
				groups[key] = g
			}
			g["count"] = g["count"].(int) + 1
			g["lastAt"] = e.Timestamp
			smp := append(g["samples"].([]map[string]any), map[string]any{"timestamp": e.Timestamp, "message": e.Message})
			g["samples"] = smp[max(0, len(smp)-5):] // 只留最近 5 条
			if m := nodeRe.FindStringSubmatch(e.Message); m != nil {
				ns := g["nodes"].([]map[string]any)
				seen := false
				for _, n := range ns {
					seen = seen || n["sid"] == m[1]
				}
				if !seen && len(ns) < 20 {
					g["nodes"] = append(ns, map[string]any{"sid": m[1], "name": firstNonEmpty(names[m[1]], m[1])})
				}
			}
			if i := int((e.Timestamp - from) * nb / max(1, now-from)); i >= 0 && i < nb {
				g["buckets"].([]int)[i]++
			}
		}
		list := []map[string]any{}
		live := 0
		for _, g := range groups {
			slices.Reverse(g["samples"].([]map[string]any)) // 日志是从旧到新读的，给页面看要新的在前
			g["live"] = now-g["lastAt"].(int64) < 15*60*1000
			if g["live"].(bool) {
				live++
			}
			list = append(list, g)
		}
		sort.Slice(list, func(i, j int) bool { return list[i]["lastAt"].(int64) > list[j]["lastAt"].(int64) })
		ok(w, map[string]any{"groups": list, "truncated": false, "liveCount": live})
	})
	a("GET "+base+"/entries", func(w http.ResponseWriter, r *http.Request) {
		ents, _ := s.logEntries(r)
		q := r.URL.Query()
		levels := strings.Split(firstNonEmpty(q.Get("levels"), "ERROR,WARN,INFO"), ",")
		limit, _ := strconv.Atoi(q.Get("limit"))
		if limit <= 0 || limit > 5000 {
			limit = 1000
		}
		kw, src, problem := strings.ToLower(q.Get("q")), q.Get("source"), q.Get("problem")
		items := []logs.Entry{}
		matched := 0
		for i := len(ents) - 1; i >= 0; i-- {
			e := ents[i]
			if !contains(levels, e.Level) || (src != "" && e.Source != src) || (kw != "" && !strings.Contains(strings.ToLower(e.Message), kw)) {
				continue
			}
			if problem != "" {
				if _, key := problemOf(e); key != problem {
					continue
				}
			}
			matched++
			if len(items) < limit {
				items = append(items, e)
			}
		}
		ok(w, map[string]any{"items": items, "matched": matched, "truncated": matched > limit})
	})
	a("POST "+base+"/file-content", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			FilePath string `json:"filePath"`
			Limit    int    `json:"limit"`
		}
		_ = readJSON(r, &req)
		p, okP := s.logStore.SafePath(req.FilePath)
		if !okP {
			fail(w, 404, "NOT_FOUND", "日志文件不存在")
			return
		}
		if req.Limit <= 0 || req.Limit > 2000 {
			req.Limit = 300
		}
		out := []any{}
		for _, ln := range logs.Tail(p, req.Limit) {
			var e logs.Entry
			if json.Unmarshal([]byte(ln), &e) == nil {
				out = append(out, e)
			} else {
				out = append(out, map[string]any{"message": ln, "level": "INFO"})
			}
		}
		ok(w, out)
	})
	a("GET "+base+"/files/download", func(w http.ResponseWriter, r *http.Request) {
		p, okP := s.logStore.SafePath(r.URL.Query().Get("name"))
		if !okP {
			fail(w, 404, "NOT_FOUND", "日志文件不存在")
			return
		}
		s.audit(r, "admin_logs_exported", map[string]any{"file": filepath.Base(p)})
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="`+filepath.Base(p)+`"`)
		http.ServeFile(w, r, p)
	})
	a("GET "+base+"/support-bundle", func(w http.ResponseWriter, r *http.Request) {
		ents, hours := s.logEntries(r)
		s.audit(r, "admin_logs_exported", map[string]any{"file": "support-bundle"})
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="nodelux-support.txt"`)
		_, _ = w.Write([]byte(s.supportBundle(ents, hours)))
	})
	a("POST "+base+"/actions/rotate", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			FilePath string `json:"filePath"`
		}
		_ = readJSON(r, &req)
		if !s.logStore.Rotate(req.FilePath) {
			fail(w, 400, "INVALID_FILE", "只能轮转当前正在写入的日志文件")
			return
		}
		s.audit(r, "admin_logs_changed", map[string]any{"action": "rotate", "file": filepath.Base(req.FilePath)})
		okMsg(w, "已轮转", nil)
	})
	a("POST "+base+"/actions/clean", func(w http.ResponseWriter, r *http.Request) {
		s.logStore.Clean()
		s.audit(r, "admin_logs_changed", map[string]any{"action": "clean"})
		okMsg(w, "日志已清空", nil)
	})
}

// supportBundle 排障文件：运行环境、问题汇总、警告和错误原文。会发到群里，密钥、IP、域名都要打码。
func (s *Server) supportBundle(ents []logs.Entry, hours int) string {
	clean := func(m string) string { return hideHosts(maskCommandOutput(redactSecrets(m))) }
	at := func(ms int64) string { return time.UnixMilli(ms).In(cst).Format("01-02 15:04:05") }
	var n int
	nodes := "节点数没读出来"
	if s.store.DB.QueryRow(`SELECT count(*) FROM servers`).Scan(&n) == nil {
		nodes = fmt.Sprintf("%d 台节点", n)
	}
	var b, raw strings.Builder
	fmt.Fprintf(&b, "Nodelux 排障信息\n版本：%s\n运行环境：%s/%s，%s，数据库 %s（%s），%s\n生成时间：%s\n范围：最近 %d 小时（只含警告和错误）\n",
		AppVersion, runtime.GOOS, runtime.GOARCH, runtime.Version(), s.store.Kind, mb(s.dbBytes()), nodes, time.Now().In(cst).Format("2006-01-02 15:04:05"), hours)
	type group struct {
		title, level string
		n            int
		last         int64
	}
	seen, list := map[string]*group{}, []*group{}
	for _, e := range ents {
		if e.Level != "ERROR" && e.Level != "WARN" {
			continue
		}
		fmt.Fprintf(&raw, "%s [%s] %s %s\n", at(e.Timestamp), e.Level, e.Source, clean(e.Message))
		title, key := problemOf(e)
		if seen[key] == nil {
			seen[key] = &group{title: title, level: e.Level}
			list = append(list, seen[key])
		}
		seen[key].n++
		seen[key].last = e.Timestamp
	}
	sort.SliceStable(list, func(i, j int) bool { return list[i].n > list[j].n })
	b.WriteString("\n== 问题汇总 ==\n")
	for _, g := range list {
		fmt.Fprintf(&b, "%d 次 [%s] %s（最近 %s）\n", g.n, g.level, clean(g.title), at(g.last))
	}
	if len(list) == 0 {
		b.WriteString("没有警告和错误\n")
	}
	return b.String() + "\n== 原文 ==\n" + raw.String()
}

var secretRe = regexp.MustCompile(`(?i)(token|key|secret|password|pass)=\S+`)

func redactSecrets(s string) string { return secretRe.ReplaceAllString(s, "$1=***") }

func (s *Server) serverNames() map[string]string {
	m := map[string]string{}
	if vs, err := s.store.Servers(); err == nil {
		for _, v := range vs {
			m[v.SID] = v.Name
		}
	}
	return m
}

func hashStr(s string) uint32 {
	h := uint32(2166136261)
	for i := 0; i < len(s); i++ {
		h = (h ^ uint32(s[i])) * 16777619
	}
	return h
}

var _ = os.Stat

func firstNonEmpty(a, b string) string {
	if a != "" {
		return a
	}
	return b
}
