#!/usr/bin/env bash
# 在虚拟机里跑跨日期测试：拨的是虚拟机的时间，测试机自己的时间不动。
# 直接拨测试机的时间，拨到几个月后、又跑过一刻钟的话，GitHub 会和它断了联系，跑完也拿不到结果。
# 用法：vm.sh feb|leap（要 root 和 /dev/kvm，程序已经放在 /opt/nodelux）
set -u
SEG=$1; SRC=$(cd "$(dirname "$0")/.." && pwd); . "$SRC/systems/lib.sh"
stop_(){ echo "$1"; echo "结果：通过 0，失败 1"; exit 1; }
vm_prepare >/dev/null; F=$(vm_image https://cloud-images.ubuntu.com/noble/current/noble-server-cloudimg-amd64.img) || stop_ "虚拟机镜像没下载到"
export VM_CPUS=4; vm_boot "clock-$SEG" 60 "$F" 6144 || stop_ "虚拟机起不来"; trap vm_kill EXIT
vm_wait 90 || { console; stop_ "虚拟机连不上"; }
G 'cloud-init status --wait >/dev/null 2>&1; export DEBIAN_FRONTEND=noninteractive; apt-get update -qq >/dev/null 2>&1; apt-get install -y -qq postgresql sqlite3 python3 fonts-noto-cjk >/dev/null 2>&1
  curl -fsSL --retry 3 -o /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb && apt-get install -y -qq /tmp/chrome.deb >/dev/null 2>&1; mkdir -p /opt/nodelux/data /opt/s /usr/local/lib/node_modules'
N1=$(readlink -f "$(command -v node)"); M=$(dirname "$(dirname "$(readlink -f "$(command -v npm)")")")   # 浏览器检查要用的 node、npm 从测试机带进去
tar cz -C "$SRC/.." check ui-crawl | S root@127.0.0.1 'tar xz -C /opt/s'; tar cz -C /opt/nodelux nodelux-panel data/agents | S root@127.0.0.1 'tar xz -C /opt/nodelux'
tar cz -C "$(dirname "$N1")" node | S root@127.0.0.1 'tar xz -C /usr/local/bin'; tar cz -C "$(dirname "$M")" npm | S root@127.0.0.1 'tar xz -C /usr/local/lib/node_modules && ln -sf ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm'
G 'chmod +x /usr/local/bin/node; echo "虚拟机：$(. /etc/os-release; echo $PRETTY_NAME)，node $(node -v)，npm $(npm -v)，$(google-chrome --version)，$(psql --version)，$(/opt/nodelux/nodelux-panel help 2>&1 | head -1)"'
# 放到后台跑、看日志：时间拨来拨去，连接断了也不影响
G "nohup sh -c 'python3 -u /opt/s/check/clock/run.py $SEG; echo 跑完了' > /root/out.log 2>&1 < /dev/null &"
n=0; for i in $(seq 1 200); do sleep 10; T=$(G "tail -n +$((n+1)) /root/out.log"); [[ -z $T ]] || { printf '%s\n' "$T"; n=$((n+$(printf '%s\n' "$T" | wc -l))); }; [[ $T == *跑完了* ]] && exit 0; done
stop_ "跑了半个多小时还没完"
