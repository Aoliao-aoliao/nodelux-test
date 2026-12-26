package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"nodelux/internal/panel/store"
)

// 分组管理 /admin/groups 与商家管理 /admin/merchants。

func (s *Server) groupMerchantRoutes(m *http.ServeMux) {
	a := func(pattern string, h http.HandlerFunc) { m.Handle(pattern, s.requireAdmin(h)) }

	// ---------- 分组 ----------
	a("GET /api/admin/v1/groups", func(w http.ResponseWriter, r *http.Request) {
		legacyOK(w, map[string]any{"groups": s.groupRows()})
	})
	a("POST /admin/groups/add", func(w http.ResponseWriter, r *http.Request) {
		name, okN := groupName(w, r)
		if !okN {
			return
		}
		g, err := s.store.AddGroup(name)
		if err != nil {
			fail(w, 500, "INTERNAL", "添加分组失败", err)
			return
		}
		row := map[string]any{"id": g.ID, "name": g.Name, "top": g.Top, "is_default": 0, "server_count": 0}
		writeJSON(w, 200, map[string]any{"status": 1, "success": true, "msg": "分组已添加", "data": row, "group": row})
	})
	a("POST /admin/groups/{id}/edit", func(w http.ResponseWriter, r *http.Request) {
		name, okN := groupName(w, r)
		if !okN {
			return
		}
		if goneOrFailed(w, s.store.RenameGroup(r.PathValue("id"), name), "分组不存在") {
			return
		}
		s.onGroupsChanged()
		legacyOK(w, "分组已保存")
	})
	a("POST /admin/groups/{id}/del", func(w http.ResponseWriter, r *http.Request) {
		switch err := s.store.DeleteGroup(r.PathValue("id")); {
		case errors.Is(err, store.ErrDefaultGroup):
			fail(w, 400, "DEFAULT_GROUP", "默认分组不能删除")
		case errors.Is(err, store.ErrNotFound):
			fail(w, 404, "NOT_FOUND", "分组不存在")
		case err != nil:
			fail(w, 500, "INTERNAL", "删除分组失败", err)
		default:
			s.onGroupsChanged()
			legacyOK(w, "分组已删除")
		}
	})
	a("GET /api/admin/v1/groups/{id}/usage", func(w http.ResponseWriter, r *http.Request) {
		rules, policies, err := s.groupUsage(r.PathValue("id"))
		if err != nil {
			s.log.Error("查分组用在哪里失败", "err", err)
			fail(w, 500, "INTERNAL", "读取失败")
			return
		}
		legacyOK(w, map[string]any{"rules": rules, "routePolicies": policies})
	})
	a("POST /admin/groups/order", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Groups []string `json:"groups"`
		}
		if readJSON(r, &body) != nil || len(body.Groups) > 1000 {
			fail(w, 400, "BAD_REQUEST", "参数错误")
			return
		}
		if err := s.store.OrderGroups(body.Groups); err != nil {
			fail(w, 500, "INTERNAL", "保存排序失败", err)
			return
		}
		s.onGroupsChanged()
		legacyOK(w, "排序已保存")
	})

	// ---------- 商家 ----------
	a("GET /api/admin/v1/merchants", func(w http.ResponseWriter, r *http.Request) {
		legacyOK(w, map[string]any{"merchants": s.merchantRows(), "affTagSettings": s.affTagSettings()})
	})
	a("POST /admin/merchants/add", func(w http.ResponseWriter, r *http.Request) {
		m, okM := merchantForm(w, r)
		if !okM {
			return
		}
		id, err := s.store.AddMerchant(m)
		if err != nil {
			fail(w, 500, "INTERNAL", "添加商家失败", err)
			return
		}
		legacyOK(w, map[string]any{"id": id})
	})
	a("POST /admin/merchants/{id}/edit", func(w http.ResponseWriter, r *http.Request) {
		id, _ := strconv.ParseInt(r.PathValue("id"), 10, 64)
		m, okM := merchantForm(w, r)
		if !okM {
			return
		}
		m.ID = id
		if goneOrFailed(w, s.store.UpdateMerchant(m), "商家不存在") {
			return
		}
		s.syncMerchantNameTags(m)
		legacyOK(w, "已保存")
	})
	a("POST /admin/merchants/{id}/del", func(w http.ResponseWriter, r *http.Request) {
		id, _ := strconv.ParseInt(r.PathValue("id"), 10, 64)
		if goneOrFailed(w, s.store.DeleteMerchant(id), "商家不存在") {
			return
		}
		// 关联服务器自动解绑
		servers, _ := s.store.Servers()
		for _, v := range servers {
			if v.MerchantID() == id {
				v.SetData("merchant_id", nil)
				dropMerchantTags(v) // 商家没了，"购买同款"链接会失效，一并移除自动加的标签
				_ = s.store.SaveServer(v)
			}
		}
		legacyOK(w, "已删除")
	})
	a("GET /api/admin/v1/merchants/aff-tag-settings", func(w http.ResponseWriter, r *http.Request) {
		legacyOK(w, s.affTagSettings())
	})
	saveAff := func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			InjectOnFirstBind bool `json:"injectOnFirstBind"`
			Candidates        struct {
				Purchase     struct{ Enabled bool } `json:"purchase"`
				MerchantName struct{ Enabled bool } `json:"merchant_name"`
			} `json:"candidates"`
		}
		if readJSON(r, &body) != nil {
			fail(w, 400, "BAD_REQUEST", "参数错误")
			return
		}
		cfg := affTagCfg{Inject: body.InjectOnFirstBind, Purchase: body.Candidates.Purchase.Enabled, MerchantName: body.Candidates.MerchantName.Enabled}
		if err := s.store.SetSetting("merchant_aff_tags", cfg); err != nil {
			fail(w, 500, "INTERNAL", "保存失败", err)
			return
		}
		legacyOK(w, s.affTagSettings())
	}
	a("PUT /api/admin/v1/merchants/aff-tag-settings", saveAff) // 后台页面用 PUT 保存
	a("POST /api/admin/v1/merchants/aff-tag-settings", saveAff)
	a("POST /api/admin/v1/merchants/actions/backfill-purchase-tags", func(w http.ResponseWriter, r *http.Request) {
		legacyOK(w, s.backfillMerchantTags())
	})
}

