package server

// 数据库引擎与切换：SQLite ⇄ PostgreSQL。
//   GET  /admin/postgresql-status   当前引擎、连接信息、切换状态
//   POST /admin/postgresql-config   测试 / 保存 PostgreSQL 连接
//   POST /admin/database-switch     开始切换：备份 → 暂停写入 → 复制全部数据 → 改配置 → 重启
//   GET  /admin/migration-progress  切换进度

import (
	"context"
	"database/sql"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"nodelux/internal/panel/store"
)

type dbSwitchState struct {
	Running  bool
	Progress int
	Message  string
	Details  string
	Target   string
}

var (
	swMu    sync.Mutex
	swState = dbSwitchState{Message: "切换尚未开始"}
)

func swSet(f func(*dbSwitchState)) {
	swMu.Lock()
	f(&swState)
	swMu.Unlock()
}

func swGet() dbSwitchState {
	swMu.Lock()
	defer swMu.Unlock()
	return swState
}

func (s *Server) dbCaps() map[string]any {
	pg := s.store.IsPG()
	return map[string]any{"wal_checkpoint": !pg, "table_stats": true, "vacuum": true, "cleanup": true, "dbstat": true,
		"backup_lite": !pg, "backup_sqlite": !pg, "backup_postgresql": pg, "restore_sqlite": !pg, "restore_postgresql": pg}
}

func (s *Server) dbCapabilities() map[string]any {
	kind := s.store.Kind
	env := store.EnvMode()
	var envMode any
	if env != "" {
		envMode = env
	}
	return map[string]any{"type": kind, "readEngine": kind, "writeEngine": kind, "runtimeMode": kind,
		"envControlled": env != "", "envMode": envMode, "capabilities": s.dbCaps(),
		"maintenance": map[string]any{
			"backup":  map[string]any{"fullExtension": ".db", "gzipExtension": ".db.gz", "liteSupported": !s.store.IsPG()},
			"restore": map[string]any{"mode": kind, "extensions": []string{".db", ".db.gz"}, "requiresRestart": true}}}
}

func (s *Server) pgStatus() map[string]any {
	cur := s.store.Kind
	target := store.KindPG
	if cur == store.KindPG {
		target = store.KindSQLite
	}
	cfg := store.LoadDBConfig(s.cfg.DataDir)
	p, fromEnv := store.ActivePG(s.cfg.DataDir)
	configured := p.Validate() == nil && (p.Enabled || fromEnv)
	connected := false
	if cur == store.KindPG {
		connected = s.store.DB.Ping() == nil
	}
	var pw any = ""
	if p.Password != "" {
		pw = "********"
	}
	st := swGet()
	guide := map[string]any{"currentMode": cur, "suggestedTargetMode": target, "envControlled": store.EnvMode() != "",
		"available":   store.EnvMode() == "" && (cur == store.KindPG || configured),
		"switchState": map[string]any{"isSwitching": st.Running, "progress": st.Progress, "message": st.Message, "details": st.Details}}
	if cfg.LastSwitch != nil {
		guide["lastSwitchRecord"] = cfg.LastSwitch
	}
	return map[string]any{"currentMode": cur, "configured": configured, "connected": connected, "capabilities": s.dbCaps(),
		"config": map[string]any{"enabled": p.Enabled || fromEnv, "host": p.Host, "port": p.Port, "database": p.Database,
			"username": p.Username, "password": pw, "fromEnv": fromEnv},
		"switch_guide": guide}
}

