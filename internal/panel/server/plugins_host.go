package server

// 插件能调用的主控能力（ctx.*）：每项先查清单里声明的权限，没声明就拒绝（PLUGIN_PERMISSION_DENIED）。

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"time"

	"nodelux/internal/panel/store"
)

var (
	plugKeyRe    = regexp.MustCompile(`^[A-Za-z0-9._:-]{1,120}$`)
	plugSecretRe = regexp.MustCompile(`^[A-Za-z0-9._-]{1,64}$`)
)

func denyPerm(perm string) error {
	return &wireErr{Code: "PLUGIN_PERMISSION_DENIED", Message: "清单里没有申请权限 " + perm}
}

func invalid(code, msg string) error { return &wireErr{Code: code, Message: msg} }

const plugDBDown = "PLUGIN_DB_UNAVAILABLE"

// plugRead 替插件读一条记录：没有这条是 false；数据库读不到的返回错误。
// 说成没有的话，插件会以为密钥、节点都没了：域名解析会报 Token 无效然后停掉。
func plugRead(err error) (found bool, _ error) {
	switch {
	case err == nil:
		return true, nil
	case errors.Is(err, sql.ErrNoRows), errors.Is(err, store.ErrNotFound):
		return false, nil
	}
	return false, invalid(plugDBDown, dbDownText)
}

// plugReadAll 替插件读一批数据；中间有没读出来的就说没读到，不能把用量当成 0、把掉线当成没有给它。
func plugReadAll(f func() (any, error)) (any, error) {
	lack := unread()
	v, err := f()
	if err == nil && lack() {
		return nil, invalid(plugDBDown, dbDownText)
	}
	return v, err
}

func (p *plugMgr) hostMethods() []string {
	return []string{"host.capabilities", "log", "settings.get", "settings.getWithRevision", "settings.set", "timers.every", "timers.clear",
		"storage.get", "storage.insert", "storage.put", "storage.update", "storage.delete", "storage.list", "storage.count",
		"secrets.set", "secrets.get", "secrets.status", "secrets.delete", "nodes.list", "nodes.get", "metrics.traffic", "metrics.uptime",
		"notify.send", "net.fetch"}
}

// hostCall 分派插件的能力调用
func (p *plugMgr) hostCall(ctx context.Context, pp *plugProc, method string, a map[string]any) (any, error) {
	r := p.get(pp.id)
	if r == nil {
		return nil, invalid("PLUGIN_NOT_FOUND", "插件不存在")
	}
	m := r.m
	need := func(perm string) error {
		if !m.has(perm) {
			return denyPerm(perm)
		}
		return nil
	}
	if k, _, _ := strings.Cut(method, "."); k == "storage" || k == "secrets" || k == "settings" {
		pp.dataMu.RLock()
		defer pp.dataMu.RUnlock()
		if pp.gone {
			return nil, errPlugGone
		}
	}
	switch method {
	case "host.capabilities":
		return map[string]any{"protocols": []int{pluginProtocol}, "methods": p.hostMethods(),
			"host": map[string]any{"version": AppVersion, "timezone": map[string]any{"label": "UTC+8", "offsetMinutes": 480}}}, nil
	case "log":
		lv, _ := a["level"].(string)
		msg, _ := a["message"].(string)
		p.pluginLog(pp.id, lv, msg, a["meta"])
		return nil, nil
	case "settings.get":
		v, _, err := p.settings(pp.id)
		if err != nil {
			return nil, err
		}
		return v, nil
	case "settings.getWithRevision":
		v, rev, err := p.settings(pp.id)
		if err != nil {
			return nil, err
		}
		return map[string]any{"value": v, "revision": rev}, nil
	case "settings.set":
		val, okV := a["value"].(map[string]any)
		if !okV {
			return nil, invalid("PLUGIN_SETTINGS_INVALID", "设置要是对象")
		}
		var exp *int
		if f, okF := a["expectedRevision"].(float64); okF {
			n := int(f)
			exp = &n
		}
		rev, err := p.setSettings(pp.id, val, exp, false)
		if err != nil {
			return nil, err
		}
		return map[string]any{"revision": rev}, nil
	case "timers.every":
		if err := need("timers"); err != nil {
			return nil, err
		}
		name, _ := a["name"].(string)
		ms, _ := a["intervalMs"].(float64)
		return nil, p.timerEvery(pp, name, ms)
	case "timers.clear":
		if err := need("timers"); err != nil {
			return nil, err
		}
		name, _ := a["name"].(string)
		p.timerClear(pp, name)
		return nil, nil
	case "storage.get", "storage.insert", "storage.put", "storage.update", "storage.delete", "storage.list", "storage.count":
		if err := need("storage"); err != nil {
			return nil, err
		}
		return p.storageCall(pp.id, m, strings.TrimPrefix(method, "storage."), a)
	case "secrets.set", "secrets.get", "secrets.status", "secrets.delete":
		if err := need("secrets"); err != nil {
			return nil, err
		}
		return p.secretCall(pp.id, strings.TrimPrefix(method, "secrets."), a)
	case "nodes.list", "nodes.get":
		if err := need("nodes:read"); err != nil {
			return nil, err
		}
		return plugReadAll(func() (any, error) { return p.nodesCall(method, a) })
	case "metrics.traffic", "metrics.uptime":
		if err := need("metrics:read"); err != nil {
			return nil, err
		}
		return plugReadAll(func() (any, error) {
			if method == "metrics.traffic" {
				return p.metricsTraffic(a)
			}
			return p.metricsUptime(a)
		})
	case "notify.send":
		if err := need("notify"); err != nil {
			return nil, err
		}
		ev, _ := a["event"].(string)
		title, _ := a["title"].(string)
		text, _ := a["text"].(string)
		return p.s.pluginNotify(r, ev, title, text, false)
	case "net.fetch":
		hosts := m.outboundHosts()
		if len(hosts) == 0 {
			return nil, denyPerm("net:outbound:<域名>")
		}
		return p.netFetch(ctx, hosts, a)
	}
	return nil, invalid("PLUGIN_METHOD_UNKNOWN", "主控没有提供 "+method)
}

