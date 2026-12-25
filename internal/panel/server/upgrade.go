package server

// 探针升级：在线下发（探针 0.3.0 起支持）、不通时经 SSH 重新安装、连上时自动升级。

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"nodelux/internal/panel/store"
	"nodelux/internal/protocol"
)

// cmpVer 比较 x.y.z，无法解析的当成最小。
func cmpVer(a, b string) int {
	pa, pb := verParts(a), verParts(b)
	for i := 0; i < 3; i++ {
		if pa[i] != pb[i] {
			if pa[i] < pb[i] {
				return -1
			}
			return 1
		}
	}
	return 0
}

func verParts(v string) [3]int {
	var out [3]int
	v = strings.TrimPrefix(strings.TrimSpace(v), "v")
	for i, p := range strings.SplitN(v, ".", 3) {
		n, err := strconv.Atoi(strings.SplitN(p, "-", 2)[0])
		if err != nil {
			return [3]int{-1, -1, -1}
		}
		out[i] = n
	}
	return out
}

type binHash struct {
	mod  time.Time
	size int64
	sum  string
}

var (
	binMu    sync.Mutex
	binCache = map[string]binHash{}
	upMu     sync.Mutex
	upWait   = map[string]chan protocol.UpgradeResult{}
	upLast   = map[string]time.Time{} // 自动升级：同一节点 30 分钟内只试一次
	upQueued = map[string]bool{}      // 正在排队或正在自动升级的节点
	upAuto   = map[string]autoUp{}    // 最近一次自动升级的结果；面板重启后节点连上会再试，不用存
	upSlot   = make(chan struct{}, 2) // 自动升级同时最多 2 台：面板更新后节点会一起连上来，一起下载会把带宽占满，全部超时
)

type autoUp struct {
	at       time.Time
	from, to string
	err      string // 空 = 成功
}

// agentBin 面板自带的探针文件和 SHA256。
func (s *Server) agentBin(goos, arch string) (string, string, error) {
	name := "nodelux-agent-" + goos + "-" + arch
	if goos == "windows" {
		name += ".exe"
	}
	if !agentFileRe.MatchString(name) {
		return "", "", errors.New("不支持的系统或架构：" + goos + "/" + arch)
	}
	p := filepath.Join(s.cfg.DataDir, "agents", name)
	st, err := os.Stat(p)
	if err != nil {
		return "", "", errors.New("面板上没有 " + name + " 安装包")
	}
	binMu.Lock()
	defer binMu.Unlock()
	if c, okC := binCache[name]; okC && c.mod.Equal(st.ModTime()) && c.size == st.Size() {
		return name, c.sum, nil
	}
	f, err := os.Open(p)
	if err != nil {
		return "", "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", "", err
	}
	sum := hex.EncodeToString(h.Sum(nil))
	binCache[name] = binHash{st.ModTime(), st.Size(), sum}
	return name, sum, nil
}

func hostOSArch(v *store.Server) (string, string) {
	var hi struct{ OS, Arch string }
	_ = json.Unmarshal(v.HostInfo, &hi)
	return hi.OS, hi.Arch
}

// canOnlineUpgrade 探针连上时报告了 upgrade 能力（0.2.x 的旧探针没有）。
func canOnlineUpgrade(v *store.Server) bool { return hasFeature(v, protocol.FeatureUpgrade) }

// hasFeature 探针连上时报告的能力。
func hasFeature(v *store.Server, f string) bool {
	var hi struct{ Features []string }
	_ = json.Unmarshal(v.HostInfo, &hi)
	return slices.Contains(hi.Features, f)
}

// winNeedsReinstall 0.3.5 之前安装的 Windows 探针：在线升级能换掉程序，但旧的计划任务不会把它重新拉起，会一直离线。
func winNeedsReinstall(v *store.Server) bool {
	goos, _ := hostOSArch(v)
	return goos == "windows" && cmpVer(v.AgentVersion, "0.3.5") < 0
}

const winReinstallMsg = "这个 Windows 探针版本较旧，在线升级后不会自动重新运行。请在编辑页复制安装命令，到那台 Windows 上重新运行一次，以后就能在线升级"

