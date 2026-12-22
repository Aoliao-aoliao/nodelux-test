//go:build !linux

package server

func diskFree(string) (int64, bool) { return 0, false }
