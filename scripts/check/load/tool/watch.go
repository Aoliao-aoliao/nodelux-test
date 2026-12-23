package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

type sample struct {
	at                          time.Time
	pid                         int
	cpu                         float64 // 秒，累计
	rss, anon, heap, sys, total float64 // MB
	peak                        float64 // 开始记录以来的最高 RSS（MB，系统记的，两次取样之间的高峰也在里面）
	fds, goros, socks           int
	db, wal                     float64 // MB
	wrote                       float64 // 写到硬盘的 MB，累计
	gcs                         float64
	restarts                    int
}

func readInt(p string) float64 {
	b, _ := os.ReadFile(p)
	v, _ := strconv.ParseFloat(strings.TrimSpace(string(b)), 64)
	return v
}

func sizeMB(p string) float64 {
	fi, err := os.Stat(p)
	if err != nil {
		return 0
	}
	return float64(fi.Size()) / (1 << 20)
}

func httpText(url string) string {
	cl := &http.Client{Timeout: 5 * time.Second}
	resp, err := cl.Get(url)
	if err != nil {
		return ""
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	return string(b)
}

// memStat 从 "# HeapAlloc = 123" 这样的一行里取数。
func memStat(txt, k string) float64 {
	_, rest, ok := strings.Cut(txt, "# "+k+" = ")
	if !ok {
		return 0
	}
	v, _, _ := strings.Cut(rest, "\n")
	f, _ := strconv.ParseFloat(strings.TrimSpace(v), 64)
	return f
}

func take(unit, data, pprof string, gc bool) (s sample) {
	s.at = time.Now()
	out, _ := exec.Command("systemctl", "show", unit, "-p", "MainPID", "-p", "NRestarts", "-p", "ControlGroup").Output()
	cg := ""
	for _, l := range strings.Split(string(out), "\n") {
		k, v, _ := strings.Cut(strings.TrimSpace(l), "=")
		switch k {
		case "MainPID":
			s.pid, _ = strconv.Atoi(v)
		case "NRestarts":
			s.restarts, _ = strconv.Atoi(v)
		case "ControlGroup":
			cg = "/sys/fs/cgroup" + v
		}
	}
	if s.pid > 0 {
		st, _ := os.ReadFile(fmt.Sprintf("/proc/%d/status", s.pid))
		for _, l := range strings.Split(string(st), "\n") {
			if v, ok := strings.CutPrefix(l, "VmRSS:"); ok {
				f, _ := strconv.ParseFloat(strings.Fields(v)[0], 64)
				s.rss = f / 1024
			} else if v, ok := strings.CutPrefix(l, "VmHWM:"); ok {
				f, _ := strconv.ParseFloat(strings.Fields(v)[0], 64)
				s.peak = f / 1024
			}
		}
		disk, _ := os.ReadFile(fmt.Sprintf("/proc/%d/io", s.pid))
		for _, l := range strings.Split(string(disk), "\n") {
			if v, ok := strings.CutPrefix(l, "write_bytes: "); ok {
				f, _ := strconv.ParseFloat(v, 64)
				s.wrote = f / (1 << 20)
			}
		}
		ents, _ := os.ReadDir(fmt.Sprintf("/proc/%d/fd", s.pid))
		s.fds = len(ents)
		for _, e := range ents {
			if l, _ := os.Readlink(fmt.Sprintf("/proc/%d/fd/%s", s.pid, e.Name())); strings.HasPrefix(l, "socket:") {
				s.socks++
			}
		}
	}
	if s.pid == 0 { // 没在运行：不能读，路径是空的会读到整台机器的
		return s
	}
	if b, err := os.ReadFile(cg + "/cpu.stat"); err == nil {
		for _, l := range strings.Split(string(b), "\n") {
			if v, ok := strings.CutPrefix(l, "usage_usec "); ok {
				f, _ := strconv.ParseFloat(v, 64)
				s.cpu = f / 1e6
			}
		}
	}
	s.total = readInt(cg+"/memory.current") / (1 << 20)
	if b, err := os.ReadFile(cg + "/memory.stat"); err == nil {
		for _, l := range strings.Split(string(b), "\n") {
			if v, ok := strings.CutPrefix(l, "anon "); ok {
				f, _ := strconv.ParseFloat(v, 64)
				s.anon = f / (1 << 20)
			}
		}
	}
	if pprof != "" {
		u := pprof + "/debug/mem"
		if gc {
			u += "?gc=1"
		}
		t := httpText(u)
		s.heap, s.sys, s.gcs = memStat(t, "HeapAlloc")/(1<<20), memStat(t, "Sys")/(1<<20), memStat(t, "NumGC")
		s.goros = int(memStat(t, "Goroutines"))
	}
	s.db, s.wal = sizeMB(filepath.Join(data, "nodelux.db")), sizeMB(filepath.Join(data, "nodelux.db-wal"))
	return s
}

// watch 按固定间隔记录面板占用，结束时给一行小结。
func watch(args []string) {
	fs := flag.NewFlagSet("watch", flag.ExitOnError)
	unit := fs.String("unit", "nlx-load.service", "systemd 单元")
	data := fs.String("data", "", "数据目录")
	pprof := fs.String("pprof", "http://127.0.0.1:18201", "调试口（空 = 不取）")
	every := fs.Duration("every", 5*time.Second, "间隔")
	dur := fs.Duration("dur", 0, "多久后结束（0 = 等信号）")
	csv := fs.String("csv", "", "每次记录写到文件")
	gc := fs.Bool("gc", false, "取内存前先回收一次（看有没有泄漏）")
	label := fs.String("label", "占用", "小结的名字")
	print := fs.Bool("print", false, "每次记录都打印")
	_ = fs.Parse(args)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if *dur > 0 {
		var c context.CancelFunc
		ctx, c = context.WithTimeout(ctx, *dur)
		defer c()
	}
	var f *os.File
	if *csv != "" {
		f, _ = os.Create(*csv)
		defer f.Close()
		fmt.Fprintln(f, "time,cpu_pct,rss_mb,anon_mb,cgroup_mb,heap_mb,sys_mb,goroutines,fds,sockets,db_mb,wal_mb,gc,restarts,wrote_mb,peak_mb")
	}
	first := take(*unit, *data, *pprof, *gc)
	if first.pid > 0 { // 让系统从现在起重新记最高点
		_ = os.WriteFile(fmt.Sprintf("/proc/%d/clear_refs", first.pid), []byte("5"), 0)
	}
	prev, last := first, first
	var cpuMax, cpuSum, wrote float64
	rssMax, anonMax, walMax, heapMax := first.rss, first.anon, first.wal, first.heap
	goMax, fdMax := first.goros, first.fds
	t := time.NewTicker(*every)
	defer t.Stop()
	for ctx.Err() == nil {
		select {
		case <-ctx.Done():
		case <-t.C:
		}
		s := take(*unit, *data, *pprof, *gc)
		used := s.cpu - prev.cpu
		if used < 0 { // 停下来了，或者重启过、累计从头算
			used = s.cpu
		}
		cpuSum += used
		wrote += max(s.wrote-prev.wrote, 0)
		cpu := used / s.at.Sub(prev.at).Seconds() * 100
		cpuMax, rssMax, anonMax, walMax, heapMax = max(cpuMax, cpu), max(rssMax, s.rss, s.peak), max(anonMax, s.anon), max(walMax, s.wal), max(heapMax, s.heap)
		goMax, fdMax = max(goMax, s.goros), max(fdMax, s.fds)
		line := fmt.Sprintf("%s,%.1f,%.1f,%.1f,%.1f,%.1f,%.1f,%d,%d,%d,%.1f,%.1f,%.0f,%d,%.1f,%.1f", s.at.Format("15:04:05"), cpu, s.rss, s.anon, s.total, s.heap, s.sys, s.goros, s.fds, s.socks, s.db, s.wal, s.gcs, s.restarts, wrote, s.peak)
		if f != nil {
			fmt.Fprintln(f, line)
		}
		if *print {
			fmt.Println(line)
		}
		prev, last = s, s
	}
	sec := last.at.Sub(first.at).Seconds()
	fmt.Printf("%s（%.0f 秒）：CPU 平均 %.1f%% 最高 %.1f%%；内存 RSS %.0f→%.0f MB 最高 %.0f（匿名最高 %.0f，堆最高 %.0f）；协程 %d→%d 最多 %d；句柄 %d→%d 最多 %d；数据库 %.1f→%.1f MB（每小时 %.1f MB），WAL 最大 %.1f MB，写盘每分钟 %.1f MB；GC %.0f 次；重启 %d 次\n",
		*label, sec, cpuSum/sec*100, cpuMax, first.rss, last.rss, rssMax, anonMax, heapMax, first.goros, last.goros, goMax, first.fds, last.fds, fdMax,
		first.db, last.db, (last.db-first.db)/sec*3600, walMax, wrote/sec*60, last.gcs-first.gcs, last.restarts-first.restarts)
}
