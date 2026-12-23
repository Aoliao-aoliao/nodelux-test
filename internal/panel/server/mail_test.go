package server

import (
	"bufio"
	"fmt"
	"mime"
	"net"
	"net/mail"
	"strings"
	"testing"
)

// fakeMail 假的邮箱服务器：拒收名字以 gone 开头的收件人，密码一律不对。返回端口和取回「打招呼的名字、信」的函数。
func fakeMail(t *testing.T) (int, func() (string, string)) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ln.Close() })
	out := make(chan [2]string, 1)
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			r, helo, data := bufio.NewReader(c), "", ""
			say := func(s string) { fmt.Fprint(c, s+"\r\n") }
			say("220 mail.test")
			for {
				l, err := r.ReadString('\n')
				if err != nil {
					break
				}
				switch l = strings.TrimSpace(l); {
				case strings.HasPrefix(l, "EHLO "):
					helo = l[5:]
					say("250-mail.test\r\n250 AUTH PLAIN")
				case strings.HasPrefix(l, "AUTH"):
					say("535 5.7.8 authentication failed")
				case strings.HasPrefix(l, "RCPT TO:<gone"):
					say("550 5.1.1 User unknown")
				case l == "DATA":
					say("354 go")
					for {
						x, err := r.ReadString('\n')
						if err != nil || x == ".\r\n" {
							break
						}
						data += x
					}
					say("250 ok")
				default:
					say("250 ok")
				}
			}
			c.Close()
			out <- [2]string{helo, data}
		}
	}()
	return ln.Addr().(*net.TCPAddr).Port, func() (string, string) { x := <-out; return x[0], x[1] }
}

func TestMailOut(t *testing.T) {
	port, got := fakeMail(t)
	c := emailConfig{Host: "127.0.0.1", Port: port, FromName: "站长", FromAddress: "a@mail.test", DefaultCC: []string{"cc@mail.test"}}
	to := []string{"gone@mail.test"}
	for i := range 60 {
		to = append(to, fmt.Sprintf("very.long.mailbox.name.number.%03d@mail.test", i))
	}
	title := strings.Repeat("很长的标题✅", 60)
	// 有一个地址失效：其他人照样收到，并说出是谁
	refused, err := mailOut(c, to, title, "正文")
	if err != nil || !strings.Contains(refused, "gone@mail.test") || strings.Contains(refused, "very.long") {
		t.Fatalf("部分被拒收：%q %v", refused, err)
	}
	helo, data := got()
	if helo != "[127.0.0.1]" {
		t.Errorf("自报的名字：%q", helo)
	}
	for _, l := range strings.Split(data, "\r\n") {
		if len(l) > 200 {
			t.Errorf("有一行 %d 个字符，太长：%.80s…", len(l), l)
		}
	}
	m, err := mail.ReadMessage(strings.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	if l, err := m.Header.AddressList("To"); err != nil || len(l) != len(to) {
		t.Errorf("收件人 %d 个，应 %d 个：%v", len(l), len(to), err)
	}
	if s, err := new(mime.WordDecoder).DecodeHeader(m.Header.Get("Subject")); err != nil || s != title {
		t.Errorf("标题解出来不对：%q %v", s, err)
	}
	// 所有人都被拒收才算失败
	c.DefaultCC = nil
	if _, err := mailOut(c, to[:1], "x", "y"); err == nil || !strings.Contains(err.Error(), "gone@mail.test") {
		t.Errorf("全被拒收：%v", err)
	}
	got()
	c.AuthUser, c.AuthPass = "u", "p"
	if _, err := mailOut(c, to[1:2], "x", "y"); err == nil || !strings.Contains(err.Error(), "授权码") {
		t.Errorf("密码不对：%v", err)
	}
	got()
}
