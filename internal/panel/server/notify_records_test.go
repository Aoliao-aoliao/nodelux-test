package server

import (
	"fmt"
	"net/url"
	"testing"
)

// 控制台「最近 24 小时投递失败」：只数这段时间、这个状态的。
func TestDeliveryFilter(t *testing.T) {
	s := testServer(t)
	for i, x := range []struct {
		status string
		at     int64
	}{{"failed", 1000}, {"failed", 5000}, {"success", 6000}, {"failed", 7000}} {
		if _, err := s.store.DB.Exec(`INSERT INTO notify_deliveries(id,event_id,channel,status,created_at,updated_at) VALUES(?,'e','webhook',?,?,?)`,
			fmt.Sprint("d", i), x.status, x.at, x.at); err != nil {
			t.Fatal(err)
		}
	}
	for q, want := range map[string]int{"": 4, "since=5000": 3, "status=failed": 3, "since=5000&status=failed": 2, "since=abc": 4} {
		v, _ := url.ParseQuery(q)
		where, args := deliveryFilter(v, 0)
		if n := len(s.deliveriesWhere(where, args...)); n != want {
			t.Errorf("%q：%d 条，应该是 %d", q, n, want)
		}
	}
	if where, args := deliveryFilter(url.Values{}, 6000); len(s.deliveriesWhere(where, args...)) != 2 {
		t.Error("不传 since 时用默认起点")
	}
}
