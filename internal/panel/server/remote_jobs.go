package server

// 远程安装、卸载、升级探针：在后台执行，不跟着浏览器的请求走（反代一般 60～100 秒就断开，节点上的脚本会被打断）。
// 请求最多等 45 秒，没完就先给编号，页面接着凭编号问结果。

import (
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

type remoteJob struct {
	id, sid, kind string
	done          chan struct{}
	ended         time.Time
	res           map[string]any // 执行完要回给页面的内容
}

var (
	remoteMu   sync.Mutex
	remoteJobs = map[string]*remoteJob{}
)

// remoteRun 在后台执行 f 并回复结果。同一台节点同时只做一件：同样的操作重复点，接着等原来那次。
func (s *Server) remoteRun(w http.ResponseWriter, sid, kind string, f func() map[string]any) {
	remoteMu.Lock()
	var j *remoteJob
	for id, x := range remoteJobs {
		if x.ended.IsZero() {
			if x.sid == sid {
				j = x
			}
		} else if time.Since(x.ended) > 30*time.Minute {
			delete(remoteJobs, id)
		}
	}
	if j != nil && j.kind != kind {
		remoteMu.Unlock()
		legacyFail(w, 409, "REMOTE_BUSY", "这台节点正在"+j.kind+"，请等它结束")
		return
	}
	if j == nil {
		j = &remoteJob{id: randHex(8), sid: sid, kind: kind, done: make(chan struct{})}
		remoteJobs[j.id] = j
		go func() {
			res := sshFailed("INTERNAL", kind+"时内部出错，详情见系统日志", "", true)
			defer func() {
				remoteMu.Lock()
				j.res, j.ended = res, time.Now()
				remoteMu.Unlock()
				close(j.done)
			}()
			defer guard(s.log, kind)
			res = f()
		}()
	}
	remoteMu.Unlock()
	j.reply(w, 45*time.Second)
}

func (j *remoteJob) reply(w http.ResponseWriter, wait time.Duration) {
	select {
	case <-j.done:
		writeJSON(w, 200, j.res)
	case <-time.After(wait):
		res := sshFailed("REMOTE_PENDING", j.kind+"还在进行，请稍后查看节点状态", "", true)
		res["pending"], res["jobId"] = true, j.id
		writeJSON(w, 200, res)
	}
}

func (s *Server) remoteJobRoutes(a func(string, http.HandlerFunc)) {
	a("GET /admin/servers/{sid}/remote-jobs/{id}", func(w http.ResponseWriter, r *http.Request) {
		remoteMu.Lock()
		j := remoteJobs[r.PathValue("id")]
		remoteMu.Unlock()
		if j == nil || j.sid != r.PathValue("sid") {
			legacyFail(w, 404, "REMOTE_JOB_GONE", "面板重启过，查不到这次的结果，请看节点是否正常上线")
			return
		}
		j.reply(w, 25*time.Second)
	})
}

// sshFailed 安装类操作失败时回给页面的内容；unknown = 可能还在节点上执行，结果不确定。
func sshFailed(code, msg, log string, unknown bool) map[string]any {
	return map[string]any{"success": false, "status": 0, "code": 0, "errorCode": code, "message": msg, "msg": msg,
		"log": log, "resultUnknown": unknown}
}

var noBashRe = regexp.MustCompile(`(?i)bash['’]?: (command )?not found|not found: bash|bash['’]?: no such file|unknown command:? bash`)

// installErr 安装脚本退出码不是 0 时的说明。没装 bash（Alpine、OpenWrt 常见）、没有免密 sudo 是最常见的两种原因。
func installErr(what string, code int, log, user string) string {
	msg := what + "脚本执行失败（退出码 " + strconv.Itoa(code) + "）"
	switch {
	case noBashRe.MatchString(log):
		return "节点上没有 bash，" + what + "脚本没有执行。请先装上再重试（Alpine：apk add bash；OpenWrt：opkg update && opkg install bash）"
	case user != "root" && strings.Contains(log, "sudo"):
		return msg + "：当前 SSH 用户不是 root，且没有免密 sudo"
	}
	return msg
}
