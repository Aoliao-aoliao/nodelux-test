// Package logs 主控运行日志：照常打印到标准输出，同时按来源写入 data/logs 下的文件，
// 并在内存里保留最近的记录，供后台"日志管理"页查询。
package logs

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

// Entry 一条日志。
type Entry struct {
	Timestamp int64          `json:"timestamp"` // 毫秒
	Level     string         `json:"level"`     // ERROR / WARN / INFO / DEBUG
	Source    string         `json:"source"`    // system / error / notification / access / performance
	Message   string         `json:"message"`
	Attrs     map[string]any `json:"attrs,omitempty"`
}

const (
	ringSize    = 20000
	maxFileSize = 10 << 20 // 单个文件 10 MB 后轮转
	warnTotal   = 200 << 20
	critTotal   = 400 << 20
	hardCap     = 500 << 20
)

// Level 记到哪一级：平时到 INFO，「调试模式」打开时到 DEBUG。
var Level slog.LevelVar

// Retention 各来源日志保留天数。
var Retention = map[string]int{"system": 14, "error": 14, "notification": 7, "access": 7, "performance": 3}

type Store struct {
	dir   string
	mu    sync.Mutex
	ring  []Entry
	next  int
	full  bool
	files map[string]*os.File
	day   string
	mode  string // all / warn-error / off
	clean *Cleanup
}

// Cleanup 最近一次自动清理的结果。
type Cleanup struct {
	At           string `json:"at"`
	DeletedCount int    `json:"deletedCount"`
	FreedSpace   int64  `json:"freedSpace"`
}

func New(dataDir string) *Store {
	dir := filepath.Join(dataDir, "logs")
	_ = os.MkdirAll(dir, 0o700)
	s := &Store{dir: dir, ring: make([]Entry, ringSize), files: map[string]*os.File{}, mode: "all"}
	s.loadRecent()
	return s
}

func (s *Store) Dir() string { return s.dir }

// loadRecent 启动时从文件（含归档）里读回最近的记录，重启后页面照样能查前几天的。从新文件往旧读，够数就停。
func (s *Store) loadRecent() {
	files, _ := s.Files()
	sort.Slice(files, func(i, j int) bool { return files[i].Modified > files[j].Modified })
	var all []Entry
	for _, fi := range files {
		if t, err := time.Parse(time.RFC3339, fi.Modified); err == nil && len(all) == ringSize && t.UnixMilli() < all[0].Timestamp-1000 {
			break // 更旧的文件里不会有更新的记录
		}
		f, err := os.Open(filepath.Join(s.dir, fi.Name))
		if err != nil {
			continue
		}
		sc := bufio.NewScanner(f)
		sc.Buffer(make([]byte, 64<<10), 1<<20)
		for sc.Scan() {
			var e Entry
			if json.Unmarshal(sc.Bytes(), &e) == nil && e.Source == fi.Source { // error.log 里也有别的来源的副本
				all = append(all, e)
			}
		}
		f.Close()
		sort.SliceStable(all, func(i, j int) bool { return all[i].Timestamp < all[j].Timestamp })
		if len(all) > ringSize {
			all = append([]Entry(nil), all[len(all)-ringSize:]...)
		}
	}
	for _, e := range all {
		s.push(e)
	}
}

func (s *Store) push(e Entry) {
	s.ring[s.next] = e
	s.next = (s.next + 1) % ringSize
	if s.next == 0 {
		s.full = true
	}
}

// Add 记录一条日志。
func (s *Store) Add(e Entry) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.push(e)
	if s.mode == "off" || (s.mode == "warn-error" && e.Level != "ERROR" && e.Level != "WARN") {
		return
	}
	s.write(e.Source, e)
	if (e.Level == "ERROR" || e.Level == "WARN") && e.Source != "error" {
		s.write("error", e)
	}
}

// today 归档文件名里的日期，按北京时间，和页面上写的时间一致。
func today() string {
	return time.Now().In(time.FixedZone("UTC+8", 8*3600)).Format("2006-01-02")
}

