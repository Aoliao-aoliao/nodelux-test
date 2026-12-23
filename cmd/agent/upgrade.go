package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"

	"nodelux/internal/agentsig"
	"nodelux/internal/protocol"
)

var (
	upgradeMu   sync.Mutex
	upgradeFile = regexp.MustCompile(`^nodelux-agent-[a-z0-9]+-[a-z0-9]+(\.exe)?$`)
	verRe       = regexp.MustCompile(`^\d+\.\d+\.\d+$`)
)

// upgradeSelf 下载新版本、校验、试运行，然后替换当前可执行文件。返回可执行文件路径。
func upgradeSelf(ctx context.Context, panel string, u protocol.Upgrade, log *slog.Logger) (string, error) {
	if !upgradeMu.TryLock() {
		return "", errors.New("已有升级在进行")
	}
	defer upgradeMu.Unlock()
	if goarm == "6" { // 面板只有 ARMv7 的 linux-arm 包，装到 ARMv6 上跑不起来
		return "", errors.New("ARMv6 设备不支持面板一键升级，请在设备上重新运行安装命令")
	}
	if !upgradeFile.MatchString(u.File) || !verRe.MatchString(u.Version) || len(u.SHA256) != 64 {
		return "", errors.New("升级参数无效")
	}
	if want := "nodelux-agent-" + runtime.GOOS + "-" + runtime.GOARCH; strings.TrimSuffix(u.File, ".exe") != want {
		return "", fmt.Errorf("安装包与本机不符：需要 %s", want)
	}
	if u.Version == version {
		return "", errors.New("已是该版本")
	}
	if cmpVersion(u.Version, version) < 0 { // 不许降级：防止被推回有已知漏洞的旧版本
		return "", fmt.Errorf("不能降级（当前 %s，目标 %s）", version, u.Version)
	}
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	if exe, err = filepath.EvalSymlinks(exe); err != nil {
		return "", err
	}
	log.Info("开始升级", "from", version, "to", u.Version)
	dctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()
	req, err := http.NewRequestWithContext(dctx, http.MethodGet, strings.TrimRight(panel, "/")+"/nodelux/agent/"+u.File, nil)
	if err != nil {
		return "", fmt.Errorf("下载失败：%w", err)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("下载失败：%w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return "", fmt.Errorf("下载失败：HTTP %d", resp.StatusCode)
	}
	tmp := exe + ".new"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o755)
	if err != nil {
		return "", fmt.Errorf("无法写入 %s：%w", filepath.Dir(exe), err)
	}
	h := sha256.New()
	_, err = io.Copy(io.MultiWriter(f, h), io.LimitReader(resp.Body, 200<<20))
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		os.Remove(tmp)
		if errors.Is(err, syscall.ENOSPC) { // 路由器存储小，最容易碰到
			return "", fmt.Errorf("磁盘空间不足，%s 放不下新版本（升级时新旧两份要同时放得下）", filepath.Dir(exe))
		}
		return "", fmt.Errorf("下载中断：%w", err)
	}
	got := hex.EncodeToString(h.Sum(nil))
	if !strings.EqualFold(got, u.SHA256) {
		os.Remove(tmp)
		return "", errors.New("校验失败：文件 SHA256 不一致")
	}
	// 官方签名：签名文件也从面板下，但只有官方私钥签得出来，面板被黑也伪造不了
	if err := verifyAgentSig(dctx, panel, u.File, got); err != nil {
		os.Remove(tmp)
		return "", err
	}
	// 试运行新文件，确认能启动、版本正确
	vctx, vc := context.WithTimeout(ctx, 15*time.Second)
	out, err := exec.CommandContext(vctx, tmp, "version").Output()
	vc()
	if err != nil || strings.TrimSpace(string(out)) != u.Version {
		os.Remove(tmp)
		return "", fmt.Errorf("新版本试运行失败：%v %s", err, strings.TrimSpace(string(out)))
	}
	if err := replaceExe(tmp, exe); err != nil {
		os.Remove(tmp)
		return "", fmt.Errorf("替换失败：%w", err)
	}
	return exe, nil
}

// unraidBin Unraid 的系统盘在内存里，开机时插件从 U 盘的这个文件拷出探针。
const unraidBin = "/boot/config/plugins/nodelux-agent/nodelux-agent"

// syncUnraid 在线升级只换掉了内存盘里的程序：和 U 盘上的不一样就写回去，不然重启后又变回旧版。
func syncUnraid(exe, usb string) error {
	old, err := os.ReadFile(usb)
	if err != nil {
		return nil // 不是 Unraid
	}
	cur, err := os.ReadFile(exe)
	if err != nil || bytes.Equal(old, cur) {
		return err
	}
	tmp := usb + ".new"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o755)
	if err != nil {
		return err
	}
	if _, err = f.Write(cur); err == nil {
		err = f.Sync()
	}
	if e := f.Close(); err == nil {
		err = e
	}
	if err == nil {
		err = os.Rename(tmp, usb)
	}
	if err != nil {
		os.Remove(tmp)
	}
	return err
}

// verifyAgentSig 下载 <文件>.sig 并用内置公钥验签
func verifyAgentSig(ctx context.Context, panel, file, sum string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimRight(panel, "/")+"/nodelux/agent/"+file+".sig", nil)
	if err != nil {
		return fmt.Errorf("下载签名失败：%w", err)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return fmt.Errorf("下载签名失败：%w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return errors.New("面板没有提供官方签名，拒绝升级（安装包可能不是官方发布的）")
	}
	b, err := io.ReadAll(io.LimitReader(resp.Body, 4<<10))
	if err != nil {
		return fmt.Errorf("下载签名失败：%w", err)
	}
	if err := agentsig.Verify(agentSignPub, file, sum, string(b)); err != nil {
		return errors.New(err.Error() + "，拒绝升级")
	}
	return nil
}