func (s *Server) dbSwitchRoutes(a func(string, http.HandlerFunc)) {
	a("GET /api/system/capabilities", func(w http.ResponseWriter, r *http.Request) {
		legacyOK(w, map[string]any{"database": s.dbCapabilities()})
	})
	a("GET /admin/postgresql-status", func(w http.ResponseWriter, r *http.Request) {
		legacyOK(w, s.pgStatus())
	})
	a("POST /admin/postgresql-config", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			TestOnly bool   `json:"testOnly"`
			Enabled  bool   `json:"enabled"`
			Host     string `json:"host"`
			Port     int    `json:"port"`
			Database string `json:"database"`
			Username string `json:"username"`
			Password string `json:"password"`
		}
		if err := readJSON(r, &b); err != nil {
			legacyFail(w, 400, "BAD_REQUEST", "请求格式不正确")
			return
		}
		cfg := store.LoadDBConfig(s.cfg.DataDir)
		p := store.PGConfig{Enabled: b.Enabled, Host: strings.TrimSpace(b.Host), Port: b.Port, Database: strings.TrimSpace(b.Database),
			Username: strings.TrimSpace(b.Username), Password: b.Password, SSLMode: cfg.PG.SSLMode}
		if p.Port == 0 {
			p.Port = 5432
		}
		if p.Password == "" { // 留空沿用已保存的密码
			if old := cfg.PG; old.Password != "" && p.Host != "" && (!strings.EqualFold(p.Host, old.Host) || p.Port != old.Port) {
				legacyFail(w, 400, "PASSWORD_REQUIRED", "更换 PostgreSQL 的主机或端口后，请重新填写密码") // 不然保存的密码会发到新地址去
				return
			}
			p.Password = cfg.PG.Password
		}
		if b.TestOnly {
			v, err := store.TestPG(p)
			if err != nil {
				legacyFail(w, 400, "PG_TEST_FAILED", "连接测试失败："+err.Error())
				return
			}
			msg := "连接测试通过（PostgreSQL " + v + "），连接信息未保存"
			if why, err := store.PGTargetProblem(p); err == nil && why != "" {
				msg = "能连上（PostgreSQL " + v + "），但" + why
			}
			legacyOK(w, map[string]any{"message": msg})
			return
		}
		if swGet().Running {
			legacyFail(w, 409, "SWITCHING", "数据库切换中，稍后再改")
			return
		}
		if p.Enabled {
			if err := p.Validate(); err != nil {
				legacyFail(w, 400, "PG_CONFIG_INVALID", err.Error())
				return
			}
			if p.Password == "" {
				legacyFail(w, 400, "PG_CONFIG_INVALID", "保存前需填写密码")
				return
			}
		} else if s.store.IsPG() && store.EnvMode() == "" {
			legacyFail(w, 400, "PG_IN_USE", "当前正在使用 PostgreSQL，不能停用连接；要换回 SQLite 请用「切换到 SQLite」")
			return
		}
		changed := cfg.PG.Host != p.Host || cfg.PG.Port != p.Port || cfg.PG.Database != p.Database || cfg.PG.Username != p.Username || cfg.PG.Password != p.Password
		if changed && s.needReauth(w, r) { // 数据会写到这个地址去：和下载备份一样，要再验证身份
			return
		}
		cfg.PG = p
		if err := store.SaveDBConfig(s.cfg.DataDir, cfg); err != nil {
			legacyFail(w, 500, "SAVE_FAILED", "保存失败："+whyText(err))
			return
		}
		s.audit(r, "database_pg_config_saved", map[string]any{"host": p.Host, "port": p.Port, "database": p.Database, "enabled": p.Enabled})
		need := s.store.IsPG() && changed
		msg := "已保存连接信息"
		if need {
			msg = "已保存连接信息，重启面板后改用新连接（数据不会自动迁移）"
		}
		legacyOK(w, map[string]any{"message": msg, "needRestart": need, "currentMode": s.store.Kind})
	})
	a("POST /admin/database-switch", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			TargetMode string `json:"targetMode"`
		}
		_ = readJSON(r, &b)
		if store.EnvMode() != "" {
			legacyFail(w, 400, "ENV_CONTROLLED", "当前部署由环境变量 DB_TYPE 接管，网页无法切换")
			return
		}
		if b.TargetMode != store.KindPG && b.TargetMode != store.KindSQLite {
			legacyFail(w, 400, "BAD_TARGET", "只支持 SQLite 与 PostgreSQL 互转")
			return
		}
		if b.TargetMode == s.store.Kind {
			legacyFail(w, 400, "SAME_MODE", "当前已经在使用这个数据库")
			return
		}
		p, _ := store.ActivePG(s.cfg.DataDir)
		if b.TargetMode == store.KindPG && !p.Enabled {
			legacyFail(w, 400, "PG_NOT_CONFIGURED", "先启用并保存 PostgreSQL 连接信息")
			return
		}
		if s.needReauth(w, r) { // 整个数据库会搬到另一台机器上，和下载备份一样要再验证身份
			return
		}
		if b.TargetMode == store.KindPG {
			if _, err := store.TestPG(p); err != nil {
				legacyFail(w, 400, "PG_TEST_FAILED", "PostgreSQL 连不上："+err.Error())
				return
			}
			why, err := store.PGTargetProblem(p)
			if err != nil {
				legacyFail(w, 400, "PG_TEST_FAILED", "PostgreSQL 检查失败："+err.Error())
				return
			}
			if why != "" {
				legacyFail(w, 409, "PG_NOT_EMPTY", why+"再切换")
				return
			}
		}
		swMu.Lock()
		if swState.Running {
			swMu.Unlock()
			legacyFail(w, 409, "SWITCHING", "已经在切换中")
			return
		}
		swState = dbSwitchState{Running: true, Progress: 0, Message: "准备切换", Target: b.TargetMode}
		swMu.Unlock()
		s.audit(r, "database_switch_started", map[string]any{"from": s.store.Kind, "to": b.TargetMode})
		go s.runDBSwitch(b.TargetMode)
		legacyOK(w, map[string]any{"message": "数据库切换已开始"})
	})
	a("GET /admin/migration-progress", func(w http.ResponseWriter, r *http.Request) {
		st := swGet()
		legacyOK(w, map[string]any{"progress": st.Progress, "message": st.Message, "details": st.Details, "isSwitching": st.Running})
	})
}

