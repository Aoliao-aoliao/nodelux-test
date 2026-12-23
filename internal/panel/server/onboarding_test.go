package server

import (
	"testing"
	"time"

	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

// 新手引导的「开启自动备份」：有启用着的数据库定时备份才算完成。
func TestOnboardingBackup(t *testing.T) {
	s := testServer(t)
	saveNode(t, s, &store.Server{SID: "a", Status: 1})
	s.hub.Update("a", protocol.Stat{}, 2000)
	set(t, s, settingAccountPrefs, map[string]accountPref{"admin.onboarding": {Value: map[string]any{
		"status": "active", "mainlineCelebrated": true, "milestones": map[string]any{"viewedNetworkQuality": true}}}})
	check := func(what string, done bool) int {
		t.Helper()
		st := s.onboardingState()
		if st["phase"] != "checklist" || mm(mm(st["items"])["backup"])["done"] != done {
			t.Errorf("%s：%v", what, st)
		}
		n, _ := st["pendingCount"].(int)
		return n
	}
	before := check("没有任务", false)
	script := &schedTask{ID: "s", Type: "agent_script", Enabled: true}
	backup := &schedTask{ID: "b", Type: "database_backup"}
	mustDo(t, s.saveTasks([]*schedTask{script, backup}))
	check("备份任务停用着", false)
	backup.Enabled = true
	mustDo(t, s.saveTasks([]*schedTask{script, backup}))
	if after := check("备份任务启用着", true); after != before-1 {
		t.Errorf("待配置的项数：%d → %d", before, after)
	}
}

// 系统时间跳到过将来、又改回来：下次执行排到了很久以后的要重新排，正常的不动。
func TestReplanAfterClockJump(t *testing.T) {
	now := time.Date(2026, 5, 1, 12, 0, 0, 0, cst)
	next := time.Date(2026, 5, 2, 3, 0, 0, 0, cst).Unix()
	far := &schedTask{ID: "a", Enabled: true, CronExpr: "0 3 * * *", NextRunAt: i64p(next + 10*86400)}
	good := &schedTask{ID: "b", Enabled: true, CronExpr: "0 3 * * *", NextRunAt: i64p(next)}
	late := &schedTask{ID: "c", Enabled: true, CronExpr: "0 3 * * *", NextRunAt: i64p(next - 86400)} // 面板停着错过的，留给 planDue 补跑
	off := &schedTask{ID: "d", CronExpr: "0 3 * * *"}
	if !replan([]*schedTask{far, good, late, off}, now) {
		t.Error("有改动要存下来")
	}
	if *far.NextRunAt != next || *good.NextRunAt != next || *late.NextRunAt != next-86400 || off.NextRunAt != nil {
		t.Errorf("%v %v %v %v", *far.NextRunAt, *good.NextRunAt, *late.NextRunAt, off.NextRunAt)
	}
	if replan([]*schedTask{far, good, late, off}, now) {
		t.Error("没有要改的")
	}
}
