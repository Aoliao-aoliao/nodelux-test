# 官网与文档站（不随面板发布）：make -f Makefile -f website.mk website
.PHONY: website
website:
	$(GO) build -trimpath -ldflags "$(LDFLAGS)" -o bin/website ./cmd/website
