//go:build !(linux || darwin || freebsd)

package main

import (
	"os"
	"time"
)

func lockData(string, time.Duration) (*os.File, error) { return nil, nil }
