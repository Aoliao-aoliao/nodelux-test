package logs

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func write(t *testing.T, dir, name string, at time.Time, msgs ...string) {
	t.Helper()
	var b []byte
	for _, m := range msgs {
		j, _ := json.Marshal(Entry{Timestamp: at.UnixMilli(), Level: "WARN", Source: "system", Message: m})
		b = append(append(b, j...), '\n')
	}
	p := filepath.Join(dir, "logs", name)
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, b, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(p, at, at); err != nil {
		t.Fatal(err)
	}
}

func names(s *Store) map[string]bool {
	m := map[string]bool{}
	fs, _ := s.Files()
	for _, f := range fs {
		m[f.Name] = f.Active
	}
	return m
}

// 归档后的文件（包括旧版本手动归档留下的）看得到、清得掉；重启后能查到前几天的记录。
func TestArchives(t *testing.T) {
	// 服务器设成别的时区，归档的日期也按北京时间
	local := time.Local
	time.Local = time.FixedZone("UTC-12", -12*3600)
	t.Cleanup(func() { time.Local = local })
	dir, now := t.TempDir(), time.Now()
	write(t, dir, "system-2026-01-01.log", now.Add(-48*time.Hour), "前天的")
	write(t, dir, "system-2026-01-02-150405.log", now.Add(-24*time.Hour), "昨天的")
	write(t, dir, "system-2025-12-01-150405.log", now.Add(-30*24*time.Hour), "一个月前的")
	write(t, dir, "error.log", now, "别的来源的副本")

	s := New(dir)
	s.Add(Entry{Timestamp: now.UnixMilli(), Level: "INFO", Source: "system", Message: "今天的"})
	var got []string
	for _, e := range s.Since(now.Add(-72 * time.Hour).UnixMilli()) {
		got = append(got, e.Message)
	}
	if len(got) != 3 || got[0] != "前天的" || got[1] != "昨天的" || got[2] != "今天的" {
		t.Errorf("重启后应该查得到前几天的：%q", got)
	}

	if !s.Rotate("system.log") {
		t.Fatal("归档失败")
	}
	n := now.UTC().Add(8 * time.Hour).Format("2006-01-02")
	if active, has := names(s)["system-"+n+".log"]; !has || active {
		t.Errorf("归档后的文件应该在列表里：%v", names(s))
	}
	s.Prune()
	if fs := names(s); len(fs) != 4 {
		t.Errorf("过期的归档要清掉，其他的留着：%v", fs)
	}
	if c := s.LastCleanup(); c == nil || c.DeletedCount != 1 || c.FreedSpace <= 0 {
		t.Errorf("清理结果没记下来：%+v", c)
	}
}
