package server

// 被动模式：探针在节点上监听端口（默认 9999），面板定时去连。
//   - 节点设置存在 data.api：mode=true 主动 / false 被动，port 端口，host 可选的连接地址（留空用节点 IP）。
//   - 连接握手：先取探针的一次性随机数，再用通信密钥签名（protocol.PassiveAuth），密钥不在网络上传输。
//   - 连上后的会话和主动模式完全相同（agentSession），监控、诊断、升级都照常。
//   - 后台切换模式：探针在线时立即通知它改配置并重启；不在线时等它下次连上再补发。

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"

	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

const settingPassiveListen = "agents.passive_listen" // sid → 探针实际在监听的端口（最近一次被动连上时记录）

type effState struct {
	mode string // active / passive / switching
	port int
	conn *agentConn
	at   time.Time // 进入 switching 的时间
	prev string    // 切换前的实际模式
}

var (
	effMu    sync.Mutex
	effModes = map[string]effState{}
	featMu   sync.Mutex
	feats    = map[string][]string{}
	dialMu   sync.Mutex
	dialing  = map[string]bool{}
	dialNext = map[string]time.Time{}
	dialWait = map[string]time.Duration{}
)

func apiData(v *store.Server) map[string]any {
	var d map[string]any
	_ = json.Unmarshal(v.Data, &d)
	if a, ok := d["api"].(map[string]any); ok {
		return a
	}
	return map[string]any{}
}

// apiInfo 期望的通信模式：passive、端口、连接地址
func apiInfo(v *store.Server) (passive bool, port int, host string) {
	a := apiData(v)
	passive = a["mode"] == false
	port = 9999
	switch p := a["port"].(type) {
	case float64:
		port = int(p)
	case string:
		if n, err := strconv.Atoi(strings.TrimSpace(p)); err == nil {
			port = n
		}
	}
	if port < 1 || port > 65535 {
		port = 9999
	}
	host, _ = a["host"].(string)
	host = strings.TrimSpace(host)
	if host == "" {
		host = v.Host
	}
	if host == "" {
		host = v.IPv6
	}
	return
}

// setAPIMode 改写 data.api 里的模式和端口（port<=0 不改端口）
func setAPIMode(v *store.Server, active bool, port int) {
	var d map[string]any
	_ = json.Unmarshal(v.Data, &d)
	if d == nil {
		d = map[string]any{}
	}
	a, _ := d["api"].(map[string]any)
	if a == nil {
		a = map[string]any{}
	}
	a["mode"] = active
	if port > 0 {
		a["port"] = port
	}
	d["api"] = a
	v.Data, _ = json.Marshal(d)
}

func (s *Server) setEffMode(sid, mode string, port int) {
	effMu.Lock()
	effModes[sid] = effState{mode: mode, port: port, conn: s.agent(sid)}
	effMu.Unlock()
	if mode != "passive" {
		port = 0
	}
	s.setPassiveListen(sid, port)
}

var passiveListenMu sync.Mutex

// setPassiveListen 记下探针实际监听的端口；0 = 去掉（改成主动、节点已删除）。
func (s *Server) setPassiveListen(sid string, port int) {
	passiveListenMu.Lock()
	defer passiveListenMu.Unlock()
	m := s.passiveListen()
	if m[sid] == port {
		return
	}
	if m[sid] = port; port == 0 {
		delete(m, sid)
	}
	_ = s.store.SetSetting(settingPassiveListen, m)
}

func (s *Server) clearEffMode(sid string, ac *agentConn) {
	effMu.Lock()
	if e, ok := effModes[sid]; ok && e.conn == ac {
		delete(effModes, sid)
	}
	effMu.Unlock()
}

// effMode 当前实际的通信模式（不在线返回 ""）
func effMode(sid string) (string, int) {
	effMu.Lock()
	defer effMu.Unlock()
	e := effModes[sid]
	return e.mode, e.port
}

func (s *Server) passiveListen() map[string]int {
	m := map[string]int{}
	_, _ = s.store.GetSetting(settingPassiveListen, &m)
	return m
}

func (s *Server) setAgentFeatures(sid string, f []string) {
	featMu.Lock()
	feats[sid] = f
	featMu.Unlock()
}

// agentSupportsPassive 探针版本是否支持被动模式（看在线时上报的能力，离线看保存的主机信息）
func (s *Server) agentSupportsPassive(v *store.Server) bool {
	featMu.Lock()
	f, ok := feats[v.SID]
	featMu.Unlock()
	if !ok {
		var hi struct {
			Features []string `json:"features"`
		}
		_ = json.Unmarshal(v.HostInfo, &hi)
		f = hi.Features
	}
	return slices.Contains(f, protocol.FeaturePassive)
}

