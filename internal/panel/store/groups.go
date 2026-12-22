package store

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"time"
)

// ---------- 分组 ----------

func newGroupID() string {
	b := make([]byte, 6)
	_, _ = rand.Read(b)
	return "g-" + hex.EncodeToString(b)
}

// AddGroup 新分组排在最前面（top 取当前最大值 +1）。
func (s *Store) AddGroup(name string) (Group, error) {
	var top int64
	_ = s.DB.QueryRow(`SELECT COALESCE(MAX(top),0) FROM groups WHERE is_default=0`).Scan(&top)
	g := Group{ID: newGroupID(), Name: name, Top: top + 1}
	_, err := s.DB.Exec(`INSERT INTO groups(id,name,top,is_default,created_at) VALUES(?,?,?,0,?)`, g.ID, g.Name, g.Top, time.Now().UnixMilli())
	return g, err
}

func (s *Store) RenameGroup(id, name string) error {
	r, err := s.DB.Exec(`UPDATE groups SET name=? WHERE id=?`, name, id)
	if err != nil {
		return err
	}
	if n, _ := r.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

var ErrDefaultGroup = errors.New("默认分组不能删除")

// DeleteGroup 删除分组：从各服务器的分组列表里移除，只属于它的服务器回到默认分组。
func (s *Store) DeleteGroup(id string) error {
	if id == "default" {
		return ErrDefaultGroup
	}
	tx, err := s.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var isDef int
	if err := tx.QueryRow(`SELECT is_default FROM groups WHERE id=?`, id).Scan(&isDef); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		return err
	}
	if isDef == 1 {
		return ErrDefaultGroup
	}
	rows, err := tx.Query(`SELECT sid, group_ids FROM servers`)
	if err != nil {
		return err
	}
	type upd struct{ sid, ids string }
	var ups []upd
	for rows.Next() {
		var sid, raw string
		if err := rows.Scan(&sid, &raw); err != nil {
			rows.Close()
			return err
		}
		var ids []string
		_ = json.Unmarshal([]byte(raw), &ids)
		keep := make([]string, 0, len(ids))
		hit := false
		for _, g := range ids {
			if g == id {
				hit = true
			} else {
				keep = append(keep, g)
			}
		}
		if !hit {
			continue
		}
		if len(keep) == 0 {
			keep = []string{"default"}
		}
		b, _ := json.Marshal(keep)
		ups = append(ups, upd{sid, string(b)})
	}
	rows.Close()
	for _, u := range ups {
		if _, err := tx.Exec(`UPDATE servers SET group_ids=? WHERE sid=?`, u.ids, u.sid); err != nil {
			return err
		}
	}
	if _, err := tx.Exec(`DELETE FROM groups WHERE id=?`, id); err != nil {
		return err
	}
	return tx.Commit()
}

// OrderGroups 按给定顺序排列（排在前面的 top 更大），默认分组始终第一。
func (s *Store) OrderGroups(ids []string) error {
	tx, err := s.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	n := int64(len(ids))
	for i, id := range ids {
		if _, err := tx.Exec(`UPDATE groups SET top=? WHERE id=? AND is_default=0`, n-int64(i), id); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// GroupServerCounts 每个分组下的服务器数量（一台机器可属于多个分组）。
func (s *Store) GroupServerCounts() map[string]int {
	out := map[string]int{}
	rows, err := s.DB.Query(`SELECT group_ids FROM servers`)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var raw string
		if rows.Scan(&raw) != nil {
			continue
		}
		var ids []string
		_ = json.Unmarshal([]byte(raw), &ids)
		if len(ids) == 0 {
			ids = []string{"default"}
		}
		for _, g := range ids {
			out[g]++
		}
	}
	return out
}

// ---------- 商家 ----------

type Merchant struct {
	ID       int64  `json:"id"`
	Name     string `json:"name"`
	AdminURL string `json:"admin_url"`
	AffURL   string `json:"aff_url"`
}

func (s *Store) Merchants() ([]Merchant, error) {
	rows, err := s.DB.Query(`SELECT id,name,admin_url,aff_url FROM merchants ORDER BY id DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Merchant{}
	for rows.Next() {
		var m Merchant
		if err := rows.Scan(&m.ID, &m.Name, &m.AdminURL, &m.AffURL); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func (s *Store) AddMerchant(m Merchant) (int64, error) {
	var id int64
	err := s.DB.QueryRow(`INSERT INTO merchants(name,admin_url,aff_url,created_at) VALUES(?,?,?,?) RETURNING id`, m.Name, m.AdminURL, m.AffURL, time.Now().UnixMilli()).Scan(&id)
	return id, err
}

func (s *Store) UpdateMerchant(m Merchant) error {
	r, err := s.DB.Exec(`UPDATE merchants SET name=?,admin_url=?,aff_url=? WHERE id=?`, m.Name, m.AdminURL, m.AffURL, m.ID)
	if err != nil {
		return err
	}
	if n, _ := r.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) DeleteMerchant(id int64) error {
	r, err := s.DB.Exec(`DELETE FROM merchants WHERE id=?`, id)
	if err != nil {
		return err
	}
	if n, _ := r.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// MerchantID 服务器绑定的商家（存在 data.merchant_id，0 表示未绑定）。
func (v *Server) MerchantID() int64 { return v.dataNum("merchant_id") }
