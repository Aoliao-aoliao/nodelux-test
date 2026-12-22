package server

import (
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"sort"
	"strings"
	"unicode/utf8"

	"nodelux/internal/panel/store"
)

// 服务器标签（后台"标签管理"弹窗）与前台"购买同款"跳转 /go/{sid}。

const (
	maxTags    = 5
	maxTagName = 20
)

var hexColor = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)
var iconName = regexp.MustCompile(`^[a-z0-9-]{1,40}$`)

func tagKey(t store.Tag) string {
	if t.ID != "" {
		return t.ID
	}
	return t.Name
}

// cleanTag 校验单个标签；sid 用于判断"购买同款"链接。
func cleanTag(in store.Tag, sid string) (store.Tag, string) {
	t := store.Tag{ID: strings.TrimSpace(in.ID), Name: strings.TrimSpace(in.Name), Color: strings.ToLower(strings.TrimSpace(in.Color)),
		Icon: strings.TrimSpace(in.Icon), Href: strings.TrimSpace(in.Href)}
	if t.ID == tagMerchantName { // 旧版自动加的商家名称标签可能超长
		t.Name = cutTagName(t.Name)
	}
	if t.Name == "" || utf8.RuneCountInString(t.Name) > maxTagName {
		return t, "标签名称需为 1–20 个字符"
	}
	if badNameChars(t.Name) {
		return t, badNameMsg
	}
	if t.Color == "" {
		t.Color = "#3b82f6"
	} else if !hexColor.MatchString(t.Color) {
		return t, "标签颜色格式不正确"
	}
	if t.Icon != "" && !iconName.MatchString(t.Icon) {
		return t, "标签图标格式不正确"
	}
	if len(t.ID) > 64 {
		return t, "标签 ID 过长"
	}
	switch {
	case t.Href == "":
	case t.Href == "/go/"+sid || t.Href == "/go/"+url.PathEscape(sid):
		t.Href, t.Kind = "/go/"+sid, "purchase"
	default:
		u, err := url.Parse(t.Href)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil || len(t.Href) > 500 {
			return t, "链接仅支持不含用户名和密码的 http/https URL"
		}
		t.Href = u.String()
	}
	if t.ID == "" {
		t.ID = "t-" + randHex(5)
	}
	return t, ""
}

