package main

import (
	"compress/gzip"
	"flag"
	"fmt"
	"io"
	"os"
	"time"
)

type counter int64

func (c *counter) Write(b []byte) (int, error) { *c += counter(len(b)); return len(b), nil }

// gz 同一个文件用不同档位压缩各要多久、多大（决定备份用哪一档）。
func gz(args []string) {
	fs := flag.NewFlagSet("gz", flag.ExitOnError)
	file := fs.String("file", "", "要压缩的文件")
	maxMB := fs.Int64("max", 1024, "最多读多少 MB")
	_ = fs.Parse(args)
	for _, l := range []struct {
		name  string
		level int
	}{{"只读一遍", -9}, {"最快", gzip.BestSpeed}, {"第 3 档", 3}, {"默认", gzip.DefaultCompression}} {
		f, err := os.Open(*file)
		must(err)
		var out counter
		var w io.WriteCloser
		t0 := time.Now()
		var n int64
		if l.level == -9 {
			n, err = io.Copy(io.Discard, io.LimitReader(f, *maxMB<<20))
		} else {
			w, _ = gzip.NewWriterLevel(&out, l.level)
			n, err = io.Copy(w, io.LimitReader(f, *maxMB<<20))
			_ = w.Close()
		}
		must(err)
		f.Close()
		d := time.Since(t0).Seconds()
		fmt.Printf("  %s：%.0f MB 用了 %.1f 秒（每秒 %.0f MB），压成 %.0f MB\n", l.name, float64(n)/(1<<20), d, float64(n)/(1<<20)/d, float64(out)/(1<<20))
	}
}