// syncMode 期望模式和实际模式不一致时，通知在线的探针切换
func (s *Server) syncMode(sid string) {
	defer guard(s.log, "切换通信模式")
	v, err := s.store.Server(sid)
	if err != nil {
		return
	}
	ac := s.agent(sid)
	if ac == nil || !s.agentSupportsPassive(v) {
		return
	}
	want, port, _ := apiInfo(v)
	mode, cur := effMode(sid)
	var msg protocol.ModeSwitch
	switch {
	case mode == "switching" && time.Since(switchAt(sid)) < time.Minute: // 已通知过，等探针重启
		return
	case want && (mode != "passive" || cur != port):
		// 被动模式要在节点上开端口：面板不远程打开（新探针也会拒绝），等用户在节点上运行 sudo nlxa mode passive <端口>
		return
	case !want && (mode == "passive" || mode == "switching"):
		msg = protocol.ModeSwitch{Mode: "active"}
	default:
		return
	}
	effMu.Lock()
	e := effModes[sid]
	if e.mode != "switching" {
		e.prev = e.mode
	}
	e.mode, e.at = "switching", time.Now()
	effModes[sid] = e
	effMu.Unlock()
	if err := ac.Send("mode", msg); err != nil {
		s.log.Warn("通知探针切换模式失败", "sid", sid, "err", err)
		return
	}
	s.log.Info("通知探针切换通信模式", "sid", sid, "mode", msg.Mode, "port", msg.Port)
	dialMu.Lock()
	delete(dialNext, sid) // 切到被动后尽快去连
	dialWait[sid] = 0
	dialMu.Unlock()
}