func groupName(w http.ResponseWriter, r *http.Request) (string, bool) {
	var body struct {
		Name string `json:"name"`
	}
	if readJSON(r, &body) != nil {
		fail(w, 400, "BAD_REQUEST", "参数错误")
		return "", false
	}
	n := strings.TrimSpace(body.Name)
	if n == "" || utf8.RuneCountInString(n) > 50 {
		fail(w, 400, "INVALID_NAME", "分组名称需为 1–50 个字符")
		return "", false
	}
	if badNameChars(n) {
		fail(w, 400, "INVALID_NAME", badNameMsg)
		return "", false
	}
	return n, true
}

func (s *Server) groupRows() []map[string]any {
	gs, _ := s.store.Groups()
	cnt := s.store.GroupServerCounts()
	out := make([]map[string]any, 0, len(gs))
	for _, g := range gs {
		out = append(out, map[string]any{"id": g.ID, "name": g.Name, "top": g.Top, "is_default": boolInt(g.IsDefault), "server_count": cnt[g.ID]})
	}
	return out
}

// groupUsage 按这个分组选服务器的通知规则和路由监控方案：分组删掉后，它们就对不上这些服务器了。
func (s *Server) groupUsage(id string) (rules, policies []string, err error) {
	rules, policies = []string{}, []string{}
	for _, r := range s.rulesCached() {
		if sc := mm(r["scope_json"]); sc["mode"] == "groups" && slices.Contains(strs(sc["groupIds"]), id) {
			name, _ := r["name"].(string)
			rules = append(rules, name)
		}
	}
	var ps []*mtrPolicy
	if _, err = s.store.GetSetting("mtr.policies", &ps); err != nil {
		return nil, nil, err
	}
	for _, p := range ps {
		if p.Scope.Mode == "dynamic" && slices.Contains(p.Scope.GroupIDs, id) {
			policies = append(policies, p.Name)
		}
	}
	return rules, policies, nil
}

// onGroupsChanged 分组变化后，网页端下一帧推送就会带上新名字；探针侧不涉及。
func (s *Server) onGroupsChanged() {}

