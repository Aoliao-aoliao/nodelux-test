package server

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"mime"
	"net"
	"net/http"
	"net/mail"
	"net/smtp"
	"net/textproto"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf16"
)

// notifyChannels 支持的通知渠道
var notifyChannels = []string{"telegram", "email", "webhook"}

// ---------- 通知渠道配置（存在 settings 表） ----------

type tgConfig struct {
	Enabled    bool     `json:"enabled"`
	Token      string   `json:"token"`
	ChatIDs    []string `json:"chatIds"`
	Webhook    bool     `json:"webhook"`
	BaseAPIURL string   `json:"baseApiUrl"`
}

type emailConfig struct {
	Enabled     bool     `json:"enabled"`
	Host        string   `json:"host"`
	Port        int      `json:"port"`
	Secure      bool     `json:"secure"`
	AuthUser    string   `json:"auth_user"`
	AuthPass    string   `json:"auth_pass"`
	FromName    string   `json:"from_name"`
	FromAddress string   `json:"from_address"`
	DefaultTo   []string `json:"default_to"`
	DefaultCC   []string `json:"default_cc"`
	DefaultBCC  []string `json:"default_bcc"`
	RatePerMin  int      `json:"rate_limit_per_min"`
}

type webhookConfig struct {
	ID           string            `json:"id"`
	Name         string            `json:"name"`
	Enabled      bool              `json:"enabled"`
	URL          string            `json:"url"`
	Method       string            `json:"method"`
	Headers      map[string]string `json:"headers"`
	BodyTemplate string            `json:"body_template"`
	Timeout      int               `json:"timeout"`
	RetryCount   int               `json:"retry_count"`
	RateLimit    int               `json:"rate_limit"`
	CreatedAt    int64             `json:"created_at"`
	UpdatedAt    int64             `json:"updated_at"`
}

type notifyPolicy struct {
	DefaultChannels []string `json:"defaultChannels"`
	SourceDisplay   string   `json:"sourceDisplay"`
	DoNotDisturb    struct {
		Enabled bool   `json:"enabled"`
		Start   string `json:"start"`
		End     string `json:"end"`
		Days    []int  `json:"days"`
	} `json:"doNotDisturb"`
}

const (
	keyTG       = "notify.telegram"
	keyEmail    = "notify.email"
	keyWebhooks = "notify.webhooks"
	keyPolicy   = "notify.policy"
	keyNodeMute = "notify.node_mute"
	keyLogMode  = "notify.log_mode"
)

// tgConf 没保存过时默认启用：第一次填好就能收到告警，不会漏开开关（没填 Token、Chat ID 时本来就不发）。邮件同样。
func (s *Server) tgConf() tgConfig {
	c := tgConfig{Enabled: true}
	_, _ = s.store.GetSetting(keyTG, &c)
	return c
}

func (s *Server) emailConf() emailConfig {
	c := emailConfig{Enabled: true, RatePerMin: 60}
	_, _ = s.store.GetSetting(keyEmail, &c)
	return c
}

func (s *Server) webhooks() []webhookConfig {
	var c []webhookConfig
	_, _ = s.store.GetSetting(keyWebhooks, &c)
	return c
}

func (s *Server) policy() notifyPolicy {
	p := notifyPolicy{DefaultChannels: []string{"telegram", "email", "webhook"}, SourceDisplay: "name_url"}
	p.DoNotDisturb.Start, p.DoNotDisturb.End, p.DoNotDisturb.Days = "23:00", "08:00", []int{0, 1, 2, 3, 4, 5, 6}
	_, _ = s.store.GetSetting(keyPolicy, &p)
	return p
}

// channelReady 渠道是否配置完整、可以发送。
func (s *Server) channelReady(ch string) (bool, string) {
	switch ch {
	case "telegram":
		c := s.tgConf()
		if c.Enabled && c.Token != "" && len(c.ChatIDs) > 0 {
			return true, ""
		}
		return false, "NOTIFICATION_UNAVAILABLE"
	case "email":
		c := s.emailConf()
		if c.Enabled && c.Host != "" && c.FromAddress != "" && len(c.DefaultTo) > 0 {
			return true, ""
		}
		return false, "EMAIL_NOT_CONFIGURED"
	case "webhook":
		for _, w := range s.webhooks() {
			if w.Enabled {
				return true, ""
			}
		}
		return false, "WEBHOOK_NOT_CONFIGURED"
	}
	return false, "NOTIFICATION_UNAVAILABLE"
}

