package server

// 路由监控方案：一套目标 + 频率 + 节点范围，保存后自动在匹配节点上生成 / 更新 / 移除受管路由计划。

import (
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"nodelux/internal/panel/store"
)

type polTarget struct {
	Host                  string `json:"host"`
	Label                 string `json:"label"`
	AddressFamily         string `json:"addressFamily"`
	SourceMonitorTargetID any    `json:"sourceMonitorTargetId"`
}

type polScope struct {
	Mode        string   `json:"mode"` // all | dynamic | sids
	GroupIDs    []string `json:"groupIds"`
	Tags        []string `json:"tags"`
	TagMatch    string   `json:"tagMatch"` // any | all
	Countries   []string `json:"countries"`
	SIDs        []string `json:"sids"`
	ExcludeSIDs []string `json:"excludeSids"`
}

type mtrPolicy struct {
	ID            string      `json:"id"`
	Name          string      `json:"name"`
	Targets       []polTarget `json:"targets"`
	IntervalType  string      `json:"intervalType"`
	MtrCount      int         `json:"mtrCount"`
	Enabled       bool        `json:"enabled"`
	AlertOnChange bool        `json:"alertOnChange"`
	Scope         polScope    `json:"scope"`
	CreatedAt     int64       `json:"createdAt"`
	UpdatedAt     int64       `json:"updatedAt"`
}

type syncStat struct {
	Created, Updated, Removed, Skipped int
}

func (s *Server) mtrPolicies() []*mtrPolicy {
	var l []*mtrPolicy
	_, _ = s.store.GetSetting("mtr.policies", &l)
	return l
}

func (s *Server) saveMTRPolicies(l []*mtrPolicy) error { return s.store.SetSetting("mtr.policies", l) }

// savePlans 方案和它在各节点上的检测计划一起存：只存上一半的话，提示保存失败，方案却已经建了或删了。
func (s *Server) savePlans(l []*mtrPolicy, all map[string][]*mtrSchedule) error {
	return s.store.SetSettings(map[string]any{"mtr.policies": l, "mtr.schedules": all})
}

// polInput 校验并规范化请求体。
func polInput(b map[string]any, base *mtrPolicy) (*mtrPolicy, string) {
	p := &mtrPolicy{IntervalType: "daily", MtrCount: 10, Enabled: true, Scope: polScope{Mode: "all", TagMatch: "any"}}
	if base != nil {
		cp := *base
		p = &cp
	}
	raw, _ := json.Marshal(b)
	var in struct {
		Name          *string      `json:"name"`
		Targets       *[]polTarget `json:"targets"`
		IntervalType  *string      `json:"intervalType"`
		MtrCount      *float64     `json:"mtrCount"`
		Enabled       *bool        `json:"enabled"`
		AlertOnChange *bool        `json:"alertOnChange"`
		Scope         *polScope    `json:"scope"`
	}
	if json.Unmarshal(raw, &in) != nil {
		return nil, "请求格式错误"
	}
	if in.Targets != nil {
		p.Targets = nil
		seen := map[string]bool{}
		for _, t := range *in.Targets {
			t.Host = strings.TrimSpace(strings.ToLower(t.Host))
			t.Label = strings.TrimSpace(t.Label)
			if t.AddressFamily != "ipv4" && t.AddressFamily != "ipv6" {
				t.AddressFamily = "auto"
			}
			if !validTarget(t.Host) {
				return nil, "目标地址无效：" + safeText(t.Host)
			}
			if len([]rune(t.Label)) > 40 || badNameChars(t.Label) {
				return nil, "目标名称需在 40 字以内且不含特殊字符"
			}
			k := t.Host + "|" + t.AddressFamily
			if !seen[k] {
				seen[k] = true
				p.Targets = append(p.Targets, t)
			}
		}
	}
	if len(p.Targets) == 0 || len(p.Targets) > mtrMaxSchedules {
		return nil, "检测目标需为 1–20 个"
	}
	if in.Name != nil {
		p.Name = strings.TrimSpace(*in.Name)
	}
	if p.Name == "" {
		p.Name = p.Targets[0].Label
		if p.Name == "" {
			p.Name = p.Targets[0].Host
		}
		if len(p.Targets) > 1 {
			p.Name += " 等 " + strconv.Itoa(len(p.Targets)) + " 个目标"
		}
	}
	if len([]rune(p.Name)) > 64 || badNameChars(p.Name) {
		return nil, "方案名称需在 64 字以内且不含特殊字符"
	}
	if in.IntervalType != nil {
		p.IntervalType = *in.IntervalType
	}
	if intervalSec[p.IntervalType] == 0 {
		return nil, "检测频率无效"
	}
	if in.MtrCount != nil {
		c := *in.MtrCount
		if c < 1 || c > 20 || c != float64(int(c)) {
			return nil, "每次检测次数必须在 1 到 20 之间"
		}
		p.MtrCount = int(c)
	}
	if in.Enabled != nil {
		p.Enabled = *in.Enabled
	}
	if in.AlertOnChange != nil {
		p.AlertOnChange = *in.AlertOnChange
	}
	if in.Scope != nil {
		sc := *in.Scope
		if sc.TagMatch != "all" {
			sc.TagMatch = "any"
		}
		switch sc.Mode {
		case "all":
		case "dynamic":
			if len(sc.GroupIDs)+len(sc.Tags)+len(sc.Countries) == 0 {
				return nil, "动态范围请至少选择一个分组、标签或国家/地区"
			}
		case "sids":
			if len(sc.SIDs) == 0 {
				return nil, "指定节点范围请至少选择一台服务器"
			}
			sc.ExcludeSIDs = nil
		default:
			return nil, "节点范围无效"
		}
		p.Scope = sc
	}
	return p, ""
}