// ---------- 商家 ----------

func cleanURL(raw, label string) (string, string) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", ""
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil || len(raw) > 500 {
		return "", label + "仅支持不含用户名和密码的 http/https URL"
	}
	return u.String(), ""
}

func merchantForm(w http.ResponseWriter, r *http.Request) (store.Merchant, bool) {
	var body struct {
		Name     string `json:"name"`
		AdminURL string `json:"admin_url"`
		AffURL   string `json:"aff_url"`
	}
	if readJSON(r, &body) != nil {
		fail(w, 400, "BAD_REQUEST", "参数错误")
		return store.Merchant{}, false
	}
	m := store.Merchant{Name: strings.TrimSpace(body.Name)}
	if m.Name == "" || utf8.RuneCountInString(m.Name) > 50 {
		fail(w, 400, "INVALID_NAME", "商家名称需为 1–50 个字符")
		return m, false
	}
	if badNameChars(m.Name) {
		fail(w, 400, "INVALID_NAME", badNameMsg)
		return m, false
	}
	var e string
	if m.AdminURL, e = cleanURL(body.AdminURL, "管理后台"); e != "" {
		fail(w, 400, "INVALID_URL", e)
		return m, false
	}
	if m.AffURL, e = cleanURL(body.AffURL, "推广地址"); e != "" {
		fail(w, 400, "INVALID_URL", e)
		return m, false
	}
	return m, true
}

func nullStr(s string) any {
	if s == "" {
		return nil
	}
	return s
}

func (s *Server) merchantRows() []map[string]any {
	ms, _ := s.store.Merchants()
	cnt := map[int64]int{}
	servers, _ := s.store.Servers()
	for _, v := range servers {
		if id := v.MerchantID(); id > 0 {
			cnt[id]++
		}
	}
	out := make([]map[string]any, 0, len(ms))
	for _, m := range ms {
		out = append(out, map[string]any{"id": m.ID, "name": m.Name, "admin_url": nullStr(m.AdminURL), "aff_url": nullStr(m.AffURL), "server_count": cnt[m.ID]})
	}
	return out
}

func (s *Server) merchantMap() map[int64]store.Merchant {
	m, _ := s.merchantsRead()
	return m
}

func (s *Server) merchantsRead() (map[int64]store.Merchant, error) {
	ms, err := s.store.Merchants()
	out := make(map[int64]store.Merchant, len(ms))
	for _, m := range ms {
		out[m.ID] = m
	}
	return out, err
}

type affTagCfg struct {
	Inject       bool `json:"inject"`
	Purchase     bool `json:"purchase"`
	MerchantName bool `json:"merchant_name"`
}

func (s *Server) affTagConfig() affTagCfg {
	c := affTagCfg{Inject: true, Purchase: true, MerchantName: true}
	_, _ = s.store.GetSetting("merchant_aff_tags", &c)
	return c
}

func (s *Server) affTagSettings() map[string]any {
	c := s.affTagConfig()
	return map[string]any{"injectOnFirstBind": c.Inject, "candidates": map[string]any{
		"purchase": map[string]any{"enabled": c.Purchase}, "merchant_name": map[string]any{"enabled": c.MerchantName}}}
}

const (
	tagPurchase     = "aff-purchase"
	tagMerchantName = "aff-merchant"
)

// addMerchantTags 给服务器补上"购买同款"/"商家名称"标签，返回是否有改动。商家没填推广地址就不加"购买同款"，点了也打不开。
func (s *Server) addMerchantTags(v *store.Server, m store.Merchant, c affTagCfg) bool {
	const name = "购买同款"
	has := slices.ContainsFunc(v.Tags, func(t store.Tag) bool { return t.ID == tagPurchase || t.Name == name })
	changed := false
	if c.Purchase && m.AffURL != "" && !has && len(v.Tags) < maxTags {
		v.Tags = append(v.Tags, store.Tag{ID: tagPurchase, Name: name, Color: "#f59e0b", Icon: "shopping-cart", Href: "/go/" + v.SID, Kind: "purchase"})
		changed = true
	}
	if c.MerchantName && setMerchantNameTag(v, m.Name, true) {
		changed = true
	}
	return changed
}

