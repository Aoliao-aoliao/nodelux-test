package server

// Telegram 一键确认登录：两步验证发到 Telegram 的消息带「✅ 是我」「❌ 不是我」按钮。
//   - 点「是我」后，登录页（每 2 秒查一次 /verify-2fa/status）自动进入后台；点「不是我」本次登录作废。
//   - 只接受通知设置里配置的 Chat ID 发来的点击；按钮只对这一次登录有效（随机编号），5 分钟过期。
//   - 面板只在有登录等待确认时，临时用 getUpdates 向 Telegram 拉取按钮点击（最多 5 分钟），
//     不需要公网域名 / Webhook。机器人如果设置了 Webhook，getUpdates 会失败，这时仍可输入验证码登录。

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

var (
	tgPollMu      sync.Mutex
	tgPollRunning bool
	tgPollOffset  int64
	tgPollClient  = &http.Client{Timeout: 40 * time.Second}
)

type tgMsgRef struct {
	chat string
	id   int64
}

// tgCall 调用 Telegram Bot API，返回 result 字段
func (s *Server) tgCall(c tgConfig, method string, body any, timeout time.Duration) (json.RawMessage, error) {
	base := strings.TrimRight(strings.TrimSpace(c.BaseAPIURL), "/")
	if base == "" {
		base = "https://api.telegram.org"
	}
	b, _ := json.Marshal(body)
	cl := notifyClient
	if timeout > 0 {
		cl = &http.Client{Timeout: timeout}
	}
	resp, err := cl.Post(base+"/bot"+c.Token+"/"+method, "application/json", bytes.NewReader(b))
	if err != nil {
		return nil, errors.New("连接 Telegram 失败") // 错误里带 Token，不能原样返回
	}
	defer resp.Body.Close()
	var r struct {
		OK          bool            `json:"ok"`
		Result      json.RawMessage `json:"result"`
		Description string          `json:"description"`
		ErrorCode   int             `json:"error_code"`
	}
	_ = json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&r)
	if !r.OK {
		if r.Description == "" {
			r.Description = fmt.Sprintf("HTTP %d", resp.StatusCode)
		}
		return nil, fmt.Errorf("Telegram：%s", trimErr(r.Description))
	}
	return r.Result, nil
}

// sendLoginTelegram 发带按钮的登录确认消息；返回是否至少发出一条
func (s *Server) sendLoginTelegram(p *pending2FA, code string) bool {
	if !s.tgPrivateReady() {
		return false
	}
	c := s.tgConf()
	nonce := randHex(12)
	s.tfMu.Lock()
	p.tgNonce, p.tgState, p.tgMsgs = nonce, "", nil
	ip, ua := p.ip, p.ua
	s.tfMu.Unlock()
	s.tgPollSync(c)
	site, _ := s.site2()
	if ua == "" {
		ua = "未知"
	}
	text := "🔐 " + site + " 后台登录确认\n\n" +
		"IP：" + ip + "\n浏览器：" + cutUTF8(ua, 90) + "\n时间：" + time.Now().In(cst).Format("2006-01-02 15:04:05") + "（北京时间）\n\n" +
		"是你本人在登录吗？点「是我」直接登录，或在登录页输入验证码：" + code + "（5 分钟内有效）。\n" +
		"不是你本人请点「不是我」，并尽快修改后台密码。"
	refs, _ := s.tgAsk(c, text, nonce)
	if len(refs) == 0 {
		return false
	}
	s.tfMu.Lock()
	p.tgMsgs = refs
	s.tfMu.Unlock()
	s.tgPollEnsure()
	return true
}

// tgAsk 把带「是我 / 不是我」按钮的消息发给每个私聊；群和频道里谁都能看到验证码、点按钮，不发。
func (s *Server) tgAsk(c tgConfig, text, nonce string) (refs []tgMsgRef, last error) {
	kb := map[string]any{"inline_keyboard": [][]map[string]string{{
		{"text": "✅ 是我", "callback_data": "nlx2fa:ok:" + nonce}, {"text": "❌ 不是我", "callback_data": "nlx2fa:no:" + nonce}}}}
	for _, id := range privateChats(c.ChatIDs) {
		res, err := s.tgCall(c, "sendMessage", map[string]any{"chat_id": id, "text": text, "disable_web_page_preview": true, "reply_markup": kb}, 0)
		if err != nil {
			last = err
			continue
		}
		var m struct {
			MessageID int64 `json:"message_id"`
		}
		_ = json.Unmarshal(res, &m)
		refs = append(refs, tgMsgRef{id, m.MessageID})
	}
	return refs, last
}