// ---------- 设置 ----------

func (p *plugMgr) settings(id string) (map[string]any, int, error) {
	var raw string
	var rev int
	found, err := plugRead(p.s.store.DB.QueryRow(`SELECT value, revision FROM plugin_settings WHERE plugin=?`, id).Scan(&raw, &rev))
	v := map[string]any{}
	if found {
		_ = json.Unmarshal([]byte(raw), &v)
	}
	return v, rev, err
}

// setSettings 整份替换；先按 schema 校验；fromAdmin 时通知插件 settings.changed
func (p *plugMgr) setSettings(id string, val map[string]any, expected *int, fromAdmin bool) (int, error) {
	r := p.get(id)
	if r == nil {
		return 0, invalid("PLUGIN_NOT_FOUND", "插件不存在")
	}
	b, _ := json.Marshal(val)
	if len(b) > 64<<10 {
		return 0, invalid("PLUGIN_SETTINGS_TOO_LARGE", "设置超过 64 KB")
	}
	if sch := r.m.settingsSchema; sch != nil {
		if msg := validateValue(sch, val, ""); msg != "" {
			return 0, invalid("PLUGIN_SETTINGS_INVALID", msg)
		}
	}
	p.mu.Lock()
	_, cur, err := p.settings(id)
	if err != nil {
		p.mu.Unlock()
		return 0, err
	}
	if expected != nil && *expected != cur {
		p.mu.Unlock()
		return 0, invalid("PLUGIN_SETTINGS_CONFLICT", "设置已在别处修改，请重新读取")
	}
	rev := cur + 1
	_, err = p.s.store.DB.Exec(`INSERT INTO plugin_settings(plugin,value,revision,updated_at) VALUES(?,?,?,?)
		ON CONFLICT(plugin) DO UPDATE SET value=excluded.value, revision=excluded.revision, updated_at=excluded.updated_at`, id, string(b), rev, time.Now().UnixMilli())
	p.mu.Unlock()
	if err != nil {
		return 0, err
	}
	if fromAdmin {
		if _, pp := p.running(id); pp != nil {
			pp.emit("settings.changed", map[string]any{"settings": val})
		}
	}
	return rev, nil
}

// ---------- 存储 ----------

func kvRow(key, raw string, ver int, sid string, at int64) map[string]any {
	var v any
	_ = json.Unmarshal([]byte(raw), &v)
	var sidV any
	if sid != "" {
		sidV = sid
	}
	return map[string]any{"key": key, "value": v, "version": ver, "sid": sidV, "updatedAt": at}
}

func (p *plugMgr) storageUsed(id string) (int64, error) {
	var n sql.NullInt64
	_, err := plugRead(p.s.store.DB.QueryRow(`SELECT SUM(bytes) FROM plugin_kv WHERE plugin=?`, id).Scan(&n))
	return n.Int64, err
}

