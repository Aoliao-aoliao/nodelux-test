package store

import (
	"errors"
	"strings"
	"testing"
)

// 硬盘满了要说得出原因：直接写、在事务里写都算。
func TestWriteProblem(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer func() { st.DB.Close(); lastFail.Store(nil) }()
	if WriteProblem() != "" {
		t.Fatal("好好的不该有问题")
	}
	if _, err := st.DB.Exec(`PRAGMA max_page_count=1`); err != nil { // 不能再变大，和硬盘满了报的错一样
		t.Fatal(err)
	}
	big := strings.Repeat("x", 1<<20)
	if err := st.SetSetting("a", big); err == nil || !strings.Contains(WriteProblem(), "硬盘满了") {
		t.Errorf("错误 %v，原因 %q", err, WriteProblem())
	}
	lastFail.Store(nil)
	tx, err := st.DB.Begin()
	if err != nil {
		t.Fatal(err)
	}
	_, err = tx.Exec(`INSERT INTO settings(k,v) VALUES('b',?)`, big)
	if err == nil {
		err = tx.Commit()
	}
	_ = tx.Rollback()
	if err == nil || !strings.Contains(WriteProblem(), "硬盘满了") {
		t.Errorf("事务里：错误 %v，原因 %q", err, WriteProblem())
	}
	for msg, want := range map[string]string{"attempt to write a readonly database (8)": "只读", "disk I/O error (10)": "读写出错",
		"could not extend file: No space left on device": "硬盘满了", "UNIQUE constraint failed": "", "database is locked": ""} {
		if got := WhyNot(errors.New(msg)); (want == "") != (got == "") || !strings.Contains(got, want) {
			t.Errorf("%s → %q", msg, got)
		}
	}
}
