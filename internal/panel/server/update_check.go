package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"
)

// 检查新版本：管理员打开后台时才查，半小时内只查一次；只向 GitHub 查公开的版本号，不上报任何信息。

var (
	releaseAPI    = "https://api.github.com/repos/Aoliao-aoliao/nodelux/releases"
	releaseClient = &http.Client{Timeout: 5 * time.Second}
)

const (
	updateOKTTL   = 30 * time.Minute
	updateFailTTL = time.Minute
)

var releaseVerRe = regexp.MustCompile(`^\d{1,5}\.\d{1,5}\.\d{1,5}(-[0-9A-Za-z.-]{1,32})?$`)

type releaseVersions struct{ Stable, Dev string }

type updateChecker struct {
	mu    sync.Mutex
	val   releaseVersions
	until time.Time
}

// latest 返回最新版本；查不到时两项都为空，页面会显示「最新版本未检出」。
func (c *updateChecker) latest(ctx context.Context) releaseVersions {
	c.mu.Lock()
	defer c.mu.Unlock()
	if time.Now().Before(c.until) {
		return c.val
	}
	v, err := fetchReleaseVersions(ctx)
	if err != nil {
		if ctx.Err() == nil { // 页面自己取消的不算失败，下次照常查
			c.val, c.until = releaseVersions{}, time.Now().Add(updateFailTTL)
		}
		return releaseVersions{}
	}
	c.val, c.until = v, time.Now().Add(updateOKTTL)
	return v
}

type releaseTag struct {
	Name string `json:"tag_name"`
}

// version 标签 v0.1.3 里的版本号；格式不对时为空。
func (t releaseTag) version() string {
	if v := strings.TrimPrefix(t.Name, "v"); releaseVerRe.MatchString(v) {
		return v
	}
	return ""
}

// fetchReleaseVersions 正式版是 GitHub 上标着 Latest 的那个；开发版是最新发布的一个，包括预发布，查不到时留空。
func fetchReleaseVersions(ctx context.Context) (releaseVersions, error) {
	var st releaseTag
	if err := getReleaseJSON(ctx, releaseAPI+"/latest", &st); err != nil {
		return releaseVersions{}, err
	}
	v := releaseVersions{Stable: st.version()}
	if v.Stable == "" {
		return releaseVersions{}, errors.New("版本号格式不对")
	}
	var all []releaseTag
	if getReleaseJSON(ctx, releaseAPI+"?per_page=1", &all) == nil && len(all) > 0 {
		v.Dev = all[0].version()
	}
	return v, nil
}

func getReleaseJSON(ctx context.Context, url string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "Nodelux")
	req.Header.Set("Accept", "application/json")
	resp, err := releaseClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return errors.New(resp.Status)
	}
	return json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(out)
}

// newerVersion 比 cur 新的版本号：正式版只看正式版，开发版看最新发布的那个；已是最新、没查到时为空。
func newerVersion(cur string, v releaseVersions) string {
	to := v.Stable
	if v.Dev != "" && releaseChannel(cur) == "dev" {
		to = v.Dev
	}
	if to == "" || cmpSemver(to, cur) <= 0 {
		return ""
	}
	return to
}

func (s *Server) apiCheckUpdate(w http.ResponseWriter, r *http.Request) {
	v := s.updates.latest(r.Context())
	channels := map[string]any{}
	if v.Stable != "" {
		channels["stable"] = map[string]any{"version": v.Stable, "baseVersion": v.Stable}
	}
	if v.Dev != "" {
		channels["dev"] = map[string]any{"version": v.Dev}
	}
	writeJSON(w, 200, map[string]any{"success": true, "currentVersion": AppVersion,
		"latestStable": nullStr(v.Stable), "latestDev": nullStr(v.Dev), "newVersion": nullStr(newerVersion(AppVersion, v)), "channels": channels})
}