func (p *plugMgr) storageCall(id string, m *pmManifest, op string, a map[string]any) (any, error) {
	coll, _ := a["collection"].(string)
	if !plugKeyRe.MatchString(coll) {
		return nil, invalid("PLUGIN_STORAGE_INVALID", "collection 要是 1–120 个字的 A-Za-z0-9._:-")
	}
	key, _ := a["key"].(string)
	sid, _ := a["sid"].(string)
	db := p.s.store.DB
	now := time.Now().UnixMilli()
	needKey := func() error {
		if !plugKeyRe.MatchString(key) {
			return invalid("PLUGIN_STORAGE_INVALID", "key 要是 1–120 个字的 A-Za-z0-9._:-")
		}
		return nil
	}
	encode := func() (string, error) {
		if _, has := a["value"]; !has {
			return "", invalid("PLUGIN_STORAGE_INVALID", "缺少 value")
		}
		b, err := json.Marshal(a["value"])
		if err != nil {
			return "", invalid("PLUGIN_STORAGE_INVALID", "value 不能序列化")
		}
		if len(b) > 256<<10 {
			return "", invalid("PLUGIN_STORAGE_TOO_LARGE", "单条记录超过 256 KiB")
		}
		return string(b), nil
	}
	quota := func(newBytes int, oldBytes int) error {
		used, err := p.storageUsed(id)
		if err != nil {
			return err
		}
		if used-int64(oldBytes)+int64(newBytes) > int64(m.storageMb())<<20 {
			return invalid("PLUGIN_STORAGE_QUOTA", fmt.Sprintf("存储超过配额 %d MB", m.storageMb()))
		}
		return nil
	}
	cur := func() (raw string, ver int, csid string, at int64, bytes int, found bool, err error) {
		found, err = plugRead(db.QueryRow(`SELECT v, version, sid, updated_at, bytes FROM plugin_kv WHERE plugin=? AND coll=? AND k=?`, id, coll, key).Scan(&raw, &ver, &csid, &at, &bytes))
		return
	}
	p.mu.Lock() // 同一插件的写串行，版本号不乱
	defer p.mu.Unlock()
	switch op {
	case "get":
		if err := needKey(); err != nil {
			return nil, err
		}
		raw, ver, csid, at, _, found, err := cur()
		if !found {
			return nil, err
		}
		return kvRow(key, raw, ver, csid, at), nil
	case "insert", "put":
		if err := needKey(); err != nil {
			return nil, err
		}
		val, err := encode()
		if err != nil {
			return nil, err
		}
		_, ver, _, _, ob, found, err := cur()
		if err != nil {
			return nil, err
		}
		if found && op == "insert" {
			return nil, invalid("PLUGIN_STORAGE_EXISTS", "记录已存在："+key)
		}
		if err := quota(len(val), ob); err != nil {
			return nil, err
		}
		ver++
		if _, err := db.Exec(`INSERT INTO plugin_kv(plugin,coll,k,v,version,sid,bytes,updated_at) VALUES(?,?,?,?,?,?,?,?)
			ON CONFLICT(plugin,coll,k) DO UPDATE SET v=excluded.v, version=excluded.version, sid=excluded.sid, bytes=excluded.bytes, updated_at=excluded.updated_at`,
			id, coll, key, val, ver, sid, len(val), now); err != nil {
			return nil, err
		}
		return kvRow(key, val, ver, sid, now), nil
	case "update":
		if err := needKey(); err != nil {
			return nil, err
		}
		exp, okE := a["expectedVersion"].(float64)
		if !okE {
			return nil, invalid("PLUGIN_STORAGE_INVALID", "update 要带 expectedVersion")
		}
		val, err := encode()
		if err != nil {
			return nil, err
		}
		_, ver, csid, _, ob, found, err := cur()
		if err != nil {
			return nil, err
		}
		if !found {
			return nil, invalid("PLUGIN_STORAGE_NOT_FOUND", "记录不存在："+key)
		}
		if int(exp) != ver {
			return nil, invalid("PLUGIN_STORAGE_CONFLICT", "记录已被改过，请重新读取")
		}
		if err := quota(len(val), ob); err != nil {
			return nil, err
		}
		if _, has := a["sid"]; has {
			csid = sid
		}
		ver++
		if _, err := db.Exec(`UPDATE plugin_kv SET v=?, version=?, sid=?, bytes=?, updated_at=? WHERE plugin=? AND coll=? AND k=?`,
			val, ver, csid, len(val), now, id, coll, key); err != nil {
			return nil, err
		}
		return kvRow(key, val, ver, csid, now), nil
	case "delete":
		if err := needKey(); err != nil {
			return nil, err
		}
		_, ver, _, _, _, found, err := cur()
		if err != nil {
			return nil, err
		}
		if !found {
			return map[string]any{"deleted": false}, nil
		}
		if exp, okE := a["expectedVersion"].(float64); okE && int(exp) != ver {
			return nil, invalid("PLUGIN_STORAGE_CONFLICT", "记录已被改过，请重新读取")
		}
		if _, err := db.Exec(`DELETE FROM plugin_kv WHERE plugin=? AND coll=? AND k=?`, id, coll, key); err != nil {
			return nil, err
		}
		return map[string]any{"deleted": true}, nil
	case "list", "count":
		prefix, _ := a["prefix"].(string)
		q := `FROM plugin_kv WHERE plugin=? AND coll=?`
		args := []any{id, coll}
		if prefix != "" {
			q += ` AND substr(k,1,?)=?`
			args = append(args, len(prefix), prefix)
		}
		if sid != "" {
			q += ` AND sid=?`
			args = append(args, sid)
		}
		if op == "count" {
			var n int
			if _, err := plugRead(db.QueryRow(`SELECT COUNT(*) `+q, args...).Scan(&n)); err != nil {
				return nil, err
			}
			return n, nil
		}
		limit := 50
		if l, okL := a["limit"].(float64); okL {
			if l < 1 || l > 200 {
				return nil, invalid("PLUGIN_STORAGE_INVALID", "limit 范围 1–200")
			}
			limit = int(l)
		}
		if c, okC := a["cursor"].(string); okC && c != "" {
			after, err := base64.RawURLEncoding.DecodeString(c)
			if err != nil {
				return nil, invalid("PLUGIN_STORAGE_INVALID", "cursor 不对，请原样传回上一页的 next")
			}
			q += ` AND k>?`
			args = append(args, string(after))
		}
		rows, err := db.Query(`SELECT k, v, version, sid, updated_at `+q+` ORDER BY k LIMIT ?`, append(args, limit+1)...)
		if _, err := plugRead(err); err != nil {
			return nil, err
		}
		defer rows.Close()
		items := []any{}
		var last string
		more := false
		for rows.Next() {
			var k, raw, csid string
			var ver int
			var at int64
			if _, err := plugRead(rows.Scan(&k, &raw, &ver, &csid, &at)); err != nil {
				return nil, err
			}
			if len(items) == limit {
				more = true
				break
			}
			items = append(items, kvRow(k, raw, ver, csid, at))
			last = k
		}
		if _, err := plugRead(rows.Err()); err != nil { // 读到一半断了：少给几条的话，插件会当成被删了
			return nil, err
		}
		var next any
		if more {
			next = base64.RawURLEncoding.EncodeToString([]byte(last))
		}
		return map[string]any{"items": items, "next": next}, nil
	}
	return nil, invalid("PLUGIN_METHOD_UNKNOWN", "storage 没有 "+op)
}

