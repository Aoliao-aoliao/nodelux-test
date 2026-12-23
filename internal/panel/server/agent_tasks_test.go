package server

import (
	"testing"
	"time"
)

// 同一秒下发的 IPv4、IPv6 两条检测：先跑完哪一条，都要等另一条也跑完才算完。
func TestLatestTaskWaitsForBoth(t *testing.T) {
	for _, first := range []string{"v4", "v6"} {
		s := testServer(t)
		now := time.Now().Unix()
		for _, id := range []string{"v4", "v6"} {
			if _, err := s.store.DB.Exec(`INSERT INTO agent_tasks(id,sid,kind,params,status,source,created_at,started_at,expire_at) VALUES(?,?,?,?,?,?,?,?,?)`,
				id, "n", "unlock", "{}", "running", "manual", now, now, now+200); err != nil {
				t.Fatal(err)
			}
		}
		s.finishTask(first, "done", nil, "")
		if got := s.latestTask("n", "unlock"); got == nil || got.ID == first || got.Status != "running" {
			t.Fatalf("%s 先跑完时应当还在进行：%+v", first, got)
		}
		for _, id := range []string{"v4", "v6"} {
			s.finishTask(id, "done", nil, "")
		}
		if got := s.latestTask("n", "unlock"); got == nil || got.Status != "done" {
			t.Fatalf("两条都跑完后应当是完成：%+v", got)
		}
	}
}
