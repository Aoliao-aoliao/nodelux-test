package server

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"regexp"
	"strings"
	"sync"
	"time"

	"nodelux/internal/panel/store"
)

// 统一返回格式：成功 {success:true,data}；失败 {success:false,message,errorCode,timestamp}。

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

var editLocks sync.Map // 设置名 → *sync.Mutex

// editing 同一项设置「读出来 → 改 → 存回去」要排队：两个请求同时改时，后存的会把先存的冲掉。
// 用法：defer editing("billing.history")()
func editing(key string) func() {
	v, _ := editLocks.LoadOrStore(key, new(sync.Mutex))
	mu := v.(*sync.Mutex)
	mu.Lock()
	return mu.Unlock
}

func ok(w http.ResponseWriter, data any) {
	writeJSON(w, 200, map[string]any{"success": true, "data": data})
}

func okMsg(w http.ResponseWriter, msg string, data any) {
	writeJSON(w, 200, map[string]any{"success": true, "message": msg, "data": data})
}

// rawDB 数据库自己报的英文错误，看不懂，也说不清是硬盘的问题。
var rawDB = regexp.MustCompile(`(?i)constraint failed|database or disk is full|attempt to write a readonly database|database is locked|disk i/o error|sql logic error|SQLSTATE (23|53|57P|25006)`)

// explain 「保存失败」这类提示：带着数据库英文报错的，去掉英文；是因为硬盘满了、变成只读的，把原因补上。
func explain(status int, msg string) string {
	at := rawDB.FindStringIndex(msg)
	if at != nil {
		slog.Error("写数据库出错", "err", cutUTF8(msg, 500))
		if i := strings.LastIndex(msg[:at[0]], "："); i > 0 {
			msg = msg[:i]
		} else {
			msg = "保存失败"
		}
	}
	if at != nil || msg == "保存失败" || status == http.StatusInternalServerError {
		if strings.Contains(msg, store.UnsureText) { // 已经照实说了「不确定有没有存上」，不再补别的原因
			return msg
		}
		if why := store.WriteProblem(); why != "" && !strings.Contains(msg, why) {
			return msg + "：" + why
		}
	}
	return msg
}

// unsureNote 这一次写入里只要有一个错误是「说不准有没有存上」（见 store.Unsure），就把这句话补到提示后面，返回 true。
// 数据库在别的机器上，写入发出去了、连接却在等回话时断开：存没存上面板不知道，要照实说，不能一口咬定没存上。
// 认的是这次请求自己拿到的错误：后台写监控数据时断开的、别的请求遇到的，都不会让这里多说这一句。
func unsureNote(msg *string, errs ...error) bool {
	for _, err := range errs {
		if cause := store.UnsureCause(err); cause != nil {
			slog.Warn("写入发出去以后和数据库的连接断了，说不准有没有存上", "err", cutUTF8(cause.Error(), 500))
			if !strings.Contains(*msg, store.UnsureText) {
				*msg += "：" + store.UnsureText
			}
			return true
		}
	}
	return false
}

// saveText 给不走 fail 的回复用：没存进去时把原因补上。写文件失败的把 err 传进来：
// 写一个大文件空间不够，不等于数据库也存不进去，所以只说这一次，不记到 WriteProblem 里（那边会发通知）。
func saveText(msg string, errs ...error) string {
	if unsureNote(&msg, errs...) {
		return msg
	}
	for _, err := range errs {
		if why := store.WhyNot(err); why != "" && !strings.Contains(msg, why) {
			return msg + "：" + why
		}
	}
	return explain(http.StatusInternalServerError, msg)
}

// whyText 出错的原因：硬盘的问题说清楚，别的照原样。
func whyText(err error) string {
	if why := store.WhyNot(err); why != "" {
		return why
	}
	return err.Error()
}

// fail 回一个失败。errs 是这次没存上时手里的错误（没有就不传）：里面有「说不准有没有存上」的，提示里照实说。
func fail(w http.ResponseWriter, status int, code, msg string, errs ...error) {
	if !unsureNote(&msg, errs...) {
		msg = explain(status, msg)
	}
	writeJSON(w, status, map[string]any{
		"success": false, "message": msg, "errorCode": code,
		"timestamp": time.Now().UTC().Format("2006-01-02T15:04:05.000Z"),
	})
}