// tgPollSync 第一次拉取前跳过以前积压的点击，避免旧按钮被误处理
func (s *Server) tgPollSync(c tgConfig) {
	tgPollMu.Lock()
	running := tgPollRunning
	tgPollMu.Unlock()
	if running {
		return
	}
	res, err := s.tgCall(c, "getUpdates", map[string]any{"offset": -1, "timeout": 0, "allowed_updates": []string{"callback_query"}}, 8*time.Second)
	if err != nil {
		return
	}
	var ups []struct {
		UpdateID int64 `json:"update_id"`
	}
	if json.Unmarshal(res, &ups) == nil && len(ups) > 0 {
		tgPollMu.Lock()
		tgPollOffset = ups[len(ups)-1].UpdateID + 1
		tgPollMu.Unlock()
	}
}

// tgWaiting 是否还有登录（或「开启 Telegram 确认」）在等 Telegram 里点按钮
func (s *Server) tgWaiting() bool {
	now := time.Now()
	chanEnableMu.Lock()
	p := chanEnables["telegram"]
	enabling := p != nil && p.nonce != "" && p.state == "" && now.Before(p.exp)
	chanEnableMu.Unlock()
	if enabling {
		return true
	}
	s.tfMu.Lock()
	defer s.tfMu.Unlock()
	for _, p := range s.tfPending {
		if p.tgNonce != "" && p.tgState == "" && now.Before(p.expires) {
			return true
		}
	}
	return false
}

func (s *Server) tgPollEnsure() {
	tgPollMu.Lock()
	if tgPollRunning {
		tgPollMu.Unlock()
		return
	}
	tgPollRunning = true
	tgPollMu.Unlock()
	go func() {
		defer func() {
			tgPollMu.Lock()
			tgPollRunning = false
			tgPollMu.Unlock()
			if s.tgWaiting() { // 正要停的时候又来了一次登录
				s.tgPollEnsure()
			}
		}()
		warned := false
		for s.tgWaiting() { // 每次确认 5 分钟过期，都过期了就停
			c := s.tgConf()
			tgPollMu.Lock()
			off := tgPollOffset
			tgPollMu.Unlock()
			t0 := time.Now()
			res, err := s.tgCall(c, "getUpdates", map[string]any{"offset": off, "timeout": 20, "allowed_updates": []string{"callback_query", "message"}}, 35*time.Second)
			if err != nil {
				if !warned {
					s.log.Warn("Telegram 一键确认：拉取按钮点击失败（机器人可能设置了 Webhook），仍可用验证码登录", "err", err)
					warned = true
				}
				time.Sleep(5 * time.Second)
				continue
			}
			var ups []tgUpdate
			_ = json.Unmarshal(res, &ups)
			for _, u := range ups {
				tgPollMu.Lock()
				if u.UpdateID >= tgPollOffset {
					tgPollOffset = u.UpdateID + 1
				}
				tgPollMu.Unlock()
				if u.Callback != nil {
					s.tgHandleCallback(c, u.Callback)
				}
			}
			if time.Since(t0) < time.Second { // 接口立即返回时别空转
				time.Sleep(time.Second)
			}
		}
	}()
}

type tgUpdate struct {
	UpdateID int64       `json:"update_id"`
	Callback *tgCallback `json:"callback_query"`
}

type tgCallback struct {
	ID   string `json:"id"`
	Data string `json:"data"`
	From struct {
		ID int64 `json:"id"`
	} `json:"from"`
	Message *struct {
		MessageID int64  `json:"message_id"`
		Text      string `json:"text"`
		Chat      struct {
			ID int64 `json:"id"`
		} `json:"chat"`
	} `json:"message"`
}

func (s *Server) tgHandleCallback(c tgConfig, cb *tgCallback) {
	answer := func(t string) {
		_, _ = s.tgCall(c, "answerCallbackQuery", map[string]any{"callback_query_id": cb.ID, "text": t}, 0)
	}
	parts := strings.Split(cb.Data, ":")
	if len(parts) != 3 || parts[0] != "nlx2fa" || (parts[1] != "ok" && parts[1] != "no") || cb.Message == nil {
		return
	}
	chat := strconv.FormatInt(cb.Message.Chat.ID, 10)
	if !slices.Contains(privateChats(c.ChatIDs), chat) || cb.From.ID != cb.Message.Chat.ID { // 只认私聊里本人点的
		answer("这个聊天没有权限确认登录")
		return
	}
	now := time.Now()
	stamp := now.In(cst).Format("15:04:05")
	edit := func(result string) {
		_, _ = s.tgCall(c, "editMessageText", map[string]any{"chat_id": cb.Message.Chat.ID, "message_id": cb.Message.MessageID,
			"text": cutUTF8(cb.Message.Text, 3500) + "\n\n" + result, "reply_markup": map[string]any{"inline_keyboard": []any{}}}, 0)
	}
	chanEnableMu.Lock()
	if p := chanEnables["telegram"]; p != nil && p.nonce != "" && p.nonce == parts[2] && p.state == "" && now.Before(p.exp) { // 正在开启 Telegram 确认
		p.state = parts[1]
		chanEnableMu.Unlock()
		if parts[1] == "ok" {
			answer("已确认，后台会自动完成开启")
			edit("✅ 已确认开启（" + stamp + "）")
		} else {
			answer("已取消开启")
			edit("❌ 已取消开启（" + stamp + "）。如果不是你本人操作，请尽快修改后台密码。")
		}
		return
	}
	chanEnableMu.Unlock()
	s.tfMu.Lock()
	var hit *pending2FA
	for _, p := range s.tfPending {
		if p.tgNonce != "" && p.tgNonce == parts[2] {
			hit = p
		}
	}
	state := ""
	ip := ""
	if hit != nil && hit.tgState == "" && now.Before(hit.expires) {
		hit.tgState = map[string]string{"ok": "approved", "no": "denied"}[parts[1]]
		state, ip = hit.tgState, hit.ip
	}
	s.tfMu.Unlock()
	result := ""
	switch state {
	case "approved":
		s.audit(nil, "telegram_login_confirm", map[string]any{"ip": ip})
		answer("已确认，登录页会自动进入后台")
		result = "✅ 已确认登录（" + stamp + "）"
	case "denied":
		s.audit(nil, "telegram_login_denied", map[string]any{"ip": ip})
		answer("已拒绝本次登录")
		result = "❌ 已拒绝本次登录（" + stamp + "）。如果不是你本人操作，请尽快修改后台密码。"
	default:
		answer("这个确认已过期或已处理")
		result = "⌛ 已过期或已处理"
	}
	edit(result)
}

