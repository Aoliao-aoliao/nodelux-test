#!/usr/bin/env bash
# 用这份代码里的安装脚本，从真的 GitHub 装一遍现在的正式版。别的测试用的是模拟的下载源（fakegh.py），测不到 GitHub 自己的跳转、下载地址这些。
# GitHub 上还没有要用的文件时（新版没发布、脚本没放上去），改成看提示写得对不对、有没有留下东西。
# 用法：live.sh native|docker [readme]。加 readme 就原样运行 GitHub 首页上写的那条命令（测的是发布出去的说明和脚本、默认的端口和目录）。要 root，会在这台机器上真装一遍（测完卸载）
set -u; PORT=18130; [[ ${2:-} == readme ]] && PORT=5555; source "$(dirname "$0")/lib.sh"
WHAT=${1:-native}; HOW=${2:-}; I=/opt/nlx-live; SRC=$(cd "$HERE/../../.." && pwd); R=Aoliao-aoliao/nodelux
GH=https://github.com/$R; RAW=https://raw.githubusercontent.com/$R/main; API=https://api.github.com/repos/$R
SH=install.sh; F=nodelux-image; [[ $WHAT == native ]] && { SH=install-native.sh; F=nodelux; }
show() { sed -E 's/\x1b\[[0-9;]*m//g; s/^/  | /' <<< "$1" | grep -vE $'\r|^  \| *$' | cut -c1-200 | tail -"${2:-14}"; }
clean() {
  if [[ $WHAT == native ]]; then systemctl disable --now nodelux > /dev/null 2>&1; rm -f /etc/systemd/system/nodelux.service; systemctl daemon-reload; else docker rm -f nodelux > /dev/null 2>&1; fi
  rm -rf "$I" /usr/local/bin/nlx
}
ver() { curl -s -m 5 "$B/health" | grep -oE '"version" *: *"[^"]+"' | cut -d'"' -f4; }
has() { curl -fsSL --retry 2 -o /dev/null -r 0-0 "$1" 2> /dev/null; }   # GitHub 上有没有这个文件：只取第一个字节
up() { [[ $(wait_up 60) != 没* && $(ver) == "$V" ]]; }
if [[ $HOW == readme ]]; then I=/opt/nodelux; for f in $I /usr/local/bin/nlx; do [[ ! -e $f ]] || { echo "这台机器上已经有 $f，不在这里测"; exit 1; }; done; fi
fresh; clean

V=$(curl -fsSLI --retry 3 -o /dev/null -w '%{url_effective}' "$GH/releases/latest"); V=${V##*/tag/v}; FILE=$F-$V-linux-amd64.tar.gz
want "GitHub 上现在的正式版是 $V" '[[ $V =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]' "$V"
echo "安装包实际从这里下载：$(curl -sI "$GH/releases/download/v$V/$FILE" | tr -d '\r' | sed -nE 's#^[Ll]ocation: *(https://[^/]+).*#\1#p')"

say "1 安装"
if [[ $HOW == readme ]]; then CMD=$(curl -fsSL --retry 3 "$RAW/README.md" | grep -oE "curl -fsSL https://[^ ]+/$SH \| bash" | head -1); echo "运行 README 里的命令：$CMD"; OUT=$(bash -c "${CMD:-false}" 2>&1); RC=$?
else OUT=$(bash "$SRC/$SH" --port=$PORT --install-dir=$I 2>&1); RC=$?; fi; show "$OUT"
if ! has "$GH/releases/download/v$V/$FILE"; then
  want "GitHub 上没有 $FILE：写明下载失败，什么都没留下" '[[ $RC != 0 && $OUT == *下载失败* && ! -e $I && ! -e /usr/local/bin/nlx ]]' "返回 $RC，$(ls -la $I 2>&1)"
  clean; finish; exit
fi
want "装好了 $V" '[[ $RC == 0 && $OUT == *安装完成* ]] && up' "返回 $RC，$(ver)"

say "2 用脚本更新（预发布通道，版本号从 api.github.com 查）"
if has "$API/releases?per_page=1"; then OUT=$(bash "$SRC/$SH" --update --image-tag=dev --install-dir=$I 2>&1); RC=$?; show "$OUT"; want "更新完能打开" '[[ $RC == 0 && $(wait_up 60) != 没* ]]' "返回 $RC，$(ver)"
else echo "api.github.com 现在不给查（同一个地址一小时只能查 60 次），跳过"; fi

say "3 nlx update（脚本也从 GitHub 下载）"
OUT=$(nlx update 2>&1); RC=$?; show "$OUT"
if has "$RAW/$SH"; then want "更新命令能用，还是 $V" '[[ $RC == 0 ]] && up' "返回 $RC，$(ver)"
else want "GitHub 上还没有安装脚本：写明没有下载到，面板照常运行" '[[ $RC != 0 && $OUT == *没有下载到安装脚本* ]] && up' "返回 $RC，$(ver)"; fi
clean; finish
