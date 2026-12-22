package server

import (
	"reflect"
	"testing"
)

func TestNodeISPPatch(t *testing.T) {
	name, blank := " 自定义线路 ", ""
	n := nodeISP{Overrides: map[string][]string{"telecom": {"a"}, "unicom": {"b"}}, RouteOverrides: map[string]any{"mobile": "CMI"}}
	n = nodeISPPatch{Telecom: []string{}, Mobile: []string{"c"}, Routes: map[string]*string{"telecom": &name, "mobile": nil, "unicom": &blank, "x": &name}}.apply(n)
	if len(n.Overrides["telecom"]) != 0 || !reflect.DeepEqual(n.Overrides["unicom"], []string{"b"}) || !reflect.DeepEqual(n.Overrides["mobile"], []string{"c"}) {
		t.Fatalf("锁定不对：%v", n.Overrides)
	}
	if !reflect.DeepEqual(n.RouteOverrides, map[string]any{"telecom": "自定义线路"}) {
		t.Fatalf("线路名称不对：%v", n.RouteOverrides)
	}
}

func TestUnreadFields(t *testing.T) {
	var v struct {
		A *string `json:"a"`
		B struct {
			C int `json:"c"`
		} `json:"b"`
		nodeISPPatch
	}
	u, n := unreadFields([]byte(`{"a":null,"b":{"c":1,"d":2},"telecom":[],"zzz":1}`), reflect.TypeOf(&v))
	if !reflect.DeepEqual(u, []string{"b.d", "zzz"}) || !reflect.DeepEqual(n, []string{"a"}) {
		t.Fatal(u, n)
	}
}
