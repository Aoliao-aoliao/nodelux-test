# 各测试共用：断言、面板接口、真虚拟机。用 source 引入。
# 苹果自带的 bash 3.2 会把紧跟在变量名后面的中文当成变量名的一部分，变量后面是中文时要写成 ${名字}。
# shellcheck shell=bash disable=SC2034
PASS=0; FAILN=0; SKIPN=0
LOGF=${LOGF:-/dev/null}
say()  { echo "$*"; }
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
skip() { SKIPN=$((SKIPN+1)); echo "  SKIP $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $(printf '%s' "${3:-}" | tail -c 1500)"; fi; }   # 名称 条件 失败时打印的内容
done_(){ echo "结果：通过 ${PASS}，失败 ${FAILN}，跳过 ${SKIPN}"; [[ $FAILN == 0 ]]; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }

# ---------- 面板接口（B=面板地址，J=cookie 文件） ----------
post() { curl -s --max-time "${T:-90}" -b "$J" -c "$J" -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
get()  { curl -s --max-time 60 -b "$J" "$@"; }
api_login(){ # 用登录码进后台
  rm -f "$J"; curl -s -o /dev/null -c "$J" -b "$J" -H "Content-Type: application/json" -d "{\"code\":\"$1\"}" "$B/login/first-code"
  CSRF=$(get "$B/admin/servers" | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4); [[ -n $CSRF ]]; }
api_password(){ # 设管理员密码并重新登录（这样更新、重启后还能登录）
  post -d '{"newPassword":"Test-Pass-123"}' "$B/admin/change-password" >/dev/null; api_pwlogin; }
api_pwlogin(){
  rm -f "$J"; curl -s -o /dev/null -c "$J" -b "$J" -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' "$B/login"
  CSRF=$(get "$B/admin/servers" | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4); [[ -n $CSRF ]]; }
enroll(){ post -d '{"validityMinutes":120}' "$B/api/admin/v1/node-enrollments" | grep -oE '"token":"[^"]+"' | cut -d'"' -f4; }
stat_of(){ get "$B/api/allnode_status" | python3 -c "import json,sys; d=json.load(sys.stdin)['data'].get('$1') or {}; print(json.dumps(d.get('stat') or {}))"; }
nodes(){ get "$B/api/allnode_status" | J1 "len(d['data'])"; }
online(){ get "$B/api/allnode_status" | python3 -c "
import json,sys; d=json.load(sys.stdin)['data'].get('$1') or {}; s=d.get('stat')
print(1 if isinstance(s,dict) and s and not s.get('offline') else 0)" 2>/dev/null; }
wait_online(){ local i; for i in $(seq 1 "${2:-40}"); do [[ $(online "$1") == 1 ]] && return 0; sleep 1; done; return 1; }
wait_offline(){ local i; for i in $(seq 1 "${2:-60}"); do [[ $(online "$1") == 0 ]] && return 0; sleep 1; done; return 1; }
agent_ver(){ get "$B/api/admin/servers/active-probes/status" | J1 "next((x.get('agentVersion') or '' for x in d['data']['servers'] if x['sid']=='$1'),'')" 2>/dev/null; }
runscript(){ # sid 脚本：面板下发到节点上运行，打印这次运行的记录
  local r t j i; r=$(post -d "$(python3 -c 'import json,sys; print(json.dumps({"type":"agent_script","name":"check","enabled":False,"cronExpr":"0 3 * * *","params":{"sid":sys.argv[1],"script":sys.argv[2],"timeoutSec":30}}))' "$1" "$2")" "$B/api/admin/scheduled-tasks")
  t=$(J1 "(d.get('data') or {}).get('id','')" <<<"$r"); [[ -n $t ]] || { echo "$r"; return; }
  j=$(post -X POST "$B/api/admin/scheduled-tasks/$t/run-now" | J1 "(d.get('data') or {}).get('jobId','')")
  for i in $(seq 1 50); do r=$(get "$B/api/admin/scheduled-tasks/jobs/$j" | python3 -c "import json,sys; print(json.dumps(json.load(sys.stdin).get('data'),ensure_ascii=False))"); [[ $r == *'"status": "completed"'* || $r == *'"status": "failed"'* ]] && break; sleep 1; done; echo "$r"; }
wait_ver(){ local i; for i in $(seq 1 "${3:-60}"); do [[ $(agent_ver "$1") == "$2" ]] && return 0; sleep 1; done; return 1; }
reporting(){ local a b; a=$(stat_of "$1" | J1 "d.get('uptime',0)"); sleep 10; b=$(stat_of "$1" | J1 "d.get('uptime',0)"); [[ $(online "$1") == 1 && ${b%.*} -gt ${a%.*} ]]; }   # 在线，而且数据一直在更新
wait_http(){ local i; for i in $(seq 1 "${2:-60}"); do curl -fs -m 3 "$1" >/dev/null 2>&1 && return 0; sleep 1; done; return 1; }

# ---------- 虚拟机（QEMU + KVM，用户态网络；宿主机在虚拟机里是 10.0.2.2） ----------
VMROOT=${VMROOT:-/mnt/vm}; SSHOPT=(-o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=5 -o ServerAliveInterval=10 -o ServerAliveCountMax=3 -i "$VMROOT/key")
vm_prepare(){ # 宿主机装 QEMU，生成登录虚拟机用的钥匙
  sudo mkdir -p "$VMROOT/img"; sudo chown -R "$(id -u)" "$VMROOT"; sudo chmod 666 /dev/kvm 2>/dev/null
  command -v cloud-localds >/dev/null && command -v qemu-system-x86_64 >/dev/null || { sudo apt-get update -qq; sudo apt-get install -y -qq --no-install-recommends qemu-system-x86 qemu-utils cloud-image-utils ovmf genisoimage xz-utils socat python3-pexpect >/dev/null; }
  [[ -f $VMROOT/key ]] || ssh-keygen -q -t ed25519 -N '' -f "$VMROOT/key" -C test; }
vm_image(){ # 地址 → 本地文件（下载一次）
  local f; f=$VMROOT/img/$(basename "$1")
  [[ -s $f ]] || { curl -fsSL --retry 5 --retry-delay 3 --retry-all-errors -o "$f.part" "$1" && mv "$f.part" "$f"; } || return 1
  case "$f" in *.xz) [[ -s ${f%.xz} ]] || xz -dk -T0 "$f"; f=${f%.xz} ;; *.gz) [[ -s ${f%.gz} ]] || gzip -dk "$f" 2>/dev/null; f=${f%.gz} ;; esac
  echo "$f"; }