// polMatch 节点是否在方案范围内。动态范围：填了的维度都要满足（分组任一、国家任一、标签按 any/all）。
func polMatch(p *mtrPolicy, v *store.Server) bool {
	if v.Status == 0 || v.Platform == "windows" || slices.Contains(p.Scope.ExcludeSIDs, v.SID) {
		return false
	}
	sc := p.Scope
	switch sc.Mode {
	case "all":
		return true
	case "sids":
		return slices.Contains(sc.SIDs, v.SID)
	}
	if len(sc.GroupIDs) > 0 && !slices.ContainsFunc(v.GroupIDs, func(g string) bool { return slices.Contains(sc.GroupIDs, g) }) {
		return false
	}
	if len(sc.Countries) > 0 && !slices.ContainsFunc(sc.Countries, func(c string) bool { return strings.EqualFold(c, v.LocationCode) }) {
		return false
	}
	if len(sc.Tags) > 0 {
		has := func(t string) bool {
			return slices.ContainsFunc(v.Tags, func(x store.Tag) bool { return strings.EqualFold(x.Name, t) })
		}
		if sc.TagMatch == "all" {
			for _, t := range sc.Tags {
				if !has(t) {
					return false
				}
			}
		} else if !slices.ContainsFunc(sc.Tags, has) {
			return false
		}
	}
	return true
}

// polWindows 在方案范围内、但因为是 Windows 而测不了的节点数。
func polWindows(p *mtrPolicy, servers []*store.Server) int {
	n := 0
	for _, v := range servers {
		if v.Platform == "windows" {
			c := *v
			if c.Platform = ""; polMatch(p, &c) {
				n++
			}
		}
	}
	return n
}

// skipNote 有目标没排上时的说明：节点计划数已满，或已经有相同目标的计划。
func skipNote(n int) any {
	if n == 0 {
		return nil
	}
	return map[string]any{"message": fmt.Sprintf("%d 个被跳过：节点已满 %d 个，或已有相同目标；这些不会按本方案的周期和通知设置执行", n, mtrMaxSchedules)}
}