// ---------- 密钥 ----------

// secretList 存着哪些密钥，只有名字和末 4 位
func (p *plugMgr) secretList(id string) ([]any, error) {
	rows, err := p.s.store.DB.Query(`SELECT name,last4 FROM plugin_secrets WHERE plugin=? ORDER BY name`, id)
	if _, err := plugRead(err); err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []any{}
	for rows.Next() {
		var n, l4 string
		if _, err := plugRead(rows.Scan(&n, &l4)); err != nil {
			return nil, err
		}
		out = append(out, map[string]any{"name": n, "last4": l4})
	}
	_, err = plugRead(rows.Err())
	return out, err
}

func (p *plugMgr) secretCall(id, op string, a map[string]any) (any, error) {
	name, _ := a["name"].(string)
	if !plugSecretRe.MatchString(name) {
		return nil, invalid("PLUGIN_SECRETS_INVALID", "密钥名要是 1–64 个字的 A-Za-z0-9._-")
	}
	db := p.s.store.DB
	switch op {
	case "set":
		val, okV := a["value"].(string)
		if !okV || val == "" {
			return nil, invalid("PLUGIN_SECRETS_INVALID", "value 要是非空字符串")
		}
		if len(val) > 4<<10 {
			return nil, invalid("PLUGIN_SECRETS_INVALID", "密钥超过 4 KiB")
		}
		var n int
		if _, err := plugRead(db.QueryRow(`SELECT COUNT(*) FROM plugin_secrets WHERE plugin=? AND name<>?`, id, name).Scan(&n)); err != nil {
			return nil, err
		}
		if n >= 32 {
			return nil, invalid("PLUGIN_SECRETS_LIMIT", "每个插件最多保存 32 个密钥")
		}
		enc, err := p.s.seal(val)
		if err != nil {
			return nil, err
		}
		l4 := val
		if r := []rune(val); len(r) > 4 {
			l4 = string(r[len(r)-4:])
		}
		if _, err := db.Exec(`INSERT INTO plugin_secrets(plugin,name,enc,last4,updated_at) VALUES(?,?,?,?,?)
			ON CONFLICT(plugin,name) DO UPDATE SET enc=excluded.enc, last4=excluded.last4, updated_at=excluded.updated_at`, id, name, enc, l4, time.Now().UnixMilli()); err != nil {
			return nil, err
		}
		return map[string]any{"configured": true, "last4": l4}, nil
	case "get":
		var enc string
		if found, err := plugRead(db.QueryRow(`SELECT enc FROM plugin_secrets WHERE plugin=? AND name=?`, id, name).Scan(&enc)); !found {
			return nil, err
		}
		v, err := p.s.unseal(enc)
		if err != nil {
			return nil, invalid("PLUGIN_SECRETS_UNREADABLE", "密钥无法解密（主控密钥变了？），请重新设置")
		}
		return v, nil
	case "status":
		var l4 string
		found, err := plugRead(db.QueryRow(`SELECT last4 FROM plugin_secrets WHERE plugin=? AND name=?`, id, name).Scan(&l4))
		if err != nil {
			return nil, err
		}
		if !found {
			return map[string]any{"configured": false, "last4": nil}, nil
		}
		return map[string]any{"configured": true, "last4": l4}, nil
	case "delete":
		res, err := db.Exec(`DELETE FROM plugin_secrets WHERE plugin=? AND name=?`, id, name)
		if err != nil {
			return nil, err
		}
		n, _ := res.RowsAffected()
		return map[string]any{"deleted": n > 0}, nil
	}
	return nil, invalid("PLUGIN_METHOD_UNKNOWN", "secrets 没有 "+op)
}