// setMerchantNameTag 更新"商家名称"标签，add = 没有时加上。名称截到标签的长度上限；和别的标签重名就不留，否则标签管理里什么都保存不了。
func setMerchantNameTag(v *store.Server, name string, add bool) bool {
	name = cutTagName(name)
	at, dup := -1, false
	for i, t := range v.Tags {
		if t.ID == tagMerchantName {
			at = i
		} else if t.Name == name {
			dup = true
		}
	}
	switch {
	case at >= 0 && dup:
		v.Tags = slices.Delete(v.Tags, at, at+1)
	case at >= 0 && v.Tags[at].Name != name:
		v.Tags[at].Name = name
	case at < 0 && add && !dup && len(v.Tags) < maxTags:
		v.Tags = append(v.Tags, store.Tag{ID: tagMerchantName, Name: name, Color: "#6366f1", Icon: "building-store"})
	default:
		return false
	}
	return true
}

func cutTagName(n string) string {
	if r := []rune(n); len(r) > maxTagName {
		return string(r[:maxTagName])
	}
	return n
}

// syncMerchantNameTags 商家改名后，同步已绑定服务器上的商家名称标签。
func (s *Server) syncMerchantNameTags(m store.Merchant) {
	servers, _ := s.store.Servers()
	for _, v := range servers {
		if v.MerchantID() == m.ID && setMerchantNameTag(v, m.Name, false) {
			_ = s.store.SaveServer(v)
		}
	}
}

// backfillMerchantTags 给所有已绑定商家的服务器补全标签。
func (s *Server) backfillMerchantTags() map[string]any {
	c := s.affTagConfig()
	mm := s.merchantMap()
	servers, _ := s.store.Servers()
	updated, skipped := 0, 0
	errs := []map[string]any{}
	for _, v := range servers {
		m, okM := mm[v.MerchantID()]
		if !okM || !s.addMerchantTags(v, m, c) {
			skipped++
			continue
		}
		if err := s.store.SaveServer(v); errors.Is(err, store.ErrNotFound) { // 刚被删掉的
			skipped++
			continue
		} else if err != nil {
			errs = append(errs, map[string]any{"sid": v.SID, "message": saveText("保存失败", err)})
			continue
		}
		updated++
	}
	return map[string]any{"updated": updated, "skipped": skipped, "failed": len(errs), "errors": errs}
}

// applyMerchant 服务器表单里的 merchant_id：null 解绑；首次绑定时按设置自动加标签。商家不存在返回 false。
func (s *Server) applyMerchant(v *store.Server, raw json.RawMessage) bool {
	if raw == nil {
		return true
	}
	var id int64
	if string(raw) != "null" {
		var f float64
		if json.Unmarshal(raw, &f) != nil {
			var str string
			_ = json.Unmarshal(raw, &str)
			f, _ = strconv.ParseFloat(str, 64)
		}
		id = int64(f)
	}
	old := v.MerchantID()
	if id <= 0 {
		v.SetData("merchant_id", nil)
		if old > 0 { // 解绑：自动加的标签一并去掉
			dropMerchantTags(v)
		}
		return true
	}
	m, okM := s.merchantMap()[id]
	if !okM {
		return id == old // 没改过的旧绑定照常保存
	}
	v.SetData("merchant_id", id)
	if old != id {
		if old > 0 { // 换了商家：名称标签跟着换
			setMerchantNameTag(v, m.Name, false)
		}
		if c := s.affTagConfig(); c.Inject {
			s.addMerchantTags(v, m, c)
		}
	}
	return true
}

// merchantFields 服务器列表/详情里展示的商家信息。
func merchantFields(v *store.Server, mm map[int64]store.Merchant) (any, any, any) {
	m, okM := mm[v.MerchantID()]
	if !okM {
		return nil, nil, nil
	}
	return m.ID, m.Name, nullStr(m.AdminURL)
}

// dropMerchantTags 移除自动添加的"购买同款"和"商家名称"标签。
func dropMerchantTags(v *store.Server) {
	keep := v.Tags[:0]
	for _, t := range v.Tags {
		if t.ID != tagPurchase && t.ID != tagMerchantName {
			keep = append(keep, t)
		}
	}
	v.Tags = keep
}
