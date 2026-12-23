package server

import (
	"testing"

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
