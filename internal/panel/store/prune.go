package store

import (
	"database/sql"
	"strings"
)

// pruneKeys 各张历史表的主键里，时间前面的列。
var pruneKeys = map[string][]string{
	"nq_m": {"sid", "tid"}, "nq_5m": {"sid", "tid"}, "nq_h": {"sid", "tid"}, "nq_d": {"sid", "tid"}, "nq_http": {"tid"},
	"metrics_m": {"sid"}, "metrics_h": {"sid"}, "disk_h": {"sid", "mount"}, "node_events": {"sid", "kind"},
}

// Prune 删掉一张表里 col 早于 cut 的行，返回删了多少。
// 历史表大多没有时间索引，一条语句全删要翻完整张表；数据库只有一个连接，表大时全站都得等，探针也会等到断开。
// 所以按主键一台节点一台节点地删，每删完一台就让别的请求先走。没登记的是小表，直接删。
func Prune(db *sql.DB, table, col string, cut int64) (int64, error) {
	del := func(where string, args ...any) (int64, error) {
		res, err := db.Exec(`DELETE FROM `+table+` WHERE `+where+col+`<?`, append(args, cut)...)
		if err != nil {
			return 0, err
		}
		return res.RowsAffected()
	}
	keys := pruneKeys[table]
	if keys == nil {
		return del("")
	}
	var total int64
	err := eachKey(db, table, keys[0], "", nil, func(k string) error {
		where, args := keys[0]+"=? AND ", []any{k}
		if len(keys) > 1 { // 主键的每一列都写上，才能直接找到最旧的那几行
			var in []any
			if err := eachKey(db, table, keys[1], where, args, func(v string) error { in = append(in, v); return nil }); err != nil || len(in) == 0 {
				return err
			}
			where += keys[1] + " IN (?" + strings.Repeat(",?", len(in)-1) + ") AND "
			args = append(args, in...)
		}
		n, err := del(where, args...)
		total += n
		return err
	})
	return total, err
}

// DeleteBy 删掉主键第二列是 v 的行（一个监控目标在全部节点上的历史）。同样一台节点一台节点地删。
func DeleteBy(db *sql.DB, table, v string) error {
	keys := pruneKeys[table]
	return eachKey(db, table, keys[0], "", nil, func(k string) error {
		_, err := db.Exec(`DELETE FROM `+table+` WHERE `+keys[0]+`=? AND `+keys[1]+`=?`, k, v)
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
