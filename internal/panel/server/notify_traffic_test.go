package server

import (
	"testing"
	"time"

	"nodelux/internal/panel/store"
)

func TestTrafficLevel(t *testing.T) {
	for _, c := range []struct {
		ratio float64
		ths   []float64
		want  float64
	}{{79, []float64{80}, 0}, {80, []float64{80}, 80}, {99.9, []float64{80}, 80}, {100, []float64{80}, 100}, {130, []float64{50, 90}, 100}, {60, []float64{50, 90}, 50}} {
		if got := trafficLevel(c.ratio, c.ths); got != c.want {
			t.Errorf("%v%% %v：得到 %v，应该是 %v", c.ratio, c.ths, got, c.want)
		}
	}
}

func TestForecastLeft(t *testing.T) {
	now := time.Now()
	for _, c := range []struct {
		name                string
		used, limit, recent int64
		end                 time.Duration
		want                bool
	}{
		{"每天 100，剩 200，两天后用完", 800, 1000, 300, 240 * time.Hour, true},
		{"剩得多", 100, 1000, 300, 240 * time.Hour, false},
		{"用完之前周期先结束", 800, 1000, 300, 24 * time.Hour, false},
		{"已经用完", 1000, 1000, 300, 240 * time.Hour, false},
		{"最近没有流量", 800, 1000, 0, 240 * time.Hour, false},
	} {
		if _, got := forecastLeft(c.used, c.limit, c.recent, now, now.Add(c.end)); got != c.want {
			t.Errorf("%s：得到 %v", c.name, got)
		}
	}
}

func TestTakenOver(t *testing.T) {
	rule := func(src any, mode string, on bool, sids ...any) map[string]any {
		return map[string]any{"type": "traffic-threshold", "enabled": on, "source_type": src, "scope_json": map[string]any{"mode": mode, "sids": sids}}
	}
	builtin, all, one, off := rule("system", "all", true), rule(nil, "all", true), rule(nil, "sids", true, "a"), rule(nil, "sids", false, "b")
	rules := []map[string]any{builtin, all, one, off}
	a, b := &store.Server{SID: "a"}, &store.Server{SID: "b"}
	for i, c := range []struct {
		r    map[string]any
		v    *store.Server
		want bool
	}{{builtin, a, true}, {all, a, true}, {one, a, false}, {builtin, b, true}, {all, b, false}} {
		if got := takenOver(rules, c.r, c.v); got != c.want {
			t.Errorf("第 %d 个：得到 %v", i+1, got)
		}
	}
	if takenOver([]map[string]any{builtin, off}, builtin, b) {
		t.Error("停用的规则不应该接管")
	}
}
