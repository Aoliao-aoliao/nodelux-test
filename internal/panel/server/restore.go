package server

import (
	"bytes"
	"compress/gzip"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"nodelux/internal/panel/store"
)

// 恢复数据库的流程（和前端约定一致）：
//  1. 选备份（列表 / 保护副本 / 上传文件）→ 后台准备：复制或解压到 data/restore/stage-*.db，检查完整性 → 预览
//  2. 确认恢复 → 先给当前库存保护副本 → 写 data/restore/pending.json → 进程退出由 systemd 拉起
//  3. 启动时 ApplyPendingRestore 换库；新库打不开就换回旧库

const (
	uploadChunk   = 8 << 20
	uploadMax     = 2 << 30 // 上传文件最大 2GB
	sqliteMagic   = "SQLite format 3\x00"
	stageTTL      = time.Hour
	uploadTTL     = 24 * time.Hour
	restoreStatus = "status.json"
	restorePend   = "pending.json"
)

var (
	idRe       = regexp.MustCompile(`^[0-9a-f]{8,64}$`)
	restoreExt = []string{".db", ".db.gz", ".gz"}
)

type uploadSess struct {
	ID        string
	Name      string
	Size      int64
	Next      int
	Total     int
	Path      string
	UpdatedAt time.Time
}

type prepJob struct {
	ID        string
	Status    string // running / ready / failed
	Stage     string
	Message   string
	Error     string
	Done      int64
	Total     int64
	Path      string
	Probe     string
	Preview   map[string]any
	CreatedAt time.Time
}

type restoreTask struct {
	Status  string
	Message string
	Error   string
}

var (
	rsMu      sync.Mutex
	rsUploads = map[string]*uploadSess{}
	rsJobs    = map[string]*prepJob{}
	rsTasks   = map[string]*restoreTask{}
	rsBusy    bool
)

func (s *Server) restoreDir() string { return filepath.Join(s.cfg.DataDir, "restore") }

// gcRestore 清掉过期的上传和准备文件（调用方持有 rsMu）。
func gcRestore() {
	now := time.Now()
	for id, j := range rsJobs {
		if now.Sub(j.CreatedAt) > stageTTL && j.Status != "running" {
			_ = os.Remove(j.Path)
			delete(rsJobs, id)
		}
	}
	for id, u := range rsUploads {
		if now.Sub(u.UpdatedAt) > uploadTTL {
			_ = os.Remove(u.Path)
			delete(rsUploads, id)
		}
	}
}

// ---------- 准备 ----------

type progressWriter struct {
	j *prepJob
	n int64
}

func (p *progressWriter) Write(b []byte) (int, error) {
	p.n += int64(len(b))
	rsMu.Lock()
	p.j.Done = p.n
	rsMu.Unlock()
	return len(b), nil
}

// unpackRoom 准备文件最多能有多大：不能把硬盘写满，给正在用的数据库留 200MB。读不到剩余空间时按 4GB 算。
// 不能写死一个大小：几百台节点的数据库有好几 GB，面板自己做的备份会恢复不了。
var unpackRoom = func(dir string) int64 {
	if free, okF := diskFree(dir); okF {
		return max(free-200<<20, 0)
	}
	return 4 << 30
}

// stageCopy 把源文件复制（gzip 的就解压）到 dst，并检查是 SQLite 文件。
func stageCopy(src, dst string, j *prepJob) error {
	in, err := os.Open(src)
	if err != nil {
		return errors.New("备份文件不存在")
	}
	defer in.Close()
	head := make([]byte, 2)
	n, _ := io.ReadFull(in, head)
	if _, err := in.Seek(0, io.SeekStart); err != nil {
		return err
	}
	var rd io.Reader = in
	if fi, err := in.Stat(); err == nil {
		rsMu.Lock()
		j.Total = fi.Size()
		rsMu.Unlock()
	}
	if n == 2 && head[0] == 0x1f && head[1] == 0x8b {
		rsMu.Lock()
		j.Stage = "extract"
		rsMu.Unlock()
		zr, err := gzip.NewReader(in)
		if err != nil {
			return errors.New("压缩文件损坏")
		}
		defer zr.Close()
		rd = zr
	} else {
		rsMu.Lock()
		j.Stage = "copy"
		rsMu.Unlock()
	}
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	pw, room := &progressWriter{j: j}, unpackRoom(filepath.Dir(dst))
	written, err := io.Copy(io.MultiWriter(out, pw), io.LimitReader(rd, room+1))
	if cerr := out.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return errors.New("读取备份失败：" + whyText(err))
	}
	if written > room {
		if room <= 0 {
			return errors.New("硬盘剩余空间不够：要给正在用的数据库留出 200 MB，先清理一些空间再恢复")
		}
		return fmt.Errorf("硬盘剩余空间不够：解压出来超过了 %s，先清理一些空间再恢复", mb(room))
	}
	f, err := os.Open(dst)
	if err != nil {
		return err
	}
	defer f.Close()
	h := make([]byte, 16)
	if _, err := io.ReadFull(f, h); err != nil || !bytes.Equal(h, []byte(sqliteMagic)) {
		return errors.New("不是 Nodelux 的 SQLite 数据库备份")
	}
	return nil
}

