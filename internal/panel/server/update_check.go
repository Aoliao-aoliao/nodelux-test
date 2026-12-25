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
	releasePage   = "https://github.com/Aoliao-aoliao/nodelux/releases"
	releaseAPI    = "https://api.github.com/repos/Aoliao-aoliao/nodelux/releases"
	releaseClient = &http.Client{Timeout: 5 * time.Second, CheckRedirect: func(r *http.Request, via []*http.Request) error {
		if len(via) >= 5 || strings.Contains(r.URL.Path, tagPath) { // 跳到的网址里就有版本号，不用打开那一页
			return http.ErrUseLastResponse
		}
		return nil
	}}
)

const tagPath = "/releases/tag/"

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
	v, err := fetchReleaseVersions(ctx, releaseChannel(AppVersion) == "dev")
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

// fetchReleaseVersions 正式版是 GitHub 上标着 Latest 的那个；开发版是最新发布的一个，包括预发布，面板自己是开发版时才查，查不到时留空。
func fetchReleaseVersions(ctx context.Context, dev bool) (releaseVersions, error) {
	// 先看网页跳到哪个版本：api.github.com 每个 IP 每小时只让查 60 次，很多人共用一个 IP 的服务器常常查不到。
	// 有的地方打不开 github.com、api.github.com 却能用，所以查不到时再问它。
	st, err := latestByPage(ctx)
	if err != nil {
		err = getReleaseJSON(ctx, releaseAPI+"/latest", &st)
	}
	if err != nil {
		return releaseVersions{}, err
	}
	v := releaseVersions{Stable: st.version()}
	if v.Stable == "" {
		return releaseVersions{}, errors.New("版本号格式不对")
	}
	var all []releaseTag
	if dev && getReleaseJSON(ctx, releaseAPI+"?per_page=1", &all) == nil && len(all) > 0 {
		v.Dev = all[0].version()
	}
	return v, nil
}

// latestByPage 打开「最新版」的网址，从跳到的网址里取标签。
func latestByPage(ctx context.Context) (releaseTag, error) {
	resp, err := askGitHub(ctx, http.MethodHead, releasePage+"/latest")
	if err != nil {
		return releaseTag{}, err
	}
	resp.Body.Close()
	_, tag, ok := strings.Cut(resp.Header.Get("Location"), tagPath)
	if !ok {
		return releaseTag{}, errors.New("没有跳到某个版本：" + resp.Status)
	}
	return releaseTag{tag}, nil
}

func askGitHub(ctx context.Context, method, url string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, method, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Nodelux")
	return releaseClient.Do(req)
}

func getReleaseJSON(ctx context.Context, url string, out any) error {
	resp, err := askGitHub(ctx, http.MethodGet, url)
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