// pushUpgrade 给在线探针下发升级；wait>0 时等待结果。
func (s *Server) pushUpgrade(v *store.Server, wait time.Duration) (protocol.UpgradeResult, error) {
	a := s.agent(v.SID)
	if a == nil {
		return protocol.UpgradeResult{}, errors.New("节点不在线")
	}
	if !canOnlineUpgrade(v) {
		return protocol.UpgradeResult{}, errors.New("探针 v" + v.AgentVersion + " 不支持在线升级")
	}
	if winNeedsReinstall(v) {
		return protocol.UpgradeResult{}, errors.New(winReinstallMsg)
	}
	goos, arch := hostOSArch(v)
	file, sum, err := s.agentBin(goos, arch)
	if err != nil {
		return protocol.UpgradeResult{}, err
	}
	req := protocol.Upgrade{ReqID: randHex(8), Version: protocol.Version, File: file, SHA256: sum}
	ch := make(chan protocol.UpgradeResult, 1)
	upMu.Lock()
	upWait[req.ReqID] = ch
	upMu.Unlock()
	defer func() { upMu.Lock(); delete(upWait, req.ReqID); upMu.Unlock() }()
	if err := a.Send("upgrade", req); err != nil {
		return protocol.UpgradeResult{}, errors.New("下发失败：" + err.Error())
	}
	if wait <= 0 {
		return protocol.UpgradeResult{ReqID: req.ReqID, From: v.AgentVersion, To: req.Version}, nil
	}
	select {
	case res := <-ch:
		if !res.OK {
			return res, errors.New(res.Error)
		}
		return res, nil
	case <-time.After(wait):
		return protocol.UpgradeResult{}, context.DeadlineExceeded
	}
}

func (s *Server) upgradeResult(sid string, raw json.RawMessage) {
	var res protocol.UpgradeResult
	if json.Unmarshal(raw, &res) != nil {
		return
	}
	res.From, res.To, res.Error = cutUTF8(res.From, 64), cutUTF8(res.To, 64), cutUTF8(res.Error, 1000) // 日志会留在内存里，不能多长都收
	s.log.Info("探针升级结果", "sid", sid, "from", res.From, "to", res.To, "ok", res.OK, "err", res.Error, "source", "agent")
	upMu.Lock()
	ch := upWait[res.ReqID]
	upMu.Unlock()
	if ch != nil {
		select {
		case ch <- res:
		default:
		}
	}
}

// claimUpgrade 给节点排上自动升级的队：已经在排的不重复排，30 分钟内试过的先不试。
func claimUpgrade(sid string) bool {
	upMu.Lock()
	defer upMu.Unlock()
	if upQueued[sid] || time.Since(upLast[sid]) < 30*time.Minute {
		return false
	}
	upQueued[sid] = true
	return true
}

// releaseUpgrade 排到并处理完了；tried 为 false 表示没试（比如排队时断线了），下次连上可以马上再排。
func releaseUpgrade(sid string, tried bool) {
	upMu.Lock()
	defer upMu.Unlock()
	delete(upQueued, sid)
	if tried {
		upLast[sid] = time.Now()
	}
}

// autoUpgrade 探针连上时检查：开了自动升级、版本落后且支持在线升级，就排队下发。
func (s *Server) autoUpgrade(sid, ver string, capable bool) {
	if !capable || !s.nodeAutoUpgrade(sid) || cmpVer(ver, protocol.Version) >= 0 || !claimUpgrade(sid) {
		return
	}
	go func() {
		tried := false
		defer guard(s.log, "自动升级")
		defer func() { releaseUpgrade(sid, tried) }()
		time.Sleep(3 * time.Second) // 等连接稳定
		upSlot <- struct{}{}
		defer func() { <-upSlot }()
		v, err := s.store.Server(sid)
		if err != nil || s.agent(sid) == nil || !s.nodeAutoUpgrade(sid) || cmpVer(v.AgentVersion, protocol.Version) >= 0 {
			return // 排队时断线了、关掉了自动升级，或者已经手动升过
		}
		tried = true
		s.log.Info("开始自动升级", "sid", sid, "from", v.AgentVersion, "to", protocol.Version, "source", "system")
		_, err = s.pushUpgrade(v, 6*time.Minute) // 探针下载最多花 5 分钟
		if err != nil {
			s.log.Warn("自动升级没有成功", "sid", sid, "err", err, "source", "system")
		}
		noteAutoUp(sid, v.AgentVersion, err)
	}()
}