vm_inject(){ # 没有 cloud-init 的镜像：开机前把登录用的钥匙写进它的硬盘，打印改好的镜像。带上 SELinux 标签，不然 sshd 读不到
  local r=$1.raw l m=$VMROOT/mnt-$$ p ok=""; [[ -s $r ]] || qemu-img convert -O raw "$1" "$r" || return 1
  l=$(sudo losetup -fP --show "$r") || return 1; mkdir -p "$m"; sudo modprobe -q xfs
  for p in "$l"p*; do
    sudo mount "$p" "$m" 2>/dev/null || continue
    if [[ -d $m/etc/ssh ]]; then
      sudo mkdir -p "$m/root/.ssh"; sudo cp "$VMROOT/key.pub" "$m/root/.ssh/authorized_keys"; sudo chmod 700 "$m/root/.ssh"; sudo chmod 600 "$m/root/.ssh/authorized_keys"
      sudo sed -i '/^PermitRootLogin/d' "$m/etc/ssh/sshd_config"; echo 'PermitRootLogin prohibit-password' | sudo tee -a "$m/etc/ssh/sshd_config" >/dev/null
      sudo python3 -c 'import os,sys; [os.setxattr(p,"security.selinux",b"system_u:object_r:ssh_home_t:s0\0") for p in sys.argv[1:]]' "$m/root/.ssh" "$m/root/.ssh/authorized_keys" >&2; ok=1
    fi
    sudo umount "$m"
  done
  [[ -n $ok ]] || { sudo fdisk -l "$l"; sudo blkid "$l"*; } >&2; sudo losetup -d "$l"; [[ -n $ok ]] && echo "$r"; }