// runDBSwitch 后台切换。成功后进程退出，由 systemd / Docker 重新拉起并连上新库；
// 失败则恢复写入、继续用原来的库。
func (s *Server) runDBSwitch(target string) {
	src := s.store.Kind
	rec := &store.SwitchRecord{SourceMode: src, TargetMode: target, StartedAt: time.Now().Unix()}
	fail := func(err error) {
		store.PauseWrites(false)
		msg := "切换失败：" + err.Error()
		swSet(func(x *dbSwitchState) { x.Running, x.Message, x.Details = false, msg, "" })
		rec.Status, rec.ErrorSummary, rec.FinishedAt = "失败", err.Error(), time.Now().Unix()
		cfg := store.LoadDBConfig(s.cfg.DataDir)
		cfg.LastSwitch = rec
		_ = store.SaveDBConfig(s.cfg.DataDir, cfg)
		s.log.Error("数据库切换失败", "err", err, "source", "system")
		s.audit(nil, "database_switch_failed", map[string]any{"from": src, "to": target, "error": err.Error()})
	}
	swSet(func(x *dbSwitchState) { x.Progress, x.Message = 3, "正在备份当前数据库" })
	if _, err := s.saveProtection("switch-database"); err != nil {
		fail(fmt.Errorf("备份当前数据库失败：%w", err))
		return
	}
	store.PauseWrites(true)
	time.Sleep(500 * time.Millisecond) // 让进行中的写入结束
	swSet(func(x *dbSwitchState) { x.Progress, x.Message = 8, "已暂停写入，正在连接目标数据库" })

	// 源库：单独开一条不受暂停影响的只读连接
	var srcDB *sql.DB
	var err error
	if src == store.KindPG {
		p, _ := store.ActivePG(s.cfg.DataDir)
		srcDB, err = store.OpenPGRaw(p, false)
	} else {
		srcDB, err = store.OpenSQLiteRaw(s.dbPath(), false)
	}
	if err != nil {
		fail(err)
		return
	}
	defer srcDB.Close()

	var dstDB *sql.DB
	tmp := ""
	if target == store.KindPG {
		p, _ := store.ActivePG(s.cfg.DataDir)
		dstDB, err = store.OpenPGRaw(p, false)
	} else {
		tmp = filepath.Join(s.cfg.DataDir, ".switch-"+randHex(6)+".db")
		dstDB, err = store.OpenSQLiteRaw(tmp, false)
	}
	if err != nil {
		fail(err)
		return
	}
	cleanTmp := func() {
		if tmp != "" {
			for _, suf := range []string{"", "-wal", "-shm", "-journal"} {
				_ = os.Remove(tmp + suf)
			}
		}
	}
	rows, err := store.CopyAll(context.Background(), srcDB, src, dstDB, target, func(done, total int64, table string) {
		pct := 10
		if total > 0 {
			pct = 10 + int(done*85/total)
		}
		det := fmt.Sprintf("已复制 %d / %d 行", done, total)
		if table != "" {
			det += "（" + table + "）"
		}
		swSet(func(x *dbSwitchState) { x.Progress, x.Message, x.Details = pct, "正在复制数据", det })
	})
	dstDB.Close()
	if err != nil {
		cleanTmp()
		if tmp != "" { // 写的是面板这边的硬盘，空间不够时说清楚要空出多少
			err = s.roomErr(err)
		}
		fail(err)
		return
	}
	if target == store.KindSQLite {
		// 换上新文件；旧的 SQLite 文件（切到 PostgreSQL 之前的数据）已经过时
		db := s.dbPath()
		for _, suf := range []string{"-wal", "-shm"} {
			_ = os.Remove(db + suf)
		}
		if err := os.Rename(tmp, db); err != nil {
			cleanTmp()
			fail(err)
			return
		}
		_ = os.Chmod(db, 0o600)
	}
	cfg := store.LoadDBConfig(s.cfg.DataDir)
	cfg.Type = target
	rec.Status, rec.FinishedAt, rec.Rows = "成功", time.Now().Unix(), rows
	cfg.LastSwitch = rec
	if err := store.SaveDBConfig(s.cfg.DataDir, cfg); err != nil {
		fail(err)
		return
	}
	s.log.Info("数据库切换完成，准备重启", "from", src, "to", target, "rows", rows, "source", "system")
	swSet(func(x *dbSwitchState) {
		x.Progress, x.Message, x.Details = 100, "数据库已复制，准备重启", fmt.Sprintf("共复制 %d 行", rows)
	})
	// 写入保持暂停直到进程退出，避免新数据写进旧库
	time.Sleep(1500 * time.Millisecond)
	restartSelf()
}
