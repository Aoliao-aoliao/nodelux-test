package main

import (
	"os/exec"
	"strings"
)

func prepCmd(c *exec.Cmd) {}

func stringsReader(s string) *strings.Reader { return strings.NewReader(s) }