// ---------- 节点 ----------

func publicIPOf(s string) string {
	a, err := netip.ParseAddr(strings.TrimSpace(s))
	if err != nil || a.Zone() != "" || a.IsPrivate() || a.IsLoopback() || a.IsLinkLocalUnicast() || a.IsUnspecified() || a.IsMulticast() {
		return ""
	}
	if a.Is4() {
		if b := a.As4(); b[0] == 100 && b[1]&0xc0 == 64 { // 100.64/10
			return ""
		}
	}
	return a.String()
}

func (p *plugMgr) nodeView(v *storeServer, groups map[string]string, now time.Time) map[string]any {
	live := p.s.hub.Snapshot()[v.SID]
	online := (&live).Online(now)
	gid := "default"
	if len(v.GroupIDs) > 0 {
		gid = v.GroupIDs[0]
	}
	tags := []any{}
	for _, t := range v.Tags {
		tags = append(tags, t.Name)
	}
	var pub any
	v4, v6 := publicIPOf(v.Host), publicIPOf(v.IPv6)
	at := v.LastOnline * 1000
	if ip, ok := p.s.nodePublicIP(v.SID); ok { // 探针上报的出口地址优先
		v4, v6, at = ip.V4, ip.V6, ip.At*1000
	}
	if v4 != "" || v6 != "" {
		var p4, p6 any
		if v4 != "" {
			p4 = v4
		}
		if v6 != "" {
			p6 = v6
		}
		pub = map[string]any{"ipv4": p4, "ipv6": p6, "updatedAt": at, "stale": !online}
	}
	var exp any
	if v.ExpireTime > 0 {
		exp = v.ExpireTime * 1000
	}
	return map[string]any{"sid": v.SID, "name": v.Name, "group": map[string]any{"id": gid, "name": firstNonEmpty(groups[gid], gid)},
		"tags": tags, "online": online, "disabled": v.Status == 0, "publicIp": pub, "expireAt": exp}
}

func (p *plugMgr) groupNames() map[string]string {
	out := map[string]string{"default": "默认分组"}
	if gs, err := p.s.store.Groups(); err == nil {
		for _, g := range gs {
			out[g.ID] = g.Name
		}
	}
	return out
}

func (p *plugMgr) nodesCall(method string, a map[string]any) (any, error) {
	now := time.Now()
	groups := p.groupNames()
	if method == "nodes.get" {
		sid, _ := a["sid"].(string)
		v, err := p.s.store.Server(sid)
		if found, err := plugRead(err); !found {
			return nil, err
		}
		return p.nodeView(v, groups, now), nil
	}
	page, limit := 1, 100
	if f, ok := a["page"].(float64); ok {
		page = int(f)
	}
	if f, ok := a["limit"].(float64); ok {
		limit = int(f)
	}
	if page < 1 || page > 1_000_000 || limit < 1 || limit > 100 {
		return nil, invalid("PLUGIN_NODES_INVALID", "page 从 1 开始，limit 范围 1–100")
	}
	all, err := p.s.store.Servers()
	if _, err := plugRead(err); err != nil {
		return nil, err
	}
	items := []any{}
	for i := (page - 1) * limit; i < len(all) && len(items) < limit; i++ {
		items = append(items, p.nodeView(all[i], groups, now))
	}
	return map[string]any{"items": items, "total": len(all), "page": page, "limit": limit}, nil
}

// ---------- 监控数据 ----------

// activeServers 没停用的节点；停用的不算进流量和在线统计。
func (p *plugMgr) activeServers() ([]*storeServer, error) {
	all, err := p.s.store.Servers()
	_, err = plugRead(err)
	return slices.DeleteFunc(all, func(v *storeServer) bool { return v.Status == 0 }), err
}

