package server

// 接收外部消息（「通知管理 → 接收」）：
//   - Webhook 入口（通用 JSON / 宝塔面板）：外部系统 POST 到专属地址，按「接收消息」内置规则转发到通知渠道。
//     title / content(message/msg/text/body/description) / level / key / status；不带 key 时 60 秒内同标题同内容合并；
//     带 key 未恢复前只计次数，status=resolved 发恢复（只在告警发出过时）。
//   - 心跳入口（定时任务）：任务跑完请求一次地址；超过「截止 + 宽限」没上报按「心跳超时」规则告警一次，下次上报发恢复。
//     关联服务器掉线时暂停判定，恢复在线后再给一次宽限（最长 1 小时）。
//   - 返回码：200 已接收、400 格式非法或内容为空、404 地址无效或已停用、405 非 POST、413 超过 64 KB、
//     429 限流（单入口 60 次/分或 2000 次/天，全站 600 次/分）。
//   - 地址里的令牌只存哈希用于匹配，另加密保存一份用于「复制地址」；重新生成后旧地址立即失效。

import (
	"cmp"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"nodelux/internal/panel/store"
)

const (
	inboundMaxBody      = 64 << 10
	inboundPerEndpoint  = 500
	inboundTotal        = 20000
	inboundMaxOpenKeys  = 100
	inboundRuleWebhook  = "inbound-webhook"
	inboundRuleHB       = "inbound-heartbeat"
	inboundDedupWindow  = 60 * time.Second
	inboundMaxRegrace   = time.Hour
	inboundDefaultGrace = 900
)

var cstZone = time.FixedZone("UTC+8", 8*3600)

var inboundSources = []map[string]any{
	{"id": "json", "label": "通用 JSON", "kind": "webhook"},
	{"id": "baota", "label": "宝塔面板", "kind": "webhook"},
	{"id": "heartbeat", "label": "定时任务", "kind": "heartbeat"},
}

func inboundSourceLabel(id string) string {
	for _, x := range inboundSources {
		if x["id"] == id {
			return x["label"].(string)
		}
	}
	return id
}

type inboundSchedule struct {
	Type     string `json:"type"`
	Time     string `json:"time,omitempty"`
	EverySec int64  `json:"everySec,omitempty"`
}

type inboundEP struct {
	ID, Name, Kind, Source, SID string
	TokenHash, TokenEnc         string
	Schedule                    inboundSchedule
	GraceSec                    int64
	Enabled                     bool
	Created, Updated            int64 // ms
	LastReceived                int64 // ms
	Count                       int64
	HBStatus                    string // pending / ok / missed
	HBState                     string // "" / paused / waiting / regrace
	DueAt, RegraceUntil         int64  // ms
	LastMessageID, Sample       string
}

var inboundDDL = []string{
	`CREATE TABLE IF NOT EXISTS inbound_endpoints(
		id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, source TEXT NOT NULL, sid TEXT NOT NULL DEFAULT '',
		token_hash TEXT NOT NULL, token_enc TEXT NOT NULL DEFAULT '', schedule TEXT NOT NULL DEFAULT '{}', grace_sec INTEGER NOT NULL DEFAULT 900,
		enabled INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, last_received_at INTEGER NOT NULL DEFAULT 0,
		message_count INTEGER NOT NULL DEFAULT 0, hb_status TEXT NOT NULL DEFAULT 'pending', hb_state TEXT NOT NULL DEFAULT '',
		due_at INTEGER NOT NULL DEFAULT 0, regrace_until INTEGER NOT NULL DEFAULT 0, last_message_id TEXT NOT NULL DEFAULT '', sample TEXT NOT NULL DEFAULT '')`,
	`CREATE UNIQUE INDEX IF NOT EXISTS inbound_token ON inbound_endpoints(token_hash)`,
	`CREATE TABLE IF NOT EXISTS inbound_messages(
		id TEXT PRIMARY KEY, endpoint_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '',
		level TEXT NOT NULL DEFAULT '', biz_key TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, status_reason TEXT NOT NULL DEFAULT '',
		extra TEXT NOT NULL DEFAULT '', last_error TEXT NOT NULL DEFAULT '', received_at INTEGER NOT NULL)`,
	`CREATE INDEX IF NOT EXISTS inbound_messages_ep ON inbound_messages(endpoint_id, received_at)`,
	`CREATE TABLE IF NOT EXISTS inbound_incidents(
		endpoint_id TEXT NOT NULL, biz_key TEXT NOT NULL, opened_at INTEGER NOT NULL, notified INTEGER NOT NULL DEFAULT 0, count INTEGER NOT NULL DEFAULT 1,
		PRIMARY KEY(endpoint_id, biz_key))`,
}

func init() {
	store.RegisterSchema(inboundDDL...)
	store.RegisterColumn("inbound_messages", "event_id", "TEXT NOT NULL DEFAULT ''")
}

func (s *Server) inboundInitDB() {
	for _, q := range inboundDDL {
		_, _ = s.store.DB.Exec(q)
	}
}

const inboundCols = `id,name,kind,source,sid,token_hash,token_enc,schedule,grace_sec,enabled,created_at,updated_at,last_received_at,message_count,hb_status,hb_state,due_at,regrace_until,last_message_id,sample`

type rowScanner interface{ Scan(...any) error }

func scanInbound(r rowScanner) (*inboundEP, error) {
	var e inboundEP
	var sch string
	var en int
	if err := r.Scan(&e.ID, &e.Name, &e.Kind, &e.Source, &e.SID, &e.TokenHash, &e.TokenEnc, &sch, &e.GraceSec, &en, &e.Created, &e.Updated,
		&e.LastReceived, &e.Count, &e.HBStatus, &e.HBState, &e.DueAt, &e.RegraceUntil, &e.LastMessageID, &e.Sample); err != nil {
		return nil, err
	}
	_ = json.Unmarshal([]byte(sch), &e.Schedule)
	e.Enabled = en == 1
	return &e, nil
}