// syncPolicy 让节点上的受管计划与方案一致。dry=true 只统计不写入。调用方需持有 mtrMu。
func (s *Server) syncPolicy(p *mtrPolicy, deleted bool, dry bool, all map[string][]*mtrSchedule, servers []*store.Server) (syncStat, int) {
	var st syncStat
	matched := 0
	now := time.Now().Unix()
	for _, v := range servers {
		want := !deleted && polMatch(p, v)
		if want {
			matched++
		}
		list := all[v.SID]
		var keep []*mtrSchedule
		have := map[string]*mtrSchedule{}
		for _, sc := range list {
			if sc.PolicyID != p.ID {
				keep = append(keep, sc)
				continue
			}
			k := sc.TargetHost + "|" + sc.AddressFamily
			if !want || have[k] != nil || !slices.ContainsFunc(p.Targets, func(t polTarget) bool { return t.Host+"|"+t.AddressFamily == k }) {
				st.Removed++
				continue
			}
			have[k] = sc
			changed := false
			if sc.IntervalType != p.IntervalType || sc.MtrCount != p.MtrCount {
				sc.IntervalType, sc.MtrCount, changed = p.IntervalType, p.MtrCount, true
			}
			if i := slices.IndexFunc(p.Targets, func(t polTarget) bool { return t.Host+"|"+t.AddressFamily == k }); sc.Label != p.Targets[i].Label {
				sc.Label, changed = p.Targets[i].Label, true
			}
			if sc.PolicyEnabled != p.Enabled { // 方案开关变了才覆盖；单独停用的计划保持停用
				sc.Enabled, sc.PolicyEnabled, changed = p.Enabled, p.Enabled, true
			}
			if changed {
				sc.ConfigVersion++
				st.Updated++
			}
			keep = append(keep, sc)
		}
		if want {
			for _, t := range p.Targets {
				k := t.Host + "|" + t.AddressFamily
				if have[k] != nil {
					continue
				}
				dup := slices.ContainsFunc(keep, func(sc *mtrSchedule) bool { return sc.TargetHost+"|"+sc.AddressFamily == k })
				if dup || len(keep) >= mtrMaxSchedules {
					st.Skipped++ // 已有相同目标的计划，或计划数已满
					continue
				}
				keep = append(keep, &mtrSchedule{ID: randHex(8), TargetHost: t.Host, Label: t.Label, AddressFamily: t.AddressFamily, IntervalType: p.IntervalType,
					MtrCount: p.MtrCount, Enabled: p.Enabled, PolicyEnabled: p.Enabled, PolicyID: p.ID, ConfigVersion: 1, CreatedAt: now})
				st.Created++
			}
		}
		if !dry {
			if len(keep) == 0 {
				delete(all, v.SID)
			} else {
				all[v.SID] = keep
			}
		}
	}
	return st, matched
}

// resyncPolicies 定期把动态范围的变化（新节点加入分组、改标签等）同步到计划。
func (s *Server) resyncPolicies() {
	servers, err := s.store.Servers()
	if err != nil {
		return
	}
	mtrMu.Lock() // 先加锁再读方案，不然会用旧方案盖掉刚改的
	defer mtrMu.Unlock()
	pols := s.mtrPolicies()
	if len(pols) == 0 {
		return
	}
	var all map[string][]*mtrSchedule
	_, _ = s.store.GetSetting("mtr.schedules", &all)
	if s.store.ReadFailed("mtr.schedules") { // 当成一个计划都没有的话，会全部重新建一遍
		return
	}
	if all == nil {
		all = map[string][]*mtrSchedule{}
	}
	total := syncStat{}
	for _, p := range pols {
		st, _ := s.syncPolicy(p, false, false, all, servers)
		total.Created += st.Created
		total.Removed += st.Removed
		total.Updated += st.Updated
	}
	if total.Created+total.Removed+total.Updated > 0 {
		_ = s.store.SetSetting("mtr.schedules", all)
	}
}

// changeCounts 每个节点、每个路由目标从某一刻起变过几次路由。
func (s *Server) changeCounts(since int64) map[string]int {
	out := map[string]int{}
	rows, err := s.store.DB.Query(`SELECT sid,target_key,COUNT(*) FROM mtr_changes WHERE started_at>=? GROUP BY sid,target_key`, since)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var sid, key string
		var n int
		if rows.Scan(&sid, &key, &n) == nil {
			out[sid+"|"+key] = n
		}
	}
	return out
}

