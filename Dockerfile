# Nodelux 面板镜像（作者：草丛）
# 构建：docker build -t nodelux .
# 运行：docker compose -f deploy/docker-compose.yml up -d
FROM golang:1.27-alpine AS build
WORKDIR /src
RUN apk add --no-cache make
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN go vet ./... && make panel agents

# 和发布镜像一样，只从官方 node 镜像里取 node：插件要用 Node.js 26 以上运行。两个镜像的 Alpine 版本要一样
FROM alpine:3.25
COPY --from=node:26-alpine3.25 /usr/local/bin/node /usr/local/bin/node
RUN apk upgrade --no-cache && apk add --no-cache ca-certificates tzdata libstdc++ libatomic \
 && adduser -D -H -u 10001 nodelux \
 && mkdir -p /data && chown nodelux /data
COPY --from=build /src/bin/nodelux-panel /app/nodelux-panel
COPY --from=build /src/bin/agents/ /app/agents/
COPY --chmod=755 deploy/entrypoint.sh /app/entrypoint.sh
ENV NODELUX_LISTEN=:8080 NODELUX_DATA=/data TZ=Asia/Shanghai
EXPOSE 8080
VOLUME ["/data"]
USER nodelux
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:8080/health || exit 1
ENTRYPOINT ["/bin/sh", "/app/entrypoint.sh"]
CMD ["serve"]