// uploadFail 上传的文件没收下来。大文件会先写到临时目录，硬盘满了时不能说成文件太大。
func uploadFail(w http.ResponseWriter, err error, code, msg string) {
	if why := store.WhyNot(err); why != "" {
		fail(w, 500, "SAVE_FAILED", "上传失败："+why)
		return
	}
	fail(w, 400, code, msg)
}

// saveFailed 没写进数据库就告诉页面，返回 true。硬盘满了、正在切换数据库时读得出来、写不进去，不能照样说「已删除」「已撤销」。
func saveFailed(w http.ResponseWriter, err error) bool {
	if err != nil {
		fail(w, 500, "SAVE_FAILED", "保存失败", err)
	}
	return err != nil
}

// goneOrFailed 改、删一条记录没成：记录已经不在的说 gone，其余是没写进数据库。返回 true 表示已经回了页面。
func goneOrFailed(w http.ResponseWriter, err error, gone string) bool {
	if errors.Is(err, store.ErrNotFound) {
		fail(w, 404, "NOT_FOUND", gone)
		return true
	}
	return saveFailed(w, err)
}

// 登录相关接口沿用旧格式：{status:1,data} / {status:0,errorCode,message}。
func legacyOK(w http.ResponseWriter, data any) {
	writeJSON(w, 200, map[string]any{"status": 1, "code": 1, "success": true, "data": data})
}

func legacyFail(w http.ResponseWriter, status int, code, msg string) {
	msg = explain(status, msg)
	// data 也放一份文字：旧版登录页直接显示 data
	writeJSON(w, status, map[string]any{"status": 0, "code": 0, "success": false, "errorCode": code, "message": msg, "data": msg})
}

func readJSON(r *http.Request, v any) error {
	b, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil {
		return err
	}
	if len(strings.TrimSpace(string(b))) == 0 {
		return nil
	}
	if checkFields {
		logUnreadFields(r, b, v)
	}
	return json.Unmarshal(b, v)
}

func randHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// randID 生成短 ID（字母数字）。
func randID(n int) string {
	const al = "abcdefghijklmnopqrstuvwxyz0123456789"
	b := make([]byte, n)
	_, _ = rand.Read(b)
	for i := range b {
		b[i] = al[int(b[i])%len(al)]
	}
	return string(b)
}

func remoteHost(r *http.Request) string {
	h, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return h
}

// fromTrustedProxy 请求来自本机或内网（Nginx/Caddy 反代）时才信任转发头，
// 否则任何人都能伪造 X-Forwarded-For 绕过登录限速。
func fromTrustedProxy(r *http.Request) bool {
	ip := net.ParseIP(remoteHost(r))
	return ip != nil && (ip.IsLoopback() || ip.IsPrivate())
}

// Cloudflare 回源 IP 段（cloudflare.com/ips）
var cfNets = func() (out []netip.Prefix) {
	for _, c := range strings.Fields(`173.245.48.0/20 103.21.244.0/22 103.22.200.0/22 103.31.4.0/22 141.101.64.0/18
		108.162.192.0/18 190.93.240.0/20 188.114.96.0/20 197.234.240.0/22 198.41.128.0/17 162.158.0.0/15 104.16.0.0/13
		104.24.0.0/14 172.64.0.0/13 131.0.72.0/22 2400:cb00::/32 2606:4700::/32 2803:f800::/32 2405:b500::/32
		2405:8100::/32 2a06:98c0::/29 2c0f:f248::/32`) {
		out = append(out, netip.MustParsePrefix(c))
	}
	return
}()

func isCloudflare(a netip.Addr) bool {
	for _, p := range cfNets {
		if p.Contains(a) {
			return true
		}
	}
	return false
}