func (s *Server) inboundGet(id string) (*inboundEP, error) {
	return scanInbound(s.store.DB.QueryRow(`SELECT `+inboundCols+` FROM inbound_endpoints WHERE id=?`, id))
}

func (s *Server) inboundByToken(tok string) (*inboundEP, error) {
	return scanInbound(s.store.DB.QueryRow(`SELECT `+inboundCols+` FROM inbound_endpoints WHERE token_hash=?`, inboundHash(tok)))
}

func (s *Server) inboundList() []*inboundEP {
	rows, err := s.store.DB.Query(`SELECT ` + inboundCols + ` FROM inbound_endpoints ORDER BY created_at DESC`)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []*inboundEP
	for rows.Next() {
		if e, err := scanInbound(rows); err == nil {
			out = append(out, e)
		}
	}
	return out
}

func (s *Server) inboundSave(e *inboundEP) error {
	sch, _ := json.Marshal(e.Schedule)
	en := 0
	if e.Enabled {
		en = 1
	}
	_, err := s.store.DB.Exec(`INSERT INTO inbound_endpoints(`+inboundCols+`) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET name=excluded.name,sid=excluded.sid,token_hash=excluded.token_hash,token_enc=excluded.token_enc,schedule=excluded.schedule,
		grace_sec=excluded.grace_sec,enabled=excluded.enabled,updated_at=excluded.updated_at,last_received_at=excluded.last_received_at,message_count=excluded.message_count,
		hb_status=excluded.hb_status,hb_state=excluded.hb_state,due_at=excluded.due_at,regrace_until=excluded.regrace_until,last_message_id=excluded.last_message_id,sample=excluded.sample`,
		e.ID, e.Name, e.Kind, e.Source, e.SID, e.TokenHash, e.TokenEnc, string(sch), e.GraceSec, en, e.Created, e.Updated, e.LastReceived, e.Count,
		e.HBStatus, e.HBState, e.DueAt, e.RegraceUntil, e.LastMessageID, e.Sample)
	return err
}

func inboundHash(tok string) string {
	h := sha256.Sum256([]byte("nlx-inbound|" + tok))
	return hex.EncodeToString(h[:])
}

func (s *Server) inboundNewToken(e *inboundEP) error {
	tok := "nlxin_" + randHex(24)
	enc, err := s.seal(tok)
	if err != nil {
		return err
	}
	e.TokenHash, e.TokenEnc = inboundHash(tok), enc
	return nil
}

func (s *Server) inboundBase(r *http.Request) string {
	u := ""
	_, _ = s.store.GetSetting("site.url", &u)
	if u = strings.TrimRight(strings.TrimSpace(u), "/"); u != "" {
		return u
	}
	if r != nil {
		return origin(r)
	}
	return ""
}

func (s *Server) inboundAddress(r *http.Request, e *inboundEP) string {
	tok, err := s.unseal(e.TokenEnc)
	if err != nil || tok == "" {
		return ""
	}
	return s.inboundBase(r) + "/api/inbound/" + tok
}

// ---------- 心跳计划 ----------

var hhmmRe = regexp.MustCompile(`^([01]\d|2[0-3]):[0-5]\d$`)

func normSchedule(sc inboundSchedule) (inboundSchedule, bool) {
	switch sc.Type {
	case "", "daily":
		if sc.Time == "" {
			sc.Time = "02:30"
		}
		if !hhmmRe.MatchString(sc.Time) {
			return sc, false
		}
		return inboundSchedule{Type: "daily", Time: sc.Time}, true
	case "interval":
		if sc.EverySec < 300 || sc.EverySec > 30*86400 {
			return sc, false
		}
		return inboundSchedule{Type: "interval", EverySec: sc.EverySec}, true
	}
	return sc, false
}

// nextDue 严格晚于 after 的下一个截止时间（每天固定时间按 UTC+8；固定周期从 after 起算）。
func nextDue(sc inboundSchedule, after time.Time) time.Time {
	if sc.Type == "interval" {
		return after.Add(time.Duration(sc.EverySec) * time.Second)
	}
	var h, m int
	_, _ = fmt.Sscanf(sc.Time, "%d:%d", &h, &m)
	t := after.In(cstZone)
	d := time.Date(t.Year(), t.Month(), t.Day(), h, m, 0, 0, cstZone)
	for !d.After(after) {
		d = d.AddDate(0, 0, 1)
	}
	return d
}

// ---------- 渠道 / 规则 ----------

func (s *Server) inboundRule(key string) map[string]any {
	for _, r := range s.rulesCached() {
		if builtinKey(r) == key {
			return r
		}
	}
	return nil
}

func (s *Server) inboundChannels(kind string) map[string]any {
	key := inboundRuleWebhook
	if kind == "heartbeat" {
		key = inboundRuleHB
	}
	r := s.inboundRule(key)
	if r == nil || !ruleEnabled(r) {
		return map[string]any{"allowed": false, "channels": []string{}, "reason": "BUILTIN_RULE_DISABLED"}
	}
	ready := []string{}
	for _, c := range s.ruleChannels(r) {
		if okC, _ := s.channelReady(c); okC {
			ready = append(ready, c)
		}
	}
	if len(ready) == 0 {
		return map[string]any{"allowed": false, "channels": []string{}, "reason": "NO_CHANNELS"}
	}
	return map[string]any{"allowed": true, "channels": ready}
}

