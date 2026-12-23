#!/usr/bin/env bash
# 网页终端测试用的 sshd：只听本机 2222，账号 term / term-pw-1。
set -euo pipefail
command -v sshd >/dev/null || [ -x /usr/sbin/sshd ] || DEBIAN_FRONTEND=noninteractive apt-get install -y -qq openssh-server >/dev/null
id term >/dev/null 2>&1 || useradd -m -s /bin/bash term; echo 'term:term-pw-1' | chpasswd
mkdir -p /run/sshd /etc/mytls; cd /etc/mytls
printf 'Port 2222\nListenAddress 127.0.0.1\nPasswordAuthentication yes\nPidFile /run/sshd-test.pid\nUsePAM yes\nSubsystem sftp internal-sftp\nHostKey /etc/mytls/hostkey\n' > sshd_config
[ -f hostkey ] || ssh-keygen -q -t ed25519 -N '' -f hostkey
[ -f /run/sshd-test.pid ] && kill -0 "$(cat /run/sshd-test.pid)" 2>/dev/null || /usr/sbin/sshd -f /etc/mytls/sshd_config
