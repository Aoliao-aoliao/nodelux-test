package server

import "net/http"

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

func (s *Server) orphanCounts(includeBilling bool) map[string]any {
	out := map[string]any{}
	total := 0
	for _, t := range orphanTables {
		var n int
		if err := s.store.DB.QueryRow(`SELECT COUNT(*) FROM ` + t.table + orphanWhere).Scan(&n); err != nil || n == 0 {
			continue // 表不存在（比如 PostgreSQL 上没建）就跳过
		}
		out[t.key] = n
		total += n
	}
	if includeBilling {
		n := 0
		for _, h := range s.billingHistory() {
			if h.IsDeleted {
				n++
			}
		}
		if n > 0 {
			out["billing_records"] = n
			total += n
		}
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
		ok(w, s.orphanCounts(req.IncludeBilling))
	})
	a("POST /admin/servers/cleanup-orphans", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			IncludeBilling bool `json:"includeBilling"`
		}
		_ = readJSON(r, &req)
		total := 0
		_, _ = s.store.DB.Exec(`DELETE FROM share_access_logs WHERE token_id IN (SELECT id FROM share_tokens` + orphanWhere + `)`)
		for _, t := range orphanTables {
			if res, err := s.store.DB.Exec(`DELETE FROM ` + t.table + orphanWhere); err == nil {
				if n, e := res.RowsAffected(); e == nil {
					total += int(n)
				}
			}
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
				fail(w, 500, "SAVE_FAILED", "账单记录没有清理成功")
				return
			}
		}
		s.audit(r, "orphans_cleaned", map[string]any{"total": total, "includeBilling": req.IncludeBilling})
		okMsg(w, "已清理", map[string]any{"total": total})
	})
}
