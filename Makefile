# Nodelux 构建（需要 Go 1.26+，在 Linux/macOS 上执行）
VERSION ?= 0.1.12
LDFLAGS := -s -w
# 测试用：AGENT_SIGN_PUB=<base64 公钥> 换掉探针内置的官方公钥
AGENT_PUB_FLAG := $(if $(AGENT_SIGN_PUB),-X main.agentSignPub=$(AGENT_SIGN_PUB),)
PANEL_LDFLAGS := $(LDFLAGS)
GO      := CGO_ENABLED=0 GOFLAGS=-buildvcs=false go
# armv6 = GOARCH=arm GOARM=6（树莓派 1 / Zero 一类）；mipsle 用软浮点（OpenWrt 路由器）
AGENTS  := linux/amd64 linux/arm64 linux/arm linux/armv6 linux/386 linux/mipsle darwin/amd64 darwin/arm64 freebsd/amd64 windows/amd64

.PHONY: all panel agents release vet clean

all: vet panel agents

vet:
	go vet ./...

panel:
	$(GO) build -trimpath -ldflags "$(PANEL_LDFLAGS)" -o bin/nodelux-panel ./cmd/panel

agents:
	@mkdir -p bin/agents
	@for p in $(AGENTS); do \
		os=$${p%/*}; name=$${p#*/}; arch=$$name; arm=7; ext=; extra=; \
		case $$name in armv6) arch=arm; arm=6; extra="-X main.goarm=6";; esac; \
		if [ $$os = windows ]; then ext=.exe; fi; \
		echo "build agent $$os/$$name"; \
		GOOS=$$os GOARCH=$$arch GOARM=$$arm GOMIPS=softfloat $(GO) build -trimpath -ldflags "$(LDFLAGS) $(AGENT_PUB_FLAG) $$extra" -o bin/agents/nodelux-agent-$$os-$$name$$ext ./cmd/agent || exit 1; \
	done
	@# 官方签名：有私钥（NODELUX_AGENT_SIGN_KEY，CI 从 GitHub 加密保管取）才签；没有就不签，这样编出来的探针升级时会被拒绝
	@if [ -n "$$NODELUX_AGENT_SIGN_KEY" ]; then $(GO) run ./cmd/agentsign bin/agents; else echo "未设置 NODELUX_AGENT_SIGN_KEY，探针不签名"; fi

# 发布：每个架构一个压缩包（面板 + 全部探针）+ sha256，放进 dist/$(VERSION)/。
# 发布到 GitHub Releases，一键安装脚本从那里下载。
RELEASE_ARCHS := amd64 arm64
release: agents
	@rm -rf dist/$(VERSION) dist/pkg && mkdir -p dist/$(VERSION)
	@for a in $(RELEASE_ARCHS); do \
		echo "build panel linux/$$a"; \
		mkdir -p dist/pkg/$$a/agents && cp bin/agents/* dist/pkg/$$a/agents/; \
		GOOS=linux GOARCH=$$a $(GO) build -trimpath -ldflags "$(PANEL_LDFLAGS)" -o dist/pkg/$$a/nodelux-panel ./cmd/panel || exit 1; \
		tar czf dist/$(VERSION)/nodelux-$(VERSION)-linux-$$a.tar.gz -C dist/pkg/$$a nodelux-panel agents; \
		(cd dist/$(VERSION) && sha256sum nodelux-$(VERSION)-linux-$$a.tar.gz > nodelux-$(VERSION)-linux-$$a.tar.gz.sha256); \
	done
	@# 全部探针和它们的官方签名 .sig 另外合成一个包：想自己验证的人用，安装和升级都用不到
	@cd bin/agents && tar czf ../../dist/$(VERSION)/nodelux-agents-$(VERSION).tar.gz nodelux-agent-*
	@rm -rf dist/pkg

clean:
	rm -rf bin dist