func (p *plugMgr) metricsTraffic(a map[string]any) (any, error) {
	page, limit := 1, 100
	if f, ok := a["page"].(float64); ok {
		page = int(f)
	}
	if f, ok := a["limit"].(float64); ok {
		limit = int(f)
	}
	if page < 1 || page > 1_000_000 || limit < 1 || limit > 100 {
		return nil, invalid("PLUGIN_METRICS_INVALID", "page 从 1 开始，limit 范围 1–100")
	}
	all, err := p.activeServers()
	if err != nil {
		return nil, err
	}
	if want := argStrs(a, "sids"); len(want) > 0 {
		keep := map[string]bool{}
		for _, x := range want {
			keep[x] = true
		}
		var f []*storeServer
		for _, v := range all {
			if keep[v.SID] {
				f = append(f, v)
			}
		}
		all = f
	}
	now := time.Now()
	items := []any{}
	for i := (page - 1) * limit; i < len(all) && len(items) < limit; i++ {
		v := all[i]
		win := trafficWindow(v, now)
		var pe any
		label := "累计"
		if !win.End.IsZero() {
			pe = win.End.UnixMilli()
			label = win.Start.In(tzCN).Format("01-02") + " ~ " + win.End.Add(-time.Second).In(tzCN).Format("01-02")
		}
		used := p.s.trafficUsed(v, now)
		var lim, ratio any
		unlimited := v.TrafficLimit <= 0
		if !unlimited {
			lim = v.TrafficLimit
			r := float64(used) / float64(v.TrafficLimit) * 100
			if r > 100 {
				r = 100
			}
			ratio = float64(int(r*10)) / 10
		}
		items = append(items, map[string]any{"sid": v.SID, "usedBytes": used, "limitBytes": lim, "unlimited": unlimited, "ratioPercent": ratio, "unitBase": int(unitBase(v)),
			"direction": v.TrafficDirection(), "periodStartAt": win.Start.UnixMilli(), "periodEndAt": pe,
			"periodLabel": label, "completeness": "complete", "mayOvercount": false, "note": nil})
	}
	return map[string]any{"items": items, "total": len(all), "page": page, "limit": limit, "computedAt": now.UnixMilli()}, nil
}

// metricsUptime 按节点在线记录估算 [from, to] 的在线 / 掉线秒数
func (p *plugMgr) metricsUptime(a map[string]any) (any, error) {
	from, _ := a["from"].(float64)
	to, _ := a["to"].(float64)
	if from <= 0 || to <= from || to-from > 31*24*3600*1000 {
		return nil, invalid("PLUGIN_METRICS_INVALID", "from / to 是毫秒时间戳，跨度不超过 31 天")
	}
	page, limit := 1, 100
	if f, ok := a["page"].(float64); ok {
		page = int(f)
	}
	if f, ok := a["limit"].(float64); ok {
		limit = int(f)
	}
	if page < 1 || page > 1_000_000 || limit < 1 || limit > 100 {
		return nil, invalid("PLUGIN_METRICS_INVALID", "page 从 1 开始，limit 范围 1–100")
	}
	all, err := p.activeServers()
	if err != nil {
		return nil, err
	}
	items := []any{}
	var onT, offT float64
	for i := (page - 1) * limit; i < len(all) && len(items) < limit; i++ {
		v := all[i]
		on, off, unk, outages, ongoing := p.s.uptimeSpan(v.SID, int64(from)/1000, int64(to)/1000)
		onT += float64(on)
		offT += float64(off)
		var av any
		if on+off > 0 {
			av = float64(on) / float64(on+off)
		}
		items = append(items, map[string]any{"sid": v.SID, "removed": false, "onlineSeconds": on, "offlineSeconds": off, "unknownSeconds": unk,
			"availability": av, "outageCount": outages, "ongoing": ongoing})
	}
	var tav any
	if onT+offT > 0 {
		tav = onT / (onT + offT)
	}
	return map[string]any{"from": int64(from), "to": int64(to), "state": "complete", "reason": nil, "totals": map[string]any{"availability": tav},
		"items": items, "total": len(all), "page": page, "limit": limit}, nil
}

// ---------- 出站请求 ----------

func hostAllowed(host string, allowed []string) bool {
	host = strings.ToLower(strings.TrimSuffix(host, "."))
	for _, a := range allowed {
		if w, ok := strings.CutPrefix(a, "*."); ok {
			if strings.HasSuffix(host, "."+w) {
				return true
			}
		} else if host == a {
			return true
		}
	}
	return false
}

var nat64 = netip.MustParsePrefix("64:ff9b::/96")

func blockedAddr(a netip.Addr) bool {
	a = a.Unmap()
	if nat64.Contains(a) { // 64:ff9b::/96 会转到后 4 字节的 IPv4
		b := a.As16()
		a = netip.AddrFrom4([4]byte(b[12:]))
	}
	if a.IsLoopback() || a.IsPrivate() || a.IsLinkLocalUnicast() || a.IsLinkLocalMulticast() || a.IsUnspecified() || a.IsMulticast() || a.IsInterfaceLocalMulticast() {
		return true
	}
	if a.Is4() {
		b := a.As4()
		return b[0] == 0 || (b[0] == 100 && b[1]&0xc0 == 64) || (b[0] == 169 && b[1] == 254) || (b[0] == 198 && (b[1] == 18 || b[1] == 19)) || b[0] >= 240
	}
	return false
}

