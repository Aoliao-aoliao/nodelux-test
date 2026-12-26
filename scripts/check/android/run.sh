#!/usr/bin/env bash
# 在 GitHub 的 Linux 机器上开一台安卓模拟器（真的安卓系统和它自带的 Chrome），起面板和真探针，
# 在手机 Chrome 里打开节点的文件管理，手指点「上传文件」，在安卓自带的文件选择器里选文件，再核对传到节点上的内容（upload.js）。
# 用法：run.sh（程序放在 bin/）。环境变量 API 指定安卓版本（API 级别），不写就按 36、35、34 的顺序试，装得上哪个用哪个；EMU_FLAGS 换模拟器的显卡参数（不写就按安卓版本选）。
# 系统用带 Google 服务、不带商店的那一种（google_apis）：自带 Chrome，又允许用调试接口遥控它。
set -u; cd "$(dirname "$0")/../../.."; W=$PWD; B=http://127.0.0.1:18140; D=/tmp/nlx-ui; J=$D/jar; export OUT=$W/out; mkdir -p "$OUT"; chmod -R +x bin
T0=$(date +%s); say() { echo "[$(( $(date +%s) - T0 )) 秒] $*"; }; stop() { echo "FOUND [脚本] $*"; echo "结果：对 0，不对 1"; exit 0; }; exec > >(tee -a "$OUT/log.txt") 2>&1
SDK=${ANDROID_HOME:-/usr/local/lib/android/sdk}; T=$SDK/cmdline-tools/latest/bin; export PATH=$SDK/platform-tools:$SDK/emulator:$PATH
export ANDROID_AVD_HOME=$HOME/.android/avd; mkdir -p "$ANDROID_AVD_HOME"   # 不写的话建模拟器的工具和开模拟器的程序各找各的目录，建好了也说找不到
say "$(nproc) 核 $(free -g | awk '/^Mem/{print $2}') GB，硬盘剩 $(df -h / | awk 'END{print $4}')"
# 模拟器要用这台机器的虚拟化（KVM），默认只有 root 能用
echo 'KERNEL=="kvm", GROUP="kvm", MODE="0666", OPTIONS+="static_node=kvm"' | sudo tee /etc/udev/rules.d/99-kvm4all.rules >/dev/null; sudo udevadm control --reload-rules; sudo udevadm trigger --name-match=kvm; sleep 1
[[ -w /dev/kvm ]] || stop "这台机器用不了 KVM，模拟器开不了"
nohup bash scripts/ui-crawl/seed.sh "$W/bin" > /tmp/seed.log 2>&1 & SEED=$!
(mkdir -p /tmp/pw && cd /tmp/pw && npm init -y >/dev/null && npm i -s playwright-core@1.66.1) > /tmp/npm.log 2>&1 & NPM=$!
yes 2>/dev/null | "$T/sdkmanager" --licenses >/dev/null 2>&1
IMG=; for a in ${API:-36 35 34}; do i="system-images;android-$a;google_apis;x86_64"; yes 2>/dev/null | "$T/sdkmanager" --install "$i" emulator platform-tools 2>&1 | tr '\r' '\n' | grep -vE '^\[|^$' | tail -2; [[ -d $SDK/system-images/android-$a/google_apis/x86_64 ]] && { IMG=$i; break; }; done
[[ -n $IMG ]] || stop "安卓系统没装上"; say "系统装好：$IMG"
for d in pixel_6 pixel_5 pixel; do echo no | "$T/avdmanager" create avd -n nlx -k "$IMG" -d $d --force >/tmp/avd.log 2>&1 && break; done; tr '\r' '\n' < /tmp/avd.log | grep -vE '^\[|^$' | tail -1; ls "$ANDROID_AVD_HOME" | tr '\n' ' '; echo
# 这台机器没有显卡，画面用处理器算。试下来：安卓 16 要用 swangle_indirect（用 swiftshader_indirect 的话 Chrome 一画页面模拟器就崩，Segmentation fault）；
# 安卓 15 用 swiftshader_indirect（用 swangle_indirect 的话桌面卡到系统弹「没有响应」）；安卓 14 两种都能用；加 -feature -Vulkan 反而更糟（14、16 崩，15 页面不刷新）
A=${IMG#*android-}; A=${A%%;*}; if (( A >= 36 )); then G=swangle_indirect; else G=swiftshader_indirect; fi
FLAGS=${EMU_FLAGS:--gpu $G}; say "模拟器参数：$FLAGS"
nohup emulator -avd nlx -no-window -no-audio -no-boot-anim -no-snapshot -memory 3072 -cores 3 $FLAGS > "$OUT/emulator.txt" 2>&1 & EMU=$!
adb start-server >/dev/null 2>&1; up() { [[ $(timeout 10 adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r') == 1 ]]; }
for _ in $(seq 150); do up && break; kill -0 $EMU 2>/dev/null || break; sleep 3; done; up || stop "模拟器没开起来：$(tail -3 "$OUT/emulator.txt" | tr '\n' ' ')"; say "开机完成"
# 模拟器慢，桌面（Pixel Launcher）常被系统判成「没有响应」，弹窗挡住屏幕、手指点不到页面：不让系统弹这类窗（没响应的程序它自己关掉重开）。还是弹出来的话 upload.js 会点「等待」
adb shell 'settings put global window_animation_scale 0; settings put global transition_animation_scale 0; settings put global animator_duration_scale 0; settings put global hide_error_dialogs 1; input keyevent 82; wm dismiss-keyguard' >/dev/null 2>&1
V=$(adb shell dumpsys package com.android.chrome | grep -m1 -oE 'versionName=[^ ]+' | tr -d '\r')
[[ -n $V ]] || stop "这个安卓系统里没有 Chrome（$IMG），有的是：$(adb shell pm list packages | grep -iE 'chrome|browser|webview' | tr -d '\r' | tr '\n' ' ')"; say "Chrome ${V#versionName=}"
# 第一次打开时系统会问 Chrome 能不能发通知、用相机和麦克风（选文件时可以现拍），这里先允许，免得弹窗挡住；弹出来的话 upload.js 也会点允许
for x in POST_NOTIFICATIONS CAMERA RECORD_AUDIO; do adb shell pm grant com.android.chrome android.permission.$x 2>/dev/null; done
adb shell am set-debug-app --persistent com.android.chrome >/dev/null 2>&1   # 允许 Chrome 读启动参数（跳过首次使用的介绍页、打开遥控接口）
adb reverse tcp:18140 tcp:18140 >/dev/null || stop "手机连不到这台机器上的面板"   # 手机里的 127.0.0.1:18140 就是这台机器上的面板
# 要上传的文件：名字带中文和空格的小文件、几兆的大文件、一次选两个用的两个文件。放进手机的「下载」文件夹
SRC=/tmp/nlx-android-src; TO=/tmp/nlx-android; mkdir -p $SRC $TO
printf '安卓手机上传的文件\n%s\n' "$(date -u +%FT%TZ)" > "$SRC/安卓 小文件.txt"; head -c 6291456 /dev/urandom > $SRC/nlx-big.bin; echo 两个里的第一个 > $SRC/nlx-two-1.txt; head -c 300000 /dev/urandom > $SRC/nlx-two-2.dat
# 刚开机的头几秒手机的存储还没准备好，往里放会说 Operation not permitted：等到能在「下载」里建文件了再放
for _ in $(seq 40); do adb shell 'mkdir -p /sdcard/Download && touch /sdcard/Download/.nlx && rm /sdcard/Download/.nlx' >/dev/null 2>&1 && { RW=1; break; }; sleep 3; done; [[ -n ${RW:-} ]] && say "手机的存储可以写了" || say "等了两分钟，手机的存储还是不能写"
for f in "$SRC"/*; do n=$(basename "$f"); for _ in 1 2 3; do adb push "$f" "/sdcard/Download/$n" >/dev/null 2>/tmp/push.log && break; sleep 3; done; [[ $(adb shell "stat -c %s '/sdcard/Download/$n'" 2>/dev/null | tr -d '\r') == $(stat -c %s "$f") ]] || stop "文件放不进手机：$n $(tail -1 /tmp/push.log)"; done
adb shell content call --method scan_volume --uri content://media --arg external_primary >/dev/null 2>&1; adb shell ls -la /sdcard/Download | tr -d '\r'
wait $SEED || echo "FOUND [脚本] 面板没起来"; tail -2 /tmp/seed.log; wait $NPM || { echo "FOUND [脚本] Playwright 没装上"; tail -3 /tmp/npm.log; }
# 文件管理走 SSH：本机起一个临时的 sshd（一次性密钥），设到节点上
SID=$(grep -oE '"sid": "[a-z0-9]+"' $D/agent.json | cut -d'"' -f4); S=$D/sshd; [[ -x /usr/sbin/sshd ]] || { sudo apt-get update -qq >/dev/null; sudo apt-get install -y -qq openssh-server >/dev/null 2>&1; }
sudo mkdir -p $S /run/sshd; ssh-keygen -q -t ed25519 -N '' -f $D/id; sudo ssh-keygen -q -t ed25519 -N '' -f $S/host; sudo cp $D/id.pub $S/keys
printf 'ListenAddress 127.0.0.1\nPort 2222\nHostKey %s/host\nAuthorizedKeysFile %s/keys\nPermitRootLogin prohibit-password\nPasswordAuthentication no\nStrictModes no\nUsePAM yes\nPidFile %s/pid\nSubsystem sftp internal-sftp\n' $S $S $S | sudo tee $S/conf >/dev/null; sudo /usr/sbin/sshd -f $S/conf
CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4); KEY=$(python3 -c "import json;print(json.dumps(open('$D/id').read()))")
R=$(curl -s -b $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" -d "{\"data\":{\"ssh\":{\"host\":\"127.0.0.1\",\"port\":2222,\"username\":\"root\",\"privateKey\":$KEY}}}" $B/admin/servers/$SID/edit); [[ $R == *'"success":true'* ]] || echo "FOUND [脚本] SSH 没设上：${R:0:200}"
say "面板、探针、SSH 都好了，开始在手机上操作"
NODE_PATH=/tmp/pw/node_modules timeout 900 node scripts/check/android/upload.js $B "$SID" $TO "$SRC/安卓 小文件.txt" $SRC/nlx-big.bin $SRC/nlx-two-1.txt $SRC/nlx-two-2.dat || echo "FOUND [脚本] 退出码 $?"
grep -E "panic|level=ERROR" $D/panel.log | head -5; ls -la $TO; kill -0 $EMU 2>/dev/null && say "模拟器还在跑" || say "模拟器已经退出了：$(grep -aE 'Segmentation|FATAL|ERROR ' "$OUT/emulator.txt" | tail -2 | tr '\n' ' ')"
timeout 20 adb logcat -d -t 3000 > "$OUT/logcat.txt" 2>/dev/null
adb emu kill >/dev/null 2>&1; pkill -x nodelux-panel; pkill -f nodelux-agent; pkill -f 18141; sudo pkill -F $S/pid 2>/dev/null; exit 0
