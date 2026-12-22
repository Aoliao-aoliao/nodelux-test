package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"sync"
	"time"
)

// 检查新版本：后台打开设置页或点版本号时才查，只下载公开的版本号，不上报任何信息。
// 先问官网（安装脚本也从这里取版本），连不上再问 GitHub Releases。

var (
	releaseManifestURL = "https://www.cccw.xyz/releases/manifest.json"
	releaseGitHubURL   = "https://api.github.com/repos/Aoliao-aoliao/nodelux/releases/latest"
	releaseClient      = &http.Client{Timeout: 5 * time.Second}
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

func fetchReleaseVersions(ctx context.Context) (releaseVersions, error) {
	var m struct{ Stable, Dev string }
	if err := getReleaseJSON(ctx, releaseManifestURL, &m); err == nil && releaseVerRe.MatchString(m.Stable) {
		if !releaseVerRe.MatchString(m.Dev) {
			m.Dev = ""
		}
		return releaseVersions{Stable: m.Stable, Dev: m.Dev}, nil
	}
	var g struct {
		Tag string `json:"tag_name"`
	}
	if err := getReleaseJSON(ctx, releaseGitHubURL, &g); err != nil {
		return releaseVersions{}, err
	}
	if len(g.Tag) > 1 && g.Tag[0] == 'v' {
		g.Tag = g.Tag[1:]
	}
	if !releaseVerRe.MatchString(g.Tag) {
		return releaseVersions{}, errors.New("版本号格式不对")
	}
	return releaseVersions{Stable: g.Tag}, nil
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
		"latestStable": nullStr(v.Stable), "latestDev": nullStr(v.Dev), "channels": channels})
}
