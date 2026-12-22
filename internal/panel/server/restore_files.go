package server

import (
	"database/sql"
	"encoding/json"
	"os"
	"path/filepath"
	"time"
)

// 备份、恢复、换库的临时文件和硬盘空间。

// previousKeep 恢复时换下来的旧数据库留多久（保护副本里另有一份压缩的）。
const previousKeep = 7 * 24 * time.Hour

// SweepLeftovers 启动时清掉上次备份、恢复、下载、换库做到一半就中断留下的临时文件。
// 只能在开始接受请求之前调用：正在进行的任务用的也是这些文件名。
func SweepLeftovers(dataDir string) {
	rdir, bdir := filepath.Join(dataDir, "restore"), filepath.Join(dataDir, "backups")
	pats := []string{
		filepath.Join(rdir, "upload-*.part"), filepath.Join(rdir, ".dl-*.db*"),
		filepath.Join(bdir, ".snap-*.db*"), filepath.Join(bdir, "*.part"),
		filepath.Join(bdir, "protection", ".snap-*.db*"), filepath.Join(bdir, "protection", "*.part"),
		filepath.Join(dataDir, ".switch-*.db*"),
	}
	if !fileExists(filepath.Join(rdir, restorePend)) { // 有待恢复标记时，准备好的文件还要用
		pats = append(pats, filepath.Join(rdir, "stage-*.db*"))
	}
	for _, f := range globAll(pats...) {
		_ = os.Remove(f)
	}
}

// dropPreviousDB 恢复过去满 7 天、新库一直正常，就删掉换下来的旧数据库。
func dropPreviousDB(dataDir string, now time.Time) {
	dir := filepath.Join(dataDir, "restore")
	fi, err := os.Stat(filepath.Join(dir, restoreStatus)) // 每次恢复都会重写这个文件
	if err != nil || now.Sub(fi.ModTime()) < previousKeep || fileExists(filepath.Join(dir, restorePend)) {
		return
	}
	for _, suf := range []string{"-wal", "-shm", ""} {
		_ = os.Remove(filepath.Join(dir, "previous.db"+suf))
	}
}

// upgradeCopySize 恢复这份库之后，启动时还要给它留一份副本，至少需要多少字节；不用留就是 0。
func upgradeCopySize(path string) int64 {
	db, err := sql.Open("sqlite", "file:"+path+"?mode=ro")
	if err != nil {
		return 0
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	var raw, from string
	if db.QueryRow(`SELECT v FROM settings WHERE k=?`, appVersionKey).Scan(&raw) == nil {
		_ = json.Unmarshal([]byte(raw), &from)
	}
	if from == AppVersion {
		return 0
	}
	var pages, idle, size int64
	_ = db.QueryRow(`PRAGMA page_count`).Scan(&pages)
	_ = db.QueryRow(`PRAGMA freelist_count`).Scan(&idle)
	_ = db.QueryRow(`PRAGMA page_size`).Scan(&size)
	return (pages - idle) * size
}
