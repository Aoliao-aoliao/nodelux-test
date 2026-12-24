package server

import (
	"encoding/json"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"time"

	"nodelux/internal/panel/store"
)

const appVersionKey = "app.version"

// BackupBeforeUpgrade 换了面板版本后第一次启动时，在新版本改动数据库之前留一份保护副本（备份管理里可恢复）。
// 返回错误时不应继续启动：数据库还没动过，换回旧版本照常能用。
// PostgreSQL 不在本机，交给用户自己的数据库备份。
func BackupBeforeUpgrade(dir string, log *slog.Logger) error {
	if store.Mode(dir) == store.KindPG {
		return nil
	}
	path := filepath.Join(dir, "nodelux.db")
	if fi, err := os.Stat(path); err != nil || fi.Size() == 0 {
		return nil // 全新安装
	}
	db, err := store.OpenSQLiteRaw(path, false)
	if err != nil {
		return err
	}
	defer db.Close()
	var n int
	if err := db.QueryRow(`SELECT count(*) FROM sqlite_master WHERE type='table' AND name='settings'`).Scan(&n); err != nil {
		return err
	}
	if n == 0 {
		return nil
	}
	var raw, from string // 0.1.0 没有记版本号，读不到就当成旧版本
	if db.QueryRow(`SELECT v FROM settings WHERE k=?`, appVersionKey).Scan(&raw) == nil {
		_ = json.Unmarshal([]byte(raw), &from)
	}
	if from == AppVersion {
		return nil
	}
	pdir := filepath.Join(dir, "backups", "protection")
	if err := os.MkdirAll(pdir, 0o700); err != nil {
		return err
	}
	for _, old := range globAll(filepath.Join(pdir, ".snap-*"), filepath.Join(pdir, "*.part")) { // 上次没备份完留下的
		_ = os.Remove(old)
	}
	log.Info("面板版本有变化，正在备份数据库", "from", from, "to", AppVersion, "source", "system")
	tmp := filepath.Join(pdir, ".snap-"+randHex(6)+".db")
	defer os.Remove(tmp)
	if _, err := db.Exec(`VACUUM INTO '` + strings.ReplaceAll(tmp, "'", "''") + `'`); err != nil {
		return fmt.Errorf("备份数据库：%w", err)
	}
	_ = os.Chmod(tmp, 0o600)
	name := "pre-upgrade-" + stamp(time.Now()) + ".db.gz"
	if err := gzipFile(tmp, filepath.Join(pdir, name)); err != nil {
		return fmt.Errorf("压缩备份：%w", err)
	}
	trimProtection(pdir)
	log.Info("升级前的数据库已备份", "file", name, "source", "system")
	return nil
}

// MarkAppVersion 数据库已由当前版本打开，记下版本号。
func MarkAppVersion(st *store.Store) error { return st.SetSetting(appVersionKey, AppVersion) }

// trimProtection 升级前的、操作前的各留最近 protectLimit 份。合在一起数的话，恢复几次旧版本的备份（每次启动又存一份升级前的），
// 恢复前存的那份最新的数据就被挤掉了。
func trimProtection(dir string) {
	n := map[bool]int{}
	for _, f := range listFiles(dir, protectNameRe) { // 新的在前
		up := strings.HasPrefix(f.Name, "pre-upgrade-")
		if n[up]++; n[up] > protectLimit {
			_ = os.Remove(filepath.Join(dir, f.Name))
		}
	}
}

func globAll(pats ...string) (out []string) {
	for _, p := range pats {
		m, _ := filepath.Glob(p)
		out = append(out, m...)
	}
	return
}
