#!/usr/bin/env bash
# 查「几处代码同时改一样东西」用的 go：linux/amd64 的程序带 -race 编，别的平台照常编。
if [[ ${1:-} == build && ${GOOS:-linux} == linux && ${GOARCH:-amd64} == amd64 ]]; then
  shift; CGO_ENABLED=1 GOFLAGS=-buildvcs=false exec go build -race "$@"
fi
CGO_ENABLED=0 GOFLAGS=-buildvcs=false exec go "$@"