// ---------- 发送 ----------

// outMsg 一条要发出去的通知。
type outMsg struct {
	Icon     string // 标题前的图标
	Tag      string // 补发时标题前加的说明
	Title    string
	Body     string
	Type     string // serverOffline / serverOnline / trafficAlert / test …
	Category string
	SID      string // 说的是哪台服务器
	Server   string
	Status   string
	Mount    string // 硬盘告警的挂载点
	At       time.Time
	Site     string
	SiteURL  string
	OwnTitle bool // 标题是站长自己写的，Telegram 里也照原样
	OwnBody  bool
}

// headline 带上图标的标题。补发的一直是「[免打扰补发]」开头、没有图标，Webhook 那头可能就按这个开头认。
func (m outMsg) headline() string {
	if m.Tag != "" {
		return m.Tag + m.Title
	}
	return strings.TrimSpace(m.Icon + " " + m.Title)
}

// forGroup 发到群和频道的样子：别人也看得到，正文里写着服务器地址的打码。
func (m outMsg) forGroup() outMsg {
	if m.Type == "hostAddressChange" || m.Type == "newServerDiscovered" || strings.HasPrefix(m.Type, "ddns") { // ddns：DDNS 插件的切换、恢复、出错
		m.Body = hideIPs(m.Body)
	}
	return m
}

// text 纯文字的样子（邮件）；Telegram 另外排版，见 tgMessage。
func (m outMsg) text(sourceDisplay string) string {
	var b strings.Builder
	b.WriteString(m.headline())
	if m.Body != "" {
		b.WriteString("\n\n" + m.Body)
	}
	b.WriteString("\n\n时间：" + m.At.In(cst).Format("2006-01-02 15:04:05") + "（北京时间）")
	switch sourceDisplay {
	case "none":
	case "name":
		if m.Site != "" {
			b.WriteString("\n来源：" + m.Site)
		}
	default:
		if m.Site != "" && m.SiteURL != "" {
			b.WriteString("\n来源：" + m.Site + " (" + m.SiteURL + ")")
		} else if m.Site != "" {
			b.WriteString("\n来源：" + m.Site)
		}
	}
	return b.String()
}

var cst = time.FixedZone("CST", 8*3600)