// inboundEmit 按内置规则发通知；把消息状态、原因和对应的通知记到 m 上。
func (s *Server) inboundEmit(m *inboundMsg, rule string, e *inboundEP, phase, severity, title, body, target string) {
	m.Status, m.Reason, m.EventID = s.inboundSend(rule, e, phase, severity, title, body, target)
}

func (s *Server) inboundSend(rule string, e *inboundEP, phase, severity, title, body, target string) (status, reason, eventID string) {
	r := s.inboundRule(rule)
	if r == nil || !ruleEnabled(r) {
		return "skipped", "BUILTIN_RULE_DISABLED", ""
	}
	evKey := "inboundMessage"
	if rule == inboundRuleHB {
		evKey = "heartbeatMissed"
	}
	if v, has := mm(mm(r["condition_json"])["events"])[evKey]; has && v != true {
		return "skipped", "BUILTIN_EVENT_DISABLED", ""
	}
	if ch := s.inboundChannels(e.Kind); ch["allowed"] != true {
		return "skipped", fmt.Sprint(ch["reason"]), ""
	}
	id := s.emit(r, nEvent{TargetKey: "inbound:" + e.ID + ":" + target, Phase: phase, Severity: severity, Category: "inbound",
		Title: title, Body: body, Type: evKey, SID: e.SID, Payload: map[string]any{"endpointId": e.ID, "endpointName": e.Name}})
	if id == "" {
		return "failed", "", ""
	}
	if s.inDND(time.Now()) {
		return "held", "", id
	}
	return "delivered", "", id // 真正的结果看这条通知的投递记录
}

// eventResults 一批通知实际发得怎么样：状态、原因代码、原因说明。
func (s *Server) eventResults(ids []string) map[string][3]string {
	out := map[string][3]string{}
	if len(ids) == 0 {
		return out
	}
	args := make([]any, len(ids))
	for i, id := range ids {
		args[i] = id
	}
	type sum struct {
		sent, wait, held, failed int
		code, text               string
	}
	by := map[string]*sum{}
	for _, d := range s.deliveriesWhere(`event_id IN (`+strings.TrimSuffix(strings.Repeat("?,", len(ids)), ",")+`)`, args...) {
		c := by[d.EventID]
		if c == nil {
			c = &sum{}
			by[d.EventID] = c
		}
		switch d.Status {
		case "success":
			c.sent++
		case "failed":
			c.failed++
			c.code, c.text = d.ReasonCode, d.ReasonText
		case "held":
			c.held++
		case "skipped":
			if c.failed == 0 {
				c.code, c.text = d.ReasonCode, d.ReasonText
			}
		default:
			c.wait++
		}
	}
	for id, c := range by {
		switch {
		case c.wait > 0:
			out[id] = [3]string{"queued", "", ""}
		case c.held > 0:
			out[id] = [3]string{"held", "", ""}
		case c.sent > 0 && c.failed > 0:
			out[id] = [3]string{"delivered", "partial", c.text}
		case c.sent > 0:
			out[id] = [3]string{"delivered", "", ""}
		case c.failed > 0:
			out[id] = [3]string{"failed", c.code, c.text}
		default:
			out[id] = [3]string{"skipped", c.code, c.text}
		}
	}
	return out
}

// inboundTold 这个故障的告警到底有没有通知到人。
func (s *Server) inboundTold(e *inboundEP, key string) bool {
	var id string
	if s.store.DB.QueryRow(`SELECT id FROM notify_events WHERE target_key=? AND phase='triggered' ORDER BY created_at DESC LIMIT 1`, "inbound:"+e.ID+":key:"+key).Scan(&id) != nil {
		return true // 记录已经清理，按通知过算
	}
	st, has := s.eventResults([]string{id})[id]
	return !has || st[0] != "failed" && st[0] != "skipped"
}

// inboundOpen 接收入口里还没恢复的告警（通知记录里的对象键）。
func (s *Server) inboundOpen() map[string]bool {
	out := map[string]bool{}
	rows, err := s.store.DB.Query(`SELECT endpoint_id,biz_key FROM inbound_incidents`)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var ep, key string
		if rows.Scan(&ep, &key) == nil {
			if key == "__heartbeat" {
				out["inbound:"+ep+":hb"] = true
			} else {
				out["inbound:"+ep+":key:"+key] = true
			}
		}
	}
	return out
}

// ---------- 消息记录 ----------

type inboundMsg struct {
	ID, EndpointID, Kind, Title, Summary, Level, BizKey, Status, Reason, Extra, LastError, EventID string

	At int64
}

