package server

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/mail"
	"net/smtp"
	"net/url"
	"regexp"
	"strings"
	"time"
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

func (s *Server) tgConf() tgConfig {
	var c tgConfig
	_, _ = s.store.GetSetting(keyTG, &c)
	return c
}

func (s *Server) emailConf() emailConfig {
	c := emailConfig{RatePerMin: 60}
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
	Title   string
	Body    string
	Type    string // serverOffline / serverOnline / trafficAlert / test …
	Server  string
	Status  string
	Mount   string // 硬盘告警的挂载点
	At      time.Time
	Site    string
	SiteURL string
}

func (m outMsg) text(sourceDisplay string) string {
	var b strings.Builder
	b.WriteString(m.Title)
	if m.Body != "" {
		b.WriteString("\n\n" + m.Body)
	}
	b.WriteString("\n\n时间：" + m.At.In(cst).Format("2006-01-02 15:04:05"))
	switch sourceDisplay {
	case "none":
	case "name":
		if m.Site != "" {
			b.WriteString("\n来源: " + m.Site)
		}
	default:
		if m.Site != "" && m.SiteURL != "" {
			b.WriteString("\n来源: " + m.Site + " (" + m.SiteURL + ")")
		} else if m.Site != "" {
			b.WriteString("\n来源: " + m.Site)
		}
	}
	return b.String()
}

var cst = time.FixedZone("CST", 8*3600)

// notifyClient 发通知用的 HTTP 客户端：不跟随跳转，避免被引到内网地址。
var notifyClient = &http.Client{Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

type sendErr struct {
	code, text string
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
		return &sendErr{"TIMEOUT", "请求超时"}
	}
	return &sendErr{"PROVIDER_ERROR", trimErr(err.Error())}
}

func trimErr(s string) string {
	if len([]rune(s)) > 200 {
		return string([]rune(s)[:200]) + "…"
	}
	return s
}

func (s *Server) sendTelegram(c tgConfig, chatID, text string) error {
	base := strings.TrimRight(strings.TrimSpace(c.BaseAPIURL), "/")
	if base == "" {
		base = "https://api.telegram.org"
	}
	body, _ := json.Marshal(map[string]any{"chat_id": chatID, "text": text, "disable_web_page_preview": true})
	resp, err := notifyClient.Post(base+"/bot"+c.Token+"/sendMessage", "application/json", bytes.NewReader(body))
	if err != nil {
		// 错误信息里带有完整地址（含 Token），不能原样记录
		if e := classify(err); e.code == "TIMEOUT" {
			return e
		}
		return &sendErr{"PROVIDER_ERROR", "连接 Telegram 失败"}
	}
	defer resp.Body.Close()
	var r struct {
		OK          bool   `json:"ok"`
		Description string `json:"description"`
	}
	_ = json.NewDecoder(io.LimitReader(resp.Body, 1<<16)).Decode(&r)
	if !r.OK {
		msg := r.Description
		if msg == "" {
			msg = fmt.Sprintf("HTTP %d", resp.StatusCode)
		}
		return &sendErr{"PROVIDER_ERROR", "Telegram：" + trimErr(msg)}
	}
	return nil
}

var headerSafe = regexp.MustCompile(`[\r\n]`)

func (s *Server) sendEmail(c emailConfig, to []string, subject, text string) error {
	if c.Host == "" || c.FromAddress == "" || len(to) == 0 {
		return &sendErr{"EMAIL_NOT_CONFIGURED", "邮件未配置"}
	}
	port := c.Port
	if port == 0 {
		port = 587
		if c.Secure {
			port = 465
		}
	}
	addr := net.JoinHostPort(c.Host, fmt.Sprint(port))
	from := mail.Address{Name: c.FromName, Address: c.FromAddress}
	var msg bytes.Buffer
	fmt.Fprintf(&msg, "From: %s\r\n", from.String())
	fmt.Fprintf(&msg, "To: %s\r\n", strings.Join(to, ", "))
	if len(c.DefaultCC) > 0 {
		fmt.Fprintf(&msg, "Cc: %s\r\n", strings.Join(c.DefaultCC, ", "))
	}
	fmt.Fprintf(&msg, "Subject: =?UTF-8?B?%s?=\r\n", b64(headerSafe.ReplaceAllString(subject, " ")))
	fmt.Fprintf(&msg, "Date: %s\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n", time.Now().Format(time.RFC1123Z))
	msg.WriteString(wrap76(b64(text)))

	dialer := &net.Dialer{Timeout: 10 * time.Second}
	var conn net.Conn
	var err error
	if c.Secure {
		conn, err = tls.DialWithDialer(dialer, "tcp", addr, &tls.Config{ServerName: c.Host})
	} else {
		conn, err = dialer.Dial("tcp", addr)
	}
	if err != nil {
		return classify(err)
	}
	_ = conn.SetDeadline(time.Now().Add(30 * time.Second))
	cl, err := smtp.NewClient(conn, c.Host)
	if err != nil {
		conn.Close()
		return classify(err)
	}
	defer cl.Close()
	if !c.Secure {
		if okTLS, _ := cl.Extension("STARTTLS"); okTLS {
			if err := cl.StartTLS(&tls.Config{ServerName: c.Host}); err != nil {
				return classify(err)
			}
		}
	}
	if c.AuthUser != "" {
		if err := cl.Auth(smtp.PlainAuth("", c.AuthUser, c.AuthPass, c.Host)); err != nil {
			return &sendErr{"PROVIDER_ERROR", "SMTP 认证失败"}
		}
	}
	if err := cl.Mail(c.FromAddress); err != nil {
		return classify(err)
	}
	for _, r := range append(append(append([]string{}, to...), c.DefaultCC...), c.DefaultBCC...) {
		if err := cl.Rcpt(r); err != nil {
			return classify(err)
		}
	}
	wc, err := cl.Data()
	if err != nil {
		return classify(err)
	}
	if _, err := wc.Write(msg.Bytes()); err != nil {
		return classify(err)
	}
	if err := wc.Close(); err != nil {
		return classify(err)
	}
	return cl.Quit()
}

var tplVar = regexp.MustCompile(`\{\{\s*([^{}]+?)\s*\}\}`)

// renderTemplate 把 {{title}} 等占位符换成内容；JSON 模板里的值会转义，表单模板里会 URL 编码。
func renderTemplate(tpl string, vars map[string]string, contentType string) string {
	isJSON := strings.HasPrefix(strings.TrimSpace(tpl), "{") || strings.HasPrefix(strings.TrimSpace(tpl), "[")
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
		"title": m.Title, "message": m.Body, "content": m.Title + "\n\n" + m.Body, "time": m.At.In(cst).Format("2006-01-02 15:04:05"),
		"type": m.Type, "server": m.Server, "serverName": m.Server, "status": m.Status, "mount": m.Mount,
		"site.name": m.Site, "site.url": m.SiteURL,
	}
}

func (s *Server) sendWebhook(w webhookConfig, vars map[string]string) (int, error) {
	u, err := url.Parse(w.URL)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return 0, &sendErr{"WEBHOOK_NOT_CONFIGURED", "Webhook 地址无效"}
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
		return 0, &sendErr{"WEBHOOK_NOT_CONFIGURED", "Webhook 地址无效"}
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
		return 0, &sendErr{"PROVIDER_ERROR", "连接 Webhook 失败"}
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 1<<16))
	if resp.StatusCode >= 300 {
		return resp.StatusCode, &sendErr{"PROVIDER_ERROR", fmt.Sprintf("HTTP %d", resp.StatusCode)}
	}
	return resp.StatusCode, nil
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
