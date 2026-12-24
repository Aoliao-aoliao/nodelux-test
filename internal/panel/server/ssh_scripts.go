package server

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// SSH 脚本库：保存常用脚本，终端里可一键插入，定时任务可在节点上执行。
// 旧版接口返回 {status:true, data}，前端严格判断 status===true。

var scriptCategories = map[string]string{"system": "系统维护", "monitor": "监控检查", "deploy": "部署发布", "security": "安全加固",
	"network": "网络管理", "backup": "备份恢复", "custom": "自定义"}

type sshScript struct {
	ID          int64           `json:"id"`
	Name        string          `json:"name"`
	Category    string          `json:"category"`
	Description string          `json:"description"`
	Tags        string          `json:"tags"`
	Content     string          `json:"content"`
	Variables   json.RawMessage `json:"variables"`
	Examples    json.RawMessage `json:"examples"`
	UsageCount  int64           `json:"usage_count"`
	CreatedAt   int64           `json:"created_at"`
	UpdatedAt   int64           `json:"updated_at"`
}

func scriptOK(w http.ResponseWriter, data any) {
	writeJSON(w, 200, map[string]any{"status": true, "success": true, "data": data})
}
func scriptFail(w http.ResponseWriter, code int, msg string) {
	msg = explain(code, msg)
	writeJSON(w, code, map[string]any{"status": false, "success": false, "data": msg, "message": msg})
}

const scriptCols = `id,name,category,description,tags,content,variables,examples,usage_count,created_at,updated_at`

func scanScript(sc interface{ Scan(...any) error }) (*sshScript, error) {
	var x sshScript
	var vars, ex string
	if err := sc.Scan(&x.ID, &x.Name, &x.Category, &x.Description, &x.Tags, &x.Content, &vars, &ex, &x.UsageCount, &x.CreatedAt, &x.UpdatedAt); err != nil {
		return nil, err
	}
	x.Variables, x.Examples = json.RawMessage(vars), json.RawMessage(ex)
	return &x, nil
}

func (s *Server) scripts() []*sshScript {
	rows, err := s.store.DB.Query(`SELECT ` + scriptCols + ` FROM ssh_scripts ORDER BY category, id`)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []*sshScript
	for rows.Next() {
		if x, err := scanScript(rows); err == nil {
			out = append(out, x)
		}
	}
	return out
}

func (s *Server) script(id int64) (*sshScript, error) {
	return scanScript(s.store.DB.QueryRow(`SELECT `+scriptCols+` FROM ssh_scripts WHERE id=?`, id))
}

var builtinScripts = []sshScript{
	{Name: "系统概况", Category: "monitor", Description: "系统版本、运行时间、负载、内存与磁盘", Tags: "巡检",
		Content: "#!/bin/bash\nuname -a\nuptime\nfree -h\ndf -hT -x tmpfs -x devtmpfs\n"},
	{Name: "占用最高的进程", Category: "monitor", Description: "按 CPU 和内存排序的前 10 个进程", Tags: "巡检, 进程",
		Content: "#!/bin/bash\necho '== CPU =='\nps aux --sort=-%cpu | head -n 11\necho '== 内存 =='\nps aux --sort=-%mem | head -n 11\n"},
	{Name: "监听端口", Category: "network", Description: "列出正在监听的 TCP/UDP 端口和进程", Tags: "网络",
		Content: "#!/bin/bash\nss -tulpn 2>/dev/null || netstat -tulpn\n"},
	{Name: "清理旧日志", Category: "system", Description: "清理 N 天前的 systemd 日志", Tags: "日志, 清理",
		Content:   "#!/bin/bash\njournalctl --vacuum-time=${DAYS:-7}d\n",
		Variables: json.RawMessage(`[{"name":"DAYS","description":"保留天数","default":"7"}]`)},
	{Name: "最近登录失败", Category: "security", Description: "最近 20 条 SSH 登录失败记录", Tags: "安全, SSH",
		Content: "#!/bin/bash\n(journalctl -u ssh -u sshd --since '-7 days' 2>/dev/null || cat /var/log/auth.log 2>/dev/null) | grep -iE 'failed|invalid' | tail -n 20\n"},
}

// seedScripts 第一次使用时放几条常用脚本，用户删掉后不再补。
func (s *Server) seedScripts() {
	defer editing("ssh_scripts.seeded")() // 两个页面同时第一次打开，也只放一遍
	var done bool
	if _, err := s.store.GetSetting("ssh_scripts.seeded", &done); err != nil || done { // 没读出来不能当成没放过
		return
	}
	now := time.Now().Unix()
	for _, b := range builtinScripts {
		vars := string(b.Variables)
		if vars == "" {
			vars = "[]"
		}
		_, _ = s.store.DB.Exec(`INSERT INTO ssh_scripts(name,category,description,tags,content,variables,examples,created_at,updated_at) VALUES(?,?,?,?,?,?,'[]',?,?)`,
			b.Name, b.Category, b.Description, b.Tags, b.Content, vars, now, now)
	}
	_ = s.store.SetSetting("ssh_scripts.seeded", true)
}