// notifyClient 发通知用的 HTTP 客户端：不跟随跳转，避免被引到内网地址。
var notifyClient = &http.Client{Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

type sendErr struct {
	code, text string
	after      time.Duration // 对方限速时要求等多久再发
	layout     bool          // Telegram 不认排版或按钮，换个样子还能发
}

func (e *sendErr) Error() string { return e.text }

func classify(err error) *sendErr {
	if err == nil {
		return nil
	}
	var se *sendErr
	if errors.As(err, &se) {
		return se
	}
	var ne net.Error
	if errors.As(err, &ne) && ne.Timeout() || errors.Is(err, context.DeadlineExceeded) {
		return &sendErr{code: "TIMEOUT", text: "请求超时"}
	}
	return &sendErr{code: "PROVIDER_ERROR", text: trimErr(err.Error())}
}

func trimErr(s string) string {
	if len([]rune(s)) > 200 {
		return string([]rune(s)[:200]) + "…"
	}
	return s
}

// tgLayoutErr 是排版或按钮的问题，不是收件人的问题。
var tgLayoutErr = regexp.MustCompile(`(?i)entit|parse|button|keyboard|markup|url`)

// sendTelegram 发一条排好版的消息。按钮的地址它不认（比如只有内网能打开的）就去掉按钮，排版也不认就发纯文字：通知总要送到。
func (s *Server) sendTelegram(c tgConfig, chatID string, m tgMsg) error {
	rich := map[string]any{"chat_id": chatID, "text": m.rich, "parse_mode": "HTML", "disable_web_page_preview": true}
	bad := func(err error) bool { return err != nil && classify(err).layout }
	var err error
	if len(m.keys) > 0 {
		with := maps.Clone(rich)
		with["reply_markup"] = map[string]any{"inline_keyboard": [][]map[string]string{m.keys}}
		if err = s.postTelegram(c, with); !bad(err) {
			return err
		}
	}
	if err = s.postTelegram(c, rich); !bad(err) {
		return err
	}
	return s.postTelegram(c, map[string]any{"chat_id": chatID, "text": m.plain, "disable_web_page_preview": true})
}

func (s *Server) postTelegram(c tgConfig, msg map[string]any) error {
	base := strings.TrimRight(strings.TrimSpace(c.BaseAPIURL), "/")
	if base == "" {
		base = "https://api.telegram.org"
	}
	body, _ := json.Marshal(msg)
	resp, err := notifyClient.Post(base+"/bot"+c.Token+"/sendMessage", "application/json", bytes.NewReader(body))
	if err != nil {
		// 错误信息里带有完整地址（含 Token），不能原样记录
		if e := classify(err); e.code == "TIMEOUT" {
			return e
		}
		return &sendErr{code: "PROVIDER_ERROR", text: "连接 Telegram 失败"}
	}
	defer resp.Body.Close()
	var r struct {
		OK          bool   `json:"ok"`
		Description string `json:"description"`
		Parameters  struct {
			RetryAfter int `json:"retry_after"`
		} `json:"parameters"`
	}
	_ = json.NewDecoder(io.LimitReader(resp.Body, 1<<16)).Decode(&r)
	if !r.OK {
		msg := r.Description
		if msg == "" {
			msg = fmt.Sprintf("HTTP %d", resp.StatusCode)
		}
		e := &sendErr{code: "PROVIDER_ERROR", text: "Telegram：" + trimErr(msg), layout: resp.StatusCode == http.StatusBadRequest && tgLayoutErr.MatchString(msg)}
		if resp.StatusCode == http.StatusTooManyRequests { // 短时间发得太多，按它要求的时间再发
			e.after = time.Duration(min(max(r.Parameters.RetryAfter, 1), 300)) * time.Second
		}
		return e
	}
	return nil
}

// tgMax Telegram 一条消息最多 4096 个字符（按 UTF-16 算，多数表情占 2 个），超出的要截掉，否则整条都发不出去。
const tgMax = 4000

// cutTelegram 截到 limit 个字符。
func cutTelegram(s string, limit int) string {
	n := 0
	for i, r := range s {
		if n += max(1, utf16.RuneLen(r)); n > limit {
			return s[:i] + "…"
		}
	}
	return s
}

var headerSafe = regexp.MustCompile(`[\r\n]`)

// sendEmail 发一封邮件。有的收件人被拒收、其他人收到了的算成功，被拒的写进日志。
func (s *Server) sendEmail(c emailConfig, to []string, subject, text string) error {
	refused, err := mailOut(c, to, subject, text)
	if err == nil && refused != "" {
		s.log.Warn("有收件人没收到邮件", "source", "notification", "channel", "email", "err", refused)
	}
	return err
}

// noRelay 邮件服务器不给转发时的说法：Postfix、Exim、Sendmail、Exchange。
var noRelay = regexp.MustCompile(`(?i)relay(ing)? (access )?(denied|not (permitted|allowed))|unable to relay`)

// mailErr 发信在哪一步没过：常见原因写成看得懂的话，后面附上服务器的原话。
func mailErr(step string, err error) *sendErr {
	e := classify(err)
	if e.code == "TIMEOUT" {
		return e
	}
	code, m := 0, err.Error()
	var pe *textproto.Error
	if errors.As(err, &pe) {
		code = pe.Code
	}
	switch {
	case code == 534 || code == 535:
		m = "用户名或密码不对，很多邮箱要填授权码，不是登录密码（" + m + "）"
	case code == 530 && strings.Contains(m, "STARTTLS"):
		m = "服务器只收加密的邮件，但它的证书不受信任，要给它换上正规的证书（" + m + "）"
	case code == 530:
		m = "服务器要求先登录，请填用户名和密码（" + m + "）"
	case code > 0 && noRelay.MatchString(m):
		m = "服务器不给转发到外面的邮箱，要填用户名和密码，或者在邮件服务器上允许面板的地址转发（" + m + "）"
	case code/100 == 4:
		m = "服务器暂时不收，过一会再试（" + m + "）"
	case code > 0:
		m = "被服务器拒绝（" + m + "）"
	case strings.Contains(m, "unencrypted connection"):
		m = "服务器不支持加密，不能把密码发过去"
	case strings.Contains(m, "doesn't support AUTH"):
		m = "这个服务器不支持登录，不用登录的话把用户名清空"
	default:
		m = zhNetErr(err)
	}
	return &sendErr{code: "PROVIDER_ERROR", text: trimErr(step + "：" + m)}
}

// smtpOpen 连上邮箱服务器、打好招呼。没开「安全连接」时服务器支持 STARTTLS 就用，plain 为真时不用。
func smtpOpen(c emailConfig, addr string, secure, plain bool) (*smtp.Client, error) {
	dialer := &net.Dialer{Timeout: 10 * time.Second}
	var conn net.Conn
	var err error
	if secure {
		conn, err = tls.DialWithDialer(dialer, "tcp", addr, &tls.Config{ServerName: c.Host})
	} else {
		conn, err = dialer.Dial("tcp", addr)
	}
	if err != nil {
		return nil, mailErr("连不上邮箱服务器", err)
	}
	_ = conn.SetDeadline(time.Now().Add(30 * time.Second))
	cl, err := smtp.NewClient(conn, c.Host)
	if err != nil {
		conn.Close()
		return nil, mailErr("连不上邮箱服务器", err)
	}
	if err := cl.Hello(heloName(conn)); err != nil {
		cl.Close()
		return nil, mailErr("和邮箱服务器打招呼", err)
	}
	if okTLS, _ := cl.Extension("STARTTLS"); okTLS && !secure && !plain {
		if err := cl.StartTLS(&tls.Config{ServerName: c.Host}); err != nil {
			cl.Close()
			// Postfix 装好时用的是自己签的证书。没开「安全连接」、不用登录、服务器就在本机或内网的，按不加密发；
			// 不可信的证书照样不认，要发密码的、在公网上的也不这样发。
			var ce *tls.CertificateVerificationError
			a, _ := conn.RemoteAddr().(*net.TCPAddr)
			if errors.As(err, &ce) && c.AuthUser == "" && a != nil && !isPublicIP(a.IP.String()) {
				return smtpOpen(c, addr, false, true)
			}
			return nil, mailErr("加密连接失败", err)
		}
	}
	return cl, nil
}

// mailOut 发一封邮件，refused 是被拒收的收件人和原因；所有人都被拒收才算失败。
func mailOut(c emailConfig, to []string, subject, text string) (refused string, err error) {
	if c.Host == "" || c.FromAddress == "" || len(to) == 0 {
		return "", &sendErr{code: "EMAIL_NOT_CONFIGURED", text: "邮件未配置"}
	}
	port := c.Port
	if port == 0 {
		port = 587
		if c.Secure {
			port = 465
		}
	}
	secure := c.Secure || port == 465 // 465 只有加密一种用法，忘了开开关时不加密会一直等到超时
	addr := net.JoinHostPort(c.Host, fmt.Sprint(port))
	from := mail.Address{Name: c.FromName, Address: c.FromAddress}
	var msg bytes.Buffer
	fmt.Fprintf(&msg, "From: %s\r\n", from.String())
	// 收件人多、标题长时要折行：一行超过 998 个字符，邮件服务器会从中间断开，把地址弄坏
	fmt.Fprintf(&msg, "To: %s\r\n", strings.Join(to, ",\r\n "))
	if len(c.DefaultCC) > 0 {
		fmt.Fprintf(&msg, "Cc: %s\r\n", strings.Join(c.DefaultCC, ",\r\n "))
	}
	title := mime.BEncoding.Encode("UTF-8", headerSafe.ReplaceAllString(subject, " "))
	fmt.Fprintf(&msg, "Subject: %s\r\n", strings.ReplaceAll(title, "?= =?", "?=\r\n =?"))
	dom := c.FromAddress[strings.LastIndex(c.FromAddress, "@")+1:]
	fmt.Fprintf(&msg, "Message-ID: <%s@%s>\r\n", randHex(16), dom) // 缺了它容易进垃圾箱
	fmt.Fprintf(&msg, "Date: %s\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n", time.Now().Format(time.RFC1123Z))
	msg.WriteString(wrap76(b64(text)))

	cl, err := smtpOpen(c, addr, secure, false)
	if err != nil {
		return "", err
	}
	defer cl.Close()
	if c.AuthUser != "" {
		if err := cl.Auth(smtpAuth(cl, c)); err != nil {
			return "", mailErr("SMTP 认证失败", err)
		}
	}
	if err := cl.Mail(c.FromAddress); err != nil {
		return "", mailErr("发件人 "+c.FromAddress, err)
	}
	var last error
	sent := 0
	for _, r := range slices.Concat(to, c.DefaultCC, c.DefaultBCC) { // 有一个地址失效，不能让其他人也收不到
		if e := cl.Rcpt(r); e != nil {
			last = mailErr("收件人 "+r, e)
			refused += "；" + last.Error()
		} else {
			sent++
		}
	}
	if sent == 0 {
		return "", last
	}
	wc, err := cl.Data()
	if err != nil {
		return "", mailErr("发送内容", err)
	}
	if _, err := wc.Write(msg.Bytes()); err != nil {
		return "", mailErr("发送内容", err)
	}
	if err := wc.Close(); err != nil {
		return "", mailErr("发送内容", err)
	}
	_ = cl.Quit() // 邮件已经被收下，告别时出错（有些邮箱会直接断开）不算失败，不然会重复发
	return strings.TrimPrefix(refused, "；"), nil
}

// heloName 向邮箱服务器自报的名字：用本机地址的规定写法。默认的 localhost 会被严格的服务器拒绝。
func heloName(conn net.Conn) string {
	a, isTCP := conn.LocalAddr().(*net.TCPAddr)
	switch {
	case !isTCP:
		return "[127.0.0.1]"
	case a.IP.To4() != nil:
		return "[" + a.IP.To4().String() + "]"
	}
	return "[IPv6:" + a.IP.String() + "]"
}

// smtpAuth 选服务器支持的登录方式：优先 PLAIN，只支持 LOGIN 的用 LOGIN。
func smtpAuth(cl *smtp.Client, c emailConfig) smtp.Auth {
	_, list := cl.Extension("AUTH")
	if ms := strings.Fields(strings.ToUpper(list)); !slices.Contains(ms, "PLAIN") && slices.Contains(ms, "LOGIN") {
		return &loginAuth{c.AuthUser, c.AuthPass, c.Host}
	}
	return smtp.PlainAuth("", c.AuthUser, c.AuthPass, c.Host)
}

type loginAuth struct{ user, pass, host string }

func (a *loginAuth) Start(si *smtp.ServerInfo) (string, []byte, error) {
	if !si.TLS && si.Name != "localhost" && si.Name != "127.0.0.1" && si.Name != "::1" {
		return "", nil, errors.New("连接没有加密，不能发送密码")
	}
	if si.Name != a.host {
		return "", nil, errors.New("服务器名称不一致")
	}
	return "LOGIN", nil, nil
}

func (a *loginAuth) Next(from []byte, more bool) ([]byte, error) {
	if !more {
		return nil, nil
	}
	if p := strings.ToLower(string(from)); strings.Contains(p, "password") {
		return []byte(a.pass), nil
	} else if strings.Contains(p, "user") {
		return []byte(a.user), nil
	}
	return nil, errors.New("不认识的登录提示")
}

var tplVar = regexp.MustCompile(`\{\{\s*([^{}]+?)\s*\}\}`)

// renderTemplate 把 {{title}} 等占位符换成内容；JSON 模板里的值会转义，表单模板里会 URL 编码。
func renderTemplate(tpl string, vars map[string]string, contentType string) string {
	t := strings.TrimSpace(tpl) // 「{{title}} …」「[告警] {{title}}」是普通文字，不是 JSON
	isJSON := strings.HasPrefix(t, "{") && !strings.HasPrefix(t, "{{") || strings.HasPrefix(t, "[") && json.Valid([]byte(t))
	isForm := strings.Contains(strings.ToLower(contentType), "x-www-form-urlencoded")
	return tplVar.ReplaceAllStringFunc(tpl, func(m string) string {
		k := strings.TrimSpace(tplVar.FindStringSubmatch(m)[1])
		v, okV := vars[k]
		if !okV {
			return m
		}
		switch {
		case isJSON:
			b, _ := json.Marshal(v)
			return string(b[1 : len(b)-1])
		case isForm:
			return url.QueryEscape(v)
		}
		return v
	})
}

func webhookVars(m outMsg) map[string]string {
	return map[string]string{
		"title": m.headline(), "message": m.Body, "content": m.headline() + "\n\n" + m.Body, "time": m.At.In(cst).Format("2006-01-02 15:04:05"),
		"type": m.Type, "server": m.Server, "serverName": m.Server, "status": m.Status, "mount": m.Mount,
		"site.name": m.Site, "site.url": m.SiteURL,
	}
}

func (s *Server) sendWebhook(w webhookConfig, vars map[string]string) (int, error) {
	u, err := url.Parse(w.URL)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return 0, &sendErr{code: "WEBHOOK_NOT_CONFIGURED", text: "Webhook 地址无效"}
	}
	ct := "application/json"
	for k, v := range w.Headers {
		if strings.EqualFold(k, "content-type") {
			ct = v
		}
	}
	body := renderTemplate(w.BodyTemplate, vars, ct)
	method := "POST"
	if w.Method == "PUT" {
		method = "PUT"
	}
	to := time.Duration(w.Timeout) * time.Millisecond
	if to < time.Second || to > 2*time.Minute {
		to = 10 * time.Second
	}
	ctx, cancel := context.WithTimeout(context.Background(), to)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, method, w.URL, strings.NewReader(body))
	if err != nil {
		return 0, &sendErr{code: "WEBHOOK_NOT_CONFIGURED", text: "Webhook 地址无效"}
	}
	req.Header.Set("Content-Type", ct)
	req.Header.Set("User-Agent", "Nodelux-Notify/1.0")
	for k, v := range w.Headers {
		if !strings.EqualFold(k, "content-type") && !strings.ContainsAny(k+v, "\r\n") {
			req.Header.Set(k, v)
		}
	}
	resp, err := notifyClient.Do(req)
	if err != nil {
		if e := classify(err); e.code == "TIMEOUT" {
			return 0, e
		}
		return 0, &sendErr{code: "PROVIDER_ERROR", text: "连接 Webhook 失败"}
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<16))
	if resp.StatusCode >= 300 {
		e := &sendErr{code: "PROVIDER_ERROR", text: fmt.Sprintf("HTTP %d", resp.StatusCode)}
		if resp.StatusCode == http.StatusTooManyRequests {
			sec, _ := strconv.Atoi(resp.Header.Get("Retry-After"))
			e.after = time.Duration(min(max(sec, 5), 300)) * time.Second
		}
		return resp.StatusCode, e
	}
	if e := webhookRefused(u.Hostname(), raw); e != nil {
		return resp.StatusCode, e
	}
	return resp.StatusCode, nil
}

