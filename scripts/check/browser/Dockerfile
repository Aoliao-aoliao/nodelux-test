# 跑浏览器检查用的盒子：Playwright 官方镜像（自带 Chromium、WebKit、Firefox），加上起面板要用的小工具。
# 换旧版浏览器：--build-arg PW=1.12.3 --build-arg OS=focal
ARG PW=1.66.1
ARG OS=noble
FROM mcr.microsoft.com/playwright:v${PW}-${OS}
ARG PW=1.66.1
RUN apt-get update -qq >/dev/null && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends \
      python3 sqlite3 iproute2 iperf3 openssh-server tmux sudo procps curl >/dev/null 2>&1 && mkdir -p /pw && cd /pw && npm init -y >/dev/null && npm i -s playwright-core@${PW} pngjs@7 >/dev/null 2>&1 && ls node_modules
ENV NODE_PATH=/pw/node_modules