func (p *plugMgr) netFetch(ctx context.Context, hosts []string, a map[string]any) (any, error) {
	raw, _ := a["url"].(string)
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return nil, invalid("PLUGIN_NET_INVALID", "地址不对")
	}
	if u.Scheme != "https" {
		return nil, invalid("PLUGIN_NET_INVALID", "只许 https 地址")
	}
	if !hostAllowed(u.Hostname(), hosts) {
		return nil, invalid("PLUGIN_NET_DENIED", "没有申请访问 "+u.Hostname()+"（清单里加 net:outbound:"+u.Hostname()+"）")
	}
	// 只给自动化测试用：环境变量 NODELUX_PLUGIN_NET_MAP="api.cloudflare.com=http://127.0.0.1:18300,..." 把声明过的主机转到假服务
	testTarget := ""
	for _, kv := range strings.Split(os.Getenv("NODELUX_PLUGIN_NET_MAP"), ",") {
		if k, v, ok := strings.Cut(strings.TrimSpace(kv), "="); ok && strings.EqualFold(k, u.Hostname()) {
			testTarget = strings.TrimRight(v, "/") + u.RequestURI()
		}
	}
	init, _ := a["init"].(map[string]any)
	method := "GET"
	if m, ok := init["method"].(string); ok && m != "" {
		method = strings.ToUpper(m)
	}
	var body io.Reader
	if b, ok := init["body"].(string); ok {
		if len(b) > 1<<20 {
			return nil, invalid("PLUGIN_NET_INVALID", "请求体超过 1 MiB")
		}
		body = strings.NewReader(b)
	}
	maxBytes := int64(512 << 10)
	if f, ok := init["maxResponseBytes"].(float64); ok && f > 0 && int64(f) < maxBytes {
		maxBytes = int64(f)
	}
	skipErr := init["skipBodyOnError"] == true
	cctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	target := u.String()
	if testTarget != "" {
		target = testTarget
	}
	req, err := http.NewRequestWithContext(cctx, method, target, body)
	if err != nil {
		return nil, invalid("PLUGIN_NET_INVALID", err.Error())
	}
	if hs, ok := init["headers"].(map[string]any); ok {
		for k, v := range hs {
			if s, okS := v.(string); okS {
				req.Header.Set(k, s)
			}
		}
	}
	if req.Header.Get("User-Agent") == "" {
		req.Header.Set("User-Agent", "Nodelux-Plugin/"+AppVersion)
	}
	dialer := &net.Dialer{Timeout: 10 * time.Second}
	tr := &http.Transport{
		Proxy: nil,
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			h, port, err := net.SplitHostPort(addr)
			if err != nil {
				return nil, err
			}
			ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip", h)
			if err != nil {
				return nil, err
			}
			for _, ip := range ips {
				if blockedAddr(ip) {
					return nil, errNetBlocked
				}
			}
			var last error
			for _, ip := range ips {
				c, err := dialer.DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
				if err == nil {
					return c, nil
				}
				last = err
			}
			return nil, last
		},
		TLSHandshakeTimeout:   10 * time.Second,
		ResponseHeaderTimeout: 25 * time.Second,
	}
	defer tr.CloseIdleConnections()
	var rt http.RoundTripper = tr
	if testTarget != "" {
		rt = &http.Transport{Proxy: nil}
	}
	cl := &http.Client{Transport: rt, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := cl.Do(req)
	if err != nil {
		if errors.Is(err, errNetBlocked) {
			return nil, invalid("PLUGIN_NET_BLOCKED", "目标解析到本机或内网，已拒绝")
		}
		if cctx.Err() != nil {
			return nil, invalid("PLUGIN_NET_TIMEOUT", "请求超过 30 秒")
		}
		return nil, invalid("PLUGIN_NET_FAILED", "请求失败："+netErrText(err))
	}
	defer resp.Body.Close()
	hdr := map[string]any{}
	for k, v := range resp.Header {
		hdr[strings.ToLower(k)] = strings.Join(v, ", ")
	}
	if skipErr && (resp.StatusCode < 200 || resp.StatusCode > 299) {
		return map[string]any{"status": resp.StatusCode, "headers": hdr, "text": "", "bodySkipped": true}, nil
	}
	b, err := io.ReadAll(io.LimitReader(resp.Body, maxBytes+1))
	if err != nil {
		return nil, invalid("PLUGIN_NET_FAILED", "读取响应失败："+netErrText(err))
	}
	if int64(len(b)) > maxBytes {
		return nil, invalid("PLUGIN_NET_TOO_LARGE", fmt.Sprintf("响应超过 %d KiB", maxBytes>>10))
	}
	return map[string]any{"status": resp.StatusCode, "headers": hdr, "text": string(b)}, nil
}

var errNetBlocked = errors.New("blocked")

// netErrText 网络错误的原因，不带完整网址和连到的 IP：网址里可能有令牌，这段文字会显示在页面上、发给 AI 客户端
func netErrText(err error) string {
	var ue *url.Error
	if errors.As(err, &ue) {
		err = ue.Err
	}
	var de *net.DNSError
	if errors.As(err, &de) {
		return "域名解析失败"
	}
	var oe *net.OpError
	if errors.As(err, &oe) {
		err = oe.Err
	}
	return err.Error()
}

// ---------- 下载 Node 运行环境 ----------

