package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
)

// hook 假的 Telegram（/bot<token>/sendMessage）和 Webhook（其余地址）。收到的内容一行一条 JSON 写进日志。
// 每个对话一分钟最多收 -limit 条，超出的回 429 和 retry_after，和真的 Telegram 一样。
func hook(args []string) {
	fs := flag.NewFlagSet("hook", flag.ExitOnError)
	listen := fs.String("listen", "127.0.0.1:18211", "监听地址")
	logf := fs.String("log", "hook.log", "收到的内容")
	limit := fs.Int("limit", 0, "每个对话每分钟最多几条（0 = 不限）")
	after := fs.Int("after", 15, "429 里要求等几秒")
	_ = fs.Parse(args)
	f, err := os.OpenFile(*logf, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	must(err)
	var mu sync.Mutex
	at, until := map[string][]time.Time{}, map[string]time.Time{}
	var got, limited int
	write := func(v map[string]any) {
		v["at"] = float64(time.Now().UnixMilli()) / 1000
		b, _ := json.Marshal(v)
		_, _ = f.Write(append(b, '\n'))
	}
	http.HandleFunc("/stats", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		fmt.Fprintf(w, "{\"收到\":%d,\"限速\":%d}\n", got, limited)
	})
	http.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(io.LimitReader(r.Body, 1<<20))
		mu.Lock()
		defer mu.Unlock()
		if !strings.HasSuffix(r.URL.Path, "/sendMessage") {
			got++
			write(map[string]any{"via": "webhook", "text": string(b)})
			fmt.Fprint(w, "ok")
			return
		}
		var m struct {
			ChatID any    `json:"chat_id"`
			Text   string `json:"text"`
		}
		_ = json.Unmarshal(b, &m)
		chat, now := fmt.Sprint(m.ChatID), time.Now()
		var keep []time.Time
		for _, t := range at[chat] {
			if now.Sub(t) < time.Minute {
				keep = append(keep, t)
			}
		}
		at[chat] = keep
		if *limit > 0 && len(keep) >= *limit && now.After(until[chat]) {
			until[chat] = now.Add(time.Duration(*after) * time.Second)
		}
		w.Header().Set("Content-Type", "application/json")
		if u := until[chat]; now.Before(u) {
			limited++
			write(map[string]any{"via": "telegram", "chat": chat, "code": 429, "text": m.Text})
			w.WriteHeader(429)
			ra := int(time.Until(u).Seconds()) + 1
			fmt.Fprintf(w, `{"ok":false,"error_code":429,"description":"Too Many Requests: retry after %d","parameters":{"retry_after":%d}}`, ra, ra)
			return
		}
		at[chat] = append(at[chat], now)
		got++
		write(map[string]any{"via": "telegram", "chat": chat, "code": 200, "text": m.Text})
		fmt.Fprint(w, `{"ok":true,"result":{"message_id":1}}`)
	})
	must(http.ListenAndServe(*listen, nil))
}
