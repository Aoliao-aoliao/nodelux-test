//go:build !linux

package store

import "syscall"

func sockTimeout(string, string, syscall.RawConn) error { return nil }
