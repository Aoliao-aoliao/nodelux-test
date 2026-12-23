# 跑浏览器检查用的盒子：Playwright 官方镜像（自带 Chromium、WebKit、Firefox），加上起面板要用的小工具。
# 换旧版浏览器：--build-arg PW=1.12.3 --build-arg OS=focal
ARG PW=1.66.1
ARG OS=noble
FROM node:26-bookworm-slim AS node
FROM mcr.microsoft.com/playwright:v${PW}-${OS}
ARG PW=1.66.1
# 插件要 Node 26 才能运行，镜像自带的不够新
COPY --from=node /usr/local/bin/node /opt/node26/node
ENV NODELUX_NODE=/opt/node26/node
# 老镜像里有的软件源已经失效，更新列表报错不算，装不上才算
RUN rm -f /etc/apt/sources.list.d/nodesource* /etc/apt/sources.list.d/yarn*; apt-get update -qq >/tmp/l 2>&1; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends \
      python3 sqlite3 iproute2 iperf3 openssh-server tmux sudo procps curl >>/tmp/l 2>&1 || { tail -20 /tmp/l; exit 1; }
RUN mkdir -p /pw && cd /pw && npm init -y >/dev/null && npm i --no-audit --no-fund playwright-core@${PW} pngjs@7 && ls node_modules
ENV NODE_PATH=/pw/node_modules
