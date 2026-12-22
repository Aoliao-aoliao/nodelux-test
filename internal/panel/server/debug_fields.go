package server

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"os"
	"reflect"
	"slices"
	"strings"
)

// checkFields 只在自动测试时打开（NODELUX_DEBUG_FIELDS=1）：
// 请求里带了、接口却没读的字段，和被当成"没填"的 null，都记进日志。
var checkFields = os.Getenv("NODELUX_DEBUG_FIELDS") == "1"

func logUnreadFields(r *http.Request, body []byte, v any) {
	unread, nulls := unreadFields(body, reflect.TypeOf(v))
	if len(unread) > 0 {
		slog.Warn("字段没有被读取", "method", r.Method, "path", r.Pattern, "fields", strings.Join(unread, ","))
	}
	if len(nulls) > 0 {
		slog.Warn("空值被当成没填", "method", r.Method, "path", r.Pattern, "fields", strings.Join(nulls, ","))
	}
}

func unreadFields(body []byte, t reflect.Type) (unread, nulls []string) {
	for t != nil && t.Kind() == reflect.Pointer {
		t = t.Elem()
	}
	var raw map[string]json.RawMessage
	if t == nil || t.Kind() != reflect.Struct || json.Unmarshal(body, &raw) != nil {
		return nil, nil
	}
	known := map[string]reflect.Type{}
	for _, f := range reflect.VisibleFields(t) {
		if !f.IsExported() || f.Anonymous {
			continue
		}
		name, _, _ := strings.Cut(f.Tag.Get("json"), ",")
		if name == "" {
			name = f.Name
		}
		known[strings.ToLower(name)] = f.Type
	}
	for k, b := range raw {
		ft, ok := known[strings.ToLower(k)]
		switch {
		case !ok:
			unread = append(unread, k)
		case string(b) == "null" && ft.Kind() == reflect.Pointer:
			nulls = append(nulls, k)
		case ft.Kind() == reflect.Struct || (ft.Kind() == reflect.Pointer && ft.Elem().Kind() == reflect.Struct):
			u, n := unreadFields(b, ft)
			for _, x := range u {
				unread = append(unread, k+"."+x)
			}
			for _, x := range n {
				nulls = append(nulls, k+"."+x)
			}
		}
	}
	slices.Sort(unread)
	slices.Sort(nulls)
	return unread, nulls
}
