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
)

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

// autoUpgrade 探针连上时检查：开了自动升级、版本落后且支持在线升级，就下发。
func (s *Server) autoUpgrade(sid, ver string, capable bool) {
	if !capable || !s.nodeAutoUpgrade(sid) || cmpVer(ver, protocol.Version) >= 0 {
		return
	}
	upMu.Lock()
	last := upLast[sid]
	if time.Since(last) < 30*time.Minute {
		upMu.Unlock()
		return
	}
	upLast[sid] = time.Now()
	upMu.Unlock()
	go func() {
		defer guard(s.log, "自动升级")
		time.Sleep(3 * time.Second) // 等连接稳定
		v, err := s.store.Server(sid)
		if err != nil {
			return
		}
		if _, err := s.pushUpgrade(v, 0); err != nil {
			s.log.Warn("自动升级下发失败", "sid", sid, "err", err, "source", "system")
			return
		}
		s.log.Info("已下发自动升级", "sid", sid, "from", ver, "to", protocol.Version, "source", "system")
	}()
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
	resp := func(w http.ResponseWriter, okR bool, method, code, msg, log string, unknown bool) {
		st := 0
		if okR {
			st = 1
		}
		writeJSON(w, 200, map[string]any{"success": okR, "status": st, "code": st, "method": method, "reasonCode": code,
			"message": msg, "msg": msg, "log": log, "resultUnknown": unknown})
	}
	a("POST /admin/servers/{sid}/probe-upgrade", func(w http.ResponseWriter, r *http.Request) {
		v, err := s.store.Server(r.PathValue("sid"))
		if err != nil {
			fail(w, 404, "NOT_FOUND", "服务器不存在")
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
			res, err := s.pushUpgrade(v, 3*time.Minute)
			s.audit(r, "agent_upgrade", map[string]any{"sid": v.SID, "method": "agent", "from": v.AgentVersion, "ok": err == nil})
			switch {
			case errors.Is(err, context.DeadlineExceeded):
				resp(w, false, "agent", "UPGRADE_TIMEOUT", "已下发升级，3 分钟内没有收到结果，请稍后刷新查看版本", "", true)
			case err != nil:
				resp(w, false, "agent", "UPGRADE_FAILED", "升级失败："+err.Error(), "", false)
			default:
				back := s.waitVersion(v.SID, protocol.Version, 30*time.Second)
				msg := "已升级到 v" + res.To
				if !back {
					msg += "，正在等待节点重新连上"
				}
				resp(w, true, "agent", "", msg, "", !back)
			}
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
		log, code, err := s.reinstallSSH(r, v, au)
		s.audit(r, "agent_upgrade", map[string]any{"sid": v.SID, "method": "ssh", "from": v.AgentVersion, "exitCode": code, "ok": err == nil && code == 0})
		switch {
		case errors.Is(err, context.DeadlineExceeded):
			resp(w, false, "ssh", "SSH_TIMEOUT", "经 SSH 升级超时（5 分钟），脚本可能仍在节点上运行", log, true)
		case err != nil:
			resp(w, false, "ssh", "SSH_FAILED", "经 SSH 升级失败："+err.Error(), log, false)
		case code != 0:
			resp(w, false, "ssh", "INSTALL_FAILED", "安装脚本执行失败（退出码 "+strconv.Itoa(code)+"）", log, false)
		default:
			resp(w, true, "ssh", "", "已经 SSH 升级到 v"+protocol.Version+"，正在等待节点重新连上", log, false)
		}
	})
}

// reinstallSSH 用指定认证在节点上重新执行安装脚本（沿用原节点）。
func (s *Server) reinstallSSH(r *http.Request, v *store.Server, au sshAuth) (string, int, error) {
	gid := "default"
	if len(v.GroupIDs) > 0 {
		gid = v.GroupIDs[0]
	}
	e := store.Enrollment{ID: randID(12), Token: "nlx_" + randHex(20), TargetSID: v.SID, GroupID: gid,
		CreatedAt: time.Now().Unix(), ExpiresAt: time.Now().Add(10 * time.Minute).Unix()}
	if err := s.store.CreateEnrollment(e); err != nil {
		return "", -1, errors.New("生成安装授权失败")
	}
	args := shQuote(e.Token) + " " + shQuote(s.reportURL(r, v)) + modeArgs(v)
	log, code, err := s.runScript(r.Context(), v, au, args, 5*time.Minute)
	return cleanLog(log, e.Token), code, err
}
