package server

import (
	"fmt"
	"net/http"
	"strings"
)

// 服务器列表「维护 → 清理遗留数据」：已删除节点还留在各表里的记录。
// key 尽量用后台认得的名字（显示成中文）；后台不认得的直接用中文当 key，显示出来也是中文。
var orphanTables = []struct{ table, key string }{
	{"metrics_m", "load_m"},
	{"metrics_h", "load_h"},
	{"traffic_hourly", "traffic"},
	{"traffic_last", "流量计数"},
	{"disk_h", "硬盘历史"},
	{"node_events", "节点上下线记录"},
	{"nq_bind", "网络监控绑定"},
	{"nq_m", "tcping_m"},
	{"nq_5m", "tcping_5m"},
	{"nq_h", "tcping_h"},
	{"nq_d", "tcping_d"},
	{"agent_tasks", "agent_tasks"},
	{"unlock_reports", "streaming_unlock_reports"},
	{"mtr_snapshots", "mtr_snapshots"},
	{"mtr_changes", "路由变更记录"},
	{"share_tokens", "stats_share_tokens"},
	{"ssh_credentials", "SSH 凭据"},
	{"ssh_host_keys", "SSH 主机指纹"},
	{"node_public_ip", "公网 IP 记录"},
}

// 只算写着节点编号、但这个节点已经不存在的记录；编号为空的、全站访问令牌都不属于某台节点，不碰。
// 入站地址（inbound_endpoints）是用户自己的配置，不在清理范围内。
const orphanWhere = ` WHERE sid NOT IN ('', '` + siteSID + `') AND sid NOT IN (SELECT sid FROM servers)`

// noTable 这张表没建过（比如 PostgreSQL 上没建）：没有东西要统计、要清理，不算出错。
func noTable(err error) bool {
	return err != nil && (strings.Contains(err.Error(), "no such table") || strings.Contains(err.Error(), "42P01"))
}

// orphanIPInfo 已删除的节点还留着的 IP 信息，返回它们的键。和网络监控的设置存在一张表里，没有单独的节点编号列。
func (s *Server) orphanIPInfo() ([]string, error) {
	rows, err := s.store.DB.Query(`SELECT k FROM nq_kv WHERE k LIKE 'ipinfo.%' AND substr(k,8) NOT IN (SELECT sid FROM servers)`)
	if noTable(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var k string
		if err := rows.Scan(&k); err != nil {
			return nil, err
		}
		out = append(out, k)
	}
	return out, rows.Err()
}

// orphanCounts 各处有多少条遗留数据。有一处没读出来就返回 nil，不能说成没有。
func (s *Server) orphanCounts(includeBilling bool) map[string]any {
	out := map[string]any{}
	total := 0
	add := func(key string, n int) {
		if n > 0 {
			out[key] = n
			total += n
		}
	}
	for _, t := range orphanTables {
		var n int
		if err := s.store.DB.QueryRow(`SELECT COUNT(*) FROM ` + t.table + orphanWhere).Scan(&n); err != nil && !noTable(err) {
			return nil
		}
		add(t.key, n)
	}
	ips, err := s.orphanIPInfo()
	if err != nil {
		return nil
	}
	add("IP 信息", len(ips))
	if includeBilling {
		n := 0
		for _, h := range s.billingHistory() {
			if h.IsDeleted {
				n++
			}
		}
		if s.store.ReadFailed("billing.history") {
			return nil
		}
		add("billing_records", n)
	}
	out["total"] = total
	out["includeBilling"] = includeBilling
	return out
}

func (s *Server) orphanRoutes(a func(string, http.HandlerFunc)) {
	a("POST /admin/servers/orphan-stats", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			IncludeBilling bool `json:"includeBilling"`
		}
		_ = readJSON(r, &req)
		v := s.orphanCounts(req.IncludeBilling)
		if v == nil {
			fail(w, 503, "DB_READ_FAILED", dbDownText)
			return
		}
		ok(w, v)
	})
	a("POST /admin/servers/cleanup-orphans", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			IncludeBilling bool `json:"includeBilling"`
		}
		_ = readJSON(r, &req)
		total := 0
		var failed []string // 没清理成的
		_, err := s.store.DB.Exec(`DELETE FROM share_access_logs WHERE token_id IN (SELECT id FROM share_tokens` + orphanWhere + `)`)
		logsLeft := err != nil && !noTable(err)
		if logsLeft {
			failed = append(failed, "share_access_logs")
		}
		for _, t := range orphanTables {
			if logsLeft && t.table == "share_tokens" { // 先删了分享链接，就认不出这些访问记录是谁的了
				continue
			}
			res, err := s.store.DB.Exec(`DELETE FROM ` + t.table + orphanWhere)
			if err != nil {
				if !noTable(err) {
					failed = append(failed, t.table)
				}
				continue
			}
			if n, e := res.RowsAffected(); e == nil {
				total += int(n)
			}
		}
		if ips, err := s.orphanIPInfo(); err != nil || len(ips) > 0 && s.nq.DropKV(ips...) != nil {
			failed = append(failed, "ipinfo")
		} else {
			total += len(ips)
		}
		if req.IncludeBilling {
			defer editing("billing.history")()
			h := s.billingHistory()
			keep := h[:0]
			for _, it := range h {
				if it.IsDeleted {
					total++
					continue
				}
				keep = append(keep, it)
			}
			if err := s.store.SetSetting("billing.history", keep); err != nil {
				total -= len(h) - len(keep)
				failed = append(failed, "billing.history")
			}
		}
		if total > 0 || failed == nil {
			s.audit(r, "orphans_cleaned", map[string]any{"total": total, "includeBilling": req.IncludeBilling})
		}
		if failed != nil {
			s.log.Error("清理遗留数据没有做完", "cleaned", total, "failed", failed)
			msg := "遗留数据没有清理成功，请稍后再试"
			if total > 0 {
				msg = fmt.Sprintf("已清理 %d 条，还有一部分没有清理成功，请稍后再试", total)
			}
			fail(w, 500, "CLEANUP_FAILED", msg)
			return
		}
		okMsg(w, "已清理", map[string]any{"total": total})
	})
}
