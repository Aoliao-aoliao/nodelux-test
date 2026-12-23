package server

import (
	"bufio"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"fmt"
	"math/big"
	"mime"
	"net"
	"net/mail"
	"net/textproto"
	"strings"
	"sync"
	"testing"
	"time"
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

// tlsMail 支持 STARTTLS、但证书是自己签的邮箱服务器，和刚装好的 Postfix 一样。返回端口和「收到几封、有几封没加密」。
func tlsMail(t *testing.T) (int, func() (int, int)) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	tpl := &x509.Certificate{SerialNumber: big.NewInt(1), NotAfter: time.Now().Add(time.Hour), DNSNames: []string{"localhost"}, IPAddresses: []net.IP{net.IPv4(127, 0, 0, 1)}}
	der, err := x509.CreateCertificate(rand.Reader, tpl, tpl, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	conf := &tls.Config{Certificates: []tls.Certificate{{Certificate: [][]byte{der}, PrivateKey: key}}}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ln.Close() })
	var mu sync.Mutex
	all, plain := 0, 0
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			go func() {
				defer func() { c.Close() }()
				r, enc := bufio.NewReader(c), false
				say := func(s string) { fmt.Fprint(c, s+"\r\n") }
				say("220 mail.test")
				for {
					l, err := r.ReadString('\n')
					if err != nil {
						return
					}
					switch l = strings.TrimSpace(l); {
					case strings.HasPrefix(l, "EHLO "):
						say("250-mail.test\r\n250-AUTH PLAIN\r\n250 STARTTLS")
					case l == "STARTTLS":
						say("220 go")
						tc := tls.Server(c, conf)
						if tc.Handshake() != nil {
							return
						}
						c, r, enc = tc, bufio.NewReader(tc), true
					case l == "DATA":
						say("354 go")
						for {
							if x, err := r.ReadString('\n'); err != nil || x == ".\r\n" {
								break
							}
						}
						mu.Lock()
						all++
						if !enc {
							plain++
						}
						mu.Unlock()
						say("250 ok")
					default:
						say("250 ok")
					}
				}
			}()
		}
	}()
	return ln.Addr().(*net.TCPAddr).Port, func() (int, int) { mu.Lock(); defer mu.Unlock(); return all, plain }
}

// 本机、内网的邮箱服务器用自己签的证书、又不用登录时，没开「安全连接」就按不加密发；要发密码、开了安全连接的还是拒绝。
func TestMailLocalSelfSigned(t *testing.T) {
	port, got := tlsMail(t)
	c := emailConfig{Host: "127.0.0.1", Port: port, FromAddress: "a@mail.test"}
	for _, h := range []string{"127.0.0.1", "localhost"} {
		c.Host = h
		if _, err := mailOut(c, []string{"b@mail.test"}, "x", "y"); err != nil {
			t.Errorf("%s：%v", h, err)
		}
	}
	if all, plain := got(); all != 2 || plain != 2 {
		t.Errorf("应收到 2 封没加密的：收到 %d，没加密 %d", all, plain)
	}
	c.AuthUser, c.AuthPass = "u", "p"
	if _, err := mailOut(c, []string{"b@mail.test"}, "x", "y"); err == nil || !strings.Contains(err.Error(), "证书") {
		t.Errorf("要登录的不能明文发：%v", err)
	}
	c.AuthUser, c.Secure = "", true
	if _, err := mailOut(c, []string{"b@mail.test"}, "x", "y"); err == nil {
		t.Error("开了安全连接就不能不加密发")
	}
	if all, _ := got(); all != 2 {
		t.Errorf("被拒绝的不该发出去：收到 %d", all)
	}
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

// 服务器不给转发时说清楚要怎么办，不能让人「过一会再试」。
func TestMailRelayDenied(t *testing.T) {
	for _, e := range []*textproto.Error{{Code: 454, Msg: "4.7.1 <a@b.test>: Relay access denied"}, {Code: 550, Msg: "5.7.1 Unable to relay"}, {Code: 550, Msg: "relay not permitted"}} {
		if m := mailErr("收件人 a@b.test", e).Error(); !strings.Contains(m, "不给转发") || strings.Contains(m, "过一会再试") {
			t.Errorf("%v：%s", e, m)
		}
	}
	for _, e := range []*textproto.Error{{Code: 451, Msg: "4.7.1 Greylisted, try again later"}, {Code: 450, Msg: "4.2.0 <relay@b.test>: mailbox busy"}} {
		if m := mailErr("收件人 a@b.test", e).Error(); !strings.Contains(m, "过一会再试") {
			t.Errorf("这种还是说过一会再试：%s", m)
		}
	}
}
