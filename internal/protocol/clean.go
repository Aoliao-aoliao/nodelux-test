package protocol

import (
	"net/netip"
	"reflect"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

// 面板收到探针的消息后先收拾一遍再用：节点被人控制、探针程序被换掉时，也不能靠一条消息把全站的页面弄坏。
// 正常的探针发不出这么长、这么大的内容。

const (
	maxText  = 256  // 一段文字最多多少字节；字段上写了 max 标签的按标签来
	maxRows  = 256  // 硬盘、进程这类列表最多多少条
	maxItems = 4096 // 每核占用、网卡表最多多少条
	maxNum   = 1e15 // 再大的数加起来会变成无穷大，整页数据都转不成 JSON
	maxMs    = 1e6  // 一次探测的耗时（毫秒）
)

// Clean 把 v（指针）里过长的文字和列表截短，换行换成空格，离谱的小数归零。
func Clean(v any) { clean(reflect.ValueOf(v).Elem()) }

func clean(v reflect.Value) {
	switch v.Kind() {
	case reflect.String:
		cut(v, maxText)
	case reflect.Float64:
		if f := v.Float(); !(f > -maxNum && f < maxNum) {
			v.SetFloat(0)
		}
	case reflect.Pointer:
		if !v.IsNil() {
			clean(v.Elem())
		}
	case reflect.Interface:
		if !v.IsNil() {
			x := reflect.New(v.Elem().Type()).Elem()
			x.Set(v.Elem())
			clean(x)
			v.Set(x)
		}
	case reflect.Array:
		for i := range v.Len() {
			clean(v.Index(i))
		}
	case reflect.Slice:
		n := maxItems
		if k := v.Type().Elem().Kind(); k == reflect.Struct || k == reflect.Interface {
			n = maxRows
		}
		if v.Len() > n {
			v.SetLen(n)
		}
		for i := range v.Len() {
			clean(v.Index(i))
		}
	case reflect.Map:
		n := 0
		for _, k := range v.MapKeys() {
			if n++; n > maxItems || k.Kind() == reflect.String && k.Len() > maxText {
				v.SetMapIndex(k, reflect.Value{})
				continue
			}
			x := reflect.New(v.Type().Elem()).Elem()
			x.Set(v.MapIndex(k))
			clean(x)
			v.SetMapIndex(k, x)
		}
	case reflect.Struct:
		for i := range v.NumField() {
			if n, _ := strconv.Atoi(v.Type().Field(i).Tag.Get("max")); n > 0 {
				cut(v.Field(i), n)
			} else {
				clean(v.Field(i))
			}
		}
	}
}

// cut 文字超过 n 字节的截短，不留下半个字。换行这类字符换成空格：硬盘名、主机名会写进通知，不能让它另起一段冒充别的内容。
func cut(v reflect.Value, n int) {
	s := v.String()
	if len(s) > n {
		for n > 0 && !utf8.RuneStart(s[n]) {
			n--
		}
		s = s[:n]
	}
	s = strings.Map(func(r rune) rune {
		if unicode.In(r, unicode.Cc, unicode.Zl, unicode.Zp) {
			return ' '
		}
		return r
	}, s)
	if s != v.String() {
		v.SetString(s)
	}
}

// Clean 收拾探针连上时报的资料。IP 不对的当没报：IPv6 后面可以用 % 带任意文字，混进通知和后台能拿来骗人。
func (h *Hello) Clean() {
	Clean(h)
	h.IPv4, h.IPv6 = pureIP(h.IPv4, true), pureIP(h.IPv6, false)
}

func pureIP(s string, v4 bool) string {
	a, err := netip.ParseAddr(strings.TrimSpace(s))
	if err != nil || a.Is4() != v4 || a.Is4In6() || a.Zone() != "" {
		return ""
	}
	return a.String()
}

// Clean 收拾一份探测结果。时间离谱的整份不要（返回 false）：写进去会一直留在库里。算不出延迟的当没测到。
func (r *ProbeReport) Clean(now int64) bool {
	if r.Round < now-86400 || r.Round > now+600 {
		return false
	}
	ms := func(p *float64) *float64 {
		if p != nil && *p >= 0 && *p <= maxMs {
			return p
		}
		return nil
	}
	for i := range r.Results {
		x := &r.Results[i]
		if x.At < now-86400 || x.At > now+600 {
			x.At = r.Round
		}
		x.Sent = min(max(x.Sent, 0), 1000)
		x.Recv = min(max(x.Recv, 0), x.Sent)
		x.Avg, x.Min, x.Max = ms(x.Avg), ms(x.Min), ms(x.Max)
		if x.Recv == 0 { // 一次都没通就没有延迟；留着的话，合并同一分钟的几轮时会除以 0
			x.Avg, x.Min, x.Max = nil, nil, nil
		}
		clean(reflect.ValueOf(x).Elem())
	}
	return true
}