// tgConfirmHTML 经典登录页：需要两步验证且开了 Telegram 时，等待 Telegram 里的「是我」并自动进入后台
func (s *Server) tgConfirmHTML() string {
	a, err := s.adminAuth()
	if err != nil || a == nil || !a.TGEnabled {
		return ""
	}
	return `<script>document.addEventListener("DOMContentLoaded",function(){var o=window.postjson;if(typeof o!=="function")return;
var t=null,tok="",rem=false;function say(m,k){if(typeof notice==="function")notice(m,k)}
function stop(){if(t){clearInterval(t);t=null}}
function poll(){o("/verify-2fa/status",{tempToken:tok,rememberDevice:rem}).then(function(r){var d=(r&&r.data)||{};
 if(r&&r.status&&d.accessToken){stop();say("已在 Telegram 确认，正在进入后台","success");
  var q=new URLSearchParams(location.search).get("redirect")||"";location.href=(/^\/(?![\/\\])[^\x00-\x1f]*$/.test(q))?q:"/admin/dashboard"}
 else if(d.state==="denied"||d.state==="expired"){stop();say(d.state==="denied"?"已在 Telegram 中拒绝本次登录":"登录确认已过期，请重新登录","error")}
}).catch(function(){})}
window.postjson=async function(u,b){var r=await o.apply(this,arguments);try{
 if(u==="/login"&&r&&r.status&&r.data&&r.data.requireTwoFactor&&r.data.tempToken&&(r.data.methods||[]).indexOf("telegram")>=0){stop();tok=r.data.tempToken;rem=!!(b&&b.rememberDevice);t=setInterval(poll,2000)}
 if(u==="/verify-2fa"&&r&&r.status)stop()}catch(e){}return r};
var cb=document.getElementById("cancelTwoFactor");if(cb)cb.addEventListener("click",stop)});</script>`
}

// verify2FAStatus 登录页轮询：Telegram 里点了「是我」就完成登录
func (s *Server) verify2FAStatus(w http.ResponseWriter, r *http.Request) {
	var b struct {
		TempToken      string `json:"tempToken"`
		RememberDevice bool   `json:"rememberDevice"`
	}
	_ = readJSON(r, &b)
	s.tfMu.Lock()
	p := s.tfPending[b.TempToken]
	if p == nil || time.Now().After(p.expires) {
		s.tfMu.Unlock()
		legacyOK(w, map[string]any{"state": "expired"})
		return
	}
	st := p.tgState
	chans := map[string]any{"state": "pending"} // 各渠道的验证码发出去没有
	for _, ch := range []string{"telegram", "email"} {
		c := map[string]any{"sent": p.sendState[ch] == "sent"}
		if p.sendState[ch] == "send_failed" {
			c["error"] = "send_failed"
		}
		chans[ch] = c
	}
	if st != "" {
		delete(s.tfPending, b.TempToken) // 只能用一次
	}
	s.tfMu.Unlock()
	switch st {
	case "denied":
		legacyOK(w, map[string]any{"state": "denied"})
	case "approved":
		s.loginLimit.reset(clientIP(r))
		if err := s.startSession(w, r, p.remember); err != nil {
			legacyFail(w, 500, "INTERNAL", "创建会话失败")
			return
		}
		if p.remember {
			s.authMu.Lock()
			s.rememberBrowser(w, r)
			s.authMu.Unlock()
		}
		s.audit(r, "login", map[string]any{"method": "telegram_confirm"})
		legacyOK(w, map[string]any{"accessToken": "cookie", "forceChangePassword": p.forceChange})
	default:
		legacyOK(w, chans)
	}
}