func noteAutoUp(sid, from string, err error) {
	x := autoUp{at: time.Now(), from: from, to: protocol.Version}
	if errors.Is(err, context.DeadlineExceeded) {
		x.err = "6 分钟内没有收到结果"
	} else if err != nil {
		x.err = err.Error()
	}
	upMu.Lock()
	upAuto[sid] = x
	upMu.Unlock()
}

// autoUpNote 开了自动升级的节点现在是什么情况：还是旧版本的说明为什么，升过的写上次结果。bad 表示要用户处理或留意。
func (s *Server) autoUpNote(v *store.Server) (note string, bad bool) {
	if v.AgentVersion == "" || !s.nodeAutoUpgrade(v.SID) {
		return "", false
	}
	upMu.Lock()
	x, tried := upAuto[v.SID]
	queued := upQueued[v.SID]
	upMu.Unlock()
	online, at := s.agent(v.SID) != nil, x.at.In(tzCN).Format("01-02 15:04")
	switch {
	case cmpVer(v.AgentVersion, protocol.Version) >= 0:
		if tried && x.err == "" {
			return "上次自动升级：" + at + " 从 v" + x.from + " 升到 v" + x.to, false
		}
		return "", false
	case winNeedsReinstall(v):
		return winReinstallMsg, true
	case !canOnlineUpgrade(v):
		return "探针 v" + v.AgentVersion + " 不支持在线升级，要到节点上重新运行一次安装命令，以后才能自动升级", true
	case queued:
		return "正在自动升级到 v" + protocol.Version + "，同时最多升 2 台，其余排队", false
	case tried && x.err != "":
		return "上次自动升级没成功（" + at + "）：" + x.err + map[bool]string{true: "。一小时内会再试，也可以手动升级", false: "。节点现在离线，连上后再试"}[online], true
	case !online:
		return "节点离线，连上后自动升级到 v" + protocol.Version, true
	case tried:
		return "新版本已经装好（" + at + "），等 Agent 重启后生效；节点上有脚本在跑时，会等它跑完", false
	}
	return "现在是 v" + v.AgentVersion + "，一小时内自动升级到 v" + protocol.Version, false
}

// waitVersion 等节点用新版本重新连上。
func (s *Server) waitVersion(sid, want string, d time.Duration) bool {
	end := time.Now().Add(d)
	for time.Now().Before(end) {
		if v, err := s.store.Server(sid); err == nil && s.agent(sid) != nil && cmpVer(v.AgentVersion, want) >= 0 {
			return true
		}
		time.Sleep(time.Second)
	}
	return false
}

