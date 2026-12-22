// Package geo 根据 IP 判断国家/地区（离线库，不把节点 IP 发给第三方）。
// 数据来自 DB-IP「IP to Country Lite」（CC BY 4.0，https://db-ip.com），每月更新一次。
package geo

import (
	"compress/gzip"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/oschwald/maxminddb-golang"
)

type Geo struct {
	path string
	log  *slog.Logger
	mu   sync.RWMutex
	db   *maxminddb.Reader
}

func New(dataDir string, log *slog.Logger) *Geo {
	g := &Geo{path: filepath.Join(dataDir, "geo", "country.mmdb"), log: log}
	if db, err := maxminddb.Open(g.path); err == nil {
		g.db = db
	}
	return g
}

// Run 启动时检查数据库，缺失或超过 35 天就下载新版；之后每天检查一次。
func (g *Geo) Run(stop <-chan struct{}) {
	for {
		if st, err := os.Stat(g.path); err != nil || time.Since(st.ModTime()) > 35*24*time.Hour {
			if err := g.update(); err != nil {
				g.log.Warn("geo database update failed", "err", err)
			}
		}
		select {
		case <-stop:
			return
		case <-time.After(24 * time.Hour):
		}
	}
}

func (g *Geo) update() error {
	now := time.Now().UTC()
	var lastErr error
	for _, t := range []time.Time{now, now.AddDate(0, -1, 0)} {
		url := fmt.Sprintf("https://download.db-ip.com/free/dbip-country-lite-%s.mmdb.gz", t.Format("2006-01"))
		if err := g.download(url); err != nil {
			lastErr = err
			continue
		}
		db, err := maxminddb.Open(g.path)
		if err != nil {
			return err
		}
		g.mu.Lock()
		old := g.db
		g.db = db
		g.mu.Unlock()
		if old != nil {
			_ = old.Close()
		}
		g.log.Info("geo database updated", "source", url)
		return nil
	}
	return lastErr
}

func (g *Geo) download(url string) error {
	cl := &http.Client{Timeout: 2 * time.Minute}
	resp, err := cl.Get(url)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("%s: HTTP %d", url, resp.StatusCode)
	}
	zr, err := gzip.NewReader(resp.Body)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(g.path), 0o755); err != nil {
		return err
	}
	tmp := g.path + ".tmp"
	f, err := os.Create(tmp)
	if err != nil {
		return err
	}
	if _, err := io.Copy(f, io.LimitReader(zr, 200<<20)); err != nil {
		f.Close()
		os.Remove(tmp)
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	return os.Rename(tmp, g.path)
}

// Country 返回两位国家代码（如 SG），查不到返回空。
func (g *Geo) Country(ip string) string {
	p := net.ParseIP(ip)
	if p == nil || p.IsPrivate() || p.IsLoopback() || p.IsUnspecified() || p.IsLinkLocalUnicast() {
		return ""
	}
	g.mu.RLock()
	defer g.mu.RUnlock()
	if g.db == nil {
		return ""
	}
	var rec struct {
		Country struct {
			ISOCode string `maxminddb:"iso_code"`
		} `maxminddb:"country"`
	}
	if err := g.db.Lookup(p, &rec); err != nil {
		return ""
	}
	return rec.Country.ISOCode
}
