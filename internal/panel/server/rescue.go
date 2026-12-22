package server

// 救援（5 个操作）：命令行 `nodelux-panel rescue <操作>`，由 nlx reset-password / 救援脚本调用。
//   status          仅检查状态：密码登录、随机入口、通知渠道、2FA
//   set-password    重置管理员密码（新密码从标准输入读第一行；为空则生成临时密码，登录时须重设），同时重新启用密码登录
//   login-path-off  关闭随机入口、恢复 /login，同时重新启用密码登录
//   disable-2fa     关闭全部两步验证方式，清空已记住的浏览器，作废全部备用码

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
	fmt.Fprintf(&b, "管理员密码：%s\n", map[bool]string{true: "已设置", false: "未设置（用 nodelux-panel login 取登录码）"}[a.PasswordHash != ""])
	fmt.Fprintf(&b, "密码登录：%s\n", yes(!opts.PasswordLoginDisabled))
	if e.Enabled && e.Path != "" {
		fmt.Fprintf(&b, "登录入口：随机入口 %s\n", e.Path)
	} else {
		fmt.Fprintln(&b, "登录入口：/login")
	}
	s := &Server{store: st}
	tg, mail := s.rescueChannel("telegram"), s.rescueChannel("email")
	fmt.Fprintf(&b, "通知渠道：Telegram %s，邮件 %s\n", map[bool]string{true: "已配置", false: "未配置"}[tg], map[bool]string{true: "已配置", false: "未配置"}[mail])
	fmt.Fprintf(&b, "两步验证：动态码 %s，Telegram 验证 %s，邮件验证 %s，备用码 %d 个，记住的浏览器 %d 个\n",
		yes(a.TOTPEnabled), yes(a.TGEnabled), yes(a.MailEnabled), len(a.BackupCodes), len(a.Trusted))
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
	_ = st.DeleteAllSessions()
	return pw, nil
}

// RescueLoginPathOff 关闭随机入口、恢复 /login，并重新启用密码登录
func RescueLoginPathOff(st *store.Store) error {
	if _, err := SetLoginEntry(st, false, ""); err != nil {
		return err
	}
	return st.DeleteSetting(settingAuthOpts)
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
	return rescueSaveAuth(st, a)
}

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
