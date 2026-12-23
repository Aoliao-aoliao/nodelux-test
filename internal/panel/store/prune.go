package store

import (
	"database/sql"
	"slices"
	"strings"
	"time"
)

// pruneKeys 各张历史表的主键里，时间前面的列。
var pruneKeys = map[string][]string{
	"nq_m": {"sid", "tid"}, "nq_5m": {"sid", "tid"}, "nq_h": {"sid", "tid"}, "nq_d": {"sid", "tid"}, "nq_http": {"tid"},
	"metrics_m": {"sid"}, "metrics_h": {"sid"}, "disk_h": {"sid", "mount"}, "node_events": {"sid", "kind"},
}

// pruneStep 一条语句最多删多长一段（秒）。平时每几小时清一次，只有很短一段；停了很久、改短了保留天数以后，一台节点就有几万行。
var pruneStep = map[string]int64{"nq_m": 6 * 3600, "nq_5m": 30 * 3600, "nq_h": 15 * 86400}

// pruneIn 一条语句里最多写几个主键值：反复换挂载点的节点一年能攒下几万个，SQLite 一条语句最多带 32766 个参数。
const pruneIn = 500

// breathe 删完一批歇一会儿，歇的时间和删的一样长。打开一个页面要查好几条，不歇的话每一条都得排在一次删除后面。
func breathe(t0 time.Time) { time.Sleep(min(time.Since(t0), 300*time.Millisecond)) }

// Prune 删掉一张表里 col 早于 cut 的行，返回删了多少。
// 历史表大多没有时间索引，一条语句全删要翻完整张表；数据库只有一个连接，表大时全站都得等，探针也会等到断开。
// 所以按主键一台节点一台节点地删，每删完一批就让别的请求先走。没登记的是小表，直接删。
func Prune(db *sql.DB, table, col string, cut int64) (int64, error) {
	var total int64
	del := func(before int64, where string, args ...any) error {
		t0 := time.Now()
		res, err := db.Exec(`DELETE FROM `+table+` WHERE `+where+col+`<?`, append(args[:len(args):len(args)], before)...)
		if err != nil {
			return err
		}
		n, err := res.RowsAffected()
		if total += n; n > 0 {
			breathe(t0)
		}
		return err
	}
	keys := pruneKeys[table]
	if keys == nil {
		err := del(cut, "")
		return total, err
	}
	if err := del(cut, keys[0]+"='' AND "); err != nil { // 编号留空的是面板自己的记录，eachKey 不会给出来
		return total, err
	}
	step := pruneStep[table]
	err := eachKey(db, table, keys[0], "", nil, func(k string) error {
		where, oldest := keys[0]+"=? AND ", cut
		cutAll := func(where string, args ...any) error {
			for t := oldest + step; step > 0 && t < cut; t += step {
				if err := del(t, where, args...); err != nil {
					return err
				}
			}
			return del(cut, where, args...)
		}
		if len(keys) == 1 {
			return cutAll(where, k)
		}
		var in []any // 主键的每一列都写上，才能直接找到最旧的那几行
		err := eachKey(db, table, keys[1], where, []any{k}, func(v string) error {
			in = append(in, v)
			if step == 0 {
				return nil
			}
			var lo sql.NullInt64
			err := db.QueryRow(`SELECT MIN(`+col+`) FROM `+table+` WHERE `+where+keys[1]+`=?`, k, v).Scan(&lo)
			if lo.Valid {
				oldest = min(oldest, lo.Int64)
			}
			return err
		})
		if err != nil {
			return err
		}
		for part := range slices.Chunk(in, pruneIn) {
			if err := cutAll(where+keys[1]+" IN (?"+strings.Repeat(",?", len(part)-1)+") AND ", append([]any{k}, part...)...); err != nil {
				return err
			}
		}
		return nil
	})
	return total, err
}

// DeleteBy 删掉主键第二列是 v 的行（一个监控目标在全部节点上的历史）。同样一台节点一台节点地删。
func DeleteBy(db *sql.DB, table, v string) error {
	keys := pruneKeys[table]
	return eachKey(db, table, keys[0], "", nil, func(k string) error {
		t0 := time.Now()
		_, err := db.Exec(`DELETE FROM `+table+` WHERE `+keys[0]+`=? AND `+keys[1]+`=?`, k, v)
		breathe(t0)
		return err
	})
}

// eachKey 依次给出某一列有哪些值：每次只找比上一个大的最小值，走主键，不翻整张表。
func eachKey(db *sql.DB, table, key, where string, args []any, fn func(string) error) error {
	q := `SELECT MIN(` + key + `) FROM ` + table + ` WHERE ` + where + key + `>?`
	last := ""
	for {
		var v sql.NullString
		if err := db.QueryRow(q, append(args[:len(args):len(args)], last)...).Scan(&v); err != nil {
			return err
		}
		if !v.Valid {
			return nil
		}
		last = v.String
		if err := fn(last); err != nil {
			return err
		}
	}
}