func (s *Server) policyView(p *mtrPolicy, all map[string][]*mtrSchedule, servers []*store.Server) map[string]any {
	matched := 0
	for _, v := range servers {
		if polMatch(p, v) {
			matched++
		}
	}
	hs := map[string]int{"ok": 0, "warn": 0, "err": 0, "noResult": 0, "changed30d": 0}
	rank := map[string]int{"noResult": 1, "ok": 2, "warn": 3, "err": 4}
	health := map[string]string{} // 每个目标在各台节点里最差的状态
	active, why := 0, ""
	changes := s.changeCounts(time.Now().Unix() - 30*86400)
	for sid, list := range all {
		for _, sc := range list {
			if sc.PolicyID != p.ID {
				continue
			}
			active++
			hs["changed30d"] += changes[sid+"|sch:"+sc.ID]
			state := "warn"
			if sc.Enabled && sc.LastError != "" {
				state, why = "err", mtrWhy(sc.LastError)
			} else if ss := s.snaps(`sid=? AND target_key=? ORDER BY created_at DESC LIMIT 1`, sid, "sch:"+sc.ID); len(ss) == 0 {
				state = "noResult"
			} else if ss[0].Reached {
				state = "ok"
			}
			hs[state]++
			if k := sc.TargetHost + "|" + sc.AddressFamily; rank[state] > rank[health[k]] {
				health[k] = state
			}
		}
	}
	return map[string]any{"id": p.ID, "name": p.Name, "enabled": p.Enabled, "intervalType": p.IntervalType, "mtrCount": p.MtrCount,
		"targets": p.Targets, "targetCount": len(p.Targets), "scope": p.Scope, "alertOnChange": p.AlertOnChange,
		"matchedNodeCount": matched, "activeScheduleCount": active, "healthSummary": hs, "targetHealth": health, "failReason": nilIfEmpty(why),
		"createdAt": p.CreatedAt * 1000, "updatedAt": p.UpdatedAt * 1000}
}