func (s *Server) tagRoutes(m *http.ServeMux) {
	a := func(pattern string, h http.HandlerFunc) { m.Handle(pattern, s.requireAdmin(h)) }
	load := func(w http.ResponseWriter, r *http.Request) *store.Server {
		v, err := s.store.Server(r.PathValue("sid"))
		if err != nil {
			fail(w, 404, "NOT_FOUND", "服务器不存在")
			return nil
		}
		return v
	}
	save := func(w http.ResponseWriter, v *store.Server, msg string) {
		if err := s.store.SaveServer(v); err != nil {
			fail(w, 500, "INTERNAL", "保存失败")
			return
		}
		okMsg(w, msg, v.Tags)
	}

	a("GET /api/servers/tags/catalog", func(w http.ResponseWriter, r *http.Request) {
		servers, _ := s.store.Servers()
		seen := map[string]bool{}
		out := []store.Tag{}
		for _, v := range servers {
			for _, t := range v.Tags {
				if t.Kind == "purchase" || seen[t.Name] {
					continue
				}
				seen[t.Name] = true
				out = append(out, store.Tag{ID: t.ID, Name: t.Name, Color: t.Color, Icon: t.Icon})
			}
		}
		sort.SliceStable(out, func(i, j int) bool { return out[i].Name < out[j].Name })
		ok(w, out)
	})
	a("GET /api/servers/{sid}/tags", func(w http.ResponseWriter, r *http.Request) {
		if v := load(w, r); v != nil {
			ok(w, v.Tags)
		}
	})
	a("POST /api/servers/{sid}/tags", func(w http.ResponseWriter, r *http.Request) {
		v := load(w, r)
		if v == nil {
			return
		}
		var in store.Tag
		if readJSON(r, &in) != nil {
			fail(w, 400, "BAD_REQUEST", "参数错误")
			return
		}
		if len(v.Tags) >= maxTags {
			fail(w, 400, "TAG_LIMIT", "每台服务器最多 5 个标签")
			return
		}
		t, e := cleanTag(in, v.SID)
		if e != "" {
			fail(w, 400, "INVALID_TAG", e)
			return
		}
		for _, x := range v.Tags {
			if x.Name == t.Name {
				fail(w, 400, "TAG_EXISTS", "标签已存在")
				return
			}
			if x.ID == t.ID {
				t.ID = "t-" + randHex(5)
			}
		}
		v.Tags = append(v.Tags, t)
		if err := s.store.SaveServer(v); err != nil {
			fail(w, 500, "INTERNAL", "保存失败")
			return
		}
		okMsg(w, "标签已添加", t) // 服务器列表的标签弹窗直接用返回的这个标签
	})
	a("PUT /api/servers/{sid}/tags", func(w http.ResponseWriter, r *http.Request) {
		v := load(w, r)
		if v == nil {
			return
		}
		var body struct {
			Tags []store.Tag `json:"tags"`
		}
		if readJSON(r, &body) != nil {
			fail(w, 400, "BAD_REQUEST", "参数错误")
			return
		}
		if len(body.Tags) > maxTags {
			fail(w, 400, "TAG_LIMIT", "每台服务器最多 5 个标签")
			return
		}
		names, ids := map[string]bool{}, map[string]bool{}
		out := make([]store.Tag, 0, len(body.Tags))
		for _, in := range body.Tags {
			t, e := cleanTag(in, v.SID)
			if e != "" {
				fail(w, 400, "INVALID_TAG", e)
				return
			}
			if names[t.Name] {
				if t.ID == tagMerchantName { // 旧版自动加的商家名称标签可能和自己加的重名：留自己加的
					continue
				}
				i := slices.IndexFunc(out, func(x store.Tag) bool { return x.ID == tagMerchantName && x.Name == t.Name })
				if i < 0 {
					fail(w, 400, "TAG_EXISTS", "标签名称重复")
					return
				}
				out = slices.Delete(out, i, i+1)
			}
			if ids[t.ID] {
				t.ID = "t-" + randHex(5)
			}
			names[t.Name], ids[t.ID] = true, true
			out = append(out, t)
		}
		v.Tags = out
		save(w, v, "标签已更新")
	})
	a("PATCH /api/servers/{sid}/tags/reorder", func(w http.ResponseWriter, r *http.Request) {
		v := load(w, r)
		if v == nil {
			return
		}
		var body struct {
			Keys []string `json:"keys"`
		}
		if readJSON(r, &body) != nil {
			fail(w, 400, "BAD_REQUEST", "参数错误")
			return
		}
		pos := map[string]int{}
		for i, k := range body.Keys {
			pos[k] = i
		}
		at := func(t store.Tag) (int, bool) { // 认 ID，也认名称
			if p, okP := pos[tagKey(t)]; okP {
				return p, true
			}
			p, okP := pos[t.Name]
			return p, okP
		}
		sort.SliceStable(v.Tags, func(i, j int) bool {
			pi, oi := at(v.Tags[i])
			pj, oj := at(v.Tags[j])
			if !oi {
				pi = len(body.Keys) + i
			}
			if !oj {
				pj = len(body.Keys) + j
			}
			return pi < pj
		})
		save(w, v, "标签顺序已更新")
	})
	a("DELETE /api/servers/{sid}/tags/{key}", func(w http.ResponseWriter, r *http.Request) {
		v := load(w, r)
		if v == nil {
			return
		}
		key := r.PathValue("key")
		keep := v.Tags[:0]
		found := false
		for _, t := range v.Tags {
			if tagKey(t) == key || t.Name == key {
				found = true
				continue
			}
			keep = append(keep, t)
		}
		if !found {
			fail(w, 404, "NOT_FOUND", "标签不存在")
			return
		}
		v.Tags = keep
		save(w, v, "标签已移除")
	})

	// 前台"购买同款"：节点绑定了有推广地址的商家且允许公开时跳转，并计点击数。
	m.HandleFunc("GET /go/{sid}", func(w http.ResponseWriter, r *http.Request) {
		v, err := s.store.Server(r.PathValue("sid"))
		admin := s.currentSession(r) != nil
		if err != nil || v.Status == 0 || (v.Status == 2 && !admin) {
			http.NotFound(w, r)
			return
		}
		m, okM := s.merchantMap()[v.MerchantID()]
		if !okM || m.AffURL == "" || !v.AffPublic() {
			http.NotFound(w, r)
			return
		}
		if !admin {
			s.countAffClick(v.SID, clientIP(r))
		}
		w.Header().Set("Cache-Control", "no-store")
		http.Redirect(w, r, m.AffURL, http.StatusFound)
	})
}
