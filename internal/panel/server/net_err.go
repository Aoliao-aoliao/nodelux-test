package server

import (
	"crypto/tls"
	"crypto/x509"
	"errors"
	"io"
	"net"
	"strings"
	"syscall"

	"nodelux/internal/panel/store"
)

// saveText 没存进去时给人看的话。硬盘满了要直说：只说「保存失败」，不知道该去清理空间。
func saveText(msg string) string {
	if d := store.DiskFull(); d != "" && !strings.Contains(msg, "硬盘") {
		return d + "，" + msg + "。清理出空间后再试"
	}
	return msg
}

// zhNetErr 连别的服务（邮箱、WebDAV）失败的原因：常见的几种写成看得懂的话，别的照原样。
func zhNetErr(err error) string {
	var (
		dns   *net.DNSError
		host  x509.HostnameError
		inv   x509.CertificateInvalidError
		ca    x509.UnknownAuthorityError
		plain tls.RecordHeaderError
	)
	switch {
	case errors.As(err, &dns):
		return "找不到这个主机名：" + dns.Name
	case errors.As(err, &host):
		return "证书和填的地址对不上（证书不是发给它的）"
	case errors.As(err, &inv) && inv.Reason == x509.Expired:
		return "证书过期了"
	case errors.As(err, &inv), errors.As(err, &ca):
		return "证书不受信任（自己签的，或者缺中间证书）"
	case errors.As(err, &plain):
		return "对方这个端口不是加密的"
	case errors.Is(err, syscall.ECONNREFUSED):
		return "连接被拒绝，核对地址和端口，对方的服务有没有开"
	case errors.Is(err, syscall.EHOSTUNREACH), errors.Is(err, syscall.ENETUNREACH):
		return "网络不通"
	case errors.Is(err, syscall.ECONNRESET), errors.Is(err, syscall.EPIPE), errors.Is(err, net.ErrClosed), errors.Is(err, io.EOF), errors.Is(err, io.ErrUnexpectedEOF):
		return "连接被对方断开"
	}
	return err.Error()
}