var envNameRe = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]{0,63}$`)

type scriptVar struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	Default     string `json:"default"`
}

func (s *Server) scriptRoutes(a func(string, http.HandlerFunc)) {
	// 旧版自带的「清理旧日志」没带默认值，直接运行会报错；没改过的换成新写法
	_, _ = s.store.DB.Exec(`UPDATE ssh_scripts SET content=? WHERE content=?`,
		"#!/bin/bash\njournalctl --vacuum-time=${DAYS:-7}d\n", "#!/bin/bash\njournalctl --vacuum-time=${DAYS}d\n")
	a("GET /api/admin/v1/ssh-scripts", func(w http.ResponseWriter, r *http.Request) {
		s.seedScripts()
		list := s.scripts()
		cnt := map[string]int{}
		var cats []map[string]any
		for _, x := range list {
			if cnt[x.Category] == 0 {
				cats = append(cats, map[string]any{"category": x.Category})
			}
			cnt[x.Category]++
		}
		for _, c := range cats {
			c["count"] = cnt[c["category"].(string)]
		}
		if list == nil {
			list = []*sshScript{}
		}
		if cats == nil {
			cats = []map[string]any{}
		}
		scriptOK(w, map[string]any{"scripts": list, "categories": cats, "categoryNames": scriptCategories})
	})
	idOf := func(r *http.Request) (int64, map[string]json.RawMessage) {
		var b map[string]json.RawMessage
		_ = readJSON(r, &b)
		var id int64
		if raw, ok := b["id"]; ok {
			var x any
			_ = json.Unmarshal(raw, &x)
			switch v := x.(type) {
			case float64:
				id = int64(v)
			case string:
				id, _ = strconv.ParseInt(v, 10, 64)
			}
		}
		return id, b
	}
	a("POST /admin/ssh_scripts/get", func(w http.ResponseWriter, r *http.Request) {
		id, _ := idOf(r)
		x, err := s.script(id)
		if errors.Is(err, sql.ErrNoRows) {
			scriptFail(w, 404, "脚本不存在")
			return
		}
		if err != nil {
			scriptFail(w, 503, dbDownText)
			return
		}
		scriptOK(w, x)
	})
	save := func(w http.ResponseWriter, r *http.Request, update bool) {
		id, b := idOf(r)
		str := func(k string, max int) string {
			var v string
			_ = json.Unmarshal(b[k], &v)
			v = strings.TrimSpace(v)
			if len([]rune(v)) > max {
				v = string([]rune(v)[:max])
			}
			return v
		}
		name, cat, desc, tags := str("name", 80), str("category", 20), str("description", 500), str("tags", 200)
		var content string
		_ = json.Unmarshal(b["content"], &content)
		if name == "" {
			scriptFail(w, 400, "填写脚本名称")
			return
		}
		if badNameChars(name) {
			scriptFail(w, 400, badNameMsg)
			return
		}
		if strings.TrimSpace(content) == "" || len(content) > 64<<10 {
			scriptFail(w, 400, "脚本内容不能为空，且不超过 64KB")
			return
		}
		if _, okC := scriptCategories[cat]; !okC {
			cat = "custom"
		}
		var vars []scriptVar
		if raw := b["variables"]; len(raw) > 0 {
			var s2 string
			if json.Unmarshal(raw, &s2) == nil {
				raw = json.RawMessage(s2)
			}
			_ = json.Unmarshal(raw, &vars)
		}
		clean := []scriptVar{}
		seen := map[string]bool{}
		for _, v := range vars {
			v.Name = strings.TrimSpace(v.Name)
			if v.Name == "" {
				continue
			}
			if !envNameRe.MatchString(v.Name) {
				scriptFail(w, 400, "变量名只能用字母、数字和下划线，且不以数字开头："+v.Name)
				return
			}
			if seen[v.Name] {
				continue
			}
			seen[v.Name] = true
			clean = append(clean, v)
		}
		vb, _ := json.Marshal(clean)
		ex := "[]"
		if raw := b["examples"]; len(raw) > 0 && raw[0] == '[' && len(raw) < 16<<10 {
			ex = string(raw)
		}
		now := time.Now().Unix()
		if update {
			res, err := s.store.DB.Exec(`UPDATE ssh_scripts SET name=?,category=?,description=?,tags=?,content=?,variables=?,examples=?,updated_at=? WHERE id=?`,
				name, cat, desc, tags, content, string(vb), ex, now, id)
			if err != nil {
				scriptFail(w, 500, "保存失败")
				return
			}
			if n, _ := res.RowsAffected(); n == 0 {
				scriptFail(w, 404, "脚本不存在")
				return
			}
		} else {
			err := s.store.DB.QueryRow(`INSERT INTO ssh_scripts(name,category,description,tags,content,variables,examples,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?) RETURNING id`,
				name, cat, desc, tags, content, string(vb), ex, now, now).Scan(&id)
			if err != nil {
				scriptFail(w, 500, "保存失败")
				return
			}
		}
		s.audit(r, map[bool]string{true: "ssh_script_updated", false: "ssh_script_created"}[update], map[string]any{"id": id, "name": name})
		scriptOK(w, map[string]any{"id": id})
	}
	a("POST /admin/ssh_scripts/add", func(w http.ResponseWriter, r *http.Request) { save(w, r, false) })
	a("POST /admin/ssh_scripts/upd", func(w http.ResponseWriter, r *http.Request) { save(w, r, true) })
	a("POST /admin/ssh_scripts/del", func(w http.ResponseWriter, r *http.Request) {
		id, _ := idOf(r)
		res, err := s.store.DB.Exec(`DELETE FROM ssh_scripts WHERE id=?`, id)
		if err != nil {
			scriptFail(w, 500, "删除失败")
			return
		}
		if n, _ := res.RowsAffected(); n == 0 {
			scriptFail(w, 404, "脚本不存在")
			return
		}
		s.audit(r, "ssh_script_deleted", map[string]any{"id": id})
		scriptOK(w, "已删除")
	})
	a("POST /admin/ssh_scripts/use", func(w http.ResponseWriter, r *http.Request) {
		id, _ := idOf(r)
		_, _ = s.store.DB.Exec(`UPDATE ssh_scripts SET usage_count=usage_count+1 WHERE id=?`, id)
		scriptOK(w, nil)
	})
}
