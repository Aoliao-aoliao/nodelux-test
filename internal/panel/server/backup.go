package server

import (
	"compress/gzip"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"nodelux/internal/panel/store"
)

// 数据库备份：用一条只读连接做 VACUUM INTO 拿一致的快照，不占主连接。
// 备份列表放 data/backups，保护副本（恢复前自动保存）放 data/backups/protection。

var (
	backupNameRe  = regexp.MustCompile(`^nodelux-(?:auto-)?\d{8}-\d{6}(?:-\d+)?\.db(?:\.gz)?$`)
	autoNameRe    = regexp.MustCompile(`^nodelux-auto-\d{8}-\d{6}(?:-\d+)?\.db\.gz$`)
	protectNameRe = regexp.MustCompile(`^pre-(restore|upgrade|switch-database)-\d{8}-\d{6}\.db\.gz$`)
)

const protectLimit = 3 // 升级前的、操作前的各留几份

func (s *Server) dbPath() string     { return filepath.Join(s.cfg.DataDir, "nodelux.db") }
func (s *Server) backupDir() string  { return filepath.Join(s.cfg.DataDir, "backups") }
func (s *Server) protectDir() string { return filepath.Join(s.cfg.DataDir, "backups", "protection") }

// snapshotDB 把当前数据库一致地复制到 dst（未压缩）。
func (s *Server) snapshotDB(dst string) error {
	_ = os.Remove(dst)
	if s.store.IsPG() { // PostgreSQL：整库导出成一个 SQLite 文件，备份文件两种数据库通用
		return s.store.ExportSQLite(context.Background(), dst)
	}
	db, err := sql.Open("sqlite", "file:"+s.dbPath()+"?mode=ro&_pragma=busy_timeout(10000)")
	if err != nil {
		return err
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(`VACUUM INTO '` + strings.ReplaceAll(dst, "'", "''") + `'`); err != nil {
		return err
	}
	return os.Chmod(dst, 0o600)
}

// liteStrip 轻量备份：清空监控数据，只留表结构和业务配置。
var liteTables = []string{"metrics_m", "metrics_h", "nq_m", "nq_5m", "nq_h", "nq_d", "nq_http", "disk_h", "node_events",
	"notify_events", "notify_deliveries", "audit_logs", "sessions"}

func liteStrip(path string) error {
	db, err := sql.Open("sqlite", "file:"+path)
	if err != nil {
		return err
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	for _, t := range liteTables {
		_, _ = db.Exec(`DELETE FROM ` + t)
	}
	_, err = db.Exec(`VACUUM`)
	return err
}

func gzipFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	tmp := dst + ".part"
	out, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	zw := gzip.NewWriter(out)
	if _, err = io.Copy(zw, in); err == nil {
		err = zw.Close()
	}
	if cerr := out.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return os.Rename(tmp, dst)
}

// roomErr 备份、压缩数据库都要先写一份完整的副本：空间不够时说清楚要空出多少。
func (s *Server) roomErr(err error) error {
	if store.DiskFull(err) {
		return fmt.Errorf("硬盘剩余空间不够，要先写一份完整的副本，请至少空出 %s", mb(s.dbBytes()))
	}
	return err
}

func stamp(t time.Time) string { return t.In(cst).Format("20060102-150405") }

// ---------- 备份任务 ----------

type backupJob struct {
	ID          string         `json:"id"`
	Status      string         `json:"status"` // running / completed / failed
	Progress    int            `json:"progress"`
	Message     string         `json:"message"`
	Description string         `json:"description"`
	Error       string         `json:"error,omitempty"`
	Backup      map[string]any `json:"backup,omitempty"`
	StartedAt   int64          `json:"startedAt"`
	FinishedAt  int64          `json:"finishedAt,omitempty"`
}

var (
	bkMu   sync.Mutex
	bkJobs = map[string]*backupJob{}
	bkRun  sync.Mutex // 同一时间只跑一个备份
)

func setJob(j *backupJob, f func()) {
	bkMu.Lock()
	f()
	bkMu.Unlock()
}

// createBackup 生成一份备份到列表；syncWebDav 时顺带上传。返回文件名；本机备好了但没传上去时，原因在 davErr。
func (s *Server) createBackup(syncWebDav, auto bool, j *backupJob) (name string, davErr, err error) {
	bkRun.Lock()
	defer bkRun.Unlock()
	if err := os.MkdirAll(s.backupDir(), 0o700); err != nil {
		return "", nil, s.roomErr(err)
	}
	pre := "nodelux-"
	if auto {
		pre = "nodelux-auto-" // 定时任务生成的，自动保留只清理这类
	}
	name = pre + stamp(time.Now()) + ".db.gz"
	for i := 2; fileExists(filepath.Join(s.backupDir(), name)); i++ {
		name = fmt.Sprintf("%s%s-%d.db.gz", pre, stamp(time.Now()), i)
	}
	tmp := filepath.Join(s.backupDir(), ".snap-"+randHex(6)+".db")
	defer os.Remove(tmp)
	if j != nil {
		setJob(j, func() { j.Progress, j.Message = 20, "正在生成快照" })
	}
	if err := s.snapshotDB(tmp); err != nil {
		return "", nil, fmt.Errorf("生成快照失败：%w", s.roomErr(err))
	}
	if j != nil {
		setJob(j, func() { j.Progress, j.Message = 60, "正在压缩" })
	}
	if err := gzipFile(tmp, filepath.Join(s.backupDir(), name)); err != nil {
		return "", nil, fmt.Errorf("压缩失败：%w", s.roomErr(err))
	}
	if syncWebDav {
		if cfg := s.webdavCfg(); cfg.on() {
			if j != nil {
				setJob(j, func() { j.Progress, j.Message = 85, "正在同步 WebDAV" })
			}
			if davErr = s.webdavPut(cfg, name); davErr != nil {
				s.log.Warn("WebDAV 同步失败", "err", davErr, "source", "system")
			} else {
				s.retryDavDeletes()
			}
		}
	}
	return name, davErr, nil
}

func fileExists(p string) bool { _, err := os.Stat(p); return err == nil }

func (s *Server) startBackupJob(syncWebDav bool) *backupJob {
	j := &backupJob{ID: randHex(8), Status: "running", Message: "排队中", Description: "数据库备份", StartedAt: time.Now().Unix()}
	bkMu.Lock()
	for id, o := range bkJobs {
		if o.FinishedAt > 0 && time.Now().Unix()-o.FinishedAt > 3600 {
			delete(bkJobs, id)
		}
	}
	bkJobs[j.ID] = j
	bkMu.Unlock()
	go func() {
		name, davErr, err := s.createBackup(syncWebDav, false, j)
		setJob(j, func() {
			j.FinishedAt = time.Now().Unix()
			if err != nil {
				j.Status, j.Error, j.Message = "failed", err.Error(), "备份失败"
				return
			}
			j.Status, j.Progress, j.Message = "completed", 100, "备份完成"
			j.Backup = map[string]any{"name": name}
			if davErr != nil {
				j.Message = "本机已备份，但没有传到 WebDAV"
				j.Backup["webdavError"] = davErr.Error()
			}
		})
	}()
	return j
}

func jobView(j *backupJob) backupJob {
	bkMu.Lock()
	defer bkMu.Unlock()
	return *j
}

// ---------- 列表 ----------

type fileItem struct {
	Name  string
	Size  int64
	MTime time.Time
}

func listFiles(dir string, re *regexp.Regexp) []fileItem {
	ents, _ := os.ReadDir(dir)
	var out []fileItem
	for _, e := range ents {
		if e.IsDir() || !re.MatchString(e.Name()) {
			continue
		}
		if fi, err := e.Info(); err == nil {
			out = append(out, fileItem{e.Name(), fi.Size(), fi.ModTime()})
		}
	}
	sort.Slice(out, func(a, b int) bool { return out[a].MTime.After(out[b].MTime) })
	return out
}

func (s *Server) backupList() []map[string]any {
	synced := s.webdavSynced()
	cfg := s.webdavCfg()
	var out []map[string]any
	for _, f := range listFiles(s.backupDir(), backupNameRe) {
		_, onDav := synced[f.Name]
		out = append(out, map[string]any{"name": f.Name, "size": f.Size, "mtime": f.MTime.UnixMilli(), "dbType": s.store.Kind,
			"downloadUrl": "/api/admin/database-backups/download/" + f.Name,
			"storage":     map[string]any{"local": true, "webdav": cfg.on() && onDav}})
	}
	if out == nil {
		out = []map[string]any{}
	}
	return out
}

// pruneBackups 只保留最近 keep 份本地备份。cleanDav 时远程的一起删；最近没传上去的话先记下，等传成功了再删，免得远程一份不剩。
func (s *Server) pruneBackups(keep int, cleanDav, autoOnly bool) (deleted []string, freed int64, failed []string) {
	re := backupNameRe
	if autoOnly {
		re = autoNameRe
	}
	files := listFiles(s.backupDir(), re)
	if keep < 1 || len(files) <= keep {
		return []string{}, 0, []string{}
	}
	davDown := s.davError() != ""
	for _, f := range files[keep:] {
		if err := os.Remove(filepath.Join(s.backupDir(), f.Name)); err != nil {
			failed = append(failed, f.Name)
			continue
		}
		deleted = append(deleted, f.Name)
		freed += f.Size
		if !cleanDav {
			continue
		}
		if davDown {
			s.queueDavDelete(f.Name)
		} else if err := s.webdavDelete(f.Name); err != nil {
			davDown = true
			s.log.Warn("WebDAV 上的旧备份没删掉，之后再试", "err", err, "source", "system")
		}
	}
	if deleted == nil {
		deleted = []string{}
	}
	if failed == nil {
		failed = []string{}
	}
	return
}

// saveProtection 恢复、切换数据库之前给当前库存一份保护副本。
func (s *Server) saveProtection(kind string) (string, error) {
	if err := os.MkdirAll(s.protectDir(), 0o700); err != nil {
		return "", s.roomErr(err)
	}
	name := "pre-" + kind + "-" + stamp(time.Now()) + ".db.gz"
	tmp := filepath.Join(s.protectDir(), ".snap-"+randHex(6)+".db")
	defer os.Remove(tmp)
	if err := s.snapshotDB(tmp); err != nil {
		return "", s.roomErr(err)
	}
	if err := gzipFile(tmp, filepath.Join(s.protectDir(), name)); err != nil {
		return "", s.roomErr(err)
	}
	trimProtection(s.protectDir())
	return name, nil
}

// ---------- WebDAV ----------

type webdavConfig struct {
	Enabled  bool   `json:"enabled"`
	BaseURL  string `json:"baseUrl"`
	Username string `json:"username"`
	Password string `json:"password"`
	RootPath string `json:"rootPath"`
}

const davDefaultRoot = "/nodelux/database-backups"

// on 真的在用：开着，并且填了地址。没设置过的开关默认是开的，但地址还空着，不算启用。
func (c webdavConfig) on() bool { return c.Enabled && c.BaseURL != "" }

// samePlace 两份配置指向同一个远程目录
func (c webdavConfig) samePlace(o webdavConfig) bool {
	return c.BaseURL == o.BaseURL && c.Username == o.Username && c.RootPath == o.RootPath
}

func (s *Server) webdavCfg() webdavConfig {
	v := webdavConfig{Enabled: true, RootPath: davDefaultRoot} // 没设置过的开关默认开着，填好地址保存就能用
	_, _ = s.store.GetSetting("backup.webdav", &v)
	if v.RootPath == "" {
		v.RootPath = davDefaultRoot
	}
	return v
}

func (s *Server) webdavSynced() map[string]int64 {
	m := map[string]int64{}
	_, _ = s.store.GetSetting("backup.webdav_synced", &m)
	return m
}

var davMu sync.Mutex

func (s *Server) markSynced(name string, on bool) {
	davMu.Lock()
	defer davMu.Unlock()
	m := s.webdavSynced()
	if on {
		m[name] = time.Now().Unix()
	} else {
		delete(m, name)
	}
	_ = s.store.SetSetting("backup.webdav_synced", m)
}

// forgetSynced 换了远程目录：以前传的不在新地方，同步记录清空，要的话再补传。
func (s *Server) forgetSynced() error {
	davMu.Lock()
	defer davMu.Unlock()
	return errors.Join(s.store.DeleteSetting("backup.webdav_synced"), s.store.DeleteSetting("backup.webdav_delete"))
}

func (s *Server) setDavError(e string) {
	_ = s.store.SetSetting("backup.webdav_error", e)
}

func (s *Server) davError() string {
	e := ""
	_, _ = s.store.GetSetting("backup.webdav_error", &e)
	return e
}

func davURL(cfg webdavConfig, parts ...string) string {
	u := strings.TrimRight(cfg.BaseURL, "/")
	for _, p := range strings.Split(strings.Trim(cfg.RootPath, "/"), "/") {
		if p != "" {
			u += "/" + url.PathEscape(p)
		}
	}
	for _, p := range parts {
		u += "/" + url.PathEscape(p)
	}
	return u
}

// davError WebDAV 返回的错误状态。
type davError struct {
	code int
	text string
}

func (e *davError) Error() string { return fmt.Sprintf("%s（HTTP %d）", e.text, e.code) }

func davCode(err error) int {
	var e *davError
	if errors.As(err, &e) {
		return e.code
	}
	return 0
}

// davTimeout 一次请求最多等多久：备份大、网速慢时按每秒 128 KB 算，不能一律 10 分钟就掐断。
func davTimeout(size int64) time.Duration {
	return 10*time.Minute + time.Duration(max(size, 0)>>17)*time.Second
}

// davDo 发一个请求；连不上或返回失败状态都算错误。
func davDo(ctx context.Context, cfg webdavConfig, method, u string, body io.Reader, size int64) error {
	req, err := http.NewRequestWithContext(ctx, method, u, body)
	if err != nil {
		return err
	}
	if size >= 0 {
		req.ContentLength = size
	}
	if cfg.Username != "" || cfg.Password != "" {
		req.SetBasicAuth(cfg.Username, cfg.Password)
	}
	c := &http.Client{Timeout: davTimeout(size), CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := c.Do(req)
	if err != nil {
		var ue *url.Error
		if errors.As(err, &ue) {
			if ue.Timeout() {
				return errors.New("连接超时")
			}
			err = ue.Err // 不带网址
		}
		return errors.New("连不上：" + zhNetErr(err))
	}
	resp.Body.Close()
	c2 := resp.StatusCode
	bad := func(text string) error { return &davError{c2, text} }
	switch {
	case c2 < 300, c2 == 404 && method == http.MethodDelete: // 要删的本来就没有
		return nil
	case c2 < 400:
		return bad("地址跳转到了别处，请填跳转后的地址")
	case c2 == 401:
		return bad("用户名或密码不对")
	case c2 == 403:
		return bad("没有写入权限")
	case c2 == 404, c2 == 409:
		return bad("远程目录不存在，也建不了（或者没有写入权限），请核对地址和根目录")
	case c2 == 405:
		return bad("这个地址不能上传文件，请核对是不是 WebDAV 地址，或者看看远程空间是不是满了")
	case c2 == 413:
		return bad("备份超过了服务器允许上传的大小，请把 WebDAV 服务（或它前面的 Nginx）的上传上限调大")
	case c2 == 429:
		return bad("登录失败次数太多，服务器暂时不让登录，过一阵再试")
	case c2 == 500:
		return bad("对方服务器出错，多半是目录没有写入权限或者空间满了")
	case c2 == 507:
		return bad("远程空间不够")
	}
	return fmt.Errorf("WebDAV 返回 HTTP %d", c2)
}

// davPut 上传一个文件，先逐级创建远程目录（已经有的会返回失败状态，不用管）。
// 密码不对就不再往下试：每个请求都算一次登录失败，几次就会被有的服务器（如 Nextcloud）封住，改对了也登不上。
func davPut(ctx context.Context, cfg webdavConfig, name string, body io.Reader, size int64) error {
	base := strings.TrimRight(cfg.BaseURL, "/")
	var dirErr error
	for _, p := range strings.Split(strings.Trim(cfg.RootPath, "/"), "/") {
		if p != "" {
			base += "/" + url.PathEscape(p)
			dirErr = davDo(ctx, cfg, "MKCOL", base+"/", nil, 0)
			if c := davCode(dirErr); c == 401 || c == 429 {
				return dirErr
			}
		}
	}
	err := davDo(ctx, cfg, http.MethodPut, davURL(cfg, name), body, size)
	if c, d := davCode(err), davCode(dirErr); (c == 404 || c == 409) && (d == 403 || d == 507) {
		return dirErr // 目录没建成，真正的原因在建目录那一步
	}
	if err != nil {
		return err
	}
	return davStored(ctx, cfg, davURL(cfg, name), size)
}

// davStored 对方说上传成功以后再看一眼远程的文件：地址打错时，有的网站对什么都回「成功」加一个网页，其实什么都没存。
// 只有确实能看出不对才算失败；查不了的（跳转到网盘直链、不支持查询）当作传好了。
func davStored(ctx context.Context, cfg webdavConfig, u string, size int64) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodHead, u, nil)
	if err != nil {
		return nil
	}
	req.SetBasicAuth(cfg.Username, cfg.Password)
	c := &http.Client{Timeout: 20 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := c.Do(req)
	if err != nil {
		return nil
	}
	resp.Body.Close()
	page := strings.HasPrefix(resp.Header.Get("Content-Type"), "text/html")
	if resp.StatusCode != http.StatusOK || !page && (resp.ContentLength < 0 || resp.ContentLength == size) {
		return nil
	}
	return errors.New("对方说上传成功，但文件并没有存好，请核对是不是 WebDAV 地址")
}

// webdavCheck 真的连一次：在远程目录里写一个小文件再删掉。
func webdavCheck(cfg webdavConfig) error {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if err := davPut(ctx, cfg, "nodelux-check.txt", strings.NewReader("nodelux"), 7); err != nil {
		return err
	}
	_ = davDo(ctx, cfg, http.MethodDelete, davURL(cfg, "nodelux-check.txt"), nil, 0)
	return nil
}

// webdavPut 上传一份备份；远程目录不存在时逐级创建。
func (s *Server) webdavPut(cfg webdavConfig, name string) error {
	if cfg.BaseURL == "" {
		return errors.New("未配置 WebDAV 地址")
	}
	f, err := os.Open(filepath.Join(s.backupDir(), name))
	if err != nil {
		return err
	}
	defer f.Close()
	fi, _ := f.Stat()
	if err := davPut(context.Background(), cfg, name, f, fi.Size()); err != nil {
		s.setDavError(err.Error())
		return err
	}
	s.setDavError("")
	s.markSynced(name, true)
	return nil
}

func davRemove(cfg webdavConfig, name string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	return davDo(ctx, cfg, http.MethodDelete, davURL(cfg, name), nil, 0)
}

// webdavDelete 删除远程的那一份；没删掉就记下来，之后自动再试。
func (s *Server) webdavDelete(name string) error {
	cfg := s.webdavCfg()
	if _, ok := s.webdavSynced()[name]; ok && cfg.on() {
		if err := davRemove(cfg, name); err != nil {
			s.queueDavDelete(name)
			return err
		}
	}
	s.markSynced(name, false)
	return nil
}

// davPending 远程还没删掉的备份：文件名 → 记下的时间。
func (s *Server) davPending() map[string]int64 {
	m := map[string]int64{}
	_, _ = s.store.GetSetting("backup.webdav_delete", &m)
	return m
}

func (s *Server) queueDavDelete(name string) {
	davMu.Lock()
	defer davMu.Unlock()
	if _, ok := s.webdavSynced()[name]; !ok {
		return
	}
	m := s.davPending()
	if m[name] == 0 {
		m[name] = time.Now().Unix()
		_ = s.store.SetSetting("backup.webdav_delete", m)
	}
}

// retryDavDeletes 再删一次上次没删掉的远程备份；一个月还删不掉就不管了。
func (s *Server) retryDavDeletes() {
	cfg := s.webdavCfg()
	if !cfg.on() {
		return
	}
	for name, at := range s.davPending() {
		if davRemove(cfg, name) != nil && time.Now().Unix()-at < 30*86400 {
			return
		}
		s.markSynced(name, false)
		davMu.Lock()
		m := s.davPending()
		delete(m, name)
		_ = s.store.SetSetting("backup.webdav_delete", m)
		davMu.Unlock()
	}
}

// ---------- 下载 ----------

func serveFileDownload(w http.ResponseWriter, path, name string) {
	f, err := os.Open(path)
	if err != nil {
		fail(w, 404, "NOT_FOUND", "备份不存在")
		return
	}
	defer f.Close()
	fi, _ := f.Stat()
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", `attachment; filename="`+name+`"`)
	w.Header().Set("Content-Length", fmt.Sprint(fi.Size()))
	w.Header().Set("Cache-Control", "no-store")
	_, _ = io.Copy(w, f)
}

// downloadCurrent 下载当前数据库：full 原始 .db，gz 压缩，lite 去掉监控数据后压缩。
// exported 数据库被下载时发安全通知。
// 下载数据库、备份和查看保存的 SSH 密码不一样：操作记录写不进去时也照样给下载（那边是不给看，见 unrecorded）。
// 写不进去多半是硬盘满了、出错了，正是最需要把数据拿出来的时候；这次下载会记在运行日志里。
func (s *Server) exported(r *http.Request, what string) {
	go s.securityEvent("sensitiveExport", "数据库已被下载", what+" 已被管理员下载（来源 IP "+clientIP(r)+"）。不是你本人操作的话，请尽快修改密码")
}

func (s *Server) downloadCurrent(kind string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if s.needReauth(w, r) {
			return
		}
		dir := filepath.Join(s.cfg.DataDir, "restore")
		_ = os.MkdirAll(dir, 0o700)
		tmp := filepath.Join(dir, ".dl-"+randHex(6)+".db")
		defer os.Remove(tmp)
		if err := s.snapshotDB(tmp); err != nil {
			fail(w, 500, "BACKUP_FAILED", "生成快照失败："+s.roomErr(err).Error(), err)
			return
		}
		name := "nodelux-" + stamp(time.Now())
		if kind == "lite" && s.store.IsPG() {
			fail(w, 400, "LITE_UNSUPPORTED", "PostgreSQL 不支持轻量备份，请选压缩备份或完整备份")
			return
		}
		if kind == "lite" {
			if err := liteStrip(tmp); err != nil {
				fail(w, 500, "BACKUP_FAILED", "生成轻量备份失败", err)
				return
			}
			name += "-lite"
		}
		s.audit(r, "database_exported", map[string]any{"kind": kind})
		s.exported(r, "当前数据库")
		if kind == "full" {
			serveFileDownload(w, tmp, name+".db")
			return
		}
		gz := tmp + ".gz"
		defer os.Remove(gz)
		if err := gzipFile(tmp, gz); err != nil {
			fail(w, 500, "BACKUP_FAILED", "压缩失败", err)
			return
		}
		serveFileDownload(w, gz, name+".db.gz")
	}
}

