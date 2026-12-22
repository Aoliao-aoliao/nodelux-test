package store

import "encoding/json"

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