func (s *Server) mtrPolicyRoutes(a func(string, http.HandlerFunc)) {
	// 读写都在 mtrMu 里，避免与调度器同时改计划。有一样没读出来就不能往下做（会说方案不存在、一台节点都不匹配）：
	// 已经回了页面，good 是 false
	load := func(w http.ResponseWriter) (pols []*mtrPolicy, all map[string][]*mtrSchedule, servers []*store.Server, good bool) {
		pols = s.mtrPolicies()
		_, _ = s.store.GetSetting("mtr.schedules", &all)
		if all == nil {
			all = map[string][]*mtrSchedule{}
		}
		servers, err := s.store.Servers()
		if good = err == nil && !s.store.ReadFailed("mtr.policies", "mtr.schedules"); !good {
			fail(w, 503, "DB_READ_FAILED", dbDownText)
		}
		return pols, all, servers, good
	}
	result := func(p *mtrPolicy, servers []*store.Server, st syncStat, matched, windows int, dry bool) map[string]any {
		out := map[string]any{"matchedNodeCount": matched, "windowsNodeCount": windows, "totalTargets": len(p.Targets), "willCreate": st.Created, "willUpdate": st.Updated,
			"willRemove": st.Removed, "willSkip": st.Skipped, "capacityWarning": skipNote(st.Skipped), "alertOwner": s.routeAlertOwner(p, servers), "dryRun": dry}
		if !dry {
			out["sync"] = map[string]any{"created": st.Created, "updated": st.Updated, "removed": st.Removed, "skipped": st.Skipped}
		}
		return out
	}
	isDry := func(r *http.Request, b map[string]any) bool {
		return b["dryRun"] == true || r.URL.Query().Get("dryRun") == "true"
	}
	onlyWindows := func(w http.ResponseWriter) {
		fail(w, 400, "WINDOWS_ONLY", "选中的都是 Windows 节点，Windows 探针暂不支持路由检测，没有保存")
	}

	a("GET /api/admin/v1/mtr/policies", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		var presets any
		_ = json.Unmarshal(mtrPresets, &presets)
		lack := unread()
		mtrMu.Lock()
		pols, all, servers, good := load(w)
		mtrMu.Unlock()
		if !good {
			return
		}
		items := []map[string]any{}
		for _, p := range pols {
			if k := strings.ToLower(q.Get("search")); k != "" && !strings.Contains(strings.ToLower(p.Name), k) &&
				!slices.ContainsFunc(p.Targets, func(t polTarget) bool {
					return strings.Contains(t.Host, k) || strings.Contains(strings.ToLower(t.Label), k)
				}) {
				continue
			}
			if e := q.Get("enabled"); e != "" && (e == "true") != p.Enabled {
				continue
			}
			if h := strings.ToLower(q.Get("targetHost")); h != "" && !slices.ContainsFunc(p.Targets, func(t polTarget) bool { return t.Host == h }) {
				continue
			}
			items = append(items, s.policyView(p, all, servers))
		}
		if lacking(w, lack) { // 不能显示成都还没有结果
			return
		}
		okMsg(w, "获取路由监控方案成功", map[string]any{"items": items, "total": len(items), "limit": 100, "offset": 0, "presets": presets})
	})

	a("POST /api/admin/v1/mtr/policies", func(w http.ResponseWriter, r *http.Request) {
		var b map[string]any
		if readJSON(r, &b) != nil {
			fail(w, 400, "INVALID_REQUEST", "请求格式错误")
			return
		}
		p, msg := polInput(b, nil)
		if msg != "" {
			fail(w, 400, "INVALID_POLICY", msg)
			return
		}
		dry := isDry(r, b)
		mtrMu.Lock()
		defer mtrMu.Unlock()
		pols, all, servers, good := load(w)
		if !good {
			return
		}
		if !dry && len(pols) >= 50 {
			fail(w, 400, "TOO_MANY_POLICIES", "最多 50 个方案")
			return
		}
		now := time.Now().Unix()
		p.ID, p.CreatedAt, p.UpdatedAt = "pol_"+randHex(6), now, now
		st, matched := s.syncPolicy(p, false, dry, all, servers)
		win := polWindows(p, servers)
		if !dry && matched == 0 && win > 0 {
			onlyWindows(w)
			return
		}
		if !dry {
			if saveFailed(w, s.savePlans(append(pols, p), all)) {
				return
			}
			s.audit(r, "mtr_policy_created", map[string]any{"id": p.ID, "name": p.Name, "nodes": matched, "created": st.Created})
		}
		out := result(p, servers, st, matched, win, dry)
		out["policy"] = s.policyView(p, all, servers)
		out["id"] = p.ID
		okMsg(w, "方案已创建", out)
	})

	update := func(w http.ResponseWriter, r *http.Request) {
		var b map[string]any
		if readJSON(r, &b) != nil {
			fail(w, 400, "INVALID_REQUEST", "请求格式错误")
			return
		}
		mtrMu.Lock()
		defer mtrMu.Unlock()
		pols, all, servers, good := load(w)
		if !good {
			return
		}
		i := slices.IndexFunc(pols, func(p *mtrPolicy) bool { return p.ID == r.PathValue("id") })
		if i < 0 {
			fail(w, 404, "POLICY_NOT_FOUND", "方案不存在")
			return
		}
		p, msg := polInput(b, pols[i])
		if msg != "" {
			fail(w, 400, "INVALID_POLICY", msg)
			return
		}
		dry := isDry(r, b)
		p.UpdatedAt = time.Now().Unix()
		st, matched := s.syncPolicy(p, false, dry, all, servers)
		win := polWindows(p, servers)
		if !dry && b["scope"] != nil && matched == 0 && win > 0 {
			onlyWindows(w)
			return
		}
		if !dry {
			pols[i] = p
			if saveFailed(w, s.savePlans(pols, all)) {
				return
			}
			s.audit(r, "mtr_policy_updated", map[string]any{"id": p.ID, "name": p.Name, "nodes": matched})
		}
		out := result(p, servers, st, matched, win, dry)
		out["policy"] = s.policyView(p, all, servers)
		okMsg(w, "方案已更新", out)
	}
	a("PUT /api/admin/v1/mtr/policies/{id}", update)
	a("PATCH /api/admin/v1/mtr/policies/{id}", update)

	a("DELETE /api/admin/v1/mtr/policies/{id}", func(w http.ResponseWriter, r *http.Request) {
		dry := r.URL.Query().Get("dryRun") == "true"
		keepHist := r.URL.Query().Get("retainHistory") != "false"
		mtrMu.Lock()
		defer mtrMu.Unlock()
		pols, all, servers, good := load(w)
		if !good {
			return
		}
		i := slices.IndexFunc(pols, func(p *mtrPolicy) bool { return p.ID == r.PathValue("id") })
		if i < 0 {
			fail(w, 404, "POLICY_NOT_FOUND", "方案不存在")
			return
		}
		p := pols[i]
		var ids []string
		for sid, l := range all {
			for _, sc := range l {
				if sc.PolicyID == p.ID {
					ids = append(ids, sid+"|"+sc.ID)
				}
			}
		}
		st, _ := s.syncPolicy(p, true, dry, all, servers)
		if !dry {
			if saveFailed(w, s.savePlans(slices.Delete(pols, i, i+1), all)) {
				return
			}
			if !keepHist {
				for _, x := range ids {
					sid, id, _ := strings.Cut(x, "|")
					_, _ = s.store.DB.Exec(`DELETE FROM mtr_snapshots WHERE sid=? AND target_key=?`, sid, "sch:"+id)
				}
			}
			s.audit(r, "mtr_policy_deleted", map[string]any{"id": p.ID, "name": p.Name, "removed": st.Removed, "retainHistory": keepHist})
		}
		okMsg(w, "方案已删除", map[string]any{"willRemove": st.Removed, "removedCount": st.Removed, "dryRun": dry})
	})

	a("POST /api/admin/v1/mtr/policies/actions/bind-nodes", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			PolicyIDs []string `json:"policyIds"`
			SIDs      []string `json:"sids"`
			Mode      string   `json:"mode"` // add | remove
			DryRun    bool     `json:"dryRun"`
		}
		if readJSON(r, &b) != nil || len(b.PolicyIDs) == 0 || len(b.SIDs) == 0 {
			fail(w, 400, "INVALID_REQUEST", "请选择方案和节点")
			return
		}
		mtrMu.Lock()
		defer mtrMu.Unlock()
		pols, all, servers, good := load(w)
		if !good {
			return
		}
		windows := 0
		if b.Mode != "remove" { // Windows 探针测不了路由，不加入
			n := len(b.SIDs)
			b.SIDs = slices.DeleteFunc(b.SIDs, func(sid string) bool {
				return slices.ContainsFunc(servers, func(v *store.Server) bool { return v.SID == sid && v.Platform == "windows" })
			})
			if windows = n - len(b.SIDs); len(b.SIDs) == 0 {
				onlyWindows(w)
				return
			}
		}
		total := syncStat{}
		results := []map[string]any{}
		updated := 0
		for _, id := range b.PolicyIDs {
			i := slices.IndexFunc(pols, func(p *mtrPolicy) bool { return p.ID == id })
			if i < 0 {
				results = append(results, map[string]any{"policyId": id, "ok": false, "reason": "POLICY_NOT_FOUND"})
				continue
			}
			cp := *pols[i]
			p, fixed := &cp, false
			for _, sid := range b.SIDs {
				if b.Mode == "remove" {
					p.Scope.SIDs = slices.DeleteFunc(slices.Clone(p.Scope.SIDs), func(x string) bool { return x == sid })
					if p.Scope.Mode != "sids" && !slices.Contains(p.Scope.ExcludeSIDs, sid) {
						p.Scope.ExcludeSIDs = append(slices.Clone(p.Scope.ExcludeSIDs), sid)
					}
					continue
				}
				p.Scope.ExcludeSIDs = slices.DeleteFunc(slices.Clone(p.Scope.ExcludeSIDs), func(x string) bool { return x == sid })
				switch p.Scope.Mode {
				case "sids":
					if !slices.Contains(p.Scope.SIDs, sid) {
						p.Scope.SIDs = append(slices.Clone(p.Scope.SIDs), sid)
					}
				case "dynamic": // 只是取消排除的，条件本来就符合；真在动态范围外的节点才转成指定节点
					matched := []string{}
					for _, v := range servers {
						if polMatch(p, v) {
							matched = append(matched, v.SID)
						}
					}
					if !slices.Contains(matched, sid) {
						p.Scope, fixed = polScope{Mode: "sids", SIDs: append(matched, sid), TagMatch: "any"}, true
					}
				}
			}
			if p.Scope.Mode == "sids" && len(p.Scope.SIDs) == 0 {
				results = append(results, map[string]any{"policyId": id, "ok": false, "reason": "EMPTY_NODE_SCOPE"})
				continue
			}
			st, _ := s.syncPolicy(p, false, b.DryRun, all, servers)
			total.Created += st.Created
			total.Removed += st.Removed
			total.Updated += st.Updated
			total.Skipped += st.Skipped
			if !b.DryRun {
				p.UpdatedAt = time.Now().Unix()
				pols[i] = p
			}
			updated++
			results = append(results, map[string]any{"policyId": id, "ok": true, "becomesFixed": fixed}) // 从动态范围变成了固定名单
		}
		if !b.DryRun && updated > 0 {
			if saveFailed(w, s.savePlans(pols, all)) {
				return
			}
			s.audit(r, "mtr_policy_bind_nodes", map[string]any{"policies": b.PolicyIDs, "nodes": len(b.SIDs), "mode": b.Mode})
		}
		okMsg(w, "已更新方案节点", map[string]any{"updatedPolicies": updated, "nodeCount": len(b.SIDs), "windowsNodeCount": windows, "results": results,
			"sync":            map[string]any{"created": total.Created, "updated": total.Updated, "removed": total.Removed, "skipped": total.Skipped},
			"capacityWarning": skipNote(total.Skipped), "dryRun": b.DryRun})
	})

	a("POST /api/admin/v1/mtr/schedules/batch", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			Action        string   `json:"action"` // enable | disable | delete
			SIDs          []string `json:"sids"`
			RetainHistory *bool    `json:"retainHistory"`
			DryRun        bool     `json:"dryRun"`
		}
		if readJSON(r, &b) != nil || len(b.SIDs) == 0 || (b.Action != "enable" && b.Action != "disable" && b.Action != "delete") {
			fail(w, 400, "INVALID_REQUEST", "请求格式错误")
			return
		}
		mtrMu.Lock()
		defer mtrMu.Unlock()
		_, all, _, good := load(w)
		if !good {
			return
		}
		upd, skip, del := 0, 0, 0
		var old [][2]string // 要一起删的历史：节点、计划
		for _, sid := range b.SIDs {
			list := all[sid]
			if b.Action == "delete" {
				del += len(list)
				if !b.DryRun {
					if b.RetainHistory != nil && !*b.RetainHistory {
						for _, sc := range list {
							old = append(old, [2]string{sid, "sch:" + sc.ID})
						}
					}
					delete(all, sid)
				}
				continue
			}
			want := b.Action == "enable"
			for _, sc := range list {
				if sc.Enabled == want {
					skip++
					continue
				}
				if !b.DryRun {
					sc.Enabled = want
					sc.ConfigVersion++
				}
				upd++
			}
		}
		if !b.DryRun {
			if saveFailed(w, s.store.SetSetting("mtr.schedules", all)) {
				return
			}
			for _, x := range old { // 计划存好了才删，没存上时历史还在
				_, _ = s.store.DB.Exec(`DELETE FROM mtr_snapshots WHERE sid=? AND target_key=?`, x[0], x[1])
			}
			s.audit(r, "mtr_schedules_batch", map[string]any{"action": b.Action, "nodes": len(b.SIDs), "updated": upd, "deleted": del})
		}
		okMsg(w, "批量操作完成", map[string]any{"updatedCount": upd, "skippedCount": skip, "failedCount": 0, "deletedCount": del, "dryRun": b.DryRun})
	})
}