vm_autopsy(){ # 虚拟机连不上时：关掉它，把硬盘挂上来看里面的设置和日志
  vm_kill; sleep 2; local r=$W/dead.raw l p m=$VMROOT/dead-$$; qemu-img convert -O raw "$W/disk.qcow2" "$r"; l=$(sudo losetup -fP --show "$r"); mkdir -p "$m"; sudo modprobe -q xfs; sudo fdisk -l "$l"; sudo blkid "$l"p*
  for p in "$l"p*; do sudo mount "$p" "$m" 2>/dev/null || { echo "挂不上 $p"; continue; }; echo "---- $p"; sudo ls "$m"
    sudo sh -c "cd $m; ls -d root/.ssh etc/cloud usr/bin/cloud-init 2>/dev/null; cat etc/fstab etc/default/grub etc/cloud/cloud.cfg 2>/dev/null; cat loader/entries/*.conf grub2/grub.cfg 2>/dev/null | grep -E '^(options|linux|set kernelopts)|linux.*vmlinuz' | head; tail -60 var/log/cloud-init.log var/log/cloud-init-output.log 2>/dev/null; grep -v '^#' etc/ssh/sshd_config 2>/dev/null | grep .; ls etc/ssh/sshd_config.d etc/NetworkManager/system-connections etc/sysconfig/network-scripts 2>/dev/null; tail -80 var/log/messages 2>/dev/null"
    [ ! -d "$m/var/log/journal" ] || sudo journalctl -D "$m/var/log/journal" --no-pager 2>/dev/null | tail -150 | cut -c1-220; sudo umount "$m"; done; sudo losetup -d "$l"; }
vm_seed(){ # 给 cloud-init 的配置：root 和普通账号 tester 都能用钥匙登录
  local k; k=$(cat "$VMROOT/key.pub")
  cat > "$W/user-data" <<X
#cloud-config
disable_root: false
ssh_pwauth: false
ssh_authorized_keys: ["$k"]
users:
  - name: root
    lock_passwd: false
    ssh_authorized_keys: ["$k"]
  - name: tester
    shell: ${VM_SHELL:-/bin/bash}
    lock_passwd: false
    sudo: "ALL=(ALL) NOPASSWD:ALL"
    ssh_authorized_keys: ["$k"]
growpart: { mode: auto, devices: ["/"] }
${VM_USERDATA:-}
X
  printf 'instance-id: i-%s\nlocal-hostname: %s\n' "$N" "vm-$N" > "$W/meta-data"
  cloud-localds "$W/seed.img" "$W/user-data" "$W/meta-data"; }
vm_boot(){ # 名字 序号 镜像 内存MB [其他 QEMU 参数…]。设好 N W SP（ssh 端口）PP（面板 5555 映射到宿主机的端口）
  N=$1; local n=$2 img=$3 mem=$4; shift 4; W=$VMROOT/$N; SP=$((22000+n)); PP=$((15500+n)); mkdir -p "$W"
  local fmt vs sz=${VM_DISK:-20G}; read -r fmt vs <<<"$(qemu-img info --output=json "$img" | J1 "d['format'], d['virtual-size']")"
  [[ -n ${VM_DISK:-} ]] || (( vs <= 20<<30 )) || sz=$vs   # 镜像本来就比 20G 大（Amazon Linux）：不能截短，不然挂不上根分区
  qemu-img create -q -f qcow2 -b "$img" -F "$fmt" "$W/disk.qcow2" "$sz"
  [[ -n ${VM_NOSEED:-} ]] || vm_seed
  qemu-system-x86_64 -name "$N" -machine "${VM_MACHINE:-q35},accel=kvm" -cpu "${VM_CPU:-host}" -smp "${VM_CPUS:-2}" -m "$mem" \
    -drive "file=$W/disk.qcow2,if=none,id=root,format=qcow2,cache=unsafe" -device "${VM_BUS:-virtio-blk-pci},drive=root,bootindex=1" \
    $([[ -n ${VM_NOSEED:-} ]] || echo "-drive file=$W/seed.img,if=virtio,format=raw,readonly=on") \
    ${VM_NET:--netdev user,id=n0,hostfwd=tcp:127.0.0.1:$SP-:22,hostfwd=tcp:0.0.0.0:$PP-:5555 -device virtio-net-pci,netdev=n0} \
    -device virtio-rng-pci -display none -serial "${VM_SERIAL:-file:$W/console.log}" -monitor "unix:$W/mon.sock,server,nowait" -daemonize -pidfile "$W/pid" "$@"; }