const nodeVersion = "v26.15.1"

// nodeSums 官方 SHA-256 写死在程序里：镜像站的文件被换掉也装不上
var nodeSums = map[string]string{
	"x64":   "1866b4e5a0116e006cdffd40c32980429760613406df18fa5e8900efd0a662cd",
	"arm64": "445cbe20f8dd106dabd470c81bcb0f7758684dac81dc2b68dffcb8af6de927b5",
}

func (p *plugMgr) downloadNode() {
	defer guard(p.s.log, "插件 downloadNode")
	err := p.fetchNode()
	p.nodeMu.Lock()
	p.nodeBusy = false
	if err != nil {
		p.nodeErr = "插件运行环境（Node.js）下载失败：" + err.Error() + "。处理好后重启面板会自动重试；也可以在主控上自己安装 Node.js 26 以上"
		p.s.log.Error(p.nodeErr)
	} else {
		p.nodeErr = ""
	}
	why := p.nodeErr
	p.nodeMu.Unlock()
	if err != nil { // 等着运行环境的插件：把「正在下载」换成真正的原因
		p.mu.Lock()
		for _, r := range p.recs {
			if r.State == "failed" && r.Err == nodeWaitMsg {
				r.Err = why
			}
		}
		p.mu.Unlock()
	}
	if err == nil {
		p.s.log.Info("插件运行环境已就绪", "node", nodeVersion)
		p.startAll()
	}
}

func (p *plugMgr) fetchNode() error {
	arch := map[string]string{"amd64": "x64", "arm64": "arm64"}[runtime.GOARCH]
	if runtime.GOOS != "linux" || arch == "" {
		return fmt.Errorf("不支持 %s/%s", runtime.GOOS, runtime.GOARCH)
	}
	name := fmt.Sprintf("node-%s-linux-%s", nodeVersion, arch)
	mirrors := []string{"https://nodejs.org/dist/" + nodeVersion + "/", "https://npmmirror.com/mirrors/node/" + nodeVersion + "/"}
	cl := &http.Client{Timeout: 10 * time.Minute}
	var lastErr error
	for _, base := range mirrors {
		tgz, err := httpGetBytes(cl, base+name+".tar.gz", 120<<20)
		if err != nil {
			lastErr = err
			continue
		}
		sum := sha256.Sum256(tgz)
		if hex.EncodeToString(sum[:]) != nodeSums[arch] {
			lastErr = errors.New("下载的文件校验不符")
			continue
		}
		return p.unpackNode(tgz, name)
	}
	return lastErr
}

func httpGetBytes(cl *http.Client, u string, maxN int64) ([]byte, error) {
	resp, err := cl.Get(u)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("%s 返回 %d", u, resp.StatusCode)
	}
	return io.ReadAll(io.LimitReader(resp.Body, maxN))
}

// unpackNode 只取 bin/node，放到 data/runtime/node/bin/node
func (p *plugMgr) unpackNode(tgz []byte, top string) error {
	zr, err := gzip.NewReader(bytes.NewReader(tgz))
	if err != nil {
		return err
	}
	tr := tar.NewReader(zr)
	for {
		h, err := tr.Next()
		if err == io.EOF {
			return errors.New("压缩包里没有 bin/node")
		}
		if err != nil {
			return err
		}
		if h.Name != top+"/bin/node" {
			continue
		}
		dst := filepath.Join(p.s.cfg.DataDir, "runtime", "node", "bin", "node")
		_ = os.MkdirAll(filepath.Dir(dst), 0o755)
		tmp := dst + ".tmp"
		f, err := os.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o755)
		if err != nil {
			return err
		}
		if _, err := io.Copy(f, io.LimitReader(tr, 400<<20)); err != nil {
			f.Close()
			return err
		}
		f.Close()
		if err := os.Rename(tmp, dst); err != nil {
			return err
		}
		if !nodeVersionOK(dst) {
			out, _ := exec.Command(dst, "--version").CombinedOutput()
			if strings.Contains(string(out), "libatomic") {
				return errors.New("系统缺少 libatomic，请先安装（Debian / Ubuntu：apt install libatomic1；CentOS / Rocky：dnf install libatomic）")
			}
			return errors.New("下载的 Node 无法运行：" + cutUTF8(strings.TrimSpace(string(out)), 200))
		}
		p.nodeMu.Lock()
		p.nodeBin = dst
		p.nodeMu.Unlock()
		return nil
	}
}

type storeServer = store.Server

// uptimeSpan 节点在 [from, to)（秒）内的在线统计
func (s *Server) uptimeSpan(sid string, from, to int64) (on, off, unk int64, outages int, ongoing bool) {
	v, err := s.store.Server(sid)
	if err != nil {
		return 0, 0, to - from, 0, false
	}
	live := s.hub.Snapshot()[sid]
	return s.metrics.Uptime(sid, from*1000, to*1000, v.CreatedAt, (&live).Online(time.Now()))
}