func (s *Server) upgradeRoutes(a func(string, http.HandlerFunc)) {
	result := func(okR bool, method, code, msg, log string, unknown bool) map[string]any {
		st := 0
		if okR {
			st = 1
		}
		return map[string]any{"success": okR, "status": st, "code": st, "method": method, "reasonCode": code,
			"message": msg, "msg": msg, "log": log, "resultUnknown": unknown}
	}
	resp := func(w http.ResponseWriter, okR bool, method, code, msg, log string, unknown bool) {
		writeJSON(w, 200, result(okR, method, code, msg, log, unknown))
	}
	a("POST /admin/servers/{sid}/probe-upgrade", func(w http.ResponseWriter, r *http.Request) {
		v, err := s.store.Server(r.PathValue("sid"))
		if rowMissing(w, err, "服务器不存在") {
			return
		}
		if v.AgentVersion != "" && cmpVer(v.AgentVersion, protocol.Version) >= 0 && s.agent(v.SID) != nil {
			resp(w, true, "none", "ALREADY_LATEST", "已是最新版本 v"+protocol.Version, "", false)
			return
		}
		if winNeedsReinstall(v) {
			resp(w, false, "none", "REINSTALL_REQUIRED", winReinstallMsg, "", false)
			return
		}
		// 1) 在线且支持：直接下发
		if s.agent(v.SID) != nil && canOnlineUpgrade(v) {
			s.remoteRun(w, v.SID, "升级 Agent", func() map[string]any {
				res, err := s.pushUpgrade(v, 3*time.Minute)
				s.audit(r, "agent_upgrade", map[string]any{"sid": v.SID, "method": "agent", "from": v.AgentVersion, "ok": err == nil})
				switch {
				case errors.Is(err, context.DeadlineExceeded):
					return result(false, "agent", "UPGRADE_TIMEOUT", "已下发升级，3 分钟内没有收到结果，请稍后刷新查看版本", "", true)
				case err != nil:
					return result(false, "agent", "UPGRADE_FAILED", "升级失败："+err.Error(), "", false)
				}
				back := s.waitVersion(v.SID, protocol.Version, 30*time.Second)
				msg := "已升级到 v" + res.To
				if !back {
					msg += "，正在等待节点重新连上（节点上有脚本在跑时，会等它跑完再重启）"
				}
				return result(true, "agent", "", msg, "", !back)
			})
			return
		}
		// 2) 离线或旧版本：经 SSH 重新安装
		au, okA := s.savedAuth(v)
		defer au.wipe()
		if !okA {
			why := "节点不在线"
			if s.agent(v.SID) != nil {
				why = "探针 v" + v.AgentVersion + " 不支持在线升级"
			}
			resp(w, false, "none", "SSH_CONFIG_MISSING", why+"，且没有保存 SSH 认证。请在编辑页保存 SSH 后重试，或在节点上重新执行安装命令", "", false)
			return
		}
		if why := s.installWhy(r, v); why != "" {
			resp(w, false, "none", "REPORT_SERVER_UNCONFIRMED", why, "", false)
			return
		}
		cred, panel := au, s.installURL(r, v)
		s.remoteRun(w, v.SID, "升级 Agent", func() map[string]any {
			defer cred.wipe()
			log, code, err := s.reinstallSSH(panel, v, cred)
			s.audit(r, "agent_upgrade", map[string]any{"sid": v.SID, "method": "ssh", "from": v.AgentVersion, "exitCode": code, "ok": err == nil && code == 0})
			switch {
			case errors.Is(err, context.DeadlineExceeded):
				return result(false, "ssh", "SSH_TIMEOUT", "经 SSH 升级超时（5 分钟），脚本可能仍在节点上运行", log, true)
			case err != nil:
				return result(false, "ssh", "SSH_FAILED", "经 SSH 升级失败："+err.Error(), log, errors.Is(err, errSSHLost))
			case code != 0:
				return result(false, "ssh", "INSTALL_FAILED", installErr("安装", code, log, cred.Username), log, false)
			}
			return result(true, "ssh", "", "已经 SSH 升级到 v"+protocol.Version+"，正在等待节点重新连上", log, false)
		})
	})
}

// reinstallSSH 用指定认证在节点上重新执行安装脚本（沿用原节点）。panel 是探针要连的面板地址。
func (s *Server) reinstallSSH(panel string, v *store.Server, au sshAuth) (string, int, error) {
	gid := "default"
	if len(v.GroupIDs) > 0 {
		gid = v.GroupIDs[0]
	}
	e := store.Enrollment{ID: randID(12), Token: "nlx_" + randHex(20), TargetSID: v.SID, GroupID: gid,
		CreatedAt: time.Now().Unix(), ExpiresAt: time.Now().Add(10 * time.Minute).Unix()}
	if err := s.store.CreateEnrollment(e); err != nil {
		return "", -1, errors.New("生成安装授权失败")
	}
	args := shQuote(e.Token) + " " + shQuote(panel) + modeArgs(v)
	log, code, err := s.runScript(context.Background(), v, au, args, 5*time.Minute)
	return cleanLog(log, e.Token), code, err
}
