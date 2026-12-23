#!/bin/bash
# 临时：看这个系统的软件源里有哪些 Docker 包，两种装法各试一次
export LC_ALL=C; q(){ timeout "${T:-240}" "$@" 2>&1 | tail -n "${N:-12}"; }
echo "--- 系统"; cat /etc/os-release; rpm -E 'rhel=%{?rhel} dist=%{?dist} releasever=%{?releasever}'; ldd --version | head -1; dnf --version | head -1; dnf repolist | tail -n +2
rpm -qa | grep -iE '^(docker|podman|containerd|runc|container-selinux|moby|crun|conmon|buildah)' ; getenforce; command -v iptables nft
echo "--- 软件源里的包"; dnf -q list --available 2>/dev/null | grep -iE '^(docker|moby|podman|containerd|runc|container-selinux|nerdctl)' | head -40
echo "--- 装系统自带的 docker"; N=25 q dnf install -y docker; docker --version; docker compose version
for p in docker-compose-plugin docker-compose-v2 docker-compose; do echo "- $p"; N=5 q dnf install -y $p; docker compose version && break; done
systemctl enable --now docker; sleep 3; docker info 2>&1 | grep -iE 'server version|storage|cgroup|security|error|selinux' | head; rpm -qa | grep -iE '^(docker|moby|containerd|runc|container-selinux)'
echo "--- 清掉，按 CentOS 的源装"; systemctl stop docker docker.socket containerd; q dnf remove -y $(rpm -qa | grep -iE '^(docker|moby|containerd|runc)'); rm -rf /var/lib/docker /var/lib/containerd
g=$(ldd --version 2>&1 | sed -n '1s/.* 2\.\([0-9]*\).*/\1/p'); v=8; [ "${g:-0}" -ge 34 ] && v=9; echo "glibc 2.$g → el$v"
for u in https://download.docker.com/linux/centos/$v/x86_64/stable/repodata/repomd.xml https://download.docker.com/linux/rhel/$v/x86_64/stable/repodata/repomd.xml https://mirrors.aliyun.com/docker-ce/linux/centos/$v/x86_64/stable/repodata/repomd.xml; do echo "$u $(curl -s -m 20 -o /dev/null -w '%{http_code} %{time_total}' $u)"; done
curl -fsSL https://download.docker.com/linux/centos/docker-ce.repo | sed "s/\$releasever/$v/g" > /etc/yum.repos.d/docker-ce.repo; head -8 /etc/yum.repos.d/docker-ce.repo
N=60 q dnf install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin; docker --version; docker compose version; systemctl enable --now docker; sleep 3; docker info 2>&1 | grep -iE 'server version|storage|cgroup|security|error|selinux' | head; systemctl is-active docker || journalctl -u docker -n 20 --no-pager
T=120 q docker run --rm hello-world; rpm -qa | grep -iE '^(docker|moby|containerd|runc|container-selinux)'