// inspectDB 检查完整性和表结构，返回节点数和数据版本。
func inspectDB(path string) (servers int, ver int, err error) {
	db, err := sql.Open("sqlite", "file:"+path+"?mode=ro")
	if err != nil {
		return 0, 0, err
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	var chk string
	if err := db.QueryRow(`PRAGMA quick_check`).Scan(&chk); err != nil || chk != "ok" {
		return 0, 0, errors.New("数据库完整性检查未通过")
	}
	var n int
	_ = db.QueryRow(`SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN ('servers','settings','groups','sessions')`).Scan(&n)
	if n != 4 {
		return 0, 0, errors.New("不是 Nodelux 的数据库备份（缺少必要的表）")
	}
	_ = db.QueryRow(`SELECT count(*) FROM servers`).Scan(&servers)
	var v string
	if db.QueryRow(`SELECT v FROM settings WHERE k='schema_version'`).Scan(&v) == nil {
		ver, _ = strconv.Atoi(strings.Trim(v, `"`))
	}
	return servers, ver, nil
}

func (s *Server) startPrep(src, kind, name string, created time.Time) *prepJob {
	j := &prepJob{ID: randHex(8), Status: "running", Stage: "copy", CreatedAt: time.Now(),
		Path: filepath.Join(s.restoreDir(), "stage-"+randHex(8)+".db")}
	rsMu.Lock()
	gcRestore()
	rsJobs[j.ID] = j
	rsMu.Unlock()
	go func() {
		failJob := func(e string) {
			_ = os.Remove(j.Path)
			rsMu.Lock()
			j.Status, j.Error = "failed", e
			rsMu.Unlock()
		}
		if err := stageCopy(src, j.Path, j); err != nil {
			failJob(err.Error())
			return
		}
		rsMu.Lock()
		j.Stage = "check"
		rsMu.Unlock()
		servers, ver, err := inspectDB(j.Path)
		if err != nil {
			failJob(err.Error())
			return
		}
		if ver > store.SchemaVersion() {
			failJob(fmt.Sprintf("备份来自更新的版本（数据版本 %d，当前 %d），先升级面板再恢复", ver, store.SchemaVersion()))
			return
		}
		fi, _ := os.Stat(j.Path)
		source := map[string]any{"kind": kind, "name": name, "storage": "local"}
		if kind == "protection" {
			source["category"] = "pre-restore"
		}
		if !created.IsZero() {
			source["createdAt"] = created.UnixMilli()
		}
		pv := map[string]any{"source": source, "file": map[string]any{"size": fi.Size()},
			"tableCountsPreview": map[string]any{"servers": servers}, "restoreMode": s.store.Kind}
		if ver < store.SchemaVersion() {
			source["versionNote"] = "备份来自较早的版本，恢复后会自动升级数据结构"
		}
		rsMu.Lock()
		j.Probe = randHex(16)
		pv["probeCode"] = j.Probe
		j.Preview = pv
		j.Status = "ready"
		if kind == "upload" { // 内容已经在准备文件里，上传的原件不用再占地方
			for id, u := range rsUploads {
				if u.Path == src {
					delete(rsUploads, id)
				}
			}
			_ = os.Remove(src)
		}
		rsMu.Unlock()
	}()
	return j
}

// ---------- 启动时换库 ----------

type pendingRestore struct {
	RestoreID   string `json:"restoreId"`
	File        string `json:"file"`
	PreOpBackup bool   `json:"preOpBackup"`
	At          int64  `json:"at"`
}

// ApplyPendingRestore 启动时调用（打开数据库之前）。有待恢复的库就换上，
// 返回 rollback：新库用不了时调用它换回旧库，why 是给用户看的原因。
func ApplyPendingRestore(dataDir string) (restoreID string, rollback func(why string) error, err error) {
	if store.Mode(dataDir) == store.KindPG {
		return "", nil, nil // PostgreSQL 在连上库之后由 ApplyPendingRestorePG 导入
	}
	dir := filepath.Join(dataDir, "restore")
	b, err := os.ReadFile(filepath.Join(dir, restorePend))
	if err != nil {
		return "", nil, nil
	}
	defer os.Remove(filepath.Join(dir, restorePend)) // 换完才删标记：换到一半断电，下次启动接着换
	var p pendingRestore
	if err := json.Unmarshal(b, &p); err != nil || !idRe.MatchString(p.RestoreID) {
		return "", nil, errors.New("恢复标记无效")
	}
	src := filepath.Join(dir, filepath.Base(p.File))
	if !strings.HasPrefix(filepath.Base(p.File), "stage-") || !fileExists(src) {
		writeRestoreStatus(dir, p, false, "待恢复文件不存在")
		return p.RestoreID, nil, errors.New("待恢复文件不存在")
	}
	db := filepath.Join(dataDir, "nodelux.db")
	prev := filepath.Join(dir, "previous.db")
	if fileExists(db) || !fileExists(prev) { // 上次换到一半：旧库已经挪到 previous.db，不能删
		_ = os.Remove(prev)
		_ = os.Remove(prev + "-wal")
		if err := os.Rename(db, prev); err != nil && !os.IsNotExist(err) {
			writeRestoreStatus(dir, p, false, err.Error())
			return p.RestoreID, nil, err
		}
	}
	// 旧库的 WAL 必须一起挪走，否则会被套到新库上
	_ = os.Rename(db+"-wal", prev+"-wal")
	_ = os.Remove(db + "-shm")
	if err := os.Rename(src, db); err != nil {
		_ = os.Rename(prev, db)
		_ = os.Rename(prev+"-wal", db+"-wal")
		writeRestoreStatus(dir, p, false, err.Error())
		return p.RestoreID, nil, err
	}
	_ = os.Chmod(db, 0o600)
	writeRestoreStatus(dir, p, true, "")
	return p.RestoreID, func(why string) error {
		_ = os.Remove(db + "-wal")
		_ = os.Remove(db + "-shm")
		if err := os.Rename(prev, db); err != nil {
			return err
		}
		_ = os.Rename(prev+"-wal", db+"-wal")
		writeRestoreStatus(dir, p, false, why+"，已换回原数据库")
		return nil
	}, nil
}

// ApplyPendingRestorePG 用 PostgreSQL 时：启动连上库后，把待恢复的备份（SQLite 文件）整库导入。
// 导入在一个事务里，失败则数据库保持原样。
func ApplyPendingRestorePG(st *store.Store) (restoreID string, err error) {
	dir := filepath.Join(st.Dir, "restore")
	b, err := os.ReadFile(filepath.Join(dir, restorePend))
	if err != nil {
		return "", nil
	}
	_ = os.Remove(filepath.Join(dir, restorePend))
	var p pendingRestore
	if err := json.Unmarshal(b, &p); err != nil || !idRe.MatchString(p.RestoreID) {
		return "", errors.New("恢复标记无效")
	}
	src := filepath.Join(dir, filepath.Base(p.File))
	if !strings.HasPrefix(filepath.Base(p.File), "stage-") || !fileExists(src) {
		writeRestoreStatus(dir, p, false, "待恢复文件不存在")
		return p.RestoreID, errors.New("待恢复文件不存在")
	}
	defer func() {
		for _, suf := range []string{"", "-wal", "-shm"} {
			_ = os.Remove(src + suf)
		}
	}()
	const kept = "，原数据库没有改动"
	sdb, err := store.OpenSQLiteRaw(src, false)
	if err != nil {
		writeRestoreStatus(dir, p, false, "备份里的数据库打不开："+err.Error()+kept)
		return p.RestoreID, err
	}
	defer sdb.Close()
	// 备份来自旧版本时先补齐表结构
	if err := store.InitSchema(sdb); err != nil {
		writeRestoreStatus(dir, p, false, "备份里的数据库打不开："+err.Error()+kept)
		return p.RestoreID, err
	}
	if _, err := store.CopyAll(context.Background(), sdb, store.KindSQLite, st.DB, store.KindPG, nil); err != nil {
		writeRestoreStatus(dir, p, false, "导入 PostgreSQL 失败："+err.Error()+kept)
		return p.RestoreID, err
	}
	writeRestoreStatus(dir, p, true, "")
	return p.RestoreID, nil
}

func writeRestoreStatus(dir string, p pendingRestore, okk bool, e string) {
	b, _ := json.Marshal(map[string]any{"restoreId": p.RestoreID, "restarted": okk, "preOpBackup": p.PreOpBackup,
		"error": e, "at": time.Now().Unix()})
	_ = os.WriteFile(filepath.Join(dir, restoreStatus), b, 0o600)
}

// restartSelf 让进程正常退出，由 systemd / Docker 重新拉起。
func restartSelf() {
	if p, err := os.FindProcess(os.Getpid()); err == nil {
		_ = p.Signal(os.Interrupt)
	}
}

// ---------- 路由 ----------

func (s *Server) restoreRoutes(a func(string, http.HandlerFunc), m *http.ServeMux) {
	a("POST /admin/db/restore/upload/init", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Filename string `json:"filename"`
			Size     int64  `json:"size"`
		}
		_ = readJSON(r, &body)
		name := strings.ToLower(strings.TrimSpace(filepath.Base(body.Filename)))
		okExt := false
		for _, e := range restoreExt {
			okExt = okExt || strings.HasSuffix(name, e)
		}
		if !okExt {
			writeJSON(w, 200, map[string]any{"success": false, "error": "仅支持 .db / .db.gz 文件"})
			return
		}
		if body.Size <= 0 || body.Size > uploadMax {
			writeJSON(w, 200, map[string]any{"success": false, "error": "文件大小需在 2GB 以内"})
			return
		}
		if err := os.MkdirAll(s.restoreDir(), 0o700); err != nil {
			writeJSON(w, 200, map[string]any{"success": false, "error": saveText("创建目录失败", err)})
			return
		}
		u := &uploadSess{ID: randHex(12), Name: name, Size: body.Size, UpdatedAt: time.Now(),
			Total: int((body.Size + uploadChunk - 1) / uploadChunk)}
		u.Path = filepath.Join(s.restoreDir(), "upload-"+u.ID+".part")
		rsMu.Lock()
		gcRestore()
		rsUploads[u.ID] = u
		rsMu.Unlock()
		writeJSON(w, 200, map[string]any{"success": true, "uploadId": u.ID, "chunkSize": uploadChunk})
	})
	a("GET /admin/db/restore/upload/status", func(w http.ResponseWriter, r *http.Request) {
		rsMu.Lock()
		u := rsUploads[r.URL.Query().Get("uploadId")]
		var out map[string]any
		if u != nil {
			out = map[string]any{"success": true, "uploadId": u.ID, "chunkSize": uploadChunk, "nextIndex": u.Next,
				"totalChunks": u.Total, "done": u.Next >= u.Total}
		}
		rsMu.Unlock()
		if out == nil {
			writeJSON(w, 200, map[string]any{"success": false, "error": "上传不存在或已过期"})
			return
		}
		writeJSON(w, 200, out)
	})
	a("POST /admin/db/restore/upload/chunk", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		idx, _ := strconv.Atoi(q.Get("index"))
		rsMu.Lock()
		u := rsUploads[q.Get("uploadId")]
		rsMu.Unlock()
		if u == nil {
			writeJSON(w, 400, map[string]any{"success": false, "error": "上传不存在或已过期"})
			return
		}
		if idx < 0 || idx >= u.Total || idx > u.Next {
			writeJSON(w, 400, map[string]any{"success": false, "error": "分片序号不对"})
			return
		}
		want := int64(uploadChunk)
		if idx == u.Total-1 {
			want = u.Size - int64(idx)*uploadChunk
		}
		data, err := io.ReadAll(io.LimitReader(r.Body, uploadChunk+1))
		if err != nil || int64(len(data)) != want {
			writeJSON(w, 400, map[string]any{"success": false, "error": "分片大小不对"})
			return
		}
		f, err := os.OpenFile(u.Path, os.O_CREATE|os.O_WRONLY, 0o600)
		if err == nil {
			_, err = f.WriteAt(data, int64(idx)*uploadChunk)
			if cerr := f.Close(); err == nil {
				err = cerr
			}
		}
		if err != nil {
			writeJSON(w, 500, map[string]any{"success": false, "error": saveText("写入失败", err)})
			return
		}
		rsMu.Lock()
		if idx == u.Next {
			u.Next++
		}
		u.UpdatedAt = time.Now()
		rsMu.Unlock()
		writeJSON(w, 200, map[string]any{"success": true})
	})
	a("POST /admin/db/restore/upload/abort", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			UploadID string `json:"uploadId"`
		}
		_ = readJSON(r, &body)
		rsMu.Lock()
		if u := rsUploads[body.UploadID]; u != nil {
			_ = os.Remove(u.Path)
			delete(rsUploads, body.UploadID)
		}
		rsMu.Unlock()
		writeJSON(w, 200, map[string]any{"success": true})
	})
	a("POST /admin/db/restore/from-backup", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Source   string `json:"source"`
			Name     string `json:"name"`
			UploadID string `json:"uploadId"`
		}
		_ = readJSON(r, &body)
		if err := os.MkdirAll(s.restoreDir(), 0o700); err != nil {
			writeJSON(w, 200, map[string]any{"success": false, "error": saveText("创建目录失败", err)})
			return
		}
		var src, name string
		var created time.Time
		switch body.Source {
		case "backup":
			if !backupNameRe.MatchString(body.Name) {
				writeJSON(w, 200, map[string]any{"success": false, "error": "备份不存在"})
				return
			}
			src, name = filepath.Join(s.backupDir(), body.Name), body.Name
		case "protection":
			if !protectNameRe.MatchString(body.Name) {
				writeJSON(w, 200, map[string]any{"success": false, "error": "备份不存在"})
				return
			}
			src, name = filepath.Join(s.protectDir(), body.Name), body.Name
		case "upload":
			rsMu.Lock()
			u := rsUploads[body.UploadID]
			done := u != nil && u.Next >= u.Total
			rsMu.Unlock()
			if !done {
				writeJSON(w, 200, map[string]any{"success": false, "error": "文件还没上传完"})
				return
			}
			src, name = u.Path, u.Name
		default:
			writeJSON(w, 200, map[string]any{"success": false, "error": "不支持的备份来源"})
			return
		}
		if fi, err := os.Stat(src); err != nil {
			writeJSON(w, 200, map[string]any{"success": false, "error": "备份不存在"})
			return
		} else if body.Source != "upload" {
			created = fi.ModTime()
		}
		j := s.startPrep(src, body.Source, name, created)
		writeJSON(w, 200, map[string]any{"success": true, "jobId": j.ID})
	})
	a("GET /admin/db/restore/from-backup/{id}", func(w http.ResponseWriter, r *http.Request) {
		rsMu.Lock()
		defer rsMu.Unlock()
		j := rsJobs[r.PathValue("id")]
		if j == nil {
			writeJSON(w, 200, map[string]any{"success": false, "error": "准备任务不存在或已过期"})
			return
		}
		out := map[string]any{"success": true, "status": j.Status, "stage": j.Stage, "error": j.Error,
			"progress": map[string]any{"done": j.Done, "total": j.Total}}
		if j.Status == "ready" {
			out["preview"] = j.Preview
		}
		writeJSON(w, 200, out)
	})
	a("DELETE /admin/db/restore/from-backup/{id}", func(w http.ResponseWriter, r *http.Request) {
		rsMu.Lock()
		if j := rsJobs[r.PathValue("id")]; j != nil && j.Status != "running" {
			_ = os.Remove(j.Path)
			delete(rsJobs, j.ID)
		}
		rsMu.Unlock()
		writeJSON(w, 200, map[string]any{"success": true})
	})
	a("POST /admin/db/restore", func(w http.ResponseWriter, r *http.Request) {
		r.Body = http.MaxBytesReader(w, r.Body, 1<<20) // 这里只有几个文本字段
		if err := r.ParseMultipartForm(1 << 20); err != nil {
			_ = r.ParseForm()
		}
		probe, rid := r.FormValue("probeCode"), r.FormValue("restoreId")
		if !idRe.MatchString(rid) || probe == "" || r.FormValue("confirm") != "继续" {
			writeJSON(w, 400, map[string]any{"success": false, "error": "参数不完整"})
			return
		}
		if s.needReauth(w, r) {
			return
		}
		rsMu.Lock()
		var job *prepJob
		for _, j := range rsJobs {
			if j.Status == "ready" && j.Probe != "" && j.Probe == probe {
				job = j
			}
		}
		if job == nil || rsBusy {
			rsMu.Unlock()
			msg := "预检结果已失效，重新选择备份"
			if rsBusy {
				msg = "已有恢复在进行"
			}
			writeJSON(w, 200, map[string]any{"success": false, "error": msg})
			return
		}
		rsBusy = true
		delete(rsJobs, job.ID) // 一次性；从这里开始准备文件不再按过期清理
		t := &restoreTask{Status: "running", Message: "正在保存当前数据库"}
		rsTasks[rid] = t
		rsMu.Unlock()
		s.audit(r, "database_restored", map[string]any{"source": job.Preview["source"]})
		go func() {
			set := func(st, msg, e string) {
				rsMu.Lock()
				t.Status, t.Message, t.Error = st, msg, e
				if st != "running" && st != "done" {
					rsBusy = false
					_ = os.Remove(job.Path)
				}
				rsMu.Unlock()
			}
			_, perr := s.saveProtection("restore")
			if perr != nil {
				set("failed", "", "保存当前数据库失败："+perr.Error())
				return
			}
			if free, okF := diskFree(s.cfg.DataDir); okF {
				if need := upgradeCopySize(job.Path); free < need {
					set("failed", "", fmt.Sprintf("硬盘空间不够：至少还需要 %s，只剩 %s", mb(need), mb(free)))
					return
				}
			}
			p := pendingRestore{RestoreID: rid, File: filepath.Base(job.Path), PreOpBackup: true, At: time.Now().Unix()}
			b, _ := json.Marshal(p)
			if err := os.WriteFile(filepath.Join(s.restoreDir(), restorePend), b, 0o600); err != nil {
				set("failed", "", saveText("写入恢复标记失败", err))
				return
			}
			set("done", "数据库已准备好，服务正在重启", "") // 准备文件留给启动时换库
			s.log.Info("数据库恢复：即将重启", "restoreId", rid, "source", "system")
			time.Sleep(1500 * time.Millisecond)
			restartSelf()
		}()
		writeJSON(w, 200, map[string]any{"success": true, "runtime": map[string]any{"kind": "systemd"}})
	})
	a("GET /admin/db/restore/task/{id}", func(w http.ResponseWriter, r *http.Request) {
		rsMu.Lock()
		t := rsTasks[r.PathValue("id")]
		var out map[string]any
		if t != nil {
			out = map[string]any{"success": true, "status": t.Status, "message": t.Message, "error": t.Error, "rollback": "none",
				"runtime": map[string]any{"kind": "systemd"}}
		}
		rsMu.Unlock()
		if out == nil {
			writeJSON(w, 200, map[string]any{"success": false})
			return
		}
		writeJSON(w, 200, out)
	})
	// 恢复后会话可能已换成备份里的，这两个不要求登录，只返回是否完成
	m.HandleFunc("GET /api/db/restore-status", func(w http.ResponseWriter, r *http.Request) {
		rid := r.URL.Query().Get("restoreId")
		var st map[string]any
		if b, err := os.ReadFile(filepath.Join(s.restoreDir(), restoreStatus)); err == nil {
			_ = json.Unmarshal(b, &st)
		}
		if !idRe.MatchString(rid) || st == nil || st["restoreId"] != rid {
			writeJSON(w, 200, map[string]any{"success": true, "found": false})
			return
		}
		out := map[string]any{"success": true, "found": true, "restoreId": rid, "restarted": st["restarted"],
			"preOpBackup": st["preOpBackup"], "error": st["error"]}
		if st["restarted"] == true { // 库换上了，但存着的密码可能解不开，要告诉管理员哪些得重新填
			lost, err := s.lockedSecrets()
			if err != nil {
				s.log.Warn("恢复后没能检查存着的密码能不能解开", "err", err, "source", "system")
			}
			out["unreadable"], out["uncheckable"] = lost, err != nil
		}
		writeJSON(w, 200, out)
	})
	m.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		writeJSON(w, 200, map[string]any{"status": "ok", "version": AppVersion})
	})
}