func (s *Server) inboundAddMsg(m *inboundMsg) {
	m.ID = randHex(10)
	if m.At == 0 {
		m.At = time.Now().UnixMilli()
	}
	_, _ = s.store.DB.Exec(`INSERT INTO inbound_messages(id,endpoint_id,kind,title,summary,level,biz_key,status,status_reason,extra,last_error,received_at,event_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		m.ID, m.EndpointID, m.Kind, m.Title, m.Summary, m.Level, m.BizKey, m.Status, m.Reason, m.Extra, m.LastError, m.At, m.EventID)
	_, _ = s.store.DB.Exec(`DELETE FROM inbound_messages WHERE endpoint_id=? AND id NOT IN (SELECT id FROM inbound_messages WHERE endpoint_id=? ORDER BY received_at DESC LIMIT ?)`,
		m.EndpointID, m.EndpointID, inboundPerEndpoint)
	_, _ = s.store.DB.Exec(`DELETE FROM inbound_messages WHERE received_at < (SELECT received_at FROM inbound_messages ORDER BY received_at DESC LIMIT 1 OFFSET ?)`, inboundTotal)
}

func (s *Server) inboundMsgs(epID, where string, limit int, args ...any) []map[string]any {
	q := `SELECT id,kind,title,summary,level,biz_key,status,status_reason,extra,last_error,received_at,event_id FROM inbound_messages WHERE endpoint_id=?`
	if where != "" {
		q += " AND " + where
	}
	rows, err := s.store.DB.Query(q+` ORDER BY received_at DESC, rowid DESC LIMIT ?`, append(append([]any{epID}, args...), limit)...)
	out := []map[string]any{}
	if err != nil {
		return out
	}
	var evs []string
	for rows.Next() {
		var m inboundMsg
		if rows.Scan(&m.ID, &m.Kind, &m.Title, &m.Summary, &m.Level, &m.BizKey, &m.Status, &m.Reason, &m.Extra, &m.LastError, &m.At, &m.EventID) != nil {
			continue
		}
		evs = append(evs, m.EventID)
		v := map[string]any{"id": m.ID, "kind": m.Kind, "title": m.Title, "summary": m.Summary, "level": m.Level, "bizKey": m.BizKey,
			"status": m.Status, "statusReason": m.Reason, "receivedAt": m.At, "lastError": m.LastError}
		if m.Extra != "" {
			var ex map[string]any
			if json.Unmarshal([]byte(m.Extra), &ex) == nil {
				v["extra"] = ex
			}
		}
		out = append(out, v)
	}
	rows.Close() // 先关掉再查投递结果：数据库只有一个连接
	res := s.eventResults(slices.DeleteFunc(slices.Clone(evs), func(id string) bool { return id == "" }))
	for i, id := range evs {
		if st, has := res[id]; has {
			out[i]["status"], out[i]["statusReason"], out[i]["lastError"] = st[0], cmp.Or(st[1], fmt.Sprint(out[i]["statusReason"])), st[2]
		}
	}
	return out
}

// ---------- 视图 ----------

func (s *Server) inboundStatus(e *inboundEP) string {
	switch {
	case !e.Enabled:
		return "disabled"
	case e.Kind == "heartbeat" && (e.HBState == "paused" || e.HBState == "waiting"):
		return "paused"
	case e.Kind == "heartbeat":
		return e.HBStatus
	case e.LastReceived > 0:
		return "ok"
	}
	return "pending"
}

func (s *Server) inboundView(r *http.Request, e *inboundEP, detail bool) map[string]any {
	var due, last any
	if e.Kind == "heartbeat" && e.Enabled && e.DueAt > 0 {
		due = e.DueAt
	}
	if e.LastReceived > 0 {
		last = e.LastReceived
	}
	var sid any
	if e.SID != "" {
		sid = e.SID
	}
	v := map[string]any{"id": e.ID, "name": e.Name, "kind": e.Kind, "source": e.Source, "sourceLabel": inboundSourceLabel(e.Source),
		"sid": sid, "enabled": e.Enabled, "status": s.inboundStatus(e), "hbState": nilIfEmpty(e.HBState), "dueAt": due,
		"lastReceivedAt": last, "messageCount": e.Count, "channels": s.inboundChannels(e.Kind), "createdAt": e.Created, "updatedAt": e.Updated}
	if e.Kind == "heartbeat" {
		v["schedule"], v["graceSec"] = e.Schedule, e.GraceSec
	} else {
		var lm any
		if ms := s.inboundMsgs(e.ID, "", 1); len(ms) > 0 {
			lm = map[string]any{"receivedAt": ms[0]["receivedAt"], "title": ms[0]["title"], "kind": ms[0]["kind"]}
		}
		v["lastMessage"] = lm
	}
	if detail {
		addr := s.inboundAddress(r, e)
		v["address"] = addr
		if e.Kind == "heartbeat" && addr != "" {
			v["reportCommand"] = "curl -fsS '" + addr + "'"
		}
		if e.Kind == "heartbeat" {
			v["recentHeartbeats"] = s.inboundMsgs(e.ID, "kind='heartbeat'", 7)
			v["recentMessages"] = s.inboundMsgs(e.ID, "kind<>'heartbeat'", 50)
		} else {
			v["recentMessages"] = s.inboundMsgs(e.ID, "", 50)
		}
		v["lastMessageId"], v["sample"] = nilIfEmpty(e.LastMessageID), nilIfEmpty(e.Sample)
	}
	return v
}

// ---------- 后台接口 ----------

func (s *Server) inboundRoutes(a func(string, http.HandlerFunc), base string) {
	s.inboundInitDB()
	a("GET "+base+"/inbound/sources", func(w http.ResponseWriter, r *http.Request) { ok(w, inboundSources) })
	a("GET "+base+"/inbound/endpoints", func(w http.ResponseWriter, r *http.Request) {
		list := []any{}
		for _, e := range s.inboundList() {
			list = append(list, s.inboundView(r, e, false))
		}
		ok(w, list)
	})
	a("GET "+base+"/inbound/endpoints/{id}", func(w http.ResponseWriter, r *http.Request) {
		e, err := s.inboundGet(r.PathValue("id"))
		if err != nil {
			fail(w, 404, "NOT_FOUND", "入口不存在")
			return
		}
		ok(w, s.inboundView(r, e, true))
	})
	a("POST "+base+"/inbound/endpoints", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			Name     string           `json:"name"`
			Kind     string           `json:"kind"`
			Source   string           `json:"source"`
			SID      *string          `json:"sid"`
			Schedule *inboundSchedule `json:"schedule"`
			GraceSec int64            `json:"graceSec"`
		}
		if readJSON(r, &b) != nil {
			fail(w, 400, "BAD_REQUEST", "请求格式错误")
			return
		}
		now := time.Now()
		e := &inboundEP{ID: randHex(10), Name: strings.TrimSpace(b.Name), Kind: b.Kind, Source: b.Source, Enabled: true,
			Created: now.UnixMilli(), Updated: now.UnixMilli(), HBStatus: "pending"}
		if msg := s.inboundApply(e, b.Name, b.SID, b.Schedule, b.GraceSec, true); msg != "" {
			fail(w, 400, "INVALID_ENDPOINT", msg)
			return
		}
		if e.Kind == "heartbeat" {
			e.Source = "heartbeat"
			e.DueAt = nextDue(e.Schedule, now).UnixMilli()
		} else if e.Kind != "webhook" || (e.Source != "json" && e.Source != "baota") {
			fail(w, 400, "INVALID_ENDPOINT", "接收类型只能是 通用 JSON、宝塔面板 或 定时任务")
			return
		}
		if n := len(s.inboundList()); n >= 200 {
			fail(w, 400, "TOO_MANY", "接收入口最多 200 个")
			return
		}
		if err := s.inboundNewToken(e); err != nil {
			fail(w, 500, "KEY_UNAVAILABLE", "凭据主密钥不可用，无法生成地址")
			return
		}
		if err := s.inboundSave(e); err != nil {
			fail(w, 500, "INTERNAL", "保存失败")
			return
		}
		s.audit(r, "notification_inbound_endpoint_created", map[string]any{"id": e.ID, "name": e.Name, "kind": e.Kind, "source": e.Source})
		ok(w, s.inboundView(r, e, true))
	})
	a("PATCH "+base+"/inbound/endpoints/{id}", func(w http.ResponseWriter, r *http.Request) {
		e, err := s.inboundGet(r.PathValue("id"))
		if err != nil {
			fail(w, 404, "NOT_FOUND", "入口不存在")
			return
		}
		var b struct {
			Name     *string          `json:"name"`
			Enabled  *bool            `json:"enabled"`
			SID      *string          `json:"sid"`
			Schedule *inboundSchedule `json:"schedule"`
			GraceSec int64            `json:"graceSec"`
		}
		raw, _ := io.ReadAll(io.LimitReader(r.Body, 64<<10))
		if json.Unmarshal(raw, &b) != nil {
			fail(w, 400, "BAD_REQUEST", "请求格式错误")
			return
		}
		var has map[string]json.RawMessage
		_ = json.Unmarshal(raw, &has)
		name := e.Name
		if b.Name != nil {
			name = *b.Name
		}
		oldSch, oldSID, oldGrace, wasOn := e.Schedule, e.SID, e.GraceSec, e.Enabled
		sid := b.SID
		if _, okS := has["sid"]; okS && sid == nil {
			empty := ""
			sid = &empty
		}
		if msg := s.inboundApply(e, name, sid, b.Schedule, b.GraceSec, false); msg != "" {
			fail(w, 400, "INVALID_ENDPOINT", msg)
			return
		}
		if b.Enabled != nil {
			e.Enabled = *b.Enabled
		}
		now := time.Now()
		// 新建、重新启用或修改计划后，从下一个截止时间开始判定
		if e.Kind == "heartbeat" && ((e.Enabled && !wasOn) || e.Schedule != oldSch || e.SID != oldSID || e.GraceSec != oldGrace) {
			e.DueAt, e.HBState, e.RegraceUntil = nextDue(e.Schedule, now).UnixMilli(), "", 0
			if e.LastReceived > 0 {
				e.HBStatus = "ok"
			} else {
				e.HBStatus = "pending"
			}
			_, _ = s.store.DB.Exec(`DELETE FROM inbound_incidents WHERE endpoint_id=? AND biz_key='__heartbeat'`, e.ID)
		}
		e.Updated = now.UnixMilli()
		if err := s.inboundSave(e); err != nil {
			fail(w, 500, "INTERNAL", "保存失败")
			return
		}
		s.audit(r, "notification_inbound_endpoint_updated", map[string]any{"id": e.ID, "name": e.Name, "enabled": e.Enabled})
		ok(w, s.inboundView(r, e, true))
	})
	a("DELETE "+base+"/inbound/endpoints/{id}", func(w http.ResponseWriter, r *http.Request) {
		e, err := s.inboundGet(r.PathValue("id"))
		if err != nil {
			fail(w, 404, "NOT_FOUND", "入口不存在")
			return
		}
		for _, q := range []string{`DELETE FROM inbound_messages WHERE endpoint_id=?`, `DELETE FROM inbound_incidents WHERE endpoint_id=?`,
			`DELETE FROM inbound_endpoints WHERE id=?`} {
			if _, err := s.store.DB.Exec(q, e.ID); saveFailed(w, err) {
				return
			}
		}
		s.audit(r, "notification_inbound_endpoint_deleted", map[string]any{"id": e.ID, "name": e.Name})
		okMsg(w, "入口已删除", nil)
	})
	a("POST "+base+"/inbound/endpoints/{id}/actions/regenerate-token", func(w http.ResponseWriter, r *http.Request) {
		e, err := s.inboundGet(r.PathValue("id"))
		if err != nil {
			fail(w, 404, "NOT_FOUND", "入口不存在")
			return
		}
		if err := s.inboundNewToken(e); err != nil {
			fail(w, 500, "KEY_UNAVAILABLE", "凭据主密钥不可用，无法生成地址")
			return
		}
		e.Updated = time.Now().UnixMilli()
		if err := s.inboundSave(e); err != nil {
			fail(w, 500, "INTERNAL", "保存失败")
			return
		}
		s.audit(r, "notification_inbound_token_regenerated", map[string]any{"id": e.ID, "name": e.Name})
		ok(w, s.inboundView(r, e, true))
	})
}

// inboundApply 校验并写入名称 / 关联服务器 / 计划 / 宽限。
func (s *Server) inboundApply(e *inboundEP, name string, sid *string, sch *inboundSchedule, grace int64, create bool) string {
	name = strings.TrimSpace(name)
	if name == "" || utf8.RuneCountInString(name) > 64 {
		return "名称不能为空，最多 64 个字"
	}
	e.Name = safeText(name)
	if e.Kind != "heartbeat" {
		return ""
	}
	if sid != nil {
		if *sid != "" {
			if _, err := s.store.Server(*sid); err != nil {
				return "关联的服务器不存在"
			}
		}
		e.SID = *sid
	}
	if sch != nil {
		n, okS := normSchedule(*sch)
		if !okS {
			return "截止时间格式不对：每天固定时间填 HH:MM，固定周期 5 分钟到 30 天"
		}
		e.Schedule = n
	} else if create {
		e.Schedule = inboundSchedule{Type: "daily", Time: "02:30"}
	}
	if grace != 0 || create {
		if grace == 0 {
			grace = inboundDefaultGrace
		}
		if grace < 60 || grace > 86400 {
			return "宽限时间 1 分钟到 24 小时"
		}
		e.GraceSec = grace
	}
	return ""
}

// ---------- 公开接收地址 ----------

type inboundLimiter struct {
	mu     sync.Mutex
	minute map[string][]int64
	day    map[string][]int64
	global []int64
}

var inLim = &inboundLimiter{minute: map[string][]int64{}, day: map[string][]int64{}}

func trimWin(a []int64, since int64) []int64 {
	i := sort.Search(len(a), func(i int) bool { return a[i] > since })
	return a[i:]
}

func (l *inboundLimiter) allow(id string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	t := now.UnixMilli()
	l.global = trimWin(l.global, t-60000)
	l.minute[id] = trimWin(l.minute[id], t-60000)
	l.day[id] = trimWin(l.day[id], t-86400000)
	if len(l.global) >= 600 || len(l.minute[id]) >= 60 || len(l.day[id]) >= 2000 {
		return false
	}
	l.global = append(l.global, t)
	l.minute[id] = append(l.minute[id], t)
	l.day[id] = append(l.day[id], t)
	return true
}

func inboundReply(w http.ResponseWriter, code int, status, msg string) {
	writeJSON(w, code, map[string]any{"ok": code == 200, "status": status, "message": msg})
}

func (s *Server) handleInbound(w http.ResponseWriter, r *http.Request) {
	e, err := s.inboundByToken(r.PathValue("token"))
	if err != nil && !errors.Is(err, sql.ErrNoRows) { // 数据库没读到，不知道有没有这个地址
		inboundReply(w, 503, "unavailable", dbDownText)
		return
	}
	if err != nil || !e.Enabled {
		inboundReply(w, 404, "not_found", "地址无效或已停用")
		return
	}
	if e.Kind == "webhook" && r.Method != http.MethodPost {
		w.Header().Set("Allow", "POST")
		inboundReply(w, 405, "method_not_allowed", "只接受 POST 请求")
		return
	}
	if e.Kind == "heartbeat" && r.Method != http.MethodPost && r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, POST")
		inboundReply(w, 405, "method_not_allowed", "只接受 GET 或 POST 请求")
		return
	}
	now := time.Now()
	if !inLim.allow(e.ID, now) {
		inboundReply(w, 429, "rate_limited", "请求太频繁（单入口 60 次/分、2000 次/天，全站 600 次/分）")
		return
	}
	body, _ := io.ReadAll(io.LimitReader(r.Body, inboundMaxBody+1))
	if len(body) > inboundMaxBody {
		s.inboundAddMsg(&inboundMsg{EndpointID: e.ID, Kind: "message", Status: "dropped", Reason: "too_large"})
		inboundReply(w, 413, "too_large", "请求超过 64 KB")
		return
	}
	if e.Kind == "heartbeat" {
		if err := s.inboundHeartbeat(e, now); err != nil {
			inboundReply(w, 503, "unavailable", saveText("没有存下来", err))
			return
		}
		inboundReply(w, 200, "received", "已接收")
		return
	}
	code, st, msg := s.inboundWebhook(e, r, body, now)
	inboundReply(w, code, st, msg)
}

var contentAliases = []string{"content", "message", "msg", "text", "body", "description"}

var baotaWarn = regexp.MustCompile(`失败|异常|告警|到期|警告|错误|宕机|离线|不足|过高`)

var inboundMsgMu sync.Mutex

func (s *Server) inboundWebhook(e *inboundEP, r *http.Request, body []byte, now time.Time) (int, string, string) {
	sample := cutUTF8(string(body), 8<<10)
	fields := map[string]any{}
	ct, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	// 表单格式；但很多工具（如 curl -d）发 JSON 时也标成表单，看着像 JSON 的按 JSON 解析
	if t := strings.TrimSpace(string(body)); ct == "application/x-www-form-urlencoded" && !strings.HasPrefix(t, "{") {
		vals, err := url.ParseQuery(string(body))
		if err != nil {
			return s.inboundReject(e, sample, "invalid_payload", now)
		}
		for k, v := range vals {
			if len(v) > 0 {
				fields[k] = v[0]
			}
		}
	} else if err := json.Unmarshal(body, &fields); err != nil || fields == nil {
		return s.inboundReject(e, sample, "invalid_json", now)
	}
	str := func(k string) string {
		switch x := fields[k].(type) {
		case string:
			return strings.TrimSpace(x)
		case nil:
			return ""
		case float64:
			return strconv.FormatFloat(x, 'f', -1, 64)
		case bool:
			return fmt.Sprint(x)
		default:
			b, _ := json.Marshal(x)
			return string(b)
		}
	}
	used := map[string]bool{"title": true, "level": true, "key": true, "status": true}
	title := str("title")
	content := ""
	for _, k := range contentAliases {
		used[k] = true
		if content == "" {
			content = str(k)
		}
	}
	if title == "" && content == "" {
		return s.inboundReject(e, sample, "invalid_payload", now)
	}
	if title == "" {
		title = "消息"
	}
	title, content = cutUTF8(safeText(title), 600), cutUTF8(safeText(content), 3000)
	title = string([]rune(title)[:min(200, utf8.RuneCountInString(title))])
	content = string([]rune(content)[:min(1000, utf8.RuneCountInString(content))])
	level := strings.ToLower(str("level"))
	switch level {
	case "warn", "warning":
		level = "warning"
	case "error", "critical", "fatal":
		level = "critical"
	default:
		level = "info"
	}
	if e.Source == "baota" && fields["level"] == nil {
		level = "info"
		if baotaWarn.MatchString(title + content) {
			level = "warning"
		}
	}
	key := cutUTF8(str("key"), 200)
	resolved := key != "" && strings.EqualFold(str("status"), "resolved")
	extra := map[string]any{}
	for k, v := range fields {
		if !used[k] {
			extra[k] = v
		}
	}
	exs := ""
	if len(extra) > 0 {
		b, _ := json.Marshal(extra)
		if len(b) > 2048 {
			b, _ = json.Marshal(map[string]any{"_truncated": true, "_preview": cutUTF8(string(b), 1800)})
		}
		exs = string(b)
	}
	m := &inboundMsg{EndpointID: e.ID, Kind: "message", Title: title, Summary: content, Level: level, BizKey: key, Extra: exs, At: now.UnixMilli()}
	severity := map[string]string{"info": "info", "warning": "warning", "critical": "critical"}[level]
	body2 := content
	src := "来源：" + e.Name
	if body2 == "" {
		body2 = src
	} else {
		body2 += "\n" + src
	}
	inboundMsgMu.Lock() // 两条一样的消息同时到，只能有一条去发通知
	defer inboundMsgMu.Unlock()
	switch {
	case key == "":
		var n int
		_ = s.store.DB.QueryRow(`SELECT COUNT(*) FROM inbound_messages WHERE endpoint_id=? AND kind='message' AND title=? AND summary=? AND status NOT IN ('dropped','skipped','failed','merged') AND received_at>?`,
			e.ID, title, content, now.Add(-inboundDedupWindow).UnixMilli()).Scan(&n)
		if n > 0 {
			m.Status, m.Reason = "merged", "duplicate"
		} else {
			s.inboundEmit(m, inboundRuleWebhook, e, "notice", severity, title, body2, "msg:"+randHex(4))
		}
	case resolved:
		m.Kind = "resolved"
		var notified int
		err := s.store.DB.QueryRow(`SELECT notified FROM inbound_incidents WHERE endpoint_id=? AND biz_key=?`, e.ID, key).Scan(&notified)
		switch {
		case err != nil:
			m.Status, m.Reason = "skipped", "no_open_incident"
		case notified == 0 || !s.inboundTold(e, key):
			_, _ = s.store.DB.Exec(`DELETE FROM inbound_incidents WHERE endpoint_id=? AND biz_key=?`, e.ID, key)
			m.Status, m.Reason = "skipped", "firing_not_notified"
		default:
			s.inboundEmit(m, inboundRuleWebhook, e, "recovered", "info", title, body2, "key:"+key)
			if m.Status != "failed" { // 没发出去的留着，对方重发时再发
				_, _ = s.store.DB.Exec(`DELETE FROM inbound_incidents WHERE endpoint_id=? AND biz_key=?`, e.ID, key)
			}
		}
	default:
		m.Kind = "firing"
		var told, open int
		err := s.store.DB.QueryRow(`SELECT notified FROM inbound_incidents WHERE endpoint_id=? AND biz_key=?`, e.ID, key).Scan(&told)
		_ = s.store.DB.QueryRow(`SELECT COUNT(*) FROM inbound_incidents WHERE endpoint_id=?`, e.ID).Scan(&open)
		switch {
		case err == nil && told == 1 && s.inboundTold(e, key):
			_, _ = s.store.DB.Exec(`UPDATE inbound_incidents SET count=count+1 WHERE endpoint_id=? AND biz_key=?`, e.ID, key)
			m.Status, m.Reason = "merged", "incident_open"
		case err != nil && open >= inboundMaxOpenKeys:
			s.inboundEmit(m, inboundRuleWebhook, e, "notice", severity, title, body2, "msg:"+randHex(4))
			if m.Reason == "" {
				m.Reason = "too_many_open_keys"
			}
		default:
			// 新的故障；或者之前那次没通知出去（渠道没配好、规则停用、发送失败），再发一次
			s.inboundEmit(m, inboundRuleWebhook, e, "triggered", severity, title, body2, "key:"+key)
			notified := 0
			if m.Status == "delivered" || m.Status == "held" {
				notified = 1
			}
			_, _ = s.store.DB.Exec(`INSERT INTO inbound_incidents(endpoint_id,biz_key,opened_at,notified) VALUES(?,?,?,?)
				ON CONFLICT(endpoint_id,biz_key) DO UPDATE SET notified=excluded.notified, count=inbound_incidents.count+1`, e.ID, key, now.UnixMilli(), notified)
		}
	}
	s.inboundAddMsg(m)
	e.LastReceived, e.Count, e.LastMessageID, e.Sample = now.UnixMilli(), e.Count+1, m.ID, sample
	_, _ = s.store.DB.Exec(`UPDATE inbound_endpoints SET last_received_at=?, message_count=message_count+1, last_message_id=?, sample=? WHERE id=?`,
		e.LastReceived, m.ID, sample, e.ID)
	if m.Status == "failed" { // 没存进数据库，通知也没发：如实说，对方可以重发
		return 503, "unavailable", saveText("没有存下来，通知没有发出去")
	}
	return 200, m.Status, "已接收"
}

func (s *Server) inboundReject(e *inboundEP, sample, reason string, now time.Time) (int, string, string) {
	m := &inboundMsg{EndpointID: e.ID, Kind: "message", Status: "dropped", Reason: reason, At: now.UnixMilli()}
	s.inboundAddMsg(m)
	_, _ = s.store.DB.Exec(`UPDATE inbound_endpoints SET last_message_id=?, sample=? WHERE id=?`, m.ID, sample, e.ID)
	msg := map[string]string{"invalid_json": "不是合法 JSON", "invalid_payload": "缺少标题或内容"}[reason]
	return 400, reason, msg
}

// ---------- 心跳 ----------

var inboundHBMu sync.Mutex

// inboundHeartbeat 记一次上报。没存下来就当没收到，返回错误，让对方再报一次。
func (s *Server) inboundHeartbeat(e *inboundEP, now time.Time) error {
	inboundHBMu.Lock()
	defer inboundHBMu.Unlock()
	if x, err := s.inboundGet(e.ID); err == nil {
		e = x
	}
	t := now.UnixMilli()
	reason := "ontime"
	if e.DueAt > 0 && t > e.DueAt {
		reason = "late"
	}
	missed := e.HBStatus == "missed"
	// 新的截止时间：先按上报的时刻找出它满足的是哪一次截止（宽限内迟到的算上一次），再取下一次。
	// 不能从原来的截止往后加：一天里多报几次，截止就会被推到好几天以后。已经超时的从现在算下一个。
	switch {
	case e.Schedule.Type == "interval":
		e.DueAt = nextDue(e.Schedule, now).UnixMilli()
	case e.DueAt > 0 && t <= e.DueAt+e.GraceSec*1000:
		met := nextDue(e.Schedule, now.Add(-time.Duration(e.GraceSec)*time.Second))
		e.DueAt = nextDue(e.Schedule, met).UnixMilli()
	default:
		e.DueAt = nextDue(e.Schedule, now).UnixMilli()
	}
	e.HBStatus, e.LastReceived, e.Count = "ok", t, e.Count+1
	if e.HBState == "regrace" {
		e.HBState, e.RegraceUntil = "", 0
	}
	if err := s.inboundSave(e); err != nil {
		return err
	}
	if missed {
		m := &inboundMsg{EndpointID: e.ID, Kind: "recovered", Title: "恢复上报", At: t}
		s.inboundEmit(m, inboundRuleHB, e, "recovered", "info", "定时任务恢复上报："+e.Name, "已重新收到上报（"+now.In(cstZone).Format("01-02 15:04")+"）", "hb")
		s.inboundAddMsg(m)
		_, _ = s.store.DB.Exec(`DELETE FROM inbound_incidents WHERE endpoint_id=? AND biz_key='__heartbeat'`, e.ID)
	}
	s.inboundAddMsg(&inboundMsg{EndpointID: e.ID, Kind: "heartbeat", Status: "received", Reason: reason, At: t})
	return nil
}

// inboundCheck 定期判定心跳超时（RunNotifier 里每 10 秒调用）。
func (s *Server) inboundCheck(now time.Time) {
	inboundHBMu.Lock()
	defer inboundHBMu.Unlock()
	var live map[string]bool
	for _, e := range s.inboundList() {
		if e.Kind != "heartbeat" || !e.Enabled || e.DueAt == 0 {
			continue
		}
		t := now.UnixMilli()
		changed := false
		if e.SID != "" {
			if _, err := s.store.Server(e.SID); errors.Is(err, store.ErrNotFound) { // 关联的服务器已经删掉，按没有关联继续判定
				e.SID, e.HBState, e.RegraceUntil, changed = "", "", 0, true
			}
		}
		if e.SID != "" {
			if live == nil {
				live = map[string]bool{}
				for sid, l := range s.hub.Snapshot() {
					live[sid] = l.Online(now)
				}
			}
			on, known := live[e.SID]
			if !known {
				if v, err := s.store.Server(e.SID); err != nil || v.LastOnline == 0 {
					if e.HBState != "waiting" {
						e.HBState, changed = "waiting", true
					}
					if changed {
						_ = s.inboundSave(e)
					}
					continue
				}
			}
			switch {
			case !on && e.HBState != "paused":
				e.HBState, changed = "paused", true
			case on && (e.HBState == "paused" || e.HBState == "waiting"):
				e.HBState, changed = "regrace", true
				e.RegraceUntil = now.Add(min(time.Duration(e.GraceSec)*time.Second, inboundMaxRegrace)).UnixMilli()
			}
			if e.HBState == "paused" {
				if changed {
					_ = s.inboundSave(e)
				}
				continue
			}
		}
		deadline := max(e.DueAt+e.GraceSec*1000, e.RegraceUntil)
		if e.HBStatus != "missed" && t > deadline {
			e.HBStatus, changed = "missed", true
			title := "定时任务超时未上报：" + e.Name
			body := "截止 " + time.UnixMilli(e.DueAt).In(cstZone).Format("01-02 15:04") + "（UTC+8），宽限 " + fmtDur(e.GraceSec) + " 内没有收到上报"
			m := &inboundMsg{EndpointID: e.ID, Kind: "missed", Title: "超时未上报", At: t}
			s.inboundEmit(m, inboundRuleHB, e, "triggered", "warning", title, body, "hb")
			s.inboundAddMsg(m)
			_, _ = s.store.DB.Exec(`INSERT OR REPLACE INTO inbound_incidents(endpoint_id,biz_key,opened_at,notified) VALUES(?,?,?,1)`, e.ID, "__heartbeat", t)
		}
		if e.HBState == "regrace" && t > e.RegraceUntil {
			e.HBState, e.RegraceUntil, changed = "", 0, true
		}
		if changed {
			_ = s.inboundSave(e)
		}
	}
}