// ---------- 路由 ----------

func (s *Server) backupRoutes(a func(string, http.HandlerFunc)) {
	a("GET /api/admin/database-backups", func(w http.ResponseWriter, r *http.Request) {
		cfg := s.webdavCfg()
		var e any
		if cfg.on() {
			if de := s.davError(); de != "" {
				e = de
			}
		}
		ok(w, map[string]any{"backups": s.backupList(), "webdav": map[string]any{"enabled": cfg.on(), "error": e}})
	})
	a("POST /api/admin/database-backups", func(w http.ResponseWriter, r *http.Request) {
		j := s.startBackupJob(true)
		s.audit(r, "database_backup_created", nil)
		okMsg(w, "已开始备份", map[string]any{"jobId": j.ID, "job": jobView(j)})
	})
	a("GET /api/admin/database-backups/jobs/{id}", func(w http.ResponseWriter, r *http.Request) {
		bkMu.Lock()
		j := bkJobs[r.PathValue("id")]
		bkMu.Unlock()
		if j == nil {
			fail(w, 404, "NOT_FOUND", "备份任务不存在或已过期")
			return
		}
		ok(w, jobView(j))
	})
	a("GET /api/admin/database-backups/download/{name}", func(w http.ResponseWriter, r *http.Request) {
		name := r.PathValue("name")
		if !backupNameRe.MatchString(name) {
			fail(w, 404, "NOT_FOUND", "备份不存在")
			return
		}
		if s.needReauth(w, r) {
			return
		}
		path := filepath.Join(s.backupDir(), name)
		if !fileExists(path) { // 没有这个文件：不记成下载过，也不发「数据库被下载」的通知
			fail(w, 404, "NOT_FOUND", "备份不存在")
			return
		}
		s.audit(r, "database_backup_downloaded", map[string]any{"name": name})
		s.exported(r, "备份文件 "+name)
		serveFileDownload(w, path, name)
	})
	a("GET /api/admin/database-backups/protection/download/{name}", func(w http.ResponseWriter, r *http.Request) {
		name := r.PathValue("name")
		if !protectNameRe.MatchString(name) {
			fail(w, 404, "NOT_FOUND", "备份不存在")
			return
		}
		if s.needReauth(w, r) {
			return
		}
		path := filepath.Join(s.protectDir(), name)
		if !fileExists(path) {
			fail(w, 404, "NOT_FOUND", "备份不存在")
			return
		}
		s.audit(r, "database_backup_downloaded", map[string]any{"name": name, "kind": "protection"})
		s.exported(r, "保护副本 "+name)
		serveFileDownload(w, path, name)
	})
	a("DELETE /api/admin/database-backups/{name}", func(w http.ResponseWriter, r *http.Request) {
		name := r.PathValue("name")
		if !backupNameRe.MatchString(name) {
			fail(w, 404, "NOT_FOUND", "备份不存在")
			return
		}
		if err := os.Remove(filepath.Join(s.backupDir(), name)); err != nil {
			fail(w, 404, "NOT_FOUND", "备份不存在")
			return
		}
		derr := s.webdavDelete(name)
		s.audit(r, "database_backup_deleted", map[string]any{"name": name})
		if derr != nil {
			okMsg(w, "本机备份已删除，WebDAV 上的没删掉", map[string]any{"webdavError": derr.Error()})
			return
		}
		okMsg(w, "已删除备份", nil)
	})
	a("POST /api/admin/database-backups/{name}/sync-webdav", func(w http.ResponseWriter, r *http.Request) {
		name := r.PathValue("name")
		if !backupNameRe.MatchString(name) || !fileExists(filepath.Join(s.backupDir(), name)) {
			fail(w, 404, "NOT_FOUND", "备份不存在")
			return
		}
		cfg := s.webdavCfg()
		if !cfg.on() {
			fail(w, 400, "WEBDAV_DISABLED", "未启用 WebDAV")
			return
		}
		if err := s.webdavPut(cfg, name); err != nil {
			fail(w, 424, "WEBDAV_FAILED", "同步失败："+err.Error())
			return
		}
		okMsg(w, "已同步到 WebDAV", map[string]any{"synced": true})
	})
	a("POST /api/admin/database-backups/actions/prune", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Keep int `json:"keep"`
		}
		_ = readJSON(r, &body)
		if body.Keep < 1 || body.Keep > 1000 {
			fail(w, 400, "INVALID_KEEP", "保留份数需为 1–1000")
			return
		}
		del, freed, failed := s.pruneBackups(body.Keep, false, false) // 只清本机的，WebDAV 上的副本不动
		s.audit(r, "database_backups_pruned", map[string]any{"keep": body.Keep, "deleted": len(del)})
		ok(w, map[string]any{"deleted": del, "freedBytes": freed, "failed": failed})
	})
	a("GET /api/admin/database-backups/protection", func(w http.ResponseWriter, r *http.Request) {
		list := []map[string]any{}
		for _, f := range listFiles(s.protectDir(), protectNameRe) {
			cat, reason := "pre-restore", "restore"
			if strings.HasPrefix(f.Name, "pre-upgrade-") {
				cat, reason = "pre-upgrade", "upgrade"
			} else if strings.HasPrefix(f.Name, "pre-switch-database-") {
				reason = "switch-database"
			}
			list = append(list, map[string]any{"name": f.Name, "size": f.Size, "createdAt": f.MTime.Unix(), "category": cat,
				"dbType": s.store.Kind, "format": "sqlite", "reason": reason,
				"downloadUrl": "/api/admin/database-backups/protection/download/" + f.Name})
		}
		ok(w, map[string]any{"backups": list, "limit": protectLimit, "spaceShort": false, "notice": nil})
	})
	a("GET /api/admin/db/export-preflight", func(w http.ResponseWriter, r *http.Request) {
		if s.needReauth(w, r) { // 先在这里弹验证框；等浏览器跳到下载地址才发现没验证，就只能看到一段报错代码
			return
		}
		ok(w, map[string]any{"passed": true, "items": []any{}})
	})
	a("POST /api/admin/db/export-preflight/handle", func(w http.ResponseWriter, r *http.Request) {
		okMsg(w, "无需处理", map[string]any{"message": "无需处理", "preflight": map[string]any{"passed": true, "items": []any{}}})
	})
	a("GET /admin/db/backup", s.downloadCurrent("full"))
	a("GET /admin/db/backup.gz", s.downloadCurrent("gz"))
	a("GET /admin/db/backup-lite", s.downloadCurrent("lite"))
}
