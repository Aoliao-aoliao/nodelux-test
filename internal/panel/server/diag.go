package server

// 节点详情页"手动诊断"：TCPing、iperf3（由探针执行），可取消。

import (
	"database/sql"
	"errors"
	"net/http"
	"strings"
	"time"

	"nodelux/internal/protocol"
)

// goneOrUnread 没找到要看、要改的那一项：down 是数据库没读出来，不知道有没有，不能说成不存在。
func goneOrUnread(w http.ResponseWriter, down bool, gone string) {
	if down {
		fail(w, 503, "DB_READ_FAILED", dbDownText)
		return
	}
	fail(w, 404, "NOT_FOUND", gone)
}

func (s *Server) diagRoutes(a func(string, http.HandlerFunc)) {
	start := func(w http.ResponseWriter, r *http.Request, kind string, params any, timeoutSec int, detail map[string]any) {
		v, err := s.store.Server(r.PathValue("sid"))
		if err != nil {
			nodeErr(w, err)
			return
		}
		if s.agent(v.SID) != nil && !hasFeature(v, protocol.FeatureDiag) {
			fail(w, 409, "AGENT_OUTDATED", "探针版本过低，请先在服务器列表里升级 Agent")
			return
		}
		t, err := s.dispatchTask(v, kind, params, "manual", timeoutSec)
		if err != nil {
			fail(w, 409, "AGENT_UNAVAILABLE", err.Error())
			return
		}
		detail["sid"] = v.SID
		s.audit(r, kind+"_diagnose", detail)
		ok(w, map[string]any{"mode": "task", "taskId": t.ID, "expireAt": t.ExpireAt})
	}
	a("POST /api/admin/v1/servers/{sid}/tcping/diagnose", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			Host, AddressFamily  string
			Port, Count, Timeout int
		}
		_ = readJSON(r, &b)
		b.Host = strings.Trim(strings.TrimSpace(b.Host), "[]")
		if !validTarget(b.Host) {
			fail(w, 400, "INVALID_TARGET", "检测目标需为域名或 IP")
			return
		}
		if b.Port < 1 || b.Port > 65535 {
			fail(w, 400, "INVALID_PORT", "端口需为 1–65535 的整数")
			return
		}
		if b.Count < 1 || b.Count > 100 {
			fail(w, 400, "INVALID_COUNT", "次数需为 1–100 的整数")
			return
		}
		b.Timeout = min(max(b.Timeout, 1), 10)
		rounds := 1
		switch b.AddressFamily {
		case "ipv4", "ipv6":
		case "dual":
			rounds = 2
		default:
			b.AddressFamily = "auto"
		}
		start(w, r, "tcping", map[string]any{"host": b.Host, "port": b.Port, "count": b.Count, "timeout": b.Timeout, "family": b.AddressFamily},
			rounds*(b.Count*(b.Timeout+1)+10), map[string]any{"host": b.Host, "port": b.Port})
	})
	a("POST /api/admin/v1/servers/{sid}/iperf3/diagnose", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			Host        string `json:"host"`
			Port        int    `json:"port"`
			Time        int    `json:"time"`
			Parallel    int    `json:"parallel"`
			Protocol    string `json:"protocol"`
			Reverse     bool   `json:"reverse"`
			ConfirmLong bool   `json:"confirmLong"`
		}
		_ = readJSON(r, &b)
		b.Host = strings.Trim(strings.TrimSpace(b.Host), "[]")
		switch {
		case !validTarget(b.Host):
			fail(w, 400, "INVALID_TARGET", "请填写 iperf3 服务器地址（域名或 IP）")
		case b.Port < 1 || b.Port > 65535:
			fail(w, 400, "INVALID_PORT", "端口不合法（范围 1-65535）")
		case b.Time < 1 || b.Time > 3600:
			fail(w, 400, "INVALID_TIME", "时长不合法（范围 1-3600 秒）")
		case b.Time > 60 && !b.ConfirmLong:
			fail(w, 400, "CONFIRM_REQUIRED", "超过 60 秒的测试需要二次确认")
		case b.Parallel < 1 || b.Parallel > 10:
			fail(w, 400, "INVALID_PARALLEL", "并行不合法（范围 1-10）")
		default:
			if b.Protocol != "udp" {
				b.Protocol = "tcp"
			}
			start(w, r, "iperf3", map[string]any{"host": b.Host, "port": b.Port, "time": b.Time, "parallel": b.Parallel, "protocol": b.Protocol, "reverse": b.Reverse},
				b.Time+40, map[string]any{"host": b.Host, "port": b.Port, "time": b.Time})
		}
	})
	// 检测前查节点 IPv6 网络与探针支持情况
	capab := func(w http.ResponseWriter, r *http.Request) {
		v, err := s.store.Server(r.PathValue("sid"))
		if err != nil {
			nodeErr(w, err)
			return
		}
		sup, _ := s.taskSupport(v)
		ok(w, map[string]any{"ipv6": map[string]any{"network": v.IPv6 != "", "agentSupport": sup}})
	}
	a("GET /api/admin/v1/servers/{sid}/mtr/capabilities", capab)
	a("GET /api/admin/v1/servers/{sid}/tcping/capabilities", capab)
	a("POST /api/admin/v1/servers/{sid}/manual-diagnosis/tasks/{task}/cancel", func(w http.ResponseWriter, r *http.Request) {
		t, err := s.getTask(r.PathValue("task"))
		if err != nil || t.SID != r.PathValue("sid") {
			goneOrUnread(w, err != nil && !errors.Is(err, sql.ErrNoRows), "任务不存在")
			return
		}
		if t.FinishedAt == 0 {
			s.finishTask(t.ID, "canceled", nil, "已取消")
			if a := s.agent(t.SID); a != nil {
				_ = a.Send("task_cancel", map[string]string{"id": t.ID})
			}
		}
		ok(w, map[string]any{"taskId": t.ID, "status": "canceled", "canceledAt": time.Now().Unix()})
	})
}