// hdrIP 解析转发头里的地址（可能带端口或方括号），不合法返回 false
func hdrIP(v string) (netip.Addr, bool) {
	v = strings.TrimSpace(v)
	if ap, err := netip.ParseAddrPort(v); err == nil {
		return ap.Addr().Unmap().WithZone(""), true
	}
	a, err := netip.ParseAddr(strings.Trim(v, "[]"))
	return a.Unmap().WithZone(""), err == nil
}

// clientIP 访客真实地址。转发头里只有最靠近面板的反代写的那一段可信，左边的访客自己就能伪造：
//   - X-Forwarded-For 从右往左取，跳过本机和内网的反代；
//   - 取到的是 Cloudflare 的地址时才看 CF-Connecting-IP；
//   - 没有 X-Forwarded-For 再用 X-Real-IP。
func clientIP(r *http.Request) string {
	if !fromTrustedProxy(r) {
		return remoteHost(r)
	}
	var hop netip.Addr
	list := strings.Split(strings.Join(r.Header.Values("X-Forwarded-For"), ","), ",")
	for i := len(list) - 1; i >= 0; i-- {
		a, ok := hdrIP(list[i])
		if !ok {
			break
		}
		hop = a
		if !a.IsLoopback() && !a.IsPrivate() {
			break
		}
	}
	if !hop.IsValid() {
		a, ok := hdrIP(r.Header.Get("X-Real-IP"))
		if !ok {
			return remoteHost(r)
		}
		hop = a
	}
	if isCloudflare(hop) {
		if a, ok := hdrIP(r.Header.Get("CF-Connecting-IP")); ok {
			return a.String()
		}
	}
	return hop.String()
}

func isHTTPS(r *http.Request) bool {
	if r.TLS != nil {
		return true
	}
	p := r.Header.Get("X-Forwarded-Proto")
	return fromTrustedProxy(r) && (strings.EqualFold(p, "https") || strings.EqualFold(p, "wss")) // Traefik 转发实时连接时写的是 wss
}

func reqHost(r *http.Request) string {
	if fromTrustedProxy(r) {
		if v := r.Header.Get("X-Forwarded-Host"); v != "" {
			return v
		}
	}
	return r.Host
}

// origin 返回当前访问的站点地址，例如 https://panel.example.com。
func origin(r *http.Request) string {
	if mc := mcpCallerOf(r); mc != nil && mc.Origin != "" { // AI 工具是面板自己转一道再调接口的，那个请求里没有真的地址，用 AI 连进来时的
		return mc.Origin
	}
	scheme := "http"
	if isHTTPS(r) {
		scheme = "https"
	}
	return scheme + "://" + reqHost(r)
}

// sameOrigin 防跨站：有 Origin/Referer 时必须与当前站点一致。
func sameOrigin(r *http.Request) bool {
	o := r.Header.Get("Origin")
	if o == "" {
		o = r.Header.Get("Referer")
	}
	if o == "" {
		return true
	}
	host := reqHost(r)
	o = strings.TrimPrefix(strings.TrimPrefix(o, "https://"), "http://")
	if i := strings.IndexByte(o, '/'); i >= 0 {
		o = o[:i]
	}
	return strings.EqualFold(o, host)
}

// uniqIDs 去重并限制数量，防止一次请求里重复塞同一个 ID 放大计算量。
func uniqIDs(ids []string, limit int) []string {
	seen := make(map[string]bool, len(ids))
	out := make([]string, 0, min(len(ids), limit))
	for _, id := range ids {
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		out = append(out, id)
		if len(out) >= limit {
			break
		}
	}
	return out
}

// safeText 把 < > " ' ` 换成全角字符。经典前台的部分脚本用 innerHTML 拼名称，
// 这样名称里即使带了这些字符也只会原样显示，不会被当成 HTML 执行。
var safeRepl = strings.NewReplacer("<", "＜", ">", "＞", "\"", "＂", "'", "＇", "`", "｀")

func safeText(s string) string { return safeRepl.Replace(s) }

// badNameChars 后台填写的名称里不允许出现的字符。
func badNameChars(s string) bool { return strings.ContainsAny(s, "<>\"'`") }

const badNameMsg = "名称不能包含 < > \" ' ` 字符"
