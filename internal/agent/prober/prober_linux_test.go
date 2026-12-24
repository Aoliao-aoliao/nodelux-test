package prober

import (
	"context"
	"net"
	"strconv"
	"syscall"
	"testing"
	"time"

	"nodelux/internal/protocol"
)

// 等着接听的连接排满时，系统会直接扔掉新来的连接请求，正好当作「第一个包丢了」：
// 这一次要算丢包，不能写成连上了、延迟 1000 多毫秒。
func TestTCPingFirstPacketLost(t *testing.T) {
	fd, err := syscall.Socket(syscall.AF_INET, syscall.SOCK_STREAM|syscall.SOCK_CLOEXEC, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = syscall.Shutdown(fd, syscall.SHUT_RDWR); _ = syscall.Close(fd) }()
	if err := syscall.Bind(fd, &syscall.SockaddrInet4{Addr: [4]byte{127, 0, 0, 1}}); err != nil {
		t.Fatal(err)
	}
	if err := syscall.Listen(fd, 1); err != nil {
		t.Fatal(err)
	}
	sa, err := syscall.Getsockname(fd)
	if err != nil {
		t.Fatal(err)
	}
	port := sa.(*syscall.SockaddrInet4).Port
	for range 2 { // 排满
		c, err := net.DialTimeout("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)), time.Second)
		if err != nil {
			t.Fatal(err)
		}
		defer c.Close()
	}
	time.Sleep(50 * time.Millisecond)
	time.AfterFunc(500*time.Millisecond, func() { // 半秒后开始接听，1 秒时重发的那个包就能连上
		for {
			c, _, err := syscall.Accept(fd)
			if err != nil {
				return
			}
			_ = syscall.Close(c)
		}
	})
	r := Run(context.Background(), protocol.ProbeTask{ID: "x", Type: "tcping", Host: "127.0.0.1", Port: port},
		protocol.ProbeConfig{Count: 5, TimeoutSec: 5, GapMs: 200})
	if r.Sent != 5 || r.Recv != 4 || r.Max == nil || *r.Max >= 500 {
		t.Errorf("发 %d 收 %d，最高 %v：应该丢 1 次，延迟里没有多等的那 1 秒", r.Sent, r.Recv, r.Max)
	}
}
