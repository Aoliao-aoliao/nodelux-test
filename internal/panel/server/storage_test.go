package server

import (
	"strings"
	"testing"
	"time"
)

// 旧设置里已经去掉的项不影响读取；任务记录按设的天数清；设置读坏了按最长的算，不多删。
func TestRetention(t *testing.T) {
	s := testServer(t)
	set(t, s, "storage.retention", map[string]any{
		"tcping":     map[string]int{"minute_days": 5, "month_days": 365},
		"agentTasks": map[string]int{"agent_task_raw_hours": 1, "agent_task_rollup_days": 20},
		"ipQuality":  map[string]int{"ip_quality_days": 30},
	})
	d := s.retention()
	if d.int("tcping", "minute_days") != 5 || d.int("tcping", "hour_days") != 32 || d.int("statusEvents", "status_event_days") != 365 {
		t.Errorf("保留天数不对：%v", d)
	}
	if _, has := d["tcping"]["month_days"]; has || d["ipQuality"] != nil {
		t.Errorf("去掉的项不该再出现：%v", d)
	}
	now := time.Now()
	for id, days := range map[string]int{"new": 10, "old": 25} {
		if _, err := s.store.DB.Exec(`INSERT INTO agent_tasks(id,sid,kind,status,created_at) VALUES(?,'a','mtr','done',?)`,
			id, now.AddDate(0, 0, -days).Unix()); err != nil {
			t.Fatal(err)
		}
	}
	var out strings.Builder
	if n, err := s.runCleanup(true, func(l string) { out.WriteString(l) }); err != nil || n != 1 || !strings.Contains(out.String(), "节点任务记录 (agent_tasks)") {
		t.Errorf("预估不对：%d %v\n%s", n, err, out.String())
	}
	s.pruneTasks()
	if count(t, s, `SELECT count(*) FROM agent_tasks WHERE id='new'`) != 1 || count(t, s, `SELECT count(*) FROM agent_tasks`) != 1 {
		t.Error("20 天内的要留，更早的要清")
	}
	if _, err := s.store.DB.Exec(`UPDATE settings SET v='{' WHERE k='storage.retention'`); err != nil {
		t.Fatal(err)
	}
	d = s.retention()
	if d.int("agentTasks", "agent_task_rollup_days") != 30 || d.int("audit", "audit_log_days") != 365 || d.int("statusEvents", "status_event_days") != 0 {
		t.Errorf("读不到设置时要按最长的算：%v", d)
	}
}