// webhookRefused 钉钉、企业微信、飞书等拒收时也回 HTTP 200，结果写在内容里，要看里面的错误码。
func webhookRefused(host string, raw []byte) *sendErr {
	var m map[string]any
	if json.Unmarshal(raw, &m) != nil {
		return nil
	}
	key, okCode := "", float64(0)
	switch host = strings.ToLower(host); {
	case m["errcode"] != nil: // 钉钉、企业微信
		key = "errcode"
	case strings.HasSuffix(host, "feishu.cn") || strings.HasSuffix(host, "larksuite.com"):
		if key = "code"; m[key] == nil {
			key = "StatusCode"
		}
	case strings.HasSuffix(host, "ftqq.com") || strings.HasSuffix(host, "pushdeer.com"):
		key = "code"
	case strings.HasSuffix(host, "pushplus.plus"):
		key, okCode = "code", 200
	default:
		return nil
	}
	code := fnum(m[key], okCode)
	if code == okCode {
		return nil
	}
	text := ""
	for _, k := range []string{"errmsg", "msg", "message", "StatusMessage", "error"} {
		if t, _ := m[k].(string); t != "" {
			text = "：" + trimErr(t)
			break
		}
	}
	e := &sendErr{code: "PROVIDER_ERROR", text: fmt.Sprintf("对方拒收（%.0f）%s", code, text)}
	switch code {
	case 130101, 660026, 45009, 9499, 11232: // 发得太快
		e.after = time.Minute
	}
	return e
}

// maskURL 列表里只显示地址开头，隐藏密钥部分。
func maskURL(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return "••••"
	}
	p := u.Path
	if len(p) > 12 {
		p = p[:12] + "…"
	}
	out := u.Scheme + "://" + u.Host + p
	if u.RawQuery != "" {
		out += "?••••"
	}
	return out
}

func validEmail(s string) bool {
	a, err := mail.ParseAddress(s)
	return err == nil && a.Address == s
}
