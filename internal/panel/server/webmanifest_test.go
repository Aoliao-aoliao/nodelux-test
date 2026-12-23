package server

import (
	"bytes"
	"fmt"
	"image"
	"image/png"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"nodelux/web"
)

func pngOf(t *testing.T, w, h int) []byte {
	var b bytes.Buffer
	if err := png.Encode(&b, image.NewRGBA(image.Rect(0, 0, w, h))); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

// 自带的桌面图标必须真的在程序里，尺寸和清单里写的一样：地址失效过一次，手机上就一直不提示添加。
func TestHomeScreenIconsExist(t *testing.T) {
	s := testServer(t)
	for _, ic := range s.homeScreenIcons("") {
		b, err := fs.ReadFile(web.Dist, "dist"+ic.Src)
		if err != nil {
			t.Fatalf("清单里的图标打不开：%v", err)
		}
		c, err := png.DecodeConfig(bytes.NewReader(b))
		if err != nil || fmt.Sprintf("%dx%d", c.Width, c.Height) != ic.Sizes {
			t.Errorf("%s 写的是 %s，实际 %dx%d（%v）", ic.Src, ic.Sizes, c.Width, c.Height, err)
		}
	}
	if _, err := fs.Stat(web.Dist, "dist"+tabIcon); err != nil {
		t.Error(err)
	}
}

func TestHomeScreenIconFromLogo(t *testing.T) {
	s := testServer(t)
	s.cfg.DataDir = t.TempDir()
	if err := os.MkdirAll(s.mediaDir(), 0o755); err != nil {
		t.Fatal(err)
	}
	webp := func(w, h int) []byte {
		b := make([]byte, 30)
		copy(b, "RIFF")
		copy(b[8:], "WEBPVP8X")
		b[24], b[25], b[27], b[28] = byte(w-1), byte((w-1)>>8), byte(h-1), byte((h-1)>>8)
		return b
	}
	for n, b := range map[string][]byte{"big.png": pngOf(t, 300, 256), "small.png": pngOf(t, 64, 64), "bad.png": []byte("x"), "a.webp": webp(512, 400), "b.jpg": []byte("x"), "c.svg": []byte("<svg/>")} {
		if err := os.WriteFile(filepath.Join(s.mediaDir(), n), b, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	for logo, want := range map[string]string{
		"/media/big.png": "300x256", "/media/big.png?v=2": "300x256", "/media/a.webp": "512x400", "/media/c.svg": "any",
		"/media/small.png": "", "/media/bad.png": "", "/media/b.jpg": "", "/media/none.png": "", "/media/../x.png": "", "https://example.com/logo.png": "", tabIcon: "", "": "",
	} {
		ic := s.homeScreenIcons(logo)[0]
		if want == "" && ic.Src != homeIcon || want != "" && (ic.Src != logo || ic.Sizes != want) {
			t.Errorf("Logo %q：得到 %+v，应为 %q", logo, ic, want)
		}
	}
	if !strings.HasSuffix(homeIcon, ".png") {
		t.Error(homeIcon)
	}
}

// 没保存过时启用开关默认是开的，但没填好就不算能发；关掉后要保存得住。
func TestChannelsOnByDefault(t *testing.T) {
	s := testServer(t)
	for ch, on := range map[string]bool{"telegram": s.tgConf().Enabled, "email": s.emailConf().Enabled} {
		if ready, _ := s.channelReady(ch); !on || ready {
			t.Errorf("%s：默认启用 %v，能发 %v", ch, on, ready)
		}
	}
	if err := s.store.SetSetting(keyTG, tgConfig{Token: "1:a", ChatIDs: []string{"1"}}); err != nil {
		t.Fatal(err)
	}
	if ready, _ := s.channelReady("telegram"); ready || s.tgConf().Enabled {
		t.Error("关掉启用后还在发")
	}
}
