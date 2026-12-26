package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"reflect"
	"strings"
)

// 流量相关设置存在 servers.data 里（不加列，免迁移）。

func (v *Server) dataMap() map[string]any {
	m := map[string]any{}
	_ = json.Unmarshal(v.Data, &m)
	return m
}

func (v *Server) dataNum(k string) int64 {
	f, _ := v.dataMap()[k].(float64)
	return int64(f)
}

// TrafficDirection 流量统计方向：both / in / out / max。
func (v *Server) TrafficDirection() string {
	switch d, _ := v.dataMap()["traffic_direction"].(string); d {
	case "in", "out", "max":
		return d
	}
	return "both"
}

func (v *Server) TrafficAlertPercent() int64 {
	if p := v.dataNum("traffic_alert_percent"); p > 0 && p <= 100 {
		return p
	}
	return 80
}

// Calibration 手动校准：在 date 时刻把已用流量改成 value，base 是当时统计到的值。
func (v *Server) Calibration() (value, date, base int64) {
	return v.dataNum("traffic_calibration_value"), v.dataNum("traffic_calibration_date"), v.dataNum("traffic_calibration_base")
}

// SetData 写入 data 里的单个键。
func (v *Server) SetData(k string, val any) {
	m := v.dataMap()
	if val == nil {
		delete(m, k)
	} else {
		m[k] = val
	}
	v.Data, _ = json.Marshal(m)
}

// DataString 读取 data 里的字符串键。
func (v *Server) DataString(k string) string {
	s, _ := v.dataMap()[k].(string)
	return s
}

// AffPublic 是否对访客展示购买入口（data.aff.public，默认展示）。
func (v *Server) AffPublic() bool {
	if a, ok := v.dataMap()["aff"].(map[string]any); ok {
		if p, ok := a["public"].(bool); ok {
			return p
		}
	}
	return true
}

// Billing 后台账单设置（data.billing），原样返回。
func (v *Server) Billing() map[string]any {
	b, _ := v.dataMap()["billing"].(map[string]any)
	return b
}

// AffClicks 购买入口累计点击。
func (v *Server) AffClicks() int64 { return v.dataNum("aff_click_total") }

// Data2 取 data 里的对象（不存在时返回空对象）。
func (v *Server) Data2(k string) (map[string]any, bool) {
	m, ok := v.dataMap()[k].(map[string]any)
	if !ok {
		return map[string]any{}, false
	}
	return m, true
}

// Data2Raw 取 data 里某个键的原始 JSON。
func (v *Server) Data2Raw(k string) (json.RawMessage, bool) {
	x, ok := v.dataMap()[k]
	if !ok {
		return nil, false
	}
	b, err := json.Marshal(x)
	return b, err == nil
}

// updateServer 只写改过的列。data 也只套用这次改过的项：读出来之后别处改的（自动续期、点击计数、排序、IP 同步等）不会被旧值盖掉。
func (s *Store) updateServer(v *Server, gids, tags string) error {
	was := v.was
	var set []string
	var args []any
	col := func(name string, old, val any) {
		if old != val {
			set, args = append(set, name+"=?"), append(args, val)
		}
	}
	col("name", was.v.Name, v.Name)
	col("status", was.v.Status, v.Status)
	col("top", was.v.Top, v.Top)
	col("expire_time", was.v.ExpireTime, v.ExpireTime)
	col("group_ids", was.groups, gids)
	col("tags", was.tags, tags)
	col("location_code", was.v.LocationCode, v.LocationCode)
	col("api_key", was.v.APIKey, v.APIKey)
	col("platform", was.v.Platform, v.Platform)
	col("notes", was.v.Notes, v.Notes)
	col("host", was.v.Host, v.Host)
	col("ipv6", was.v.IPv6, v.IPv6)
	col("traffic_limit", was.v.TrafficLimit, v.TrafficLimit)
	col("traffic_reset_day", was.v.TrafficReset, v.TrafficReset)
	tx, err := s.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if string(v.Data) != was.data {
		var cur string
		if err := tx.QueryRow(`SELECT data FROM servers WHERE sid=?`, v.SID).Scan(&cur); errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		} else if err != nil {
			return err
		}
		if cur != was.data {
			v.Data = mergeData(was.data, cur, v.Data)
		}
		col("data", cur, string(v.Data))
	}
	if len(set) == 0 {
		if string(v.Data) != was.data {
			// 要改的库里已经是这样了（别处先改成了一样的；或者上一遍其实存上了、这是说不准之后的第二遍）：
			// 记着的「读出来时的样子」跟上，不然这个节点再存一次、把哪一项改回原值时，会被当成没改过
			v.was = nil
			v.was = &loaded{v: *v, groups: gids, tags: tags, data: string(v.Data)}
		}
		return nil
	}
	r, err := tx.Exec(`UPDATE servers SET `+strings.Join(set, ",")+` WHERE sid=?`, append(args, v.SID)...)
	if err != nil {
		return err
	}
	if n, err := r.RowsAffected(); err == nil && n == 0 {
		return ErrNotFound
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	v.was = nil
	v.was = &loaded{v: *v, groups: gids, tags: tags, data: string(v.Data)}
	return nil
}

// mergeData 在库里现在的 data 上，只套用 old → next 之间改过的项。
func mergeData(old, cur string, next json.RawMessage) json.RawMessage {
	var o, c, n map[string]any
	if json.Unmarshal([]byte(cur), &c) != nil || json.Unmarshal(next, &n) != nil || c == nil || n == nil {
		return next
	}
	_ = json.Unmarshal([]byte(old), &o)
	mergeChanged(o, c, n)
	b, err := json.Marshal(c)
	if err != nil {
		return next
	}
	return b
}

func mergeChanged(old, cur, next map[string]any) {
	for k, nv := range next {
		ov, had := old[k]
		if had && reflect.DeepEqual(ov, nv) {
			continue
		}
		om, ok1 := ov.(map[string]any)
		cm, ok2 := cur[k].(map[string]any)
		nm, ok3 := nv.(map[string]any)
		if ok1 && ok2 && ok3 {
			mergeChanged(om, cm, nm)
		} else {
			cur[k] = nv
		}
	}
	for k := range old {
		if _, still := next[k]; !still {
			delete(cur, k)
		}
	}
}
