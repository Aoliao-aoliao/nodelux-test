package server

// 救援（6 个操作）：命令行 `nodelux-panel rescue <操作>`，由 nlx reset-password / 救援脚本调用。
//   status          仅检查状态：密码登录、人机验证、随机入口、通知渠道、2FA
//   set-password    重置管理员密码（新密码从标准输入读第一行；为空则生成临时密码，登录时须重设），同时重新启用密码登录
//   login-path-off  关闭随机入口和前后台域名分离、恢复 /login，同时重新启用密码登录
//   disable-2fa     关闭全部两步验证方式，清空已记住的浏览器，作废全部备用码
//   https-off       关闭强制 HTTPS、HSTS 和强制 Secure Cookie（证书坏了打不开后台时用）
//
// set-password、login-path-off、disable-2fa 都顺带关掉登录时的人机验证。

import (
	"errors"
	"fmt"
	"strings"

	"nodelux/internal/panel/store"
)

func rescueAuth(st *store.Store) (*AdminAuth, error) {
	var a AdminAuth
	if _, err := st.GetSetting(settingAuth, &a); err != nil {
		return nil, err
	}
	return &a, nil
}

func rescueSaveAuth(st *store.Store, a *AdminAuth) error {
	s := &Server{store: st}
	return s.saveAdminAuth(a)
}

// RescueStatus 当前登录相关状态（只读）
func RescueStatus(st *store.Store) string {
	a, err := rescueAuth(st)
	if err != nil {
		return "读取失败：" + err.Error()
	}
	var opts authOpts
	_, _ = st.GetSetting(settingAuthOpts, &opts)
	e := GetLoginEntry(st)
	yes := func(b bool) string {
		if b {
			return "开启"
		}
		return "关闭"
	}
	var b strings.Builder
	fmt.Fprintf(&b, "管理员密码：%s\n", map[bool]string{true: "已设置", false: "未设置（用 nlx login 取登录码）"}[a.PasswordHash != ""])
	fmt.Fprintf(&b, "密码登录：%s，登录时的人机验证：%s\n", yes(!opts.PasswordLoginDisabled), yes(CaptchaOn(st)))
	if e.Enabled && e.Path != "" {
		fmt.Fprintf(&b, "登录入口：随机入口 %s\n", e.Path)
	} else {
		fmt.Fprintln(&b, "登录入口：/login")
	}
	var ds domainSplit
	if okD, _ := st.GetSetting(settingDomainSplit, &ds); okD && ds.Enabled {
		fmt.Fprintf(&b, "前后台域名分离：开启，只能用 %s 打开后台\n", ds.AdminDomain)
	}
	s := &Server{store: st}
	tg, mail := s.rescueChannel("telegram"), s.rescueChannel("email")
	fmt.Fprintf(&b, "通知渠道：Telegram %s，邮件 %s\n", map[bool]string{true: "已配置", false: "未配置"}[tg], map[bool]string{true: "已配置", false: "未配置"}[mail])
	fmt.Fprintf(&b, "两步验证：动态码 %s，Telegram 验证 %s，邮件验证 %s，备用码 %d 个，记住的浏览器 %d 个\n",
		yes(a.TOTPEnabled), yes(a.TGEnabled), yes(a.MailEnabled), len(a.BackupCodes), len(a.Trusted))
	var h httpSec
	_, _ = st.GetSetting(settingHTTPSec, &h)
	fmt.Fprintf(&b, "强制 HTTPS：%s，强制 Secure Cookie：%s\n", yes(h.ForceHTTPS), yes(h.SecureCookies))
	return b.String()
}

// RescueSetPassword 设新密码并重新启用密码登录；pw 为空时生成临时密码（登录后须修改），返回实际密码
func RescueSetPassword(st *store.Store, pw string) (string, error) {
	pw = strings.TrimSpace(pw)
	force := false
	if pw == "" {
		pw, force = randID(12), true
	} else if len([]rune(pw)) < 8 {
		return "", errors.New("密码至少 8 位")
	}
	a, err := rescueAuth(st)
	if err != nil {
		return "", err
	}
	a.PasswordHash, a.ForceChange = hashPassword(pw), force
	if err := rescueSaveAuth(st, a); err != nil {
		return "", err
	}
	_ = st.DeleteSetting(settingAuthOpts) // 重新启用密码登录
	_ = rescueCaptchaOff(st)
	_ = st.DeleteAllSessions()
	return pw, nil
}

// RescueLoginPathOff 关闭随机入口、恢复 /login，并重新启用密码登录。
// 前后台分离开着时，别的域名打不开 /login，一起关掉；split 表示原来是开着的。
func RescueLoginPathOff(st *store.Store) (split bool, err error) {
	if _, err = SetLoginEntry(st, false, ""); err != nil {
		return false, err
	}
	if split, err = rescueSplitOff(st); err != nil {
		return split, err
	}
	_ = rescueCaptchaOff(st)
	return split, st.DeleteSetting(settingAuthOpts)
}

func rescueSplitOff(st *store.Store) (wasOn bool, err error) {
	var ds domainSplit
	if okD, err := st.GetSetting(settingDomainSplit, &ds); err != nil || !okD || !ds.Enabled {
		return false, err
	}
	ds.Enabled = false
	return true, st.SetSetting(settingDomainSplit, ds)
}

// RescueDisable2FA 关闭全部两步验证方式
func RescueDisable2FA(st *store.Store) error {
	a, err := rescueAuth(st)
	if err != nil {
		return err
	}
	a.TOTPEnabled, a.TOTPSecret, a.TOTPPending = false, "", ""
	a.TGEnabled, a.MailEnabled = false, false
	a.BackupCodes, a.Trusted, a.Preferred = nil, nil, ""
	_ = rescueCaptchaOff(st)
	return rescueSaveAuth(st, a)
}

// RescueHTTPSOff 关闭强制 HTTPS、HSTS 和强制 Secure Cookie，恢复用 http 地址也能登录（运行中的面板几秒内生效）
func RescueHTTPSOff(st *store.Store) error { return st.DeleteSetting(settingHTTPSec) }

// rescueChannel 通知渠道是否配好（只读设置；读不出来当未配置）
func (s *Server) rescueChannel(ch string) (ok bool) {
	defer func() {
		if recover() != nil {
			ok = false
		}
	}()
	ok, _ = s.channelReady(ch)
	return ok
}