var passiveHTTP = &http.Client{Timeout: 8 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

// passiveDial 连一次被动探针；连上后阻塞到会话结束
func (s *Server) passiveDial(ctx context.Context, v *store.Server, host string, port int) error {
	base := "http://" + net.JoinHostPort(strings.Trim(host, "[]"), strconv.Itoa(port))
	cctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(cctx, http.MethodGet, base+"/nodelux/challenge", nil)
	if err != nil {
		return fmt.Errorf("节点地址不正确：只填 IP 或域名，不要带 http:// 和路径")
	}
	resp, err := passiveHTTP.Do(req)
	if err != nil {
		return fmt.Errorf("连接 %s 失败，检查端口有没有放行、节点上是不是已经切到被动模式", net.JoinHostPort(strings.Trim(host, "[]"), strconv.Itoa(port)))
	}
	var ch struct {
		Nonce string `json:"nonce"`
	}
	_ = json.NewDecoder(io.LimitReader(resp.Body, 4096)).Decode(&ch)
	resp.Body.Close()
	if len(ch.Nonce) != 32 {
		return fmt.Errorf("对方不是 Nodelux 探针或版本过旧（HTTP %d）", resp.StatusCode)
	}
	h := http.Header{}
	h.Set("X-Nodelux-Nonce", ch.Nonce)
	h.Set("X-Nodelux-Auth", protocol.PassiveAuth(v.APIKey, ch.Nonce))
	c, _, err := websocket.Dial(cctx, "ws"+strings.TrimPrefix(base, "http")+"/nodelux/ws", &websocket.DialOptions{HTTPHeader: h, HTTPClient: passiveHTTP})
	if err != nil {
		return fmt.Errorf("握手失败（通信密钥不一致？）")
	}
	cancel()
	s.agentSession(ctx, c, v, host, "", "passive", port)
	return nil
}

// RunPassive 后台定时连所有被动节点（每 5 秒检查一次，失败退避到最多 1 分钟）
func (s *Server) RunPassive(ctx context.Context) {
	t := time.NewTicker(5 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		servers, _ := s.store.Servers()
		listen := s.passiveListen()
		now := time.Now()
		for _, v := range servers {
			want, port, host := apiInfo(v)
			if s.agent(v.SID) != nil { // 在线：期望模式和实际不一致就（重新）通知
				if m, p := effMode(v.SID); m == "switching" || (m == "passive") != want || (want && p != port) {
					go s.syncMode(v.SID)
				}
				continue
			}
			if (!want && listen[v.SID] == 0) || v.Status == 0 || v.APIKey == "" || host == "" || s.agent(v.SID) != nil {
				continue
			}
			ports := []int{}
			if want {
				ports = append(ports, port)
			}
			if p := listen[v.SID]; p > 0 && !slices.Contains(ports, p) {
				ports = append(ports, p) // 探针可能还在旧端口上（改端口时它不在线）
			}
			dialMu.Lock()
			if dialing[v.SID] || now.Before(dialNext[v.SID]) {
				dialMu.Unlock()
				continue
			}
			dialing[v.SID] = true
			dialMu.Unlock()
			go func(v *store.Server) {
				last := errors.New("连接时内部出错，详情见系统日志")
				func() {
					defer guard(s.log, "连接被动节点")
					for _, p := range ports {
						if last = s.passiveDial(ctx, v, host, p); last == nil {
							break
						}
					}
				}()
				dialMu.Lock()
				dialing[v.SID] = false
				if last != nil {
					w := min(max(dialWait[v.SID]*2, 5*time.Second), time.Minute)
					dialWait[v.SID], dialNext[v.SID] = w, time.Now().Add(w)
					s.passiveErr(v.SID, last.Error())
				} else {
					dialWait[v.SID], dialNext[v.SID] = 0, time.Time{}
					s.passiveErr(v.SID, "")
				}
				dialMu.Unlock()
			}(v)
		}
	}
}

var (
	pErrMu sync.Mutex
	pErrs  = map[string]string{}
)

func (s *Server) passiveErr(sid, e string) {
	pErrMu.Lock()
	if e == "" {
		delete(pErrs, sid)
	} else {
		pErrs[sid] = e
	}
	pErrMu.Unlock()
}

func passiveLastErr(sid string) string {
	pErrMu.Lock()
	defer pErrMu.Unlock()
	return pErrs[sid]
}

// hasNlxa 节点上有没有 nlxa 命令：只有 Linux 会装。用普通账号装的也没有，面板看不出来，提示里另外写。
func hasNlxa(v *store.Server) bool {
	o := nodeOS(v)
	return o == "" || o == "linux"
}

// passiveWhy 被动节点为什么连不上；主动模式、停用的、已经连着的返回空。
func (s *Server) passiveWhy(v *store.Server) string {
	passive, _, host := apiInfo(v)
	switch {
	case !passive || v.Status == 0 || s.agent(v.SID) != nil:
		return ""
	case host == "":
		return "节点没有 IP 地址，面板不知道去哪里连：请填主机地址或被动自定义 API 地址"
	}
	return passiveLastErr(v.SID)
}

// appView 节点实际在用的通信模式和端口，连着的时候才知道。applied = 和设置一样，pending = 还没按设置切过来。
func (s *Server) appView(v *store.Server) map[string]any {
	want, port, _ := apiInfo(v)
	effMu.Lock()
	e := effModes[v.SID]
	effMu.Unlock()
	st, mode := "pending", e.mode
	switch {
	case mode == "switching": // 探针还没按新模式重连：显示原来的模式
		mode = e.prev
	case mode == "active" && !want, mode == "passive" && want && e.port == port:
		st = "applied"
	}
	return map[string]any{"status": st, "effectiveMode": nilIfEmpty(mode), "observed": map[string]any{"apiPort": e.port}}
}

// modeView 后台显示用
func (s *Server) modeView(v *store.Server) (desired, effective string, port int) {
	want, port, _ := apiInfo(v)
	desired = "active"
	if want {
		desired = "passive"
	}
	effMu.Lock()
	e := effModes[v.SID]
	effMu.Unlock()
	effective = e.mode
	if effective == "switching" { // 探针还没按新模式重连：显示原来的模式
		effective = e.prev
	}
	if effective == "" {
		effective = desired
	}
	return
}

func isPassive(v *store.Server) bool {
	p, _, _ := apiInfo(v)
	return p
}

func modeName(v *store.Server) string {
	if isPassive(v) {
		return "被动"
	}
	return "主动"
}

// modeBlocked 不能切换时返回原因
func (s *Server) modeBlocked(v *store.Server, cur, passive bool) string {
	if passive == cur {
		return ""
	}
	if passive {
		if _, _, host := apiInfo(v); host == "" {
			return "节点还没有 IP 地址，面板不知道去哪里连探针：请先填写节点 IP 或 Agent API 地址"
		}
	}
	if s.agent(v.SID) != nil && !s.agentSupportsPassive(v) {
		return "探针版本过旧，不支持切换通信模式：请先升级 Agent 到 " + protocol.Version + " 或以上"
	}
	return ""
}

// modeArgs 安装脚本的模式参数（和前端生成的命令一致）
func modeArgs(v *store.Server) string {
	if p, port, _ := apiInfo(v); p {
		return " 'passive' '" + strconv.Itoa(port) + "'"
	}
	return " 'active-report'"
}

func switchAt(sid string) time.Time {
	effMu.Lock()
	defer effMu.Unlock()
	return effModes[sid].at
}
