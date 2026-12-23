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

// 数据库写不进去（硬盘满了）时记不下「下一次什么时候跑」：到点的任务先不跑，不然每半分钟都会再跑一遍，脚本可能是重启节点。能写了马上补上，只跑一次。
func TestDueTaskOnceWhenDBUnwritable(t *testing.T) {
	s := testServer(t)
	now := time.Now()
	mustDo(t, s.saveTasks([]*schedTask{{ID: "a", Type: "agent_script", Name: "重启", Enabled: true, CronExpr: "0 3 * * *", NextRunAt: i64p(now.Unix() - 10)}}))
	runs := func(sec int) int { return len(s.dueTasks(now.Add(time.Duration(sec) * time.Second))) }
	store.PauseWrites(true)
	defer store.PauseWrites(false)
	if a, b := runs(0), runs(30); a+b != 0 {
		t.Errorf("存不下来时跑了 %d 次", a+b)
	}
	store.PauseWrites(false)
	if a, b := runs(60), runs(90); a != 1 || b != 0 {
		t.Errorf("能存了以后应该只跑一次：%d、%d", a, b)
	}
}