func (s *Store) write(src string, e Entry) {
	day := today()
	if s.day != "" && s.day != day {
		s.rotateAllLocked(s.day)
	}
	s.day = day
	f := s.files[src]
	if f == nil {
		var err error
		f, err = os.OpenFile(filepath.Join(s.dir, src+".log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
		if err != nil {
			return
		}
		s.files[src] = f
	}
	b, _ := json.Marshal(e)
	_, _ = f.Write(append(b, '\n'))
	if st, err := f.Stat(); err == nil && st.Size() > maxFileSize {
		s.rotateLocked(src, day)
	}
}

func (s *Store) rotateLocked(src, day string) {
	if f := s.files[src]; f != nil {
		f.Close()
		delete(s.files, src)
	}
	from := filepath.Join(s.dir, src+".log")
	if st, err := os.Stat(from); err != nil || st.Size() == 0 {
		return
	}
	to := filepath.Join(s.dir, fmt.Sprintf("%s-%s.log", src, day))
	for i := 1; ; i++ {
		if _, err := os.Stat(to); os.IsNotExist(err) {
			break
		}
		to = filepath.Join(s.dir, fmt.Sprintf("%s-%s.%d.log", src, day, i))
	}
	_ = os.Rename(from, to)
}

func (s *Store) rotateAllLocked(day string) {
	for src := range Retention {
		s.rotateLocked(src, day)
	}
}

// File 日志文件信息。
type File struct {
	Name     string `json:"name"`
	Path     string `json:"path"`
	Source   string `json:"source"`
	Size     int64  `json:"size"`
	Modified string `json:"modified"`
	Active   bool   `json:"active"`
}

// 日期后面带 6 位时间的是旧版本手动归档留下的
var fileRe = regexp.MustCompile(`^([a-z]+)(?:-(\d{4}-\d{2}-\d{2})(?:-\d{6})?(?:\.\d+)?)?\.log$`)

func (s *Store) Files() ([]File, int64) {
	ents, _ := os.ReadDir(s.dir)
	var out []File
	var total int64
	for _, e := range ents {
		m := fileRe.FindStringSubmatch(e.Name())
		if e.IsDir() || m == nil {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		total += info.Size()
		out = append(out, File{Name: e.Name(), Path: e.Name(), Source: m[1], Size: info.Size(), Modified: info.ModTime().UTC().Format(time.RFC3339), Active: m[2] == ""})
	}
	return out, total
}

// SafePath 只接受日志目录下的文件名，防止读取任意文件。
func (s *Store) SafePath(name string) (string, bool) {
	name = filepath.Base(strings.TrimSpace(name))
	if !fileRe.MatchString(name) {
		return "", false
	}
	p := filepath.Join(s.dir, name)
	if _, err := os.Stat(p); err != nil {
		return "", false
	}
	return p, true
}

// Rotate 手动轮转某个当前文件。
func (s *Store) Rotate(name string) bool {
	m := fileRe.FindStringSubmatch(filepath.Base(name))
	if m == nil || m[2] != "" {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.rotateLocked(m[1], today())
	return true
}

// Clean 删除全部历史文件、清空当前文件。
func (s *Store) Clean() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for k, f := range s.files {
		f.Close()
		delete(s.files, k)
	}
	ents, _ := os.ReadDir(s.dir)
	for _, e := range ents {
		if m := fileRe.FindStringSubmatch(e.Name()); m != nil {
			if m[2] != "" {
				_ = os.Remove(filepath.Join(s.dir, e.Name()))
			} else {
				_ = os.Truncate(filepath.Join(s.dir, e.Name()), 0)
			}
		}
	}
	s.ring = make([]Entry, ringSize)
	s.next, s.full = 0, false
}

// Prune 按保留天数删除过期文件，并根据总大小调整记录模式。
func (s *Store) Prune() {
	files, total := s.Files()
	now := time.Now()
	res := &Cleanup{At: now.UTC().Format(time.RFC3339)}
	for _, f := range files {
		if f.Active {
			continue
		}
		days := Retention[f.Source]
		if days == 0 {
			days = 7
		}
		if t, err := time.Parse(time.RFC3339, f.Modified); err == nil && now.Sub(t) > time.Duration(days)*24*time.Hour {
			if os.Remove(filepath.Join(s.dir, f.Name)) == nil {
				total -= f.Size
				res.DeletedCount++
				res.FreedSpace += f.Size
			}
		}
	}
	s.mu.Lock()
	s.clean = res
	switch {
	case total >= hardCap:
		s.mode = "off"
	case total >= critTotal:
		s.mode = "warn-error"
	default:
		s.mode = "all"
	}
	s.mu.Unlock()
}

func (s *Store) Mode() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.mode
}

// LastCleanup 最近一次自动清理；还没清过返回 nil。
func (s *Store) LastCleanup() *Cleanup {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.clean
}

func Thresholds() map[string]int64 {
	return map[string]int64{"warning": warnTotal, "critical": critTotal, "hardCap": hardCap}
}

func MaxFileSize() int64 { return maxFileSize }

// Since 取某时间之后的记录（按时间先后）。
func (s *Store) Since(ms int64) []Entry {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out []Entry
	n := s.next
	if s.full {
		n = ringSize
	}
	start := 0
	if s.full {
		start = s.next
	}
	for i := 0; i < n; i++ {
		e := s.ring[(start+i)%ringSize]
		if e.Timestamp >= ms {
			out = append(out, e)
		}
	}
	return out
}

// Run 每小时清理一次。
func (s *Store) Run(stop <-chan struct{}) {
	s.Prune()
	t := time.NewTicker(time.Hour)
	defer t.Stop()
	for {
		select {
		case <-stop:
			return
		case <-t.C:
			s.Prune()
		}
	}
}

// ---------- slog Handler ----------

type Handler struct {
	next   slog.Handler
	store  *Store
	attrs  []slog.Attr
	groups []string
}

// NewHandler 把日志同时交给 next（标准输出）和 store。
func NewHandler(next slog.Handler, st *Store) *Handler { return &Handler{next: next, store: st} }

func (h *Handler) Enabled(ctx context.Context, l slog.Level) bool { return h.next.Enabled(ctx, l) }

func (h *Handler) Handle(ctx context.Context, r slog.Record) error {
	e := Entry{Timestamp: r.Time.UnixMilli(), Level: levelName(r.Level), Source: "system", Attrs: map[string]any{}}
	var b strings.Builder
	b.WriteString(r.Message)
	add := func(a slog.Attr) {
		if a.Key == "source" {
			e.Source = a.Value.String()
			return
		}
		v := a.Value.Resolve().Any()
		if err, ok := v.(error); ok {
			v = err.Error()
		}
		e.Attrs[a.Key] = v
		fmt.Fprintf(&b, " %s=%v", a.Key, v)
	}
	for _, a := range h.attrs {
		add(a)
	}
	r.Attrs(func(a slog.Attr) bool { add(a); return true })
	e.Message = b.String()
	if len(e.Attrs) == 0 {
		e.Attrs = nil
	}
	if _, ok := Retention[e.Source]; !ok {
		e.Source = "system"
	}
	h.store.Add(e)
	return h.next.Handle(ctx, r)
}

func (h *Handler) WithAttrs(as []slog.Attr) slog.Handler {
	return &Handler{next: h.next.WithAttrs(as), store: h.store, attrs: append(append([]slog.Attr{}, h.attrs...), as...), groups: h.groups}
}

func (h *Handler) WithGroup(name string) slog.Handler {
	return &Handler{next: h.next.WithGroup(name), store: h.store, attrs: h.attrs, groups: append(h.groups, name)}
}

func levelName(l slog.Level) string {
	switch {
	case l >= slog.LevelError:
		return "ERROR"
	case l >= slog.LevelWarn:
		return "WARN"
	case l >= slog.LevelInfo:
		return "INFO"
	}
	return "DEBUG"
}

// Tail 读文件最后 n 行。
func Tail(path string, n int) []string {
	f, err := os.Open(path)
	if err != nil {
		return nil
	}
	defer f.Close()
	st, _ := f.Stat()
	const maxRead = 4 << 20
	off := int64(0)
	if st.Size() > maxRead {
		off = st.Size() - maxRead
	}
	_, _ = f.Seek(off, io.SeekStart)
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 64<<10), 1<<20)
	var lines []string
	for sc.Scan() {
		lines = append(lines, sc.Text())
		if len(lines) > n*2 {
			lines = lines[len(lines)-n:]
		}
	}
	if len(lines) > n {
		lines = lines[len(lines)-n:]
	}
	return lines
}