S(){ ssh "${SSHOPT[@]}" -p "$SP" "$@"; }
G(){ S root@127.0.0.1 "sh -lc $(printf %q "$*")" 2>&1; }              # root 在虚拟机里执行（登录 shell）
U(){ S tester@127.0.0.1 "sh -lc $(printf %q "$*")" 2>&1; }            # 普通账号
vm_wait(){ local i; for i in $(seq 1 "${1:-60}"); do S root@127.0.0.1 true >/dev/null 2>&1 && return 0; sleep 2; [[ $N == local ]] || kill -0 "$(cat "$W/pid" 2>/dev/null)" 2>/dev/null || return 1; done; return 1; }
boot_id(){ S root@127.0.0.1 'cat /proc/sys/kernel/random/boot_id 2>/dev/null || sysctl -n kern.boottime' 2>/dev/null; }
vm_reboot(){ # 真的重启一次；以启动编号变了为准
  local a b i; a=$(boot_id); S root@127.0.0.1 'sync; reboot || /sbin/reboot || shutdown -r now' >/dev/null 2>&1; sleep 5
  for i in $(seq 1 "${1:-90}"); do b=$(boot_id); [[ -n $b && $b != "$a" ]] && return 0; sleep 2; done; return 1; }
vm_kill(){ kill "$(cat "$W/pid" 2>/dev/null)" 2>/dev/null; }
local_prepare(){ # 不用虚拟机，直接在这台机器上测：建普通账号 tester，root 和 tester 都用钥匙从 ssh 登录（和虚拟机里一样）
  N=local; W=$VMROOT/local; SP=22; PP=5555; sudo mkdir -p "$W"; sudo chown -R "$(id -u)" "$VMROOT"
  [[ -f $VMROOT/key ]] || ssh-keygen -q -t ed25519 -N '' -f "$VMROOT/key" -C test
  id tester >/dev/null 2>&1 || sudo useradd -m -s /bin/bash tester; echo 'tester ALL=(ALL) NOPASSWD:ALL' | sudo tee /etc/sudoers.d/tester >/dev/null
  local h u; for u in root tester; do h=$(getent passwd $u | cut -d: -f6); sudo mkdir -p "$h/.ssh"; sudo cp "$VMROOT/key.pub" "$h/.ssh/authorized_keys"; sudo chown -R $u: "$h/.ssh"; sudo chmod 700 "$h/.ssh"; sudo chmod 600 "$h/.ssh/authorized_keys"; done
  sudo systemctl start ssh || sudo systemctl start sshd; }
console(){ tail -c "${1:-3000}" "$W/console.log" | tr -d '\000' | sed -E 's/\x1b\[[0-9;?]*[a-zA-Z]//g'; }

# ---------- 官网（每台虚拟机一个，好单独切换"最新版本"） ----------
site_start(){ # 程序包目录 端口 对外地址；放在 $W/rel
  local p=$1 v; mkdir -p "$W/rel"; for v in "$p"/releases/*/; do ln -sfn "$v" "$W/rel/$(basename "$v")"; done
  V1=$(J1 "d['stable']" < "$p/releases/manifest.json"); V2=$(J1 "d['dev']" < "$p/releases/manifest.json"); site_stable "$V1"
  "$p/site-$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/')" serve --listen "0.0.0.0:$2" --site-url "$3" --releases "$W/rel" > "$W/site.log" 2>&1 &
  echo $! > "$W/site.pid"; wait_http "http://127.0.0.1:$2/health" 20; }
site_stable(){ echo "{\"stable\":\"$1\",\"dev\":\"$1\"}" > "$W/rel/manifest.json"; }
